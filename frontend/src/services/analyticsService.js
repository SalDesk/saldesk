import api from './api';

/* Os servicos lancam o erro: quem chama distingue "sem dados" de "falhou" (uma falha nunca pode
   parecer zeros nem um score). */

/* Media das avaliacoes de sempre (nao so dos ultimos 30 dias): { total, average, distribution } */
export async function getReviewsStats() {
  const { data } = await api.get('/reviews/stats');
  return data.data || null;
}

/* Visitas a pagina publica e reservas feitas nela nos ultimos 30 dias (plano Business) */
export async function getMarketingStats() {
  const { data } = await api.get('/marketing/stats');
  return data.data || null;
}

/* Origens, clientes novos (30 dias) e % de clientes que voltaram, sobre todos os clientes */
export async function getCustomerOrigins() {
  const { data } = await api.get('/customers/origins');
  return data.data || null;
}
