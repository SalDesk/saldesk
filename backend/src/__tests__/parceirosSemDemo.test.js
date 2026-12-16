/* Contas de demonstracao nao sao negocios reais: um operador nao as encontra na procura de
   parceiros nem lhes pode enviar um pedido (2026-12-16, ao criar as demos por tipo). */
const mockOps = [];
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: jest.fn((tabela) => {
      const filtros = [];
      const b = {};
      const passa = (f) => { filtros.push(f); return b; };
      b.select = jest.fn(() => b);
      b.limit = jest.fn(() => b);
      b.in = jest.fn(() => b);
      b.or = jest.fn(() => b);
      b.eq = jest.fn((c, v) => passa((l) => l[c] === v));
      b.neq = jest.fn((c, v) => passa((l) => l[c] !== v));
      b.ilike = jest.fn((c, v) => passa((l) => l[c].toLowerCase().includes(v.replace(/%/g, '').toLowerCase())));
      const linhas = () => (tabela === 'operators' ? mockOps.filter((l) => filtros.every((f) => f(l))) : []);
      b.maybeSingle = jest.fn(() => Promise.resolve({ data: linhas()[0] || null, error: null }));
      b.then = (ok, ko) => Promise.resolve({ data: linhas(), error: null }).then(ok, ko);
      return b;
    }),
  },
}));

const { pesquisarOperadores, criarPedidoParceria } = require('../controllers/partnersController');

async function chamar(fn, req) {
  const res = {}; res.status = jest.fn(() => res); res.json = jest.fn(() => res);
  await fn({ operator: { id: 'eu', name: 'Eu' }, query: {}, body: {}, ...req }, res, jest.fn());
  return { status: res.status.mock.calls[0]?.[0] || 200, corpo: res.json.mock.calls[0]?.[0] };
}

beforeEach(() => {
  mockOps.length = 0;
  mockOps.push(
    { id: 'real', name: 'Hotel Real', onboarding_complete: true, is_demo: false },
    { id: 'demo', name: 'Hotel Demo', onboarding_complete: true, is_demo: true },
  );
});

it('a procura so devolve operadores reais', async () => {
  const { corpo } = await chamar(pesquisarOperadores, { query: { q: 'hotel' } });
  expect(corpo.data.map((o) => o.id)).toEqual(['real']);
});

it('nao se pode pedir parceria a uma conta demo', async () => {
  const r = await chamar(criarPedidoParceria, { body: { partner_operator_id: 'demo' } });
  expect(r).toMatchObject({ status: 404, corpo: { code: 'NOT_FOUND' } });
});
