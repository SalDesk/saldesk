// Helpers das reservas entre parceiros (ofertas, prazos, totais).
const { supabaseAdmin } = require('../config/supabase');

// Parcerias SalDesk aceites e activas de um operador (so as que apontam para outro operador).
async function parceirosAceites(operatorId) {
  const { data, error } = await supabaseAdmin
    .from('partners')
    .select('partner_operator_id, name')
    .eq('operator_id', operatorId)
    .eq('status', 'accepted')
    .eq('active', true)
    .not('partner_operator_id', 'is', null);
  if (error) throw error;
  return data || [];
}

// true quando `a` tem uma parceria aceite e activa com `b`.
async function saoParceiros(a, b) {
  const { data, error } = await supabaseAdmin
    .from('partners')
    .select('partner_operator_id')
    .eq('operator_id', a)
    .eq('partner_operator_id', b)
    .eq('status', 'accepted')
    .eq('active', true)
    .limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}

// Instante limite de cancelamento: inicio do servico (hora de Cabo Verde, UTC-1) menos `horas`.
function prazoCancelamento(date, time, horas) {
  const hhmm = String(time).slice(0, 5);
  const inicio = new Date(`${date}T${hhmm}:00-01:00`);
  return new Date(inicio.getTime() - Number(horas) * 3600 * 1000);
}

// Total a pagar ao parceiro, arredondado a centimos.
function totalParceiro(offer, guests) {
  const preco = Number(offer.partner_price) || 0;
  const total = offer.price_basis === 'per_person' ? preco * Number(guests) : preco;
  return Math.round(total * 100) / 100;
}

module.exports = { parceirosAceites, saoParceiros, prazoCancelamento, totalParceiro };
