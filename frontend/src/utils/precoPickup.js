/* Preco da recolha numa reserva, so para a estimativa do ecra: quem cobra e o servidor.
   Espelho de precoPickup (backend/src/helpers/saidas.js); mudar os dois ao mesmo tempo. A base vem no
   proprio local (price_basis), ja decidida pelo servidor com basePickup. */
export function precoPickup(local, { pessoas, viaturas } = {}) {
  const preco = Number(local?.price) || 0;
  const multiplicador = local?.price_basis === 'vehicle' ? Math.max(1, Number(viaturas) || 1) : (Number(pessoas) || 0);
  return Math.round((preco * multiplicador + Number.EPSILON) * 100) / 100;
}
