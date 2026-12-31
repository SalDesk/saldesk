/* Pagina publica com saidas e pickup: rota /pickups, cotacao (/quote) e reserva (criarReserva).
   Os helpers de vagas, saidas e desconto sao os reais; a base de dados e uma lista em memoria que
   aplica os filtros das consultas. */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })) }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../controllers/vouchersController', () => ({
  validarVoucher: jest.fn((operatorId, code, unitId, total) => Promise.resolve(
    code === 'DEZ' ? { valid: true, discount: Math.round(total * 10) / 100, voucherId: 'v1' } : { valid: false, error: 'Código inválido' },
  )),
  registarUsoVoucher: jest.fn(() => Promise.resolve()),
}));
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn(), notifyStaff: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));

const mockBd = { tabelas: {}, apagadas: [], erroInsert: null, falharDepoisDoInsert: null, concorrente: null, erroRepor: null, noInsert: [], inseriu: false, seq: 0 };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    let accao = 'ler';
    let payload = null;
    const b = {};
    const f = (fn) => { filtros.push(fn); return b; };
    ['select', 'order', 'limit', 'or', 'ilike', 'range'].forEach((m) => { b[m] = () => b; });
    b.eq = (k, v) => f((r) => r[k] === v);
    b.neq = (k, v) => f((r) => r[k] !== v);
    b.in = (k, v) => f((r) => v.includes(r[k]));
    b.gte = (k, v) => f((r) => r[k] >= v);
    b.gt = (k, v) => f((r) => r[k] > v);
    b.lte = (k, v) => f((r) => r[k] <= v);
    b.lt = (k, v) => f((r) => r[k] < v);
    b.not = (k, op, v) => f((r) => (op === 'is'
      ? r[k] !== null && r[k] !== undefined
      : !String(v).replace(/[()]/g, '').split(',').includes(r[k])));
    b.insert = (linha) => { accao = 'inserir'; payload = linha; return b; };
    b.upsert = b.insert;
    b.update = (valores) => { accao = 'mudar'; payload = valores; return b; };
    b.delete = () => { accao = 'apagar'; return b; };
    const executar = () => {
      const linhas = (mockBd.tabelas[tabela] = mockBd.tabelas[tabela] || []);
      if (accao === 'inserir') {
        if (tabela === 'reservations') mockBd.noInsert = linhas.map((r) => ({ ...r })); // como estava a BD no insert
        if (tabela === 'reservations' && mockBd.erroInsert) return { data: null, error: mockBd.erroInsert };
        mockBd.seq += 1;
        const nova = { id: `${tabela}-${mockBd.seq}`, created_at: new Date().toISOString(), payment_status: 'pending', status: 'open', ...payload };
        if (tabela === 'reservations' && mockBd.concorrente) linhas.push(mockBd.concorrente); // gravada entre a verificacao e o insert
        linhas.push(nova);
        if (tabela === 'reservations') mockBd.inseriu = true;
        return { data: [nova], error: null };
      }
      if (accao === 'ler' && mockBd.inseriu && mockBd.falharDepoisDoInsert === tabela) return { data: null, error: new Error('falha de leitura') };
      const achadas = linhas.filter((r) => filtros.every((fn) => fn(r)));
      if (accao === 'apagar') {
        mockBd.apagadas.push(...achadas);
        mockBd.tabelas[tabela] = linhas.filter((r) => !achadas.includes(r));
      }
      if (accao === 'mudar' && payload.status === 'pending' && mockBd.erroRepor) return { data: null, error: mockBd.erroRepor };
      if (accao === 'mudar') achadas.forEach((r) => Object.assign(r, payload));
      return { data: achadas, error: null };
    };
    const uma = () => { const { data, error } = executar(); return { data: data ? data[0] || null : null, error }; };
    b.single = () => Promise.resolve(uma());
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(executar()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { criarReserva, cotarActividade, getPickups, getSlotAvailability, getAvailabilityMonth } = require('../controllers/publicController');
const { enviarEmail } = require('../helpers/emailHelper');

const DIA = '2027-03-10';
const HORARIOS = [{ time: '09:00', capacity: 10 }, { time: '14:00', capacity: 4 }];

function unidade(meta = {}, extra = {}) {
  return {
    id: 'u1', operator_id: 'op1', name: 'Volta à ilha', status: 'active', base_price: 40, capacity: 10,
    uses_departures: true, pickup_mode: 'shared', pricing_rules: [],
    description: JSON.stringify({ time_slots: HORARIOS, ...meta }), ...extra,
  };
}
function pickup(id, extra = {}, ponto = {}) {
  return {
    unit_id: 'u1', operator_id: 'op1', pickup_point_id: id, minutes_before: 30, price: 5, quota: null, active: true, sort: 0,
    pickup_points: { name_pt: `Hotel ${id}`, name_en: `Hotel ${id} EN`, address: 'Santa Maria', active: true, ...ponto }, ...extra,
  };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2027-03-01T10:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask'] });
  jest.clearAllMocks();
  Object.assign(mockBd, {
    apagadas: [], erroInsert: null, falharDepoisDoInsert: null, concorrente: null, erroRepor: null, noInsert: [], inseriu: false, seq: 0,
    tabelas: {
      operators: [{
        id: 'op1', slug: 'demo', name: 'Sal Aventura', email: 'op@exemplo.cv', currency: 'EUR', operator_type: 'activity',
        onboarding_complete: true, auto_confirm_bookings: true, plan_status: 'active',
      }],
      units: [unidade()],
      unit_pickups: [pickup('A'), pickup('B', { price: 0, minutes_before: 15 })],
      departures: [], reservations: [], ota_reservation_holds: [], blocked_dates: [],
    },
  });
});
afterEach(() => { jest.useRealTimers(); });

async function chamar(fn, pedido) {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await fn({ params: { slug: 'demo', unitId: 'u1' }, query: {}, body: {}, ...pedido }, res, next);
  if (next.mock.calls.length) return { lancou: next.mock.calls[0][0] };
  return { status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200, corpo: res.json.mock.calls[0][0] };
}
const cotar = (query) => chamar(cotarActividade, { query: { adults: '2', date: DIA, time: '09:00', ...query } });
const listar = (query, params) => chamar(getPickups, { query, ...(params ? { params } : {}) });
const reservar = (corpo) => chamar(criarReserva, {
  body: {
    unit_id: 'u1', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', check_in: DIA, tour_time: '09:00',
    adults: 2, children: 0, payment_method: 'cash', ...corpo,
  },
});
const reservas = () => mockBd.tabelas.reservations;

describe('GET /pickups', () => {
  it('lista os locais activos com hora de recolha, preco e base do preco', async () => {
    mockBd.tabelas.unit_pickups.push(pickup('C', { active: false }), pickup('D', {}, { active: false }));
    const r = await listar({ date: DIA, time: '09:00' });
    expect(r.status).toBe(200);
    expect(r.corpo.data).toEqual([
      { pickup_point_id: 'A', name: 'Hotel A', address: 'Santa Maria', minutes_before: 30, pickup_time: '08:30', price: 5, quota: null, remaining: null, price_basis: 'person' },
      { pickup_point_id: 'B', name: 'Hotel B', address: 'Santa Maria', minutes_before: 15, pickup_time: '08:45', price: 0, quota: null, remaining: null, price_basis: 'person' },
    ]);
  });

  it('modo privado da preco por viatura; lang=en da o nome em ingles', async () => {
    const r = await listar({ date: DIA, time: '09:00', mode: 'private', lang: 'en' });
    expect(r.corpo.data[0]).toMatchObject({ name: 'Hotel A EN', price_basis: 'vehicle' });
  });

  it('modo quota: lugares que restam na saida; nunca cria a saida', async () => {
    mockBd.tabelas.units = [unidade({}, { pickup_mode: 'quota' })];
    mockBd.tabelas.unit_pickups = [pickup('A', { quota: 4 })];
    expect((await listar({ date: DIA, time: '09:00' })).corpo.data[0].remaining).toBe(4);
    expect(mockBd.tabelas.departures).toHaveLength(0);

    mockBd.tabelas.departures = [{ id: 'd1', unit_id: 'u1', operator_id: 'op1', date: DIA, start_time: '09:00:00', capacity: 10, status: 'open', pickup_mode: 'quota' }];
    mockBd.tabelas.reservations = [{ id: 'x', departure_id: 'd1', pickup_point_id: 'A', guests: 3, status: 'confirmed' }];
    expect((await listar({ date: DIA, time: '09:00' })).corpo.data[0].remaining).toBe(1);
  });

  it('sem saidas ligadas a quota nao se aplica, por isso nao mostra lugares', async () => {
    mockBd.tabelas.units = [unidade({}, { pickup_mode: 'quota', uses_departures: false })];
    mockBd.tabelas.unit_pickups = [pickup('A', { quota: 4 })];
    expect((await listar({ date: DIA, time: '09:00' })).corpo.data[0].remaining).toBeNull();
  });

  it('actividade sem horarios: sem hora de recolha', async () => {
    mockBd.tabelas.units = [unidade({ time_slots: [] }, { uses_departures: false })];
    expect((await listar({ date: DIA })).corpo.data[0].pickup_time).toBeNull();
  });

  it('data ou hora invalidas dao 400', async () => {
    expect(await listar({ date: '2027-02-30', time: '09:00' })).toMatchObject({ status: 400, corpo: { code: 'INVALID_DATES' } });
    expect(await listar({ date: DIA, time: '10:00' })).toMatchObject({ status: 400, corpo: { code: 'INVALID_TIME_SLOT' } });
    expect(await listar({ date: [DIA, DIA], time: '09:00' })).toMatchObject({ status: 400 });
  });

  it('actividade inactiva ou de outro operador da 404', async () => {
    mockBd.tabelas.units = [unidade({}, { status: 'inactive' }), unidade({}, { id: 'u2', operator_id: 'op2' })];
    expect((await listar({ date: DIA })).status).toBe(404);
    expect((await listar({ date: DIA }, { slug: 'demo', unitId: 'u2' })).status).toBe(404);
    expect((await listar({ date: DIA }, { slug: 'nao-existe', unitId: 'u1' })).status).toBe(404);
  });
});

describe('cotacao com pickup', () => {
  it('cotacao com pickup soma o pickup depois do desconto', async () => {
    const { data } = (await cotar({ pickup: 'A', voucher: 'DEZ' })).corpo;
    expect(data.error).toBeNull();
    expect(data.total).toBe(82);
    expect(data.before).toBe(90);
    expect(data.lines[data.lines.length - 1]).toEqual({ type: 'pickup', description: 'Hotel A', quantity: 2, total: 10 });
    expect(data.lines[data.lines.length - 2]).toMatchObject({ type: 'discount', total: -8 });
    expect(mockBd.tabelas.departures).toHaveLength(0);
  });

  it('privado conta uma viatura', async () => {
    mockBd.tabelas.units = [unidade({ price_private: 100 })];
    const { data } = (await cotar({ adults: '6', mode: 'private', pickup: 'A' })).corpo;
    expect(data.total).toBe(105);
    expect(data.lines[data.lines.length - 1]).toEqual({ type: 'pickup', description: 'Hotel A', quantity: 1, total: 5 });
  });

  it('sem pickup numa actividade que o exige: PICKUP_REQUIRED em data.error, com o preco sem pickup', async () => {
    const r = await cotar({});
    expect(r.status).toBe(200);
    expect(r.corpo.data.error).toEqual({ code: 'PICKUP_REQUIRED', message_pt: expect.any(String), message_en: expect.any(String) });
    expect(r.corpo.data.total).toBe(80);
  });

  it('com ponto de encontro o pickup e opcional', async () => {
    mockBd.tabelas.units = [unidade({ meeting_point: 'Pontão de Santa Maria' })];
    const { data } = (await cotar({})).corpo;
    expect(data.error).toBeNull();
    expect(data.total).toBe(80);
    expect(data.lines.some((l) => l.type === 'pickup')).toBe(false);
  });

  it('pickup desconhecido: INVALID_PICKUP em data.error', async () => {
    expect((await cotar({ pickup: 'Z' })).corpo.data.error.code).toBe('INVALID_PICKUP');
  });

  it('data ou hora invalidas dao 400', async () => {
    expect(await cotar({ date: 'amanha', pickup: 'A' })).toMatchObject({ status: 400, corpo: { code: 'INVALID_DATES' } });
    expect(await cotar({ time: '10:30', pickup: 'A' })).toMatchObject({ status: 400, corpo: { code: 'INVALID_TIME_SLOT' } });
  });
});

describe('reserva com saida e pickup', () => {
  it('reserva com pickup grava as copias e o total', async () => {
    const r = await reservar({ pickup_point_id: 'A', voucher_code: 'DEZ' });
    expect(r.status).toBe(201);
    expect(mockBd.tabelas.departures).toHaveLength(1);
    expect(mockBd.tabelas.departures[0]).toMatchObject({ operator_id: 'op1', unit_id: 'u1', date: DIA, start_time: '09:00', capacity: 10 });
    expect(reservas()[0]).toMatchObject({
      departure_id: mockBd.tabelas.departures[0].id, start_time: '09:00', total_price: 82,
      pickup_point_id: 'A', pickup_name: 'Hotel A', pickup_time: '08:30', pickup_price: 5, pickup_total: 10,
    });
  });

  it('o valor reservado e o da cotacao', async () => {
    const { data } = (await cotar({ adults: '3', pickup: 'A', voucher: 'DEZ' })).corpo;
    await reservar({ adults: 3, pickup_point_id: 'A', voucher_code: 'DEZ' });
    expect(reservas()[0].total_price).toBe(data.total);
  });

  it('ignora preco, nome, hora e saida enviados pelo cliente', async () => {
    const r = await reservar({
      pickup_point_id: 'A', pickup_price: 0, pickup_total: 0, pickup_name: 'X', pickup_time: '03:00', departure_id: 'alheia', total_price: 1,
    });
    expect(r.status).toBe(201);
    expect(reservas()[0]).toMatchObject({ pickup_name: 'Hotel A', pickup_time: '08:30', pickup_total: 10, total_price: 90 });
    expect(reservas()[0].departure_id).toBe(mockBd.tabelas.departures[0].id);
  });

  it('os emails ao cliente e ao operador levam o local e a hora de recolha', async () => {
    await reservar({ pickup_point_id: 'A' });
    const textos = enviarEmail.mock.calls.map(([m]) => [m.to, m.text]);
    expect(textos.map(([para]) => para)).toEqual(['ana@exemplo.cv', 'op@exemplo.cv']);
    for (const [, texto] of textos) expect(texto).toContain('- Local de recolha: Hotel A\n- Hora de recolha: 08:30\n');
  });

  it('reserva privada paga uma viatura', async () => {
    mockBd.tabelas.units = [unidade({ price_private: 100 })];
    await reservar({ adults: 6, booking_mode: 'private', pickup_point_id: 'A' });
    expect(reservas()[0]).toMatchObject({ is_group_booking: true, pickup_total: 5, total_price: 105 });
  });

  it('reserva sem pickup numa actividade que o exige da 400 PICKUP_REQUIRED', async () => {
    const r = await reservar({});
    expect(r).toMatchObject({ status: 400, corpo: { code: 'PICKUP_REQUIRED', error: expect.any(String), message_en: expect.any(String) } });
    expect(reservas()).toHaveLength(0);
    expect(mockBd.tabelas.departures).toHaveLength(0);
  });

  it('pickup de outro operador da 400 INVALID_PICKUP', async () => {
    mockBd.tabelas.unit_pickups.push(pickup('Z', { operator_id: 'op2', unit_id: 'u2' }));
    const r = await reservar({ pickup_point_id: 'Z' });
    expect(r).toMatchObject({ status: 400, corpo: { code: 'INVALID_PICKUP' } });
    expect(reservas()).toHaveLength(0);
  });

  it('DEPARTURE_FULL do insert da 409 com message_en', async () => {
    mockBd.erroInsert = { code: 'P0001', message: 'DEPARTURE_FULL' };
    const r = await reservar({ pickup_point_id: 'A' });
    expect(r.status).toBe(409);
    expect(r.corpo).toEqual({
      error: 'Esta saída já não tem lugares suficientes.', message_en: 'This departure no longer has enough places.', code: 'DEPARTURE_FULL',
    });
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('com saida, o gatilho decide: a verificacao depois do insert nao corre', async () => {
    mockBd.concorrente = {
      id: 'outra', unit_id: 'u1', check_in: DIA, start_time: '09:00', guests: 10, status: 'confirmed', created_at: '2027-02-01T00:00:00Z',
    };
    expect((await reservar({ pickup_point_id: 'A' })).status).toBe(201);
    expect(mockBd.apagadas).toHaveLength(0);
  });

  it('sem saida, quem perde a corrida pelo ultimo lugar e desfeito com 409', async () => {
    mockBd.tabelas.units = [unidade({}, { uses_departures: false })];
    mockBd.concorrente = {
      id: 'outra', unit_id: 'u1', check_in: DIA, start_time: '09:00', guests: 10, status: 'confirmed', created_at: '2027-02-01T00:00:00Z',
    };
    expect(await reservar({ pickup_point_id: 'A' })).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
    expect(reservas().map((r) => r.id)).toEqual(['outra']);
  });

  it('sem uses_departures o pickup grava-se na mesma, sem saida', async () => {
    mockBd.tabelas.units = [unidade({}, { uses_departures: false })];
    const r = await reservar({ pickup_point_id: 'A' });
    expect(r.status).toBe(201);
    expect(reservas()[0]).toMatchObject({ pickup_name: 'Hotel A', pickup_total: 10, total_price: 90 });
    expect(reservas()[0].departure_id).toBeUndefined();
    expect(mockBd.tabelas.departures).toHaveLength(0);
  });

  it('a mesma reserva com outro local de recolha nao e tratada como repetida', async () => {
    mockBd.tabelas.unit_pickups = [pickup('A'), pickup('C')];
    await reservar({ pickup_point_id: 'A' });
    mockBd.tabelas.reservations.forEach((r) => { r.source = 'public'; });
    expect((await reservar({ pickup_point_id: 'A' })).status).toBe(200);
    expect((await reservar({ pickup_point_id: 'C' })).status).toBe(201);
    expect(reservas().map((r) => r.pickup_point_id)).toEqual(['A', 'C']);
  });
});

describe('trocar uma reserva retida por outra', () => {
  const PRAZO = '2027-03-01T10:20:00.000Z';
  const RETIDA = {
    id: 'antiga', operator_id: 'op1', unit_id: 'u1', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', source: 'public',
    check_in: DIA, check_out: DIA, start_time: '09:00', guests: 2, is_group_booking: false, total_price: 90, notes: null,
    status: 'pending', payment_status: 'pending', payment_method: 'paypal', hold_expires_at: PRAZO, cancel_reason: null,
    created_at: '2027-03-01T09:50:00.000Z', departure_id: 'd1', pickup_point_id: 'A',
  };
  const intacta = { status: 'pending', cancel_reason: null, hold_expires_at: PRAZO };
  const antiga = () => reservas().find((r) => r.id === 'antiga');
  const activas = () => reservas().filter((r) => r.status !== 'cancelled').map((r) => r.id);
  const substituidaNoInsert = () => mockBd.noInsert.find((r) => r.id === 'antiga');

  beforeEach(() => {
    mockBd.tabelas.units = [unidade({}, { pickup_mode: 'quota' })];
    mockBd.tabelas.unit_pickups = [pickup('A', { quota: 4 }), pickup('B', { quota: 3 })];
    mockBd.tabelas.departures = [{ id: 'd1', unit_id: 'u1', operator_id: 'op1', date: DIA, start_time: '09:00', capacity: 10, status: 'open', pickup_mode: 'quota' }];
    mockBd.tabelas.reservations = [{ ...RETIDA }];
  });

  it('pickup novo sem lugares: 409 PICKUP_FULL e a retida fica como estava', async () => {
    reservas().push({ ...RETIDA, id: 'x', customer_email: 'x@exemplo.cv', customer_name: 'X', pickup_point_id: 'B', status: 'confirmed', payment_method: 'cash' });
    const r = await reservar({ pickup_point_id: 'B' });
    expect(r.status).toBe(409);
    expect(r.corpo).toEqual({
      error: 'Este local de recolha já não tem lugares suficientes.', message_en: 'This pickup point no longer has enough places.', code: 'PICKUP_FULL',
    });
    expect(mockBd.inseriu).toBe(false);
    expect(mockBd.noInsert).toEqual([]);
    expect(antiga()).toEqual(RETIDA);
  });

  it('grupo que cresce acima da quota: 409 e a retida fica; ate a quota troca, sem contar a propria', async () => {
    expect(await reservar({ adults: 5, pickup_point_id: 'A' })).toMatchObject({ status: 409, corpo: { code: 'PICKUP_FULL' } });
    expect(antiga()).toEqual(RETIDA);
    expect((await reservar({ adults: 4, pickup_point_id: 'A' })).status).toBe(201);
    expect(antiga()).toMatchObject({ status: 'cancelled', cancel_reason: 'replaced' });
    expect(activas()).toHaveLength(1);
  });

  it('quota so conta no modo quota da saida', async () => {
    mockBd.tabelas.departures[0].pickup_mode = 'shared';
    expect((await reservar({ adults: 6, pickup_point_id: 'B' })).status).toBe(201);
  });

  it.each(['PICKUP_FULL', 'DEPARTURE_FULL'])('%s no insert: a retida volta a pendente com o mesmo prazo', async (codigo) => {
    mockBd.erroInsert = { code: 'P0001', message: codigo };
    expect(await reservar({ pickup_point_id: 'B' })).toMatchObject({ status: 409, corpo: { code: codigo } });
    expect(substituidaNoInsert()).toMatchObject({ status: 'cancelled', cancel_reason: 'replaced' });
    expect(antiga()).toMatchObject(intacta);
  });

  it('erro inesperado no insert: a retida volta e o erro sobe', async () => {
    mockBd.erroInsert = { code: '08006', message: 'sem ligacao' };
    expect((await reservar({ pickup_point_id: 'B' })).lancou.message).toBe('sem ligacao');
    expect(antiga()).toMatchObject(intacta);
  });

  it('se repor a retida falhar, o cliente recebe na mesma a recusa original', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockBd.erroInsert = { code: 'P0001', message: 'PICKUP_FULL' };
    mockBd.erroRepor = { code: 'P0001', message: 'DEPARTURE_FULL' };
    expect(await reservar({ pickup_point_id: 'B' })).toMatchObject({ status: 409, corpo: { code: 'PICKUP_FULL' } });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('repor'), 'antiga', 'DEPARTURE_FULL');
    log.mockRestore();
  });

  describe('retida sem saida, de antes de ligar as saidas', () => {
    const recusar = async () => {
      mockBd.erroInsert = { code: 'P0001', message: 'DEPARTURE_FULL' };
      expect(await reservar({ pickup_point_id: 'B' })).toMatchObject({ status: 409, corpo: { code: 'DEPARTURE_FULL' } });
    };
    beforeEach(() => { Object.assign(reservas()[0], { departure_id: null, start_time: '14:00' }); });

    it('volta ja ligada a saida da sua hora, no mesmo update', async () => {
      await recusar();
      const criada = mockBd.tabelas.departures.find((d) => d.start_time === '14:00');
      expect(criada).toMatchObject({ operator_id: 'op1', date: DIA, capacity: 4 });
      expect(antiga()).toMatchObject({ ...intacta, departure_id: criada.id });
    });

    it('se a saida ja nao tiver lugares fica cancelada, como as outras', async () => {
      const log = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockBd.erroRepor = { code: 'P0001', message: 'DEPARTURE_CLOSED' };
      await recusar();
      expect(antiga()).toMatchObject({ status: 'cancelled', cancel_reason: 'replaced', departure_id: null });
      expect(log).toHaveBeenCalledWith(expect.stringContaining('repor'), 'antiga', 'DEPARTURE_CLOSED');
      log.mockRestore();
    });

    it('hora que ja nao esta na ficha: volta sem saida, como antes', async () => {
      reservas()[0].start_time = '11:30';
      await recusar();
      expect(antiga()).toMatchObject({ ...intacta, departure_id: null });
    });
  });

  it('so repoe as que esta reserva cancelou', async () => {
    reservas().push({ ...RETIDA, id: 'mais-antiga', status: 'cancelled', cancel_reason: 'replaced' });
    mockBd.erroInsert = { code: 'P0001', message: 'DEPARTURE_FULL' };
    await reservar({ pickup_point_id: 'B' });
    expect(activas()).toEqual(['antiga']);
  });

  describe('sem saida', () => {
    beforeEach(() => {
      mockBd.tabelas.units = [unidade({ time_slots: [] }, { uses_departures: false })];
      Object.assign(reservas()[0], { departure_id: null, start_time: null });
    });

    it('erro depois do insert: a nova e apagada e a retida volta', async () => {
      mockBd.falharDepoisDoInsert = 'ota_reservation_holds';
      expect((await reservar({ tour_time: undefined, pickup_point_id: 'B' })).lancou.message).toBe('falha de leitura');
      expect(substituidaNoInsert().status).toBe('cancelled');
      expect(activas()).toEqual(['antiga']);
      expect(antiga()).toMatchObject(intacta);
    });

    it('perdeu a corrida pelo lugar: a nova e apagada e a retida volta', async () => {
      mockBd.concorrente = { id: 'outra', unit_id: 'u1', check_in: DIA, start_time: null, guests: 10, status: 'confirmed', created_at: '2027-02-01T00:00:00Z' };
      expect((await reservar({ tour_time: undefined, pickup_point_id: 'B' })).status).toBe(409);
      expect(activas()).toEqual(['antiga', 'outra']);
      expect(antiga()).toMatchObject(intacta);
    });
  });

  it('troca aceite: a retida antiga continua substituida', async () => {
    expect((await reservar({ pickup_point_id: 'B' })).status).toBe(201);
    expect(antiga()).toMatchObject({ status: 'cancelled', cancel_reason: 'replaced' });
    expect(activas()).toHaveLength(1);
  });
});

describe('grupo privado maior do que a saida', () => {
  const META = { time_slots: [{ time: '09:00', capacity: 4 }], price_private: 100, meeting_point: 'Pontao' };
  const privada = (adults) => reservar({ adults, booking_mode: 'private' });
  const mes = async (pax) => (await chamar(getAvailabilityMonth, { query: { month: DIA.slice(0, 7), pax: String(pax), mode: 'private' } })).corpo.data.days[DIA];
  const horario = async () => (await chamar(getSlotAvailability, { query: { date: DIA } })).corpo.data[0];

  it('com saidas: recusada antes de gravar, e a pagina sabe o maximo', async () => {
    mockBd.tabelas.units = [unidade(META)];
    expect(await privada(5)).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
    expect(mockBd.tabelas.departures).toHaveLength(0);
    expect(await mes(5)).toBeUndefined();
    expect(await mes(4)).toBe(true);
    expect(await horario()).toMatchObject({ privateAvailable: true, privateMax: 4 });
    expect((await privada(4)).status).toBe(201);
  });

  it('sem saidas: tudo como antes', async () => {
    mockBd.tabelas.units = [unidade(META, { uses_departures: false })];
    expect(await mes(5)).toBe(true);
    expect(await horario()).toEqual({ time: '09:00', capacity: 4, remaining: 4, privateAvailable: true, closed: false });
    expect((await privada(5)).status).toBe(201);
  });
});

describe('base do preco do pickup conforme a opcao', () => {
  const OPCOES = [
    { id: 'jipe', name_pt: 'Jipe', type: 'per_vehicle', price: 90, seats: 4 },
    { id: 'grupo', name_pt: 'Grupo', type: 'per_group', price: 200 },
    { id: 'pessoa', name_pt: 'Lugar', type: 'per_person', price: 30 },
  ];
  beforeEach(() => {
    mockBd.tabelas.units = [unidade({ options: OPCOES })];
    mockBd.tabelas.unit_pickups = [pickup('A', { price: 20 })];
  });

  it.each([
    /* opcao, linha da cotacao (quantidade, total), total da reserva, ocupa a saida inteira */
    ['jipe', 'vehicle', 2, 40, 220, false],
    ['grupo', 'vehicle', 1, 20, 220, true],
    ['pessoa', 'person', 6, 120, 300, false],
  ])('opcao %s: pickup por %s', async (opcao, base, quantidade, totalPickup, total, privada) => {
    const lista = (await listar({ date: DIA, time: '09:00', option: opcao })).corpo.data;
    expect(lista[0].price_basis).toBe(base);

    const { data } = (await cotar({ adults: '6', option: opcao, vehicles: '2', pickup: 'A' })).corpo;
    expect(data.lines[data.lines.length - 1]).toEqual({ type: 'pickup', description: 'Hotel A', quantity: quantidade, total: totalPickup });
    expect(data.total).toBe(total);

    expect((await reservar({ adults: 6, option_id: opcao, vehicles: 2, pickup_point_id: 'A' })).status).toBe(201);
    expect(reservas()[0]).toMatchObject({ pickup_price: 20, pickup_total: totalPickup, total_price: total, is_group_booking: privada });
  });

  it('a opcao por veiculo continua a partilhar os lugares da saida', async () => {
    expect((await reservar({ adults: 6, option_id: 'jipe', pickup_point_id: 'A' })).status).toBe(201);
    const outra = { customer_name: 'Rui', customer_email: 'rui@exemplo.cv', option_id: 'jipe', pickup_point_id: 'A' };
    expect((await reservar({ ...outra, adults: 4 })).status).toBe(201);
    expect(reservas().map((r) => r.guests)).toEqual([6, 4]);
  });

  it('actividade so com preco privado: sem mode a recolha e por viatura; um mode explicito manda', async () => {
    const base = async (q) => (await listar({ date: DIA, time: '09:00', ...q })).corpo.data[0].price_basis;
    mockBd.tabelas.units = [unidade({ price_private: 200 }, { base_price: 0 })];
    expect(await base({})).toBe('vehicle');
    expect(await base({ mode: 'per_person' })).toBe('person');
    mockBd.tabelas.units = [unidade({ price_private: 200 })]; // tem preco por pessoa
    expect(await base({})).toBe('person');
  });

  it('sem opcao, ou com uma opcao desconhecida, a lista segue o mode', async () => {
    const base = async (q) => (await listar({ date: DIA, time: '09:00', ...q })).corpo.data[0].price_basis;
    expect(await base({})).toBe('person');
    expect(await base({ mode: 'private' })).toBe('vehicle');
    expect(await base({ mode: 'private', option: 'nao-existe' })).toBe('vehicle');
    expect(await base({ mode: 'private', option: 'pessoa' })).toBe('person');
  });
});

describe('actividade sem horarios', () => {
  beforeEach(() => {
    mockBd.tabelas.units = [unidade({ time_slots: [] }, { uses_departures: false })];
    mockBd.tabelas.unit_pickups = [];
  });
  const familia = (nome, adults) => reservar({ tour_time: undefined, customer_name: nome, customer_email: `${nome}@exemplo.cv`, adults });

  it('actividade sem horarios aceita a segunda familia no mesmo dia', async () => {
    expect((await familia('ana', 4)).status).toBe(201);
    jest.setSystemTime(new Date('2027-03-01T10:01:00Z'));
    expect((await familia('rui', 6)).status).toBe(201);
    jest.setSystemTime(new Date('2027-03-01T10:02:00Z'));
    expect(await familia('eva', 1)).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
    expect(reservas()).toHaveLength(2);
  });

  it('passeio privado: a primeira reserva ocupa o dia, mesmo com preco por pessoa', async () => {
    mockBd.tabelas.units = [unidade({ time_slots: [], tour_type: 'privado' }, { uses_departures: false })];
    expect((await familia('ana', 2)).status).toBe(201);
    expect(await familia('rui', 2)).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
    const { data } = (await chamar(getAvailabilityMonth, { query: { month: DIA.slice(0, 7), pax: '1' } })).corpo;
    expect(data.days[DIA]).toBeUndefined();
    expect(data.days['2027-03-11']).toBe(true);
  });

  it('passeio privado: de duas reservas ao mesmo tempo fica so a primeira', async () => {
    mockBd.tabelas.units = [unidade({ time_slots: [], tour_type: 'privado' }, { uses_departures: false })];
    mockBd.concorrente = { id: 'outra', unit_id: 'u1', check_in: DIA, start_time: null, guests: 2, status: 'confirmed', created_at: '2027-02-01T00:00:00Z' };
    expect(await familia('ana', 2)).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
    expect(reservas().map((r) => r.id)).toEqual(['outra']);
  });

  it('o pickup grava-se sem hora de recolha', async () => {
    mockBd.tabelas.unit_pickups = [pickup('A')];
    const r = await reservar({ tour_time: undefined, pickup_point_id: 'A' });
    expect(r.status).toBe(201);
    expect(reservas()[0]).toMatchObject({ pickup_time: null, pickup_total: 10, total_price: 90 });
  });

  it.each(['ota_reservation_holds', 'reservations'])('se a verificacao depois do insert falhar (%s), a reserva e apagada e o erro sobe', async (tabela) => {
    mockBd.falharDepoisDoInsert = tabela;
    const r = await familia('ana', 2);
    expect(r.lancou).toBeInstanceOf(Error);
    expect(r.lancou.message).toBe('falha de leitura');
    expect(mockBd.apagadas).toHaveLength(1);
    expect(reservas()).toHaveLength(0);
    expect(enviarEmail).not.toHaveBeenCalled();
  });
});
