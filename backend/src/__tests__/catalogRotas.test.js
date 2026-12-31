/* API de catalogo: as 4 rotas de leitura. A chave ja foi verificada (req.catalogOperator). */
jest.mock('../utils/urls', () => ({ frontendBase: () => 'https://app.saldesk.cv' }));
jest.mock('../helpers/bookingHelpers', () => ({
  ...jest.requireActual('../helpers/bookingHelpers'),
  diasLivresDoMes: jest.fn(),
}));

const estado = { unidades: [], tabelas: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    estado.tabelas.push(tabela);
    const b = { tabela, filtros: {} };
    b.select = jest.fn(() => b);
    b.eq = jest.fn((col, val) => { b.filtros[col] = val; return b; });
    b.order = jest.fn(() => b);
    const filtradas = () => estado.unidades.filter((u) =>
      Object.entries(b.filtros).every(([c, v]) => u[c] === v));
    b.maybeSingle = jest.fn(() => Promise.resolve({ data: filtradas()[0] || null, error: null }));
    b.then = (ok, ko) => Promise.resolve({ data: filtradas(), error: null }).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { diasLivresDoMes } = require('../helpers/bookingHelpers');
const catalog = require('../routes/catalog');

function rota(caminho) {
  const camada = catalog.stack.find((l) => l.route && l.route.path === caminho && l.route.methods.get);
  return camada.route.stack[camada.route.stack.length - 1].handle;
}
async function chamar(caminho, { operador, params = {}, query = {} }) {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await rota(caminho)({ catalogOperator: operador, params, query }, res, next);
  return {
    status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200,
    corpo: res.json.mock.calls.length ? res.json.mock.calls[0][0] : undefined,
    erro: next.mock.calls.length ? next.mock.calls[0][0] : undefined,
  };
}

const OP = { id: 'op1', slug: 'zy-tours', name: 'Zy', business_name: 'Zy Tours', operator_type: 'activity', currency: 'EUR', islands: { name: 'Sal', slug: 'sal' } };
const RESTAURANTE = { ...OP, id: 'op2', slug: 'resto', operator_type: 'restaurant' };
const HOTEL = { ...OP, id: 'op3', slug: 'hotel', operator_type: 'hotel' };
const u = (id, operator_id, extra = {}) => ({
  id, operator_id, status: 'active', name: id, description: JSON.stringify({ tour_type: 'grupo' }),
  unit_type: 'Tour', base_price: 35, images: [], ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  estado.tabelas = [];
  estado.unidades = [
    u('00000000-0000-4000-8000-000000000001', 'op1'),
    u('00000000-0000-4000-8000-000000000002', 'op1', { status: 'inactive' }),
    u('00000000-0000-4000-8000-000000000003', 'op9'),
    u('00000000-0000-4000-8000-000000000004', 'op2', { unit_type: 'Interior' }),
    u('00000000-0000-4000-8000-000000000005', 'op2', { unit_type: 'menu_item' }),
    u('00000000-0000-4000-8000-000000000006', 'op3', { unit_type: 'Double' }),
  ];
});

describe('GET /operator', () => {
  it('devolve_o_operador_formatado', async () => {
    const r = await chamar('/operator', { operador: OP });
    expect(r.corpo.data.name).toBe('Zy Tours');
    expect(r.corpo.data.booking_url).toBe('https://app.saldesk.cv/book/zy-tours');
  });
});

describe('GET /services', () => {
  it('so_servicos_activos_do_operador', async () => {
    const r = await chamar('/services', { operador: OP });
    expect(r.corpo.data.map((s) => s.id)).toEqual(['00000000-0000-4000-8000-000000000001']);
  });

  it('restaurante_so_devolve_pratos', async () => {
    const r = await chamar('/services', { operador: RESTAURANTE });
    expect(r.corpo.data.map((s) => s.id)).toEqual(['00000000-0000-4000-8000-000000000005']);
  });
});

describe('GET /services/:id', () => {
  it('servico_do_operador', async () => {
    const r = await chamar('/services/:id', { operador: OP, params: { id: '00000000-0000-4000-8000-000000000001' } });
    expect(r.corpo.data.id).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('servico_de_outro_operador_da_404', async () => {
    const r = await chamar('/services/:id', { operador: OP, params: { id: '00000000-0000-4000-8000-000000000003' } });
    expect([r.status, r.corpo.code]).toEqual([404, 'NOT_FOUND']);
  });

  it('servico_inactivo_da_404', async () => {
    const r = await chamar('/services/:id', { operador: OP, params: { id: '00000000-0000-4000-8000-000000000002' } });
    expect(r.status).toBe(404);
  });

  it('mesa_de_restaurante_da_404', async () => {
    const r = await chamar('/services/:id', { operador: RESTAURANTE, params: { id: '00000000-0000-4000-8000-000000000004' } });
    expect(r.status).toBe(404);
  });
});

describe('GET /services/:id/availability', () => {
  const disp = (operador, id, query) => chamar('/services/:id/availability', { operador, params: { id }, query });

  it('le_a_capacidade_e_uses_departures_da_unidade', async () => {
    diasLivresDoMes.mockResolvedValue({ days: {} });
    await disp(OP, '00000000-0000-4000-8000-000000000001', { month: '2027-01' });
    const { supabaseAdmin } = require('../config/supabase');
    const colunas = supabaseAdmin.from.mock.results[0].value.select.mock.calls[0][0].split(',').map((c) => c.trim());
    expect(colunas).toEqual(expect.arrayContaining(['capacity', 'uses_departures']));
  });

  it('hotel_da_422', async () => {
    const r = await disp(HOTEL, '00000000-0000-4000-8000-000000000006', { month: '2027-01' });
    expect([r.status, r.corpo.code]).toEqual([422, 'AVAILABILITY_NOT_SUPPORTED']);
  });

  it('mes_invalido_da_400', async () => {
    const r = await disp(OP, '00000000-0000-4000-8000-000000000001', { month: '2026-13' });
    expect([r.status, r.corpo.code]).toEqual([400, 'INVALID_MONTH']);
  });

  it('modo_que_o_servico_nao_tem_da_400', async () => {
    const r = await disp(OP, '00000000-0000-4000-8000-000000000001', { month: '2027-01', mode: 'private' });
    expect([r.status, r.corpo.code]).toEqual([400, 'INVALID_MODE']);
  });

  it('servico_de_outro_operador_da_404', async () => {
    const r = await disp(OP, '00000000-0000-4000-8000-000000000003', { month: '2027-01' });
    expect(r.status).toBe(404);
  });

  it('devolve_os_dias_livres_ordenados', async () => {
    diasLivresDoMes.mockResolvedValue({ month: '2027-01', days: { '2027-01-10': true, '2027-01-03': true } });
    const r = await disp(OP, '00000000-0000-4000-8000-000000000001', { month: '2027-01', pax: '2' });
    expect(r.corpo).toEqual({ data: { month: '2027-01', days: ['2027-01-03', '2027-01-10'] } });
    const opts = diasLivresDoMes.mock.calls[0][3];
    expect(opts).toMatchObject({ month: '2027-01', pax: 2, mode: 'per_person' });
  });

  it('pax_invalido_vale_1_e_modo_private_passa_private', async () => {
    estado.unidades.push(u('00000000-0000-4000-8000-000000000007', 'op1', { description: JSON.stringify({ tour_type: 'privado' }) }));
    diasLivresDoMes.mockResolvedValue({ month: '2027-01', days: {} });
    await disp(OP, '00000000-0000-4000-8000-000000000007', { month: '2027-01', pax: 'abc' });
    expect(diasLivresDoMes.mock.calls[0][3]).toMatchObject({ pax: 1, mode: 'private' });
  });
});

describe('visitas', () => {
  it('nenhuma_rota_escreve_em_page_views', async () => {
    diasLivresDoMes.mockResolvedValue({ month: '2027-01', days: {} });
    await chamar('/operator', { operador: OP });
    await chamar('/services', { operador: OP });
    await chamar('/services/:id', { operador: OP, params: { id: '00000000-0000-4000-8000-000000000001' } });
    await chamar('/services/:id/availability', { operador: OP, params: { id: '00000000-0000-4000-8000-000000000001' }, query: { month: '2027-01' } });
    expect(estado.tabelas).not.toContain('page_views');
  });
});

describe('id que nao e uuid', () => {
  it('servico_e_disponibilidade_dao_404_sem_ir_a_BD', async () => {
    estado.tabelas = [];
    const r1 = await chamar('/services/:id', { operador: OP, params: { id: 'abc' } });
    const r2 = await chamar('/services/:id/availability', { operador: OP, params: { id: "1' or 1=1" }, query: { month: '2027-01' } });
    expect([r1.status, r1.corpo.code]).toEqual([404, 'NOT_FOUND']);
    expect([r2.status, r2.corpo.code]).toEqual([404, 'NOT_FOUND']);
    expect(estado.tabelas).toEqual([]);
  });
});

