/* PUT /units/:id: a tabela units so aceita status 'active' ou 'inactive' (units_status_check).
   Um estado fora disso e recusado antes de ir a BD, e um erro da BD deixa de aparecer como
   "Unidade nao encontrada". */
const estado = { resposta: { data: null, error: null }, updates: [] };

jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../config/supabase', () => {
  function construir() {
    const b = {};
    ['select', 'eq'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.update = jest.fn((u) => { estado.updates.push(u); return b; });
    b.single = jest.fn(() => Promise.resolve(estado.resposta));
    return b;
  }
  return { supabaseAdmin: { from: jest.fn(() => construir()) } };
});

const { updateUnit } = require('../controllers/unitsController');

async function actualizar(body) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await updateUnit({ params: { id: 'u1' }, operator: { id: 'op1' }, body }, res, next);
  return { res, next };
}

beforeEach(() => {
  estado.resposta = { data: { id: 'u1', status: 'active' }, error: null };
  estado.updates = [];
});

describe('updateUnit: estado da unidade', () => {
  test.each(['maintenance', 'breakdown', 'cleaning', 'qualquer'])('recusa o estado %s sem tocar na BD', async (status) => {
    const { res, next } = await actualizar({ status });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].code).toBe('INVALID_STATUS');
    expect(estado.updates).toHaveLength(0);
    expect(next).not.toHaveBeenCalled();
  });

  test.each(['active', 'inactive'])('aceita o estado %s', async (status) => {
    estado.resposta = { data: { id: 'u1', status }, error: null };
    const { res, next } = await actualizar({ status });
    expect(estado.updates[0].status).toBe(status);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].data.status).toBe(status);
    expect(next).not.toHaveBeenCalled();
  });

  test('sem status no pedido nao valida nem muda o estado', async () => {
    const { res } = await actualizar({ name: 'Quarto 101' });
    expect(estado.updates[0]).not.toHaveProperty('status');
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe('updateUnit: erros da BD', () => {
  test('unidade inexistente (nenhuma linha) continua a dar 404', async () => {
    estado.resposta = { data: null, error: { code: 'PGRST116', message: 'no rows' } };
    const { res } = await actualizar({ name: 'X' });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json.mock.calls[0][0].code).toBe('NOT_FOUND');
  });

  test('violacao de uma regra CHECK da BD da 400 INVALID_VALUE, nao 404', async () => {
    estado.resposta = { data: null, error: { code: '23514', message: 'violates check constraint "units_capacity_check"' } };
    const { res } = await actualizar({ duration_minutes: -5 });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json.mock.calls[0][0].code).toBe('INVALID_VALUE');
  });

  test('outro erro da BD segue para o tratamento geral, nao 404', async () => {
    const erro = { code: '57014', message: 'canceling statement due to statement timeout' };
    estado.resposta = { data: null, error: erro };
    const { res, next } = await actualizar({ name: 'X' });
    expect(res.status).not.toHaveBeenCalledWith(404);
    expect(next).toHaveBeenCalledWith(erro);
  });
});
