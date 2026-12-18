/* Decisao do dono (2026-12-18): os pedidos feitos a mesa pelo menu digital contam como receita no
   Financeiro e nas Analises. Conta o pedido entregue (delivered) sem reserva, no dia de Cabo Verde
   (UTC-1) em que foi feito. Os pre-pedidos de uma reserva ja estao no total_price da reserva: nunca
   contam outra vez. */
const mockBD = { units: [], reservations: [], manual_revenues: [], expenses: [], orders: [] };
const mockErros = {};
const mockTabelasLidas = [];
jest.mock('../config/supabase', () => {
  /* datas com hora comparam-se como instantes (o offset conta); datas simples, como texto */
  const comparar = (a, b) => {
    if (typeof a === 'string' && typeof b === 'string' && a.includes('T') && b.includes('T')) {
      return Date.parse(a) - Date.parse(b);
    }
    return a < b ? -1 : a > b ? 1 : 0;
  };
  function construir(tabela) {
    mockTabelasLidas.push(tabela);
    const filtros = [];
    let intervalo = null;
    const b = {};
    b.select = () => b;
    b.eq = (k, v) => { filtros.push((r) => r[k] === v); return b; };
    b.in = (k, vs) => { filtros.push((r) => vs.includes(r[k])); return b; };
    b.is = (k, v) => { filtros.push((r) => (r[k] ?? null) === v); return b; };
    b.gte = (k, v) => { filtros.push((r) => comparar(r[k], v) >= 0); return b; };
    b.lte = (k, v) => { filtros.push((r) => comparar(r[k], v) <= 0); return b; };
    b.gt = (k, v) => { filtros.push((r) => comparar(r[k], v) > 0); return b; };
    b.lt = (k, v) => { filtros.push((r) => comparar(r[k], v) < 0); return b; };
    b.order = () => b;
    b.range = (de, ate) => { intervalo = [de, ate]; return b; };
    b.limit = () => b;
    const resolver = () => {
      if (mockErros[tabela]) return { data: null, error: mockErros[tabela] };
      let data = (mockBD[tabela] || []).filter((r) => filtros.every((f) => f(r)));
      /* o PostgREST devolve no maximo 1000 linhas por pedido */
      data = intervalo ? data.slice(intervalo[0], intervalo[1] + 1) : data.slice(0, 1000);
      return { data, error: null };
    };
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const financeiro = require('../controllers/financeiroController');

async function chamar(fn, query, operator_type = 'restaurant') {
  const res = { corpo: null, statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (j) => { res.corpo = j; return res; };
  const next = jest.fn();
  await fn({ query, body: {}, params: {}, operator: { id: 'op1', operator_type } }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
}

const PERIODO = { inicio: '2026-12-01', fim: '2026-12-31' };
const pedido = (id, created_at, total_price, extra = {}) => ({
  id, operator_id: 'op1', unit_id: 'mesa1', status: 'delivered', source: 'qr', reservation_id: null,
  created_at, total_price, ...extra,
});

beforeEach(() => {
  Object.keys(mockErros).forEach((k) => delete mockErros[k]);
  mockTabelasLidas.length = 0;
  mockBD.units = [
    { id: 'mesa1', operator_id: 'op1', status: 'active', name: 'Mesa 1', unit_type: 'table', capacity: 4 },
    { id: 'mesa2', operator_id: 'op1', status: 'active', name: 'Mesa 2', unit_type: 'table', capacity: 2 },
    { id: 'prato1', operator_id: 'op1', status: 'active', name: 'Cachupa', unit_type: 'menu_item', capacity: 1 },
  ];
  mockBD.reservations = [
    { id: 'r1', operator_id: 'op1', unit_id: 'mesa2', total_price: 100, status: 'confirmed', source: 'public',
      check_in: '2026-12-10', check_out: '2026-12-10' },
  ];
  mockBD.manual_revenues = [];
  mockBD.expenses = [];
  mockBD.orders = [
    pedido('p1', '2026-12-05T13:00:00+00:00', 30),
    /* 31 dez, 23:30 em Cabo Verde: ainda e dezembro */
    pedido('p2', '2027-01-01T00:30:00+00:00', 20),
    /* 30 nov, 23:30 em Cabo Verde: e do periodo anterior */
    pedido('p3', '2026-12-01T00:30:00+00:00', 15),
    /* nao entregues: nao contam */
    pedido('p4', '2026-12-06T13:00:00+00:00', 50, { status: 'preparing' }),
    pedido('p5', '2026-12-06T13:00:00+00:00', 60, { status: 'cancelled' }),
    /* pre-pedido de uma reserva: ja esta no total da reserva */
    pedido('p6', '2026-12-07T13:00:00+00:00', 70, { source: 'reservation', reservation_id: 'r1' }),
    /* de outro operador */
    pedido('p7', '2026-12-08T13:00:00+00:00', 80, { operator_id: 'op2' }),
  ];
});

describe('resumo', () => {
  test('soma os pedidos a mesa entregues a receita, sem mexer nas reservas', async () => {
    const res = await chamar(financeiro.resumo, PERIODO);
    const { atual, anterior } = res.corpo.data;
    expect(atual.receita_pedidos).toBe(50);
    expect(atual.receita).toBe(150);
    expect(atual.num_reservas).toBe(1);
    expect(atual.valor_medio).toBe(100);
    expect(anterior.receita_pedidos).toBe(15);
    expect(anterior.receita).toBe(15);
  });

  test('noutros tipos de operador nao le os pedidos', async () => {
    const res = await chamar(financeiro.resumo, PERIODO, 'activity');
    expect(res.corpo.data.atual.receita_pedidos).toBe(0);
    expect(res.corpo.data.atual.receita).toBe(100);
    expect(mockTabelasLidas).not.toContain('orders');
  });

  test('uma falha a ler os pedidos nao mostra receita errada', async () => {
    mockErros.orders = { message: 'falhou' };
    await expect(chamar(financeiro.resumo, PERIODO)).rejects.toEqual({ message: 'falhou' });
  });

  test('le todos os pedidos, mesmo mais de 1000', async () => {
    mockBD.orders = Array.from({ length: 1500 }, (_, i) => pedido(`x${i}`, '2026-12-05T13:00:00+00:00', 1));
    const res = await chamar(financeiro.resumo, PERIODO);
    expect(res.corpo.data.atual.receita_pedidos).toBe(1500);
  });
});

describe('receita por periodo', () => {
  test('cada pedido entra na receita do seu periodo, sem contar como reserva', async () => {
    const res = await chamar(financeiro.receita, { ...PERIODO, granularidade: 'day' });
    const porDia = Object.fromEntries(res.corpo.data.map((g) => [g.periodo, g]));
    expect(porDia['2026-12-05']).toEqual({ periodo: '2026-12-05', receita: 30, num_reservas: 0 });
    expect(porDia['2026-12-31']).toEqual({ periodo: '2026-12-31', receita: 20, num_reservas: 0 });
    expect(porDia['2026-12-10']).toEqual({ periodo: '2026-12-10', receita: 100, num_reservas: 1 });
    expect(porDia['2026-11-30']).toBeUndefined();
    expect(res.corpo.data.reduce((s, g) => s + g.receita, 0)).toBe(150);
  });

  test('uma falha a ler as reservas da erro (nunca receita 0)', async () => {
    mockErros.reservations = { message: 'falhou' };
    await expect(chamar(financeiro.receita, PERIODO)).rejects.toEqual({ message: 'falhou' });
  });

  test('le todas as reservas, mesmo mais de 1000', async () => {
    mockBD.orders = [];
    mockBD.reservations = Array.from({ length: 1500 }, (_, i) => ({
      id: `r${i}`, operator_id: 'op1', unit_id: 'mesa2', total_price: 1, status: 'confirmed', source: 'public',
      check_in: '2026-12-10', check_out: '2026-12-10',
    }));
    const res = await chamar(financeiro.receita, { ...PERIODO, granularidade: 'month' });
    expect(res.corpo.data).toEqual([{ periodo: '2026-12', receita: 1500, num_reservas: 1500 }]);
  });
});

describe('por unidade', () => {
  test('a receita dos pedidos vai para a mesa, sem mudar reservas nem ocupacao', async () => {
    const res = await chamar(financeiro.unidades, PERIODO);
    const mesa1 = res.corpo.data.find((u) => u.id === 'mesa1');
    const mesa2 = res.corpo.data.find((u) => u.id === 'mesa2');
    expect(mesa1).toMatchObject({ receita: 50, num_reservas: 0, taxa_ocupacao: 0 });
    expect(mesa2).toMatchObject({ receita: 100, num_reservas: 1 });
  });
});

describe('canais', () => {
  test('junta uma entrada "pedidos a mesa" com a receita e o numero de pedidos', async () => {
    const res = await chamar(financeiro.canais, PERIODO);
    const mesa = res.corpo.data.find((c) => c.source === 'table_orders');
    expect(mesa).toEqual({ source: 'table_orders', num_reservas: 0, num_pedidos: 2, receita: 50 });
  });

  test('sem receita de pedidos nao aparece a entrada', async () => {
    mockBD.orders = [];
    const res = await chamar(financeiro.canais, PERIODO);
    expect(res.corpo.data.map((c) => c.source)).toEqual(['public']);
  });
});

describe('relatorio (Excel e PDF)', () => {
  test('os totais incluem os pedidos a mesa, como no resumo', async () => {
    const d = await financeiro.dadosRelatorio('op1', PERIODO.inicio, PERIODO.fim, 'restaurant');
    expect(d.receitaPedidos).toBe(50);
    expect(d.receitaReservas).toBe(100);
    expect(d.receitaTotal).toBe(150);
    expect(d.porUnidade.find((u) => u.id === 'mesa1').receita).toBe(50);
  });

  test('noutros tipos de operador nao le os pedidos', async () => {
    const d = await financeiro.dadosRelatorio('op1', PERIODO.inicio, PERIODO.fim, 'hotel');
    expect(d.receitaPedidos).toBe(0);
    expect(mockTabelasLidas).not.toContain('orders');
  });
});

describe('relatorio (Excel/PDF): reservas lidas por inteiro e erros nao escondidos', () => {
  test('mais de 1000 reservas no periodo entram todas no total do relatorio', async () => {
    mockBD.reservations = Array.from({ length: 1205 }, (_, i) => ({
      id: `r${i}`, operator_id: 'op1', unit_id: 'mesa2', total_price: 10, status: 'confirmed', source: 'public',
      check_in: '2026-12-10', check_out: '2026-12-10',
    }));
    const d = await financeiro.dadosRelatorio('op1', PERIODO.inicio, PERIODO.fim, 'hotel');
    expect(d.reservasContadas).toHaveLength(1205);
    expect(d.receitaReservas).toBe(12050);
  });

  test('falha da BD nas reservas ou nas unidades da erro em vez de um relatorio a zeros', async () => {
    mockErros.reservations = { message: 'falha' };
    await expect(financeiro.dadosRelatorio('op1', PERIODO.inicio, PERIODO.fim, 'hotel')).rejects.toEqual({ message: 'falha' });
    delete mockErros.reservations;
    mockErros.units = { message: 'falha unidades' };
    await expect(financeiro.dadosRelatorio('op1', PERIODO.inicio, PERIODO.fim, 'hotel')).rejects.toEqual({ message: 'falha unidades' });
  });
});
