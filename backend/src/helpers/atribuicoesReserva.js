/* Atribuicoes (job_assignments) de uma reserva cancelada: as que ainda estavam por fazer passam a canceladas,
   para o guia, o condutor e o portal do colaborador nao a verem como servico. As ja concluidas ficam (os
   ganhos registados mantem-se). Lanca em caso de erro: quem cancela a reserva regista e segue. */
const { supabaseAdmin } = require('../config/supabase');

async function cancelarAtribuicoesDaReserva(operatorId, reservationId) {
  const { error } = await supabaseAdmin
    .from('job_assignments')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('operator_id', operatorId)
    .eq('reservation_id', reservationId)
    .in('status', ['pending', 'confirmed', 'in_progress']);
  if (error) throw error;
}

module.exports = { cancelarAtribuicoesDaReserva };
