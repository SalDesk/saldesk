/* PUT /units/:id: uses_departures, pickup_mode e a capacidade dos horarios.
   Helpers reais sobre a base de dados em memoria (apoio/bdMemoria); o gancho devolve os erros que os
   gatilhos da 085 dariam. Os gatilhos a serio correm em bd/saidasApiBd.test.js. */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../config/supabase', () => {
  const bd = require('./apoio/bdMemoria').criarBd();
  return { supabaseAdmin: bd.supabaseAdmin, bd };
});

const { bd } = require('../config/supabase');
const { avisarGyg } = require('../services/gygAviso');
const { chamar } = require('./apoio/bdMemoria');
const { updateUnit } = require('../controllers/unitsController');

const HOJE = '2027-03-01';
const DIA = '2027-03-10';
const HORARIOS = [{ time: '09:00', capacity: 10 }, { time: '14:00', capacity: 4 }];
const ficha = (time_slots, extra = {}) => JSON.stringify({ time_slots, ...extra });

const unidade = (extra = {}) => ({
  id: 'u1', operator_id: 'op1', name: 'Volta à ilha', unit_type: 'Tour', capacity: 10, uses_departures: false, pickup_mode: 'shared',
  description: ficha(HORARIOS), ...extra,
});
const saida = (id, extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'u1', date: DIA, start_time: '09:00:00', capacity: 10, status: 'open', pickup_mode: 'shared', capacity_custom: false, ...extra,
});
const reserva = (id, extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'u1', check_in: DIA, start_time: '09:00:00', guests: 2, status: 'confirmed', is_group_booking: false,
  departure_id: null, ota_hold_id: null, created_at: '2027-02-01T10:00:00Z', ...extra,
});
const retido = (id, extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'u1', external_ref: `G-${id}`, check_in: DIA, start_time: '09:00:00', participants: 1, status: 'held',
  expires_at: '2027-03-01T10:30:00.000Z', departure_id: null, reservation_id: null, created_at: '2027-03-01T09:30:00Z', ...extra,
});

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(`${HOJE}T10:00:00Z`), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'queueMicrotask'] });
  jest.clearAllMocks();
  bd.repor({
    units: [unidade(), unidade({ id: 'u2' }), unidade({ id: 'u9', operator_id: 'op2' })],
    departures: [], reservations: [], ota_reservation_holds: [],
  });
});
afterEach(() => jest.useRealTimers());

const t = () => bd.tabelas;
const editar = (body, id = 'u1', quem = { operator: { id: 'op1' } }) => chamar(updateUnit, { ...quem, params: { id }, body });
const u1 = () => t().units[0];
const ligacao = (tabela, id) => t()[tabela].find((r) => r.id === id).departure_id;
const recusarNa = (tabela, accao, message, quais = () => true) => {
  bd.gancho = (p) => (p.tabela === tabela && p.accao === accao && p.linhas.some(quais) ? { code: 'P0001', message } : null);
};

describe('validacao do estado final', () => {
  const RECUSA = { status: 400, corpo: { code: 'DEPARTURES_NEED_TIME_SLOTS', error: expect.any(String) } };

  it.each([
    ['sem horarios', []], ['hora vazia', [{ time: '', capacity: 4 }]], ['hora impossivel', [{ time: '25:00', capacity: 4 }]], ['lugares 0', [{ time: '09:00', capacity: 0 }]],
    ['lugares 2.5', [{ time: '09:00', capacity: 2.5 }]], ['sem lugares', [{ time: '09:00' }]], ['um bom e um mau', [HORARIOS[0], { time: '14:00', capacity: '' }]],
  ])('ligar as saidas com %s e recusado e nada se grava', async (_n, slots) => {
    expect(await editar({ uses_departures: true, name: 'Novo', description: ficha(slots) })).toMatchObject(RECUSA);
    u1().description = ficha(slots);
    expect(await editar({ uses_departures: true, name: 'Novo' })).toMatchObject(RECUSA);
    expect(bd.escritas).toEqual([]);
    expect(avisarGyg).not.toHaveBeenCalled();
  });

  it('tirar os horarios de uma actividade com saidas e recusado, a nao ser que as desligue', async () => {
    u1().uses_departures = true;
    expect(await editar({ description: ficha([]) })).toMatchObject(RECUSA);
    expect(await editar({ description: null })).toMatchObject(RECUSA);
    expect((await editar({ description: ficha([]), uses_departures: false })).status).toBe(200);
  });

  it('ligar com os horarios no mesmo pedido, mesmo que a ficha gravada nao os tenha', async () => {
    u1().description = 'texto';
    expect((await editar({ uses_departures: true, description: ficha(HORARIOS) })).status).toBe(200);
    expect(u1().uses_departures).toBe(true);
  });

  it('sem saidas os horarios continuam livres; outros campos nao obrigam a validar', async () => {
    expect((await editar({ description: ficha([]) })).status).toBe(200);
    u1().uses_departures = true;
    expect((await editar({ name: 'Outro nome' })).corpo.warnings).toEqual([]);
  });

  it.each([[{ uses_departures: 'sim' }], [{ uses_departures: null }], [{ pickup_mode: 'outro' }]])('%j da 400 INVALID_VALUE', async (body) => {
    expect(await editar(body)).toMatchObject({ status: 400, corpo: { code: 'INVALID_VALUE' } });
    expect(bd.escritas).toEqual([]);
  });

  it('isolamento: unidade de outro operador da 404 sem gravar; colaborador 403', async () => {
    t().departures.push(saida('d9', { operator_id: 'op2', unit_id: 'u9' }));
    for (const body of [{ uses_departures: true }, { pickup_mode: 'quota' }, { description: ficha([{ time: '09:00', capacity: 3 }]) }]) {
      expect((await editar(body, 'u9')).status).toBe(404);
    }
    expect((await editar({ uses_departures: true }, 'u1', { staff: { operator_id: 'op1' } })).status).toBe(403);
    expect(t().departures[0]).toMatchObject({ capacity: 10, pickup_mode: 'shared' });
    expect(t().units[2].uses_departures).toBe(false);
  });
});

describe('ligar as saidas a reservas que ja existem', () => {
  it('liga as reservas futuras activas e cria as saidas em falta', async () => {
    t().departures.push(saida('d1'));
    t().reservations.push(
      reserva('r1'), reserva('r2', { status: 'pending' }), reserva('r3', { start_time: '14:00:00' }), reserva('r4', { check_in: HOJE, status: 'checked_in' }),
      reserva('cancelada', { status: 'cancelled' }), reserva('passada', { check_in: '2027-02-28' }), reserva('outra', { unit_id: 'u2' }),
      reserva('alheia', { unit_id: 'u9', operator_id: 'op2' }),
    );
    const r = await editar({ uses_departures: true });
    expect(r.status).toBe(200);
    expect(r.corpo.warnings).toEqual([]);
    expect(ligacao('reservations', 'r1')).toBe('d1');
    expect(ligacao('reservations', 'r2')).toBe('d1');
    const criadas = t().departures.slice(1).map((d) => [d.id, d.date, d.start_time, d.capacity, d.operator_id]);
    expect(criadas).toHaveLength(2);
    expect(criadas).toContainEqual([ligacao('reservations', 'r3'), DIA, '14:00', 4, 'op1']);
    expect(criadas).toContainEqual([ligacao('reservations', 'r4'), HOJE, '09:00', 10, 'op1']);
    ['cancelada', 'passada', 'outra', 'alheia'].forEach((id) => expect(ligacao('reservations', id)).toBeNull());
    expect(avisarGyg).toHaveBeenCalledWith('u1');
  });

  it('grava o interruptor primeiro e liga uma a uma, das mais antigas para as mais novas, reservas e retidos juntos', async () => {
    t().reservations.push(reserva('nova', { created_at: '2027-03-01T09:40:00Z' }), reserva('velha', { created_at: '2027-01-01T10:00:00Z' }));
    t().ota_reservation_holds.push(retido('h1'));
    await editar({ uses_departures: true });
    const ordem = bd.escritas.filter((e) => e.accao === 'mudar').map((e) => e.ids);
    expect(ordem).toEqual([['u1'], ['velha'], ['h1'], ['nova']]);
  });

  it('as que nao cabem ficam por ligar e vem em warnings, com o codigo do gatilho', async () => {
    t().reservations.push(reserva('r1'), reserva('r2', { created_at: '2027-02-02T10:00:00Z' }));
    t().ota_reservation_holds.push(retido('h1', { start_time: '14:00:00' }));
    bd.gancho = ({ accao, linhas }) => {
      if (accao !== 'mudar') return null;
      if (linhas.some((l) => l.id === 'r2')) return { code: 'P0001', message: 'DEPARTURE_FULL' };
      return linhas.some((l) => l.id === 'h1') ? { code: 'P0001', message: 'DEPARTURE_CLOSED' } : null;
    };
    const r = await editar({ uses_departures: true });
    expect(r.status).toBe(200);
    expect(r.corpo.warnings).toEqual([
      { reservation_id: 'r2', date: DIA, start_time: '09:00', code: 'DEPARTURE_FULL' },
      { hold_id: 'h1', date: DIA, start_time: '14:00', code: 'DEPARTURE_CLOSED' },
    ]);
    expect(ligacao('reservations', 'r1')).toBeTruthy();
    expect(ligacao('reservations', 'r2')).toBeNull();
  });

  it('hora que nao esta nos horarios, ou sem hora: INVALID_TIME_SLOT em warnings, sem criar saida', async () => {
    t().reservations.push(reserva('r1', { start_time: '11:30:00' }), reserva('r2', { start_time: null }));
    expect((await editar({ uses_departures: true })).corpo.warnings).toEqual([
      { reservation_id: 'r1', date: DIA, start_time: '11:30', code: 'INVALID_TIME_SLOT' },
      { reservation_id: 'r2', date: DIA, start_time: null, code: 'INVALID_TIME_SLOT' },
    ]);
    expect(t().departures).toEqual([]);
  });

  it('o que ja tem saida nao volta a ser visto, nem que a hora ja nao esteja na ficha', async () => {
    t().departures.push(saida('d1', { start_time: '11:30:00' }));
    t().reservations.push(reserva('r1', { start_time: '11:30:00', departure_id: 'd1' }));
    t().ota_reservation_holds.push(retido('h1', { start_time: '11:30:00', departure_id: 'd1' }));
    expect((await editar({ uses_departures: true })).corpo.warnings).toEqual([]);
    expect(bd.escritas.map((e) => e.tabela)).toEqual(['units']);
  });

  it('retidos: so os validos; os que ja deram reserva ou substituem uma da mesma referencia ficam sem saida e sem aviso', async () => {
    t().ota_reservation_holds.push(
      retido('bom'), retido('vencido', { expires_at: '2027-03-01T09:00:00.000Z' }), retido('fechado', { status: 'cancelled' }),
      retido('antigo', { external_ref: 'REF', status: 'booked', check_in: '2027-02-01' }), retido('substitui', { external_ref: 'REF' }),
      retido('convertido', { external_ref: 'REF2' }),
      retido('antigo3', { external_ref: 'REF3', status: 'booked', reservation_id: 'r3' }), retido('substitui3', { external_ref: 'REF3' }),
      retido('morto', { external_ref: 'REF4', status: 'booked' }), retido('novo4', { external_ref: 'REF4' }),
    );
    t().reservations.push(
      reserva('r1', { ota_hold_id: 'antigo' }), reserva('r2', { ota_hold_id: 'convertido' }), reserva('r3'), reserva('r4', { ota_hold_id: 'morto', status: 'cancelled' }),
    );
    const r = await editar({ uses_departures: true });
    expect(r.corpo.warnings).toEqual([]);
    expect(t().ota_reservation_holds.filter((h) => h.departure_id).map((h) => h.id)).toEqual(['bom', 'novo4']);
  });

  it('um erro da BD que nao e de lugares e lancado; repetir o pedido acaba a ligacao', async () => {
    t().reservations.push(reserva('r1'), reserva('r2', { created_at: '2027-02-02T10:00:00Z' }));
    bd.gancho = ({ accao, linhas }) => (accao === 'mudar' && linhas.some((l) => l.id === 'r2') ? { code: '08006', message: 'sem ligacao' } : null);
    expect((await editar({ uses_departures: true })).lancou).toMatchObject({ code: '08006' });
    expect(u1().uses_departures).toBe(true);
    expect(avisarGyg).toHaveBeenCalledWith('u1'); // o interruptor ficou gravado
    bd.gancho = null;
    bd.escritas = [];
    expect((await editar({ uses_departures: true })).status).toBe(200);
    expect(ligacao('reservations', 'r2')).toBe(ligacao('reservations', 'r1'));
    expect(bd.escritas.filter((e) => e.tabela === 'reservations').map((e) => e.ids)).toEqual([['r2']]);
  });

  it.each(['reservations', 'ota_reservation_holds'])('um erro a ler %s nunca passa por "nada para ligar"', async (tabela) => {
    bd.gancho = (p) => (p.tabela === tabela && p.accao === 'ler' ? { message: 'sem ligacao' } : null);
    expect((await editar({ uses_departures: true })).lancou).toBeDefined();
  });

  it('mais de 1000 reservas: liga todas', async () => {
    for (let i = 0; i < 1002; i += 1) t().reservations.push(reserva(`r${String(i).padStart(4, '0')}`));
    await editar({ uses_departures: true });
    expect(t().reservations.filter((r) => !r.departure_id)).toHaveLength(0);
  });

  it('subir os lugares so com description liga a reserva recusada antes; a que continua sem caber avisa uma vez', async () => {
    t().departures.push(saida('d1'));
    t().reservations.push(reserva('r1', { guests: 11 }), reserva('r2', { guests: 30, created_at: '2027-02-02T10:00:00Z' }));
    bd.gancho = ({ tabela, accao, linhas }) => (tabela === 'reservations' && accao === 'mudar' && linhas.some((l) => l.guests > t().departures[0].capacity)
      ? { code: 'P0001', message: 'DEPARTURE_FULL' } : null);
    const aviso = (id) => ({ reservation_id: id, date: DIA, start_time: '09:00', code: 'DEPARTURE_FULL' });
    expect((await editar({ uses_departures: true })).corpo.warnings).toEqual([aviso('r1'), aviso('r2')]);
    const r = await editar({ description: ficha([{ time: '09:00', capacity: 12 }, HORARIOS[1]]) });
    expect(r.corpo.warnings).toEqual([aviso('r2')]);
    expect(ligacao('reservations', 'r1')).toBe('d1');
    expect(ligacao('reservations', 'r2')).toBeNull();
  });

  it('um pedido sem description nem uses_departures nao procura nada para ligar', async () => {
    u1().uses_departures = true;
    t().reservations.push(reserva('r1'));
    const lidas = [];
    bd.gancho = ({ tabela }) => { lidas.push(tabela); return null; };
    expect((await editar({ name: 'Outro nome' })).corpo.warnings).toEqual([]);
    await editar({ pickup_mode: 'quota' });
    expect(lidas).not.toContain('reservations');
    expect(lidas).not.toContain('ota_reservation_holds');
    expect(ligacao('reservations', 'r1')).toBeNull();
  });

  it('com as saidas desligadas description nao liga nada; desligar mantem as ligacoes', async () => {
    t().reservations.push(reserva('r1'), reserva('r2', { departure_id: 'd1' }));
    t().departures.push(saida('d1'));
    expect((await editar({ description: ficha(HORARIOS) })).corpo.warnings).toEqual([]);
    u1().uses_departures = true;
    await editar({ uses_departures: false, description: ficha(HORARIOS) });
    expect(ligacao('reservations', 'r1')).toBeNull();
    expect(ligacao('reservations', 'r2')).toBe('d1');
    expect(t().departures).toHaveLength(1);
  });
});

describe('capacidade dos horarios e modo de recolha', () => {
  beforeEach(() => { u1().uses_departures = true; });

  it('mudar a capacidade actualiza as saidas de hoje em diante que o operador nao mudou a mao', async () => {
    t().departures.push(
      saida('hoje', { date: HOJE }), saida('futura'), saida('passada', { date: '2027-02-28' }), saida('a-mao', { date: '2027-03-11', capacity_custom: true }),
      saida('tarde', { start_time: '14:00:00', capacity: 4 }), saida('sem-horario', { start_time: '11:00:00', capacity: 5 }),
      saida('outra', { unit_id: 'u2' }), saida('alheia', { unit_id: 'u9', operator_id: 'op2' }),
    );
    const r = await editar({ description: ficha([{ time: '09:00', capacity: 12 }, HORARIOS[1]]) });
    expect(r.corpo.warnings).toEqual([]);
    expect(Object.fromEntries(t().departures.map((d) => [d.id, d.capacity]))).toEqual({
      hoje: 12, futura: 12, passada: 10, 'a-mao': 10, tarde: 4, 'sem-horario': 5, outra: 10, alheia: 10,
    });
    expect(bd.escritas.filter((e) => e.tabela === 'departures').map((e) => e.ids)).toEqual([['hoje'], ['futura']]);
  });

  it('as que ja tem mais pessoas ficam como estao e vem em warnings; as outras mudam', async () => {
    t().departures.push(saida('cheia'), saida('livre', { date: '2027-03-11' }));
    recusarNa('departures', 'mudar', 'CAPACITY_BELOW_BOOKED', (d) => d.id === 'cheia');
    const r = await editar({ description: ficha([{ time: '09:00', capacity: 3 }]) });
    expect(r.status).toBe(200);
    expect(r.corpo.warnings).toEqual([{ date: DIA, start_time: '09:00', code: 'CAPACITY_BELOW_BOOKED' }]);
    expect(t().departures.map((d) => d.capacity)).toEqual([10, 3]);
  });

  it('as reservas e retidos por ligar tambem contam: a saida onde nao cabem fica com os lugares que tinha', async () => {
    t().departures.push(saida('cheia'), saida('justa', { date: '2027-03-11' }), saida('sobe', { start_time: '14:00:00', capacity: 2 }));
    t().reservations.push(
      reserva('r1', { departure_id: 'cheia' }), reserva('r2'), reserva('r3', { check_in: '2027-03-11', guests: 4 }),
      reserva('r4', { check_in: '2027-03-11', status: 'cancelled' }), reserva('r5', { start_time: '14:00:00', guests: 9 }),
    );
    t().ota_reservation_holds.push(retido('h1'));
    const r = await editar({ description: ficha([{ time: '09:00', capacity: 4 }, HORARIOS[1]]) });
    expect(r.corpo.warnings).toEqual([{ date: DIA, start_time: '09:00', code: 'CAPACITY_BELOW_BOOKED' }]);
    expect(t().departures.map((d) => d.capacity)).toEqual([10, 4, 4]);
  });

  it('mais de 1000 saidas: acerta todas', async () => {
    for (let i = 0; i < 1002; i += 1) {
      t().departures.push(saida(`d${i}`, { date: new Date(Date.UTC(2027, 2, 1 + i)).toISOString().slice(0, 10) }));
    }
    await editar({ description: ficha([{ time: '09:00', capacity: 12 }]) });
    expect(t().departures.filter((d) => d.capacity !== 12)).toHaveLength(0);
  });

  it('ligar as saidas acerta primeiro a capacidade das que ja existiam', async () => {
    u1().uses_departures = false;
    t().departures.push(saida('d1', { capacity: 2 }));
    t().reservations.push(reserva('r1'));
    await editar({ uses_departures: true });
    expect(t().departures[0].capacity).toBe(10);
    expect(bd.escritas.map((e) => e.tabela)).toEqual(['units', 'departures', 'reservations']);
  });

  it('pickup_mode muda as saidas de hoje em diante, so desta actividade, e avisa a GYG', async () => {
    t().departures.push(
      saida('passada', { date: '2027-02-28' }), saida('hoje', { date: HOJE, capacity_custom: true }), saida('futura', { status: 'closed' }),
      saida('outra', { unit_id: 'u2' }), saida('alheia', { unit_id: 'u9', operator_id: 'op2' }),
    );
    expect((await editar({ pickup_mode: 'quota' })).corpo.data.pickup_mode).toBe('quota');
    expect(Object.fromEntries(t().departures.map((d) => [d.id, d.pickup_mode]))).toEqual({
      passada: 'shared', hoje: 'quota', futura: 'quota', outra: 'shared', alheia: 'shared',
    });
    expect(avisarGyg).toHaveBeenCalledWith('u1');
  });

  it('outro erro da BD ao acertar as saidas e lancado, e a GYG e avisada do que ja mudou', async () => {
    t().departures.push(saida('d1'));
    bd.gancho = ({ tabela, accao }) => (tabela === 'departures' && accao === 'mudar' ? { code: '08006', message: 'sem ligacao' } : null);
    expect((await editar({ description: ficha([{ time: '09:00', capacity: 3 }]) })).lancou).toMatchObject({ code: '08006' });
    expect(avisarGyg).toHaveBeenCalledWith('u1');
  });
});
