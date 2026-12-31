/* Pagina publica: tres problemas graves (verificacao de 2026-12-08).
   1. Hotel e rent-a-car: o total da pagina vem do servidor (quote-stay), com o mesmo calculo da reserva.
   2. Subscricao inactiva: a pagina fica visivel, mas reservas e pagamentos online fecham.
   3. Reserva publica: datas de estadia limitadas (30 noites/dias, hoje ate 18 meses), email e pessoas validados. */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../helpers/bookingHelpers', () => ({
  ...jest.requireActual('../helpers/bookingHelpers'),
  verificarDisponibilidade: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })) }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/languageHelper', () => ({ detectarIdioma: jest.fn(() => 'pt') }));
jest.mock('../helpers/emailTemplates', () => ({
  confirmacaoClienteEmail: jest.fn(() => ({ subject: 's', html: 'h', text: 't' })),
  notificacaoOperadorEmail: jest.fn(() => ({ subject: 's', html: 'h', text: 't' })),
}));
jest.mock('../controllers/vouchersController', () => ({ registarUsoVoucher: jest.fn(() => Promise.resolve()) }));
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/descontoActividade', () => ({
  escolherDesconto: jest.fn(async ({ total, voucherCode }) => (voucherCode === 'MENOS20'
    ? { total: total - 20, before: total, line: { type: 'discount', description: 'Codigo MENOS20', quantity: 1, total: -20 }, voucherId: 'v1', voucherIgnored: false, error: null }
    : { total, before: null, line: null, voucherId: null, voucherIgnored: false, error: null })),
}));

const estado = { operador: null, unidade: null, inseridas: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { linha: null };
    ['select', 'eq', 'neq', 'order', 'in', 'limit', 'or', 'gte', 'lte', 'gt', 'lt', 'ilike', 'not', 'is', 'update'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.insert = jest.fn((linha) => { b.linha = linha; if (tabela === 'reservations') estado.inseridas.push(linha); return b; });
    const resolver = () => {
      if (tabela === 'operators') return { data: estado.operador, error: null };
      if (tabela === 'units') return { data: estado.unidade, error: null };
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

const { criarReserva, cotarEstadia, getOperador } = require('../controllers/publicController');
const { validarDatasEstadia, precoEstadia } = require('../helpers/reservaEstadia');
const { emailValido, pessoasValidas, reservasAbertas } = require('../helpers/reservaPublica');
const { hojeCaboVerde } = require('../helpers/pedidoAvaliacao');

/* Datas relativas a hoje (Cabo Verde), para os testes nao envelhecerem */
function dia(offset) {
  const d = new Date(`${hojeCaboVerde()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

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
  return { status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200, corpo: res.json.mock.calls[0][0] };
}
const reservar = (body) => chamar(criarReserva, {
  params: { slug: 'demo' },
  body: { unit_id: 'u1', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', guests: 2, payment_method: 'cash', ...body },
});

/* Quarto a 100 por noite com +30% em todas as noites (regra de epoca alta) */
const QUARTO = {
  id: 'u1', name: 'Quarto Mar', base_price: 100, operator_id: 'op1', status: 'active', unit_type: 'room', capacity: 2,
  pricing_rules: [{ active: true, modifier_type: 'percentage', price_modifier: 30 }],
};

beforeEach(() => {
  jest.clearAllMocks();
  estado.operador = {
    id: 'op1', name: 'Hotel Sal', slug: 'demo', email: 'op@exemplo.cv', currency: 'EUR', operator_type: 'hotel',
    auto_confirm_bookings: true, plan_status: 'active', trial_ends_at: null, plan_paid_until: null,
  };
  estado.unidade = { ...QUARTO };
  estado.inseridas = [];
});

describe('regras: datas de estadia', () => {
  it('aceita de hoje ate 30 noites', () => {
    expect(validarDatasEstadia(dia(0), dia(30))).toBeNull();
  });
  it.each([
    ['passado', () => [dia(-1), dia(2)], 'DATE_IN_PAST'],
    ['mais de 30 noites', () => [dia(1), dia(32)], 'STAY_TOO_LONG'],
    ['dez anos', () => [dia(1), dia(3650)], 'STAY_TOO_LONG'],
    ['mais de 18 meses a frente', () => [dia(600), dia(602)], 'DATE_TOO_FAR'],
    ['saida antes da entrada', () => [dia(5), dia(5)], 'INVALID_DATES'],
    ['formato errado', () => ['amanha', dia(2)], 'INVALID_DATES'],
    ['data impossivel', () => ['2027-02-30', '2027-03-02'], 'INVALID_DATES'],
  ])('%s e recusado', (_n, datas, code) => {
    const [a, b] = datas();
    expect(validarDatasEstadia(a, b).code).toBe(code);
  });
  it('rent-a-car fala em dias', () => {
    expect(validarDatasEstadia(dia(1), dia(40), { rentacar: true }).message_pt).toMatch(/30 dias/);
  });
});

describe('regras: email, pessoas e plano', () => {
  it('email', () => {
    expect(emailValido('ana@exemplo.cv')).toBe(true);
    for (const e of ['', 'ana', 'ana@', 'ana@x', 'a b@x.cv', null, `${'a'.repeat(250)}@x.cv`]) expect(emailValido(e)).toBe(false);
  });
  it('pessoas de 1 a 100', () => {
    expect(pessoasValidas('4')).toBe(4);
    for (const p of [0, -3, 101, 'abc', 2.5]) expect(pessoasValidas(p)).toBeNull();
  });
  it('plano', () => {
    expect(reservasAbertas({ plan_status: 'active' })).toBe(true);
    expect(reservasAbertas({ plan_status: 'suspended' })).toBe(false);
    expect(reservasAbertas({ plan_status: 'cancelled' })).toBe(false);
    expect(reservasAbertas({ plan_status: 'trial', trial_ends_at: '2020-01-01' })).toBe(false);
    expect(reservasAbertas({ plan_status: 'trial', trial_ends_at: '2999-01-01' })).toBe(true);
    expect(reservasAbertas(null)).toBe(false);
  });
});

describe('1. hotel e rent-a-car: a pagina mostra o que se cobra', () => {
  it('precoEstadia aplica as regras de preco e o motorista', () => {
    expect(precoEstadia(QUARTO, dia(1), dia(4)).total).toBe(390);
    const carro = { id: 'c1', base_price: 50, pricing_rules: [], description: JSON.stringify({ chauffeur_daily_rate: 30 }) };
    const r = precoEstadia(carro, dia(1), dia(3), { rentacar: true, driverIncluded: true });
    expect(r).toMatchObject({ total: 160, dias: 2, chauffeurPrice: 60 });
  });

  it('cotacao e reserva dao o mesmo total, com regra de preco e codigo de desconto', async () => {
    const cot = await chamar(cotarEstadia, {
      params: { slug: 'demo', unitId: 'u1' }, query: { check_in: dia(1), check_out: dia(4), voucher: 'MENOS20' },
    });
    expect(cot.corpo.data).toMatchObject({ total: 370, before: 390, dias: 3, error: null });
    const r = await reservar({ check_in: dia(1), check_out: dia(4), voucher_code: 'MENOS20' });
    expect(r.status).toBe(201);
    expect(estado.inseridas[0].total_price).toBe(370);
  });

  it('cotacao com datas invalidas devolve o erro, sem total', async () => {
    const cot = await chamar(cotarEstadia, { params: { slug: 'demo', unitId: 'u1' }, query: { check_in: dia(1), check_out: dia(60) } });
    expect(cot.corpo.data).toMatchObject({ total: 0, error: { code: 'STAY_TOO_LONG' } });
  });

  it('cotacao so existe para hotel e rent-a-car', async () => {
    estado.operador.operator_type = 'activity';
    const cot = await chamar(cotarEstadia, { params: { slug: 'demo', unitId: 'u1' }, query: { check_in: dia(1), check_out: dia(2) } });
    expect(cot.status).toBe(404);
  });
});

describe('2. subscricao inactiva: pagina visivel, reservas fechadas', () => {
  it.each([['suspended'], ['cancelled']])('plano %s recusa a reserva sem gravar nada', async (plan_status) => {
    estado.operador.plan_status = plan_status;
    const r = await reservar({ check_in: dia(1), check_out: dia(2) });
    expect(r.status).toBe(403);
    expect(r.corpo.code).toBe('BOOKINGS_CLOSED');
    expect(estado.inseridas).toHaveLength(0);
  });

  it('trial expirado sem pagamento recusa a reserva', async () => {
    Object.assign(estado.operador, { plan_status: 'trial', trial_ends_at: '2020-01-01T00:00:00Z' });
    const r = await reservar({ check_in: dia(1), check_out: dia(2) });
    expect(r.status).toBe(403);
  });

  it('a pagina continua a abrir, com booking_open e sem os campos do plano', async () => {
    estado.operador.plan_status = 'suspended';
    const r = await chamar(getOperador, { params: { slug: 'demo' } });
    expect(r.status).toBe(200);
    expect(r.corpo.data.operator.booking_open).toBe(false);
    expect(r.corpo.data.operator).not.toHaveProperty('plan_status');
    expect(r.corpo.data.operator).not.toHaveProperty('trial_ends_at');
    estado.operador.plan_status = 'active';
    const ok = await chamar(getOperador, { params: { slug: 'demo' } });
    expect(ok.corpo.data.operator.booking_open).toBe(true);
  });
});

describe('3. reserva publica validada', () => {
  it('quarto bloqueado 10 anos e recusado', async () => {
    const r = await reservar({ check_in: dia(0), check_out: dia(3650) });
    expect(r.status).toBe(400);
    expect(r.corpo.code).toBe('STAY_TOO_LONG');
    expect(r.corpo.message_en).toMatch(/30 nights/);
    expect(estado.inseridas).toHaveLength(0);
  });

  it('entrada no passado e recusada', async () => {
    const r = await reservar({ check_in: dia(-2), check_out: dia(1) });
    expect(r.corpo.code).toBe('DATE_IN_PAST');
  });

  it('email invalido e recusado antes de enviar seja o que for', async () => {
    const r = await reservar({ check_in: dia(1), check_out: dia(2), customer_email: 'nao-e-email' });
    expect(r.status).toBe(400);
    expect(r.corpo.code).toBe('INVALID_EMAIL');
    expect(estado.inseridas).toHaveLength(0);
  });

  it.each([[-3], [0], ['abc'], [99999]])('hospedes %p recusados', async (guests) => {
    const r = await reservar({ check_in: dia(1), check_out: dia(2), guests });
    expect(r.status).toBe(400);
    expect(r.corpo.code).toBe('INVALID_GUESTS');
  });

  it('reserva valida grava o numero de hospedes como numero', async () => {
    const r = await reservar({ check_in: dia(1), check_out: dia(3), guests: '2' });
    expect(r.status).toBe(201);
    expect(estado.inseridas[0]).toMatchObject({ guests: 2, total_price: 260 });
  });
});

describe('actividade: um so dia, seja qual for a data de fim enviada', () => {
  beforeEach(() => {
    estado.operador = { ...estado.operador, operator_type: 'activity' };
    estado.unidade = { id: 'u1', name: 'Volta a ilha', base_price: 40, operator_id: 'op1', status: 'active', unit_type: 'tour', capacity: 10, pricing_rules: [], description: '{}' };
  });
  it.each([1, 2, 3650])('fim %i dia(s) depois: preco por pessoa', async (n) => {
    const r = await reservar({ check_in: dia(1), check_out: dia(1 + n), guests: 8 });
    expect(r.status).toBe(201);
    expect(estado.inseridas[0].total_price).toBe(320);
  });
  it.each([1, 3650])('fim %i dia(s) depois: so ocupa o dia do passeio', async (n) => {
    const r = await reservar({ check_in: dia(1), check_out: dia(1 + n), guests: 8 });
    expect(r.status).toBe(201);
    expect(estado.inseridas[0]).toMatchObject({ check_in: dia(1), check_out: dia(1) });
  });
});
