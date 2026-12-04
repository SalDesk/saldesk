import api from './api';

/* Oferta de partilha de um passeio (lado do operador que partilha) */
export async function getPartnerOffer(unitId) {
  const { data } = await api.get(`/partner-offers/unit/${encodeURIComponent(unitId)}`);
  return data.data;
}

export async function savePartnerOffer(unitId, { active, partner_price, price_basis, cancel_hours }) {
  const { data } = await api.put(`/partner-offers/unit/${encodeURIComponent(unitId)}`, {
    active, partner_price, price_basis, cancel_hours,
  });
  return data.data;
}

/* Ofertas dos parceiros disponiveis para uma data (YYYY-MM-DD) */
export async function listAvailableOffers(date) {
  const { data } = await api.get(`/partner-offers/available?date=${encodeURIComponent(date)}`);
  return data.data;
}

/* Reservas de parceiro (lado do operador que reserva) */
export async function listPartnerBookings(reservationId) {
  const { data } = await api.get(`/partner-bookings?reservation_id=${encodeURIComponent(reservationId)}`);
  return data.data;
}

export async function createPartnerBooking(dados) {
  const { data } = await api.post('/partner-bookings', dados);
  return data.data;
}

export async function cancelPartnerBooking(id) {
  const { data } = await api.post(`/partner-bookings/${encodeURIComponent(id)}/cancel`);
  return data.data;
}

/* Contas com parceiros de um mes (YYYY-MM) */
export async function getPartnerAccounts(month) {
  const { data } = await api.get(`/partner-bookings/accounts?month=${encodeURIComponent(month)}`);
  return data.data;
}

export async function markPartnerBookingsPaid({ ids, method }) {
  const { data } = await api.post('/partner-bookings/mark-paid', { ids, method });
  return data.data;
}
