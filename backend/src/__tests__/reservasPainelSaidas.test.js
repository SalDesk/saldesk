/* Reservas feitas no painel e pelo vendedor de praia, e edicao de reservas: saidas, recolha e preco
   do servidor. Os helpers sao os reais; a base de dados e uma lista em memoria que aplica os filtros
   das consultas e as regras do gatilho verificar_lugares_reserva (migracao 085). */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../messaging/outbox', () => ({ cancelarPorReserva: jest.fn() }));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })), actualizarStatsCheckout: jest.fn() }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/emailTemplates', () => ({
  confirmacaoClienteEmail: jest.fn(() => ({ subject: 's', html: 'h', text: 't' })),
  notificacaoOperadorEmail: jest.fn(() => ({ subject: 's', html: 'h', text: 't' })),
}));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/cancelamentoParceiro', () => ({ aoCancelarReservaDoVendedor: jest.fn(), aoCancelarReservaDoPrestador: jest.fn() }));

const mockBd = {};

jest.mock('../config/supabase', () => {
  const ACTIVOS = ['pending', 'confirmed', 'checked_in'];
  const COLUNAS_DO_GATILHO = ['departure_id', 'status', 'guests', 'is_group_booking', 'pickup_point_id'];
  const hora = (t) => (t ? String(t).slice(0, 5) : null);
  // Copia em JS de verificar_lugares_reserva; devolve o codigo do erro ou null
  function gatilho(nova, antiga) {
    if (!nova.departure_id || !ACTIVOS.includes(nova.status)) return null;
    if (antiga && antiga.departure_id === nova.departure_id && ACTIVOS.includes(antiga.status) && nova.guests <= antiga.guests
      && antiga.is_group_booking === nova.is_group_booking && antiga.pickup_point_id === nova.pickup_point_id) return null;
    const dep = mockBd.tabelas.departures.find((d) => d.id === nova.departure_id);
    if (!dep) return 'DEPARTURE_NOT_FOUND';
    if (dep.operator_id !== nova.operator_id || dep.unit_id !== nova.unit_id || dep.date !== nova.check_in
      || hora(dep.start_time) !== hora(nova.start_time)) return 'DEPARTURE_MISMATCH';
    if (dep.status !== 'open') return 'DEPARTURE_CLOSED';
    const outras = mockBd.tabelas.reservations.filter((r) => r.departure_id === dep.id && ACTIVOS.includes(r.status) && r.id !== nova.id);
    const ocupados = outras.reduce((s, r) => s + r.guests, 0);
    if (nova.guests > dep.capacity || outras.some((r) => r.is_group_booking) || (nova.is_group_booking && ocupados > 0)
      || ocupados + nova.guests > dep.capacity) return 'DEPARTURE_FULL';
    if (dep.pickup_mode === 'quota' && nova.pickup_point_id) {
      const lig = mockBd.tabelas.unit_pickups.find((p) => p.unit_id === nova.unit_id && p.pickup_point_id === nova.pickup_point_id);
      const noLocal = outras.filter((r) => r.pickup_point_id === nova.pickup_point_id).reduce((s, r) => s + r.guests, 0);
      if (lig && lig.quota != null && noLocal + nova.guests > lig.quota) return 'PICKUP_FULL';
    }
    return null;
  }
  const recusa = (codigo) => ({ data: null, error: { code: 'P0001', message: codigo } });

  function construir(tabela) {
    const filtros = [];
    let accao = 'ler';
    let payload = null;
    const b = {};
    const f = (fn) => { filtros.push(fn); return b; };
    ['select', 'order', 'limit', 'or', 'range'].forEach((m) => { b[m] = () => b; });
    b.eq = (k, v) => f((r) => (k === 'start_time' ? hora(r[k]) === hora(v) : r[k] === v));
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
        mockBd.seq += 1;
        const nova = { id: `${tabela}-${mockBd.seq}`, created_at: new Date().toISOString(), ...(tabela === 'departures' ? { status: 'open' } : {}), ...payload };
        if (tabela === 'reservations') {
          if (mockBd.concorrente) linhas.push(mockBd.concorrente); // gravada entre a verificacao e o insert
          if (mockBd.antesDoInsert) mockBd.antesDoInsert();
          const codigo = gatilho(nova, null);
          if (codigo) return recusa(codigo);
          mockBd.inseriu = true;
        }
        linhas.push(nova);
        return { data: [{ ...nova }], error: null };
      }
      if (accao === 'ler' && mockBd.inseriu && mockBd.falharDepoisDoInsert === tabela) return { data: null, error: new Error('falha de leitura') };
      const achadas = linhas.filter((r) => filtros.every((fn) => fn(r)));
      if (accao === 'apagar') {
        if (mockBd.erroApagar) return { data: null, error: mockBd.erroApagar };
        mockBd.tabelas[tabela] = linhas.filter((r) => !achadas.includes(r));
      }
      if (accao === 'mudar') {
        if (tabela === 'reservations' && Object.keys(payload).some((c) => COLUNAS_DO_GATILHO.includes(c))) {
          for (const r of achadas) {
            const codigo = gatilho({ ...r, ...payload }, r);
            if (codigo) return recusa(codigo);
          }
        }
        achadas.forEach((r) => Object.assign(r, payload));
        if (tabela === 'reservations') mockBd.mudancas.push(payload);
      }
      return { data: achadas.map((r) => ({ ...r })), error: null };
    };
    const uma = () => { const { data, error } = executar(); return { data: data ? data[0] || null : null, error }; };
    b.single = () => Promise.resolve(uma());
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(executar()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { criar, actualizar, orcamentoEdicao } = require('../controllers/reservationsController');
const { enviarEmail } = require('../helpers/emailHelper');
const { obterOuCriarCliente } = require('../helpers/customerHelper');
const { confirmacaoClienteEmail, notificacaoOperadorEmail } = require('../helpers/emailTemplates');

const DIA = '2027-03-10';
const OUTRO_DIA = '2027-03-11';
const HORARIOS = [{ time: '09:00', capacity: 10 }, { time: '14:00', capacity: 4 }];
const SEM_PICKUP = { pickup_point_id: null, pickup_name: null, pickup_time: null, pickup_price: null, pickup_total: null };

function unidade(meta = {}, extra = {}) {
  return {
    id: 'u1', operator_id: 'op1', name: 'Volta à ilha', status: 'active', base_price: 40, capacity: 10,
    uses_departures: true, pickup_mode: 'shared', pricing_rules: [], operators: { operator_type: 'activity' },
    description: JSON.stringify({ time_slots: HORARIOS, ...meta }), ...extra,
  };
}
function pickup(id, extra = {}) {
  return {
    unit_id: 'u1', operator_id: 'op1', pickup_point_id: id, minutes_before: 30, price: 5, quota: null, active: true, sort: 0,
    pickup_points: { name_pt: `Hotel ${id}`, name_en: null, address: null, active: true }, ...extra,
  };
}
function saida(id, extra = {}) {
  return { id, operator_id: 'op1', unit_id: 'u1', date: DIA, start_time: '09:00:00', capacity: 10, status: 'open', pickup_mode: 'shared', ...extra };
}
function reservaBase(extra = {}) {
  return {
    id: 'r1', operator_id: 'op1', unit_id: 'u1', source: 'admin', status: 'confirmed', check_in: DIA, check_out: DIA, start_time: '09:00:00',
    guests: 2, is_group_booking: false, total_price: 80, amount_paid: 0, payment_status: 'pending', voucher_id: null, driver_included: false,
    duration_minutes: null, created_at: '2026-02-01T00:00:00Z', departure_id: null, ...SEM_PICKUP, ...extra,
  };
}
const COM_PICKUP = { pickup_point_id: 'A', pickup_name: 'Hotel A', pickup_time: '08:30:00', pickup_price: 5, pickup_total: 10, total_price: 90 };

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(mockBd, {
    seq: 0, concorrente: null, antesDoInsert: null, inseriu: false, falharDepoisDoInsert: null, erroApagar: null, mudancas: [],
    tabelas: {
      operators: [{ id: 'op1', name: 'Sal Aventura', email: 'op@exemplo.cv', currency: 'EUR', language: 'pt' }],
      units: [unidade()], unit_pickups: [pickup('A')], departures: [], reservations: [], seller_commissions: [],
      notifications: [], ota_reservation_holds: [], blocked_dates: [],
    },
  });
});

const DONO = { operator: { id: 'op1' } };
const VENDEDOR = { operator: null, staff: { id: 's1', operator_id: 'op1', name: 'Rui', commission_pct: 10 } };

async function chamar(fn, pedido) {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await fn({ params: { id: 'r1' }, query: {}, body: {}, ...pedido }, res, next);
  if (next.mock.calls.length) return { lancou: next.mock.calls[0][0] };
  return { status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200, corpo: res.json.mock.calls[0][0] };
}
const reservar = (corpo = {}, quem = DONO) => chamar(criar, {
  ...quem,
  body: {
    unit_id: 'u1', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', check_in: DIA, check_out: DIA, start_time: '09:00', guests: 2, ...corpo,
  },
});
const editar = (body) => chamar(actualizar, { ...DONO, body });
const orcar = (body) => chamar(orcamentoEdicao, { ...DONO, body });
const bd = () => mockBd.tabelas;
const r1 = () => bd().reservations.find((r) => r.id === 'r1');
function semAvisos() {
  expect(enviarEmail).not.toHaveBeenCalled();
  expect(bd().seller_commissions).toEqual([]);
  expect(bd().notifications).toEqual([]);
}

describe('criar: preco', () => {
  it('colaborador com total_amount 10 fica com o preco do servidor', async () => {
    const r = await reservar({ total_amount: 10, pickup_point_id: 'A' }, VENDEDOR);
    expect(r.status).toBe(201);
    expect(bd().reservations[0]).toMatchObject({ total_price: 90, pickup_total: 10, seller_id: 's1' });
    expect(bd().seller_commissions[0]).toMatchObject({ amount: 9, percentage: 10 });
    expect(confirmacaoClienteEmail).toHaveBeenCalledWith(expect.objectContaining({ total: 90 }));
    expect(notificacaoOperadorEmail).toHaveBeenCalledWith(expect.objectContaining({ total: 90 }));
  });

  it('dono com total_amount 10 fica com 10', async () => {
    await reservar({ total_amount: 10 });
    expect(bd().reservations[0].total_price).toBe(10);
  });

  it('o total enviado pelo dono ja inclui a recolha', async () => {
    await reservar({ total_amount: 100, pickup_point_id: 'A' });
    expect(bd().reservations[0]).toMatchObject({ total_price: 100, pickup_price: 5, pickup_total: 10 });
  });
});

describe('criar: recolha nos emails', () => {
  const notes_guest = JSON.stringify({ hotel: 'Hotel Morabeza', room: '12' });
  const HOTEL = 'Hotel Morabeza — Quarto/Apto 12';

  it('os dois emails levam o local e a hora gravados; o do operador leva tambem o hotel', async () => {
    await reservar({ pickup_point_id: 'A', notes_guest }, VENDEDOR);
    const gravada = { pickupName: 'Hotel A', pickupTime: '08:30', startTime: '09:00' };
    expect(bd().reservations[0]).toMatchObject({ pickup_name: 'Hotel A', pickup_time: '08:30' });
    expect(confirmacaoClienteEmail).toHaveBeenCalledWith(expect.objectContaining(gravada));
    expect(notificacaoOperadorEmail).toHaveBeenCalledWith(expect.objectContaining({ ...gravada, hotel: HOTEL }));
  });

  it('sem local escolhido, o hotel vai nos dois emails', async () => {
    await reservar({ notes_guest }, VENDEDOR);
    const [cliente] = confirmacaoClienteEmail.mock.calls[0];
    expect(cliente.pickupLocation).toBe(HOTEL);
    expect(cliente.pickupName).toBeFalsy();
    const [operador] = notificacaoOperadorEmail.mock.calls[0];
    expect(operador.pickupName).toBeFalsy();
    expect(operador.hotel).toBe(HOTEL);
  });
});

describe('criar: o vendedor nao fica com um preco errado', () => {
  const MAIOR = { time_slots: [{ time: '09:00', capacity: 20 }], price_tiers: [{ pax_min: 1, pax_max: 4, price: 150 }] };

  it.each([
    ['grupo privado sem escalao', 'NO_PRICE_FOR_GROUP', { guests: 6, booking_mode: 'private' }, 0],
    ['mais pessoas do que a lotacao', 'CAPACITY_EXCEEDED', { guests: 12 }, 480],
  ])('%s: o vendedor recebe 400 e nada e gravado; o dono continua a poder', async (_n, codigo, corpo, totalDono) => {
    bd().units = [unidade(MAIOR)];
    expect(await reservar(corpo, VENDEDOR)).toMatchObject({ status: 400, corpo: { code: codigo, error: expect.any(String), message_en: expect.any(String) } });
    expect(obterOuCriarCliente).not.toHaveBeenCalled();
    expect(bd().departures).toHaveLength(0);
    expect(bd().reservations).toHaveLength(0);
    semAvisos();

    expect((await reservar(corpo)).status).toBe(201);
    expect(bd().reservations[0].total_price).toBe(totalDono);
    bd().reservations = [];
    await reservar({ ...corpo, total_amount: 300 });
    expect(bd().reservations[0].total_price).toBe(300);
  });

  it('opcao com mais pessoas do que a lotacao: o vendedor tambem e recusado', async () => {
    bd().units = [unidade({ ...MAIOR, options: [{ id: 'o1', name_pt: 'Lugar', type: 'per_person', price: 30 }] })];
    expect(await reservar({ guests: 12, option_id: 'o1' }, VENDEDOR)).toMatchObject({ status: 400, corpo: { code: 'CAPACITY_EXCEEDED' } });
    expect(bd().reservations).toHaveLength(0);
  });

  it.each([['vendedor', VENDEDOR], ['dono', DONO]])('%s com check_out no dia seguinte: actividade de um dia, cobrada por pessoa', async (_n, quem) => {
    for (const time_slots of [HORARIOS, []]) {
      bd().reservations = [];
      bd().units = [unidade({ time_slots }, { uses_departures: time_slots.length > 0 })];
      expect((await reservar({ guests: 8, check_out: OUTRO_DIA }, quem)).status).toBe(201);
      expect(bd().reservations[0]).toMatchObject({ total_price: 320, check_in: DIA, check_out: DIA });
    }
    expect(confirmacaoClienteEmail).toHaveBeenLastCalledWith(expect.objectContaining({ total: 320, checkOut: DIA }));
    expect(notificacaoOperadorEmail).toHaveBeenLastCalledWith(expect.objectContaining({ checkOut: DIA }));
  });

  it.each(['hotel', 'rentacar'])('%s continua a cobrar por noite, com as datas enviadas', async (operator_type) => {
    bd().units = [unidade({ time_slots: [] }, { uses_departures: false, operators: { operator_type } })];
    await reservar({ guests: 2, check_out: '2027-03-13' }, VENDEDOR);
    expect(bd().reservations[0]).toMatchObject({ total_price: 120, check_out: '2027-03-13' });
  });
});

describe('criar: recolha', () => {
  it('reserva do painel com pickup grava pickup_total no total', async () => {
    const r = await reservar({ pickup_point_id: 'A', pickup_price: 0, pickup_total: 0 });
    expect(r.status).toBe(201);
    expect(bd().reservations[0]).toMatchObject({
      total_price: 90, pickup_point_id: 'A', pickup_name: 'Hotel A', pickup_time: '08:30', pickup_price: 5, pickup_total: 10,
      departure_id: bd().departures[0].id,
    });
  });

  it('nunca e obrigatoria no painel nem para o vendedor', async () => {
    expect((await reservar()).status).toBe(201);
    expect((await reservar({}, VENDEDOR)).status).toBe(201);
    expect(bd().reservations.map((r) => r.total_price)).toEqual([80, 80]);
  });

  it('local que a actividade nao tem da 400 INVALID_PICKUP e nao grava nada', async () => {
    bd().unit_pickups.push(pickup('Z', { operator_id: 'op2', unit_id: 'u2' }));
    expect(await reservar({ pickup_point_id: 'Z' })).toMatchObject({ status: 400, corpo: { code: 'INVALID_PICKUP', message_en: expect.any(String) } });
    expect(bd().reservations).toHaveLength(0);
    expect(bd().departures).toHaveLength(0);
    semAvisos();
  });

  it('privado e opcao por veiculo pagam a recolha por viatura', async () => {
    bd().units = [unidade({ price_private: 100 })];
    await reservar({ guests: 6, booking_mode: 'private', pickup_point_id: 'A' });
    expect(bd().reservations[0]).toMatchObject({ is_group_booking: true, pickup_total: 5, total_price: 105 });

    bd().reservations = [];
    bd().units = [unidade({ options: [{ id: 'jipe', name_pt: 'Jipe', type: 'per_vehicle', price: 90, seats: 4 }] })];
    await reservar({ guests: 6, option_id: 'jipe', pickup_point_id: 'A' });
    expect(bd().reservations[0]).toMatchObject({ is_group_booking: false, pickup_total: 10, total_price: 190 });
  });

  it.each([['dono', DONO], ['vendedor', VENDEDOR]])('actividade so com preco privado: sem booking_mode a reserva do %s e privada', async (_n, quem) => {
    bd().units = [unidade({ price_private: 200 }, { base_price: 0 })];
    expect((await reservar({ guests: 4, pickup_point_id: 'A' }, quem)).status).toBe(201);
    expect(bd().reservations[0]).toMatchObject({ is_group_booking: true, pickup_total: 5, total_price: 205 });

    bd().reservations = [];
    await reservar({ guests: 4, pickup_point_id: 'A', booking_mode: 'per_person' }, quem);
    expect(bd().reservations[0]).toMatchObject({ is_group_booking: false, pickup_total: 20, total_price: 20 });

    bd().reservations = [];
    bd().units = [unidade({ price_private: 200 })]; // com preco por pessoa nada muda
    await reservar({ guests: 4 }, quem);
    expect(bd().reservations[0]).toMatchObject({ is_group_booking: false, total_price: 160 });
  });

  it('num hotel o pickup_point_id e ignorado', async () => {
    bd().units = [unidade({ time_slots: [] }, { uses_departures: false, operators: { operator_type: 'hotel' } })];
    const r = await reservar({ check_out: OUTRO_DIA, pickup_point_id: 'A' });
    expect(r.status).toBe(201);
    expect(bd().reservations[0].total_price).toBe(40);
    expect(bd().reservations[0].pickup_point_id).toBeUndefined();
  });
});

describe('criar: lugares', () => {
  it('a saida so se cria depois das outras verificacoes', async () => {
    bd().fleet = [];
    expect((await reservar({ fleet_id: 'alheia' })).status).toBeGreaterThanOrEqual(400);
    expect(bd().departures).toHaveLength(0);
  });

  it('saida fechada recusa', async () => {
    bd().departures = [saida('d1', { status: 'closed' })];
    expect((await reservar()).status).toBe(409);
    expect(bd().reservations).toHaveLength(0);
    semAvisos();
  });

  it.each([['dono', DONO], ['vendedor', VENDEDOR]])('saida fechada ou cancelada: o %s recebe DEPARTURE_CLOSED com o seu texto', async (_n, quem) => {
    for (const status of ['closed', 'cancelled']) {
      bd().departures = [saida('d1', { status })];
      expect(await reservar({}, quem)).toEqual({ status: 409, corpo: {
        error: 'Esta saída está fechada.', message_en: 'This departure is closed.', code: 'DEPARTURE_CLOSED',
      } });
    }
    bd().departures = [saida('d1', { capacity: 1 })]; // aberta mas cheia
    expect((await reservar({}, quem)).corpo).toEqual({ error: 'Sem vagas neste horário', code: 'UNAVAILABLE' });
    bd().departures = [saida('d1', { status: 'closed' }), saida('d2', { start_time: '14:00:00', capacity: 1 })];
    expect((await reservar({ start_time: '14:00' }, quem)).corpo.code).toBe('UNAVAILABLE');
  });

  it.each([
    ['DEPARTURE_CLOSED', () => { bd().departures[0].status = 'closed'; }],
    ['DEPARTURE_FULL', () => { bd().departures[0].capacity = 1; }],
  ])('%s do gatilho da 409 com codigo e sem avisos', async (codigo, antes) => {
    mockBd.antesDoInsert = antes;
    expect(await reservar({}, VENDEDOR)).toMatchObject({ status: 409, corpo: { code: codigo, error: expect.any(String), message_en: expect.any(String) } });
    expect(bd().reservations).toHaveLength(0);
    semAvisos();
  });

  it('local de recolha sem lugares na saida: 409 PICKUP_FULL', async () => {
    bd().unit_pickups = [pickup('A', { quota: 3 })];
    bd().departures = [saida('d1', { pickup_mode: 'quota' })];
    bd().reservations = [reservaBase({ departure_id: 'd1', ...COM_PICKUP })];
    expect(await reservar({ pickup_point_id: 'A' })).toMatchObject({ status: 409, corpo: { code: 'PICKUP_FULL' } });
    semAvisos();
  });

  it.each([['com horarios', HORARIOS, '09:00:00'], ['sem horarios', [], null]])(
    'segunda reserva no ultimo lugar e desfeita pelo perdeuOLugar (%s)', async (_n, time_slots, start_time) => {
      bd().units = [unidade({ time_slots }, { uses_departures: false })];
      mockBd.concorrente = reservaBase({ id: 'outra', guests: 9, start_time });
      expect(await reservar({}, VENDEDOR)).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
      expect(bd().reservations.map((r) => r.id)).toEqual(['outra']);
      semAvisos();
    });

  it.each(['ota_reservation_holds', 'reservations'])('se a verificacao depois do insert falhar (%s), apaga a reserva e o erro sobe', async (tabela) => {
    bd().units = [unidade({ time_slots: [] }, { uses_departures: false })];
    mockBd.falharDepoisDoInsert = tabela;
    expect((await reservar({}, VENDEDOR)).lancou.message).toBe('falha de leitura');
    expect(bd().reservations).toHaveLength(0);
    semAvisos();
  });

  it('se nao conseguir apagar a reserva que perdeu o lugar, o erro sobe em vez de dizer que foi desfeita', async () => {
    bd().units = [unidade({}, { uses_departures: false })];
    mockBd.concorrente = reservaBase({ id: 'outra', guests: 9 });
    mockBd.erroApagar = new Error('sem ligacao');
    expect((await reservar({}, VENDEDOR)).lancou.message).toBe('sem ligacao');
    semAvisos();
  });

  describe('passeio privado sem horarios: uma reserva ocupa o dia', () => {
    beforeEach(() => { bd().units = [unidade({ time_slots: [], tour_type: 'privado' }, { uses_departures: false })]; });

    it.each([['dono', DONO], ['vendedor', VENDEDOR]])('a segunda do %s e recusada', async (_n, quem) => {
      expect((await reservar({}, quem)).status).toBe(201);
      expect(await reservar({}, quem)).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
      expect((await reservar({ check_in: OUTRO_DIA, check_out: OUTRO_DIA }, quem)).status).toBe(201);
    });

    it('de duas ao mesmo tempo fica so a primeira', async () => {
      mockBd.concorrente = reservaBase({ id: 'outra', start_time: null });
      expect(await reservar()).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
      expect(bd().reservations.map((r) => r.id)).toEqual(['outra']);
    });

    it('editar: mudar para um dia ocupado e recusado, mais pessoas no proprio dia passa', async () => {
      bd().reservations = [reservaBase({ start_time: null }), reservaBase({ id: 'x', start_time: null, check_in: OUTRO_DIA, check_out: OUTRO_DIA })];
      expect((await editar({ check_in: OUTRO_DIA })).status).toBe(409);
      expect((await editar({ guests: 5 })).status).toBe(200);
    });
  });

  it('sem horarios cabem varias reservas no dia ate a capacidade', async () => {
    bd().units = [unidade({ time_slots: [] }, { uses_departures: false })];
    expect((await reservar({ guests: 6 })).status).toBe(201);
    expect((await reservar({ guests: 4 })).status).toBe(201);
    expect(await reservar({ guests: 1 })).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
    expect(bd().departures).toHaveLength(0);
  });

  it('um quarto continua a aceitar uma so reserva por noite', async () => {
    bd().units = [unidade({ time_slots: [] }, { uses_departures: false, operators: { operator_type: 'hotel' } })];
    expect((await reservar({ check_out: OUTRO_DIA })).status).toBe(201);
    expect((await reservar({ check_out: OUTRO_DIA })).status).toBe(409);
  });
});

describe('editar: saida da reserva', () => {
  beforeEach(() => {
    bd().departures = [saida('d1')];
    bd().reservations = [reservaBase({ departure_id: 'd1' })];
  });

  it('mudar a hora de uma reserva com saida grava o departure_id novo', async () => {
    expect((await editar({ start_time: '14:00' })).status).toBe(200);
    const nova = bd().departures.find((d) => d.start_time === '14:00');
    expect(nova).toMatchObject({ operator_id: 'op1', unit_id: 'u1', date: DIA, capacity: 4 });
    expect(r1()).toMatchObject({ start_time: '14:00', departure_id: nova.id });
  });

  it('mudar a data ou o servico tambem', async () => {
    bd().units.push(unidade({}, { id: 'u2' }));
    await editar({ check_in: OUTRO_DIA });
    expect(bd().departures.find((d) => d.id === r1().departure_id)).toMatchObject({ unit_id: 'u1', date: OUTRO_DIA });
    await editar({ unit_id: 'u2' });
    expect(bd().departures.find((d) => d.id === r1().departure_id)).toMatchObject({ unit_id: 'u2', date: OUTRO_DIA });
  });

  it('a pre-visualizacao nunca cria a saida nem grava', async () => {
    expect((await orcar({ check_in: OUTRO_DIA, guests: 3 })).corpo.data).toMatchObject({ novo: 120, recalculado: true });
    expect(bd().departures).toHaveLength(1);
    expect(mockBd.mudancas).toEqual([]);
  });

  it('viatura recusada: a saida nova nao chega a ser criada', async () => {
    bd().fleet = [];
    expect((await editar({ check_in: OUTRO_DIA, fleet_id: 'alheia' })).status).toBeGreaterThanOrEqual(400);
    expect(bd().departures).toHaveLength(1);
  });

  it('servico sem saidas: departure_id fica null', async () => {
    bd().units.push(unidade({}, { id: 'u2', uses_departures: false }));
    expect((await editar({ unit_id: 'u2' })).status).toBe(200);
    expect(r1()).toMatchObject({ unit_id: 'u2', departure_id: null });
    expect(bd().departures).toHaveLength(1);
  });

  it('hora que ja nao e um horario: mudar a data deixa a reserva sem saida', async () => {
    Object.assign(r1(), { start_time: '11:15:00' });
    bd().departures[0].start_time = '11:15:00';
    expect((await editar({ check_in: OUTRO_DIA })).status).toBe(200);
    expect(r1()).toMatchObject({ check_in: OUTRO_DIA, departure_id: null });
    expect(bd().departures).toHaveLength(1);
  });

  it.each(['cancelled', 'checked_out', 'no_show'])('reserva %s: muda de data sem saida e sem criar nenhuma', async (status) => {
    r1().status = status;
    expect((await editar({ check_in: OUTRO_DIA })).status).toBe(200);
    expect(r1().departure_id).toBeNull();
    expect(bd().departures).toHaveLength(1);
  });

  it('o gatilho recusa a saida nova: 409 com codigo e a reserva fica como estava', async () => {
    bd().unit_pickups = [pickup('A', { quota: 3 })];
    Object.assign(r1(), COM_PICKUP);
    bd().departures.push(saida('d2', { date: OUTRO_DIA, pickup_mode: 'quota' }));
    bd().reservations.push(reservaBase({ id: 'x', check_in: OUTRO_DIA, check_out: OUTRO_DIA, departure_id: 'd2', ...COM_PICKUP }));
    expect(await editar({ check_in: OUTRO_DIA })).toMatchObject({ status: 409, corpo: { code: 'PICKUP_FULL', message_en: expect.any(String) } });
    expect(r1()).toMatchObject({ check_in: DIA, departure_id: 'd1' });
  });

  it('reserva de parceiro continua bloqueada', async () => {
    r1().source = 'partner';
    expect(await editar({ start_time: '14:00' })).toMatchObject({ status: 409, corpo: { code: 'PARTNER_BOOKING_LOCKED' } });
    expect(bd().departures).toHaveLength(1);
  });

  it('so notas: a saida nao muda', async () => {
    await editar({ notes: 'x', guests: 2, check_in: DIA, start_time: '09:00' });
    expect(mockBd.mudancas[0]).not.toHaveProperty('departure_id');
  });
});

describe('editar: numero de pessoas', () => {
  it('reserva sem saida: aumentar as pessoas liga-a a saida', async () => {
    bd().reservations = [reservaBase()];
    expect((await editar({ guests: 3 })).status).toBe(200);
    expect(bd().departures).toHaveLength(1);
    expect(r1()).toMatchObject({ guests: 3, departure_id: bd().departures[0].id });
  });

  it('reserva sem saida: baixar as pessoas deixa-a sem saida, mesmo num grupo maior do que a capacidade', async () => {
    bd().departures = [saida('d1')];
    bd().reservations = [reservaBase({ guests: 12, is_group_booking: true, total_price: 300 })];
    expect((await editar({ guests: 11 })).status).toBe(200);
    expect(r1()).toMatchObject({ guests: 11, departure_id: null });
  });

  it('reserva cancelada sem saida: aumentar as pessoas nao cria saida', async () => {
    bd().reservations = [reservaBase({ status: 'cancelled' })];
    expect((await editar({ guests: 3 })).status).toBe(200);
    expect(bd().departures).toHaveLength(0);
  });

  it.each([
    ['saida cheia', { capacity: 4 }, {}],
    ['saida fechada', { status: 'closed' }, {}],
    ['grupo privado maior do que a saida', { capacity: 4 }, { is_group_booking: true }],
  ])('baixar na mesma saida nunca e recusado (%s)', async (_n, dep, extra) => {
    bd().departures = [saida('d1', dep)];
    bd().reservations = [reservaBase({ departure_id: 'd1', guests: 8, ...extra })];
    expect((await editar({ guests: 7 })).status).toBe(200);
    expect(r1()).toMatchObject({ guests: 7, departure_id: 'd1' });
  });

  it('aumentar acima da capacidade da saida e recusado', async () => {
    bd().departures = [saida('d1', { capacity: 4 })];
    bd().reservations = [reservaBase({ departure_id: 'd1' })];
    expect((await editar({ guests: 5 })).status).toBe(409);
    expect(r1().guests).toBe(2);
  });

  it('aumentar ou mudar para uma saida fechada: DEPARTURE_CLOSED com o seu texto', async () => {
    const fechada = { status: 409, corpo: { error: 'Esta saída está fechada.', message_en: 'This departure is closed.', code: 'DEPARTURE_CLOSED' } };
    bd().departures = [saida('d1', { status: 'closed' }), saida('d2', { date: OUTRO_DIA, status: 'closed' })];
    bd().reservations = [reservaBase({ departure_id: 'd1' })];
    expect(await editar({ guests: 3 })).toEqual(fechada);
    expect(await editar({ check_in: OUTRO_DIA })).toEqual(fechada);
    expect(r1()).toMatchObject({ guests: 2, check_in: DIA, departure_id: 'd1' });
  });

  it('sem saidas, baixar num horario ja cheio tambem passa', async () => {
    bd().units = [unidade({}, { uses_departures: false })];
    bd().reservations = [reservaBase({ guests: 8 }), reservaBase({ id: 'x', guests: 5 })];
    expect((await editar({ guests: 7 })).status).toBe(200);
    expect((await editar({ guests: 8 })).status).toBe(409);
  });

  it('servico que deixou de usar saidas: aumentar as pessoas solta a reserva da saida e vale a regra do horario', async () => {
    bd().units = [unidade({}, { uses_departures: false })];
    bd().departures = [saida('d1', { capacity: 2 })];
    bd().reservations = [reservaBase({ departure_id: 'd1' })];
    expect((await editar({ guests: 5 })).status).toBe(200);
    expect(r1()).toMatchObject({ guests: 5, departure_id: null });
    expect((await editar({ guests: 11 })).status).toBe(409);
  });

  it('sem horarios: aumentar verifica a capacidade do dia, baixar nao', async () => {
    bd().units = [unidade({ time_slots: [] }, { uses_departures: false })];
    bd().reservations = [reservaBase({ start_time: null, guests: 4 }), reservaBase({ id: 'x', start_time: null, guests: 6 })];
    expect(await editar({ guests: 5 })).toMatchObject({ status: 409, corpo: { code: 'UNAVAILABLE' } });
    expect((await editar({ guests: 3 })).status).toBe(200);
    expect((await editar({ guests: 4 })).status).toBe(200);
  });

  it('sem horarios: mudar para um dia com lugares passa, para um dia cheio nao', async () => {
    bd().units = [unidade({ time_slots: [] }, { uses_departures: false })];
    bd().reservations = [reservaBase({ start_time: null }), reservaBase({ id: 'x', start_time: null, check_in: OUTRO_DIA, check_out: OUTRO_DIA, guests: 8 })];
    expect((await editar({ check_in: OUTRO_DIA })).status).toBe(200);
    Object.assign(r1(), { check_in: DIA, check_out: DIA, guests: 3 });
    expect((await editar({ check_in: OUTRO_DIA })).status).toBe(409);
  });
});

describe('editar: reserva antiga de actividade com mais de um dia', () => {
  beforeEach(() => {
    bd().departures = [saida('d1')];
    bd().reservations = [reservaBase({ departure_id: 'd1', check_out: OUTRO_DIA })];
  });

  it('mais pessoas: preco por pessoa, e a duracao fica', async () => {
    const { corpo } = await editar({ guests: 8 });
    expect(corpo.preco).toMatchObject({ novo: 320, recalculado: true });
    expect(r1()).toMatchObject({ guests: 8, total_price: 320, check_in: DIA, check_out: OUTRO_DIA });
  });

  it('so a data: o preco nao muda e a duracao fica', async () => {
    r1().total_price = 75;
    const { corpo } = await editar({ check_in: OUTRO_DIA });
    expect(corpo.preco.recalculado).toBe(false);
    expect(r1()).toMatchObject({ total_price: 75, check_in: OUTRO_DIA, check_out: '2027-03-12' });
  });

  it('da pagina publica: mantem o preco, como as de um dia', async () => {
    r1().source = 'public';
    expect((await editar({ guests: 8 })).corpo.preco).toMatchObject({ recalculado: false, motivo: 'public' });
    expect(r1().total_price).toBe(80);
  });

  it.each(['hotel', 'rentacar'])('%s continua a refazer o preco por noite', async (operator_type) => {
    bd().units = [unidade({ time_slots: [] }, { uses_departures: false, operators: { operator_type } })];
    Object.assign(r1(), { departure_id: null, start_time: null, total_price: 40 });
    await editar({ check_out: '2027-03-13' });
    expect(r1()).toMatchObject({ total_price: 120, check_out: '2027-03-13' });
  });
});

describe('editar: recolha', () => {
  beforeEach(() => {
    bd().departures = [saida('d1')];
    bd().reservations = [reservaBase({ departure_id: 'd1', ...COM_PICKUP })];
  });

  it('mais pessoas: o total refeito inclui a recolha, ao preco guardado na reserva', async () => {
    bd().unit_pickups = [pickup('A', { price: 50 })];
    const { corpo } = await editar({ guests: 4 });
    expect(r1()).toMatchObject({ pickup_price: 5, pickup_total: 20, total_price: 180 });
    expect(corpo.preco).toEqual({ anterior: 90, novo: 180, recalculado: true, motivo: null });
  });

  it('grupo privado: a recolha continua a ser uma viatura', async () => {
    bd().units = [unidade({ price_private: 100 })];
    Object.assign(r1(), { is_group_booking: true, pickup_total: 5, total_price: 105 });
    await editar({ guests: 6 });
    expect(r1()).toMatchObject({ pickup_total: 5, total_price: 105 });
  });

  it('mudar a hora muda a hora de recolha, com os minutos que a reserva ja tinha', async () => {
    bd().unit_pickups = [pickup('A', { minutes_before: 90 })];
    await editar({ start_time: '14:00' });
    expect(r1()).toMatchObject({ pickup_time: '13:30', pickup_total: 10, total_price: 90 });
  });

  it('reserva que nao tinha hora: a hora de recolha vem do local', async () => {
    Object.assign(r1(), { start_time: null, pickup_time: null, departure_id: null });
    await editar({ start_time: '14:00' });
    expect(r1().pickup_time).toBe('13:30');
  });

  it.each([
    ['public', { source: 'public' }],
    ['voucher', { voucher_id: 'v1' }],
    ['status', { status: 'checked_out' }],
  ])('preco nao refeito (%s): o total e pickup_total ficam', async (motivo, extra) => {
    Object.assign(r1(), extra);
    const { corpo } = await editar({ guests: 4 });
    expect(corpo.preco).toMatchObject({ recalculado: false, motivo });
    expect(r1()).toMatchObject({ guests: 4, pickup_total: 10, total_price: 90 });
  });

  it('ignora o pickup_point_id enviado', async () => {
    bd().unit_pickups.push(pickup('B'));
    await editar({ guests: 3, pickup_point_id: 'B' });
    expect(r1()).toMatchObject({ pickup_point_id: 'A', pickup_total: 15 });
  });

  describe('mudar de servico', () => {
    beforeEach(() => { bd().units.push(unidade({}, { id: 'u2', base_price: 50 })); });
    const noU2 = (extra) => pickup('A', {
      unit_id: 'u2', price: 8, minutes_before: 45, pickup_points: { name_pt: 'Hotel A (entrada)', active: true }, ...extra,
    });

    it('com o mesmo local: preco, minutos e nome do servico novo', async () => {
      bd().unit_pickups.push(noU2());
      const { corpo } = await editar({ unit_id: 'u2' });
      expect(r1()).toMatchObject({
        pickup_point_id: 'A', pickup_name: 'Hotel A (entrada)', pickup_time: '08:15', pickup_price: 8, pickup_total: 16, total_price: 116,
      });
      expect(corpo.preco).not.toHaveProperty('pickup_removido');
    });

    it('sem esse local: a recolha sai da reserva e do total, e a resposta avisa', async () => {
      expect((await orcar({ unit_id: 'u2' })).corpo.data).toMatchObject({ novo: 100, pickup_removido: true });
      expect(r1()).toMatchObject(COM_PICKUP);
      const { corpo } = await editar({ unit_id: 'u2' });
      expect(r1()).toMatchObject({ ...SEM_PICKUP, total_price: 100 });
      expect(corpo.preco).toMatchObject({ novo: 100, pickup_removido: true });
    });

    it('preco nao refeito e o mesmo local: so mudam o nome e a hora', async () => {
      r1().source = 'public';
      bd().unit_pickups.push(noU2());
      const { corpo } = await editar({ unit_id: 'u2' });
      expect(r1()).toMatchObject({
        pickup_point_id: 'A', pickup_name: 'Hotel A (entrada)', pickup_time: '08:15', pickup_price: 5, pickup_total: 10, total_price: 90,
      });
      expect(corpo.preco).toEqual({ anterior: 90, novo: 90, recalculado: false, motivo: 'public' });
    });

    it('preco nao refeito e sem esse local: a recolha sai, o total fica e a resposta avisa', async () => {
      r1().source = 'public';
      const { corpo } = await editar({ unit_id: 'u2' });
      expect(r1()).toMatchObject({ ...SEM_PICKUP, total_price: 90 });
      expect(corpo.preco).toEqual({ anterior: 90, novo: 90, recalculado: false, motivo: 'public', pickup_removido: true });
    });

    it('sem recolha na reserva nao ha aviso', async () => {
      Object.assign(r1(), { ...SEM_PICKUP, total_price: 80 });
      expect((await editar({ unit_id: 'u2' })).corpo.preco).not.toHaveProperty('pickup_removido');
    });
  });
});
