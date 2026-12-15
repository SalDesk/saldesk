/* A sincronizacao com a Wandr diz por onde o operador paga. Antes, quem cancelava o PayPal ou pagava
   por SISP aparecia como "manual", como se fosse a Wandr a cobrar. */
const { cobrancaDe } = require('../helpers/cobrancaOperador');

const pago = (gateway, completed_at) => ({ gateway, completed_at });
it('com assinatura PayPal: paypal', () => {
  expect(cobrancaDe({ paypal_subscription_id: 'S1' }, [pago('sisp', '2026-12-01')])).toBe('paypal');
});
it('assinatura cancelada: continua paypal pelo ultimo pagamento', () => {
  expect(cobrancaDe({ paypal_subscription_id: null }, [pago('paypal', '2026-12-01'), pago('sisp', '2026-10-01')])).toBe('paypal');
});
it('pago por SISP: sisp, mesmo com os pagamentos fora de ordem', () => {
  expect(cobrancaDe({}, [pago('paypal', '2026-10-01'), pago('sisp', '2026-12-01')])).toBe('sisp');
});
it('sem pagamentos na SalDesk: manual', () => {
  expect(cobrancaDe({}, [])).toBe('manual');
  expect(cobrancaDe({}, undefined)).toBe('manual');
});
