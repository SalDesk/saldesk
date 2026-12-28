// Cancelamentos das reservas entre parceiros (spec seccao 4 e respostas do dono, ponto 1).
// O vendedor nunca fica bloqueado: o prazo so decide se a reserva do prestador cai com a dele.
// Os avisos vao so para operadores e nao sao esperados (o email pode demorar; avisarOperador nunca lanca).
const { supabaseAdmin } = require('../config/supabase');
const { avisarOperador, dataCurta, horaCurta } = require('./avisosParceiro');
const { cancelarAtribuicoesDaReserva } = require('./atribuicoesReserva');
const { avisarGyg } = require('../services/gygAviso');

const ESTADOS_TERMINADOS = ['cancelled', 'no_show', 'checked_out'];

// A ligacao ja nao estava activa quando a rpc a trancou (outro lado cancelou entretanto)
function ligacaoJaCancelada(error) {
  return String(error?.message || '').includes('PARTNER_BOOKING_NOT_ACTIVE');
}

function passouPrazo(ligacao) {
  return Date.now() >= new Date(ligacao.cancel_deadline).getTime();
}

/* A reserva do prestador caiu: a GYG tem de saber das vagas da actividade dele. A ligacao nao guarda
   a unidade, por isso le-se da reserva. Nunca lanca: o cancelamento ja esta feito. */
async function avisarGygDoPrestador(ligacao) {
  const { data, error } = await supabaseAdmin
    .from('reservations').select('unit_id').eq('id', ligacao.provider_reservation_id).maybeSingle();
  if (error) console.error(`[GYG] Vagas por avisar, reserva ${ligacao.provider_reservation_id} do prestador:`, error.message);
  else avisarGyg(data?.unit_id);
}

async function cancelarLigacao(ligacao, novoEstado, cancelarPrestador, ajustarTotal) {
  return supabaseAdmin.rpc('cancelar_reserva_parceiro', {
    p_id: ligacao.id,
    p_novo_estado: novoEstado,
    p_cancelar_prestador: cancelarPrestador,
    p_ajustar_total: ajustarTotal,
  });
}

// Aviso ao prestador: o vendedor cancelou (antes do prazo, a reserva do prestador caiu)
function avisarPrestadorCancelado(nomeVendedor, ligacao) {
  const dia = dataCurta(ligacao.service_date);
  avisarOperador({
    operatorId: ligacao.provider_operator_id,
    tipo: 'partner_booking_cancelled',
    chave: 'parceiro_cancelou',
    params: { vendedor: nomeVendedor, unidade: ligacao.unit_name, dia, hora: horaCurta(ligacao.start_time), pessoas: ligacao.guests },
    assunto: `Reserva de parceiro cancelada: ${ligacao.unit_name}, ${dia}`,
  });
}

// Aviso ao prestador: o cliente do vendedor cancelou depois do prazo, a reserva mantem-se
function avisarPrestadorCancelamentoTardio(nomeVendedor, ligacao) {
  const dia = dataCurta(ligacao.service_date);
  avisarOperador({
    operatorId: ligacao.provider_operator_id,
    tipo: 'partner_booking_late_cancel',
    chave: 'parceiro_cancelamento_tardio',
    params: { vendedor: nomeVendedor, unidade: ligacao.unit_name, dia, hora: horaCurta(ligacao.start_time) },
    assunto: `Cliente de parceiro cancelou: ${ligacao.unit_name}, ${dia}`,
  });
}

// Aviso ao vendedor: o prestador cancelou a reserva de parceiro. So diz que o servico saiu do
// total quando saiu mesmo (a reserva do vendedor ainda estava em curso).
function avisarVendedorCanceladoPeloPrestador(nomePrestador, ligacao, ajustouTotal) {
  const dia = dataCurta(ligacao.service_date);
  avisarOperador({
    operatorId: ligacao.seller_operator_id,
    tipo: 'partner_booking_provider_cancelled',
    chave: 'parceiro_prestador_cancelou',
    params: {
      prestador: nomePrestador, unidade: ligacao.unit_name, dia, hora: horaCurta(ligacao.start_time),
      pessoas: ligacao.guests, ajustouTotal: !!ajustouTotal,
    },
    assunto: `Reserva de parceiro cancelada: ${ligacao.unit_name}, ${dia}`,
  });
}

// O vendedor cancela a sua reserva. Chamado antes de a cancelar: se lancar, a reserva fica como esta.
// Antes do prazo cancela a reserva do prestador (o total do vendedor nao muda, a reserva cai toda);
// depois do prazo so avisa o prestador. Cada rpc e a sua propria transaccao: ligacoes ja
// canceladas antes de uma falha ficam canceladas.
async function aoCancelarReservaDoVendedor(sellerOperator, sellerReservationId) {
  const { data: ligacoes, error } = await supabaseAdmin
    .from('partner_bookings')
    .select('id, seller_operator_id, provider_operator_id, provider_reservation_id, unit_name, service_date, start_time, guests, cancel_deadline, status')
    .eq('seller_operator_id', sellerOperator.id)
    .eq('seller_reservation_id', sellerReservationId)
    .eq('status', 'active');
  if (error) throw error;

  const tardias = [];
  for (const ligacao of ligacoes || []) {
    if (passouPrazo(ligacao)) {
      tardias.push(ligacao);
      continue;
    }
    const { error: rpcErr } = await cancelarLigacao(ligacao, 'cancelled_by_seller', true, false);
    if (rpcErr) {
      if (ligacaoJaCancelada(rpcErr)) continue;
      throw rpcErr;
    }
    await avisarGygDoPrestador(ligacao);
    // A reserva do prestador caiu: os guias dele deixam de ter o servico (uma falha so se regista)
    if (ligacao.provider_reservation_id) {
      await cancelarAtribuicoesDaReserva(ligacao.provider_operator_id, ligacao.provider_reservation_id)
        .catch((err) => console.error('[Atribuicoes] Erro ao cancelar atribuicoes da reserva do prestador:', err.message));
    }
    avisarPrestadorCancelado(sellerOperator.name, ligacao);
  }

  // So depois de todas as rpc correrem bem: a reserva do vendedor vai mesmo ser cancelada
  for (const ligacao of tardias) avisarPrestadorCancelamentoTardio(sellerOperator.name, ligacao);
}

// O prestador cancela uma reserva de parceiro. Devolve true quando a rpc ja cancelou a reserva
// (o chamador nao a volta a actualizar); false quando nao ha ligacao activa.
async function aoCancelarReservaDoPrestador(providerOperator, providerReservationId) {
  const { data: ligacao, error } = await supabaseAdmin
    .from('partner_bookings')
    .select('id, seller_operator_id, provider_operator_id, seller_reservation_id, unit_name, service_date, start_time, guests, status')
    .eq('provider_operator_id', providerOperator.id)
    .eq('provider_reservation_id', providerReservationId)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw error;
  if (!ligacao) return false;

  // O servico so sai do total se a reserva do vendedor ainda estiver em curso
  const { data: reservaVendedor, error: resErr } = await supabaseAdmin
    .from('reservations').select('status').eq('id', ligacao.seller_reservation_id).maybeSingle();
  if (resErr) throw resErr;
  const ajustarTotal = !!reservaVendedor && !ESTADOS_TERMINADOS.includes(reservaVendedor.status);

  const { error: rpcErr } = await cancelarLigacao(ligacao, 'cancelled_by_provider', true, ajustarTotal);
  if (rpcErr) {
    if (ligacaoJaCancelada(rpcErr)) return false;
    throw rpcErr;
  }

  avisarVendedorCanceladoPeloPrestador(providerOperator.name, ligacao, ajustarTotal);
  return true;
}

module.exports = {
  aoCancelarReservaDoVendedor,
  aoCancelarReservaDoPrestador,
  avisarPrestadorCancelado,
  avisarGygDoPrestador,
  passouPrazo,
  ligacaoJaCancelada,
};
