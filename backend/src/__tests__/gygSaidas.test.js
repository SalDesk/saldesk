/* GetYourGuide com saidas: vagas anunciadas, reserve, book e a mudanca de quantidade.
   Os helpers de vagas, saidas e preco sao os reais; a base de dados e uma lista em memoria que
   aplica os filtros das consultas. mockBd.gancho simula o gatilho da saida (migracao 085) e outras
   recusas da BD: recebe cada escrita e devolve um erro, ou lanca. Com { perdida: erro } a escrita
   fica feita e so a resposta se perde. A unicidade de ota_hold_id (reservations_ota_hold_unico) e
   sempre aplicada. */
jest.mock('axios', () => ({ post: jest.fn(() => Promise.resolve({})) }));
jest.mock('../helpers/avisosReserva', () => ({ avisarNovaReserva: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })) }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/cancelamentoParceiro', () => ({ aoCancelarReservaDoVendedor: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/atribuicoesReserva', () => ({ cancelarAtribuicoesDaReserva: jest.fn(() => Promise.resolve()) }));
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));

const mockBd = { tabelas: {}, erroLer: null, gancho: null, escritas: [], seq: 0 };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    let accao = 'ler';
    let payload = null;
    const b = {};
    const f = (fn) => { filtros.push(fn); return b; };
    let ordenar = null;
    let limite = Infinity;
    b.select = () => b;
    b.order = (k, { ascending = true } = {}) => {
      const chave = (r) => String(r[k] || '');
      ordenar = (x, y) => (chave(x) < chave(y) ? -1 : chave(x) > chave(y) ? 1 : 0) * (ascending ? 1 : -1);
      return b;
    };
    b.limit = (n) => { limite = n; return b; };
    b.range = () => b;
    b.eq = (k, v) => f((r) => r[k] === v);
    b.neq = (k, v) => f((r) => r[k] !== v);
    b.in = (k, v) => f((r) => v.includes(r[k]));
    b.gte = (k, v) => f((r) => r[k] >= v);
    b.gt = (k, v) => f((r) => r[k] > v);
    b.lt = (k, v) => f((r) => r[k] < v);
    b.contains = (k, v) => f((r) => Object.keys(v).every((c) => (r[k] || {})[c] === v[c]));
    b.not = (k, op, v) => f((r) => (op === 'is'
      ? r[k] !== null && r[k] !== undefined
      : !String(v).replace(/[()]/g, '').split(',').includes(r[k])));
    b.insert = (linha) => { accao = 'inserir'; payload = linha; return b; };
    b.upsert = b.insert;
    b.update = (valores) => { accao = 'mudar'; payload = valores; return b; };
    const executar = () => {
      const linhas = (mockBd.tabelas[tabela] = mockBd.tabelas[tabela] || []);
      if (accao === 'ler') {
        const falha = typeof mockBd.erroLer === 'function' ? mockBd.erroLer(tabela) : mockBd.erroLer === tabela;
        if (falha) return { data: null, error: { message: `falha em ${tabela}` } };
        const lidas = linhas.filter((r) => filtros.every((fn) => fn(r))).map((r) => ({ ...r }));
        return { data: (ordenar ? lidas.sort(ordenar) : lidas).slice(0, limite), error: null };
      }
      const achadas = accao === 'mudar' ? linhas.filter((r) => filtros.every((fn) => fn(r))) : [];
      mockBd.escritas.push({ tabela, accao, payload });
      const recusa = mockBd.gancho && mockBd.gancho({ tabela, accao, payload, linha: achadas[0] });
      if (recusa && !recusa.perdida) return { data: null, error: recusa };
      if (accao === 'inserir') {
        if (tabela === 'reservations' && linhas.some((r) => r.ota_hold_id && r.ota_hold_id === payload.ota_hold_id)) {
          return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "reservations_ota_hold_unico"' } };
        }
        mockBd.seq += 1;
        const nova = {
          id: `${tabela}-${mockBd.seq}`, created_at: `2027-01-01T00:00:${String(mockBd.seq).padStart(2, '0')}`,
          ...(tabela === 'departures' ? { status: 'open' } : {}), ...payload,
        };
        linhas.push(nova);
        return recusa ? { data: null, error: recusa.perdida } : { data: [{ ...nova }], error: null };
      }
      achadas.forEach((r) => Object.assign(r, payload));
      return recusa ? { data: null, error: recusa.perdida } : { data: achadas.map((r) => ({ ...r })), error: null };
    };
    const uma = async () => { const { data, error } = executar(); return { data: data ? data[0] || null : null, error }; };
    b.single = uma;
    b.maybeSingle = uma;
    b.then = (ok, ko) => (async () => executar())().then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const axios = require('axios');
const {
  queryAvailability, createReservation, cancelReservation, createBooking, notifyAvailabilityChanged,
} = require('../controllers/gygIntegratorController');
const { obterOuCriarCliente } = require('../helpers/customerHelper');
const { avisarNovaReserva } = require('../helpers/avisosReserva');
const { criarNotificacaoViajante } = require('../helpers/travelerNotificationHelper');
const { aoCancelarReservaDoVendedor } = require('../helpers/cancelamentoParceiro');
const { cancelarAtribuicoesDaReserva } = require('../helpers/atribuicoesReserva');

const DIA = '2027-03-10'; // quarta-feira
const FUTURO = '2999-01-01T00:00:00Z';
const PASSADO = '2020-01-01T00:00:00Z';
const HORARIOS = [{ time: '09:00', capacity: 10 }, { time: '14:00', capacity: 4 }];
const GRUPO = { tour_type: 'privado', price_private: 200 };

function unidade({ meta = {}, ...extra } = {}) {
  return {
    id: 'u1', operator_id: 'op1', status: 'active', base_price: 40, capacity: 8, uses_departures: true,
    pickup_mode: 'shared', pricing_rules: [], ota_product_ids: { getyourguide: 'P1' },
    operators: { id: 'op1', currency: 'EUR', operator_type: 'activity' },
    description: JSON.stringify({ time_slots: HORARIOS, ...meta }), ...extra,
  };
}
const semHorarios = (extra = {}) => unidade({ ...extra, meta: { time_slots: [], ...extra.meta }, uses_departures: false });
const quarto = (extra = {}) => semHorarios({ capacity: 2, operators: { id: 'op1', currency: 'EUR', operator_type: 'hotel' }, ...extra });
const reserva = (extra = {}) => ({
  id: 'r1', operator_id: 'op1', unit_id: 'u1', check_in: DIA, check_out: DIA, start_time: '09:00:00', guests: 3,
  is_group_booking: false, status: 'confirmed', source: 'getyourguide', departure_id: null, ...extra,
});
const retido = (extra = {}) => ({
  id: 'h1', operator_id: 'op1', unit_id: 'u1', channel: 'getyourguide', external_ref: 'OUTRA', check_in: DIA, check_out: DIA,
  start_time: '09:00:00', participants: 2, total_price: 80, is_group_booking: false, status: 'held', expires_at: FUTURO,
  reservation_id: null, departure_id: null, ...extra,
});
const saida = (extra = {}) => ({
  id: 'd1', operator_id: 'op1', unit_id: 'u1', date: DIA, start_time: '09:00', capacity: 10, status: 'open', pickup_mode: 'shared', ...extra,
});

let erros;
beforeEach(() => {
  jest.clearAllMocks();
  erros = jest.spyOn(console, 'error').mockImplementation(() => {});
  Object.assign(mockBd, {
    erroLer: null, gancho: null, escritas: [], seq: 0,
    tabelas: { operators: [{ id: 'op1', name: 'Sal Aventura' }], units: [unidade()], departures: [], reservations: [], ota_reservation_holds: [], blocked_dates: [] },
  });
  ['URL', 'USERNAME', 'PASSWORD'].forEach((k) => { delete process.env[k === 'URL' ? 'GYG_NOTIFY_AVAILABILITY_URL' : `GYG_NOTIFY_${k}`]; });
});
afterEach(() => { erros.mockRestore(); });

const T = mockBd; // atalho para as tabelas
const linha = (tabela, id) => T.tabelas[tabela].find((r) => r.id === id);

async function chamar(fn, pedido) {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await fn({ query: {}, body: {}, ...pedido }, res, next);
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); // o que corre em fundo
  if (next.mock.calls.length) return { lancou: next.mock.calls[0][0] };
  return { status: res.status.mock.calls[0][0], corpo: res.json.mock.calls[0][0] };
}
const consultar = (ate = DIA) => chamar(queryAvailability, {
  query: { productId: 'P1', fromDateTime: `${DIA}T00:00:00-01:00`, toDateTime: `${ate}T23:59:59-01:00` },
});
const vagas = async (ate) => Object.fromEntries((await consultar(ate)).corpo.data.availabilities.map((a) => [a.dateTime.slice(0, 16), a.vacancies]));
const reservar = ({ hora = '09:00', pessoas = 2, grupo = null, ref = 'G1' } = {}) => chamar(createReservation, {
  body: {
    data: {
      productId: 'P1', dateTime: `${DIA}T${hora}:00-01:00`, gygBookingReference: ref,
      bookingItems: grupo ? [{ category: 'GROUP', count: 1, groupSize: grupo }] : [{ category: 'ADULT', count: pessoas }],
    },
  },
});
const confirmar = ({ retidoId = 'h2', pessoas = 4, ref = 'G1' } = {}) => chamar(createBooking, {
  body: {
    data: {
      productId: 'P1', reservationReference: retidoId, gygBookingReference: ref, comment: 'ola', dateTime: `${DIA}T09:00:00-01:00`,
      bookingItems: [{ category: 'ADULT', count: pessoas }],
      travelers: [{ email: 'ana@exemplo.cv', firstName: 'Ana', lastName: 'Lima', phoneNumber: '1' }],
    },
  },
});
const novoRetido = () => T.tabelas.ota_reservation_holds[T.tabelas.ota_reservation_holds.length - 1];

describe('get-availabilities', () => {
  it('actividade sem horarios anuncia capacidade menos ocupados', async () => {
    T.tabelas.units = [semHorarios()];
    T.tabelas.reservations = [
      reserva({ start_time: null, guests: 3 }),
      reserva({ id: 'r2', start_time: null, guests: 9, status: 'cancelled' }),
      reserva({ id: 'r3', start_time: null, guests: 2, is_group_booking: true, check_in: '2027-03-12', check_out: '2027-03-12' }),
    ];
    // retido antigo, com check_out no dia seguinte: ocupa so o proprio dia
    T.tabelas.ota_reservation_holds = [
      retido({ start_time: null, participants: 1, check_out: '2027-03-11' }),
      retido({ id: 'h9', start_time: null, participants: 5, expires_at: PASSADO }),
    ];
    T.tabelas.blocked_dates = [{ id: 'b1', unit_id: 'u1', date: '2027-03-13' }];
    const r = await consultar('2027-03-13');
    expect(r.status).toBe(200);
    expect(r.corpo.data.availabilities).toEqual([['10', 4], ['11', 8], ['12', 0], ['13', 0]].map(([d, vacancies]) => ({
      productId: 'P1', dateTime: `2027-03-${d}T00:00:00-01:00`, vacancies,
      openingTimes: [{ fromTime: '00:00', toTime: '23:59' }], cutoffSeconds: 0,
    })));
  });

  it('dia cheio ou acima da capacidade anuncia 0, nunca negativo', async () => {
    T.tabelas.units = [semHorarios({ capacity: 2 })];
    T.tabelas.reservations = [reserva({ start_time: null, guests: 3 })];
    expect(await vagas()).toEqual({ [`${DIA}T00:00`]: 0 });
  });

  it('saida fechada anuncia 0 vagas', async () => {
    T.tabelas.departures = [saida({ status: 'closed' })];
    const r = await consultar();
    expect(r.corpo.data.availabilities).toEqual([
      { productId: 'P1', dateTime: `${DIA}T09:00:00-01:00`, vacancies: 0, cutoffSeconds: 0 },
      { productId: 'P1', dateTime: `${DIA}T14:00:00-01:00`, vacancies: 4, cutoffSeconds: 0 },
    ]);
  });

  it('vale a capacidade da saida quando ela existe, menos os ocupados', async () => {
    T.tabelas.departures = [saida({ capacity: 20 })];
    T.tabelas.reservations = [reserva({ guests: 3 })];
    T.tabelas.ota_reservation_holds = [retido({ participants: 2 })];
    expect(await vagas()).toEqual({ [`${DIA}T09:00`]: 15, [`${DIA}T14:00`]: 4 });
  });

  it('actividade que desligou as saidas volta a regra dos horarios', async () => {
    T.tabelas.units = [unidade({ uses_departures: false })];
    T.tabelas.departures = [saida({ status: 'closed', capacity: 1 })];
    expect(await vagas()).toEqual({ [`${DIA}T09:00`]: 10, [`${DIA}T14:00`]: 4 });
  });

  it('produto de grupo responde 1 so com a saida aberta e vazia', async () => {
    T.tabelas.units = [unidade({ meta: GRUPO })];
    expect(await vagas()).toEqual({ [`${DIA}T09:00`]: 1, [`${DIA}T14:00`]: 1 });
    T.tabelas.departures = [saida({ status: 'closed' })];
    T.tabelas.reservations = [reserva({ start_time: '14:00:00', guests: 1 })];
    expect(await vagas()).toEqual({ [`${DIA}T09:00`]: 0, [`${DIA}T14:00`]: 0 });
  });

  it('passeio privado sem horarios, com preco por pessoa: 0 depois da primeira reserva', async () => {
    T.tabelas.units = [semHorarios({ meta: { tour_type: 'privado' } })];
    T.tabelas.reservations = [reserva({ start_time: null, guests: 3 })];
    expect(await vagas('2027-03-11')).toEqual({ [`${DIA}T00:00`]: 0, '2027-03-11T00:00': 8 });
  });

  it('horario guardado com segundos da uma data valida', async () => {
    T.tabelas.units = [unidade({ meta: { time_slots: [{ time: '09:00:00', capacity: 10 }] } })];
    expect((await consultar()).corpo.data.availabilities.map((a) => a.dateTime)).toEqual([`${DIA}T09:00:00-01:00`]);
  });

  it('produto de grupo sem horarios responde 1 so no dia vazio', async () => {
    T.tabelas.units = [semHorarios({ meta: GRUPO })];
    T.tabelas.reservations = [reserva({ start_time: null, guests: 1 })];
    expect(await vagas('2027-03-11')).toEqual({ [`${DIA}T00:00`]: 0, '2027-03-11T00:00': 1 });
  });

  it.each([
    ['com horarios', unidade, 'reservations'], ['com horarios', unidade, 'ota_reservation_holds'],
    ['com horarios', unidade, 'blocked_dates'], ['com horarios', unidade, 'departures'],
    ['sem horarios', semHorarios, 'reservations'], ['sem horarios', semHorarios, 'ota_reservation_holds'],
    ['sem horarios', semHorarios, 'blocked_dates'],
  ])('%s: uma leitura falhada nunca e anunciada como livre (%#)', async (_n, criar, tabela) => {
    T.tabelas.units = [criar()];
    T.erroLer = tabela;
    expect((await consultar()).lancou).toMatchObject({ message: `falha em ${tabela}` });
  });
});

describe('notify-availability-update', () => {
  const hoje = () => new Date().toISOString().split('T')[0];
  const mais = (n) => new Date(Date.now() + n * 86400000).toISOString().split('T')[0];

  beforeEach(() => {
    process.env.GYG_NOTIFY_AVAILABILITY_URL = 'https://gyg.invalid/notify';
    process.env.GYG_NOTIFY_USERNAME = 'teste';
    process.env.GYG_NOTIFY_PASSWORD = 'teste';
  });
  afterAll(() => {
    ['GYG_NOTIFY_AVAILABILITY_URL', 'GYG_NOTIFY_USERNAME', 'GYG_NOTIFY_PASSWORD'].forEach((k) => { delete process.env[k]; });
  });

  it.each([
    ['com horarios', () => unidade()], ['sem horarios', () => semHorarios()],
    ['grupo com horarios', () => unidade({ meta: GRUPO })], ['grupo sem horarios', () => semHorarios({ meta: GRUPO })],
  ])('%s: envia as mesmas vagas que get-availabilities responde', async (nome, criar) => {
    const comHora = nome.includes('com horarios');
    const start_time = comHora ? '09:00:00' : null;
    T.tabelas.units = [criar()];
    T.tabelas.departures = comHora ? [saida({ date: mais(2), status: 'closed' }), saida({ id: 'd2', date: mais(3), capacity: 6 })] : [];
    T.tabelas.reservations = [reserva({ check_in: mais(3), check_out: mais(3), start_time, guests: 3 })];
    T.tabelas.ota_reservation_holds = [retido({ check_in: mais(4), check_out: mais(5), start_time })];
    T.tabelas.blocked_dates = [{ id: 'b1', unit_id: 'u1', date: mais(5) }];

    await notifyAvailabilityChanged('u1');
    expect(axios.post).toHaveBeenCalledTimes(1);
    const { data } = axios.post.mock.calls[0][1];
    expect(data.productId).toBe('P1');
    const resposta = await chamar(queryAvailability, {
      query: { productId: 'P1', fromDateTime: `${hoje()}T00:00:00-01:00`, toDateTime: `${mais(89)}T23:59:59-01:00` },
    });
    expect(data.availabilities).toEqual(resposta.corpo.data.availabilities.map(({ dateTime, vacancies }) => ({ dateTime, vacancies })));
    expect(data.availabilities).toHaveLength(comHora ? 180 : 90);
    const em = (n) => data.availabilities.find((a) => a.dateTime.startsWith(mais(n))).vacancies;
    const grupo = nome.startsWith('grupo');
    if (comHora) expect([em(2), em(3)]).toEqual(grupo ? [0, 0] : [0, 3]);
    else expect([em(2), em(3)]).toEqual(grupo ? [1, 0] : [8, 5]);
    expect(em(5)).toBe(0);
  });

  it.each([
    ['com horarios', unidade], ['sem horarios', semHorarios], ['grupo', () => unidade({ meta: GRUPO })],
  ])('actividade inactiva: 0 vagas em todas as datas; ao reactivar, as verdadeiras (%s)', async (_n, criar) => {
    const enviadas = () => axios.post.mock.calls.pop()[1].data.availabilities.map((a) => a.vacancies);
    T.tabelas.units = [{ ...criar(), status: 'inactive' }];
    await notifyAvailabilityChanged('u1');
    const paradas = enviadas();
    expect(paradas.length).toBeGreaterThanOrEqual(90);
    expect(paradas.every((v) => v === 0)).toBe(true);
    T.tabelas.units[0].status = 'active';
    await notifyAvailabilityChanged('u1');
    expect(enviadas().every((v) => v > 0)).toBe(true);
  });

  it('uma leitura falhada nao envia nada a GYG', async () => {
    T.erroLer = 'reservations';
    await expect(notifyAvailabilityChanged('u1')).rejects.toMatchObject({ message: 'falha em reservations' });
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('se a leitura da unidade falhar lanca, para o aviso ser repetido', async () => {
    T.erroLer = 'units';
    await expect(notifyAvailabilityChanged('u1')).rejects.toMatchObject({ message: 'falha em units' });
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('unidade sem codigo da GYG, ou ja apagada: nao envia nem lanca', async () => {
    T.tabelas.units = [unidade({ ota_product_ids: {} })];
    await notifyAvailabilityChanged('u1');
    await notifyAvailabilityChanged('apagada');
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('o envio desiste ao fim de 15 s', async () => {
    await notifyAvailabilityChanged('u1');
    expect(axios.post.mock.calls[0][2]).toEqual({ auth: { username: 'teste', password: 'teste' }, timeout: 15000 });
  });
});

describe('reserve', () => {
  it('retido grava check_out igual a check_in', async () => {
    const r = await reservar();
    expect(novoRetido()).toMatchObject({ check_in: DIA, check_out: DIA, start_time: '09:00', participants: 2, status: 'held' });
    expect(r).toEqual({ status: 200, corpo: { data: { reservationReference: novoRetido().id, reservationExpiration: expect.stringMatching(/T\d{2}:\d{2}:\d{2}Z$/) } } });
  });

  it('o preco continua a ser o do dia, com as regras de preco', async () => {
    // quarta-feira +50%; a regra de quinta-feira nao pode entrar
    T.tabelas.units = [unidade({ pricing_rules: [
      { active: true, days_of_week: [3], modifier_type: 'percentage', price_modifier: 50 },
      { active: true, days_of_week: [4], modifier_type: 'fixed', price_modifier: 500 },
    ] })];
    await reservar({ pessoas: 3 });
    expect(novoRetido().total_price).toBe(180);
  });

  it('grupo mantem o preco fixo', async () => {
    T.tabelas.units = [unidade({ meta: GRUPO })];
    await reservar({ grupo: 5 });
    expect(novoRetido()).toMatchObject({ total_price: 200, is_group_booking: true, participants: 5 });
  });

  it('cria a saida e guarda-a no retido; sem saidas ligadas fica a null', async () => {
    await reservar();
    expect(T.tabelas.departures).toHaveLength(1);
    expect(T.tabelas.departures[0]).toMatchObject({ operator_id: 'op1', unit_id: 'u1', date: DIA, start_time: '09:00', capacity: 10 });
    expect(novoRetido().departure_id).toBe(T.tabelas.departures[0].id);

    T.tabelas.units = [unidade({ uses_departures: false })];
    T.tabelas.departures = [];
    await reservar({ ref: 'G2' });
    expect(T.tabelas.departures).toHaveLength(0);
    expect(novoRetido()).toMatchObject({ external_ref: 'G2', departure_id: null });
  });

  it('uma recusa nunca deixa saidas criadas', async () => {
    expect((await reservar({ hora: '14:00', pessoas: 5 })).corpo.errorCode).toBe('NO_AVAILABILITY');
    expect((await reservar({ hora: '11:00' })).corpo.errorCode).toBe('NO_AVAILABILITY');
    T.tabelas.blocked_dates = [{ id: 'b1', unit_id: 'u1', date: DIA }];
    expect((await reservar()).corpo.errorCode).toBe('NO_AVAILABILITY');
    expect(T.tabelas.departures).toHaveLength(0);
    expect(T.tabelas.ota_reservation_holds).toHaveLength(0);
  });

  it('usa a capacidade da saida, e a saida fechada recusa', async () => {
    T.tabelas.departures = [saida({ capacity: 12 })];
    T.tabelas.reservations = [reserva({ guests: 9 })];
    expect((await reservar({ pessoas: 4 })).corpo.errorCode).toBe('NO_AVAILABILITY');
    expect((await reservar({ pessoas: 3 })).corpo.data).toBeDefined();
    T.tabelas.departures[0].status = 'closed';
    T.tabelas.reservations = [];
    T.tabelas.ota_reservation_holds = [];
    expect((await reservar({ pessoas: 1 })).corpo.errorCode).toBe('NO_AVAILABILITY');
  });

  it('sem horarios: varias reservas no mesmo dia ate a capacidade', async () => {
    T.tabelas.units = [semHorarios()];
    T.tabelas.reservations = [reserva({ start_time: null, guests: 5 })];
    expect((await reservar({ hora: '00:00', pessoas: 4 })).corpo.errorCode).toBe('NO_AVAILABILITY');
    expect((await reservar({ hora: '00:00', pessoas: 3 })).corpo.data).toBeDefined();
    expect(novoRetido()).toMatchObject({ start_time: null, check_out: DIA, departure_id: null });
    // o retido acabado de criar tambem conta
    expect((await reservar({ hora: '00:00', pessoas: 1, ref: 'G2' })).corpo.errorCode).toBe('NO_AVAILABILITY');
  });

  it('passeio privado sem horarios: o segundo reserve do dia e recusado', async () => {
    T.tabelas.units = [semHorarios({ meta: { tour_type: 'privado' } })];
    expect((await reservar({ hora: '00:00' })).corpo.data).toBeDefined();
    expect((await reservar({ hora: '00:00', ref: 'G2' })).corpo.errorCode).toBe('NO_AVAILABILITY');
  });

  it('sem horarios: grupo so num dia vazio, e uma privada fecha o dia', async () => {
    T.tabelas.units = [semHorarios({ meta: GRUPO })];
    T.tabelas.reservations = [reserva({ start_time: null, guests: 1 })];
    expect((await reservar({ hora: '00:00', grupo: 2 })).corpo.errorCode).toBe('NO_AVAILABILITY');
    T.tabelas.units = [semHorarios()];
    T.tabelas.reservations = [reserva({ start_time: null, guests: 1, is_group_booking: true })];
    expect((await reservar({ hora: '00:00', pessoas: 1 })).corpo.errorCode).toBe('NO_AVAILABILITY');
  });

  it('grupo maior do que a capacidade: recusado com saidas, como hoje sem elas', async () => {
    T.tabelas.units = [unidade({ meta: GRUPO })];
    expect((await reservar({ hora: '14:00', grupo: 5 })).corpo.errorCode).toBe('NO_AVAILABILITY');
    expect((await reservar({ hora: '14:00', grupo: 4 })).corpo.data).toBeDefined();
    T.tabelas.units = [unidade({ meta: GRUPO, uses_departures: false })];
    T.tabelas.ota_reservation_holds = [];
    expect((await reservar({ hora: '14:00', grupo: 5 })).corpo.data).toBeDefined();
  });

  describe('mudar a quantidade', () => {
    const antiga = (extra = {}) => {
      T.tabelas.reservations = [reserva({ guests: 3, ...extra })];
      T.tabelas.ota_reservation_holds = [retido({ external_ref: 'G1', status: 'booked', reservation_id: 'r1', participants: 3 })];
    };

    it('com horarios nao conta a propria reserva e fica sem saida', async () => {
      T.tabelas.departures = [saida({ start_time: '14:00', capacity: 4 })];
      antiga({ start_time: '14:00:00' });
      expect((await reservar({ hora: '14:00', pessoas: 5 })).corpo.errorCode).toBe('NO_AVAILABILITY');
      expect((await reservar({ hora: '14:00', pessoas: 4 })).corpo.data).toBeDefined();
      expect(novoRetido()).toMatchObject({ participants: 4, departure_id: null });
    });

    it('nao cria saida quando ainda nao ha nenhuma', async () => {
      antiga();
      expect((await reservar({ pessoas: 4 })).corpo.data).toBeDefined();
      expect(T.tabelas.departures).toHaveLength(0);
      expect(novoRetido().departure_id).toBeNull();
    });

    it('as reservas dos outros continuam a contar', async () => {
      antiga({ start_time: '14:00:00' });
      T.tabelas.reservations.push(reserva({ id: 'r2', start_time: '14:00:00', guests: 1 }));
      expect((await reservar({ hora: '14:00', pessoas: 4 })).corpo.errorCode).toBe('NO_AVAILABILITY');
    });

    it('sem horarios tambem nao conta a propria reserva', async () => {
      T.tabelas.units = [semHorarios()];
      antiga({ start_time: null, guests: 6 });
      expect((await reservar({ hora: '00:00', pessoas: 8 })).corpo.data).toBeDefined();
    });

    it('a saida fechada recusa', async () => {
      T.tabelas.departures = [saida({ status: 'closed' })];
      antiga();
      expect((await reservar({ pessoas: 4 })).corpo.errorCode).toBe('NO_AVAILABILITY');
    });

    it('uma referencia cuja reserva ja foi cancelada e uma reserva nova, com saida', async () => {
      antiga({ status: 'cancelled' });
      await reservar();
      expect(novoRetido().departure_id).toBe(T.tabelas.departures[0].id);
    });
  });

  it.each(['DEPARTURE_FULL', 'DEPARTURE_CLOSED'])('%s do gatilho da NO_AVAILABILITY', async (codigo) => {
    T.gancho = ({ tabela, accao }) => (tabela === 'ota_reservation_holds' && accao === 'inserir' ? { code: 'P0001', message: codigo } : null);
    const r = await reservar();
    expect(r.status).toBe(200);
    expect(r.corpo).toEqual({ errorCode: 'NO_AVAILABILITY', errorMessage: expect.any(String) });
  });

  it('outro erro da BD segue para next', async () => {
    const falha = { code: '08006', message: 'ligacao perdida' };
    T.gancho = ({ tabela }) => (tabela === 'ota_reservation_holds' ? falha : null);
    expect((await reservar()).lancou).toBe(falha);
  });

  it.each([
    ['com horarios', unidade, 'reservations'], ['com horarios', unidade, 'ota_reservation_holds'],
    ['com horarios', unidade, 'blocked_dates'], ['com horarios', unidade, 'departures'],
    ['sem horarios', semHorarios, 'reservations'], ['sem horarios', semHorarios, 'ota_reservation_holds'],
    ['sem horarios', semHorarios, 'blocked_dates'],
  ])('%s: uma leitura falhada nunca aceita a reserva (%#)', async (_n, criar, tabela) => {
    T.tabelas.units = [criar()];
    T.erroLer = tabela;
    expect((await reservar({ hora: criar === unidade ? '09:00' : '00:00' })).lancou).toMatchObject({ message: `falha em ${tabela}` });
    expect(T.escritas).toEqual([]);
  });
});

/* Quartos e viaturas: uma reserva por periodo, como antes das saidas */
describe.each(['hotel', 'rentacar'])('unidade de %s', (operator_type) => {
  const operators = { id: 'op1', currency: 'EUR', operator_type };
  // cinco noites: 10 a 14; sai a 15
  const cincoNoites = () => reserva({ start_time: null, guests: 1, check_out: '2027-03-15', source: 'direct' });
  const reservarEm = (dia, ref = 'G1') => chamar(createReservation, {
    body: { data: { productId: 'P1', dateTime: `${dia}T00:00:00-01:00`, gygBookingReference: ref, bookingItems: [{ category: 'ADULT', count: 1 }] } },
  });
  beforeEach(() => {
    T.tabelas.units = [quarto({ operators })];
    T.tabelas.reservations = [cincoNoites()];
  });

  it('uma reserva de varias noites ocupa todas as noites anunciadas, e um retido a sua', async () => {
    T.tabelas.ota_reservation_holds = [retido({ start_time: null, participants: 1, check_in: '2027-03-16', check_out: '2027-03-17' })];
    T.tabelas.blocked_dates = [{ id: 'b1', unit_id: 'u1', date: '2027-03-18' }];
    expect(Object.values(await vagas('2027-03-19'))).toEqual([0, 0, 0, 0, 0, 2, 0, 2, 0, 2]);
    expect((await consultar()).corpo.data.availabilities[0]).toEqual({
      productId: 'P1', dateTime: `${DIA}T00:00:00-01:00`, vacancies: 0, openingTimes: [{ fromTime: '00:00', toTime: '23:59' }], cutoffSeconds: 0,
    });
  });

  it('reserve recusa a meio da estadia; no dia da saida aceita e guarda check_out no dia seguinte', async () => {
    expect((await reservarEm('2027-03-12')).corpo.errorCode).toBe('NO_AVAILABILITY');
    expect((await reservarEm('2027-03-15')).corpo.data).toBeDefined();
    expect(novoRetido()).toMatchObject({ check_in: '2027-03-15', check_out: '2027-03-16', total_price: 40 });
    await confirmar({ retidoId: novoRetido().id, pessoas: 1 });
    expect(T.tabelas.reservations[1]).toMatchObject({ check_in: '2027-03-15', check_out: '2027-03-16' });
  });

  it('uma pessoa ocupa a unidade toda, mesmo com capacidade para mais', async () => {
    T.tabelas.reservations = [reserva({ start_time: null, guests: 1, check_out: '2027-03-11' })];
    expect((await reservarEm(DIA)).corpo.errorCode).toBe('NO_AVAILABILITY');
  });
});

describe('dois reserve ao mesmo tempo para os ultimos lugares', () => {
  const activos = () => T.tabelas.ota_reservation_holds.filter((h) => h.status === 'held');
  const criterio = [
    ['com horarios', () => unidade({ uses_departures: false }), '14:00', {}],
    ['sem horarios', () => semHorarios({ capacity: 4 }), '00:00', {}],
    ['grupo com horarios', () => unidade({ uses_departures: false, meta: GRUPO }), '14:00', { grupo: 2 }],
    ['grupo sem horarios', () => semHorarios({ meta: GRUPO }), '00:00', { grupo: 2 }],
  ];

  it.each(criterio)('%s: so o primeiro fica', async (_n, criar, hora, extra) => {
    T.tabelas.units = [criar()];
    const respostas = await Promise.all(['G1', 'G2'].map((ref) => reservar({ hora, pessoas: 3, ref, ...extra })));
    expect(respostas.map((r) => r.corpo.errorCode)).toEqual([undefined, 'NO_AVAILABILITY']);
    expect(activos().map((h) => h.external_ref)).toEqual(['G1']);
    expect(T.tabelas.ota_reservation_holds.map((h) => h.status)).toEqual(['held', 'cancelled']);
  });

  it('os dois ficam quando ha lugar para ambos', async () => {
    T.tabelas.units = [unidade({ uses_departures: false })];
    const respostas = await Promise.all(['G1', 'G2'].map((ref) => reservar({ hora: '14:00', pessoas: 2, ref })));
    expect(respostas.every((r) => r.corpo.data)).toBe(true);
    expect(activos()).toHaveLength(2);
  });

  it('uma reserva directa gravada entretanto tambem conta', async () => {
    T.tabelas.units = [unidade({ uses_departures: false })];
    T.gancho = ({ tabela, accao }) => {
      if (tabela === 'ota_reservation_holds' && accao === 'inserir') T.tabelas.reservations.push(reserva({ start_time: '14:00:00', guests: 2, source: 'public' }));
      return null;
    };
    expect((await reservar({ hora: '14:00', pessoas: 3 })).corpo.errorCode).toBe('NO_AVAILABILITY');
    expect(activos()).toHaveLength(0);
  });

  it('mudanca de quantidade numa actividade com saidas: a recontagem nao conta a reserva antiga', async () => {
    T.tabelas.departures = [saida({ start_time: '14:00', capacity: 5 })];
    T.tabelas.reservations = [reserva({ start_time: '14:00:00', guests: 3 })];
    T.tabelas.ota_reservation_holds = [retido({ external_ref: 'G1', status: 'booked', reservation_id: 'r1' })];
    expect((await reservar({ hora: '14:00', pessoas: 5 })).corpo.data).toBeDefined();
    expect(activos()).toHaveLength(1);
  });

  it('se a recontagem falha, o retido e cancelado e o erro segue', async () => {
    T.tabelas.units = [unidade({ uses_departures: false })];
    T.erroLer = (tabela) => tabela === 'reservations' && T.tabelas.ota_reservation_holds.length > 0;
    expect((await reservar({ hora: '14:00' })).lancou).toMatchObject({ message: 'falha em reservations' });
    expect(novoRetido().status).toBe('cancelled');
  });
});

describe('book repetido', () => {
  const contarAvisos = () => [avisarNovaReserva, criarNotificacaoViajante].map((m) => m.mock.calls.length);
  beforeEach(() => { T.tabelas.ota_reservation_holds = [retido({ id: 'h2', external_ref: 'G1', participants: 4 })]; });

  it('em sequencia: a mesma resposta, uma so reserva e um so aviso', async () => {
    const primeira = await confirmar();
    expect(contarAvisos()).toEqual([1, 1]);
    const segunda = await confirmar();
    expect(segunda).toEqual(primeira);
    expect(T.tabelas.reservations).toHaveLength(1);
    expect(contarAvisos()).toEqual([1, 1]);
  });

  it.each([['com saidas', {}], ['sem saidas', { uses_departures: false }]])('em paralelo (%s): uma so reserva e um so aviso', async (_n, extra) => {
    T.tabelas.units = [unidade(extra)];
    const [a, b] = await Promise.all([confirmar(), confirmar()]);
    expect(a.corpo.data).toBeDefined();
    expect(b).toEqual(a);
    expect(T.tabelas.reservations).toHaveLength(1);
    expect(T.tabelas.reservations[0].ota_hold_id).toBe('h2');
    expect(contarAvisos()).toEqual([1, 1]);
  });

  it('retido que ficou held depois da reserva: responde sucesso e corrige o retido', async () => {
    T.gancho = ({ tabela, accao }) => (tabela === 'ota_reservation_holds' && accao === 'mudar' ? { message: 'ligacao perdida' } : null);
    const primeira = await confirmar();
    expect(linha('ota_reservation_holds', 'h2').status).toBe('held');
    T.gancho = null;
    linha('ota_reservation_holds', 'h2').expires_at = PASSADO; // a repeticao pode chegar depois do prazo
    expect(await confirmar()).toEqual(primeira);
    expect(linha('ota_reservation_holds', 'h2')).toMatchObject({ status: 'booked', reservation_id: primeira.corpo.data.bookingReference });
    expect(T.tabelas.reservations).toHaveLength(1);
    expect(contarAvisos()).toEqual([1, 1]);
  });

  it('reserva antiga sem ota_hold_id: encontra-a pelo retido', async () => {
    T.tabelas.reservations = [reserva({ guests: 4 })];
    Object.assign(linha('ota_reservation_holds', 'h2'), { status: 'booked', reservation_id: 'r1' });
    const r = await confirmar();
    expect(r.corpo.data.bookingReference).toBe('r1');
    expect(r.corpo.data.tickets.map((t) => t.ticketCode)).toEqual([1, 2, 3, 4].map((n) => `SALDESK-r1-${n}`));
    expect(T.escritas).toEqual([]);
  });

  it('com outra referencia, ou com a reserva ja cancelada, responde INVALID_RESERVATION', async () => {
    await confirmar();
    expect((await confirmar({ ref: 'G9' })).corpo.errorCode).toBe('INVALID_RESERVATION');
    T.tabelas.reservations[0].status = 'cancelled';
    expect((await confirmar()).corpo).toEqual({ errorCode: 'INVALID_RESERVATION', errorMessage: 'The specified reservation does not exist or is not in a valid state.' });
    expect(T.tabelas.reservations).toHaveLength(1);
  });

  it('retido cancelado continua a responder INVALID_RESERVATION', async () => {
    linha('ota_reservation_holds', 'h2').status = 'cancelled';
    expect((await confirmar()).corpo.errorCode).toBe('INVALID_RESERVATION');
    expect(T.tabelas.reservations).toHaveLength(0);
  });

  it('resposta do insert perdida: a reserva gravada vale, com os avisos', async () => {
    T.gancho = ({ tabela, accao }) => (tabela === 'reservations' && accao === 'inserir' ? { perdida: { message: 'TypeError: fetch failed', code: '' } } : null);
    const r = await confirmar();
    expect(T.tabelas.reservations).toHaveLength(1);
    expect(r.corpo.data.bookingReference).toBe(T.tabelas.reservations[0].id);
    expect(linha('ota_reservation_holds', 'h2').status).toBe('booked');
    expect(contarAvisos()).toEqual([1, 1]);
  });

  it('uma leitura falhada do retido ou da reserva nao passa por reserva invalida nem grava', async () => {
    T.erroLer = 'ota_reservation_holds';
    expect((await confirmar()).lancou).toMatchObject({ message: 'falha em ota_reservation_holds' });
    T.erroLer = 'reservations';
    expect((await confirmar()).lancou).toMatchObject({ message: 'falha em reservations' });
    expect(T.escritas).toEqual([]);
  });
});

/* O book gravou a reserva mas a actualizacao do retido falhou: a GYG recebeu sucesso e nao repete */
describe('mudar a quantidade depois de o retido ficar por confirmar', () => {
  const activas = () => T.tabelas.reservations.filter((r) => ['pending', 'confirmed', 'checked_in'].includes(r.status));
  const falharRetido = () => {
    T.gancho = ({ tabela, accao, payload }) => (tabela === 'ota_reservation_holds' && accao === 'mudar' && payload.status === 'booked'
      ? { message: 'ligacao perdida' } : null);
  };
  /* reserve + book; com falha, o retido fica como estava */
  async function reservarEConfirmar(pessoas, { hora = '14:00', falha = false } = {}) {
    const r = await reservar({ hora, pessoas });
    expect(r.corpo?.data).toBeDefined();
    if (falha) falharRetido();
    const b = await confirmar({ retidoId: r.corpo.data.reservationReference, pessoas });
    T.gancho = null;
    expect(b.corpo?.data).toBeDefined();
    return { retidoId: r.corpo.data.reservationReference, reservaId: b.corpo.data.bookingReference };
  }

  describe.each([
    ['com saidas', () => unidade(), '14:00'],
    ['com horarios, sem saidas', () => unidade({ uses_departures: false }), '14:00'],
    ['sem horarios', () => semHorarios({ capacity: 4 }), '00:00'],
  ])('%s', (_n, criar, hora) => {
    beforeEach(() => { T.tabelas.units = [criar()]; });

    it.each(['held', 'expired'])('retido em %s: fica so a reserva nova', async (estado) => {
      const antiga = await reservarEConfirmar(3, { hora, falha: true });
      const retidoAntigo = linha('ota_reservation_holds', antiga.retidoId);
      expect(retidoAntigo.status).toBe('held');
      if (estado === 'expired') Object.assign(retidoAntigo, { status: 'expired', expires_at: PASSADO });

      const nova = await reservarEConfirmar(4, { hora }); // capacidade 4: o retido antigo nao pode contar
      expect(activas().map((r) => [r.id, r.guests])).toEqual([[nova.reservaId, 4]]);
      expect(linha('reservations', antiga.reservaId).status).toBe('cancelled');
      expect(linha('ota_reservation_holds', antiga.retidoId).status).toBe('cancelled');
    });

    it('duas mudancas seguidas, sempre com o retido por confirmar', async () => {
      await reservarEConfirmar(3, { hora, falha: true });
      await reservarEConfirmar(4, { hora, falha: true });
      const ultima = await reservarEConfirmar(2, { hora });
      expect(activas().map((r) => [r.id, r.guests])).toEqual([[ultima.reservaId, 2]]);
      expect(T.tabelas.ota_reservation_holds.map((h) => h.status)).toEqual(['cancelled', 'cancelled', 'booked']);
    });
  });

  it('com lugares de sobra tambem fica so a nova, em vez de duas confirmadas', async () => {
    await reservarEConfirmar(3, { hora: '09:00', falha: true });
    const nova = await reservarEConfirmar(4, { hora: '09:00' }); // capacidade 10
    expect(activas().map((r) => [r.id, r.guests])).toEqual([[nova.reservaId, 4]]);
  });

  it('a reserva activa e encontrada seja qual for o retido de onde veio', async () => {
    const primeira = await reservarEConfirmar(3);
    // um retido mais recente da mesma referencia, com a reserva dele ja cancelada
    T.tabelas.ota_reservation_holds.push(retido({ id: 'h9', external_ref: 'G1', status: 'booked', reservation_id: 'r9', created_at: '2028-01-01T00:00:00' }));
    T.tabelas.reservations.push(reserva({ id: 'r9', start_time: '14:00:00', status: 'cancelled', ota_hold_id: 'h9' }));
    const nova = await reservarEConfirmar(4);
    expect(activas().map((r) => r.id)).toEqual([nova.reservaId]);
    expect(linha('reservations', primeira.reservaId).status).toBe('cancelled');
  });

  it('retidos feitos antes do primeiro book: o retido por confirmar nao tira o lugar a reserva nova', async () => {
    T.tabelas.units = [unidade({ meta: { time_slots: [{ time: '14:00', capacity: 10 }] } })];
    const [a, b] = [await reservar({ hora: '14:00', pessoas: 3 }), await reservar({ hora: '14:00', pessoas: 4 })];
    falharRetido();
    await confirmar({ retidoId: a.corpo.data.reservationReference, pessoas: 3 });
    // o gatilho conta todos os retidos held, menos o que a reserva converte
    T.gancho = ({ tabela, accao, payload }) => (tabela === 'reservations' && accao === 'inserir'
      && T.tabelas.ota_reservation_holds.some((h) => h.status === 'held' && h.id !== payload.ota_hold_id) ? { message: 'DEPARTURE_FULL' } : null);
    expect((await confirmar({ retidoId: b.corpo.data.reservationReference, pessoas: 4 })).corpo.data).toBeDefined();
    expect(activas().map((r) => r.guests)).toEqual([4]);
  });

  it('uma referencia igual de outro operador nao conta', async () => {
    T.tabelas.ota_reservation_holds = [retido({ external_ref: 'G1', operator_id: 'op2', unit_id: 'u2' })];
    T.tabelas.reservations = [reserva({ operator_id: 'op2', unit_id: 'u2', ota_hold_id: 'h1' })];
    await reservarEConfirmar(2);
    expect(linha('reservations', 'r1').status).toBe('confirmed');
  });
});

describe('book', () => {
  it('grava a saida, o retido e check_out no proprio dia, mesmo com um retido antigo', async () => {
    T.tabelas.ota_reservation_holds = [retido({ id: 'h2', external_ref: 'G1', check_out: '2027-03-11', participants: 4 })];
    const r = await confirmar();
    const nova = T.tabelas.reservations[0];
    expect(nova).toMatchObject({
      check_in: DIA, check_out: DIA, start_time: '09:00:00', guests: 4, total_price: 80, status: 'confirmed', source: 'getyourguide',
      departure_id: T.tabelas.departures[0].id, ota_hold_id: 'h2',
    });
    expect(Object.keys(nova).filter((k) => k.startsWith('pickup'))).toEqual([]);
    expect(linha('ota_reservation_holds', 'h2')).toMatchObject({ status: 'booked', reservation_id: nova.id });
    expect(r.corpo.data.bookingReference).toBe(nova.id);
    expect(r.corpo.data.tickets).toHaveLength(4);
    expect(r.corpo.data.tickets[0]).toEqual({ category: 'ADULT', ticketCode: `SALDESK-${nova.id}-1`, ticketCodeType: 'TEXT' });
  });

  it('se o horario ja nao existe na actividade, usa a saida do retido', async () => {
    T.tabelas.units = [unidade({ meta: { time_slots: [HORARIOS[1]] } })];
    T.tabelas.departures = [saida()];
    T.tabelas.ota_reservation_holds = [retido({ id: 'h2', departure_id: 'd1' })];
    expect((await confirmar()).corpo.data).toBeDefined();
    expect(T.tabelas.reservations[0].departure_id).toBe('d1');
  });

  it.each([['com o horario na actividade', HORARIOS], ['com o horario ja retirado', [HORARIOS[1]]]])(
    'a saida do retido fechou entretanto: a reserva fica; cancelada, recusa (%s)', async (_n, time_slots) => {
      T.tabelas.units = [unidade({ meta: { time_slots } })];
      T.tabelas.ota_reservation_holds = [retido({ id: 'h2', external_ref: 'G1', departure_id: 'd1' })];
      T.tabelas.departures = [saida({ status: 'cancelled' })];
      expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
      expect(T.tabelas.reservations).toHaveLength(0);
      T.tabelas.departures[0].status = 'closed';
      expect((await confirmar()).corpo.data).toBeDefined();
      expect(T.tabelas.reservations[0]).toMatchObject({ departure_id: 'd1', ota_hold_id: 'h2', status: 'confirmed' });
    });

  it('sem horario e sem saida conhecida recusa antes de gravar', async () => {
    T.tabelas.units = [unidade({ meta: { time_slots: [HORARIOS[1]] } })];
    T.tabelas.ota_reservation_holds = [retido({ id: 'h2' })];
    expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
    expect(T.escritas).toEqual([]);
  });

  it('actividade sem saidas ligadas: departure_id null, mesmo com saida no retido', async () => {
    T.tabelas.units = [unidade({ uses_departures: false })];
    T.tabelas.departures = [saida()];
    T.tabelas.ota_reservation_holds = [retido({ id: 'h2', departure_id: 'd1' })];
    await confirmar();
    expect(T.tabelas.reservations[0].departure_id).toBeNull();
  });

  it('retido vencido responde o mesmo antes e depois de o cron o marcar', async () => {
    T.tabelas.ota_reservation_holds = [retido({ id: 'h2', expires_at: PASSADO })];
    const antes = await confirmar();
    expect(antes.corpo).toEqual({ errorCode: 'INVALID_RESERVATION', errorMessage: 'Expired reservation; 60min hold time was exceeded.' });
    expect(linha('ota_reservation_holds', 'h2').status).toBe('expired');
    expect((await confirmar()).corpo).toEqual(antes.corpo);
    expect(T.tabelas.reservations).toHaveLength(0);
  });

  it('cancelar um retido vencido continua a responder sucesso depois do cron', async () => {
    T.tabelas.ota_reservation_holds = [retido({ id: 'h2', status: 'expired', expires_at: PASSADO })];
    const r = await chamar(cancelReservation, { body: { data: { reservationReference: 'h2', gygBookingReference: 'G1' } } });
    expect(r.corpo).toEqual({ data: {} });
    expect(linha('ota_reservation_holds', 'h2').status).toBe('cancelled');
  });

  describe('mudar a quantidade', () => {
    beforeEach(() => {
      T.tabelas.departures = [saida({ capacity: 4 })];
      T.tabelas.reservations = [reserva({ guests: 3, departure_id: 'd1' })];
      T.tabelas.ota_reservation_holds = [
        retido({ external_ref: 'G1', status: 'booked', reservation_id: 'r1', participants: 3, departure_id: 'd1' }),
        retido({ id: 'h2', external_ref: 'G1', participants: 4 }),
      ];
    });
    const recusarNova = (erroBd, repor = () => null) => {
      T.gancho = ({ tabela, accao, payload, linha: r }) => {
        if (tabela !== 'reservations') return null;
        if (accao === 'inserir') return erroBd;
        return payload.status !== 'cancelled' && r.id === 'r1' ? repor(payload) : null;
      };
    };
    const intacta = (extra = {}) => {
      expect(T.tabelas.reservations).toHaveLength(1);
      expect(linha('reservations', 'r1')).toMatchObject({ status: 'confirmed', departure_id: 'd1', guests: 3, ...extra });
      expect(linha('ota_reservation_holds', 'h1')).toMatchObject({ status: 'booked', reservation_id: 'r1' });
      expect(cancelarAtribuicoesDaReserva).not.toHaveBeenCalled();
      expect(aoCancelarReservaDoVendedor).not.toHaveBeenCalled();
    };

    it('a nova fica com a saida e a antiga cancelada', async () => {
      const r = await confirmar();
      const nova = T.tabelas.reservations[1];
      expect(r.corpo.data.bookingReference).toBe(nova.id);
      expect(nova).toMatchObject({ guests: 4, departure_id: 'd1', ota_hold_id: 'h2', status: 'confirmed' });
      expect(linha('reservations', 'r1').status).toBe('cancelled');
      expect(linha('ota_reservation_holds', 'h1').status).toBe('cancelled');
      expect(linha('ota_reservation_holds', 'h2')).toMatchObject({ status: 'booked', reservation_id: nova.id });
      expect(cancelarAtribuicoesDaReserva).toHaveBeenCalledWith('op1', 'r1');
      expect(aoCancelarReservaDoVendedor).toHaveBeenCalledWith({ id: 'op1', name: 'Sal Aventura' }, 'r1');
    });

    it('horario retirado da actividade: usa a saida da reserva antiga', async () => {
      T.tabelas.units = [unidade({ meta: { time_slots: [HORARIOS[1]] } })];
      expect((await confirmar()).corpo.data).toBeDefined();
      expect(T.tabelas.reservations[1].departure_id).toBe('d1');
    });

    it('com a saida fechada recusa sem tocar na reserva antiga', async () => {
      T.tabelas.departures[0].status = 'closed';
      expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
      expect(T.escritas).toEqual([]);
      intacta();
    });

    it.each([
      ['DEPARTURE_FULL', { code: 'P0001', message: 'DEPARTURE_FULL' }],
      ['reservations_no_overlap', { code: '23P01', message: 'overlap' }],
    ])('recusa da nova (%s): a antiga volta, NO_AVAILABILITY', async (_n, erroBd) => {
      recusarNova(erroBd);
      expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
      intacta();
    });

    it('a antiga volta ao estado que tinha', async () => {
      linha('reservations', 'r1').status = 'checked_in';
      recusarNova({ code: 'P0001', message: 'DEPARTURE_FULL' });
      await confirmar();
      intacta({ status: 'checked_in' });
    });

    it('outro erro da BD: a antiga volta e o erro segue para next', async () => {
      const falha = { code: '08006', message: 'ligacao perdida' };
      recusarNova(falha);
      expect((await confirmar()).lancou).toBe(falha);
      intacta();
    });

    it('se a saida recusa a antiga de volta, fica sem departure_id e no log', async () => {
      recusarNova({ code: 'P0001', message: 'DEPARTURE_FULL' }, (p) => (p.departure_id === null ? null : { code: 'P0001', message: 'DEPARTURE_CLOSED' }));
      expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
      intacta({ departure_id: null });
      expect(erros.mock.calls.flat().join(' ')).toMatch(/r1.*DEPARTURE_CLOSED/);
    });

    it('uma falha passageira ao repor tenta outra vez, sem perder a saida', async () => {
      let vezes = 0;
      recusarNova({ code: 'P0001', message: 'DEPARTURE_FULL' }, () => { vezes += 1; return vezes === 1 ? { message: 'ligacao perdida' } : null; });
      await confirmar();
      intacta();
    });

    describe('repor nao muda nenhuma linha', () => {
      /* a nova e recusada e, no mesmo instante, outro muda o estado da antiga */
      const mudarAntiga = (status) => {
        T.gancho = ({ tabela, accao }) => {
          if (tabela !== 'reservations' || accao !== 'inserir') return null;
          linha('reservations', 'r1').status = status;
          return { code: 'P0001', message: 'DEPARTURE_FULL' };
        };
      };

      it('a antiga ja esta activa: nada a registar', async () => {
        mudarAntiga('confirmed');
        expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
        intacta();
        expect(erros).not.toHaveBeenCalled();
      });

      it('a antiga nao esta activa: fica no log para verificar a mao', async () => {
        mudarAntiga('no_show');
        expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
        expect(linha('reservations', 'r1').status).toBe('no_show');
        expect(erros.mock.calls.flat().join(' ')).toMatch(/r1.*h1.*h2.*no_show.*mao/);
      });
    });

    it('se nem assim volta, o log diz que o cliente ficou sem reserva', async () => {
      recusarNova({ code: 'P0001', message: 'DEPARTURE_FULL' }, () => ({ message: 'ligacao perdida' }));
      expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
      expect(erros.mock.calls.flat().join(' ')).toMatch(/r1.*cancelada/);
    });

    it('erro ao criar o cliente: a antiga continua confirmada', async () => {
      const falha = new Error('cliente');
      obterOuCriarCliente.mockRejectedValueOnce(falha);
      expect((await confirmar()).lancou).toBe(falha);
      intacta();
    });

    it('excepcao depois de cancelar a antiga: a antiga volta', async () => {
      const falha = new Error('rede');
      T.gancho = ({ tabela, accao }) => { if (tabela === 'reservations' && accao === 'inserir') throw falha; return null; };
      expect((await confirmar()).lancou).toBe(falha);
      expect(T.escritas.filter((e) => e.tabela === 'reservations').map((e) => e.payload.status)).toEqual(['cancelled', 'confirmed', 'confirmed']);
      intacta();
    });

    it('se a antiga nao puder ser cancelada, nao grava a nova', async () => {
      const falha = { message: 'ligacao perdida' };
      T.gancho = ({ tabela, accao }) => (tabela === 'reservations' && accao === 'mudar' ? falha : null);
      expect((await confirmar()).lancou).toBe(falha);
      intacta();
    });

    it('uma reserva ja cancelada nunca e reactivada', async () => {
      linha('reservations', 'r1').status = 'cancelled';
      recusarNova({ code: 'P0001', message: 'DEPARTURE_FULL' });
      expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
      expect(linha('reservations', 'r1').status).toBe('cancelled');
    });

    const semResposta = { message: 'TypeError: fetch failed', code: '' };
    const activasAgora = () => T.tabelas.reservations.filter((r) => r.status === 'confirmed').map((r) => r.guests);

    it('resposta do cancelamento perdida: a antiga volta', async () => {
      let vezes = 0;
      T.gancho = ({ tabela, accao }) => { if (tabela === 'reservations' && accao === 'mudar') { vezes += 1; if (vezes === 1) return { perdida: semResposta }; } return null; };
      expect((await confirmar()).lancou).toBe(semResposta);
      intacta();
    });

    it('resposta do insert perdida: fica a nova e a antiga nao volta', async () => {
      T.gancho = ({ tabela, accao }) => (tabela === 'reservations' && accao === 'inserir' ? { perdida: semResposta } : null);
      const r = await confirmar();
      expect(activasAgora()).toEqual([4]);
      expect(r.corpo.data.bookingReference).toBe(T.tabelas.reservations[1].id);
      expect(linha('ota_reservation_holds', 'h1').status).toBe('cancelled');
      expect(cancelarAtribuicoesDaReserva).toHaveBeenCalledTimes(1);
      expect(avisarNovaReserva).toHaveBeenCalledTimes(1);
    });

    it('insert perdido e leitura falhada: nao repoe as cegas, regista e devolve o erro', async () => {
      let inseriu = false;
      T.gancho = ({ tabela, accao }) => { if (tabela === 'reservations' && accao === 'inserir') { inseriu = true; return semResposta; } return null; };
      T.erroLer = (tabela) => inseriu && tabela === 'reservations';
      expect((await confirmar()).lancou).toBe(semResposta);
      expect(linha('reservations', 'r1').status).toBe('cancelled');
      expect(erros.mock.calls.flat().join(' ')).toMatch(/h2.*r1.*mao/);
    });

    it('repetida em sequencia: a nova fica, sem a cancelar nem avisar outra vez', async () => {
      const primeira = await confirmar();
      expect(await confirmar()).toEqual(primeira);
      expect(activasAgora()).toEqual([4]);
      expect(avisarNovaReserva).toHaveBeenCalledTimes(1);
      expect(aoCancelarReservaDoVendedor).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['pelo indice unico', null],
      ['pela saida cheia', { code: 'P0001', message: 'DEPARTURE_FULL' }], // o gatilho corre antes do indice
    ])('repetida em paralelo, a segunda recusada %s: uma so reserva activa', async (_n, recusa) => {
      T.gancho = ({ tabela, accao }) => (recusa && tabela === 'reservations' && accao === 'inserir'
        && T.tabelas.reservations.some((r) => r.ota_hold_id === 'h2') ? recusa : null);
      const [a, b] = await Promise.all([confirmar(), confirmar()]);
      expect(a.corpo.data).toBeDefined();
      expect(b).toEqual(a);
      expect(activasAgora()).toEqual([4]);
      expect(linha('reservations', 'r1').status).toBe('cancelled');
      expect(avisarNovaReserva).toHaveBeenCalledTimes(1);
      expect(aoCancelarReservaDoVendedor).toHaveBeenCalledTimes(1);
    });

    it('a antiga cancelada por outro entretanto nao volta quando a nova e recusada', async () => {
      T.gancho = ({ tabela, accao }) => {
        if (tabela !== 'reservations') return null;
        return accao === 'inserir' ? { code: 'P0001', message: 'DEPARTURE_FULL' } : null;
      };
      obterOuCriarCliente.mockImplementationOnce(async () => { linha('reservations', 'r1').status = 'cancelled'; return { id: 'cli1' }; });
      expect((await confirmar()).corpo.errorCode).toBe('NO_AVAILABILITY');
      expect(linha('reservations', 'r1').status).toBe('cancelled');
    });
  });
});
