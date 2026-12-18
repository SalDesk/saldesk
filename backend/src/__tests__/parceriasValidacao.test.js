/* Verificacao das Parcerias (2026-12-03): delta negativo aceite, API sem plano Pro nem limite de
   comissao, notificacao do pedido cancelado ficava, textos misturavam "seu" e "teu". */
const mockEstado = { linha: null, parceiro: null, deletes: [], inserts: [], updates: [], lingua: undefined };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const eqs = [];
    let op = 'select';
    let linhas = null;
    const b = {};
    ['select', 'order', 'or', 'in', 'neq', 'ilike', 'limit'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.eq = jest.fn((c, v) => { eqs.push([c, v]); return b; });
    b.in = jest.fn((c, v) => { eqs.push([`in:${c}`, v]); return b; });
    b.delete = jest.fn(() => { op = 'delete'; return b; });
    b.update = jest.fn((row) => { op = 'update'; mockEstado.updates.push({ tabela, row }); return b; });
    b.insert = jest.fn((row) => { op = 'insert'; linhas = row; mockEstado.inserts.push({ tabela, row }); return b; });
    const resolver = () => {
      if (op === 'delete') { mockEstado.deletes.push({ tabela, eqs }); return { error: null }; }
      if (op === 'insert') return { data: Array.isArray(linhas) ? linhas : { id: 'novo', ...linhas }, error: null };
      if (op === 'update') return { data: { id: 'p1', ...mockEstado.updates.at(-1).row }, error: null };
      if (tabela === 'operators') return { data: { id: 'op2', name: 'Operador B', operator_type: 'activity', language: mockEstado.lingua }, error: null };
      if (tabela === 'partners') return { data: mockEstado.linha, error: null };
      return { data: [], error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const ctrl = require('../controllers/partnersController');

async function chamar(fn, { body = {}, params = { id: 'p1' }, operator = { id: 'op1', name: 'Operador A', operator_type: 'activity', plan: 'pro' } } = {}) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await fn({ body, params, query: {}, operator }, res, next);
  return { status: res.status.mock.calls[0]?.[0] ?? 200, corpo: res.json.mock.calls[0]?.[0], erro: next.mock.calls[0]?.[0] };
}

beforeEach(() => {
  mockEstado.linha = null;
  mockEstado.lingua = undefined;
  mockEstado.deletes.length = 0;
  mockEstado.inserts.length = 0;
  mockEstado.updates.length = 0;
});

describe('registar reservas com parceiro externo', () => {
  it.each([[-3], [0], [2.5], [1001], ['abc']])('delta %p recusado com 400 INVALID_DELTA', async (delta) => {
    mockEstado.linha = { bookings_sent: 2, bookings_received: 0, partner_operator_id: null };
    const { status, corpo } = await chamar(ctrl.registarReserva, { body: { direction: 'sent', delta } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_DELTA');
    expect(mockEstado.updates).toHaveLength(0);
  });

  it('delta positivo soma ao contador', async () => {
    mockEstado.linha = { bookings_sent: 2, bookings_received: 0, partner_operator_id: null };
    await chamar(ctrl.registarReserva, { body: { direction: 'sent', delta: 3 } });
    expect(mockEstado.updates[0].row.bookings_sent).toBe(5);
  });

  it('sem delta conta 1', async () => {
    mockEstado.linha = { bookings_sent: 2, bookings_received: 1, partner_operator_id: null };
    await chamar(ctrl.registarReserva, { body: { direction: 'received' } });
    expect(mockEstado.updates[0].row.bookings_received).toBe(2);
  });
});

describe('limites de comissao e valor medio', () => {
  it.each([[-1], [51], ['x']])('criar com comissao %p recusado', async (commission_pct) => {
    const { status, corpo } = await chamar(ctrl.criar, { body: { name: 'Hotel X', commission_pct } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_COMMISSION');
    expect(mockEstado.inserts).toHaveLength(0);
  });

  it('valor medio negativo recusado ao actualizar', async () => {
    const { status, corpo } = await chamar(ctrl.actualizar, { body: { avg_booking_value: -10 } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_AMOUNT');
    expect(mockEstado.updates).toHaveLength(0);
  });

  it('pedido de parceria com comissao acima de 50 recusado', async () => {
    const { status, corpo } = await chamar(ctrl.criarPedidoParceria, { body: { partner_operator_id: 'op2', commission_pct: 80 } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_COMMISSION');
  });

  it('comissao 12,5 aceite', async () => {
    const { status } = await chamar(ctrl.criar, { body: { name: 'Hotel X', commission_pct: 12.5 } });
    expect(status).toBe(201);
    expect(mockEstado.inserts[0].row.commission_pct).toBe(12.5);
  });
});

describe('notificacoes', () => {
  it('cancelar pedido pendente apaga a notificacao do pedido no outro operador', async () => {
    mockEstado.linha = { status: 'pending', partnership_group_id: 'g1', partner_operator_id: 'op2', requested_by_operator_id: 'op1', name: 'Operador B' };
    await chamar(ctrl.eliminar);
    const apagaNotif = mockEstado.deletes.find((d) => d.tabela === 'notifications');
    /* a notificacao pode ter sido escrita em qualquer lingua do outro operador */
    expect(apagaNotif.eqs).toEqual(expect.arrayContaining([
      ['operator_id', 'op2'], ['notification_type', 'partnership_request'],
      ['in:content', ['Operador A quer ser seu parceiro', 'Operador A wants to be your partner', 'Operador A möchte Ihr Partner werden', 'Operador A wil uw partner worden']],
    ]));
  });

  it('os avisos de parceria vem na lingua do outro operador', async () => {
    mockEstado.lingua = 'en';
    mockEstado.linha = { id: 'p1', status: 'pending', partnership_group_id: 'g1', partner_operator_id: 'op2', requested_by_operator_id: 'op2' };
    await chamar(ctrl.responderPedidoParceria, { body: { status: 'rejected' } });
    expect(mockEstado.inserts.find((i) => i.tabela === 'notifications').row.content).toBe('Operador A declined your partnership request');
  });

  it('resposta ao pedido trata por voce ("o seu pedido")', async () => {
    mockEstado.linha = { id: 'p1', status: 'pending', partnership_group_id: 'g1', partner_operator_id: 'op2', requested_by_operator_id: 'op2' };
    await chamar(ctrl.responderPedidoParceria, { body: { status: 'accepted' } });
    const notif = mockEstado.inserts.find((i) => i.tabela === 'notifications');
    expect(notif.row.content).toBe('Operador A aceitou o seu pedido de parceria');
  });
});

describe('rotas /partners exigem o plano Pro', () => {
  jest.resetModules();
  jest.doMock('../middleware/auth', () => (req, res, next) => next());
  jest.doMock('../middleware/requireOperator', () => (req, res, next) => next());
  jest.doMock('../middleware/requirePlanActive', () => (req, res, next) => next());

  it('operador Starter recebe 403 PLAN_REQUIRED', async () => {
    const router = require('../routes/partners');
    const res = { statusCode: 200, status: jest.fn(function (c) { this.statusCode = c; return this; }), json: jest.fn(function () { return this; }) };
    await new Promise((resolve) => {
      res.json.mockImplementation(function () { resolve(); return this; });
      router({ method: 'GET', url: '/', headers: {}, operator: { id: 'op1', plan: 'starter' } }, res, resolve);
    });
    expect(res.statusCode).toBe(403);
    expect(res.json.mock.calls[0][0].code).toBe('PLAN_REQUIRED');
  });
});
