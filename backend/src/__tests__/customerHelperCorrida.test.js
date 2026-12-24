/* obterOuCriarCliente: dois pedidos iguais ao mesmo tempo (book repetido da GYG) criam um so cliente. */
const mockBd = { leituras: [], erroInsert: null };

jest.mock('../config/supabase', () => {
  const b = {};
  ['select', 'eq', 'insert'].forEach((m) => { b[m] = jest.fn(() => b); });
  b.maybeSingle = jest.fn(() => Promise.resolve({ data: mockBd.leituras.shift() || null, error: null }));
  b.single = jest.fn(() => Promise.resolve({ data: null, error: mockBd.erroInsert }));
  return { supabaseAdmin: { from: jest.fn(() => b) } };
});
jest.mock('../helpers/languageHelper', () => ({ detectarIdioma: jest.fn() }));
jest.mock('../controllers/loyaltyController', () => ({ obterConfigActiva: jest.fn() }));

const { obterOuCriarCliente } = require('../helpers/customerHelper');

const pedir = () => obterOuCriarCliente('op1', { name: 'Ana', email: 'Ana@exemplo.cv', phone: null, country_code: null });

it('devolve o cliente que o outro pedido acabou de criar', async () => {
  mockBd.leituras = [null, { id: 'c1' }];
  mockBd.erroInsert = { code: '23505', message: 'customers_operator_id_email_key' };
  expect(await pedir()).toEqual({ id: 'c1' });
});

it('outro erro, ou um duplicado que nao se encontra, segue para quem chamou', async () => {
  mockBd.leituras = [null, { id: 'c1' }];
  mockBd.erroInsert = { code: '08006', message: 'ligacao' };
  await expect(pedir()).rejects.toBe(mockBd.erroInsert);
  mockBd.leituras = [];
  mockBd.erroInsert = { code: '23505', message: 'outro' };
  await expect(pedir()).rejects.toBe(mockBd.erroInsert);
});
