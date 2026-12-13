/* Definicoes, bloco 1 (verificacao de 2026-12-09): a pagina publica so oferece PayPal e Vinti4
   quando o operador configurou as credenciais completas (Definicoes > Pagamentos). Antes, 27 de 28
   operadores mostravam as duas opcoes sem as ter: a reserva ficava criada, o lugar preso 30 minutos
   e so depois o cliente via o erro. */
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));

const estado = { operador: null, unidade: null };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { tabela };
    ['select', 'eq', 'neq', 'order', 'in', 'limit', 'or', 'gte', 'lte', 'gt', 'lt', 'not', 'is'].forEach((m) => { b[m] = jest.fn(() => b); });
    const resolver = () => {
      if (tabela === 'operators') return { data: estado.operador, error: null };
      if (tabela === 'units') return { data: estado.unidade, error: null };
      return { data: [], count: 0, error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)), rpc: jest.fn() } };
});

const { metodosDisponiveis, metodoIndisponivel, separarCredenciais } = require('../helpers/metodosPagamento');
const { getOperador, getUnit } = require('../controllers/publicController');

const CREDENCIAIS_PAYPAL = { paypal_client_id_enc: 'iv:aa', paypal_client_secret_enc: 'iv:bb' };
const CREDENCIAIS_SISP = { sisp_merchant_id_enc: 'iv:cc', sisp_api_key_enc: 'iv:dd' };

function resposta() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}
async function chamar(fn, req) {
  const res = resposta();
  const next = jest.fn();
  await fn(req, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return res.json.mock.calls[0][0];
}

beforeEach(() => {
  estado.operador = {
    id: 'op1', name: 'Sal Aventura', slug: 'demo', operator_type: 'activity', onboarding_complete: true,
    plan_status: 'active', trial_ends_at: null, plan_paid_until: null, currency: 'EUR',
  };
  estado.unidade = { id: 'u1', name: 'Volta a ilha', operator_id: 'op1', status: 'active', base_price: 40 };
});

describe('metodosDisponiveis', () => {
  it('sem credenciais: nem PayPal nem Vinti4', () => {
    expect(metodosDisponiveis({})).toEqual({ paypal: false, sisp: false });
    expect(metodosDisponiveis(null)).toEqual({ paypal: false, sisp: false });
  });
  it('so conta quando as duas partes estao guardadas', () => {
    expect(metodosDisponiveis({ paypal_client_id_enc: 'x' })).toEqual({ paypal: false, sisp: false });
    expect(metodosDisponiveis({ sisp_merchant_id_enc: 'x' })).toEqual({ paypal: false, sisp: false });
    expect(metodosDisponiveis({ ...CREDENCIAIS_PAYPAL, ...CREDENCIAIS_SISP })).toEqual({ paypal: true, sisp: true });
  });
});

describe('metodoIndisponivel', () => {
  it('pagar no local esta sempre disponivel', () => {
    expect(metodoIndisponivel('cash', { paypal: false, sisp: false })).toBe(false);
    expect(metodoIndisponivel(undefined, { paypal: false, sisp: false })).toBe(false);
  });
  it('PayPal e Vinti4 so com credenciais', () => {
    expect(metodoIndisponivel('paypal', { paypal: false, sisp: true })).toBe(true);
    expect(metodoIndisponivel('sisp', { paypal: true, sisp: false })).toBe(true);
    expect(metodoIndisponivel('paypal', { paypal: true, sisp: false })).toBe(false);
  });
});

describe('separarCredenciais', () => {
  it('tira as colunas cifradas e devolve so os metodos', () => {
    const { operador, metodos } = separarCredenciais({ id: 'op1', ...CREDENCIAIS_PAYPAL, sisp_merchant_id_enc: 'x' });
    expect(operador).toEqual({ id: 'op1' });
    expect(metodos).toEqual({ paypal: true, sisp: false });
  });
});

describe('pagina publica: metodos de pagamento do operador', () => {
  it('getOperador diz que metodos ha e nunca devolve as credenciais', async () => {
    estado.operador = { ...estado.operador, ...CREDENCIAIS_PAYPAL };
    const corpo = await chamar(getOperador, { params: { slug: 'demo' } });
    const op = corpo.data.operator;
    expect(op.payment_methods).toEqual({ paypal: true, sisp: false });
    expect(JSON.stringify(op)).not.toMatch(/_enc/);
  });

  it('getUnit tambem', async () => {
    estado.operador = { ...estado.operador, ...CREDENCIAIS_SISP };
    const corpo = await chamar(getUnit, { params: { slug: 'demo', unitId: 'u1' } });
    const op = corpo.data.operator;
    expect(op.payment_methods).toEqual({ paypal: false, sisp: true });
    expect(JSON.stringify(op)).not.toMatch(/_enc/);
  });
});
