/* Lista de pedidos: filtro opcional por origem (qr, staff, reservation). O Hoje do restaurante
   pede so os pre-pedidos (source=reservation), para que os pedidos de QR e de balcao nao
   empurrem os pre-pedidos para fora do limite de 200. */
const chamadas = [];
jest.mock('../config/supabase', () => {
  function construir() {
    const q = {};
    ['select', 'eq', 'order', 'limit', 'gte', 'lte'].forEach((m) => {
      q[m] = jest.fn((...args) => { chamadas.push([m, ...args]); return q; });
    });
    q.then = (ok, ko) => Promise.resolve({ data: [], error: null }).then(ok, ko);
    return q;
  }
  return { supabaseAdmin: { from: jest.fn(() => construir()) } };
});

const { listar } = require('../controllers/ordersController');

async function pedir(query) {
  chamadas.length = 0;
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await listar({ query, operator: { id: 'op1' } }, res, next);
  return { res, next };
}

const filtrosEq = () => chamadas.filter((c) => c[0] === 'eq').map((c) => [c[1], c[2]]);

describe('listar pedidos', () => {
  test('filtra_por_origem_reservation', async () => {
    const { res, next } = await pedir({ source: 'reservation' });
    expect(next).not.toHaveBeenCalled();
    expect(filtrosEq()).toContainEqual(['source', 'reservation']);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: [] }));
  });

  test('sem_origem_nao_filtra', async () => {
    await pedir({});
    expect(filtrosEq().map((f) => f[0])).not.toContain('source');
    expect(filtrosEq()).toContainEqual(['operator_id', 'op1']);
  });

  test('origem_invalida_da_400_sem_consultar', async () => {
    const { res } = await pedir({ source: 'tudo' });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_SOURCE' }));
    expect(chamadas).toHaveLength(0);
  });
});
