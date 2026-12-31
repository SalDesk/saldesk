/* A matricula, os quilometros, as validades e o historico de manutencao das viaturas saiam nas respostas
   publicas (teste de todas as areas, 2026-12-31). */
const mockMeta = JSON.stringify({
  brand: 'Suzuki', seats: 4, plate: 'SL-11-AA', current_km: 42000, next_revision_km: 50000,
  seguro_expiry: '2027-03-01', inspecao_expiry: '2027-04-01', iuc_expiry: '2027-05-01',
  maintenance_history: [{ notes: 'travoes', cost: 90 }],
});
jest.mock('../config/supabase', () => {
  const op = { id: 'op1', name: 'Rent', slug: 'rent', operator_type: 'rentacar', onboarding_complete: true, plan: 'pro', plan_status: 'active' };
  const jipe = { id: 'u1', name: 'Jipe', operator_id: 'op1', status: 'active', base_price: 40, images: [], ota_product_ids: { gyg: 'X1' }, description: mockMeta };
  const construir = (tabela) => {
    const b = {};
    ['select', 'eq', 'neq', 'order', 'in', 'limit', 'or', 'gte', 'lte', 'gt', 'lt', 'not', 'is', 'range'].forEach((m) => { b[m] = () => b; });
    const lista = { operators: [op], units: [jipe] }[tabela] || [];
    b.single = () => Promise.resolve({ data: lista[0] || null, error: null });
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve({ data: lista, error: null, count: 0 }).then(ok, ko);
    return b;
  };
  return { supabaseAdmin: { from: (t) => construir(t) } };
});

const { descricaoPublica } = require('../helpers/descricaoPublica');
const { getOperador, getUnit } = require('../controllers/publicController');
const { getDiscoverCatalog } = require('../services/discoverCatalogService');

const INTERNOS = /SL-11-AA|42000|50000|2027-0|travoes|"plate"|maintenance_history/;
async function chamar(fn, params) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res), set: jest.fn(() => res) };
  const next = jest.fn();
  await fn({ params, query: {}, headers: {} }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return JSON.stringify(res.json.mock.calls[0][0]);
}

it('tira so os dados internos e deixa o resto', () => {
  expect(JSON.parse(descricaoPublica(mockMeta))).toEqual({ brand: 'Suzuki', seats: 4 });
});
it.each([['Texto livre'], [null], [''], ['{"plate" partido']])('descricao que nao e um objecto fica igual: %s', (d) => {
  expect(descricaoPublica(d)).toBe(d);
});
it('a pagina do operador nao mostra os dados internos', async () => {
  const t = await chamar(getOperador, { slug: 'rent' });
  expect(t).toContain('Suzuki');
  expect(t).not.toMatch(INTERNOS);
});
it('a pagina do servico e os semelhantes tambem nao', async () => {
  const t = await chamar(getUnit, { slug: 'rent', unitId: 'u1' });
  expect(t).toContain('Suzuki');
  expect(t).not.toMatch(INTERNOS);
  expect(JSON.parse(t).data.unit).not.toHaveProperty('ota_product_ids');
});
it('o catalogo do Discover tambem nao', async () => {
  const t = JSON.stringify(await getDiscoverCatalog());
  expect(t).toContain('Suzuki');
  expect(t).not.toMatch(INTERNOS);
});
