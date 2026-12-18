/* Pre-pedidos (orders com reservation_id) de uma reserva cancelada ou que faltou: os que ainda
   estavam por acabar passam a cancelados, para a cozinha nao os preparar. Os ja entregues ficam.
   Lanca em caso de erro: quem muda a reserva regista e segue. */
const { supabaseAdmin } = require('../config/supabase');

async function cancelarPrePedidosDaReserva(operatorId, reservationId) {
  const { error } = await supabaseAdmin
    .from('orders')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('operator_id', operatorId)
    .eq('reservation_id', reservationId)
    .in('status', ['received', 'preparing', 'ready']);
  if (error) throw error;
}

module.exports = { cancelarPrePedidosDaReserva };
