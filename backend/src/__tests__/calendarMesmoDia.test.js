/* getCalendar: reservas de um so dia (check_in === check_out) tem de aparecer no primeiro dia do periodo. */
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));

const estado = { selects: [] };

const LINHAS = [
  { id: 'tour', check_in: '2026-12-10', check_out: '2026-12-10', status: 'confirmed' },
  { id: 'saiu', check_in: '2026-12-08', check_out: '2026-12-10', status: 'confirmed' },
  { id: 'hotel', check_in: '2026-12-09', check_out: '2026-12-12', status: 'confirmed' },
];

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    const b = {};
    ['eq', 'neq', 'in', 'order'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.select = jest.fn((cols) => { if (tabela === 'reservations') estado.selects.push(cols); return b; });
    b.gt = jest.fn((col, v) => { filtros.push((r) => r[col] > v); return b; });
    b.gte = jest.fn((col, v) => { filtros.push((r) => r[col] >= v); return b; });
    b.lte = jest.fn((col, v) => { filtros.push((r) => r[col] <= v); return b; });
    const resolver = () => {
      if (tabela === 'reservations') return { data: LINHAS.filter((r) => filtros.every((f) => f(r))), error: null };
      return { data: [], error: null };
    };
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { getCalendar } = require('../controllers/calendarController');

async function chamar() {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await getCalendar({ query: { start: '2026-12-10', end: '2026-12-16' }, operator: { id: 'op1' } }, res, next);
  return res;
}

describe('getCalendar', () => {
  beforeEach(() => { estado.selects.length = 0; });

  it('inclui reservas de um so dia no primeiro dia do periodo', async () => {
    const res = await chamar();
    const ids = res.json.mock.calls[0][0].data.reservations.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(['tour', 'hotel']));
    expect(ids).not.toContain('saiu');
  });

  it('pede source e start_time', async () => {
    await chamar();
    expect(estado.selects[0]).toContain('source');
    expect(estado.selects[0]).toContain('start_time');
  });
});
