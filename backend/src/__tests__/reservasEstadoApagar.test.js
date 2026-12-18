/* Verificacao de 2026-12-04: o check-in era aceite em reservas de dias futuros, e apagar uma
   reserva terminada deixava as visitas e o gasto do cliente contados. */
jest.mock('../messaging/outbox', () => ({ cancelarPorReserva: jest.fn() }));
jest.mock('../helpers/bookingHelpers', () => ({
  ...jest.requireActual('../helpers/bookingHelpers'),
  hojeEHoraCaboVerde: jest.fn(() => ({ hoje: '2026-12-14', hora: '10:00' })),
}));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(), actualizarStatsCheckout: jest.fn() }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn() }));
jest.mock('../helpers/emailTemplates', () => ({}));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../utils/urls', () => ({ frontendBase: jest.fn(() => 'https://app') }));
jest.mock('../helpers/cancelamentoParceiro', () => ({ aoCancelarReservaDoVendedor: jest.fn(), aoCancelarReservaDoPrestador: jest.fn() }));

const mockEstado = {};
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { op: 'select' };
    ['select', 'eq', 'neq', 'in', 'limit', 'or', 'order'].forEach((m) => { b[m] = jest.fn(() => b); });
    ['update', 'delete'].forEach((m) => { b[m] = jest.fn((...a) => { b.op = m; mockEstado.operacoes.push({ tabela, op: m, args: a }); return b; }); });
    const resolver = () => {
      const r = (mockEstado.respostas[tabela] || {})[b.op];
      return r === undefined ? { data: [], error: null } : r;
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { mudarStatus, eliminar } = require('../controllers/reservationsController');

function criarRes() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}
const reqDe = (extra) => ({ operator: { id: 'op1' }, params: { id: 'r1' }, body: {}, ...extra });
const actualizacoes = (tabela) => mockEstado.operacoes.filter((o) => o.tabela === tabela && o.op === 'update');

beforeEach(() => {
  jest.clearAllMocks();
  mockEstado.operacoes = [];
  mockEstado.respostas = {};
});

describe('check-in', () => {
  const reserva = (check_in) => ({ status: 'confirmed', customer_id: null, total_price: 10, source: 'manual', check_in });

  it('recusa o check-in de uma reserva de um dia futuro', async () => {
    mockEstado.respostas.reservations = { select: { data: reserva('2026-12-15'), error: null } };
    const res = criarRes();
    await mudarStatus(reqDe({ body: { status: 'checked_in' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'CHECKIN_TOO_EARLY' }));
    expect(actualizacoes('reservations')).toHaveLength(0);
  });

  it.each(['2026-12-14', '2026-12-10'])('aceita o check-in no proprio dia ou atrasado (%s)', async (dia) => {
    mockEstado.respostas.reservations = {
      select: { data: reserva(dia), error: null },
      update: { data: { id: 'r1', status: 'checked_in', customer_email: 'a@b.cv', operators: { name: 'Op' } }, error: null },
    };
    const res = criarRes();
    await mudarStatus(reqDe({ body: { status: 'checked_in' } }), res, jest.fn());
    expect(res.status).not.toHaveBeenCalled();
    expect(actualizacoes('reservations')[0].args[0]).toMatchObject({ status: 'checked_in' });
  });
});

describe('check-out e pre-pedidos do restaurante', () => {
  const pronta = () => {
    mockEstado.respostas.reservations = {
      select: { data: { status: 'checked_in', customer_id: null, total_price: 10, source: 'manual', check_in: '2026-12-14' }, error: null },
      update: { data: { id: 'r1', status: 'checked_out', customer_email: 'a@b.cv', operators: { name: 'Op' } }, error: null },
    };
  };

  it('o check-out entrega os pre-pedidos que ficaram por acabar', async () => {
    pronta();
    const res = criarRes();
    await mudarStatus(reqDe({ body: { status: 'checked_out' } }), res, jest.fn());
    expect(res.status).not.toHaveBeenCalled();
    expect(actualizacoes('orders')).toHaveLength(1);
    expect(actualizacoes('orders')[0].args[0]).toMatchObject({ status: 'delivered' });
  });

  it('uma falha nos pre-pedidos nao impede o check-out', async () => {
    pronta();
    mockEstado.respostas.orders = { update: { data: null, error: new Error('bd em baixo') } };
    const espia = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = criarRes();
    const next = jest.fn();
    await mudarStatus(reqDe({ body: { status: 'checked_out' } }), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'checked_out' }) }));
    expect(espia).toHaveBeenCalledWith(expect.stringContaining('[Pedidos]'), 'bd em baixo');
    espia.mockRestore();
  });

  it('o check-in nao mexe nos pre-pedidos', async () => {
    mockEstado.respostas.reservations = {
      select: { data: { status: 'confirmed', customer_id: null, total_price: 10, source: 'manual', check_in: '2026-12-14' }, error: null },
      update: { data: { id: 'r1', status: 'checked_in', customer_email: 'a@b.cv', operators: { name: 'Op' } }, error: null },
    };
    await mudarStatus(reqDe({ body: { status: 'checked_in' } }), criarRes(), jest.fn());
    expect(actualizacoes('orders')).toHaveLength(0);
  });
});

describe('apagar', () => {
  it('reserva terminada: tira a visita e o gasto ao cliente', async () => {
    mockEstado.respostas.partner_bookings = { select: { data: [], error: null } };
    mockEstado.respostas.reservations = { select: { data: { status: 'checked_out', customer_id: 'c1', total_price: 120 }, error: null }, delete: { error: null } };
    mockEstado.respostas.customers = { select: { data: { total_visits: 3, total_spent: 500 }, error: null } };
    const res = criarRes();
    await eliminar(reqDe(), res, jest.fn());
    expect(res.status).not.toHaveBeenCalled();
    expect(actualizacoes('customers')[0].args[0]).toMatchObject({ total_visits: 2, total_spent: 380 });
  });

  it('nunca deixa as contas do cliente abaixo de zero', async () => {
    mockEstado.respostas.reservations = { select: { data: { status: 'checked_out', customer_id: 'c1', total_price: 120 }, error: null }, delete: { error: null } };
    mockEstado.respostas.customers = { select: { data: { total_visits: 0, total_spent: 50 }, error: null } };
    await eliminar(reqDe(), criarRes(), jest.fn());
    expect(actualizacoes('customers')[0].args[0]).toMatchObject({ total_visits: 0, total_spent: 0 });
  });

  it('reserva que nao terminou nao mexe no cliente', async () => {
    mockEstado.respostas.reservations = { select: { data: { status: 'confirmed', customer_id: 'c1', total_price: 120 }, error: null }, delete: { error: null } };
    await eliminar(reqDe(), criarRes(), jest.fn());
    expect(actualizacoes('customers')).toHaveLength(0);
  });

  it('reserva de outro operador: 404 e nada e apagado', async () => {
    mockEstado.respostas.reservations = { select: { data: null, error: { code: 'PGRST116' } } };
    const res = criarRes();
    await eliminar(reqDe(), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockEstado.operacoes.filter((o) => o.op === 'delete')).toHaveLength(0);
  });
});
