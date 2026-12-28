/* Uma reserva que volta a ocupar lugar numa actividade com saidas ganha a sua saida no mesmo update, para
   o gatilho da 085 a contar. Helpers reais sobre a base de dados em memoria (apoio/bdMemoria); o gancho
   devolve o erro que o gatilho daria. A reposicao da pagina publica testa-se em publicSaidasPickup.test.js. */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../messaging/outbox', () => ({ cancelarPorReserva: jest.fn() }));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(), actualizarStatsCheckout: jest.fn() }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../config/supabase', () => {
  const bd = require('./apoio/bdMemoria').criarBd();
  return { supabaseAdmin: bd.supabaseAdmin, bd };
});

const { bd, supabaseAdmin } = require('../config/supabase');
const { chamar } = require('./apoio/bdMemoria');
const { prepararPagamento } = require('../helpers/lugarRetido');
const { mudarStatus, actualizar } = require('../controllers/reservationsController');

const DIA = '2027-03-10';
const unidade = (extra = {}) => ({
  id: 'u1', operator_id: 'op1', name: 'Volta à ilha', unit_type: 'Tour', base_price: 40, capacity: 10, uses_departures: true, pickup_mode: 'quota',
  description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 10 }] }), ...extra,
});
const saida = (id, extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'u1', date: DIA, start_time: '09:00:00', capacity: 10, status: 'open', pickup_mode: 'quota', capacity_custom: false, ...extra,
});
const expirada = (extra = {}) => ({
  id: 'r1', operator_id: 'op1', unit_id: 'u1', source: 'public', check_in: DIA, check_out: DIA, start_time: '09:00:00', guests: 2, is_group_booking: false,
  total_price: 80, status: 'cancelled', cancel_reason: 'payment_not_completed', payment_status: 'pending', payment_method: 'paypal',
  hold_expires_at: '2027-03-01T09:30:00.000Z', departure_id: null, ota_hold_id: null, ...extra,
});
const t = () => bd.tabelas;
const r1 = () => t().reservations[0];

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2027-03-01T10:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'queueMicrotask'] });
  jest.clearAllMocks();
  bd.repor({
    operators: [{ id: 'op1', operator_type: 'activity' }], units: [unidade()], reservations: [expirada()],
    departures: [], ota_reservation_holds: [], blocked_dates: [],
  });
});
afterEach(() => jest.useRealTimers());

describe('reserva por pagar que volta a pendente (prepararPagamento)', () => {
  const preparar = () => prepararPagamento(supabaseAdmin, 'r1');

  it.each([['cria a saida', []], ['usa a que ja existe', [saida('d1')]]])('%s e liga-a no update que muda o estado', async (_n, saidas) => {
    t().departures = saidas;
    expect(await preparar()).toEqual({ ok: true });
    expect(t().departures).toHaveLength(1);
    expect(t().departures[0]).toMatchObject({ operator_id: 'op1', unit_id: 'u1', date: DIA, capacity: 10, pickup_mode: 'quota' });
    const escritas = bd.escritas.filter((e) => e.tabela === 'reservations');
    expect(escritas).toHaveLength(1);
    expect(escritas[0].payload).toMatchObject({ status: 'pending', cancel_reason: null, departure_id: t().departures[0].id });
  });

  it.each(['DEPARTURE_FULL', 'DEPARTURE_CLOSED', 'PICKUP_FULL'])('recusada pelo gatilho (%s): HOLD_EXPIRED e continua cancelada', async (message) => {
    bd.gancho = ({ tabela, accao, payload }) => (tabela === 'reservations' && accao === 'mudar' && payload.departure_id ? { code: 'P0001', message } : null);
    expect(await preparar()).toEqual({ ok: false, code: 'HOLD_EXPIRED' });
    expect(r1()).toMatchObject({ status: 'cancelled', departure_id: null });
  });

  it('a que ja tinha saida fica com ela', async () => {
    t().departures = [saida('d1')];
    r1().departure_id = 'd1';
    expect(await preparar()).toEqual({ ok: true });
    expect(bd.escritas.find((e) => e.tabela === 'reservations').payload).not.toHaveProperty('departure_id');
    expect(r1().departure_id).toBe('d1');
  });

  it('com as saidas desligadas volta sem saida, como antes', async () => {
    t().units = [unidade({ uses_departures: false })];
    expect(await preparar()).toEqual({ ok: true });
    expect(r1()).toMatchObject({ status: 'pending', departure_id: null });
    expect(t().departures).toEqual([]);
  });

  it('hora que ja nao esta na ficha: HOLD_EXPIRED, como antes', async () => {
    r1().start_time = '11:30:00';
    expect(await preparar()).toEqual({ ok: false, code: 'HOLD_EXPIRED' });
    expect(t().departures).toEqual([]);
  });

  it('um erro a procurar a saida e lancado e nada muda', async () => {
    bd.gancho = ({ tabela, accao }) => (tabela === 'departures' && accao === 'upsert' ? { code: '08006', message: 'sem ligacao' } : null);
    await expect(preparar()).rejects.toMatchObject({ code: '08006' });
    expect(r1().status).toBe('cancelled');
  });
});

/* No painel uma reserva cancelada ou que faltou nao volta a ocupar lugar por nenhum dos dois caminhos */
describe.each(['cancelled', 'no_show'])('painel: reserva %s', (estado) => {
  const quem = { operator: { id: 'op1' }, params: { id: 'r1' } };
  beforeEach(() => { r1().status = estado; });

  it.each(['pending', 'confirmed', 'checked_in'])('a rota de estado recusa passar a %s', async (status) => {
    expect(await chamar(mudarStatus, { ...quem, body: { status } })).toMatchObject({ status: 400, corpo: { code: 'INVALID_TRANSITION' } });
    expect(bd.escritas).toEqual([]);
  });

  it('a edicao ignora o estado enviado', async () => {
    expect((await chamar(actualizar, { ...quem, body: { status: 'confirmed', guests: 3 } })).status).toBe(200);
    expect(r1()).toMatchObject({ status: estado, guests: 3, departure_id: null });
    expect(t().departures).toEqual([]);
  });
});
