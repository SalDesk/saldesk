/* Pre-pedidos (orders com reservation_id) de uma reserva:
   - cancelada ou que faltou: os que ainda estavam por acabar passam a cancelados, para a cozinha
     nao os preparar;
   - terminada (check-out): os que ficaram por acabar passam a entregues (a refeicao ja aconteceu).
   Os ja entregues ficam. Lanca em caso de erro: quem muda a reserva regista e segue. */
const { supabaseAdmin } = require('../config/supabase');

/* Pedidos ainda por acabar (o mesmo que POR_ACABAR em ordersController.js) */
const POR_ACABAR = ['received', 'preparing', 'ready'];

async function fecharPrePedidos(operatorId, reservationId, status) {
  const { error } = await supabaseAdmin
    .from('orders')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('operator_id', operatorId)
    .eq('reservation_id', reservationId)
    .in('status', POR_ACABAR);
  if (error) throw error;
}

async function cancelarPrePedidosDaReserva(operatorId, reservationId) {
  return fecharPrePedidos(operatorId, reservationId, 'cancelled');
}

async function entregarPrePedidosDaReserva(operatorId, reservationId) {
  return fecharPrePedidos(operatorId, reservationId, 'delivered');
}

module.exports = { cancelarPrePedidosDaReserva, entregarPrePedidosDaReserva };
