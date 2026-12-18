/* Verificacao do sistema -- Analises (2026-12-18):
   - o Financeiro nunca transforma uma falha da BD em receita 0 e le as reservas por paginas de 1000;
   - a ocupacao conta as mesmas reservas que a receita (pendentes de pagamento nao ocupam);
   - GET /customers/origins: origens, clientes novos e % de clientes que voltaram, sobre TODOS os clientes;
   - Marketing (Business) bloqueado no servidor so nas rotas da pagina Marketing/Analises. */
const mockBD = { units: [], reservations: [], manual_revenues: [], expenses: [], customers: [] };
const mockErros = {};
const mockPaginas = [];

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    let intervalo = null;
    const b = {};
    b.select = () => b;
    b.eq = (k, v) => { filtros.push((r) => r[k] === v); return b; };
    b.neq = (k, v) => { filtros.push((r) => r[k] !== v); return b; };
    b.in = (k, vs) => { filtros.push((r) => vs.includes(r[k])); return b; };
    b.gte = (k, v) => { filtros.push((r) => r[k] >= v); return b; };
    b.lte = (k, v) => { filtros.push((r) => r[k] <= v); return b; };
    b.order = () => b;
    b.limit = () => b;
    b.range = (de, ate) => { intervalo = [de, ate]; mockPaginas.push([tabela, de, ate]); return b; };
    const resolver = () => {
      if (mockErros[tabela]) return { data: null, error: mockErros[tabela] };
      let linhas = (mockBD[tabela] || []).filter((r) => filtros.every((f) => f(r)));
      /* como o PostgREST: sem range devolve no maximo 1000 linhas */
      linhas = intervalo ? linhas.slice(intervalo[0], intervalo[1] + 1) : linhas.slice(0, 1000);
      return { data: linhas, error: null };
    };
    b.single = async () => resolver();
    b.maybeSingle = async () => resolver();
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../middleware/auth', () => (req, res, next) => next());
jest.mock('../middleware/requireOperator', () => (req, res, next) => next());
jest.mock('../middleware/requireOperatorOrStaff', () => (req, res, next) => next());
jest.mock('../middleware/requirePlanActive', () => (req, res, next) => next());

const { ocupaDia, calcularMetricas } = require('../helpers/financeiroHelpers');
const ctrl = require('../controllers/financeiroController');
const clientes = require('../controllers/customersController');

async function chamar(fn, { query = {}, operator = { id: 'op1', name: 'Op' } } = {}) {
  const res = { corpo: null, statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (j) => { res.corpo = j; return res; };
  const next = jest.fn();
  await fn({ query, body: {}, params: {}, operator }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
}

const PERIODO = { inicio: '2026-12-01', fim: '2026-12-31' };
let n = 0;
const reserva = (o) => ({ id: `r${String(++n).padStart(6, '0')}`, operator_id: 'op1', unit_id: 'u1', total_price: 10, status: 'confirmed', source: 'manual', check_in: '2026-12-10', check_out: '2026-12-10', ...o });

beforeEach(() => {
  mockBD.units = [{ id: 'u1', operator_id: 'op1', status: 'active', name: 'Barco', unit_type: 'tour' }];
  mockBD.reservations = [];
  mockBD.manual_revenues = [];
  mockBD.expenses = [];
  mockBD.customers = [];
  for (const k of Object.keys(mockErros)) delete mockErros[k];
  mockPaginas.length = 0;
});

describe('ocupacao com as mesmas reservas da receita', () => {
  it('uma reserva pendente (a espera de pagamento) nao ocupa o dia', () => {
    expect(ocupaDia(reserva({ status: 'pending' }), '2026-12-10')).toBe(false);
    for (const status of ['confirmed', 'checked_in', 'checked_out']) {
      expect(ocupaDia(reserva({ status }), '2026-12-10')).toBe(true);
    }
  });

  it('metricas: so a confirmada ocupa', () => {
    const m = calcularMetricas([
      reserva({ check_in: '2026-12-10', check_out: '2026-12-10' }),
      reserva({ unit_id: 'u2', status: 'pending', check_in: '2026-12-11', check_out: '2026-12-11' }),
    ], 1, '2026-12-10', '2026-12-11');
    expect(m.taxa_ocupacao).toBe(50);
  });

  it('unidades: a pendente nao conta na ocupacao da unidade', async () => {
    mockBD.reservations = [reserva({ status: 'pending' })];
    const res = await chamar(ctrl.unidades, { query: { inicio: '2026-12-10', fim: '2026-12-11' } });
    expect(res.corpo.data[0]).toMatchObject({ num_reservas: 0, taxa_ocupacao: 0 });
  });
});

describe('ocupacao das actividades pesada pela capacidade', () => {
  const ACT = { id: 'op1', name: 'Op', operator_type: 'activity' };

  it('metricas: 1 reserva de 2 pessoas numa actividade de 10 lugares ocupa 20% do dia', () => {
    const m = calcularMetricas([reserva({ guests: 2 })], 1, '2026-12-10', '2026-12-10',
      { tipoOperador: 'activity', capacidades: { u1: 10 } });
    expect(m.taxa_ocupacao).toBe(20);
  });

  it('metricas: soma as pessoas do dia, sem passar de 100%; pendentes nao contam', () => {
    const reservas = [reserva({ guests: 6 }), reserva({ guests: 3 }), reserva({ guests: 5, status: 'pending' })];
    expect(calcularMetricas(reservas, 1, '2026-12-10', '2026-12-10', { tipoOperador: 'activity', capacidades: { u1: 10 } }).taxa_ocupacao).toBe(90);
    reservas.push(reserva({ guests: 4 }));
    expect(calcularMetricas(reservas, 1, '2026-12-10', '2026-12-10', { tipoOperador: 'activity', capacidades: { u1: 10 } }).taxa_ocupacao).toBe(100);
  });

  it('metricas: sem capacidade, ou noutro tipo de operador, fica como antes (o dia conta inteiro)', () => {
    const r = [reserva({ guests: 2 })];
    expect(calcularMetricas(r, 1, '2026-12-10', '2026-12-10', { tipoOperador: 'activity', capacidades: {} }).taxa_ocupacao).toBe(100);
    expect(calcularMetricas(r, 1, '2026-12-10', '2026-12-10', { tipoOperador: 'activity', capacidades: { u1: 0 } }).taxa_ocupacao).toBe(100);
    expect(calcularMetricas(r, 1, '2026-12-10', '2026-12-10', { tipoOperador: 'restaurant', capacidades: { u1: 10 } }).taxa_ocupacao).toBe(100);
    expect(calcularMetricas(r, 1, '2026-12-10', '2026-12-10').taxa_ocupacao).toBe(100);
  });

  it('resumo e unidades usam a capacidade da unidade numa actividade', async () => {
    mockBD.units = [{ id: 'u1', operator_id: 'op1', status: 'active', name: 'Barco', unit_type: 'tour', capacity: 8 }];
    mockBD.reservations = [reserva({ guests: 2 }), reserva({ guests: 2, check_in: '2026-12-11', check_out: '2026-12-11' })];
    const periodo = { inicio: '2026-12-10', fim: '2026-12-11' };
    const resumo = await chamar(ctrl.resumo, { query: periodo, operator: ACT });
    expect(resumo.corpo.data.atual.taxa_ocupacao).toBe(25);
    const unid = await chamar(ctrl.unidades, { query: periodo, operator: ACT });
    expect(unid.corpo.data[0].taxa_ocupacao).toBe(25);
  });

  it('hotel continua a contar o dia inteiro', async () => {
    mockBD.units = [{ id: 'u1', operator_id: 'op1', status: 'active', name: 'Quarto', unit_type: 'Double', capacity: 2 }];
    mockBD.reservations = [reserva({ guests: 1, check_in: '2026-12-10', check_out: '2026-12-11' })];
    const unid = await chamar(ctrl.unidades, { query: { inicio: '2026-12-10', fim: '2026-12-10' }, operator: { id: 'op1', operator_type: 'hotel' } });
    expect(unid.corpo.data[0].taxa_ocupacao).toBe(100);
  });
});

describe('falhas da BD nunca dao receita 0', () => {
  it.each(['reservations', 'manual_revenues', 'units'])('resumo: erro em %s passa ao next', async (tabela) => {
    mockBD.reservations = [reserva({})];
    mockErros[tabela] = { message: 'falhou' };
    await expect(chamar(ctrl.resumo, { query: PERIODO })).rejects.toEqual({ message: 'falhou' });
  });

  it.each(['reservations', 'units'])('unidades: erro em %s passa ao next', async (tabela) => {
    mockErros[tabela] = { message: 'falhou' };
    await expect(chamar(ctrl.unidades, { query: PERIODO })).rejects.toEqual({ message: 'falhou' });
  });
});

describe('reservas por paginas de 1000', () => {
  it('resumo conta mais de 1000 reservas', async () => {
    mockBD.reservations = Array.from({ length: 2500 }, () => reserva({}));
    const res = await chamar(ctrl.resumo, { query: PERIODO });
    expect(res.corpo.data.atual.num_reservas).toBe(2500);
    expect(res.corpo.data.atual.receita).toBe(25000);
    expect(mockPaginas.filter(([t]) => t === 'reservations').map(([, de]) => de)).toEqual(expect.arrayContaining([0, 1000, 2000]));
  });

  it('receitas manuais tambem por paginas', async () => {
    mockBD.manual_revenues = Array.from({ length: 1200 }, () => ({ operator_id: 'op1', amount: 1, currency: 'EUR', date: '2026-12-05' }));
    const res = await chamar(ctrl.resumo, { query: PERIODO });
    expect(res.corpo.data.atual.receita_manual).toBe(1200);
  });
});

describe('GET /customers/origins', () => {
  const agora = Date.now();
  const diasAtras = (d) => new Date(agora - d * 86400000).toISOString();
  const cliente = (o) => ({ id: `c${++n}`, operator_id: 'op1', country_code: 'PT', total_visits: 1, created_at: diasAtras(100), ...o });

  it('origens por pais, novos nos ultimos 30 dias e % de clientes que voltaram', async () => {
    mockBD.customers = [
      cliente({ country_code: 'PT', total_visits: 3, created_at: diasAtras(2) }),
      cliente({ country_code: 'PT', total_visits: 1 }),
      cliente({ country_code: 'GB', total_visits: 2, created_at: diasAtras(10) }),
      cliente({ country_code: 'gb', total_visits: 1 }),
      cliente({ country_code: null, total_visits: 0, created_at: diasAtras(40) }),
      cliente({ operator_id: 'outro', country_code: 'DE', total_visits: 5, created_at: diasAtras(1) }),
    ];
    const res = await chamar(clientes.origens);
    expect(res.corpo.data.origins).toEqual([{ country_code: 'PT', count: 2 }, { country_code: 'GB', count: 2 }]);
    expect(res.corpo.data.new_last_30_days).toBe(2);
    /* 2 de 4 clientes com pelo menos uma visita voltaram */
    expect(res.corpo.data.repeat_pct).toBe(50);
    expect(res.corpo.data.total).toBe(5);
  });

  it('sem visitas nao ha % de fidelizacao (null, nunca 0)', async () => {
    mockBD.customers = [cliente({ total_visits: 0 })];
    const res = await chamar(clientes.origens);
    expect(res.corpo.data.repeat_pct).toBeNull();
  });

  it('le todos os clientes por paginas (mais de 1000)', async () => {
    mockBD.customers = Array.from({ length: 2300 }, () => cliente({ country_code: 'CV' }));
    const res = await chamar(clientes.origens);
    expect(res.corpo.data.origins).toEqual([{ country_code: 'CV', count: 2300 }]);
    expect(res.corpo.data.total).toBe(2300);
  });

  it('falha da BD passa ao next', async () => {
    mockErros.customers = { message: 'falhou' };
    await expect(chamar(clientes.origens)).rejects.toEqual({ message: 'falhou' });
  });

  it('so para operadores', async () => {
    const res = await chamar(clientes.origens, { operator: null });
    expect(res.statusCode).toBe(403);
  });

  it('a rota existe antes de /:id', () => {
    const router = require('../routes/customers');
    const caminhos = router.stack.filter((l) => l.route && l.route.methods.get).map((l) => l.route.path);
    expect(caminhos).toContain('/origins');
    expect(caminhos.indexOf('/origins')).toBeLessThan(caminhos.indexOf('/:id'));
  });
});

describe('Marketing: plano Business no servidor', () => {
  function camadas(caminho, metodo = 'get') {
    const router = require('../routes/marketing');
    const l = router.stack.find((c) => c.route && c.route.path === caminho && c.route.methods[metodo]);
    return l.route.stack.map((s) => s.handle);
  }
  async function correr(caminho, plan, metodo = 'get') {
    const [primeira] = camadas(caminho, metodo);
    const res = { statusCode: 200, corpo: null };
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (j) => { res.corpo = j; return res; };
    const next = jest.fn();
    await primeira({ operator: { id: 'op1', plan } }, res, next);
    return { res, next };
  }

  it.each(['/stats', '/referrals'])('%s: Pro recebe 403 PLAN_REQUIRED, Business passa', async (caminho) => {
    const pro = await correr(caminho, 'pro');
    expect(pro.res.statusCode).toBe(403);
    expect(pro.res.corpo.code).toBe('PLAN_REQUIRED');
    const business = await correr(caminho, 'business');
    expect(business.next).toHaveBeenCalled();
  });

  it.each([['/booking-link'], ['/qrcode'], ['/widget-code'], ['/payment-settings'], ['/payment-settings', 'put']])(
    '%s %s fica aberto a todos os planos (usado fora da pagina Marketing)', (caminho, metodo = 'get') => {
      expect(camadas(caminho, metodo)).toHaveLength(1);
    });
});
