const { supabaseAdmin } = require('../config/supabase');
const { obterOuCriarCliente } = require('../helpers/customerHelper');
const { criarNotificacaoViajante } = require('../helpers/travelerNotificationHelper');
const { aoCancelarReservaDoVendedor } = require('../helpers/cancelamentoParceiro');
const { cancelarAtribuicoesDaReserva } = require('../helpers/atribuicoesReserva');
const { frontendBase } = require('../utils/urls');
const { criarAviso } = require('../helpers/textosAvisos');

const NOME_CANAL = { viator: 'Viator', getyourguide: 'GetYourGuide' };

const ehAlteracao = (evento) => /amend|update|modif|change/i.test(String(evento || ''));
const ehCancelamento = (evento) => /cancel/i.test(String(evento || ''));

/* Normaliza payload Viator → estrutura interna */
function normalizarViator(payload) {
  const b = payload.booking || payload;
  return {
    externalRef:   b.bookingRef || b.ref || null,
    eventType:     payload.event || 'booking_new',
    customerName:  b.leadTraveller?.name || b.customer?.name || 'Viator Guest',
    customerEmail: b.leadTraveller?.email || b.customer?.email || null,
    customerPhone: b.leadTraveller?.phone || null,
    checkIn:       b.travelDate || b.date || null,
    checkOut:      b.travelDate || b.date || null,
    guests:        b.numTravellers || b.pax || 1,
    totalPrice:    Number(b.totalAmount?.amount || b.price || 0),
    currency:      b.totalAmount?.currency || 'EUR',
    productCode:   b.productCode || null,
    status:        mapViatorStatus(payload.event),
  };
}

/* Normaliza payload GYG → estrutura interna */
function normalizarGyg(payload) {
  const b = payload.booking || payload;
  return {
    externalRef:   String(b.id || b.booking_id || ''),
    eventType:     payload.event || 'booking_new',
    customerName:  `${b.customer?.first_name || ''} ${b.customer?.last_name || ''}`.trim() || 'GYG Guest',
    customerEmail: b.customer?.email || null,
    customerPhone: b.customer?.phone || null,
    checkIn:       b.date_time || b.start_date || null,
    checkOut:      b.date_time || b.end_date || null,
    guests:        b.participants || b.pax || 1,
    totalPrice:    Number(b.price?.amount || b.total || 0),
    currency:      b.price?.currency || 'EUR',
    productCode:   String(b.tour_id || b.activity_id || ''),
    status:        ehCancelamento(payload.event) || ehCancelamento(b.status) ? 'cancelled' : mapGygStatus(b.status || payload.event),
  };
}

function mapViatorStatus(event) {
  if (ehCancelamento(event)) return 'cancelled';
  const map = {
    BOOKING_CONFIRMED: 'confirmed',
    BOOKING_AMENDED:   'confirmed',
    BOOKING_CANCELLED: 'cancelled',
    booking_new:       'confirmed',
    booking_cancelled: 'cancelled',
  };
  return map[event] || 'pending';
}

function mapGygStatus(s) {
  const map = {
    confirmed: 'confirmed', pending: 'pending',
    cancelled: 'cancelled', booked: 'confirmed',
  };
  return map[s] || 'confirmed';
}

/* Encontra a unidade do operador correspondente ao produto OTA.
   Prioriza o mapeamento explicito units.ota_product_ids[channel] == productCode.
   So recorre a "unica unidade activa" quando nao ha ambiguidade possivel —
   caso contrario falha com uma razao clara em vez de adivinhar a unidade. */
async function encontrarUnidade(operatorId, channel, productCode) {
  const { data: units } = await supabaseAdmin
    .from('units')
    .select('id, name, ota_product_ids')
    .eq('operator_id', operatorId)
    .eq('status', 'active');

  const activas = units || [];
  if (activas.length === 0) {
    return { unit: null, reason: 'Nenhuma unidade activa encontrada' };
  }

  if (productCode) {
    const match = activas.find((u) => String(u.ota_product_ids?.[channel] || '').trim() === String(productCode));
    if (match) return { unit: match, reason: null };
  }

  if (activas.length === 1) {
    return { unit: activas[0], reason: null };
  }

  return {
    unit: null,
    reason: productCode
      ? `Produto OTA "${productCode}" não está mapeado a nenhuma unidade (operador tem ${activas.length} unidades activas). Configure o ID do produto na unidade correspondente.`
      : `Payload sem código de produto e o operador tem ${activas.length} unidades activas — impossível determinar a unidade sem ambiguidade.`,
  };
}

/* Reserva ja importada com esta referencia. A nota pode ter texto a mais do operador e uma
   referencia pode ser o inicio de outra (B1 / B12): compara-se a referencia inteira. */
async function encontrarReserva(operatorId, channel, externalRef) {
  if (!externalRef) return null;
  const marca = `Ref. OTA: ${externalRef}`;
  const { data, error } = await supabaseAdmin
    .from('reservations')
    .select('id, customer_name, status, notes')
    .eq('operator_id', operatorId)
    .eq('source', channel)
    .like('notes', `%${marca}%`);
  if (error) throw error;
  const iguais = (data || []).filter((r) => {
    const i = String(r.notes || '').indexOf(marca);
    return i >= 0 && !/[\w-]/.test(r.notes[i + marca.length] || ' ');
  });
  return iguais.find((r) => r.status !== 'cancelled') || iguais[0] || null;
}

/* operador: { id, language }. O texto vai na lingua do operador (sem lingua, portugues). */
function notificar(operador, tipo, chave, params, reservaId) {
  criarAviso(supabaseAdmin, {
    operador,
    tipo,
    chave,
    params,
    link: `/reservas/${reservaId}`,
  }).then(({ error: notifErr }) => {
    if (notifErr) console.error('[Notificacao] Erro ao criar notificacao:', notifErr.message);
  });
}

async function processWebhookJob({ data }) {
  const { channel, operatorId, payload, externalRef } = data;

  let normalizado;
  try {
    normalizado = channel === 'viator' ? normalizarViator(payload) : normalizarGyg(payload);
  } catch (err) {
    await registarFalha(operatorId, channel, externalRef, `Erro a normalizar payload: ${err.message}`);
    return;
  }

  const { data: operatorRow } = await supabaseAdmin.from('operators').select('name, language').eq('id', operatorId).single();
  const operatorName = operatorRow?.name || 'o operador';
  const operadorAviso = { id: operatorId, language: operatorRow?.language };
  const canal = NOME_CANAL[channel] || channel;

  const existente = await encontrarReserva(operatorId, channel, externalRef);

  /* Cancelamentos */
  if (normalizado.status === 'cancelled') {
    if (existente && existente.status !== 'cancelled') {
      const { data: cancelada, error: errCancelar } = await supabaseAdmin
        .from('reservations')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', existente.id)
        .eq('operator_id', operatorId)
        .select('id, customer_name')
        .maybeSingle();
      if (errCancelar) throw errCancelar; // a fila volta a tentar

      if (cancelada) {
        /* Guia e condutor deixam de ver o servico. Em fundo, como o resto. */
        cancelarAtribuicoesDaReserva(operatorId, cancelada.id)
          .catch((err) => console.error('[Atribuicoes] Erro ao cancelar atribuicoes da reserva cancelada via webhook:', err.message));
        /* Servicos de parceiros juntos a esta reserva seguem a regra do vendedor. Em fundo:
           nunca atrasa nem faz falhar o webhook. */
        aoCancelarReservaDoVendedor({ id: operatorId, name: operatorRow?.name || 'Um parceiro' }, cancelada.id)
          .catch((err) => console.error('[Parceiros] Erro ao tratar servicos de parceiro da reserva cancelada via webhook:', err.message));

        notificar(operadorAviso, 'cancellation', 'reserva_cancelada_ota', { cliente: cancelada.customer_name, canal }, cancelada.id);
        criarNotificacaoViajante(
          normalizado.customerEmail, 'cancelled',
          `A sua reserva com ${operatorName} foi cancelada.`,
          `${frontendBase()}/viajante`,
        ).catch(() => {});
      }
    }
    await actualizarLog(operatorId, channel, externalRef, 'processed', existente ? null : 'Nenhuma reserva com esta referência');
    return;
  }

  const checkIn  = normalizado.checkIn  ? normalizado.checkIn.split('T')[0]  : null;
  const checkOut = (normalizado.checkOut ? normalizado.checkOut.split('T')[0] : null) || checkIn;

  if (existente && existente.status !== 'cancelled') {
    /* Alteracao: muda a reserva que ja existe, nunca cria outra */
    if (ehAlteracao(normalizado.eventType)) {
      const { error: errAlterar } = await supabaseAdmin.from('reservations').update({
        ...(checkIn ? { check_in: checkIn, check_out: checkOut } : {}),
        guests: normalizado.guests,
        ...(normalizado.totalPrice > 0 ? { total_price: normalizado.totalPrice } : {}),
        updated_at: new Date().toISOString(),
      }).eq('id', existente.id).eq('operator_id', operatorId);
      if (errAlterar) {
        await registarFalha(operatorId, channel, externalRef, `Erro ao alterar reserva: ${errAlterar.message}`, existente.customer_name);
        return;
      }
      notificar(operadorAviso, 'new_booking', 'reserva_alterada_ota', { cliente: existente.customer_name, canal }, existente.id);
    }
    /* Sem alteracao e a mesma reserva enviada outra vez: nada a fazer */
    await actualizarLog(operatorId, channel, externalRef, 'processed', null);
    return;
  }

  /* Criar/obter cliente */
  let customer;
  try {
    if (!normalizado.customerEmail) throw new Error('Email em falta no payload');
    customer = await obterOuCriarCliente(operatorId, {
      name:         normalizado.customerName,
      email:        normalizado.customerEmail,
      phone:        normalizado.customerPhone,
      country_code: null,
    });
  } catch (err) {
    await registarFalha(operatorId, channel, externalRef, `Erro CRM: ${err.message}`, normalizado.customerName);
    return;
  }

  /* Encontrar unidade */
  const { unit, reason } = await encontrarUnidade(operatorId, channel, normalizado.productCode);
  if (!unit) {
    await registarFalha(operatorId, channel, externalRef, reason || 'Nenhuma unidade activa encontrada', normalizado.customerName);
    return;
  }

  /* Criar reserva */
  try {
    const { data: criada, error: errCriar } = await supabaseAdmin.from('reservations').insert({
      operator_id:    operatorId,
      unit_id:        unit.id,
      customer_id:    customer.id,
      customer_name:  normalizado.customerName,
      customer_email: normalizado.customerEmail,
      customer_phone: normalizado.customerPhone,
      check_in:       checkIn,
      check_out:      checkOut,
      guests:         normalizado.guests,
      total_price:    normalizado.totalPrice,
      status:         normalizado.status,
      source:         channel,
      notes: externalRef ? `Ref. OTA: ${externalRef}` : null,
    }).select('id').single();
    if (errCriar) throw errCriar;

    notificar(operadorAviso, 'new_booking', 'nova_reserva', { cliente: normalizado.customerName, canal, unidade: unit.name }, criada.id);

    criarNotificacaoViajante(
      normalizado.customerEmail, 'booking_confirmed',
      `A sua reserva com ${operatorName} foi confirmada.`,
      `${frontendBase()}/viajante`,
    ).catch(() => {});

    await actualizarLog(operatorId, channel, externalRef, 'processed', null);
  } catch (err) {
    await registarFalha(operatorId, channel, externalRef, `Erro ao criar reserva: ${err.message}`, normalizado.customerName);
  }
}

async function actualizarLog(operatorId, channel, externalRef, status, errorMsg) {
  if (!externalRef) return;
  await supabaseAdmin
    .from('integration_logs')
    .update({ status, error_message: errorMsg || null })
    .eq('operator_id', operatorId)
    .eq('channel', channel)
    .eq('external_ref', externalRef)
    .eq('status', 'received');
}

/* Uma reserva OTA real que falha a importar nao pode desaparecer em
   silencio -- regista o log (ja existente) e cria tambem uma notificacao
   real para o operador, mesmo padrao ja usado no cancelamento acima. */
async function registarFalha(operatorId, channel, externalRef, motivo, customerName) {
  await actualizarLog(operatorId, channel, externalRef, 'failed', motivo);
  /* Na lingua do operador; o motivo (erro tecnico) vai tal como ficou no registo */
  await criarAviso(supabaseAdmin, {
    operador: operatorId,
    tipo: 'ota_import_failed',
    chave: 'importacao_falhou',
    params: { cliente: customerName, canal: NOME_CANAL[channel] || channel, motivo },
    link: '/integracoes',
  }).then(({ error: notifErr }) => {
    if (notifErr) console.error('[Notificacao] Erro ao criar notificacao de falha OTA:', notifErr.message);
  });
}

module.exports = { processWebhookJob, ehAlteracao };
