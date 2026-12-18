/* Reservas do vendedor canceladas fora do painel (webhook Viator/GYG e API de fornecedor da GYG):
   os servicos de parceiros juntos seguem a regra do vendedor, em fundo, sem nunca atrasar
   nem fazer falhar o fluxo OTA. */
const estado = { respostas: {}, chamadas: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { op: 'select' };
    ['select', 'eq', 'neq', 'like', 'ilike', 'not', 'in', 'is', 'or', 'order', 'limit', 'gte', 'lte'].forEach((m) => {
      b[m] = jest.fn(() => b);
    });
    ['update', 'insert'].forEach((m) => {
      b[m] = jest.fn((row) => { b.op = m; estado.chamadas.push({ tabela, op: m, row }); return b; });
    });
    const resolver = () => {
      const r = estado.respostas[`${tabela}.${b.op}`];
      if (Array.isArray(r)) return r.length ? r.shift() : { data: null, error: null };
      return r === undefined ? { data: null, error: null } : r;
    };
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

jest.mock('../helpers/cancelamentoParceiro', () => ({ aoCancelarReservaDoVendedor: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/atribuicoesReserva', () => ({ cancelarAtribuicoesDaReserva: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })) }));
jest.mock('../utils/urls', () => ({ frontendBase: jest.fn(() => 'https://app') }));

const { processWebhookJob } = require('../queues/webhookWorker');
const { cancelBooking, createBooking } = require('../controllers/gygIntegratorController');
const { aoCancelarReservaDoVendedor } = require('../helpers/cancelamentoParceiro');
const { cancelarAtribuicoesDaReserva } = require('../helpers/atribuicoesReserva');

/* O tratamento dos servicos de parceiros corre em fundo: deixa correr o que ficou pendente */
const esvaziar = () => new Promise((r) => setImmediate(r));

function resposta() {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  return res;
}

const OPERADOR = { id: 'op1', name: 'Logan' };

beforeEach(() => {
  jest.clearAllMocks();
  estado.respostas = {};
  estado.chamadas = [];
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => console.error.mockRestore());

describe('webhook OTA de cancelamento', () => {
  const job = {
    data: {
      channel: 'viator', operatorId: 'op1', externalRef: 'V123',
      payload: { event: 'BOOKING_CANCELLED', booking: { bookingRef: 'V123' } },
    },
  };

  beforeEach(() => {
    estado.respostas['operators.select'] = { data: { name: 'Logan' }, error: null };
    estado.respostas['reservations.select'] = { data: [{ id: 'r1', customer_name: 'Ana', status: 'confirmed', notes: 'Ref. OTA: V123' }], error: null };
    estado.respostas['reservations.update'] = { data: { id: 'r1', customer_name: 'Ana' }, error: null };
  });

  it('cancelamento por webhook chama a regra do vendedor para a reserva cancelada', async () => {
    await processWebhookJob(job);
    await esvaziar();
    expect(aoCancelarReservaDoVendedor).toHaveBeenCalledTimes(1);
    expect(aoCancelarReservaDoVendedor).toHaveBeenCalledWith(OPERADOR, 'r1');
  });

  it('cancelamento por webhook cancela as atribuicoes de guia e condutor', async () => {
    await processWebhookJob(job);
    await esvaziar();
    expect(cancelarAtribuicoesDaReserva).toHaveBeenCalledWith('op1', 'r1');
  });

  it('sem reserva cancelada nao chama a regra do vendedor', async () => {
    estado.respostas['reservations.update'] = { data: null, error: null };
    await processWebhookJob(job);
    await esvaziar();
    expect(aoCancelarReservaDoVendedor).not.toHaveBeenCalled();
  });

  it('falha da regra do vendedor nao faz falhar o webhook', async () => {
    aoCancelarReservaDoVendedor.mockRejectedValueOnce(new Error('rpc falhou'));
    await expect(processWebhookJob(job)).resolves.toBeUndefined();
    await esvaziar();
    // o log da integracao fica processado como sempre
    expect(estado.chamadas).toContainEqual(expect.objectContaining({ tabela: 'integration_logs', op: 'update', row: { status: 'processed', error_message: null } }));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[Parceiros]'), 'rpc falhou');
  });
});

describe('GYG cancel-booking', () => {
  const pedido = { body: { data: { bookingReference: 'r1', gygBookingReference: 'G1', productId: 'p1' } } };

  beforeEach(() => {
    estado.respostas['reservations.update'] = { data: { id: 'r1', operator_id: 'op1', unit_id: 'u1', customer_email: 'a@b.cv' }, error: null };
    estado.respostas['operators.select'] = { data: OPERADOR, error: null };
  });

  it('cancelBooking chama a regra do vendedor', async () => {
    const res = resposta();
    const next = jest.fn();
    await cancelBooking(pedido, res, next);
    await esvaziar();
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ data: {} });
    expect(aoCancelarReservaDoVendedor).toHaveBeenCalledWith(OPERADOR, 'r1');
    expect(cancelarAtribuicoesDaReserva).toHaveBeenCalledWith('op1', 'r1');
  });

  it('falha da regra do vendedor nao muda a resposta a GYG', async () => {
    aoCancelarReservaDoVendedor.mockRejectedValueOnce(new Error('rpc falhou'));
    const res = resposta();
    const next = jest.fn();
    await cancelBooking(pedido, res, next);
    await esvaziar();
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ data: {} });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[Parceiros]'), 'rpc falhou');
  });

  it('regra do vendedor lenta nao atrasa a resposta a GYG', async () => {
    aoCancelarReservaDoVendedor.mockImplementationOnce(() => new Promise(() => {}));
    const res = resposta();
    await cancelBooking(pedido, res, jest.fn());
    expect(res.json).toHaveBeenCalledWith({ data: {} });
  }, 2000);
});

describe('GYG book que substitui uma reserva', () => {
  const pedido = {
    body: {
      data: {
        reservationReference: 'h2', gygBookingReference: 'G1', comment: 'Sem comentario',
        travelers: [{ email: 'a@b.cv', firstName: 'Ana', lastName: 'Lima' }],
        bookingItems: [{ category: 'ADULT', count: 2 }],
      },
    },
  };
  const HOLD = {
    id: 'h2', status: 'held', expires_at: '2999-01-01T00:00:00Z', operator_id: 'op1', unit_id: 'u1',
    check_in: '2026-12-20', check_out: '2026-12-20', start_time: '09:00', participants: 2, total_price: 50,
  };

  beforeEach(() => {
    estado.respostas['ota_reservation_holds.select'] = [
      { data: HOLD, error: null },
      { data: { id: 'h1', reservation_id: 'rAntiga' }, error: null },
    ];
    estado.respostas['operators.select'] = { data: OPERADOR, error: null };
  });

  it('a reserva antiga cancelada pela substituicao passa pela regra do vendedor', async () => {
    estado.respostas['reservations.insert'] = { data: { id: 'rNova' }, error: null };
    const res = resposta();
    const next = jest.fn();
    await createBooking(pedido, res, next);
    await esvaziar();
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ bookingReference: 'rNova' }) }));
    expect(aoCancelarReservaDoVendedor).toHaveBeenCalledTimes(1);
    expect(aoCancelarReservaDoVendedor).toHaveBeenCalledWith(OPERADOR, 'rAntiga');
  });

  it('se a nova reserva falha a antiga e reactivada e os servicos ficam como estao', async () => {
    estado.respostas['reservations.insert'] = { data: null, error: { code: '23P01', message: 'overlap' } };
    const res = resposta();
    await createBooking(pedido, res, jest.fn());
    await esvaziar();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'NO_AVAILABILITY' }));
    expect(aoCancelarReservaDoVendedor).not.toHaveBeenCalled();
  });
});
