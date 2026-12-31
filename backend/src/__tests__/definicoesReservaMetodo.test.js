/* Definicoes, bloco 1 (verificacao de 2026-12-09): a reserva publica recusa PayPal ou Vinti4 quando o
   operador nao os configurou, antes de criar a reserva e de prender o lugar. */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../helpers/bookingHelpers', () => ({
  perdeuOLugar: jest.fn(() => Promise.resolve(false)),
  ocupaDiaInteiro: jest.requireActual('../helpers/bookingHelpers').ocupaDiaInteiro,
  verificarDisponibilidade: jest.fn(() => Promise.resolve(true)),
  verificarLugarDia: jest.fn(() => Promise.resolve(true)),
  parseUnitMeta: jest.fn(() => ({})),
  calcularPreco: jest.fn(),
  DEFAULT_SEATING_MINUTES: 90,
  precoActividade: jest.requireActual('../helpers/bookingHelpers').precoActividade,
}));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })) }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/languageHelper', () => ({ detectarIdioma: jest.fn(() => 'pt') }));
jest.mock('../helpers/emailTemplates', () => ({
  confirmacaoClienteEmail: jest.fn(() => ({ subject: 's', html: 'h', text: 't' })),
  notificacaoOperadorEmail: jest.fn(() => ({ subject: 's', html: 'h', text: 't' })),
}));
jest.mock('../controllers/vouchersController', () => ({
  validarVoucher: jest.fn(() => Promise.resolve({ valid: true, discount: 10, voucherId: 'v1' })),
  registarUsoVoucher: jest.fn(() => Promise.resolve()),
}));
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));

const estado = { operador: null, inseridas: [], notificacoes: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { tabela, linha: null };
    ['select', 'eq', 'order', 'in', 'limit', 'or', 'gte', 'ilike'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.insert = jest.fn((linha) => {
      b.linha = linha;
      if (tabela === 'reservations') estado.inseridas.push(linha);
      if (tabela === 'notifications') estado.notificacoes.push(linha);
      return b;
    });
    const resolver = () => {
      if (tabela === 'operators') return { data: estado.operador, error: null };
      if (tabela === 'units') return { data: { id: 'u1', name: 'Volta a ilha', base_price: 40, operator_id: 'op1', status: 'active' }, error: null };
      if (tabela === 'reservations') return b.linha ? { data: { id: 'r1', ...b.linha }, error: null } : { data: [], error: null };
      return { data: null, error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { criarReserva } = require('../controllers/publicController');

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-30T12:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask'] });
  jest.clearAllMocks();
  estado.operador = { id: 'op1', name: 'Sal Aventura', slug: 'demo', email: 'op@exemplo.cv', currency: 'EUR', operator_type: 'activity', auto_confirm_bookings: true };
  estado.inseridas = [];
  estado.notificacoes = [];
});
afterEach(() => { jest.useRealTimers(); });

async function reservar(extra) {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await criarReserva({
    params: { slug: 'demo' },
    body: { unit_id: 'u1', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', check_in: '2026-12-01', guests: 2, ...extra },
  }, res, next);
  expect(next).not.toHaveBeenCalled();
  return { status: res.status.mock.calls[0][0], corpo: res.json.mock.calls[0][0] };
}

describe('criarReserva: metodo de pagamento nao configurado', () => {
  it.each(['paypal', 'sisp'])('%s sem credenciais: 400, em portugues e ingles, sem criar reserva', async (metodo) => {
    const { status, corpo } = await reservar({ payment_method: metodo });
    expect(status).toBe(400);
    expect(corpo.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
    expect(corpo.error).toMatch(/não está disponível/);
    expect(corpo.message_en).toMatch(/not available/);
    expect(estado.inseridas).toHaveLength(0);
  });

  it('PayPal com credenciais completas: reserva criada com o lugar retido', async () => {
    estado.operador = { ...estado.operador, paypal_client_id_enc: 'iv:aa', paypal_client_secret_enc: 'iv:bb' };
    const { status } = await reservar({ payment_method: 'paypal' });
    expect(status).toBe(201);
    expect(estado.inseridas[0].payment_method).toBe('paypal');
  });

  it('pagar no local continua sempre possivel', async () => {
    const { status } = await reservar({ payment_method: 'cash' });
    expect(status).toBe(201);
  });
});
