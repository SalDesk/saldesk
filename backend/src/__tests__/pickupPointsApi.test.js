/* Locais de recolha: /pickup-points, /units/:id/pickups e /units/:id/pickups-availability.
   Helpers reais sobre a base de dados em memoria (apoio/bdMemoria). */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../config/supabase', () => {
  const bd = require('./apoio/bdMemoria').criarBd();
  return { supabaseAdmin: bd.supabaseAdmin, bd };
});

const { bd } = require('../config/supabase');
const { chamar } = require('./apoio/bdMemoria');
const pontos = require('../controllers/pickupPointsController');

const DIA = '2027-03-10';
const unidade = (extra = {}) => ({
  id: 'u1', operator_id: 'op1', name: 'Volta à ilha', capacity: 10, base_price: 40, status: 'active', uses_departures: true, pickup_mode: 'shared',
  description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 10 }] }), ...extra,
});
const ponto = (id, extra = {}) => ({
  id, operator_id: 'op1', name_pt: `Hotel ${id}`, name_en: null, address: 'Santa Maria', lat: null, lng: null, active: true, ...extra,
});
const ligado = (id, extra = {}) => ({
  id: `up-${id}`, operator_id: 'op1', unit_id: 'u1', pickup_point_id: id, minutes_before: 30, price: 5, quota: null, active: true, sort: 0, ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  bd.repor({
    units: [unidade(), unidade({ id: 'u9', operator_id: 'op2' })],
    pickup_points: [ponto('A'), ponto('B'), ponto('Z', { operator_id: 'op2' })],
    unit_pickups: [], departures: [], reservations: [],
  });
});

const OP = { operator: { id: 'op1' } };
const STAFF = { staff: { operator_id: 'op1' } };
const t = () => bd.tabelas;
const deA = (id) => t().pickup_points.find((p) => p.id === id);

describe('/pickup-points', () => {
  it('lista os locais do operador, activos ou nao, por nome; o colaborador tambem le', async () => {
    deA('A').name_pt = 'Riu';
    deA('B').active = false;
    const r = await chamar(pontos.listar, OP);
    expect(r.corpo.data).toEqual([
      { id: 'B', name_pt: 'Hotel B', name_en: null, address: 'Santa Maria', lat: null, lng: null, active: false, units: [] },
      { id: 'A', name_pt: 'Riu', name_en: null, address: 'Santa Maria', lat: null, lng: null, active: true, units: [] },
    ]);
    expect((await chamar(pontos.listar, STAFF)).corpo.data).toHaveLength(2);
  });

  it('cada local diz as actividades do operador que o usam, com a ligacao activa ou nao', async () => {
    t().units.push(unidade({ id: 'u2', name: 'Buggy' }));
    t().unit_pickups.push(
      ligado('A'), ligado('A', { id: 'up-A2', unit_id: 'u2', active: false }),
      ligado('Z', { id: 'up-Z', unit_id: 'u9', operator_id: 'op2' }), ligado('B', { id: 'up-B9', unit_id: 'u9', operator_id: 'op2' }),
    );
    for (const quem of [OP, STAFF]) {
      const { data } = (await chamar(pontos.listar, quem)).corpo;
      expect(data.map((p) => [p.id, p.units])).toEqual([['A', [{ id: 'u2', name: 'Buggy' }, { id: 'u1', name: 'Volta à ilha' }]], ['B', []]]);
    }
  });

  it.each(['pickup_points', 'unit_pickups'])('um erro a ler %s responde com o erro', async (tabela) => {
    bd.gancho = (p) => (p.tabela === tabela ? { message: 'sem ligacao' } : null);
    expect((await chamar(pontos.listar, OP)).lancou).toMatchObject({ message: 'sem ligacao' });
  });

  it('cria com os espacos limpos e o operador da sessao, nunca o do pedido', async () => {
    const r = await chamar(pontos.criar, { ...OP, body: { name_pt: '  Hotel Morabeza ', name_en: '', address: ' Rua 1 ', lat: '16.6', lng: -22.9, operator_id: 'op2', id: 'x' } });
    expect(r.status).toBe(201);
    expect(r.corpo.data).toEqual({ id: 'pickup_points-1', name_pt: 'Hotel Morabeza', name_en: null, address: 'Rua 1', lat: 16.6, lng: -22.9, active: true });
    expect(deA('pickup_points-1').operator_id).toBe('op1');
  });

  it.each([
    ['sem nome', {}, 'MISSING_FIELDS'], ['nome vazio', { name_pt: '  ' }, 'MISSING_FIELDS'], ['nome que nao e texto', { name_pt: 5 }, 'MISSING_FIELDS'],
    ['nome longo', { name_pt: 'x'.repeat(121) }, 'NAME_TOO_LONG'], ['nome EN longo', { name_pt: 'A', name_en: 'x'.repeat(121) }, 'NAME_TOO_LONG'],
    ['morada longa', { name_pt: 'A', address: 'x'.repeat(301) }, 'INVALID_VALUE'], ['active que nao e booleano', { name_pt: 'A', active: 'sim' }, 'INVALID_VALUE'],
    ['latitude', { name_pt: 'A', lat: 91 }, 'INVALID_COORDINATES'], ['longitude', { name_pt: 'A', lng: 'x' }, 'INVALID_COORDINATES'],
  ])('criar com %s da 400', async (_n, body, code) => {
    expect(await chamar(pontos.criar, { ...OP, body })).toMatchObject({ status: 400, corpo: { code, error: expect.any(String) } });
    expect(bd.escritas).toEqual([]);
  });

  it('editar muda so os campos enviados', async () => {
    const r = await chamar(pontos.actualizar, { ...OP, params: { id: 'A' }, body: { active: false, operator_id: 'op2' } });
    expect(r.corpo.data).toMatchObject({ id: 'A', name_pt: 'Hotel A', address: 'Santa Maria', active: false });
    expect(deA('A').operator_id).toBe('op1');
    expect(await chamar(pontos.actualizar, { ...OP, params: { id: 'A' }, body: { name_pt: ' ' } })).toMatchObject({ status: 400, corpo: { code: 'MISSING_FIELDS' } });
    expect(await chamar(pontos.actualizar, { ...OP, params: { id: 'A' }, body: {} })).toMatchObject({ status: 400, corpo: { code: 'MISSING_FIELDS' } });
  });

  const apagar = (id, quem = OP) => chamar(pontos.eliminar, { ...quem, params: { id } });

  it('apagar um local sem uso apaga-o', async () => {
    expect((await apagar('A')).corpo.data).toEqual({ deactivated: false });
    expect(deA('A')).toBeUndefined();
  });

  it('apagar um local ligado a uma actividade ou presente numa reserva so o desactiva', async () => {
    t().unit_pickups.push(ligado('A', { active: false }));
    t().reservations.push({ id: 'r1', operator_id: 'op1', pickup_point_id: 'B', status: 'cancelled' });
    expect((await apagar('A')).corpo.data).toEqual({ deactivated: true });
    expect((await apagar('B')).corpo.data).toEqual({ deactivated: true });
    expect([deA('A').active, deA('B').active]).toEqual([false, false]);
  });

  it('ligado entre a verificacao e o apagar (23503): desactiva', async () => {
    bd.gancho = ({ accao }) => (accao === 'apagar' ? { code: '23503', message: 'fk' } : null);
    expect((await apagar('A')).corpo.data).toEqual({ deactivated: true });
    expect(deA('A').active).toBe(false);
  });

  it('um erro a verificar o uso nunca apaga', async () => {
    for (const tabela of ['unit_pickups', 'reservations']) {
      bd.gancho = (p) => (p.tabela === tabela ? { message: 'sem ligacao' } : null);
      expect((await apagar('A')).lancou).toBeDefined();
    }
    expect(deA('A').active).toBe(true);
  });

  it('isolamento: local de outro operador da 404; colaborador nao escreve', async () => {
    expect((await apagar('Z')).status).toBe(404);
    expect((await chamar(pontos.actualizar, { ...OP, params: { id: 'Z' }, body: { name_pt: 'Meu' } })).status).toBe(404);
    for (const [fn, pedido] of [[pontos.criar, { body: { name_pt: 'A' } }], [pontos.actualizar, { params: { id: 'A' }, body: { name_pt: 'X' } }], [pontos.eliminar, { params: { id: 'A' } }]]) {
      expect(await chamar(fn, { ...STAFF, ...pedido })).toMatchObject({ status: 403, corpo: { code: 'OPERATOR_ONLY' } });
    }
    expect(bd.escritas).toEqual([]);
  });
});

describe('/units/:id/pickups', () => {
  const ler = (id = 'u1', quem = OP) => chamar(pontos.listarDaActividade, { ...quem, params: { id } });
  const gravar = (body, id = 'u1', quem = OP) => chamar(pontos.substituirDaActividade, { ...quem, params: { id }, body });
  const item = (id, extra = {}) => ({ pickup_point_id: id, minutes_before: 30, price: 5, quota: null, active: true, sort: 0, ...extra });

  it('lista a configuracao com os dados do local, tambem os desligados', async () => {
    t().unit_pickups.push(ligado('A', { sort: 2 }), ligado('B', { sort: 1, active: false, quota: 3 }));
    deA('A').active = false;
    const linhas = [
      { pickup_point_id: 'B', name_pt: 'Hotel B', name_en: null, address: 'Santa Maria', point_active: true, minutes_before: 30, price: 5, quota: 3, active: false, sort: 1 },
      { pickup_point_id: 'A', name_pt: 'Hotel A', name_en: null, address: 'Santa Maria', point_active: false, minutes_before: 30, price: 5, quota: null, active: true, sort: 2 },
    ];
    expect((await ler()).corpo.data).toEqual(linhas);
    expect((await ler('u1', STAFF)).corpo.data).toEqual(linhas);
  });

  it('substitui a lista: grava os enviados antes de tirar os que faltam', async () => {
    t().unit_pickups.push(ligado('A'));
    const r = await gravar([{ pickup_point_id: 'B' }]);
    expect(r.status).toBe(200);
    expect(r.corpo.data).toEqual([{ pickup_point_id: 'B', name_pt: 'Hotel B', name_en: null, address: 'Santa Maria', point_active: true, minutes_before: 0, price: 0, quota: null, active: true, sort: 0 }]);
    expect(bd.escritas.map((e) => e.accao)).toEqual(['upsert', 'apagar']);
    expect(t().unit_pickups.map((p) => [p.operator_id, p.unit_id, p.pickup_point_id])).toEqual([['op1', 'u1', 'B']]);
  });

  it('actualiza a linha que ja existe, sem a duplicar, e a ordem vem da lista quando nao ha sort', async () => {
    t().unit_pickups.push(ligado('A'));
    const r = await gravar([item('B', { sort: undefined }), item('A', { sort: undefined, price: '7.50', quota: '4', minutes_before: 720 })]);
    expect(r.corpo.data.map((p) => [p.pickup_point_id, p.sort, p.price, p.quota, p.minutes_before])).toEqual([['B', 0, 5, null, 30], ['A', 1, 7.5, 4, 720]]);
    expect(t().unit_pickups).toHaveLength(2);
    expect(t().unit_pickups[0].id).toBe('up-A');
  });

  it('se gravar falhar, a lista antiga fica como estava', async () => {
    t().unit_pickups.push(ligado('A'));
    bd.gancho = ({ accao }) => (accao === 'upsert' ? { message: 'sem ligacao' } : null);
    expect((await gravar([item('B')])).lancou).toBeDefined();
    expect(t().unit_pickups.map((p) => p.pickup_point_id)).toEqual(['A']);
    bd.gancho = ({ accao }) => (accao === 'upsert' ? { code: '23503', message: 'fk' } : null); // local apagado entretanto
    expect(await gravar([item('B')])).toMatchObject({ status: 400, corpo: { code: 'INVALID_PICKUP' } });
  });

  it('lista vazia tira todos os locais desta actividade e so desta', async () => {
    t().unit_pickups.push(ligado('A'), ligado('B', { unit_id: 'u2' }));
    t().reservations.push({ id: 'r1', operator_id: 'op1', unit_id: 'u1', pickup_point_id: 'A', pickup_name: 'Hotel A', pickup_total: 10 });
    expect((await gravar([])).corpo.data).toEqual([]);
    expect(t().unit_pickups.map((p) => p.unit_id)).toEqual(['u2']);
    expect(t().reservations[0]).toMatchObject({ pickup_point_id: 'A', pickup_total: 10 });
  });

  it.each([
    ['corpo que nao e lista', { pickups: [] }, 'INVALID_VALUE'], ['item que nao e objecto', [null], 'INVALID_PICKUP'], ['sem local', [{}], 'INVALID_PICKUP'],
    ['local que nao existe', [item('A'), item('X')], 'INVALID_PICKUP'], ['local de outro operador', [item('A'), item('Z')], 'INVALID_PICKUP'],
    ['local repetido', [item('A'), item('A')], 'PICKUP_REPEATED'],
    ['minutos negativos', [item('A', { minutes_before: -1 })], 'INVALID_PICKUP_MINUTES'], ['minutos 721', [item('A', { minutes_before: 721 })], 'INVALID_PICKUP_MINUTES'],
    ['minutos 7.5', [item('A', { minutes_before: 7.5 })], 'INVALID_PICKUP_MINUTES'], ['minutos vazios', [item('A', { minutes_before: '' })], 'INVALID_PICKUP_MINUTES'],
    ['preco negativo', [item('A', { price: -1 })], 'INVALID_PRICE'], ['preco com 3 decimais', [item('A', { price: 1.005 })], 'INVALID_PRICE'],
    ['preco texto', [item('A', { price: 'dez' })], 'INVALID_PRICE'], ['preco vazio', [item('A', { price: '' })], 'INVALID_PRICE'],
    ['quota 0', [item('A', { quota: 0 })], 'INVALID_PICKUP_QUOTA'], ['quota 1.5', [item('A', { quota: 1.5 })], 'INVALID_PICKUP_QUOTA'],
    ['active texto', [item('A', { active: 'sim' })], 'INVALID_VALUE'], ['sort texto', [item('A', { sort: 'x' })], 'INVALID_VALUE'],
  ])('%s: 400 e nada muda', async (_n, body, code) => {
    t().unit_pickups.push(ligado('B'));
    expect(await gravar(body)).toMatchObject({ status: 400, corpo: { code, error: expect.any(String) } });
    expect(bd.escritas).toEqual([]);
  });

  describe('ligar as reservas depois de gravar', () => {
    const FUTURO = '2099-03-10';
    const reserva = (id, extra = {}) => ({
      id, operator_id: 'op1', unit_id: 'u1', check_in: FUTURO, start_time: '09:00:00', guests: 2, status: 'confirmed', is_group_booking: false,
      departure_id: null, ota_hold_id: null, pickup_point_id: 'A', created_at: '2026-01-01T10:00:00Z', ...extra,
    });
    const saidaDe = (id) => t().reservations.find((r) => r.id === id).departure_id;

    it('com saidas: liga o que ja cabe, com a lista ja gravada, e devolve o resto em warnings', async () => {
      t().reservations.push(reserva('r1'), reserva('r2', { created_at: '2026-01-02T10:00:00Z' }), reserva('passada', { check_in: '2020-01-01' }));
      let quotaAoLigar;
      bd.gancho = ({ tabela, accao, linhas }) => {
        if (tabela !== 'reservations' || accao !== 'mudar') return null;
        quotaAoLigar = t().unit_pickups[0].quota;
        return linhas.some((l) => l.id === 'r2') ? { code: 'P0001', message: 'PICKUP_FULL' } : null;
      };
      const r = await gravar([item('A', { quota: 3 })]);
      expect(r).toMatchObject({ status: 200, corpo: { data: [{ pickup_point_id: 'A', quota: 3 }] } });
      expect(r.corpo.warnings).toEqual([{ reservation_id: 'r2', date: FUTURO, start_time: '09:00', code: 'PICKUP_FULL' }]);
      expect(quotaAoLigar).toBe(3);
      expect(saidaDe('r1')).toBeTruthy();
      expect([saidaDe('r2'), saidaDe('passada')]).toEqual([null, null]);
    });

    it('nada por ligar, ou saidas desligadas: warnings vazio e nenhuma reserva mexida', async () => {
      expect((await gravar([item('A')])).corpo.warnings).toEqual([]);
      t().units[0].uses_departures = false;
      t().reservations.push(reserva('r1'));
      expect((await gravar([item('A')])).corpo.warnings).toEqual([]);
      expect(saidaDe('r1')).toBeNull();
      expect(t().departures).toEqual([]);
    });

    it('se ligar falhar, o erro segue e a lista fica gravada; repetir acaba o que faltava', async () => {
      t().reservations.push(reserva('r1'));
      bd.gancho = ({ tabela, accao }) => (tabela === 'reservations' && accao === 'mudar' ? { message: 'sem ligacao' } : null);
      expect((await gravar([item('A')])).lancou).toBeDefined();
      expect(t().unit_pickups.map((p) => p.pickup_point_id)).toEqual(['A']);
      bd.gancho = null;
      expect((await gravar([item('A')])).corpo.warnings).toEqual([]);
      expect(saidaDe('r1')).toBeTruthy();
    });

    it('um pedido recusado nao liga nada', async () => {
      t().reservations.push(reserva('r1'));
      expect((await gravar([item('A', { quota: 0 })])).status).toBe(400);
      expect(saidaDe('r1')).toBeNull();
    });
  });

  it('precos com 2 decimais que a virgula flutuante nao guarda certos sao aceites', async () => {
    for (const price of [0.07, 1.15, 4.35, 19.99, 1005.1]) expect((await gravar([item('A', { price })])).status).toBe(200);
  });

  it('isolamento: actividade de outro operador da 404; colaborador nao escreve', async () => {
    expect((await ler('u9')).status).toBe(404);
    expect((await gravar([item('A')], 'u9')).status).toBe(404);
    expect(await gravar([item('A')], 'u1', STAFF)).toMatchObject({ status: 403, corpo: { code: 'OPERATOR_ONLY' } });
    expect(bd.escritas).toEqual([]);
  });
});

describe('/units/:id/pickups-availability', () => {
  const ler = (query, id = 'u1', quem = OP) => chamar(pontos.disponiveis, { ...quem, params: { id }, query });

  it('o mesmo formato da pagina publica, com os lugares que restam na quota', async () => {
    t().units[0].pickup_mode = 'quota';
    t().unit_pickups.push(ligado('A', { quota: 4 }), ligado('B', { active: false }));
    t().departures.push({ id: 'd1', operator_id: 'op1', unit_id: 'u1', date: DIA, start_time: '09:00:00', capacity: 10, status: 'open', pickup_mode: 'quota' });
    t().reservations.push({ id: 'r1', departure_id: 'd1', pickup_point_id: 'A', guests: 3, status: 'confirmed' });
    const linha = { pickup_point_id: 'A', name: 'Hotel A', address: 'Santa Maria', minutes_before: 30, pickup_time: '08:30', price: 5, quota: 4, remaining: 1, price_basis: 'person' };
    expect((await ler({ date: DIA, time: '09:00' })).corpo.data).toEqual([linha]);
    expect((await ler({ date: DIA, time: '09:00', mode: 'private' }, 'u1', STAFF)).corpo.data).toEqual([{ ...linha, price_basis: 'vehicle' }]);
    expect((await ler({})).corpo.data[0]).toMatchObject({ pickup_time: null, remaining: null });
    expect(bd.escritas).toEqual([]);
  });

  it('actividade so com preco privado: sem mode a base e a viatura', async () => {
    Object.assign(t().units[0], { base_price: 0, description: JSON.stringify({ ...JSON.parse(t().units[0].description), price_private: 200 }) });
    t().unit_pickups.push(ligado('A'));
    expect((await ler({ date: DIA, time: '09:00' })).corpo.data[0].price_basis).toBe('vehicle');
    expect((await ler({ date: DIA, time: '09:00', mode: 'per_person' })).corpo.data[0].price_basis).toBe('person');
  });

  it('data ou hora invalidas dao 400; actividade de outro operador 404', async () => {
    expect(await ler({ date: '2027-02-30' })).toMatchObject({ status: 400, corpo: { code: 'INVALID_DATES' } });
    expect(await ler({ date: DIA, time: '10:00' })).toMatchObject({ status: 400, corpo: { code: 'INVALID_TIME_SLOT' } });
    expect((await ler({ date: DIA, time: '09:00' }, 'u9')).status).toBe(404);
  });
});
