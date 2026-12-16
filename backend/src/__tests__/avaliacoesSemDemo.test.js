/* As avaliacoes das contas demo sao ficticias: nunca podem sair na lista publica como se fossem reais. */
const mockBd = { operators: [], reviews: [], customers: [] };
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: jest.fn((tabela) => {
      const filtros = []; let max = Infinity; const b = {};
      const passa = (f) => { filtros.push(f); return b; };
      b.select = () => b; b.order = () => b;
      b.limit = (n) => { max = n; return b; };
      b.eq = (c, v) => passa((l) => l[c] === v);
      b.neq = (c, v) => passa((l) => l[c] !== v);
      b.in = (c, v) => passa((l) => v.includes(l[c]));
      b.not = (c, op, v) => passa((l) => (op === 'in' ? !v.slice(1, -1).split(',').includes(l[c]) : (l[c] ?? null) !== v));
      b.then = (ok, ko) => Promise.resolve(mockBd.falha === tabela
        ? { data: null, error: new Error('bd em baixo') }
        : { data: mockBd[tabela].filter((l) => filtros.every((f) => f(l))).slice(0, max), error: null }).then(ok, ko);
      return b;
    }),
  },
}));
const { publicReviews } = require('../controllers/publicController');

async function pedir() {
  const res = { json: jest.fn() }; const next = jest.fn();
  await publicReviews({ query: { limit: '2' } }, res, next);
  return { dados: res.json.mock.calls[0]?.[0].data, next };
}
const aval = (id, operator_id) => ({ id, operator_id, customer_id: 'c', rating: 5, comment: 'Bom', is_public: true });

beforeEach(() => {
  mockBd.falha = null;
  mockBd.operators = [{ id: 'demo', name: 'Hotel Demo', is_demo: true }, { id: 'real', name: 'Hotel Real', is_demo: false }];
  mockBd.customers = [{ id: 'c', name: 'Ana' }];
  mockBd.reviews = [aval('d1', 'demo'), aval('d2', 'demo'), aval('r1', 'real')];
});

it('as da demo ficam de fora e nao ocupam o lugar das reais', async () => {
  expect((await pedir()).dados.map((r) => r.id)).toEqual(['r1']);
});
it('sem contas demo continua a funcionar', async () => {
  mockBd.operators = [mockBd.operators[1]]; mockBd.reviews = [aval('r1', 'real')];
  expect((await pedir()).dados).toHaveLength(1);
});
it('se nao souber quais sao as demo, nao mostra nada', async () => {
  mockBd.falha = 'operators';
  const { dados, next } = await pedir();
  expect(dados).toBeUndefined(); expect(next).toHaveBeenCalled();
});
