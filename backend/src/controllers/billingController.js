const { supabaseAdmin } = require('../config/supabase');
const {
  createProduct, createPlan, getPlan, createSubscription, getSubscription, cancelSubscription,
  verifyWebhookSignature,
} = require('../services/platformPaypalService');
const { construirPedidoPagamento, validarResposta, CVE_PER_EUR } = require('../services/sispService');
const { loadPriceMap } = require('../helpers/pricing');
const { enviarEmail } = require('../helpers/emailHelper');
const { gerarReciboFacturacaoBuffer } = require('../helpers/receiptPdf');
const { frontendBase } = require('../utils/urls');

const PLANS = ['starter', 'business', 'pro'];
const DIA_MS = 86400000;
/* Um aviso da PayPal sem pagamento pendente e a 1a cobranca (ja confirmada pelo browser) se o
   1o pagamento desta assinatura foi ha menos disto; as renovacoes sao mensais. */
const JANELA_PRIMEIRA_COBRANCA_DIAS = 20;

/* Passa um pagamento de 'pending' a 'completed' uma vez so: a confirmacao do browser e o aviso
   da PayPal podem chegar ao mesmo tempo, e so quem fizer a passagem activa (sem isto, dois
   recibos e dois emails). */
async function marcarPago(paymentId, nowIso) {
  const { data } = await supabaseAdmin.from('platform_payments')
    .update({ status: 'completed', completed_at: nowIso })
    .eq('id', paymentId).eq('status', 'pending')
    .select('id');
  return Array.isArray(data) ? data.length > 0 : !!data;
}

/* Pagar antes do fim do periodo soma os dias ao que ainda falta, em vez de os perder. */
function somarDias(paidUntilActual, dias) {
  const agora = Date.now();
  const actual = paidUntilActual ? new Date(paidUntilActual).getTime() : 0;
  return new Date(Math.max(agora, actual) + dias * DIA_MS).toISOString();
}

/* Recibo real anexado ao email de confirmacao -- ate agora so havia texto
   simples, sem referencia unica nem dados completos (exigido pelo
   checklist de validacao de site da SISP). Nunca bloqueia a activacao do
   pagamento em si -- falha silenciosamente (so regista no log). */
async function gerarAnexoRecibo(payment, operator) {
  try {
    const buffer = await gerarReciboFacturacaoBuffer(payment, operator);
    return [{ filename: `recibo-${payment.id.slice(0, 8).toUpperCase()}.pdf`, content: buffer, contentType: 'application/pdf' }];
  } catch (err) {
    console.error('[Billing] Falha ao gerar recibo de facturacao:', err.message);
    return undefined;
  }
}

/* Erros da PayPal (ex: 401 por credenciais invalidas/em falta) tem o seu
   proprio .status vindo do axios -- nunca deixar isso propagar tal e qual
   para o frontend: um 401 aqui seria mal-interpretado pelo interceptor
   global como sessao do operador expirada, forcando logout indevido. */
async function chamarGatewayPaypal(fn) {
  try {
    return await fn();
  } catch (err) {
    console.error('[Billing] Erro ao comunicar com a PayPal:', err.response?.data || err.message);
    const gatewayErr = new Error('Nao foi possivel comunicar com o gateway de pagamento. Tenta novamente em breve.');
    gatewayErr.status = 502;
    gatewayErr.code = 'PAYPAL_GATEWAY_ERROR';
    throw gatewayErr;
  }
}

/* Garante que existe um plano PayPal (Product+Plan) para este tier,
   criando-o na primeira vez que for preciso -- sem passo manual de setup.
   Cacheia em platform_paypal_plans, chave primaria em `plan` evita duplicar
   em corridas concorrentes (upsert e idempotente). */
async function ensurePaypalPlan(plan, amount) {
  /* A PayPal cobra o valor com que o plano foi criado: se o preco no CMS mudou, cria-se um plano novo
     e substitui-se a linha (antes ficava o antigo e cobrava-se o preco velho). A tabela so aceita
     'starter', 'pro' e 'business' na chave e nao guarda o preco, por isso pergunta-se a PayPal. */
  const { data: existing } = await supabaseAdmin
    .from('platform_paypal_plans').select('paypal_plan_id').eq('plan', plan).maybeSingle();
  if (existing) {
    /* um plano apagado na PayPal (404) trata-se como preco diferente: cria-se outro */
    const detalhe = await chamarGatewayPaypal(() => getPlan(existing.paypal_plan_id).catch((err) => {
      if (err.response?.status === 404) return null;
      throw err;
    }));
    const ciclo = (detalhe?.billing_cycles || []).find((c) => c.tenure_type === 'REGULAR');
    const precoPaypal = Number(ciclo?.pricing_scheme?.fixed_price?.value);
    if (Math.abs(precoPaypal - Number(amount)) < 0.005) return existing.paypal_plan_id;
  }

  const { data: anyPlan } = await supabaseAdmin
    .from('platform_paypal_plans').select('paypal_product_id').limit(1).maybeSingle();
  const productId = anyPlan?.paypal_product_id
    || (await chamarGatewayPaypal(() => createProduct())).id;

  const paypalPlan = await chamarGatewayPaypal(() => createPlan(productId, plan, amount));

  const { error: upsertError } = await supabaseAdmin.from('platform_paypal_plans').upsert({
    plan, paypal_product_id: productId, paypal_plan_id: paypalPlan.id,
  }, { onConflict: 'plan' });
  if (upsertError) throw upsertError;

  return paypalPlan.id;
}

/* ─── Subscricao ─────────────────────────────────────────────
   Fluxo de redirect: cria a subscricao na PayPal, guarda um
   platform_payments 'pending' com gateway_order_id = subscription_id
   (mesmo padrao ja usado no fluxo de pagamento unico da ronda anterior),
   devolve o link de aprovacao. Esta linha pending e a ligacao estavel
   entre "esta tentativa de checkout" e "este operador" -- disponivel
   desde o inicio, ANTES de confirmSubscription ou do webhook chegarem
   (evita corrida: qual dos dois chega primeiro nao importa, ambos
   encontram o mesmo pending pela mesma chave). Nao escreve nada em
   operators aqui -- so depois de confirmado, para nao alterar o plano/
   estado real do operador so por ter iniciado um checkout que pode nunca
   ser aprovado. */
async function createSubscriptionCheckout(req, res, next) {
  try {
    const { plan } = req.body;
    if (!PLANS.includes(plan)) {
      return res.status(400).json({ error: 'Plano invalido', code: 'INVALID_PLAN' });
    }

    const priceMap = await loadPriceMap();
    const amount = priceMap[plan];
    if (!amount) {
      return res.status(400).json({ error: 'Preco nao configurado para este plano', code: 'PRICE_NOT_FOUND' });
    }

    const planId = await ensurePaypalPlan(plan, amount);

    const base = frontendBase();
    const subscription = await chamarGatewayPaypal(() => createSubscription(
      planId,
      `${base}/definicoes/facturacao/sucesso`,
      `${base}/definicoes/facturacao/cancelado`
    ));

    const approveLink = (subscription.links || []).find((l) => l.rel === 'approve');
    if (!approveLink) throw new Error('PayPal nao devolveu link de aprovacao');

    const { error: insertError } = await supabaseAdmin.from('platform_payments').insert({
      operator_id: req.operator.id,
      plan,
      amount_eur: amount,
      gateway: 'paypal',
      gateway_order_id: subscription.id,
      status: 'pending',
    });
    if (insertError) throw insertError;

    return res.json({
      data: { approval_url: approveLink.href, subscription_id: subscription.id },
      message: 'Subscricao criada',
    });
  } catch (err) { next(err); }
}

/* Chamada pela pagina de sucesso (BillingSuccess.jsx) assim que a PayPal
   redirecciona de volta com ?subscription_id=... -- confirmacao imediata
   e sincrona, sem depender só do webhook assincrono. Idempotente: se o
   pending ja estiver 'completed' (ex. o webhook chegou primeiro), so
   devolve o estado actual sem reactivar. */
async function confirmSubscription(req, res, next) {
  try {
    const { subscription_id } = req.body;
    if (!subscription_id) return res.status(400).json({ error: 'subscription_id obrigatorio', code: 'MISSING_FIELDS' });

    const { data: payment } = await supabaseAdmin
      .from('platform_payments').select('*')
      .eq('gateway_order_id', subscription_id).eq('operator_id', req.operator.id).maybeSingle();
    if (!payment) return res.status(404).json({ error: 'Subscricao nao encontrada', code: 'NOT_FOUND' });

    if (payment.status === 'completed') {
      return res.json({ data: { status: 'active' }, message: 'Subscricao ja confirmada' });
    }

    const subscription = await chamarGatewayPaypal(() => getSubscription(subscription_id));
    if (subscription.status !== 'ACTIVE') {
      return res.status(402).json({ error: 'Subscricao ainda nao esta activa', code: 'SUBSCRIPTION_NOT_ACTIVE' });
    }

    await activarSubscricaoConfirmada(payment, subscription_id, subscription.billing_info?.next_billing_time);
    return res.json({ data: { status: 'active' }, message: 'Subscricao confirmada' });
  } catch (err) { next(err); }
}

/* Ponto unico onde uma subscricao passa a valer -- chamado por
   confirmSubscription (retorno sincrono do browser) OU pelo webhook
   PAYMENT.SALE.COMPLETED da primeira cobranca, o que chegar primeiro;
   qualquer um dos dois encontra o mesmo `payment` pending por
   gateway_order_id e marca 'completed', por isso nunca duplica. */
async function activarSubscricaoConfirmada(payment, subscriptionId, nextBillingTime) {
  const nowIso = new Date().toISOString();
  const paidUntil = nextBillingTime || new Date(Date.now() + 30 * DIA_MS).toISOString();

  if (!(await marcarPago(payment.id, nowIso))) return; // ja activada pelo outro caminho

  const { data: current } = await supabaseAdmin
    .from('operators').select('name, email, phone, address, notes_log, paypal_subscription_id').eq('id', payment.operator_id).single();
  const log = Array.isArray(current?.notes_log) ? current.notes_log : [];
  const notas = [...log, { text: `Subscricao PayPal activada — plano "${payment.plan}", €${payment.amount_eur}`, at: nowIso, type: 'payment' }];

  /* Primeiro a conta passa para a assinatura nova: o aviso "cancelada" da antiga, que a PayPal
     manda a seguir, ja nao encontra o operador (senao marcava-o cancelado e mandava o email). */
  await supabaseAdmin.from('operators').update({
    plan: payment.plan,
    plan_status: 'active',
    paypal_subscription_id: subscriptionId,
    plan_paid_until: paidUntil,
    notes_log: notas,
    updated_at: nowIso,
  }).eq('id', payment.operator_id);

  /* Mudanca de plano: a assinatura antiga continuava a cobrar na PayPal (e as suas cobrancas ja
     nao encontravam o operador). Cancela-a; se a PayPal falhar, a nova fica activa na mesma e
     fica nota para o fundador cancelar a antiga a mao. */
  const antiga = current?.paypal_subscription_id;
  if (antiga && antiga !== subscriptionId) {
    let nota;
    try {
      await cancelSubscription(antiga, 'Substituida por uma nova subscricao SalDesk (mudanca de plano)');
      nota = `Subscricao PayPal anterior (${antiga}) cancelada`;
    } catch (err) {
      console.error('[Billing] Falha ao cancelar a subscricao PayPal anterior:', err.response?.data || err.message);
      nota = `ATENCAO: cancelar na PayPal a subscricao anterior ${antiga} (o cancelamento automatico falhou)`;
    }
    await supabaseAdmin.from('operators').update({
      notes_log: [...notas, { text: nota, at: nowIso, type: 'payment' }],
    }).eq('id', payment.operator_id);
  }

  if (current?.email) {
    const attachments = await gerarAnexoRecibo({ ...payment, completed_at: nowIso }, current);
    enviarEmail({
      to: current.email,
      subject: 'Subscricao activa — SalDesk',
      text: `Ola ${current.name},\n\nA tua subscricao SalDesk (plano ${payment.plan}, €${payment.amount_eur}/mes) esta activa e renova automaticamente.\n\nEm anexo fica o recibo deste pagamento.\n\nProxima cobranca: ${paidUntil.split('T')[0]}.\n\nObrigado por usares a SalDesk.`,
      attachments,
    }).catch(() => {});
  }

  await aplicarRecompensaReferencia(payment.operator_id).catch((e) => console.error('[Billing] Recompensa de indicacao:', e.message));
}

/* Programa de indicacao entre operadores -- 1 mes gratis para o indicador e
   para o indicado, aplicado exactamente uma vez, quando o indicado se torna
   cliente pagante pela primeira vez (nunca em renovacoes). Chamado a partir
   de activarSubscricaoConfirmada e activarPagamentoSisp -- qualquer um dos
   dois pode ser genuinamente o "primeiro pagamento" consoante o gateway
   escolhido; referral_reward_granted_at garante que so dispara uma vez por
   operador indicado, independentemente de qual dos dois chegar primeiro. */
async function aplicarRecompensaReferencia(operatorId) {
  const { data: referido } = await supabaseAdmin
    .from('operators')
    .select('id, name, referred_by_operator_id, referral_reward_granted_at, plan_paid_until, notes_log')
    .eq('id', operatorId).maybeSingle();
  if (!referido?.referred_by_operator_id || referido.referral_reward_granted_at) return;

  const { data: indicador } = await supabaseAdmin
    .from('operators')
    .select('id, name, email, plan_paid_until, notes_log')
    .eq('id', referido.referred_by_operator_id).maybeSingle();
  if (!indicador) return;

  const nowIso = new Date().toISOString();
  const estenderUmMes = (actual) => {
    const base = actual && new Date(actual) > new Date() ? new Date(actual) : new Date();
    return new Date(base.getTime() + 30 * 86400000).toISOString();
  };

  const logReferido  = Array.isArray(referido.notes_log) ? referido.notes_log : [];
  const logIndicador = Array.isArray(indicador.notes_log) ? indicador.notes_log : [];

  await supabaseAdmin.from('operators').update({
    referral_reward_granted_at: nowIso,
    plan_paid_until: estenderUmMes(referido.plan_paid_until),
    notes_log: [...logReferido, { text: `Mes gratis de indicacao aplicado (indicado por ${indicador.name})`, at: nowIso, type: 'referral' }],
  }).eq('id', referido.id);

  await supabaseAdmin.from('operators').update({
    plan_paid_until: estenderUmMes(indicador.plan_paid_until),
    notes_log: [...logIndicador, { text: `Mes gratis de indicacao ganho (${referido.name} tornou-se cliente pagante)`, at: nowIso, type: 'referral' }],
  }).eq('id', indicador.id);

  if (indicador.email) {
    enviarEmail({
      to: indicador.email,
      subject: 'Ganhaste um mes gratis na SalDesk!',
      text: `Ola ${indicador.name},\n\nBoas noticias: ${referido.name}, que indicaste para a SalDesk, tornou-se cliente pagante -- por isso ganhaste um mes gratis de subscricao, ja aplicado automaticamente a tua conta.\n\nObrigado por espalhares a palavra!\n\nEquipa SalDesk`,
    }).catch(() => {});
  }
}

/* Renovacoes (2a cobranca em diante) -- ja nao ha pending platform_payments
   para estas, o operator ja tem paypal_subscription_id desde a primeira
   activacao. Cria uma linha nova por cada cobranca recorrente. */
async function registarRenovacao(operatorId, plan, amountEur, nextBillingTime, referencia) {
  const nowIso = new Date().toISOString();
  const paidUntil = nextBillingTime || new Date(Date.now() + 30 * DIA_MS).toISOString();

  const { data: pagamento } = await supabaseAdmin.from('platform_payments').insert({
    operator_id: operatorId, plan, amount_eur: amountEur,
    gateway: 'paypal', gateway_order_id: referencia, status: 'completed', completed_at: nowIso,
  }).select().single();

  await supabaseAdmin.from('operators').update({
    plan_paid_until: paidUntil, plan_status: 'active', updated_at: nowIso,
  }).eq('id', operatorId);

  const { data: op } = await supabaseAdmin.from('operators').select('name, email, phone, address').eq('id', operatorId).single();
  if (op?.email) {
    const attachments = pagamento ? await gerarAnexoRecibo(pagamento, op) : undefined;
    enviarEmail({
      to: op.email,
      subject: 'Pagamento confirmado — SalDesk',
      text: `Ola ${op.name},\n\nO teu pagamento de €${amountEur} para o plano ${plan} foi confirmado.\n\nEm anexo fica o recibo deste pagamento.\n\nA tua subscricao renova automaticamente. Proxima cobranca: ${paidUntil.split('T')[0]}.\n\nObrigado por usares a SalDesk.`,
      attachments,
    }).catch(() => {});
  }
}

async function cancelMySubscription(req, res, next) {
  try {
    const { data: operator } = await supabaseAdmin
      .from('operators').select('id, name, email, paypal_subscription_id, notes_log').eq('id', req.operator.id).single();
    if (!operator?.paypal_subscription_id) {
      return res.status(400).json({ error: 'Nao existe subscricao activa para cancelar', code: 'NO_SUBSCRIPTION' });
    }

    await chamarGatewayPaypal(() => cancelSubscription(operator.paypal_subscription_id, 'Cancelado pelo operador via SalDesk'));

    const nowIso = new Date().toISOString();
    const log = Array.isArray(operator.notes_log) ? operator.notes_log : [];
    /* Sem o identificador: a assinatura ja nao renova, e um pagamento SISP depois nao pode
       aparecer como "renova automaticamente" com um botao de cancelar que falha. */
    await supabaseAdmin.from('operators').update({
      plan_status: 'cancelled',
      paypal_subscription_id: null,
      notes_log: [...log, { text: `Subscricao PayPal ${operator.paypal_subscription_id} cancelada pelo operador`, at: nowIso, type: 'payment' }],
      updated_at: nowIso,
    }).eq('id', operator.id);

    return res.json({ data: { status: 'cancelled' }, message: 'Subscricao cancelada' });
  } catch (err) { next(err); }
}

async function actualizarEstadoPorSubscricao(subscriptionId, novoEstado, motivo) {
  const { data: op } = await supabaseAdmin
    .from('operators').select('id, name, email, notes_log').eq('paypal_subscription_id', subscriptionId).maybeSingle();
  if (!op) return;

  const nowIso = new Date().toISOString();
  const log = Array.isArray(op.notes_log) ? op.notes_log : [];
  await supabaseAdmin.from('operators').update({
    plan_status: novoEstado,
    notes_log: [...log, { text: motivo, at: nowIso, type: 'payment' }],
    updated_at: nowIso,
  }).eq('id', op.id);

  if (op.email) {
    const subject = novoEstado === 'suspended' ? 'A tua subscricao SalDesk foi suspensa' : 'A tua subscricao SalDesk foi cancelada';
    enviarEmail({
      to: op.email, subject,
      text: `Ola ${op.name},\n\n${motivo}\n\nPodes reactivar a qualquer momento em Definicoes > Facturacao.\n\nEquipa SalDesk`,
    }).catch(() => {});
  }
}

/* Cada cobranca da PayPal so conta uma vez. As renovacoes guardam "<assinatura>:<venda>" em
   gateway_order_id (o mesmo aviso repetido nao duplica). A 1a cobranca ja foi registada pela
   confirmacao do browser (linha com gateway_order_id = assinatura): o aviso dela, que chega
   depois, nao e uma renovacao. */
async function jaRegistado(subscriptionId, saleId) {
  if (saleId) {
    const { data: repetido } = await supabaseAdmin.from('platform_payments')
      .select('id').eq('gateway_order_id', `${subscriptionId}:${saleId}`).maybeSingle();
    if (repetido) return true;
  }
  const { data: primeiro } = await supabaseAdmin.from('platform_payments')
    .select('id, completed_at').eq('gateway_order_id', subscriptionId).eq('status', 'completed').maybeSingle();
  if (!primeiro?.completed_at) return false;
  const recente = new Date(primeiro.completed_at).getTime() > Date.now() - JANELA_PRIMEIRA_COBRANCA_DIAS * DIA_MS;
  if (!recente) return false;
  const { count } = await supabaseAdmin.from('platform_payments')
    .select('id', { count: 'exact', head: true }).like('gateway_order_id', `${subscriptionId}:%`);
  return !count;
}

async function webhookPaypal(req, res, next) {
  res.status(200).json({ received: true });
  try {
    const valid = await verifyWebhookSignature(req.headers, req.body);
    if (!valid) { console.warn('[Billing Webhook] Assinatura invalida, ignorado'); return; }

    const event = req.body;

    if (event.event_type === 'PAYMENT.SALE.COMPLETED') {
      const subscriptionId = event.resource?.billing_agreement_id;
      if (!subscriptionId) return;
      const amount = Number(event.resource?.amount?.total || 0);

      /* Primeira cobranca: ainda ha um pending com este subscription_id
         como gateway_order_id -- pode ter chegado antes de
         confirmSubscription (corrida), activarSubscricaoConfirmada e
         idempotente por isso nao ha problema em qualquer ordem. */
      const { data: pending } = await supabaseAdmin
        .from('platform_payments').select('*')
        .eq('gateway_order_id', subscriptionId).eq('status', 'pending').maybeSingle();
      if (pending) {
        await activarSubscricaoConfirmada(pending, subscriptionId, null);
        return;
      }

      /* Renovacao: ja nao ha pending, o operator ja tem
         paypal_subscription_id da primeira activacao. */
      const { data: op } = await supabaseAdmin
        .from('operators').select('id, plan').eq('paypal_subscription_id', subscriptionId).maybeSingle();
      if (!op) return;
      if (await jaRegistado(subscriptionId, event.resource?.id)) return;
      await registarRenovacao(op.id, op.plan, amount, null, `${subscriptionId}:${event.resource?.id}`);
      return;
    }

    if (event.event_type === 'BILLING.SUBSCRIPTION.SUSPENDED') {
      await actualizarEstadoPorSubscricao(event.resource?.id, 'suspended', 'A PayPal suspendeu a subscricao (falhas de pagamento repetidas).');
      return;
    }
    if (event.event_type === 'BILLING.SUBSCRIPTION.CANCELLED' || event.event_type === 'BILLING.SUBSCRIPTION.EXPIRED') {
      await actualizarEstadoPorSubscricao(event.resource?.id, 'cancelled', 'A subscricao PayPal foi cancelada ou expirou.');
      return;
    }
    if (event.event_type === 'BILLING.SUBSCRIPTION.PAYMENT.FAILED') {
      /* So notifica -- a PayPal ainda vai retentar a cobranca pelo seu
         proprio calendario de dunning, nao mexe em plan_status aqui. */
      const { data: op } = await supabaseAdmin
        .from('operators').select('name, email').eq('paypal_subscription_id', event.resource?.id).maybeSingle();
      if (op?.email) {
        enviarEmail({
          to: op.email, subject: 'Falha no pagamento da subscricao SalDesk',
          text: `Ola ${op.name},\n\nNao foi possivel cobrar a tua subscricao SalDesk este mes. A PayPal vai tentar novamente automaticamente.\n\nSe o cartao mudou, actualiza-o directamente na tua conta PayPal.\n\nEquipa SalDesk`,
        }).catch(() => {});
      }
      return;
    }
  } catch (err) { console.error('[Billing Webhook]', err.message); }
}

async function getBillingHistory(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('platform_payments').select('*')
      .eq('operator_id', req.operator.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return res.json({ data, message: 'Historico de facturacao' });
  } catch (err) { next(err); }
}

/* ─── SISP Vinti4 (alternativa ao PayPal, pagamento manual mensal) ───
   Ao contrario da PayPal, o SISP nao tem API de subscricao recorrente --
   e sempre um redirect unico do browser do operador para a Vinti4 (ver
   sispService.js). Por isso esta via NUNCA marca paypal_subscription_id
   nem promete renovacao automatica: so estende plan_paid_until +30 dias,
   tal como uma renovacao normal, mas o operador tem de voltar a pagar
   manualmente no mes seguinte. Usa credenciais PROPRIAS da SalDesk
   (PLATFORM_SISP_POS_ID/POS_AUTH_CODE), nunca as de nenhum operador --
   essas continuam reservadas a paymentController.js, para os operadores
   cobrarem os SEUS clientes. */
async function createSispCheckout(req, res, next) {
  try {
    const { plan } = req.body;
    if (!PLANS.includes(plan)) {
      return res.status(400).json({ error: 'Plano invalido', code: 'INVALID_PLAN' });
    }

    /* Com a assinatura PayPal activa, pagar tambem por SISP cobrava o mesmo mes duas vezes. */
    if (req.operator?.paypal_subscription_id && req.operator?.plan_status === 'active') {
      return res.status(409).json({
        error: 'Já tem uma subscrição PayPal activa, que renova sozinha. Para pagar por SISP, cancele-a primeiro.',
        code: 'PAYPAL_SUBSCRIPTION_ACTIVE',
      });
    }

    const posID = process.env.PLATFORM_SISP_POS_ID;
    const posAutCode = process.env.PLATFORM_SISP_POS_AUTH_CODE;
    if (!posID || !posAutCode) {
      return res.status(503).json({ error: 'Pagamento SISP ainda nao esta disponivel para a subscricao SalDesk.', code: 'SISP_NOT_CONFIGURED' });
    }

    const priceMap = await loadPriceMap();
    const amountEur = priceMap[plan];
    if (!amountEur) {
      return res.status(400).json({ error: 'Preco nao configurado para este plano', code: 'PRICE_NOT_FOUND' });
    }
    const amountCve = Math.round(amountEur * CVE_PER_EUR);

    /* "Cliente" do purchaseRequest e o proprio operador -- todos os
       operadores SalDesk estao em Cabo Verde, por isso o pais e sempre CV,
       sem precisar de nenhum campo novo. */
    const { data: op } = await supabaseAdmin
      .from('operators').select('email, phone, address').eq('id', req.operator.id).single();

    const apiBase = process.env.API_URL || 'http://localhost:3001';
    const pedido = construirPedidoPagamento({
      posID, posAutCode, amount: amountCve,
      urlMerchantResponse: `${apiBase}/api/v1/billing/sisp-callback`,
      customer: {
        email: op?.email, phone: op?.phone, address: op?.address, countryAlpha2: 'CV',
      },
    });

    const { error: insertError } = await supabaseAdmin.from('platform_payments').insert({
      operator_id: req.operator.id,
      plan,
      amount_eur: amountEur,
      gateway: 'sisp',
      gateway_order_id: pedido.merchantRef,
      status: 'pending',
    });
    if (insertError) throw insertError;

    return res.json({
      data: { postUrl: pedido.postUrl, fields: pedido.fields },
      message: 'Pedido SISP preparado',
    });
  } catch (err) { next(err); }
}

/* Confirma um pagamento SISP -- NUNCA activa renovacao automatica (ver
   comentario acima). Reutilizavel se um dia a subscricao ja estiver
   activa e o operador simplesmente pagar mais um mes via SISP. */
async function activarPagamentoSisp(payment, transactionID) {
  const nowIso = new Date().toISOString();

  if (!(await marcarPago(payment.id, nowIso))) return;

  const { data: current } = await supabaseAdmin
    .from('operators').select('name, email, phone, address, notes_log, plan_paid_until, plan_status, paypal_subscription_id').eq('id', payment.operator_id).single();
  const log = Array.isArray(current?.notes_log) ? current.notes_log : [];
  const paidUntil = somarDias(current?.plan_paid_until, 30);
  /* So se limpa o id de uma assinatura ja cancelada. Suspensa ainda esta viva na PayPal: sem o id os
     webhooks deixavam de encontrar o operador e o ecra deixava de oferecer o cancelamento. */
  const limparAssinatura = current?.plan_status === 'cancelled' ? { paypal_subscription_id: null } : {};

  await supabaseAdmin.from('operators').update({
    plan: payment.plan,
    plan_status: 'active',
    ...limparAssinatura,
    plan_paid_until: paidUntil,
    notes_log: [...log, { text: `Pagamento SISP confirmado — plano "${payment.plan}", €${payment.amount_eur} (ref. ${transactionID})`, at: nowIso, type: 'payment' }],
    updated_at: nowIso,
  }).eq('id', payment.operator_id);

  if (current?.email) {
    const attachments = await gerarAnexoRecibo({ ...payment, completed_at: nowIso }, current);
    enviarEmail({
      to: current.email,
      subject: 'Pagamento confirmado — SalDesk',
      text: `Ola ${current.name},\n\nO teu pagamento de €${payment.amount_eur} (plano ${payment.plan}) via SISP foi confirmado.\n\nEm anexo fica o recibo deste pagamento.\n\nA tua conta esta activa ate ${paidUntil.split('T')[0]}. Ao contrario do PayPal, o SISP nao renova automaticamente -- volta a Definicoes > Facturacao para pagar novamente antes dessa data.\n\nObrigado por usares a SalDesk.`,
      attachments,
    }).catch(() => {});
  }

  await aplicarRecompensaReferencia(payment.operator_id).catch((e) => console.error('[Billing] Recompensa de indicacao:', e.message));
}

/* Callback publico -- a Vinti4 faz POST DIRECTO para aqui apos o 3D
   Secure, no browser do proprio operador (nao servidor-a-servidor, ver
   sispService.js). Por isso responde sempre com um redirect, nunca JSON --
   mesmo padrao ja usado em paymentController.js's sispCallback. */
async function sispCallback(req, res, next) {
  const base = frontendBase();
  try {
    const merchantRef = req.body.merchantRespMerchantRef;
    const { data: payment } = await supabaseAdmin
      .from('platform_payments').select('*')
      .eq('gateway_order_id', merchantRef).eq('gateway', 'sisp')
      .maybeSingle();

    /* Callback repetido (recarregar a pagina) de um pagamento ja confirmado: continua pago */
    if (payment?.status === 'completed') return res.redirect(`${base}/definicoes/facturacao/sucesso?gateway=sisp`);
    if (!payment || payment.status !== 'pending') return res.redirect(`${base}/definicoes/facturacao/cancelado?erro=referencia`);

    const resultado = validarResposta(process.env.PLATFORM_SISP_POS_AUTH_CODE, req.body);

    if (resultado.status === 'paid') {
      await activarPagamentoSisp(payment, resultado.transactionID);
      return res.redirect(`${base}/definicoes/facturacao/sucesso?gateway=sisp`);
    }

    if (resultado.status === 'cancelled') {
      return res.redirect(`${base}/definicoes/facturacao/cancelado`);
    }

    console.error('[Billing SISP Callback] Pagamento nao validado:', resultado.status, resultado.errorDescription || '');
    return res.redirect(`${base}/definicoes/facturacao/cancelado?erro=${resultado.status}`);
  } catch (err) {
    console.error('[Billing SISP Callback] Erro:', err.message);
    /* Com ?erro a pagina nao diz "nada foi cobrado": pode ter havido cobranca */
    return res.redirect(`${base}/definicoes/facturacao/cancelado?erro=interno`);
  }
}

module.exports = {
  createSubscriptionCheckout, confirmSubscription, cancelMySubscription,
  webhookPaypal, getBillingHistory,
  createSispCheckout, sispCallback,
};
