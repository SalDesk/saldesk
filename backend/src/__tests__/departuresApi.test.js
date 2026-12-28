/* GET e PATCH /departures: helpers reais sobre a base de dados em memoria (apoio/bdMemoria).
   A contagem de lugares do gatilho (085) testa-se em bd/saidasApiBd.test.js; aqui o gancho devolve o
   erro que ele daria. */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../config/supabase', () => {
  const bd = require('./apoio/bdMemoria').criarBd();
  return { supabaseAdmin: bd.supabaseAdmin, bd };
});

const { bd } = require('../config/supabase');
const { avisarGyg } = require('../services/gygAviso');
const { chamar } = require('./apoio/bdMemoria');
const { listar, mudar } = require('../controllers/departuresController');

const HOJE = '2027-03-01';
const DIA = '2027-03-10';
const HORARIOS = [{ time: '14:00', capacity: 4 }, { time: '09:00', capacity: 10 }];

const unidade = (extra = {}) => ({
  id: 'u1', operator_id: 'op1', name: 'Volta à ilha', capacity: 10, uses_departures: true, pickup_mode: 'shared',
  description: JSON.stringify({ time_slots: HORARIOS }), ...extra,
});
const saida = (id, extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'u1', date: DIA, start_time: '09:00:00', capacity: 10, status: 'open', pickup_mode: 'shared', capacity_custom: false, ...extra,
});
const reserva = (id, extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'u1', check_in: DIA, check_out: DIA, start_time: '09:00:00', guests: 2, status: 'confirmed',
  is_group_booking: false, departure_id: null, ota_hold_id: null, ...extra,
});
const retido = (id, extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'u1', external_ref: `G-${id}`, check_in: DIA, start_time: '09:00:00', participants: 1, status: 'held',
  expires_at: '2027-03-01T10:30:00.000Z', is_group_booking: false, departure_id: null, reservation_id: null, ...extra,
});
const vazia = (hora, capacity, extra = {}) => ({
  date: DIA, start_time: hora, departure_id: null, capacity, status: 'open', capacity_custom: false, pickup_mode: 'shared',
  booked: 0, held: 0, private: false, blocked: false, ...extra,
});

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(`${HOJE}T10:00:00Z`), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'queueMicrotask'] });
  jest.clearAllMocks();
  bd.repor({
    units: [unidade(), unidade({ id: 'u9', operator_id: 'op2' })],
    departures: [], reservations: [], ota_reservation_holds: [], blocked_dates: [],
  });
});
afterEach(() => jest.useRealTimers());

const OP = { operator: { id: 'op1' } };
const ler = (query, quem = OP) => chamar(listar, { ...quem, query: { unit_id: 'u1', from: DIA, to: DIA, ...query } });
const patch = (body, quem = OP) => chamar(mudar, { ...quem, body: { unit_id: 'u1', date: DIA, start_time: '09:00', ...body } });
const t = () => bd.tabelas;

describe('GET /departures', () => {
  it('uma linha por dia e horario, por ordem, com ou sem saida criada', async () => {
    t().departures.push(saida('d1', { capacity: 7, status: 'closed', capacity_custom: true, pickup_mode: 'quota' }));
    const r = await ler({ to: '2027-03-11' });
    expect(r.status).toBe(200);
    expect(r.corpo.data).toEqual([
      vazia('09:00', 7, { departure_id: 'd1', status: 'closed', capacity_custom: true, pickup_mode: 'quota' }),
      vazia('14:00', 4),
      vazia('09:00', 10, { date: '2027-03-11' }),
      vazia('14:00', 4, { date: '2027-03-11' }),
    ]);
    expect(bd.escritas).toEqual([]);
  });

  it('booked soma as reservas activas do dia e hora, ligadas ou nao', async () => {
    t().departures.push(saida('d1'));
    t().reservations.push(
      reserva('r1', { departure_id: 'd1' }), reserva('r2', { guests: 3, status: 'pending' }), reserva('r3', { guests: 1, status: 'checked_in' }),
      reserva('r4', { status: 'cancelled' }), reserva('r5', { status: 'checked_out' }), reserva('r6', { start_time: '14:00:00', guests: 4 }),
      reserva('r7', { check_in: '2027-03-11' }), reserva('r8', { unit_id: 'u9', operator_id: 'op2' }), reserva('r9', { start_time: null }),
    );
    expect((await ler()).corpo.data.map((s) => [s.start_time, s.booked])).toEqual([['09:00', 6], ['14:00', 4]]);
  });

  it('held soma os retidos validos da GYG e nao conta o que ja deu uma reserva', async () => {
    t().ota_reservation_holds.push(
      retido('h1', { participants: 2 }), retido('h2', { expires_at: '2027-03-01T09:59:00.000Z' }), retido('h3', { status: 'cancelled' }),
      retido('h4', { participants: 4 }), retido('h5', { participants: 1, reservation_id: 'r5' }), retido('h6', { participants: 1 }),
    );
    t().reservations.push(
      reserva('r4', { guests: 4, ota_hold_id: 'h4' }), reserva('r5', { guests: 1 }), reserva('r6', { guests: 1, ota_hold_id: 'h6', status: 'cancelled' }),
    );
    expect((await ler()).corpo.data[0]).toMatchObject({ booked: 5, held: 3 });
  });

  it('private quando uma reserva ou um retido privado ocupa a saida; blocked em dia bloqueado', async () => {
    t().reservations.push(reserva('r1', { is_group_booking: true }));
    t().ota_reservation_holds.push(retido('h1', { start_time: '14:00', is_group_booking: true, participants: 3 }));
    t().blocked_dates.push({ id: 'b1', unit_id: 'u1', date: '2027-03-11' }, { id: 'b2', unit_id: 'u9', date: DIA });
    const { data } = (await ler({ to: '2027-03-11' })).corpo;
    expect(data.map((s) => [s.date, s.start_time, s.private, s.blocked, s.booked, s.held])).toEqual([
      [DIA, '09:00', true, false, 2, 0], [DIA, '14:00', true, false, 0, 3],
      ['2027-03-11', '09:00', false, true, 0, 0], ['2027-03-11', '14:00', false, true, 0, 0],
    ]);
  });

  it('inclui as saidas cuja hora ja nao esta na ficha', async () => {
    t().departures.push(saida('d1', { start_time: '11:30:00', capacity: 6 }));
    t().reservations.push(reserva('r1', { start_time: '11:30:00', departure_id: 'd1' }));
    const { data } = (await ler()).corpo;
    expect(data.map((s) => s.start_time)).toEqual(['09:00', '11:30', '14:00']);
    expect(data[1]).toEqual(vazia('11:30', 6, { departure_id: 'd1', booked: 2 }));
  });

  it('responde com as saidas desligadas e com as reservas que ja tinha', async () => {
    t().units[0].uses_departures = false;
    t().departures.push(saida('d1'));
    t().reservations.push(reserva('r1', { departure_id: 'd1' }));
    expect((await ler()).corpo.data[0]).toMatchObject({ departure_id: 'd1', booked: 2 });
  });

  it('conta todas as reservas quando ha mais de 1000 no intervalo', async () => {
    for (let i = 0; i < 1003; i += 1) t().reservations.push(reserva(`r${String(i).padStart(4, '0')}`, { guests: 1 }));
    expect((await ler()).corpo.data[0].booked).toBe(1003);
  });

  it.each([
    ['unit_id vazio', { unit_id: '' }, 'MISSING_FIELDS'], ['sem from', { from: undefined }, 'INVALID_DATES'], ['sem to', { to: '' }, 'INVALID_DATES'],
    ['data que nao existe', { from: '2027-02-30' }, 'INVALID_DATES'], ['ao contrario', { from: '2027-03-11' }, 'INVALID_DATES'],
    ['63 dias', { from: '2027-03-01', to: '2027-05-02' }, 'INVALID_RANGE'], ['unit_id repetido', { unit_id: ['u1', 'u1'] }, 'MISSING_FIELDS'],
  ])('%s da 400', async (_n, query, code) => {
    expect(await ler(query)).toMatchObject({ status: 400, corpo: { code, error: expect.any(String) } });
  });

  it('62 dias sao aceites', async () => {
    expect((await ler({ from: '2027-03-01', to: '2027-05-01' })).corpo.data).toHaveLength(124);
  });

  it('colaborador le as saidas do seu operador; as de outro dao 404', async () => {
    expect((await ler({}, { staff: { operator_id: 'op1' } })).status).toBe(200);
    expect(await ler({ unit_id: 'u9' }, { staff: { operator_id: 'op1' } })).toMatchObject({ status: 404, corpo: { code: 'NOT_FOUND' } });
    expect((await ler({ unit_id: 'u9' })).status).toBe(404);
    bd.gancho = ({ tabela }) => (tabela === 'units' ? { code: '22P02', message: 'invalid uuid' } : null);
    expect((await ler({ unit_id: 'lixo' })).status).toBe(404);
  });

  it.each(['units', 'departures', 'reservations', 'ota_reservation_holds', 'blocked_dates'])('um erro a ler %s nunca passa por lugares livres', async (tabela) => {
    bd.gancho = (p) => (p.tabela === tabela ? { message: 'sem ligacao' } : null);
    expect((await ler()).lancou).toBeDefined();
  });
});

describe('GET /departures sem unit_id', () => {
  const todas = (query, quem) => ler({ unit_id: undefined, ...query }, quem);

  it('devolve as linhas gravadas de todas as actividades do operador que usam saidas, por ordem', async () => {
    t().units.push(unidade({ id: 'u2' }), unidade({ id: 'u3', uses_departures: false }));
    t().departures.push(
      saida('d1', { date: '2027-03-11' }), saida('d2', { unit_id: 'u2', start_time: '14:00:00', capacity: 4, status: 'closed' }),
      saida('d3'), saida('d4', { unit_id: 'u3' }), saida('d5', { unit_id: 'u9', operator_id: 'op2' }),
      saida('d6', { date: '2027-03-12' }), saida('d7', { date: '2027-03-09' }),
    );
    const esperado = [
      { unit_id: 'u1', date: DIA, start_time: '09:00', capacity: 10, status: 'open' },
      { unit_id: 'u2', date: DIA, start_time: '14:00', capacity: 4, status: 'closed' },
      { unit_id: 'u1', date: '2027-03-11', start_time: '09:00', capacity: 10, status: 'open' },
    ];
    const r = await todas({ to: '2027-03-11' });
    expect(r.status).toBe(200);
    expect(r.corpo.data).toEqual(esperado);
    expect((await todas({ to: '2027-03-11' }, { staff: { operator_id: 'op1' } })).corpo.data).toEqual(esperado);
    expect(bd.escritas).toEqual([]);
  });

  it('operador sem actividades com saidas: lista vazia', async () => {
    t().units[0].uses_departures = false;
    t().departures.push(saida('d1'));
    expect((await todas()).corpo.data).toEqual([]);
  });

  it('le mais de 1000 linhas', async () => {
    for (let i = 0; i < 1003; i += 1) {
      t().departures.push(saida(`d${String(i).padStart(4, '0')}`, { start_time: `${String(i % 24).padStart(2, '0')}:${String(Math.floor(i / 24)).padStart(2, '0')}:00` }));
    }
    expect((await todas()).corpo.data).toHaveLength(1003);
  });

  it('as mesmas recusas nas datas', async () => {
    expect(await todas({ from: undefined })).toMatchObject({ status: 400, corpo: { code: 'INVALID_DATES' } });
    expect(await todas({ from: '2027-03-01', to: '2027-05-02' })).toMatchObject({ status: 400, corpo: { code: 'INVALID_RANGE' } });
    expect((await todas({ from: '2027-03-01', to: '2027-05-01' })).status).toBe(200);
  });

  it.each(['units', 'departures'])('um erro a ler %s nao passa por lista vazia', async (tabela) => {
    bd.gancho = (p) => (p.tabela === tabela ? { message: 'sem ligacao' } : null);
    expect((await todas()).lancou).toMatchObject({ message: 'sem ligacao' });
  });
});

describe('PATCH /departures', () => {
  it('fechar cria a saida que faltava com a capacidade do horario e avisa a GYG', async () => {
    const r = await patch({ status: 'closed' });
    expect(r.status).toBe(200);
    expect(t().departures).toHaveLength(1);
    expect(t().departures[0]).toMatchObject({ operator_id: 'op1', unit_id: 'u1', date: DIA, start_time: '09:00', capacity: 10, status: 'closed', capacity_custom: false });
    expect(r.corpo.data).toEqual(vazia('09:00', 10, { departure_id: t().departures[0].id, status: 'closed' }));
    expect(avisarGyg).toHaveBeenCalledWith('u1');
  });

  it('mudar a capacidade grava capacity_custom e devolve a linha com os lugares', async () => {
    t().departures.push(saida('d1'));
    t().reservations.push(reserva('r1', { guests: 6, departure_id: 'd1' }));
    const r = await patch({ capacity: 6, start_time: '09:00:00' });
    expect(r.corpo.data).toEqual(vazia('09:00', 6, { departure_id: 'd1', capacity_custom: true, booked: 6 }));
    expect(t().departures).toHaveLength(1);
  });

  it('capacidade abaixo dos lugares da 409, contados pelo gatilho ou nas reservas por ligar', async () => {
    t().departures.push(saida('d1'));
    bd.gancho = ({ tabela, accao }) => (tabela === 'departures' && accao === 'mudar' ? { code: 'P0001', message: 'CAPACITY_BELOW_BOOKED' } : null);
    const recusa = { status: 409, corpo: { code: 'CAPACITY_BELOW_BOOKED', error: expect.any(String), message_en: expect.any(String) } };
    expect(await patch({ capacity: 3 })).toMatchObject(recusa);
    bd.gancho = null;
    t().reservations.push(reserva('r1', { guests: 4 }));
    expect(await patch({ capacity: 3 })).toMatchObject(recusa);
    expect(t().departures[0].capacity).toBe(10);
    expect(avisarGyg).not.toHaveBeenCalled();
    expect((await patch({ capacity: 4 })).status).toBe(200);
  });

  it('baixar conta reservas e retidos por ligar, sem contar duas vezes o retido que ja deu reserva', async () => {
    t().departures.push(saida('d1'));
    t().reservations.push(reserva('r1', { guests: 3, ota_hold_id: 'h1' }));
    t().ota_reservation_holds.push(retido('h1', { participants: 3 }), retido('h2', { participants: 2 }));
    expect(await patch({ capacity: 4 })).toMatchObject({ status: 409, corpo: { code: 'CAPACITY_BELOW_BOOKED' } });
    expect(t().departures[0].capacity).toBe(10);
    expect((await patch({ capacity: 5 })).corpo.data).toMatchObject({ capacity: 5, booked: 3, held: 2 });
  });

  it('subir a capacidade passa mesmo com mais pessoas do que lugares', async () => {
    t().departures.push(saida('d1', { capacity: 4 }));
    t().reservations.push(reserva('r1', { guests: 8 }));
    expect((await patch({ capacity: 6 })).corpo.data).toMatchObject({ capacity: 6, booked: 8 });
  });

  it('saida existente cuja hora ja nao esta na ficha pode ser mudada; hora sem saida da 400', async () => {
    t().departures.push(saida('d1', { start_time: '11:30:00' }));
    expect((await patch({ start_time: '11:30', status: 'closed' })).corpo.data).toMatchObject({ departure_id: 'd1', status: 'closed' });
    expect(await patch({ start_time: '12:00', status: 'closed' })).toMatchObject({ status: 400, corpo: { code: 'INVALID_TIME_SLOT' } });
    expect(t().departures).toHaveLength(1);
  });

  it('nunca mexe numa saida cancelada, nem que seja cancelada entretanto', async () => {
    t().departures.push(saida('d1', { status: 'cancelled' }));
    expect(await patch({ status: 'open' })).toMatchObject({ status: 409, corpo: { code: 'DEPARTURE_CLOSED' } });
    t().departures[0].status = 'open';
    bd.gancho = ({ tabela }) => { if (tabela === 'reservations') t().departures[0].status = 'cancelled'; return null; }; // entre a leitura e a escrita
    expect(await patch({ capacity: 6 })).toMatchObject({ status: 409, corpo: { code: 'DEPARTURE_CLOSED' } });
    expect(t().departures[0]).toMatchObject({ status: 'cancelled', capacity: 10 });
    expect(avisarGyg).not.toHaveBeenCalled();
  });

  it('actividade com as saidas desligadas da 400 DEPARTURES_OFF', async () => {
    t().units[0].uses_departures = false;
    expect(await patch({ status: 'closed' })).toMatchObject({ status: 400, corpo: { code: 'DEPARTURES_OFF' } });
    expect(t().departures).toEqual([]);
  });

  it.each([
    ['nada para mudar', {}, 'MISSING_FIELDS'], ['sem unit_id', { unit_id: undefined, status: 'open' }, 'MISSING_FIELDS'],
    ['dia passado', { date: '2027-02-28', status: 'closed' }, 'DATE_IN_PAST'], ['data invalida', { date: '2027-13-01', status: 'closed' }, 'INVALID_DATES'],
    ['hora invalida', { start_time: '9h', status: 'closed' }, 'INVALID_TIME_SLOT'], ['estado cancelled', { status: 'cancelled' }, 'INVALID_STATUS'],
    ['capacidade 0', { capacity: 0 }, 'INVALID_CAPACITY'], ['capacidade 2.5', { capacity: 2.5 }, 'INVALID_CAPACITY'],
    ['capacidade vazia', { capacity: '' }, 'INVALID_CAPACITY'], ['capacidade null', { capacity: null }, 'INVALID_CAPACITY'], ['capacidade true', { capacity: true }, 'INVALID_CAPACITY'],
  ])('%s da 400 e nao grava nada', async (_n, body, code) => {
    expect(await patch(body)).toMatchObject({ status: 400, corpo: { code, error: expect.any(String) } });
    expect(bd.escritas).toEqual([]);
    expect(avisarGyg).not.toHaveBeenCalled();
  });

  it('o dia de hoje em Cabo Verde e aceite, mesmo quando em UTC ja e amanha', async () => {
    jest.setSystemTime(new Date('2027-03-02T00:30:00Z'));
    expect((await patch({ date: HOJE, status: 'closed' })).status).toBe(200);
  });

  it('isolamento: actividade de outro operador da 404 e colaborador 403', async () => {
    t().departures.push(saida('d9', { operator_id: 'op2', unit_id: 'u9' }));
    expect(await patch({ unit_id: 'u9', status: 'closed' })).toMatchObject({ status: 404, corpo: { code: 'NOT_FOUND' } });
    expect(await patch({ status: 'closed' }, { staff: { operator_id: 'op1' } })).toMatchObject({ status: 403, corpo: { code: 'OPERATOR_ONLY' } });
    expect(bd.escritas).toEqual([]);
  });

  describe('reservas que ficaram por ligar', () => {
    const ligacao = (tabela, id) => t()[tabela].find((r) => r.id === id).departure_id;

    it('reabrir a saida liga as desse dia e hora, e so essas', async () => {
      t().departures.push(saida('d1', { status: 'closed' }));
      t().reservations.push(
        reserva('r1'), reserva('tarde', { start_time: '14:00:00' }), reserva('outro-dia', { check_in: '2027-03-11' }), reserva('cancelada', { status: 'cancelled' }),
        reserva('alheia', { unit_id: 'u9', operator_id: 'op2' }),
      );
      t().ota_reservation_holds.push(retido('h1'), retido('h-tarde', { start_time: '14:00:00' }));
      const r = await patch({ status: 'open' });
      expect(r.corpo).toEqual({
        data: vazia('09:00', 10, { departure_id: 'd1', booked: 2, held: 1 }), warnings: [], message: expect.any(String),
      });
      expect(ligacao('reservations', 'r1')).toBe('d1');
      expect(ligacao('ota_reservation_holds', 'h1')).toBe('d1');
      ['tarde', 'outro-dia', 'cancelada', 'alheia'].forEach((id) => expect(ligacao('reservations', id)).toBeNull());
      expect(ligacao('ota_reservation_holds', 'h-tarde')).toBeNull();
      expect(t().departures).toHaveLength(1);
    });

    it('a que continua sem caber fica por ligar e vem em warnings', async () => {
      t().departures.push(saida('d1', { capacity: 2 }));
      t().reservations.push(reserva('cabe', { created_at: '2027-02-01T10:00:00Z' }), reserva('grande', { guests: 9, created_at: '2027-02-02T10:00:00Z' }));
      bd.gancho = ({ tabela, accao, linhas }) => (tabela === 'reservations' && accao === 'mudar' && linhas[0]?.id === 'grande' ? { code: 'P0001', message: 'DEPARTURE_FULL' } : null);
      const r = await patch({ capacity: 6 });
      expect(r.status).toBe(200);
      expect(r.corpo.warnings).toEqual([{ reservation_id: 'grande', date: DIA, start_time: '09:00', code: 'DEPARTURE_FULL' }]);
      expect(r.corpo.data).toMatchObject({ capacity: 6, booked: 11 });
      expect(ligacao('reservations', 'cabe')).toBe('d1');
      expect(ligacao('reservations', 'grande')).toBeNull();
    });

    it('uma saida que fica fechada nao liga nada', async () => {
      t().departures.push(saida('d1'));
      t().reservations.push(reserva('r1'));
      expect((await patch({ status: 'closed' })).corpo.warnings).toEqual([]);
      expect((await patch({ capacity: 12 })).corpo.warnings).toEqual([]);
      expect(ligacao('reservations', 'r1')).toBeNull();
    });

    it('saida cuja hora ja nao esta na ficha: liga a essa saida', async () => {
      t().departures.push(saida('d1', { start_time: '11:30:00', status: 'closed' }));
      t().reservations.push(reserva('r1', { start_time: '11:30:00' }));
      expect((await patch({ start_time: '11:30', status: 'open' })).corpo.warnings).toEqual([]);
      expect(ligacao('reservations', 'r1')).toBe('d1');
    });

    it('um erro a ligar e lancado, e a GYG e avisada da saida que ja mudou', async () => {
      t().departures.push(saida('d1', { status: 'closed' }));
      t().reservations.push(reserva('r1'));
      bd.gancho = ({ tabela, accao }) => (tabela === 'reservations' && accao === 'mudar' ? { code: '08006', message: 'sem ligacao' } : null);
      expect((await patch({ status: 'open' })).lancou).toMatchObject({ code: '08006' });
      expect(avisarGyg).toHaveBeenCalledWith('u1');
      bd.gancho = null;
      expect((await patch({ status: 'open' })).status).toBe(200);
      expect(ligacao('reservations', 'r1')).toBe('d1');
    });
  });

  it('outro erro da BD segue para o tratamento geral', async () => {
    bd.gancho = ({ accao }) => (accao === 'mudar' ? { code: '08006', message: 'sem ligacao' } : null);
    expect((await patch({ status: 'closed' })).lancou).toMatchObject({ code: '08006' });
    expect(avisarGyg).not.toHaveBeenCalled();
  });
});
