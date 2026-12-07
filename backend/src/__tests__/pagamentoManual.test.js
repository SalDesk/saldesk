/* Registar um pagamento recebido fora da plataforma (dinheiro ou transferencia) numa reserva:
   o valor tem de ser positivo e caber no que falta pagar; so metodos manuais; reservas
   canceladas ou reembolsadas nao recebem pagamentos. */
jest.mock('../services/paypalService', () => ({
  createOrder: jest.fn(), captureOrder: jest.fn(), refundCapture: jest.fn(), verifyWebhookSignature: jest.fn(),
}));
jest.mock('../services/sispService', () => ({ construirPedidoPagamento: jest.fn(), validarResposta: jest.fn() }));
jest.mock('../utils/encrypt', () => ({ decrypt: (v) => v }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn().mockResolvedValue() }));
jest.mock('../helpers/receiptPdf', () => ({ gerarReciboBuffer: jest.fn().mockResolvedValue(Buffer.from('')) }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn().mockResolvedValue({}) }));

const mockBD = { reservations: [] };
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    let actualizar = null;
    const b = {};
    b.select = () => b;
    b.eq = (k, v) => { filtros.push((r) => r[k] === v); return b; };
    b.update = (d) => { actualizar = d; return b; };
    const resolver = () => {
      const alvo = (mockBD[tabela] || []).filter((r) => filtros.every((f) => f(r)));
      if (actualizar) alvo.forEach((r) => Object.assign(r, actualizar));
      return { data: alvo[0] ? { ...alvo[0] } : null, error: null };
    };
    b.single = async () => resolver();
    b.maybeSingle = async () => resolver();
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { registerManualPayment } = require('../controllers/paymentController');

function resposta() {
  const res = { statusCode: 200, corpo: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (j) => { res.corpo = j; return res; };
  return res;
}

async function registar(body, operatorId = 'op1') {
  const res = resposta();
  const next = jest.fn();
  await registerManualPayment({ body, operator: { id: operatorId } }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
}

const reserva = () => mockBD.reservations[0];

beforeEach(() => {
  mockBD.reservations = [{
    id: 'r1', operator_id: 'op1', status: 'confirmed', total_price: 100, amount_paid: 0,
    payment_status: 'pending', payment_method: null,
  }];
});

describe('registar pagamento manual', () => {
  it('pagamento completo em dinheiro: fica pago, com metodo e valor', async () => {
    const res = await registar({ reservation_id: 'r1', amount: 100, method: 'cash' });
    expect(res.statusCode).toBe(200);
    expect(reserva()).toMatchObject({ amount_paid: 100, payment_status: 'paid', payment_method: 'cash' });
  });

  it('pagamento parcial por transferencia: fica parcial e soma ao que ja estava pago', async () => {
    reserva().amount_paid = 30;
    reserva().payment_status = 'partial';
    const res = await registar({ reservation_id: 'r1', amount: '20', method: 'transfer' });
    expect(res.statusCode).toBe(200);
    expect(reserva()).toMatchObject({ amount_paid: 50, payment_status: 'partial', payment_method: 'transfer' });
  });

  it.each([[0], [-10], ['abc'], [null], [Infinity]])('valor %p recusado sem mexer na reserva', async (amount) => {
    const res = await registar({ reservation_id: 'r1', amount, method: 'cash' });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe(amount === null ? 'MISSING_FIELDS' : 'INVALID_AMOUNT');
    expect(reserva()).toMatchObject({ amount_paid: 0, payment_status: 'pending' });
  });

  it('valor acima do que falta pagar e recusado', async () => {
    reserva().amount_paid = 80;
    const res = await registar({ reservation_id: 'r1', amount: 30, method: 'cash' });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe('AMOUNT_TOO_HIGH');
    expect(reserva().amount_paid).toBe(80);
  });

  it('reserva ja paga nao recebe mais pagamentos', async () => {
    reserva().amount_paid = 100;
    reserva().payment_status = 'paid';
    const res = await registar({ reservation_id: 'r1', amount: 10, method: 'cash' });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe('AMOUNT_TOO_HIGH');
  });

  it('metodo que nao e manual e recusado', async () => {
    const res = await registar({ reservation_id: 'r1', amount: 100, method: 'paypal' });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe('INVALID_METHOD');
    expect(reserva().payment_method).toBeNull();
  });

  it.each([['cancelled', 'confirmed'], ['confirmed', 'refunded']])('reserva %s / pagamento %s nao recebe pagamento', async (status, payment_status) => {
    Object.assign(reserva(), { status, payment_status });
    const res = await registar({ reservation_id: 'r1', amount: 50, method: 'cash' });
    expect(res.statusCode).toBe(409);
    expect(res.corpo.code).toBe('RESERVATION_NOT_PAYABLE');
    expect(reserva().amount_paid).toBe(0);
  });

  it('reserva de outro operador da 404', async () => {
    const res = await registar({ reservation_id: 'r1', amount: 50, method: 'cash' }, 'op2');
    expect(res.statusCode).toBe(404);
    expect(reserva().amount_paid).toBe(0);
  });
});
