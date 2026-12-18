/* Regras do Financeiro (decididas pelo dono 2026-12-07):
   - receita = reservas confirmadas, em curso ou concluidas, pela data do servico (check_in);
     pendentes, canceladas e no-show nao contam;
   - um passeio (entrada e saida no mesmo dia) ocupa esse dia;
   - directas = tudo o que nao vem de OTA (direct, public, manual, admin);
   - reservas do proprio dia no 1.o dia do periodo contam. */
const {
  ESTADOS_RECEITA, CANAIS_DIRECTOS, contaComoReceita, ocupaDia, calcularMetricas,
} = require('../helpers/financeiroHelpers');

const mockBD = { units: [], reservations: [], manual_revenues: [], expenses: [] };
const mockInseridos = [];
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    let inserir = null;
    const b = {};
    b.select = () => b;
    b.eq = (k, v) => { filtros.push((r) => r[k] === v); return b; };
    b.neq = (k, v) => { filtros.push((r) => r[k] !== v); return b; };
    b.in = (k, vs) => { filtros.push((r) => vs.includes(r[k])); return b; };
    b.gte = (k, v) => { filtros.push((r) => r[k] >= v); return b; };
    b.lte = (k, v) => { filtros.push((r) => r[k] <= v); return b; };
    b.gt = (k, v) => { filtros.push((r) => r[k] > v); return b; };
    b.lt = (k, v) => { filtros.push((r) => r[k] < v); return b; };
    b.order = () => b;
    b.range = () => b; /* financeiro le por paginas de 1000 */
    b.limit = () => b;
    b.insert = (linha) => { inserir = linha; return b; };
    const resolver = () => {
      if (inserir) { mockInseridos.push([tabela, inserir]); return { data: { id: 'novo', ...inserir }, error: null }; }
      return { data: (mockBD[tabela] || []).filter((r) => filtros.every((f) => f(r))), error: null };
    };
    b.single = async () => resolver();
    b.maybeSingle = async () => resolver();
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const ctrl = require('../controllers/financeiroController');

async function chamar(fn, { query = {}, body = {}, params = {} } = {}) {
  const res = { corpo: null, statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (j) => { res.corpo = j; return res; };
  const next = jest.fn();
  await fn({ query, body, params, operator: { id: 'op1', name: 'Op' } }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
}

const PERIODO = { inicio: '2026-12-01', fim: '2026-12-31' };
let proximoId = 0;
const reserva = (o) => ({ id: `r${++proximoId}`, operator_id: 'op1', unit_id: 'u1', total_price: 100, status: 'confirmed', source: 'manual', check_in: '2026-12-10', check_out: '2026-12-10', ...o });

beforeEach(() => {
  mockBD.units = [{ id: 'u1', operator_id: 'op1', status: 'active', name: 'Barco', unit_type: 'tour' }];
  mockBD.reservations = [];
  mockBD.manual_revenues = [];
  mockBD.expenses = [];
  mockInseridos.length = 0;
});

describe('regras', () => {
  it('estados que contam como receita', () => {
    expect(ESTADOS_RECEITA).toEqual(['confirmed', 'checked_in', 'checked_out']);
    expect(contaComoReceita(reserva({ status: 'confirmed' }), '2026-12-01', '2026-12-31')).toBe(true);
    for (const status of ['pending', 'cancelled', 'no_show']) {
      expect(contaComoReceita(reserva({ status }), '2026-12-01', '2026-12-31')).toBe(false);
    }
    expect(contaComoReceita(reserva({ check_in: '2026-11-30', check_out: '2026-12-02' }), '2026-12-01', '2026-12-31')).toBe(false);
  });

  it('canais directos incluem manual e admin', () => {
    expect(CANAIS_DIRECTOS).toEqual(expect.arrayContaining(['direct', 'public', 'manual', 'admin']));
    expect(CANAIS_DIRECTOS).not.toContain('getyourguide');
  });

  it('passeio do proprio dia ocupa esse dia; estadia ocupa as noites', () => {
    expect(ocupaDia(reserva({}), '2026-12-10')).toBe(true);
    expect(ocupaDia(reserva({}), '2026-12-11')).toBe(false);
    const estadia = reserva({ check_in: '2026-12-10', check_out: '2026-12-12' });
    expect(ocupaDia(estadia, '2026-12-11')).toBe(true);
    expect(ocupaDia(estadia, '2026-12-12')).toBe(false);
    expect(ocupaDia(reserva({ status: 'cancelled' }), '2026-12-10')).toBe(false);
    expect(ocupaDia(reserva({ status: 'no_show' }), '2026-12-10')).toBe(false);
  });

  it('metricas: confirmada conta na receita, ticket medio so com reservas, ocupacao dos passeios', () => {
    const m = calcularMetricas([
      reserva({ total_price: 100 }),
      reserva({ total_price: 50, status: 'checked_out', check_in: '2026-12-11', check_out: '2026-12-11' }),
      reserva({ total_price: 999, status: 'pending' }),
      reserva({ total_price: 999, status: 'no_show' }),
    ], 1, '2026-12-10', '2026-12-13');
    expect(m.receita).toBe(150);
    expect(m.num_reservas).toBe(2);
    expect(m.valor_medio).toBe(75);
    expect(m.taxa_ocupacao).toBe(50); /* 2 de 4 dias */
  });
});

describe('endpoints', () => {
  it('resumo: reserva de hoje confirmada conta, mesmo no 1.o dia do periodo', async () => {
    mockBD.reservations = [reserva({ check_in: '2026-12-01', check_out: '2026-12-01' })];
    const res = await chamar(ctrl.resumo, { query: PERIODO });
    expect(res.corpo.data.atual.receita).toBe(100);
    expect(res.corpo.data.atual.num_reservas).toBe(1);
  });

  it('resumo: directas e poupanca contam manual e admin; OTA nao', async () => {
    mockBD.reservations = [
      reserva({ source: 'manual' }), reserva({ source: 'admin' }), reserva({ source: 'public' }),
      reserva({ source: 'getyourguide' }),
    ];
    const res = await chamar(ctrl.resumo, { query: PERIODO });
    expect(res.corpo.data.directas).toBe(3);
    expect(res.corpo.data.poupanca_comissoes).toBe(60); /* 20% de 300 */
  });

  it('grafico: reserva confirmada entra no dia do servico', async () => {
    mockBD.reservations = [reserva({}), reserva({ status: 'pending' })];
    const res = await chamar(ctrl.receita, { query: { ...PERIODO, granularidade: 'day' } });
    expect(res.corpo.data).toEqual([{ periodo: '2026-12-10', receita: 100, num_reservas: 1 }]);
  });

  it('canais: receita das confirmadas; pendentes e canceladas fora', async () => {
    mockBD.reservations = [reserva({}), reserva({ status: 'cancelled' }), reserva({ status: 'pending' })];
    const res = await chamar(ctrl.canais, { query: PERIODO });
    expect(res.corpo.data).toEqual([{ source: 'manual', num_reservas: 1, receita: 100 }]);
  });

  it('unidades: receita das confirmadas e ocupacao do passeio', async () => {
    mockBD.reservations = [reserva({})];
    const res = await chamar(ctrl.unidades, { query: { inicio: '2026-12-10', fim: '2026-12-11' } });
    expect(res.corpo.data[0]).toMatchObject({ receita: 100, num_reservas: 1, taxa_ocupacao: 50 });
  });

  it('top clientes: so junta reservas do mesmo cliente', async () => {
    mockBD.reservations = [
      reserva({ customer_name: 'Sem dados A', customer_id: null, customer_email: null, total_price: 10 }),
      reserva({ customer_name: 'Sem dados B', customer_id: null, customer_email: null, total_price: 20 }),
      reserva({ customer_name: 'Ana', customer_id: null, customer_email: 'ana@x.cv', total_price: 30 }),
      reserva({ customer_name: 'Ana', customer_id: null, customer_email: 'ANA@x.cv ', total_price: 40 }),
      reserva({ customer_name: 'Pendente', customer_email: 'p@x.cv', status: 'pending' }),
    ];
    const res = await chamar(ctrl.topClientes, { query: PERIODO });
    const nomes = res.corpo.data.map((c) => [c.customer_name, c.total_gasto, c.num_visitas]);
    expect(nomes).toEqual([['Ana', 70, 2], ['Sem dados B', 20, 1], ['Sem dados A', 10, 1]]);
  });

  it('relatorio exportado usa as mesmas regras e inclui receitas manuais e despesas', async () => {
    mockBD.reservations = [reserva({ check_in: '2026-12-01', check_out: '2026-12-01' }), reserva({ status: 'pending' })];
    mockBD.manual_revenues = [{ operator_id: 'op1', amount: 5500, currency: 'CVE', date: '2026-12-05', category: 'Outro' }];
    mockBD.expenses = [{ operator_id: 'op1', amount: 30, currency: 'EUR', date: '2026-12-06', category: 'Renda' }];
    const d = await ctrl.dadosRelatorio('op1', '2026-12-01', '2026-12-31');
    expect(d.receitaReservas).toBe(100);
    expect(d.receitaManual).toBe(49.88);
    expect(d.despesas).toBe(30);
    expect(d.reservasContadas).toHaveLength(1);
    expect(d.directas).toBe(1);
  });
});

describe('previsao', () => {
  it('cada semana traz as datas de inicio e fim (AAAA-MM-DD) para o ecra formatar', async () => {
    const res = await chamar(ctrl.forecast);
    const semanas = res.corpo.data.weeks;
    expect(semanas).toHaveLength(8);
    for (const w of semanas) {
      expect(w.week_start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(w.week_end).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(w.week_end > w.week_start).toBe(true);
    }
    expect(semanas[1].week_start > semanas[0].week_end).toBe(true);
  });
});

describe('validacao de receitas manuais', () => {
  it.each([[0], [-5], ['abc']])('valor %p recusado', async (amount) => {
    const res = await chamar(ctrl.criarReceitaManual, { body: { category: 'Outro', amount, date: '2026-12-05' } });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe('INVALID_AMOUNT');
    expect(mockInseridos).toHaveLength(0);
  });

  it('moeda desconhecida recusada', async () => {
    const res = await chamar(ctrl.criarReceitaManual, { body: { category: 'Outro', amount: 10, currency: 'USD', date: '2026-12-05' } });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe('INVALID_CURRENCY');
  });

  it('valor valido grava', async () => {
    const res = await chamar(ctrl.criarReceitaManual, { body: { category: 'Outro', amount: '12.5', currency: 'CVE', date: '2026-12-05' } });
    expect(res.statusCode).toBe(201);
    expect(mockInseridos[0][1]).toMatchObject({ amount: 12.5, currency: 'CVE' });
  });
});
