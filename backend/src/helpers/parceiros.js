// Helpers das reservas entre parceiros (ofertas, prazos, totais).
const { supabaseAdmin } = require('../config/supabase');

// Parcerias SalDesk aceites e activas de um operador (so as que apontam para outro operador).
// O `active` e de cada lado: o parceiro tambem tem de ter a sua linha aceite e activa
// (quem desactiva a parceria do seu lado deixa de receber reservas).
async function parceirosAceites(operatorId) {
  const { data, error } = await supabaseAdmin
    .from('partners')
    .select('partner_operator_id, name')
    .eq('operator_id', operatorId)
    .eq('status', 'accepted')
    .eq('active', true)
    .not('partner_operator_id', 'is', null);
  if (error) throw error;
  const meus = data || [];
  if (meus.length === 0) return [];

  const { data: inversas, error: invErr } = await supabaseAdmin
    .from('partners')
    .select('operator_id')
    .in('operator_id', [...new Set(meus.map((p) => p.partner_operator_id))])
    .eq('partner_operator_id', operatorId)
    .eq('status', 'accepted')
    .eq('active', true);
  if (invErr) throw invErr;
  const reciprocos = new Set((inversas || []).map((r) => r.operator_id));
  return meus.filter((p) => reciprocos.has(p.partner_operator_id));
}

// Ha uma linha aceite e activa de `de` para `para`?
async function ladoActivo(de, para) {
  const { data, error } = await supabaseAdmin
    .from('partners')
    .select('partner_operator_id')
    .eq('operator_id', de)
    .eq('partner_operator_id', para)
    .eq('status', 'accepted')
    .eq('active', true)
    .limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}

// true quando `a` e `b` tem a parceria aceite e activa, cada um do seu lado.
async function saoParceiros(a, b) {
  if (!(await ladoActivo(a, b))) return false;
  return ladoActivo(b, a);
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
