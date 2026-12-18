/* Verificacao do Menu digital (2026-12-18): os pratos e menus de degustacao sao "units" do
   restaurante, mas nao sao mesas. Nao podem aparecer como linhas do calendario, nem contar na
   taxa de ocupacao ou na lista "por servico" do Financeiro. */
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));

const mockBD = { units: [], reservations: [], manual_revenues: [], blocked_dates: [], operators: [], orders: [] };
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    const b = {};
    b.select = () => b;
    b.eq = (k, v) => { filtros.push((r) => r[k] === v); return b; };
    b.neq = (k, v) => { filtros.push((r) => r[k] !== v); return b; };
    b.in = (k, vs) => { filtros.push((r) => vs.includes(r[k])); return b; };
    b.is = (k, v) => { filtros.push((r) => (r[k] ?? null) === v); return b; };
    b.not = (k, op, lista) => {
      const vs = String(lista).replace(/[()]/g, '').split(',');
      filtros.push((r) => !vs.includes(r[k]));
      return b;
    };
    b.gte = (k, v) => { filtros.push((r) => r[k] >= v); return b; };
    b.lte = (k, v) => { filtros.push((r) => r[k] <= v); return b; };
    b.gt = (k, v) => { filtros.push((r) => r[k] > v); return b; };
    b.lt = (k, v) => { filtros.push((r) => r[k] < v); return b; };
    b.order = () => b;
    b.range = () => b; /* financeiro le por paginas de 1000 */
    b.limit = () => b;
    const resolver = () => ({ data: (mockBD[tabela] || []).filter((r) => filtros.every((f) => f(r))), error: null });
    b.single = async () => ({ data: resolver().data[0] || null, error: null });
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { getCalendar } = require('../controllers/calendarController');
const financeiro = require('../controllers/financeiroController');

async function chamar(fn, query) {
  const res = { corpo: null, statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (j) => { res.corpo = j; return res; };
  const next = jest.fn();
  await fn({ query, body: {}, params: {}, operator: { id: 'op1', operator_type: 'restaurant' } }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
}

const PERIODO = { inicio: '2026-12-01', fim: '2026-12-31' };

beforeEach(() => {
  mockBD.units = [
    { id: 'mesa1', operator_id: 'op1', status: 'active', name: 'Mesa 1', unit_type: 'table', capacity: 4 },
    { id: 'prato1', operator_id: 'op1', status: 'active', name: 'Cachupa', unit_type: 'menu_item', capacity: 1 },
    { id: 'degust1', operator_id: 'op1', status: 'active', name: 'Menu do Chef', unit_type: 'tasting_menu', capacity: 1 },
  ];
  mockBD.reservations = [
    { id: 'r1', operator_id: 'op1', unit_id: 'mesa1', total_price: 40, status: 'confirmed', source: 'manual',
      check_in: '2026-12-10', check_out: '2026-12-10' },
  ];
});

test('o calendario do restaurante mostra so as mesas, sem pratos nem menus', async () => {
  const res = await chamar(getCalendar, { start: '2026-12-01', end: '2026-12-31' });
  expect(res.corpo.data.units.map((u) => u.id)).toEqual(['mesa1']);
});

test('a lista "por servico" do Financeiro nao inclui pratos nem menus', async () => {
  const res = await chamar(financeiro.unidades, PERIODO);
  expect(res.corpo.data.map((u) => u.id || u.unit_id)).toEqual(['mesa1']);
});

test('a taxa de ocupacao conta so as mesas', async () => {
  const res = await chamar(financeiro.resumo, PERIODO);
  /* 1 mesa ocupada 1 dia em 31: 3%. Com os pratos a contar como unidades dava 1%. */
  expect(res.corpo.data.atual.taxa_ocupacao).toBe(3);
});
