/* Receitas manuais guardam a moeda em que foram lancadas; o resumo do Financeiro e em euros,
   por isso uma receita em escudos converte-se a taxa fixa (110,265 CVE por euro). */
const { emEur } = require('../helpers/financeiroHelpers');

const mockBD = { units: [], reservations: [], manual_revenues: [] };
const mockColunas = [];
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    const b = {};
    b.select = (cols) => { mockColunas.push([tabela, cols || '']); return b; };
    b.eq = (k, v) => { filtros.push((r) => r[k] === v); return b; };
    b.neq = (k, v) => { filtros.push((r) => r[k] !== v); return b; };
    b.gte = (k, v) => { filtros.push((r) => r[k] >= v); return b; };
    b.lte = (k, v) => { filtros.push((r) => r[k] <= v); return b; };
    b.gt = (k, v) => { filtros.push((r) => r[k] > v); return b; };
    b.in = (k, vs) => { filtros.push((r) => vs.includes(r[k])); return b; };
    b.order = () => b;
    b.range = () => b; /* financeiro le por paginas de 1000 */
    b.limit = () => b;
    b.then = (ok, ko) => Promise.resolve({ data: (mockBD[tabela] || []).filter((r) => filtros.every((f) => f(r))), error: null }).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { resumo, receita, transacoes } = require('../controllers/financeiroController');

async function chamar(fn, query) {
  const res = { corpo: null, statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (j) => { res.corpo = j; return res; };
  const next = jest.fn();
  await fn({ query, operator: { id: 'op1' } }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res;
}

describe('emEur', () => {
  it('escudos convertem a 110,265 e arredondam ao centimo', () => {
    expect(emEur(5500, 'CVE')).toBe(49.88);
    expect(emEur(110265, 'CVE')).toBe(1000);
  });
  it('euros e moeda em falta ficam iguais', () => {
    expect(emEur(30, 'EUR')).toBe(30);
    expect(emEur('12.5', null)).toBe(12.5);
  });
});

describe('resumo com receitas manuais em moedas diferentes', () => {
  beforeEach(() => {
    mockBD.units = [{ id: 'u1', operator_id: 'op1', status: 'active' }];
    mockBD.reservations = [{
      id: 'r1', operator_id: 'op1', unit_id: 'u1', total_price: 100, status: 'checked_out',
      check_in: '2026-12-05', check_out: '2026-12-06', source: 'direct',
    }];
    mockBD.manual_revenues = [
      { operator_id: 'op1', amount: 5500, currency: 'CVE', date: '2026-12-05' },
      { operator_id: 'op1', amount: 20, currency: 'EUR', date: '2026-12-05' },
    ];
  });

  it('soma a receita manual convertida em euros', async () => {
    const res = await chamar(resumo, { inicio: '2026-12-01', fim: '2026-12-31' });
    expect(res.corpo.data.atual.receita_manual).toBe(69.88);
    expect(res.corpo.data.atual.receita).toBe(169.88);
  });
});

describe('grafico de receita com receitas manuais em moedas diferentes', () => {
  it('soma a receita manual convertida em euros no dia dela', async () => {
    mockBD.reservations = [{
      id: 'r1', operator_id: 'op1', total_price: 100, status: 'checked_out', check_in: '2026-12-05', check_out: '2026-12-05',
    }];
    mockBD.manual_revenues = [
      { operator_id: 'op1', amount: 5500, currency: 'CVE', date: '2026-12-05' },
      { operator_id: 'op1', amount: 20, currency: 'EUR', date: '2026-12-06' },
    ];
    const res = await chamar(receita, { inicio: '2026-12-01', fim: '2026-12-31', granularidade: 'day' });
    expect(res.corpo.data).toEqual([
      { periodo: '2026-12-05', receita: 149.88, num_reservas: 1 },
      { periodo: '2026-12-06', receita: 20, num_reservas: 0 },
    ]);
  });
});

describe('transaccoes', () => {
  it('trazem o valor ja pago de cada reserva', async () => {
    mockBD.reservations = [{
      id: 'r1', operator_id: 'op1', total_price: 100, amount_paid: 40, status: 'confirmed',
      check_in: '2026-12-05', check_out: '2026-12-05', payment_status: 'partial', payment_method: 'cash',
    }];
    mockColunas.length = 0;
    const res = await chamar(transacoes, { inicio: '2026-12-01', fim: '2026-12-31' });
    expect(res.corpo.data).toHaveLength(1);
    const [, cols] = mockColunas.find(([t]) => t === 'reservations');
    expect(cols.split(',').map((c) => c.trim())).toContain('amount_paid');
  });
});
