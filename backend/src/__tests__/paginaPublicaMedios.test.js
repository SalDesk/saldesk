/* Pagina publica, problemas medios (verificacao de 2026-12-08): regras da reserva publica.
   - datas passadas recusadas em actividades e restaurantes (e a hora ja passada da mesa de hoje);
   - hotel: hospedes acima da lotacao do quarto recusados;
   - widget "Disponibilidade em tempo real": actividades usam a regra do calendario (vagas por horario);
   - corrida pelo ultimo lugar: a reserva que perde e desfeita com 409;
   - email ao operador com o total cobrado (depois do desconto);
   - formulario de contacto valida e deixa o operador responder ao visitante;
   - codigo de desconto vale ate ao fim do ultimo dia. */
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../helpers/bookingHelpers', () => ({
  ...jest.requireActual('../helpers/bookingHelpers'),
  verificarDisponibilidade: jest.fn(() => Promise.resolve(true)),
  verificarDisponibilidadeSlot: jest.fn(() => Promise.resolve(true)),
  verificarDisponibilidadeMesa: jest.fn(() => Promise.resolve(true)),
  listarMesasDisponiveis: jest.fn(() => Promise.resolve([])),
  diasLivresDoMes: jest.fn(),
  perdeuOLugar: jest.fn(() => Promise.resolve(false)),
}));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(() => Promise.resolve({ id: 'cli1' })) }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/languageHelper', () => ({ detectarIdioma: jest.fn(() => 'pt') }));
jest.mock('../helpers/emailTemplates', () => ({
  confirmacaoClienteEmail: jest.fn(() => ({ subject: 's', html: 'h', text: 't' })),
  notificacaoOperadorEmail: jest.fn(() => ({ subject: 's', html: 'h', text: 't' })),
}));
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/descontoActividade', () => ({
  escolherDesconto: jest.fn(async ({ total, voucherCode }) => (voucherCode === 'MENOS20'
    ? { total: total - 20, before: total, line: null, voucherId: 'v1', voucherIgnored: false, error: null }
    : { total, before: null, line: null, voucherId: null, voucherIgnored: false, error: null })),
}));

const estado = { operador: null, unidade: null, voucher: null, inseridas: [], apagadas: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { linha: null, apagar: false, filtros: {} };
    ['select', 'neq', 'order', 'in', 'limit', 'or', 'gte', 'lte', 'gt', 'lt', 'ilike', 'not', 'is', 'update', 'upsert'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.eq = jest.fn((k, v) => { b.filtros[k] = v; return b; });
    b.insert = jest.fn((linha) => { b.linha = linha; if (tabela === 'reservations') estado.inseridas.push(linha); return b; });
    b.delete = jest.fn(() => { b.apagar = true; return b; });
    const resolver = () => {
      if (b.apagar) { estado.apagadas.push({ tabela, ...b.filtros }); return { data: null, error: null }; }
      if (tabela === 'operators') return { data: estado.operador, error: null };
      if (tabela === 'units') return { data: estado.unidade, error: null };
      if (tabela === 'vouchers') return { data: estado.voucher, error: null };
      if (tabela === 'reservations') return b.linha ? { data: { id: 'r1', created_at: 'agora', ...b.linha }, error: null } : { data: [], error: null };
      return { data: null, error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)), rpc: jest.fn(() => Promise.resolve({ data: true, error: null })) } };
});

const {
  criarReserva, verificarDisponibilidadePublica, verificarDisponibilidadeRestaurantePublica, slugContact,
} = require('../controllers/publicController');
const { validarVoucher } = require('../controllers/vouchersController');
const bookingHelpers = require('../helpers/bookingHelpers');
const { enviarEmail } = require('../helpers/emailHelper');
const { notificacaoOperadorEmail } = require('../helpers/emailTemplates');
const { hojeCaboVerde } = require('../helpers/pedidoAvaliacao');

function dia(offset) {
  const d = new Date(`${hojeCaboVerde()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

async function chamar(fn, req) {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await fn({ params: { slug: 'demo' }, query: {}, body: {}, ...req }, res, next);
  if (next.mock.calls.length) throw next.mock.calls[0][0];
  return { status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200, corpo: res.json.mock.calls[0][0] };
}
const reservar = (body) => chamar(criarReserva, {
  body: { unit_id: 'u1', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', guests: 2, payment_method: 'cash', ...body },
});

const OPERADOR = {
  id: 'op1', name: 'Sal Aventura', slug: 'demo', email: 'op@exemplo.cv', currency: 'EUR', operator_type: 'activity',
  auto_confirm_bookings: true, plan_status: 'active', trial_ends_at: null, plan_paid_until: null,
};
const PASSEIO = {
  id: 'u1', name: 'Passeio', base_price: 45, operator_id: 'op1', status: 'active', unit_type: 'tour', capacity: 8,
  pricing_rules: [], description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 8 }] }),
};

beforeEach(() => {
  jest.clearAllMocks();
  estado.operador = { ...OPERADOR };
  estado.unidade = { ...PASSEIO };
  estado.voucher = null;
  estado.inseridas = [];
  estado.apagadas = [];
});

describe('datas passadas', () => {
  it('actividade num dia que ja passou e recusada sem gravar', async () => {
    const r = await reservar({ check_in: dia(-1), tour_time: '09:00' });
    expect(r.status).toBe(400);
    expect(r.corpo.code).toBe('DATE_IN_PAST');
    expect(estado.inseridas).toHaveLength(0);
  });

  it('data em formato errado e recusada', async () => {
    const r = await reservar({ check_in: '31/12/2026', tour_time: '09:00' });
    expect(r.status).toBe(400);
    expect(r.corpo.code).toBe('INVALID_DATES');
  });

  it('mesa de restaurante: dia passado e hora de hoje ja passada sao recusados', async () => {
    estado.operador = { ...OPERADOR, operator_type: 'restaurant' };
    let r = await reservar({ check_in: dia(-2), reservation_time: '20:00', guests: 2 });
    expect(r.corpo.code).toBe('DATE_IN_PAST');
    r = await reservar({ check_in: dia(0), reservation_time: '00:00', guests: 2 });
    expect(r.status).toBe(400);
    expect(r.corpo.code).toBe('TIME_IN_PAST');
    expect(estado.inseridas).toHaveLength(0);
  });

  it('disponibilidade de mesas: dia passado recusado, mesas nem sao procuradas', async () => {
    estado.operador = { ...OPERADOR, operator_type: 'restaurant' };
    const r = await chamar(verificarDisponibilidadeRestaurantePublica, { query: { date: dia(-1), time: '20:00', party_size: '2' } });
    expect(r.status).toBe(400);
    expect(r.corpo.code).toBe('DATE_IN_PAST');
    expect(bookingHelpers.listarMesasDisponiveis).not.toHaveBeenCalled();
  });
});

describe('hotel: lotacao do quarto', () => {
  it('3 hospedes num quarto para 2 sao recusados; 2 passam', async () => {
    estado.operador = { ...OPERADOR, operator_type: 'hotel' };
    estado.unidade = { id: 'u1', name: 'Quarto', base_price: 100, operator_id: 'op1', status: 'active', unit_type: 'room', capacity: 2, pricing_rules: [] };
    let r = await reservar({ check_in: dia(2), check_out: dia(4), guests: 3 });
    expect(r.status).toBe(400);
    expect(r.corpo).toMatchObject({ code: 'CAPACITY_EXCEEDED', error: 'Este quarto aceita no máximo 2 hóspedes.' });
    r = await reservar({ check_in: dia(2), check_out: dia(4), guests: 2 });
    expect(r.status).toBe(201);
  });
});

describe('email ao operador com o total cobrado', () => {
  it('com codigo de desconto, o operador ve o valor depois do desconto', async () => {
    estado.operador = { ...OPERADOR, operator_type: 'hotel' };
    estado.unidade = { id: 'u1', name: 'Quarto', base_price: 100, operator_id: 'op1', status: 'active', unit_type: 'room', capacity: 2, pricing_rules: [] };
    const r = await reservar({ check_in: dia(2), check_out: dia(4), guests: 2, voucher_code: 'MENOS20' });
    expect(r.status).toBe(201);
    expect(r.corpo.data.total_price).toBe(180);
    expect(notificacaoOperadorEmail).toHaveBeenCalledWith(expect.objectContaining({ total: 180 }));
  });
});

describe('corrida pelo ultimo lugar', () => {
  it('a reserva que perde o lugar depois de gravada e apagada e recebe 409, sem avisos', async () => {
    bookingHelpers.perdeuOLugar.mockResolvedValueOnce(true);
    const r = await reservar({ check_in: dia(3), tour_time: '09:00' });
    expect(bookingHelpers.perdeuOLugar).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ id: 'r1', check_in: dia(3) }), { slotTime: '09:00', capacidade: 8 },
    );
    expect(r.status).toBe(409);
    expect(r.corpo).toMatchObject({ code: 'UNAVAILABLE', error: 'Sem vagas neste horário' });
    expect(estado.apagadas).toEqual([{ tabela: 'reservations', id: 'r1', operator_id: 'op1' }]);
    expect(notificacaoOperadorEmail).not.toHaveBeenCalled();
  });

  it('a reserva que fica com o lugar segue normalmente', async () => {
    const r = await reservar({ check_in: dia(3), tour_time: '09:00' });
    expect(r.status).toBe(201);
    expect(estado.apagadas).toHaveLength(0);
  });

  it('hotel nao passa por esta verificacao (a base de dados ja impede datas sobrepostas)', async () => {
    estado.operador = { ...OPERADOR, operator_type: 'hotel' };
    estado.unidade = { id: 'u1', name: 'Quarto', base_price: 100, operator_id: 'op1', status: 'active', unit_type: 'room', capacity: 2, pricing_rules: [] };
    await reservar({ check_in: dia(2), check_out: dia(4), guests: 2 });
    expect(bookingHelpers.perdeuOLugar).not.toHaveBeenCalled();
  });
});

describe('widget "Disponibilidade em tempo real"', () => {
  it('actividade com vagas num horario aparece disponivel (regra do calendario, nao uma reserva por dia)', async () => {
    bookingHelpers.verificarDisponibilidade.mockResolvedValue(false);
    bookingHelpers.diasLivresDoMes.mockResolvedValue({ month: dia(5).slice(0, 7), days: { [dia(5)]: true } });
    const r = await chamar(verificarDisponibilidadePublica, { query: { unitId: 'u1', date: dia(5) } });
    expect(r.corpo.data.disponivel).toBe(true);
    expect(bookingHelpers.diasLivresDoMes).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'u1' }), expect.anything(), expect.objectContaining({ month: dia(5).slice(0, 7) }));
    bookingHelpers.diasLivresDoMes.mockResolvedValue({ month: dia(5).slice(0, 7), days: {} });
    const cheio = await chamar(verificarDisponibilidadePublica, { query: { unitId: 'u1', date: dia(5) } });
    expect(cheio.corpo.data.disponivel).toBe(false);
  });

  it('hotel: dia passado nunca esta disponivel; contam os retidos da GYG', async () => {
    estado.operador = { ...OPERADOR, operator_type: 'hotel' };
    bookingHelpers.verificarDisponibilidade.mockResolvedValue(true);
    let r = await chamar(verificarDisponibilidadePublica, { query: { unitId: 'u1', checkIn: dia(-3), checkOut: dia(-1) } });
    expect(r.corpo.data.disponivel).toBe(false);
    r = await chamar(verificarDisponibilidadePublica, { query: { unitId: 'u1', checkIn: dia(2), checkOut: dia(4) } });
    expect(r.corpo.data.disponivel).toBe(true);
    expect(bookingHelpers.verificarDisponibilidade).toHaveBeenCalledWith(expect.anything(), 'u1', dia(2), dia(4), null, { comHolds: true });
  });

  it('operador inexistente responde 404', async () => {
    estado.operador = null;
    const r = await chamar(verificarDisponibilidadePublica, { query: { unitId: 'u1', date: dia(5) } });
    expect(r.status).toBe(404);
  });
});

describe('formulario de contacto', () => {
  const contactar = (body) => chamar(slugContact, { body });
  it('email invalido e mensagem vazia sao recusados', async () => {
    expect((await contactar({ email: 'ana', message: 'Ola' })).corpo.code).toBe('INVALID_EMAIL');
    expect((await contactar({ email: 'ana@exemplo.cv', message: '   ' })).corpo.code).toBe('MISSING_FIELDS');
    expect((await contactar({ email: 'ana@exemplo.cv', message: 'x'.repeat(5001) })).corpo.code).toBe('MESSAGE_TOO_LONG');
    expect(enviarEmail).not.toHaveBeenCalled();
  });
  it('mensagem valida chega ao operador com resposta para o visitante', async () => {
    const r = await contactar({ name: 'Ana', email: 'ana@exemplo.cv', message: 'Têm lugar para 4?' });
    expect(r.status).toBe(200);
    expect(enviarEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'op@exemplo.cv', replyTo: 'ana@exemplo.cv' }));
  });
});

describe('codigo de desconto no ultimo dia', () => {
  const voucher = (expires_at) => ({ id: 'v1', operator_id: 'op1', code: 'VERAO', active: true, type: 'fixed', value: 10, expires_at, max_uses: 0, uses_count: 0, min_amount: 0, unit_ids: [] });
  it('vale ate ao fim do ultimo dia (hora de Cabo Verde) e deixa de valer no dia seguinte', async () => {
    estado.voucher = voucher(hojeCaboVerde());
    expect(await validarVoucher('op1', 'verao', 'u1', 100)).toMatchObject({ valid: true, discount: 10 });
    estado.voucher = voucher(dia(-1));
    expect(await validarVoucher('op1', 'verao', 'u1', 100)).toMatchObject({ valid: false, error: 'Código expirado' });
  });
});
