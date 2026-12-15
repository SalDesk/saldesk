/* Por onde o operador paga a subscricao SalDesk (sem base de dados): 'paypal', 'sisp' ou 'manual'.
   A assinatura PayPal activa manda; sem ela conta o ultimo pagamento feito na SalDesk (quem
   cancelou o PayPal deixa de ter assinatura, e o SISP nunca a tem). */
function cobrancaDe(operador, pagamentos) {
  if (operador.paypal_subscription_id) return 'paypal';
  const ultimo = (pagamentos || []).reduce(
    (m, p) => (!m || String(p.completed_at || '') > String(m.completed_at || '') ? p : m), null);
  return ultimo && ['paypal', 'sisp'].includes(ultimo.gateway) ? ultimo.gateway : 'manual';
}

module.exports = { cobrancaDe };
