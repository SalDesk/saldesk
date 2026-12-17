/* Avaliacao ligada ao guia da reserva (decisao do dono 2026-12-17). Quando o cliente avalia (link do
   e-mail ou area do viajante), a avaliacao fica com o guia atribuido a reserva (job_assignments,
   papel "guide", nao cancelado; o primeiro atribuido) e a media do guia (staff.average_rating)
   recalcula-se sobre todas as avaliacoes dele. Nunca rebenta quem chama: a avaliacao ja esta gravada. */
const { supabaseAdmin } = require('../config/supabase');

async function guiaDaReserva(reservaId) {
  const { data, error } = await supabaseAdmin
    .from('job_assignments')
    .select('staff_id')
    .eq('reservation_id', reservaId)
    .eq('role', 'guide')
    .neq('status', 'cancelled')
    .not('staff_id', 'is', null)
    .order('assigned_at', { ascending: true })
    .limit(1);
  if (error) throw error;
  return data?.[0]?.staff_id || null;
}

async function recalcularMedia(staffId) {
  const { data, error } = await supabaseAdmin
    .from('reviews').select('rating').eq('staff_id', staffId).not('rating', 'is', null);
  if (error) throw error;
  const notas = (data || []).map((r) => Number(r.rating)).filter((n) => n >= 1 && n <= 5);
  const media = notas.length ? Math.round((notas.reduce((s, n) => s + n, 0) / notas.length) * 100) / 100 : 0;
  const { error: erroMedia } = await supabaseAdmin.from('staff').update({ average_rating: media }).eq('id', staffId);
  if (erroMedia) throw erroMedia;
}

async function ligarAoGuia(review) {
  try {
    if (!review?.id || !review?.reservation_id) return;
    const staffId = await guiaDaReserva(review.reservation_id);
    if (!staffId) return;
    const { error } = await supabaseAdmin.from('reviews').update({ staff_id: staffId }).eq('id', review.id);
    if (error) throw error;
    await recalcularMedia(staffId);
  } catch (err) {
    console.error('[Avaliacoes] Nao foi possivel ligar a avaliacao ao guia:', err.message);
  }
}

module.exports = { ligarAoGuia };
