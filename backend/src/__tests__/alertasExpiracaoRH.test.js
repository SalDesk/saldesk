/* Aviso diario de documentos e certificacoes a expirar. */
let mockTabelas;
const mockInsert = jest.fn(() => Promise.resolve({ error: null }));
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: (t) => {
      const q = {
        insert: (linhas) => mockInsert(t, linhas),
        then: (ok, ko) => Promise.resolve(mockTabelas[t] || { data: [], error: null }).then(ok, ko),
      };
      ['select', 'not', 'lte', 'in'].forEach((m) => { q[m] = () => q; });
      return q;
    },
  },
}));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
const { enviarEmail } = require('../helpers/emailHelper');
const { processarAlertasExpiracaoRH } = require('../services/cronService');

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockTabelas = {
    staff_certifications: { data: [{ id: 'c1', name: 'PADI', expiry_date: '2020-01-01', operator_id: 'o1', staff: { name: 'Rui' } }], error: null },
    operators: { data: [{ id: 'o1', name: 'Op', email: 'op@x.test', language: 'pt' }], error: null },
  };
});
afterEach(() => jest.restoreAllMocks());

test('assunto em portugues com acentos e registo do aviso', async () => {
  await processarAlertasExpiracaoRH();
  expect(enviarEmail.mock.calls[0][0].subject).toBe('SalDesk RH: 1 documento(s)/certificação(ões) a expirar');
  expect(mockInsert).toHaveBeenCalledWith('staff_hr_alerts', [expect.objectContaining({ item_id: 'c1' })]);
});

test('sem conseguir ler os avisos ja enviados nao envia nada, para nao repetir emails', async () => {
  mockTabelas.staff_hr_alerts = { data: null, error: { message: 'falhou' } };
  await processarAlertasExpiracaoRH();
  expect(enviarEmail).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalled();
});
