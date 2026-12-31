/* Erros que vem da base de dados: um id mal escrito ou um registo que nao existe sao erros do pedido
   (400/404), nao falhas do servidor; e o texto interno da base de dados nunca chega ao utilizador. */
jest.mock('../services/logStore', () => ({ addLog: jest.fn() }));
const { addLog } = require('../services/logStore');
const errorHandler = require('../middleware/errorHandler');

function chamar(err) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  errorHandler(err, { method: 'PUT', path: '/x', ip: '1.1.1.1' }, res, jest.fn());
  return { status: res.status.mock.calls[0][0], corpo: res.json.mock.calls[0][0] };
}

let spy;
beforeEach(() => { addLog.mockClear(); spy = jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => spy.mockRestore());

it.each([
  ['22P02', 'invalid input syntax for type uuid: "abc"'],
  ['22007', 'invalid input syntax for type date: "nada"'],
  ['22008', 'date/time field value out of range: "2026-13-40"'],
  ['22003', 'numeric field overflow'],
  ['23514', 'new row for relation "reservations" violates check constraint "reservations_source_check"'],
])('valor invalido (%s) e 400 INVALID_VALUE, sem o texto da base de dados', (code, message) => {
  const r = chamar({ code, message });
  expect(r.status).toBe(400);
  expect(r.corpo).toEqual({ error: 'Valor inválido.', code: 'INVALID_VALUE' });
  expect(addLog).not.toHaveBeenCalled();
});

it('registo que nao existe ou e de outro operador e 404 NOT_FOUND', () => {
  const r = chamar({ code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object', details: 'The result contains 0 rows' });
  expect(r.status).toBe(404);
  expect(r.corpo).toEqual({ error: 'Não encontrado.', code: 'NOT_FOUND' });
});

it('PGRST116 com varias linhas continua a ser falha do servidor', () => {
  expect(chamar({ code: 'PGRST116', message: 'x', details: 'The result contains 2 rows' }).status).toBe(500);
});

it('outra falha da base de dados e 500 com texto geral, e o detalhe fica no registo', () => {
  const r = chamar({ code: '42703', message: 'column cms_events.event_date does not exist' });
  expect(r.status).toBe(500);
  expect(r.corpo).toEqual({ error: 'Ocorreu um erro. Tente de novo.', code: 'INTERNAL_ERROR' });
  expect(addLog).toHaveBeenCalledWith(expect.objectContaining({ message: 'column cms_events.event_date does not exist' }));
  expect(spy).toHaveBeenCalled();
});

it('erros com estado proprio mantem a mensagem e o codigo', () => {
  const r = chamar(Object.assign(new Error('PayPal não está configurado'), { status: 400, code: 'PAYPAL_NOT_CONFIGURED' }));
  expect(r).toEqual({ status: 400, corpo: { error: 'PayPal não está configurado', code: 'PAYPAL_NOT_CONFIGURED' } });
});
