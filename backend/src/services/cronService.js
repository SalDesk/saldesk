const cron = require('node-cron');
const { enviarPedidosAutomaticos } = require('./pedidoAvaliacaoService');
const { supabaseAdmin } = require('../config/supabase');
const { enviarEmail } = require('../helpers/emailHelper');
// WhatsApp: as automacoes entram na outbox da camada de mensagens (wa.me: o humano abre o link).
// O helpers/whatsappHelper.js (Cloud API directa, numero global) fica so para o chat do painel.
const { enfileirarAutomacao } = require('../messaging/service');
const { nomeDoGuia } = require('../messaging/context');
const { expirarReservasNaoPagas } = require('../helpers/lugarRetido');
const { avisarGyg } = require('./gygAviso');

// Variáveis das mensagens (modelos prontos e formulário manual): ver helpers/automationTemplate.js
const { renderTemplate, encontroOuRecolha } = require('../helpers/automationTemplate');
const { FONTES_DIRECTAS, ESTADOS_AVALIAVEIS, hojeCaboVerde } = require('../helpers/pedidoAvaliacao');
const { isPlanActive } = require('../helpers/planoActivo');
const { detectarIdioma } = require('../helpers/languageHelper');
const { frontendBase } = require('../utils/urls');

/* Quem pode enviar: nunca contas demo, o operador interno nem contas com o plano parado (estas nem
   conseguem abrir o painel para desligar as automacoes). */
function operadorPodeEnviar(op) {
  if (!op || op.is_demo) return false;
  if (process.env.WANDR_INTERNAL_OPERATOR_ID && op.id === process.env.WANDR_INTERNAL_OPERATOR_ID) return false;
  return isPlanActive(op);
}

/* O antigo modelo "Pedido de avaliacao" (email, 1 dia depois) nao tinha link e duplicava o pedido de
   avaliacao com link (pagina Feedback, servico pedidoAvaliacaoService): deixou de enviar. */
function ePedidoAvaliacaoAntigo(auto) {
  return auto.trigger_type === 'days_after_checkout' && Number(auto.trigger_days) === 1 && auto.channel === 'email';
}

function addDias(dataStr, dias) {
  const d = new Date(dataStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().split('T')[0];
}

async function processarAutomacoes() {
  console.log('[Cron] A processar automações...');

  /* o dia de Cabo Verde: em UTC, as 23h ja e o dia seguinte e os lembretes saiam um dia antes */
  const hoje = hojeCaboVerde();

  const { data: automations, error } = await supabaseAdmin
    .from('automations')
    .select('*, operators(id, name, email, slug, is_demo, plan_status, trial_ends_at, plan_paid_until)')
    .eq('active', true);

  if (error) {
    console.error('[Cron] Erro ao carregar automações:', error.message);
    return;
  }

  for (const auto of automations || []) {
    if (!operadorPodeEnviar(auto.operators) || ePedidoAvaliacaoAntigo(auto)) continue;
    try {
      await processarUmaAutomacao(auto, hoje);
    } catch (err) {
      console.error(`[Cron] Erro na automação ${auto.id}:`, err.message);
    }
  }

  console.log('[Cron] Automações processadas.');
}

async function processarUmaAutomacao(auto, hoje) {
  let q = supabaseAdmin
    .from('reservations')
    .select('id, customer_id, customer_name, customer_email, customer_phone, customer_country, check_in, check_out, start_time, pickup_name, pickup_time, total_price, customers(language, phone), units(name, description)')
    .eq('operator_id', auto.operators.id)
    .neq('status', 'cancelled')
    /* So reservas directas: as de parceiro (o cliente e o outro operador) e as de OTA (as regras delas
       proibem contactar o cliente fora da plataforma) nunca recebem automacoes */
    .in('source', FONTES_DIRECTAS);

  switch (auto.trigger_type) {
    case 'booking_confirmed':
      // Reservas confirmadas criadas depois desta automação, de tours que ainda não aconteceram
      q = q.eq('status', 'confirmed').gte('created_at', auto.created_at).gte('check_in', hoje);
      break;
    case 'checkin_reminder':
      // Reservas com check-in amanhã
      q = q.eq('check_in', addDias(hoje, 1)).in('status', ['confirmed', 'checked_in']);
      break;
    case 'checkout_thanks':
      // Reservas com check-out ontem
      q = q.eq('check_out', addDias(hoje, -1)).in('status', ESTADOS_AVALIAVEIS);
      break;
    case 'days_before_checkin':
      q = q
        .eq('check_in', addDias(hoje, auto.trigger_days))
        .in('status', ['confirmed', 'checked_in']);
      break;
    case 'days_after_checkout':
      q = q
        .eq('check_out', addDias(hoje, -auto.trigger_days))
        // o tour acabou mesmo sem o operador marcar o check-out
        .in('status', ESTADOS_AVALIAVEIS);
      break;
    default:
      return;
  }

  const { data: reservas, error: erroReservas } = await q;
  if (erroReservas) throw erroReservas;
  if (!reservas?.length) return;

  /* Reservas ja processadas por esta automacao (so as encontradas: sem o limite de 1000 linhas).
     Sem esta lista os mesmos emails seguiam outra vez a cada hora. */
  const { data: logs, error: erroLogs } = await supabaseAdmin
    .from('automation_logs')
    .select('reservation_id')
    .eq('automation_id', auto.id)
    .in('reservation_id', reservas.map((r) => r.id));
  if (erroLogs) throw erroLogs;

  const jaEnviados = new Set((logs || []).map((l) => l.reservation_id));
  const pendentes = reservas.filter((r) => !jaEnviados.has(r.id));

  for (const reserva of pendentes) {
    await enviarMensagem(auto, reserva);
  }
}

async function enviarMensagem(auto, reserva) {
  /* lingua da ficha do cliente, senao a do pais da reserva; so ha texto PT e EN */
  const idioma = (reserva.customers?.language || detectarIdioma(reserva.customer_country)) === 'pt' ? 'pt' : 'en';
  const dados = {
    customer_name: reserva.customer_name,
    unit_name: reserva.units?.name,
    check_in: reserva.check_in,
    check_out: reserva.check_out,
    start_time: reserva.start_time,
    total_price: reserva.total_price,
    // a consulta das reservas nao traz o operador: vem da propria automacao
    operator_name: auto.operators?.name,
    guide_name: await nomeDoGuia(reserva.id),
    meeting_point: encontroOuRecolha(reserva, idioma),
    booking_link: auto.operators?.slug ? `${frontendBase()}/book/${auto.operators.slug}` : '',
  };
  const mensagem = renderTemplate(idioma === 'en' ? auto.message_en : auto.message_pt, dados);

  let status = 'sent';
  let errorMessage = null;

  try {
    if (auto.channel === 'email') {
      const subject = renderTemplate(idioma === 'en'
        ? (auto.subject_en || auto.subject?.replace('(PT)', '').trim() || 'Message from SalDesk')
        : (auto.subject || 'Mensagem SalDesk'), dados);

      /* sai com o nome do operador e as respostas do cliente vao para ele */
      await enviarEmail({
        to: reserva.customer_email, subject, text: mensagem,
        fromName: auto.operators?.name || undefined, replyTo: auto.operators?.email || undefined,
      });
    } else if (auto.channel === 'whatsapp') {
      // Fica na outbox ate alguem abrir o link no painel (status 'sent' aqui = preparada).
      await enfileirarAutomacao({
        operatorId: auto.operators.id,
        reservationId: reserva.id,
        automationId: auto.id,
        to: reserva.customer_phone || reserva.customers?.phone,
        locale: idioma,
        text: mensagem,
        display: { customerName: reserva.customer_name, tourName: reserva.units?.name || null, date: reserva.check_in },
      });
    }
  } catch (err) {
    status = 'failed';
    errorMessage = err.message;
    console.error(`[Cron] Falha ao enviar para reserva ${reserva.id}:`, err.message);
  }

  const { error: erroRegisto } = await supabaseAdmin.from('automation_logs').insert({
    automation_id: auto.id,
    reservation_id: reserva.id,
    customer_id: reserva.customer_id || null,
    channel: auto.channel,
    status,
    error_message: errorMessage
  });
  if (erroRegisto) console.error(`[Cron] Envio da reserva ${reserva.id} nao registado:`, erroRegisto.message);
}

/* ══════════════════════════════════════════
   ALERTAS DE EXPIRACAO — RH (documentos/certificacoes)
   Um email por operador por dia, com tudo o que expira nos proximos 7
   dias (ou ja expirado). Dedupe via staff_hr_alerts: cada item so gera
   um alerta por (kind, item_id, expiry_date) -- se o operador renovar o
   documento a data muda e o alerta liberta-se sozinho.
══════════════════════════════════════════ */
async function processarAlertasExpiracaoRH() {
  console.log('[Cron] A processar alertas de expiracao de RH...');

  const hoje = new Date().toISOString().split('T')[0];
  const em7Dias = addDias(hoje, 7);

  const [{ data: docs, error: erroDocs }, { data: certs, error: erroCerts }, { data: jaEnviados, error: erroEnviados }] = await Promise.all([
    supabaseAdmin.from('staff_documents')
      .select('id, name, expiry_date, operator_id, staff(name)')
      .not('expiry_date', 'is', null).lte('expiry_date', em7Dias),
    supabaseAdmin.from('staff_certifications')
      .select('id, name, expiry_date, operator_id, staff(name)')
      .not('expiry_date', 'is', null).lte('expiry_date', em7Dias),
    supabaseAdmin.from('staff_hr_alerts').select('kind, item_id, expiry_date'),
  ]);

  /* sem a lista do que ja foi avisado, os mesmos emails seguiam outra vez */
  const erro = erroDocs || erroCerts || erroEnviados;
  if (erro) { console.error('[Cron] Erro ao carregar alertas de RH:', erro.message); return; }

  const enviadoSet = new Set((jaEnviados || []).map((a) => `${a.kind}:${a.item_id}:${a.expiry_date}`));
  const items = [
    ...(docs || []).map((d) => ({ kind: 'document', ...d })),
    ...(certs || []).map((c) => ({ kind: 'certification', ...c })),
  ].filter((i) => !enviadoSet.has(`${i.kind}:${i.id}:${i.expiry_date}`));

  if (!items.length) { console.log('[Cron] Sem alertas de RH novos.'); return; }

  const porOperador = {};
  for (const item of items) {
    (porOperador[item.operator_id] ||= []).push(item);
  }

  const operatorIds = Object.keys(porOperador);
  const { data: operators, error: erroOperadores } = await supabaseAdmin
    .from('operators').select('id, name, email, language').in('id', operatorIds);
  if (erroOperadores) { console.error('[Cron] Erro ao carregar operadores para alertas de RH:', erroOperadores.message); return; }
  const operatorById = Object.fromEntries((operators || []).map((o) => [o.id, o]));

  for (const operatorId of operatorIds) {
    const op = operatorById[operatorId];
    if (!op?.email) continue;
    try {
      await enviarAlertaRH(op, porOperador[operatorId], hoje);
      const logs = porOperador[operatorId].map((i) => ({
        operator_id: operatorId, kind: i.kind, item_id: i.id, expiry_date: i.expiry_date,
      }));
      const { error: erroLogs } = await supabaseAdmin.from('staff_hr_alerts').insert(logs);
      if (erroLogs) throw erroLogs;
    } catch (err) {
      console.error(`[Cron] Falha ao enviar alerta de RH para operador ${operatorId}:`, err.message);
    }
  }

  console.log(`[Cron] Alertas de RH enviados a ${operatorIds.length} operador(es).`);
}

async function enviarAlertaRH(operator, items, hoje) {
  const idioma = operator.language || 'pt';
  const linhas = items
    .sort((a, b) => new Date(a.expiry_date) - new Date(b.expiry_date))
    .map((i) => {
      const estado = i.expiry_date < hoje
        ? (idioma === 'en' ? 'EXPIRED' : 'EXPIRADO')
        : (idioma === 'en' ? 'expires' : 'expira em');
      return `- ${i.staff?.name || '?'}: "${i.name}" — ${estado} ${i.expiry_date}`;
    })
    .join('\n');

  const subject = idioma === 'en'
    ? `SalDesk RH: ${items.length} document(s)/certification(s) expiring soon`
    : `SalDesk RH: ${items.length} documento(s)/certificação(ões) a expirar`;

  const text = idioma === 'en'
    ? `Hello ${operator.name},\n\nThe following staff documents/certifications are expiring soon or already expired:\n\n${linhas}\n\nRenew them from the RH section of your SalDesk dashboard.`
    : `Olá ${operator.name},\n\nOs seguintes documentos/certificações de colaboradores estão a expirar em breve ou já expiraram:\n\n${linhas}\n\nRenove-os na secção RH do seu painel SalDesk.`;

  await enviarEmail({ to: operator.email, subject, text });
}

/* Pedido automatico de avaliacao (e-mail), uma vez por dia */
async function processarPedidosAvaliacao() {
  try {
    await enviarPedidosAutomaticos();
  } catch (err) {
    console.error('[Cron] Erro nos pedidos de avaliacao:', err.message);
  }
}

/* Expira reservas com cartao cujo lugar retido (30 min) venceu sem pagamento */
async function expirarRetencoes() {
  try {
    const n = await expirarReservasNaoPagas(supabaseAdmin);
    if (n) console.log(`[Cron] ${n} reserva(s) com pagamento não concluído expirada(s).`);
  } catch (err) {
    console.error('[Cron] Erro ao expirar retenções:', err.message);
  }
}

/* Retidos da GetYourGuide (reserve sem book) fora do prazo passam a 'expired'. Devolve quantos mudaram;
   se falhar, fica no log e a corrida seguinte volta a tentar. */
async function expirarRetidosGyg() {
  try {
    const agora = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from('ota_reservation_holds')
      .update({ status: 'expired', updated_at: agora })
      .eq('status', 'held')
      .lt('expires_at', agora)
      .select('id, unit_id');
    if (error) throw error;
    new Set((data || []).map((h) => h.unit_id)).forEach((unitId) => avisarGyg(unitId));
    const n = (data || []).length;
    if (n) console.log(`[Cron] ${n} retido(s) da GetYourGuide expirado(s).`);
    return n;
  } catch (err) {
    console.error('[Cron] Erro ao expirar retidos da GetYourGuide:', err.message);
    return 0;
  }
}

function iniciarCron() {
  cron.schedule('0 * * * *', processarAutomacoes, { timezone: 'Atlantic/Cape_Verde' });
  cron.schedule('0 8 * * *', processarAlertasExpiracaoRH, { timezone: 'Atlantic/Cape_Verde' });
  cron.schedule('0 10 * * *', processarPedidosAvaliacao, { timezone: 'Atlantic/Cape_Verde' });
  cron.schedule('*/5 * * * *', expirarRetencoes, { timezone: 'Atlantic/Cape_Verde' });
  cron.schedule('*/5 * * * *', expirarRetidosGyg, { timezone: 'Atlantic/Cape_Verde' });
  console.log('[Cron] Servicos iniciados — automacoes (1h) + alertas RH (diario 08h) + pedidos de avaliacao (diario 10h) + expiracao de retencoes e de retidos GYG (5min)');
}

module.exports = { iniciarCron, processarAutomacoes, processarAlertasExpiracaoRH, processarPedidosAvaliacao, expirarRetencoes, expirarRetidosGyg };
