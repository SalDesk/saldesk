const { supabaseAdmin } = require('../config/supabase');
const { createOrder, captureOrder, refundCapture, verifyWebhookSignature } = require('../services/paypalService');
const { construirPedidoPagamento, validarResposta } = require('../services/sispService');
const { decrypt } = require('../utils/encrypt');
const { emitToOperator } = require('../services/socketService');
const { notifyOperator } = require('../services/pushService');
const { frontendBase } = require('../utils/urls');
const { criarNotificacaoViajante } = require('../helpers/travelerNotificationHelper');
const { gerarReciboBuffer } = require('../helpers/receiptPdf');
const { enviarEmail } = require('../helpers/emailHelper');
const { prepararPagamento, registarPagoSemLugar, registarPagamentoDuplicado } = require('../helpers/lugarRetido');
const { concluirReservaPaga } = require('../helpers/avisosReserva');
const { CAMPOS_PLANO, reservasAbertas, RESPOSTA_RESERVAS_FECHADAS } = require('../helpers/reservaPublica');

/* Reserva paga com tudo o que o recibo e os avisos adiados precisam. */
const COLUNAS_RESERVA_PAGA = '*, units(name), operators(id, name, slug, address, email, phone, currency, language, logo_url, push_subscription)';

/* O lugar desta reserva ja nao existe: nada foi criado nem cobrado. */
function responderLugarPerdido(res) {
  return res.status(409).json({
    error: 'Este lugar já não está disponível. Não foi feita nenhuma cobrança.',
    error_en: 'This place is no longer available. You have not been charged.',
    code: 'HOLD_EXPIRED',
  });
}

/* A reserva ja tem o pagamento registado: nada foi criado nem cobrado outra vez. */
function responderJaPaga(res) {
  return res.status(409).json({
    error: 'Esta reserva já está paga. Não foi feita nenhuma nova cobrança.',
    error_en: 'This booking is already paid. You have not been charged again.',
    code: 'ALREADY_PAID',
  });
}

/* Entrou uma segunda captura para uma reserva ja paga: o operador foi avisado para reembolsar. */
function responderPagamentoDuplicado(res) {
  return res.status(409).json({
    error: 'Este pagamento foi recebido em duplicado. O operador vai reembolsá-lo.',
    error_en: 'This payment was received twice. The operator will refund it.',
    code: 'DUPLICATE_PAYMENT',
  });
}

/* Pago, mas o lugar ja era de outra reserva: o cliente nao pode ver "confirmado". */
function responderPagoSemLugar(res) {
  return res.status(409).json({
    error: 'O pagamento foi recebido, mas o lugar já tinha sido ocupado. O operador vai contactá-lo para o reembolso ou uma nova data.',
    error_en: 'Your payment was received, but the place had already been taken. The operator will contact you about a refund or a new date.',
    code: 'PAID_AFTER_EXPIRY',
  });
}

async function lerReservaPaga(reservationId) {
  const { data } = await supabaseAdmin
    .from('reservations').select(COLUNAS_RESERVA_PAGA).eq('id', reservationId).maybeSingle();
  return data || null;
}

/* Marca o pagamento total com updates condicionais (so reservas vivas e por pagar):
   pendente/confirmada passa a 'confirmed'; com check-in fica paga e mantem 'checked_in'.
   Devolve { data, error } do update que apanhou a linha (data null se nenhum apanhou). */
async function marcarPagamentoTotal(reservationId, campos) {
  const base = { payment_status: 'paid', ...campos, updated_at: new Date().toISOString() };
  const viva = await supabaseAdmin
    .from('reservations')
    .update({ ...base, status: 'confirmed' })
    .eq('id', reservationId)
    .in('status', ['pending', 'confirmed'])
    .neq('payment_status', 'paid')
    .select(COLUNAS_RESERVA_PAGA)
    .maybeSingle();
  if (viva.error || viva.data) return viva;
  return supabaseAdmin
    .from('reservations')
    .update(base)
    .eq('id', reservationId)
    .eq('status', 'checked_in')
    .neq('payment_status', 'paid')
    .select(COLUNAS_RESERVA_PAGA)
    .maybeSingle();
}

/* Envia o recibo real ao cliente no momento exacto da confirmacao do
   pagamento -- ate agora nenhum email era enviado nesse instante (so um
   email de "pedido recebido" antes de pagar, sem referencia unica nem
   dados completos do comerciante). Exigido pelo checklist de validacao
   de site da SISP ("recibo/voucher"). Nunca bloqueia a confirmacao do
   pagamento em si -- falha silenciosamente (so regista no log). */
async function enviarReciboPagamento(reserva) {
  if (!reserva?.customer_email) return;
  try {
    const bookingUrl = reserva.operators?.slug ? `${frontendBase()}/book/${reserva.operators.slug}` : undefined;
    const buffer = await gerarReciboBuffer(reserva, bookingUrl);
    const ref = reserva.id.slice(0, 8).toUpperCase();
    await enviarEmail({
      to: reserva.customer_email,
      subject: `Recibo — reserva com ${reserva.operators?.name || 'o operador'} (Nº ${ref})`,
      text: `Olá ${reserva.customer_name || ''},\n\nO seu pagamento foi confirmado. Em anexo fica o recibo da sua reserva com ${reserva.operators?.name || 'o operador'} (referência ${ref}).\n\nObrigado por usar a SalDesk.`,
      attachments: [{ filename: `recibo-${ref}.pdf`, content: buffer, contentType: 'application/pdf' }],
    });
  } catch (err) {
    console.error('[Recibo] Falha ao gerar/enviar recibo de pagamento:', err.message);
  }
}

/* ─── Valor a cobrar ────────────────────────────────────── */

/* O valor de um pagamento online vem SEMPRE da reserva guardada (total_price, na moeda do
   operador), nunca do browser: antes, quem mexesse no pedido pagava 1 EUR por uma reserva de
   200 EUR e ela ficava paga e confirmada. PayPal cobra em euros, a SISP em escudos (inteiros).
   Mesma taxa da pagina e do recibo (receiptPdf.js). */
const CVE_POR_EUR = 110.265;

function valorEmEur(total, moeda) {
  const t = Number(total) || 0;
  return Math.round((moeda === 'CVE' ? t / CVE_POR_EUR : t) * 100) / 100;
}

function valorEmCve(total, moeda) {
  const t = Number(total) || 0;
  return Math.round(moeda === 'CVE' ? t : t * CVE_POR_EUR);
}

async function lerReservaParaPagamento(reservationId) {
  const { data } = await supabaseAdmin
    .from('reservations')
    .select(`id, operator_id, total_price, operators(currency, ${CAMPOS_PLANO})`)
    .eq('id', reservationId)
    .maybeSingle();
  return data || null;
}

/* ─── PayPal ─────────────────────────────────────────────── */

/* Credenciais PayPal sao por operador (Definicoes > Pagamentos), nunca
   globais da plataforma. */
async function obterCredenciaisPaypal(operatorId) {
  const { data: operatorRow } = await supabaseAdmin
    .from('operators')
    .select('paypal_client_id_enc, paypal_client_secret_enc')
    .eq('id', operatorId)
    .single();

  if (!operatorRow?.paypal_client_id_enc || !operatorRow?.paypal_client_secret_enc) {
    const err = new Error('Credenciais PayPal não configuradas para este operador');
    err.status = 400; err.code = 'PAYPAL_NOT_CONFIGURED';
    throw err;
  }

  return {
    clientId: decrypt(operatorRow.paypal_client_id_enc),
    clientSecret: decrypt(operatorRow.paypal_client_secret_enc),
  };
}

async function publicPaypalClientId(req, res, next) {
  try {
    const { data: operatorRow } = await supabaseAdmin
      .from('operators').select('id, paypal_client_id_enc').eq('slug', req.params.slug).single();
    if (!operatorRow?.paypal_client_id_enc) {
      return res.status(404).json({ error: 'O pagamento por PayPal não está disponível para este operador', code: 'PAYPAL_NOT_CONFIGURED' });
    }
    return res.json({ data: { client_id: decrypt(operatorRow.paypal_client_id_enc) }, message: 'Client ID PayPal' });
  } catch (err) { next(err); }
}

async function createPayPalIntent(req, res, next) {
  try {
    const { reservation_id, amount, currency = 'EUR' } = req.body;
    if (!reservation_id || !amount) {
      return res.status(400).json({ error: 'reservation_id e amount obrigatórios', code: 'MISSING_FIELDS' });
    }
    const { clientId, clientSecret } = await obterCredenciaisPaypal(req.operator.id);
    const order = await createOrder(clientId, clientSecret, amount, currency, `Reserva SalDesk ${reservation_id}`);
    return res.json({ data: { order_id: order.id, status: order.status }, message: 'Order PayPal criada' });
  } catch (err) { next(err); }
}

/* Rota publica — usada pelo cliente na pagina de reserva, sem sessao de operador. */
async function publicCreatePaypalIntent(req, res, next) {
  try {
    /* o 'amount' que a pagina ainda manda e ignorado: o valor vem da reserva */
    const { reservation_id } = req.body;
    if (!reservation_id) {
      return res.status(400).json({ error: 'reservation_id obrigatório', code: 'MISSING_FIELDS' });
    }
    /* Antes de criar a ordem: o lugar ainda e desta reserva (e renova o prazo). */
    const preparado = await prepararPagamento(supabaseAdmin, reservation_id);
    if (preparado.code === 'ALREADY_PAID') return responderJaPaga(res);
    if (!preparado.ok && preparado.code === 'HOLD_EXPIRED') return responderLugarPerdido(res);
    const reserva = preparado.ok ? await lerReservaParaPagamento(reservation_id) : null;
    if (!reserva) return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    /* Subscricao do operador inactiva: sem pagamentos online novos (o operador nao veria a reserva) */
    if (!reservasAbertas(reserva.operators)) return res.status(403).json(RESPOSTA_RESERVAS_FECHADAS);
    const eur = valorEmEur(reserva.total_price, reserva.operators?.currency);
    if (!(eur > 0)) return res.status(400).json({ error: 'Esta reserva não tem valor a pagar', code: 'NOTHING_TO_PAY' });
    const amount = eur.toFixed(2);
    const currency = 'EUR';

    const { clientId, clientSecret } = await obterCredenciaisPaypal(reserva.operator_id);
    let order;
    try {
      order = await createOrder(clientId, clientSecret, amount, currency, `Reserva SalDesk ${reservation_id}`, reservation_id);
    } catch (paypalErr) {
      /* O errorHandler generico nao sabe a que operador/reserva um erro
         pertence -- sem isto, um 401 da PayPal (ex: credenciais invalidas
         desse operador) fica irrastreavel nos logs. */
      console.error(`[PayPal] Falha ao criar order — operator_id=${reserva.operator_id} reservation_id=${reservation_id}:`, paypalErr.message);
      throw paypalErr;
    }
    /* A ordem fica guardada ja aqui: se a captura passar e o servidor falhar a seguir,
       o webhook encontra a reserva por esta ordem e regista o pagamento. */
    const { error: errOrdem } = await supabaseAdmin
      .from('reservations').update({ paypal_order_id: order.id }).eq('id', reservation_id);
    if (errOrdem) throw errOrdem;
    return res.json({ data: { order_id: order.id, status: order.status }, message: 'Order PayPal criada' });
  } catch (err) { next(err); }
}

/* Captura a ordem e regista-a na reserva. Devolve { data, duplicado } (ver registarCapturaPaypal). */
async function confirmarCapturaPaypal(operatorId, orderId, reservationId) {
  const { clientId, clientSecret } = await obterCredenciaisPaypal(operatorId);
  const capture = await captureOrder(clientId, clientSecret, orderId);
  const captureUnit = capture.purchase_units?.[0]?.payments?.captures?.[0];
  return registarCapturaPaypal(reservationId, {
    orderId,
    captureId: captureUnit?.id || null,
    amount: parseFloat(captureUnit?.amount?.value || 0),
  });
}

/* O dinheiro ja entrou (confirmacao do browser ou webhook): regista a captura na reserva.
   - a mesma captura ja registada (pedido ou evento repetido): silencio, nada se escreve;
   - reserva expirada por falta de pagamento: volta a pendente se o lugar ainda estiver livre,
     senao fica paga sem lugar e o operador e avisado para reembolsar ou remarcar;
   - ja paga com outra captura: a reserva nao muda e o operador e avisado em duplicado;
   - por pagar: o total confirma, abaixo do total fica 'partial'; os avisos adiados saem uma vez.
   Devolve { data, duplicado }: duplicado quando esta captura chegou a uma reserva que ja tinha
   outro pagamento registado. */
async function registarCapturaPaypal(reservationId, { orderId, captureId, amount }) {
  const reservaAntes = await lerReservaPaga(reservationId);
  if (!reservaAntes) return { data: null, duplicado: false };
  if (captureId && reservaAntes.paypal_capture_id === captureId) return { data: reservaAntes, duplicado: false };

  /* Ja havia um pagamento registado. A mesma captura fica em silencio; outra captura e
     dinheiro a mais: avisar o operador. */
  const jaRegistado = async () => {
    const actual = await lerReservaPaga(reservationId);
    if (actual && captureId && actual.paypal_capture_id !== captureId) {
      await registarPagamentoDuplicado(supabaseAdmin, reservationId, { metodo: 'paypal', valor: amount, referencia: captureId });
      return { data: actual, duplicado: true };
    }
    return { data: actual, duplicado: false };
  };

  /* O dinheiro ja entrou mas o lugar nao existe: fica registado como pago sem lugar. */
  const pagoSemLugar = async () => {
    console.error(`[PayPal] Pago sem lugar — reservation_id=${reservationId} order_id=${orderId}`);
    await registarPagoSemLugar(supabaseAdmin, reservationId, {
      metodo: 'paypal', valor: amount,
      campos: { paypal_order_id: orderId, paypal_capture_id: captureId },
    });
    return { data: await lerReservaPaga(reservationId), duplicado: false };
  };

  /* O lugar ainda e desta reserva? (repoe uma reserva expirada se o lugar estiver livre) */
  const preparado = await prepararPagamento(supabaseAdmin, reservationId);
  if (preparado.code === 'ALREADY_PAID') return jaRegistado();
  if (preparado.code === 'HOLD_EXPIRED') return pagoSemLugar();

  /* So confirma quando o valor capturado cobre o total da reserva (em euros, ao centimo).
     Abaixo disso fica 'partial' e por confirmar, para o operador ver e tratar. */
  const esperado = valorEmEur(reservaAntes.total_price, reservaAntes.operators?.currency);
  if (amount + 0.01 < esperado) {
    console.error(`[PayPal] Valor capturado abaixo do total — reservation_id=${reservationId} capturado=${amount} esperado=${esperado}`);
    /* So a primeira vez (ainda 'pending'): os avisos adiados saem uma unica vez. */
    const { data: parcial, error: errParcial } = await supabaseAdmin
      .from('reservations')
      .update({
        payment_status: 'partial', payment_method: 'paypal',
        paypal_order_id: orderId, paypal_capture_id: captureId, amount_paid: amount,
        updated_at: new Date().toISOString(),
      })
      .eq('id', reservationId)
      .eq('payment_status', 'pending')
      .select(COLUNAS_RESERVA_PAGA)
      .maybeSingle();
    if (errParcial) throw errParcial;
    if (!parcial) return jaRegistado();
    if (parcial.hold_expires_at) await concluirReservaPaga(parcial, { incompleto: true });
    return { data: parcial, duplicado: false };
  }

  /* Condicional: so marca paga uma reserva ainda viva e por pagar. Se o lugar se perdeu
     entretanto (23P01 da restricao de exclusao, ou a linha ja nao esta viva),
     o dinheiro ja entrou -- fica registado como pago sem lugar para o operador reembolsar. */
  const { data, error } = await marcarPagamentoTotal(reservationId, {
    payment_method: 'paypal',
    /* refundCapture() exige o ID da CAPTURA (captureUnit.id), nao o da
       ordem -- sao valores diferentes na API da PayPal. Guardar os dois:
       paypal_order_id so para referencia/histórico, paypal_capture_id e
       o que o reembolso realmente usa. */
    paypal_order_id: orderId, paypal_capture_id: captureId, amount_paid: amount,
  });

  if (error && error.code !== '23P01') throw error;
  if (error || !data) {
    if (!error) {
      /* Ja estava paga: confirmacao repetida (silencio) ou segunda captura (duplicado). */
      const { data: actual } = await supabaseAdmin
        .from('reservations').select('payment_status').eq('id', reservationId).maybeSingle();
      if (actual?.payment_status === 'paid') return jaRegistado();
    }
    return pagoSemLugar();
  }

  if (data.hold_expires_at) await concluirReservaPaga(data);

  emitToOperator(data.operator_id, 'payment:confirmed', { reservation_id: reservationId, amount, method: 'paypal' });
  if (data.operators?.push_subscription) {
    await notifyOperator(data.operators, { title: 'Pagamento recebido', body: `€${amount} via PayPal`, tag: 'payment', url: '/reservas' });
  }
  criarNotificacaoViajante(
    data.customer_email, 'booking_confirmed',
    `A sua reserva com ${data.operators?.name || 'o operador'} foi confirmada.`,
    `${frontendBase()}/viajante`,
  ).catch(() => {});
  enviarReciboPagamento(data).catch(() => {});

  return { data, duplicado: false };
}

async function confirmPayPalPayment(req, res, next) {
  try {
    const { order_id, reservation_id } = req.body;
    if (!order_id || !reservation_id) {
      return res.status(400).json({ error: 'order_id e reservation_id obrigatórios', code: 'MISSING_FIELDS' });
    }
    const { data } = await confirmarCapturaPaypal(req.operator.id, order_id, reservation_id);
    return res.json({ data, message: 'Pagamento PayPal confirmado' });
  } catch (err) { next(err); }
}

/* Rota publica — o cliente confirma o proprio pagamento apos aprovar no PayPal. */
async function publicConfirmPaypalPayment(req, res, next) {
  try {
    const { order_id, reservation_id } = req.body;
    if (!order_id || !reservation_id) {
      return res.status(400).json({ error: 'order_id e reservation_id obrigatórios', code: 'MISSING_FIELDS' });
    }
    /* Antes de capturar: uma reserva ja paga ou um lugar perdido e recusado sem cobrar nada. */
    const preparado = await prepararPagamento(supabaseAdmin, reservation_id);
    if (preparado.code === 'ALREADY_PAID') return responderJaPaga(res);
    if (!preparado.ok && preparado.code === 'HOLD_EXPIRED') return responderLugarPerdido(res);
    if (!preparado.ok) return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    const { data: reserva } = await supabaseAdmin
      .from('reservations').select('id, operator_id').eq('id', reservation_id).single();
    if (!reserva) return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });

    let data;
    let duplicado;
    try {
      ({ data, duplicado } = await confirmarCapturaPaypal(reserva.operator_id, order_id, reservation_id));
    } catch (paypalErr) {
      console.error(`[PayPal] Falha ao confirmar captura — operator_id=${reserva.operator_id} reservation_id=${reservation_id} order_id=${order_id}:`, paypalErr.message);
      throw paypalErr;
    }
    if (duplicado) return responderPagamentoDuplicado(res);
    if (data?.cancel_reason === 'paid_after_expiry') return responderPagoSemLugar(res);
    return res.json({ data, message: 'Pagamento PayPal confirmado' });
  } catch (err) { next(err); }
}

async function paypalWebhook(req, res, next) {
  res.status(200).json({ received: true });
  try {
    const event = req.body;
    const orderId = event.resource?.supplementary_data?.related_ids?.order_id || event.resource?.id;
    if (!orderId) return;

    /* A conta PayPal (e por isso as credenciais/webhook ID a usar na
       verificacao) e do OPERADOR, nao da plataforma -- tem de se saber a
       que reserva/operador o evento pertence antes de conseguir verificar. */
    let { data: reserva } = await supabaseAdmin
      .from('reservations')
      .select('id, operator_id')
      .eq('paypal_order_id', orderId)
      .maybeSingle();
    /* So se guarda a ultima ordem: uma ordem anterior capturada (cuja confirmacao falhou)
       encontra a reserva pelo custom_id que createOrder lhe pos. A assinatura e verificada
       a seguir com as credenciais do operador desta reserva. */
    const customId = event.resource?.custom_id;
    if (!reserva && customId) {
      ({ data: reserva } = await supabaseAdmin
        .from('reservations')
        .select('id, operator_id')
        .eq('id', customId)
        .maybeSingle());
    }
    if (!reserva) return;

    const { data: operatorRow } = await supabaseAdmin
      .from('operators')
      .select('paypal_client_id_enc, paypal_client_secret_enc, paypal_webhook_id_enc')
      .eq('id', reserva.operator_id)
      .single();

    if (!operatorRow?.paypal_client_id_enc || !operatorRow?.paypal_client_secret_enc || !operatorRow?.paypal_webhook_id_enc) {
      console.warn(`[PayPal Webhook] Operador ${reserva.operator_id} sem Webhook ID configurado — evento ignorado (nao ha como verificar a assinatura).`);
      return;
    }

    const valid = await verifyWebhookSignature(
      decrypt(operatorRow.paypal_client_id_enc),
      decrypt(operatorRow.paypal_client_secret_enc),
      decrypt(operatorRow.paypal_webhook_id_enc),
      req.headers,
      req.body,
    );
    if (!valid) {
      console.error('[PayPal Webhook] Assinatura invalida — evento ignorado.');
      return;
    }

    if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      /* O resource e a propria captura. Mesmo tratamento da confirmacao do browser: se esta
         ja registou a captura nada se repete; se o servidor falhou depois de capturar,
         e aqui que o pagamento fica registado. */
      const captureId = event.resource?.id || null;
      if (!captureId) return;
      await registarCapturaPaypal(reserva.id, {
        orderId, captureId, amount: parseFloat(event.resource?.amount?.value || 0),
      });
    }
  } catch (err) { console.error('[PayPal Webhook]', err.message); }
}

/* ─── SISP (Vinti4) ──────────────────────────────────────────
   Fluxo de redirect: devolvemos ao frontend os campos de um
   formulario que ele auto-submete para a Vinti4; a resposta chega
   depois via POST directo a /payments/sisp/callback. */

/* Partilhado entre a rota autenticada (operador) e a publica (cliente
   na pagina de reserva) — so muda de onde vem o operatorId. Busca tambem os
   dados do cliente da propria reserva (email/telefone/pais) para alimentar
   o purchaseRequest -- nunca inventado, so o que a reserva ja tiver. */
async function prepararPagamentoSisp(operatorId, reservationId, amount) {
  const { data: operatorRow } = await supabaseAdmin
    .from('operators')
    .select('sisp_merchant_id_enc, sisp_api_key_enc')
    .eq('id', operatorId)
    .single();

  if (!operatorRow?.sisp_merchant_id_enc || !operatorRow?.sisp_api_key_enc) {
    const err = new Error('Credenciais SISP não configuradas para este operador');
    err.status = 400; err.code = 'SISP_NOT_CONFIGURED';
    throw err;
  }

  const posID = decrypt(operatorRow.sisp_merchant_id_enc);
  const posAutCode = decrypt(operatorRow.sisp_api_key_enc);
  const apiBase = process.env.API_URL || 'http://localhost:3001';

  const { data: reserva } = await supabaseAdmin
    .from('reservations')
    .select('customer_email, customer_phone, customer_country')
    .eq('id', reservationId)
    .maybeSingle();

  return construirPedidoPagamento({
    posID, posAutCode, amount,
    urlMerchantResponse: `${apiBase}/api/v1/payments/sisp/callback?res=${reservationId}`,
    customer: {
      email: reserva?.customer_email,
      phone: reserva?.customer_phone,
      countryAlpha2: reserva?.customer_country,
    },
  });
}

async function initSisp(req, res, next) {
  try {
    const { reservation_id, amount } = req.body;
    if (!reservation_id || !amount) {
      return res.status(400).json({ error: 'reservation_id e amount obrigatórios', code: 'MISSING_FIELDS' });
    }
    const pedido = await prepararPagamentoSisp(req.operator.id, reservation_id, amount);
    return res.json({ data: { postUrl: pedido.postUrl, fields: pedido.fields }, message: 'Pedido SISP preparado' });
  } catch (err) { next(err); }
}

/* Rota publica — usada pelo cliente na pagina de reserva, sem sessao de operador. */
async function publicInitSisp(req, res, next) {
  try {
    /* o 'amount' que a pagina ainda manda e ignorado: o valor vem da reserva */
    const { reservation_id } = req.body;
    if (!reservation_id) {
      return res.status(400).json({ error: 'reservation_id obrigatório', code: 'MISSING_FIELDS' });
    }
    /* Antes de preparar o pedido ao banco: o lugar ainda e desta reserva (e renova o prazo). */
    const preparado = await prepararPagamento(supabaseAdmin, reservation_id);
    if (preparado.code === 'ALREADY_PAID') return responderJaPaga(res);
    if (!preparado.ok && preparado.code === 'HOLD_EXPIRED') return responderLugarPerdido(res);
    const reserva = preparado.ok ? await lerReservaParaPagamento(reservation_id) : null;
    if (!reserva) return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    /* Subscricao do operador inactiva: sem pagamentos online novos (o operador nao veria a reserva) */
    if (!reservasAbertas(reserva.operators)) return res.status(403).json(RESPOSTA_RESERVAS_FECHADAS);
    const cve = valorEmCve(reserva.total_price, reserva.operators?.currency);
    if (!(cve > 0)) return res.status(400).json({ error: 'Esta reserva não tem valor a pagar', code: 'NOTHING_TO_PAY' });

    const pedido = await prepararPagamentoSisp(reserva.operator_id, reservation_id, cve);
    return res.json({ data: { postUrl: pedido.postUrl, fields: pedido.fields }, message: 'Pedido SISP preparado' });
  } catch (err) { next(err); }
}

async function sispCallback(req, res, next) {
  const reservationId = req.query.res;
  const frontBase = frontendBase();
  try {
    const { data: reserva } = await supabaseAdmin
      .from('reservations')
      .select('id, operator_id, customer_email, total_price, status, cancel_reason, hold_expires_at, payment_status, sisp_transaction_id, operators(name, slug, address, email, phone, currency, logo_url)')
      .eq('id', reservationId)
      .single();

    if (!reserva) return res.redirect(`${frontBase}/book/cancel?erro=processamento`);

    const { data: operatorRow } = await supabaseAdmin
      .from('operators')
      .select('sisp_api_key_enc')
      .eq('id', reserva.operator_id)
      .single();

    const posAutCode = operatorRow?.sisp_api_key_enc ? decrypt(operatorRow.sisp_api_key_enc) : null;
    const resultado = posAutCode ? validarResposta(posAutCode, req.body) : { status: 'error' };

    /* A mesma transaccao ja registada (o browser reenviou a resposta, ou a SISP voltou a chamar):
       nada se escreve nem se avisa -- uma reserva entretanto reembolsada continua reembolsada.
       So se devolve o cliente a pagina que corresponde ao estado actual. */
    if (resultado.status === 'paid' && resultado.transactionID
      && resultado.transactionID === reserva.sisp_transaction_id) {
      if (reserva.cancel_reason === 'paid_after_expiry') {
        return res.redirect(`${frontBase}/book/cancel?res=${reservationId}&erro=lugar`);
      }
      if (reserva.payment_status === 'paid' && reserva.status !== 'cancelled') {
        return res.redirect(`${frontBase}/book/success?res=${reservationId}`);
      }
      if (reserva.payment_status === 'partial') {
        return res.redirect(`${frontBase}/book/cancel?res=${reservationId}&erro=valor`);
      }
      return res.redirect(`${frontBase}/book/cancel?res=${reservationId}`);
    }

    /* Pagamento que chega a uma reserva com outro pagamento ja registado: a mesma transaccao
       (a SISP voltou a chamar) fica em silencio; outra transaccao e dinheiro a mais e o
       operador e avisado para reembolsar. A reserva nao muda. */
    const avisarSeDuplicado = async () => {
      const actual = await lerReservaPaga(reservationId);
      if (actual && resultado.transactionID && actual.sisp_transaction_id !== resultado.transactionID) {
        await registarPagamentoDuplicado(supabaseAdmin, reservationId, {
          metodo: 'sisp', valor: resultado.amount, referencia: resultado.transactionID,
        });
      }
      return actual;
    };

    /* So confirma quando o valor pago cobre o total da reserva (em escudos). Abaixo disso
       fica 'partial' e por confirmar, para o operador ver e tratar. */
    const esperadoCve = valorEmCve(reserva.total_price, reserva.operators?.currency);
    if (resultado.status === 'paid' && Number(resultado.amount) < esperadoCve) {
      console.error(`[SISP Callback] Valor pago abaixo do total — reservation_id=${reservationId} pago=${resultado.amount} esperado=${esperadoCve}`);
      /* So a primeira vez (ainda 'pending'): os avisos adiados saem uma unica vez. */
      const { data: parcial } = await supabaseAdmin
        .from('reservations')
        .update({
          payment_status: 'partial', payment_method: 'sisp',
          sisp_transaction_id: resultado.transactionID, amount_paid: Number(resultado.amount) || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', reservationId)
        .eq('payment_status', 'pending')
        .select(COLUNAS_RESERVA_PAGA)
        .maybeSingle();
      if (!parcial) await avisarSeDuplicado();
      else if (parcial.hold_expires_at) await concluirReservaPaga(parcial, { incompleto: true });
      return res.redirect(`${frontBase}/book/cancel?res=${reservationId}&erro=valor`);
    }

    if (resultado.status === 'paid') {
      const camposSisp = { sisp_transaction_id: resultado.transactionID };
      const lugarPerdido = async () => {
        console.error(`[SISP Callback] Pago sem lugar — reservation_id=${reservationId}`);
        await registarPagoSemLugar(supabaseAdmin, reservationId, { metodo: 'sisp', valor: resultado.amount, campos: camposSisp });
        return res.redirect(`${frontBase}/book/cancel?res=${reservationId}&erro=lugar`);
      };
      /* Ja havia um pagamento registado: nunca e "pago sem lugar" de novo. */
      const jaPago = async () => {
        const actual = await avisarSeDuplicado();
        return actual?.cancel_reason === 'paid_after_expiry'
          ? res.redirect(`${frontBase}/book/cancel?res=${reservationId}&erro=lugar`)
          : res.redirect(`${frontBase}/book/success?res=${reservationId}`);
      };

      /* O lugar ainda e desta reserva? (repoe uma reserva expirada se o lugar estiver livre) */
      const preparado = await prepararPagamento(supabaseAdmin, reservationId);
      if (preparado.code === 'ALREADY_PAID') return jaPago();
      if (!preparado.ok && preparado.code === 'HOLD_EXPIRED') return lugarPerdido();
      if (!preparado.ok) return res.redirect(`${frontBase}/book/cancel?res=${reservationId}&erro=processamento`);

      /* Mesmos updates condicionais do PayPal: so marca paga uma reserva viva e por pagar. */
      const { data: reservaPaga, error: errPaga } = await marcarPagamentoTotal(reservationId, {
        payment_method: 'sisp', ...camposSisp, amount_paid: resultado.amount || null,
      });
      if (errPaga && errPaga.code !== '23P01') throw errPaga;
      if (errPaga || !reservaPaga) {
        if (!errPaga) {
          /* Outra chamada registou o pagamento entretanto. */
          const { data: actual } = await supabaseAdmin
            .from('reservations').select('payment_status').eq('id', reservationId).maybeSingle();
          if (actual?.payment_status === 'paid') return jaPago();
        }
        return lugarPerdido();
      }

      criarNotificacaoViajante(
        reserva.customer_email, 'booking_confirmed',
        `A sua reserva com ${reserva.operators?.name || 'o operador'} foi confirmada.`,
        `${frontBase}/viajante`,
      ).catch(() => {});
      enviarReciboPagamento(reservaPaga).catch(() => {});
      if (reservaPaga.hold_expires_at) await concluirReservaPaga(reservaPaga);
      return res.redirect(`${frontBase}/book/success?res=${reservationId}`);
    }

    if (resultado.status === 'cancelled') {
      return res.redirect(`${frontBase}/book/cancel?res=${reservationId}`);
    }

    console.error('[SISP Callback] Pagamento nao validado:', resultado.status, resultado.errorDescription || '');
    return res.redirect(`${frontBase}/book/cancel?res=${reservationId}&erro=${resultado.status}`);
  } catch (err) {
    /* Falha do nosso lado: o banco pode ter cobrado -- a pagina nunca diz "nao houve cobranca" */
    console.error('[SISP Callback] Erro:', err.message);
    return res.redirect(`${frontBase}/book/cancel?res=${reservationId}&erro=processamento`);
  }
}

/* ─── Manual + Histórico ────────────────────────────────── */

/* Pagamentos recebidos fora da plataforma; PayPal e SISP so entram pelo proprio fluxo online. */
const METODOS_MANUAIS = ['cash', 'transfer'];

async function registerManualPayment(req, res, next) {
  try {
    const { reservation_id, amount, method } = req.body;
    if (!reservation_id || amount == null || amount === '' || !method) {
      return res.status(400).json({ error: 'reservation_id, amount e method obrigatórios', code: 'MISSING_FIELDS' });
    }
    /* reservations nao tem coluna "total_amount" -- a coluna real e
       "total_price". Este select falhava sempre (coluna inexistente),
       fazendo o registo de pagamento manual devolver um falso 404 antes
       mesmo de tentar gravar. (notes_internal existe -- ver migracao
       reservations_notes_split_and_no_show -- so nao e usada aqui.) */
    const valor = Number(amount);
    if (!Number.isFinite(valor) || valor <= 0) {
      return res.status(400).json({ error: 'O valor tem de ser maior que zero.', code: 'INVALID_AMOUNT' });
    }
    if (!METODOS_MANUAIS.includes(method)) {
      return res.status(400).json({ error: 'Método de pagamento inválido. Use dinheiro ou transferência.', code: 'INVALID_METHOD' });
    }
    const { data: reserva } = await supabaseAdmin.from('reservations').select('total_price, amount_paid, status, payment_status').eq('id', reservation_id).eq('operator_id', req.operator.id).single();
    if (!reserva) return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    if (reserva.status === 'cancelled' || reserva.payment_status === 'refunded') {
      return res.status(409).json({ error: 'Esta reserva está cancelada ou reembolsada e não pode receber pagamentos.', code: 'RESERVATION_NOT_PAYABLE' });
    }

    const jaPago = Number(reserva.amount_paid || 0);
    const total  = Number(reserva.total_price || 0);
    const emFalta = Math.round((total - jaPago) * 100) / 100;
    if (valor > emFalta + 0.005) {
      return res.status(400).json({ error: `O valor é maior do que o que falta pagar (${emFalta.toFixed(2)}).`, code: 'AMOUNT_TOO_HIGH' });
    }

    const newPaid = Math.round((jaPago + valor) * 100) / 100;
    const isPaid  = newPaid >= total - 0.005;

    const { data, error } = await supabaseAdmin
      .from('reservations')
      .update({
        amount_paid: newPaid, payment_method: method,
        payment_status: isPaid ? 'paid' : 'partial',
        updated_at: new Date().toISOString(),
      })
      .eq('id', reservation_id)
      .select().single();
    if (error) throw error;
    return res.json({ data, message: 'Pagamento manual registado' });
  } catch (err) { next(err); }
}

async function getHistory(req, res, next) {
  try {
    const { from, to } = req.query;
    let q = supabaseAdmin
      .from('reservations')
      .select('id, customer_name, total_price, amount_paid, payment_status, payment_method, check_in, units(name)')
      .eq('operator_id', req.operator.id)
      .not('payment_status', 'eq', 'pending')
      .order('updated_at', { ascending: false });
    if (from) q = q.gte('check_in', from);
    if (to)   q = q.lte('check_in', to);
    const { data, error } = await q;
    if (error) throw error;
    return res.json({ data, message: 'Histórico listado' });
  } catch (err) { next(err); }
}

async function refund(req, res, next) {
  try {
    const { reservation_id, amount, reason } = req.body;
    const { data: reserva } = await supabaseAdmin.from('reservations').select('paypal_capture_id, payment_method, payment_status, total_price, customer_email, notes_internal, operators(name)').eq('id', reservation_id).eq('operator_id', req.operator.id).single();
    if (!reserva) return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    /* Sem pagamento recebido (ou ja reembolsada) nao ha o que devolver, e o cliente seria avisado de um reembolso */
    if (!['paid', 'partial'].includes(reserva.payment_status)) {
      return res.status(409).json({ error: 'Esta reserva não tem pagamento para reembolsar.', code: 'NOTHING_TO_REFUND' });
    }

    if (reserva.payment_method === 'paypal') {
      if (!reserva.paypal_capture_id) {
        /* Reserva paga antes desta correcao (ver database/040) -- nao temos o
           ID da captura, so o da ordem, que a API de reembolso da PayPal
           rejeita. Nao adivinhar: pedir reembolso manual pelo dashboard. */
        return res.status(400).json({
          error: 'Esta reserva não tem o ID de captura PayPal guardado. Reembolse manualmente pelo dashboard da PayPal.',
          code: 'PAYPAL_CAPTURE_ID_MISSING',
        });
      }
      const { clientId, clientSecret } = await obterCredenciaisPaypal(req.operator.id);
      await refundCapture(clientId, clientSecret, reserva.paypal_capture_id, amount);
    }

    /* notes_internal tambem guarda o checklist de entrega/recolha do rent-a-car
       (JSON) para esta mesma reserva -- nunca sobrescrever, so acrescentar o
       motivo do reembolso a seguir ao que ja la estiver. */
    const refundNote = `Reembolso: ${reason || 'sem motivo indicado'}`;
    const novoNotesInternal = reserva.notes_internal ? `${reserva.notes_internal}\n${refundNote}` : refundNote;
    await supabaseAdmin
      .from('reservations')
      .update({ payment_status: 'refunded', notes_internal: novoNotesInternal, updated_at: new Date().toISOString() })
      .eq('id', reservation_id);
    criarNotificacaoViajante(
      reserva.customer_email, 'refund',
      `O pagamento da sua reserva com ${reserva.operators?.name || 'o operador'} foi reembolsado.`,
      `${frontendBase()}/viajante`,
    ).catch(() => {});

    return res.json({ data: null, message: 'Reembolso processado' });
  } catch (err) { next(err); }
}

module.exports = {
  createPayPalIntent, confirmPayPalPayment, paypalWebhook,
  publicPaypalClientId, publicCreatePaypalIntent, publicConfirmPaypalPayment,
  initSisp, publicInitSisp, sispCallback,
  registerManualPayment, getHistory, refund,
};
