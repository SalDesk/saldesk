import api from './api';

/* Pagamento recebido fora da plataforma (dinheiro ou transferencia). O servidor valida o valor
   (maior que zero e ate ao que falta pagar) e devolve a reserva actualizada. */
export async function registarPagamentoManual(reservationId, amount, method) {
  const { data } = await api.post('/payments/manual', { reservation_id: reservationId, amount, method });
  return data.data;
}
