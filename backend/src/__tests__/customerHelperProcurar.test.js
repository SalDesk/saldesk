/* procurarClientePorEmail: procura sem criar, com o email normalizado como obterOuCriarCliente. */
const mockFiltros = [];
let mockDevolve = null;

jest.mock('../config/supabase', () => {
  const b = {};
  b.select = jest.fn(() => b);
  b.eq = jest.fn((col, v) => { mockFiltros.push([col, v]); return b; });
  b.maybeSingle = jest.fn(() => Promise.resolve({ data: mockDevolve, error: null }));
  b.insert = jest.fn(() => { throw new Error('nao devia criar'); });
  return { supabaseAdmin: { from: jest.fn(() => b) } };
});
jest.mock('../helpers/languageHelper', () => ({ detectarIdioma: jest.fn() }));
jest.mock('../controllers/loyaltyController', () => ({ obterConfigActiva: jest.fn() }));

const { procurarClientePorEmail } = require('../helpers/customerHelper');

beforeEach(() => { mockFiltros.length = 0; mockDevolve = null; });

it('procura pelo operador e pelo email em minusculas e sem espacos', async () => {
  mockDevolve = { id: 'c1' };
  const c = await procurarClientePorEmail('op1', '  Maria@Example.COM ');
  expect(c).toEqual({ id: 'c1' });
  expect(mockFiltros).toEqual(expect.arrayContaining([['operator_id', 'op1'], ['email', 'maria@example.com']]));
});

it('devolve null quando nao existe ou quando o email vem vazio', async () => {
  expect(await procurarClientePorEmail('op1', 'x@example.com')).toBeNull();
  expect(await procurarClientePorEmail('op1', '   ')).toBeNull();
  expect(await procurarClientePorEmail('op1', undefined)).toBeNull();
});
