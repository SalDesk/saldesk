/* Reservas de parceiro (source 'partner'): o cliente e o operador vendedor, por isso nenhum
   fluxo automatico contacta o turista, e a data e as pessoas ficam bloqueadas. */
jest.mock('node-cron', () => ({ schedule: jest.fn() }));
jest.mock('../services/pedidoAvaliacaoService', () => ({ enviarPedidosAutomaticos: jest.fn(), enviarPedido: jest.fn(async () => ({ ok: true, token: 't', link: 'l' })) }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn() }));
jest.mock('../messaging/service', () => ({ enfileirarAutomacao: jest.fn() }));
jest.mock('../messaging/context', () => ({ nomeDoGuia: jest.fn() }));
jest.mock('../helpers/lugarRetido', () => ({ expirarReservasNaoPagas: jest.fn() }));
jest.mock('../messaging/outbox', () => ({ cancelarPorReserva: jest.fn(), enfileirar: jest.fn(), resolverAgora: jest.fn(), erro: (status, code, message) => Object.assign(new Error(message), { status, code }) }));
jest.mock('../helpers/bookingHelpers', () => ({ verificarDisponibilidade: jest.fn(async () => true) }));
jest.mock('../helpers/customerHelper', () => ({}));
jest.mock('../helpers/emailTemplates', () => ({}));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));
jest.mock('../helpers/travelerNotificationHelper', () => ({ criarNotificacaoViajante: jest.fn(() => Promise.resolve()) }));
jest.mock('../utils/urls', () => ({ frontendBase: jest.fn(() => 'https://app') }));

/* Base de dados falsa: resposta por tabela, chamadas registadas por tabela */
const estado = {};
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { tabela, op: 'select', chamadas: [] };
    ['select', 'eq', 'neq', 'gte', 'lte', 'in', 'limit', 'or', 'order', 'not', 'is'].forEach((m) => {
      b[m] = jest.fn((...a) => { b.chamadas.push([m, ...a]); return b; });
    });
    ['update', 'delete'].forEach((m) => { b[m] = jest.fn((...a) => { b.op = m; estado.operacoes.push({ tabela, op: m, args: a }); return b; }); });
    const resolver = () => {
      const r = (estado.respostas[tabela] || {})[b.op];
      return r === undefined ? { data: [], error: null } : r;
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    estado.builders.push(b);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { processarAutomacoes } = require('../services/cronService');
const { enviarParaReserva } = jest.requireActual('../messaging/service');
const { mudarStatus, actualizar, eliminar } = require('../controllers/reservationsController');
const { criarNotificacaoViajante } = require('../helpers/travelerNotificationHelper');
const { requestReview } = require('../controllers/reviewController');
const { enviarPedido } = require('../services/pedidoAvaliacaoService');

function criarRes() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}
const reqDe = (extra) => ({ operator: { id: 'op1' }, params: { id: 'r1' }, body: {}, ...extra });

beforeEach(() => {
  jest.clearAllMocks();
  estado.builders = [];
  estado.operacoes = [];
  estado.respostas = {};
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => console.log.mockRestore());

test('automacoes ignoram reservas de parceiro', async () => {
  estado.respostas.automations = { select: { data: [{ id: 'a1', trigger_type: 'checkin_reminder', channel: 'email', active: true, created_at: '2026-01-01', operators: { id: 'op1', name: 'Op' } }], error: null } };
  await processarAutomacoes();
  const reservas = estado.builders.filter((b) => b.tabela === 'reservations');
  expect(reservas.length).toBeGreaterThan(0);
  /* so fontes directas: 'partner' (e as OTAs) ficam de fora */
  expect(reservas[0].in).toHaveBeenCalledWith('source', ['public', 'manual', 'admin', 'direct']);
});

test('whatsapp para reserva de parceiro da 409 PARTNER_MESSAGES_DISABLED', async () => {
  estado.respostas.reservations = { select: { data: { id: 'r1', status: 'confirmed', source: 'partner', customer_name: 'Vendedor' }, error: null } };
  await expect(enviarParaReserva({ operatorId: 'op1', reservationId: 'r1', trigger: 'booking_confirmed' }))
    .rejects.toMatchObject({ status: 409, code: 'PARTNER_MESSAGES_DISABLED' });
});

test('mudar estado de reserva de parceiro nao notifica viajante', async () => {
  estado.respostas.reservations = {
    select: { data: { status: 'pending', customer_id: null, total_price: 10, source: 'partner' }, error: null },
    update: { data: { id: 'r1', customer_email: 'v@op.cv', operators: { name: 'Op' } }, error: null },
  };
  const res = criarRes();
  await mudarStatus(reqDe({ body: { status: 'confirmed' } }), res, jest.fn());
  expect(res.json).toHaveBeenCalled();
  expect(criarNotificacaoViajante).not.toHaveBeenCalled();
});

test('mudar estado de reserva normal continua a notificar viajante', async () => {
  estado.respostas.reservations = {
    select: { data: { status: 'pending', customer_id: null, total_price: 10, source: 'public' }, error: null },
    update: { data: { id: 'r1', customer_email: 'v@op.cv', operators: { name: 'Op' } }, error: null },
  };
  await mudarStatus(reqDe({ body: { status: 'confirmed' } }), criarRes(), jest.fn());
  expect(criarNotificacaoViajante).toHaveBeenCalledTimes(1);
});

test('editar data de reserva de parceiro da 409 PARTNER_BOOKING_LOCKED', async () => {
  estado.respostas.reservations = { select: { data: { source: 'partner' }, error: null } };
  for (const body of [{ check_in: '2026-12-10' }, { check_out: '2026-12-11' }, { guests: 3 }]) {
    const res = criarRes();
    await actualizar(reqDe({ body }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_BOOKING_LOCKED' }));
  }
  expect(estado.operacoes.filter((o) => o.op === 'update')).toHaveLength(0);
});

/* O formulario envia sempre check_in, check_out e guests, mesmo quando so mudam as notas */
const ACTUAL_PARCEIRO = { source: 'partner', check_in: '2026-12-20', check_out: '2026-12-20', guests: 4 };
const FORMULARIO = {
  customer_name: 'Logan', customer_email: 'logan@exemplo.cv', customer_phone: '', customer_country: '',
  check_in: '2026-12-20', check_out: '2026-12-20', guests: 4, notes: 'Levar toalha',
};

test('formulario completo de reserva de parceiro com as mesmas datas e pessoas grava as notas', async () => {
  estado.respostas.reservations = {
    select: { data: ACTUAL_PARCEIRO, error: null },
    update: { data: { id: 'r1', notes: 'Levar toalha' }, error: null },
  };
  const res = criarRes();
  const next = jest.fn();
  await actualizar(reqDe({ body: FORMULARIO }), res, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.status).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: { id: 'r1', notes: 'Levar toalha' } }));
  const updates = estado.operacoes.filter((o) => o.op === 'update');
  expect(updates).toHaveLength(1);
  expect(updates[0].args[0]).toMatchObject({ notes: 'Levar toalha' });
});

test('formulario de reserva de parceiro com pessoas mudadas continua a dar 409', async () => {
  estado.respostas.reservations = { select: { data: ACTUAL_PARCEIRO, error: null } };
  for (const body of [{ ...FORMULARIO, guests: 5 }, { ...FORMULARIO, guests: '5' }, { ...FORMULARIO, check_in: '2026-12-21' }]) {
    const res = criarRes();
    await actualizar(reqDe({ body }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_BOOKING_LOCKED' }));
  }
  expect(estado.operacoes.filter((o) => o.op === 'update')).toHaveLength(0);
});

test('erro a ler a reserva antes de editar vai para next', async () => {
  const falha = { message: 'ligacao perdida', code: '08006' };
  estado.respostas.reservations = { select: { data: null, error: falha } };
  const res = criarRes();
  const next = jest.fn();
  await actualizar(reqDe({ body: FORMULARIO }), res, next);
  expect(next).toHaveBeenCalledWith(falha);
  expect(estado.operacoes.filter((o) => o.op === 'update')).toHaveLength(0);
});

test('editar notas de reserva de parceiro funciona', async () => {
  estado.respostas.reservations = { update: { data: { id: 'r1', notes: 'x' }, error: null } };
  const res = criarRes();
  await actualizar(reqDe({ body: { notes: 'x' } }), res, jest.fn());
  expect(res.status).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: { id: 'r1', notes: 'x' } }));
  expect(estado.operacoes.filter((o) => o.op === 'update')).toHaveLength(1);
});

test('apagar reserva ligada da 409 PARTNER_BOOKING_LINKED e nao apaga', async () => {
  estado.respostas.partner_bookings = { select: { data: [{ id: 'pb1' }], error: null } };
  const res = criarRes();
  await eliminar(reqDe(), res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_BOOKING_LINKED' }));
  expect(estado.operacoes.filter((o) => o.op === 'delete')).toHaveLength(0);
});

test('apagar reserva sem ligacao apaga', async () => {
  estado.respostas.partner_bookings = { select: { data: [], error: null } };
  estado.respostas.reservations = { delete: { data: null, error: null } };
  const res = criarRes();
  await eliminar(reqDe(), res, jest.fn());
  expect(estado.operacoes.filter((o) => o.op === 'delete')).toHaveLength(1);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Reserva eliminada' }));
});

test('pedido manual de avaliacao a reserva de parceiro da 409 e nao envia', async () => {
  estado.respostas.reservations = { select: { data: { id: 'r1', source: 'partner', customer_email: 'v@op.cv' }, error: null } };
  const res = criarRes();
  await requestReview(reqDe({ body: { reservation_id: 'r1' } }), res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARTNER_MESSAGES_DISABLED' }));
  expect(enviarPedido).not.toHaveBeenCalled();
});

test('pedido manual de avaliacao a reserva normal continua a enviar', async () => {
  estado.respostas.reservations = { select: { data: { id: 'r1', source: 'public', status: 'confirmed', check_out: '2026-01-10', customer_email: 'a@b.cv' }, error: null } };
  const res = criarRes();
  await requestReview(reqDe({ body: { reservation_id: 'r1' } }), res, jest.fn());
  expect(enviarPedido).toHaveBeenCalledTimes(1);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Pedido de avaliação enviado' }));
});
