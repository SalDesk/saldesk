/* Pedidos do restaurante (verificacao do sistema): mudanca de estado sem corridas, pre-pedidos de
   reservas canceladas, lista por omissao (activos + hoje), dia de Cabo Verde, pedido sem itens
   apagado, aviso aos colaboradores e limite de pedidos por mesa. */
const estado = { respostas: {}, chamadas: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { op: 'select', filtros: [] };
    ['select', 'eq', 'neq', 'in', 'is', 'or', 'not', 'order', 'limit', 'gte', 'lte', 'lt'].forEach((m) => {
      b[m] = jest.fn((...args) => {
        if (m !== 'select' || b.op === 'select') b.filtros.push([m, ...args]);
        return b;
      });
    });
    ['update', 'insert', 'delete'].forEach((m) => {
      b[m] = jest.fn((row) => { b.op = m; estado.chamadas.push({ tabela, op: m, row, filtros: b.filtros }); return b; });
    });
    const resolver = () => {
      estado.chamadas.push({ tabela, op: `${b.op}:fim`, filtros: b.filtros });
      const r = estado.respostas[`${tabela}.${b.op}`];
      if (Array.isArray(r)) return r.length ? r.shift() : { data: null, error: null };
      return r === undefined ? { data: null, error: null } : r;
    };
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

jest.mock('../services/pushService', () => ({
  notifyOperator: jest.fn(() => Promise.resolve()),
  notifyStaff: jest.fn(() => Promise.resolve()),
  sendPush: jest.fn(),
}));

const { listar, mudarStatus } = require('../controllers/ordersController');
const { createOrder, callWaiter } = require('../controllers/publicController');
const { cancelarPrePedidosDaReserva, entregarPrePedidosDaReserva } = require('../helpers/prePedidosReserva');
const { pedidoMesaLimiter } = require('../middleware/rateLimiters');
const { notifyStaff } = require('../services/pushService');
const { hojeCaboVerde } = require('../helpers/pedidoAvaliacao');

function resposta() {
  const res = { statusCode: 200 };
  res.status = jest.fn((c) => { res.statusCode = c; return res; });
  res.json = jest.fn((b) => { res.body = b; return res; });
  res.setHeader = jest.fn();
  res.set = jest.fn(() => res);
  res.append = jest.fn(() => res);
  res.send = jest.fn((b) => { res.body = b; return res; });
  res.writableEnded = false;
  return res;
}

async function chamar(fn, req) {
  const res = resposta();
  const next = jest.fn();
  await fn({ operator: { id: 'op1' }, params: {}, body: {}, query: {}, ...req }, res, next);
  return { res, next };
}

const fins = (tabela, op) => estado.chamadas.filter((c) => c.tabela === tabela && c.op === `${op}:fim`);

beforeEach(() => {
  jest.clearAllMocks();
  estado.respostas = {};
  estado.chamadas = [];
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => console.error.mockRestore());

describe('mudar o estado de um pedido', () => {
  it('so actualiza se o estado ainda for o que foi lido; senao 409 ORDER_CHANGED', async () => {
    estado.respostas['orders.select'] = { data: { status: 'preparing', reservations: null }, error: null };
    estado.respostas['orders.update'] = { data: null, error: null };
    const { res } = await chamar(mudarStatus, { params: { id: 'o1' }, body: { status: 'ready' } });
    const update = estado.chamadas.find((c) => c.tabela === 'orders' && c.op === 'update');
    expect(update.filtros).toContainEqual(['eq', 'status', 'preparing']);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('ORDER_CHANGED');
  });

  it('pre-pedido de reserva cancelada nao avanca (409), mas pode ser cancelado', async () => {
    estado.respostas['orders.select'] = { data: { status: 'received', reservations: { status: 'cancelled' } }, error: null };
    const { res } = await chamar(mudarStatus, { params: { id: 'o1' }, body: { status: 'preparing' } });
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('RESERVATION_CANCELLED');

    estado.respostas['orders.select'] = { data: { status: 'received', reservations: { status: 'no_show' } }, error: null };
    estado.respostas['orders.update'] = { data: { id: 'o1', status: 'cancelled' }, error: null };
    const r2 = await chamar(mudarStatus, { params: { id: 'o1' }, body: { status: 'cancelled' } });
    expect(r2.res.statusCode).toBe(200);
  });
});

describe('lista de pedidos', () => {
  it('recentes=1: pedidos por acabar de qualquer dia mais os de hoje (dia de Cabo Verde)', async () => {
    await chamar(listar, { query: { recentes: '1' } });
    const [fim] = fins('orders', 'select');
    expect(fim.filtros).toContainEqual(['or', `status.in.(received,preparing,ready),created_at.gte.${hojeCaboVerde()}T00:00:00-01:00`]);
  });

  it('filtro por dia usa o dia de Cabo Verde, ate a meia-noite seguinte', async () => {
    await chamar(listar, { query: { date: '2026-12-31' } });
    const [fim] = fins('orders', 'select');
    expect(fim.filtros).toContainEqual(['gte', 'created_at', '2026-12-31T00:00:00-01:00']);
    expect(fim.filtros).toContainEqual(['lt', 'created_at', '2027-01-01T00:00:00-01:00']);
  });

  it('data invalida da 400', async () => {
    const { res } = await chamar(listar, { query: { date: '31-12-2026' } });
    expect(res.statusCode).toBe(400);
  });

  it('esconde os pre-pedidos de reservas canceladas ou que faltaram', async () => {
    estado.respostas['orders.select'] = {
      data: [
        { id: 'a', source: 'qr', reservations: null },
        { id: 'b', source: 'reservation', reservations: { status: 'cancelled' } },
        { id: 'c', source: 'reservation', reservations: { status: 'no_show' } },
        { id: 'd', source: 'reservation', reservations: { status: 'confirmed' } },
      ],
      error: null,
    };
    const { res } = await chamar(listar, { query: {} });
    expect(res.body.data.map((o) => o.id)).toEqual(['a', 'd']);
  });
});

describe('cancelar os pre-pedidos de uma reserva', () => {
  it('poe a cancelled os pedidos por acabar dessa reserva, do operador', async () => {
    await cancelarPrePedidosDaReserva('op1', 'r1');
    const update = estado.chamadas.find((c) => c.tabela === 'orders' && c.op === 'update');
    expect(update.row.status).toBe('cancelled');
    expect(update.filtros).toEqual(expect.arrayContaining([
      ['eq', 'operator_id', 'op1'], ['eq', 'reservation_id', 'r1'], ['in', 'status', ['received', 'preparing', 'ready']],
    ]));
  });

  it('erro da BD e lancado', async () => {
    estado.respostas['orders.update'] = { data: null, error: new Error('bd em baixo') };
    await expect(cancelarPrePedidosDaReserva('op1', 'r1')).rejects.toThrow('bd em baixo');
  });
});

describe('entregar os pre-pedidos de uma reserva terminada', () => {
  it('poe a delivered os pedidos por acabar dessa reserva, do operador', async () => {
    await entregarPrePedidosDaReserva('op1', 'r1');
    const update = estado.chamadas.find((c) => c.tabela === 'orders' && c.op === 'update');
    expect(update.row.status).toBe('delivered');
    expect(update.row.updated_at).toBeDefined();
    expect(update.filtros).toEqual(expect.arrayContaining([
      ['eq', 'operator_id', 'op1'], ['eq', 'reservation_id', 'r1'], ['in', 'status', ['received', 'preparing', 'ready']],
    ]));
  });

  it('erro da BD e lancado', async () => {
    estado.respostas['orders.update'] = { data: null, error: new Error('bd em baixo') };
    await expect(entregarPrePedidosDaReserva('op1', 'r1')).rejects.toThrow('bd em baixo');
  });
});

describe('pedido feito a mesa (QR)', () => {
  const OPERADOR = { id: 'op1', name: 'Rest', operator_type: 'restaurant', onboarding_complete: true, push_subscription: null, plan_status: 'active', plan_paid_until: '2099-01-01' };
  const pedido = { params: { slug: 'rest', unitId: 't1' }, body: { items: [{ unit_id: 'd1', quantity: 2 }] } };

  beforeEach(() => {
    estado.respostas['operators.select'] = { data: OPERADOR, error: null };
    estado.respostas['units.select'] = [
      { data: { id: 't1', name: 'Mesa 1', unit_type: 'table', status: 'active', operator_id: 'op1' }, error: null },
      { data: [{ id: 'd1', name: 'Atum', base_price: 12.5, unit_type: 'menu_item', status: 'active', operator_id: 'op1' }], error: null },
    ];
    estado.respostas['orders.insert'] = { data: { id: 'o1' }, error: null };
  });

  it('se os itens falham, o pedido sem itens e apagado', async () => {
    estado.respostas['order_items.insert'] = { data: null, error: new Error('falhou') };
    const { next } = await chamar(createOrder, pedido);
    expect(next).toHaveBeenCalled();
    const apagar = estado.chamadas.find((c) => c.tabela === 'orders' && c.op === 'delete');
    expect(apagar).toBeTruthy();
    expect(apagar.filtros).toContainEqual(['eq', 'id', 'o1']);
  });

  it('avisa por push os colaboradores activos', async () => {
    estado.respostas['order_items.insert'] = { data: [{ id: 'i1' }], error: null };
    const colegas = [{ id: 's1', push_subscription: 'p1' }, { id: 's2', push_subscription: 'p2' }];
    estado.respostas['staff.select'] = { data: colegas, error: null };
    const { res } = await chamar(createOrder, pedido);
    expect(res.statusCode).toBe(201);
    const [fim] = fins('staff', 'select');
    expect(fim.filtros).toEqual(expect.arrayContaining([['eq', 'operator_id', 'op1'], ['eq', 'status', 'active']]));
    expect(notifyStaff).toHaveBeenCalledTimes(2);
    expect(notifyStaff).toHaveBeenCalledWith(colegas[0], expect.objectContaining({ url: '/pedidos' }));
  });

  it('chamar o empregado tambem avisa os colaboradores', async () => {
    estado.respostas['units.select'] = [{ data: { id: 't1', name: 'Mesa 1', unit_type: 'table', status: 'active', operator_id: 'op1' }, error: null }];
    estado.respostas['notifications.select'] = { data: [], error: null };
    estado.respostas['staff.select'] = { data: [{ id: 's1', push_subscription: 'p1' }], error: null };
    const { res } = await chamar(callWaiter, { params: { slug: 'rest', unitId: 't1' } });
    expect(res.statusCode).toBe(201);
    expect(notifyStaff).toHaveBeenCalledTimes(1);
  });

  it('a notificacao do pedido e da chamada vem na lingua do operador', async () => {
    estado.respostas['operators.select'] = { data: { ...OPERADOR, language: 'en' }, error: null };
    estado.respostas['order_items.insert'] = { data: [{ id: 'i1' }], error: null };
    await chamar(createOrder, pedido);
    const avisoPedido = estado.chamadas.find((c) => c.tabela === 'notifications' && c.op === 'insert');
    expect(avisoPedido.row.content).toBe('Mesa 1 placed a new order (1 item)');

    estado.chamadas = [];
    estado.respostas['operators.select'] = { data: { ...OPERADOR, language: 'en' }, error: null };
    estado.respostas['units.select'] = [{ data: { id: 't1', name: 'Mesa 1', unit_type: 'table', status: 'active', operator_id: 'op1' }, error: null }];
    estado.respostas['notifications.select'] = { data: [], error: null };
    await chamar(callWaiter, { params: { slug: 'rest', unitId: 't1' } });
    const avisoChamada = estado.chamadas.find((c) => c.tabela === 'notifications' && c.op === 'insert');
    expect(avisoChamada.row.content).toBe('Mesa 1 asked for assistance');
  });
});

describe('limite de pedidos por mesa', () => {
  async function bater(unitId, ip) {
    const res = resposta();
    const next = jest.fn();
    await pedidoMesaLimiter({ params: { unitId }, ip, headers: {}, app: { get: () => false } }, res, next);
    return { res, next };
  }

  it('cada mesa tem o seu limite, mesmo com o mesmo IP (wi-fi do restaurante)', async () => {
    for (let i = 0; i < 15; i += 1) {
      expect((await bater('mesaA', '1.1.1.1')).next).toHaveBeenCalled();
    }
    const bloqueado = await bater('mesaA', '1.1.1.1');
    expect(bloqueado.next).not.toHaveBeenCalled();
    expect(bloqueado.res.statusCode).toBe(429);
    expect((await bater('mesaB', '1.1.1.1')).next).toHaveBeenCalled();
  });
});
