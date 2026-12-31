/* Cron: expirarRetencoes chama a expiracao e nunca deixa o erro escapar. */
jest.mock('node-cron', () => ({ schedule: jest.fn() }));
jest.mock('../services/pedidoAvaliacaoService', () => ({ enviarPedidosAutomaticos: jest.fn() }));
jest.mock('../config/supabase', () => ({ supabaseAdmin: { from: jest.fn() } }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn() }));
jest.mock('../messaging/service', () => ({ enfileirarAutomacao: jest.fn() }));
jest.mock('../messaging/context', () => ({ nomeDoGuia: jest.fn() }));
jest.mock('../helpers/lugarRetido', () => ({ expirarReservasNaoPagas: jest.fn() }));

const cron = require('node-cron');
const { expirarReservasNaoPagas } = require('../helpers/lugarRetido');
const { supabaseAdmin } = require('../config/supabase');
const { expirarRetencoes, expirarRetidosGyg, iniciarCron } = require('../services/cronService');

beforeEach(() => { jest.clearAllMocks(); });

test('expirarRetencoes chama expirarReservasNaoPagas', async () => {
  expirarReservasNaoPagas.mockResolvedValue(0);
  await expirarRetencoes();
  expect(expirarReservasNaoPagas).toHaveBeenCalledTimes(1);
});

test('expirarRetencoes engole o erro', async () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  expirarReservasNaoPagas.mockRejectedValue(new Error('falhou'));
  await expect(expirarRetencoes()).resolves.toBeUndefined();
  spy.mockRestore();
});

test('esta agendada de 5 em 5 minutos', () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  iniciarCron();
  expect(cron.schedule).toHaveBeenCalledWith('*/5 * * * *', expirarRetencoes, { timezone: 'Atlantic/Cape_Verde' });
});

describe('expirarRetidosGyg', () => {
  let log;
  let erro;
  beforeEach(() => {
    log = jest.spyOn(console, 'log').mockImplementation(() => {});
    erro = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { log.mockRestore(); erro.mockRestore(); });

  function responder(resposta) {
    const b = {};
    ['update', 'eq', 'lt'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.select = jest.fn(() => resposta());
    supabaseAdmin.from.mockReturnValue(b);
  }

  test('devolve quantos mudaram e so regista acima de zero', async () => {
    responder(() => Promise.resolve({ data: [{ id: 'a' }, { id: 'b' }], error: null }));
    expect(await expirarRetidosGyg()).toBe(2);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('2 retido(s)'));
    log.mockClear();
    responder(() => Promise.resolve({ data: [], error: null }));
    expect(await expirarRetidosGyg()).toBe(0);
    expect(log).not.toHaveBeenCalled();
  });

  test('um erro da BD ou uma excepcao ficam no log e nunca escapam', async () => {
    responder(() => Promise.resolve({ data: null, error: { message: 'bd em baixo' } }));
    expect(await expirarRetidosGyg()).toBe(0);
    responder(() => Promise.reject(new Error('rede')));
    expect(await expirarRetidosGyg()).toBe(0);
    expect(erro.mock.calls.map((c) => c[1])).toEqual(['bd em baixo', 'rede']);
  });

  test('esta agendada de 5 em 5 minutos', () => {
    iniciarCron();
    expect(cron.schedule).toHaveBeenCalledWith('*/5 * * * *', expirarRetidosGyg, { timezone: 'Atlantic/Cape_Verde' });
  });
});
