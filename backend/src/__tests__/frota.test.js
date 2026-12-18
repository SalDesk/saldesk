/* Verificacao do sistema (2026-12-18): Frota. */
const estado = { consultas: [], responder: () => null };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const q = { tabela, op: 'select', linha: null, filtros: [], sel: '', opcoes: null };
    const regista = (m) => (...a) => { q.filtros.push([m, ...a]); return q; };
    ['eq', 'neq', 'in', 'not', 'is', 'gte', 'lte', 'order', 'limit', 'or', 'range'].forEach((m) => { q[m] = regista(m); });
    q.select = jest.fn((s, o) => { q.sel = s; q.opcoes = o || null; return q; });
    q.update = jest.fn((l) => { q.op = 'update'; q.linha = l; return q; });
    q.insert = jest.fn((l) => { q.op = 'insert'; q.linha = l; return q; });
    q.delete = jest.fn(() => { q.op = 'delete'; return q; });
    const resolver = () => { estado.consultas.push(q); return Promise.resolve(estado.responder(q) || { data: null, error: null }); };
    q.single = jest.fn(resolver);
    q.maybeSingle = jest.fn(resolver);
    q.then = (ok, ko) => resolver().then(ok, ko);
    return q;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const frota = require('../controllers/fleetController');
const { verificarViatura } = require('../helpers/viaturaReserva');

const de = (tabela, op) => estado.consultas.filter((q) => q.tabela === tabela && (!op || q.op === op));
const criarRes = () => { const r = {}; r.status = jest.fn(() => r); r.json = jest.fn(() => r); return r; };
const req = (over = {}) => ({ operator: { id: 'op1' }, params: {}, body: {}, ...over });
const BASE = { name: 'Buggy 1', type: 'vehicle', capacity: 2 };

beforeEach(() => { estado.consultas = []; estado.responder = () => null; jest.clearAllMocks(); });

describe('frota: gravar', () => {
  it('editar_com_datas_e_textos_vazios_grava_null_e_nao_da_nao_encontrado', async () => {
    estado.responder = (q) => (q.op === 'update' ? { data: { id: 'f1' }, error: null } : null);
    const res = criarRes();
    await frota.actualizar(req({ params: { id: 'f1' }, body: { ...BASE, last_maintenance_at: '', next_maintenance_at: '', description: '', notes: '', plate: '' } }), res, jest.fn());
    const linha = de('fleet', 'update')[0].linha;
    expect(linha).toMatchObject({ last_maintenance_at: null, next_maintenance_at: null, description: null, notes: null, plate: null });
    expect(res.status).not.toHaveBeenCalledWith(404);
  });

  it('um_erro_da_bd_ao_editar_nao_passa_por_nao_encontrado', async () => {
    estado.responder = (q) => (q.op === 'update' ? { data: null, error: { code: 'XX000', message: 'falhou' } } : null);
    const next = jest.fn();
    const res = criarRes();
    await frota.actualizar(req({ params: { id: 'f1' }, body: { name: 'X' } }), res, next);
    expect(next).toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalledWith(404);
  });

  it('editar_um_item_que_nao_existe_da_404', async () => {
    estado.responder = () => ({ data: null, error: null });
    const res = criarRes();
    await frota.actualizar(req({ params: { id: 'f9' }, body: { name: 'X' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('criar_e_editar_devolvem_o_tour_associado', async () => {
    estado.responder = (q) => (q.tabela === 'units' ? { data: { id: 'u1' }, error: null } : { data: { id: 'f1' }, error: null });
    await frota.criar(req({ body: { ...BASE, unit_id: 'u1' } }), criarRes(), jest.fn());
    await frota.actualizar(req({ params: { id: 'f1' }, body: { unit_id: 'u1' } }), criarRes(), jest.fn());
    expect(de('fleet', 'insert')[0].sel).toContain('units(id, name)');
    expect(de('fleet', 'update')[0].sel).toContain('units(id, name)');
  });

  it.each([
    [{ type: 'barco' }, 'INVALID_VALUE'],
    [{ status: 'perdido' }, 'INVALID_VALUE'],
    [{ capacity: -1 }, 'INVALID_VALUE'],
    [{ capacity: 0 }, 'INVALID_VALUE'],
    [{ capacity: 'dez' }, 'INVALID_VALUE'],
    [{ capacity: 2.5 }, 'INVALID_VALUE'],
    [{ name: '   ' }, 'MISSING_FIELDS'],
    [{ name: 'x'.repeat(121) }, 'TOO_LONG'],
    [{ next_maintenance_at: 'amanha' }, 'INVALID_VALUE'],
    [{ images: 'foto' }, 'INVALID_VALUE'],
    [{ images: ['data:image/png;base64,' + 'A'.repeat(1600000)] }, 'TOO_LONG'],
  ])('criar_valida_%j', async (over, code) => {
    const res = criarRes();
    await frota.criar(req({ body: { ...BASE, ...over } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code }));
    expect(de('fleet', 'insert')).toHaveLength(0);
  });

  it('editar_tambem_valida_o_estado_e_o_nome', async () => {
    const res = criarRes();
    await frota.actualizar(req({ params: { id: 'f1' }, body: { status: 'perdido' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    const res2 = criarRes();
    await frota.actualizar(req({ params: { id: 'f1' }, body: { name: '' } }), res2, jest.fn());
    expect(res2.status).toHaveBeenCalledWith(400);
    expect(de('fleet', 'update')).toHaveLength(0);
  });

  it('nao_se_associa_a_um_tour_de_outro_operador', async () => {
    estado.responder = (q) => (q.tabela === 'units' ? { data: null, error: null } : null);
    const res = criarRes();
    await frota.criar(req({ body: { ...BASE, unit_id: 'u-de-outro' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_UNIT' }));
    const u = de('units')[0];
    expect(u.filtros).toEqual(expect.arrayContaining([['eq', 'id', 'u-de-outro'], ['eq', 'operator_id', 'op1']]));
    expect(de('fleet', 'insert')).toHaveLength(0);
  });
});

describe('frota: eliminar', () => {
  it('viatura_com_trabalhos_ou_reservas_por_fazer_nao_se_apaga', async () => {
    estado.responder = (q) => (q.tabela === 'job_assignments' ? { data: [{ id: 'j1' }], error: null } : { data: [], error: null });
    const res = criarRes();
    await frota.eliminar(req({ params: { id: 'f1' } }), res, jest.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'FLEET_IN_USE' }));
    expect(de('fleet', 'delete')).toHaveLength(0);

    estado.consultas = [];
    estado.responder = (q) => (q.tabela === 'reservations' ? { data: [{ id: 'r1' }], error: null } : { data: [], error: null });
    const res2 = criarRes();
    await frota.eliminar(req({ params: { id: 'f1' } }), res2, jest.fn());
    expect(res2.status).toHaveBeenCalledWith(409);
    const r = de('reservations')[0];
    expect(r.filtros).toEqual(expect.arrayContaining([['eq', 'fleet_id', 'f1'], ['neq', 'status', 'cancelled']]));
    expect(de('fleet', 'delete')).toHaveLength(0);
  });

  it('viatura_livre_apaga_e_uma_que_nao_existe_da_404', async () => {
    estado.responder = (q) => (q.op === 'delete' ? { data: [{ id: 'f1' }], error: null } : { data: [], error: null });
    const res = criarRes();
    await frota.eliminar(req({ params: { id: 'f1' } }), res, jest.fn());
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: expect.any(String) }));
    expect(de('fleet', 'delete')[0].filtros).toEqual(expect.arrayContaining([['eq', 'operator_id', 'op1']]));

    estado.responder = () => ({ data: [], error: null });
    const res2 = criarRes();
    await frota.eliminar(req({ params: { id: 'f9' } }), res2, jest.fn());
    expect(res2.status).toHaveBeenCalledWith(404);
  });
});

describe('frota: rotas', () => {
  it('as_rotas_antigas_sem_dono_deixaram_de_existir', () => {
    const router = require('../routes/fleet');
    const caminhos = router.stack.filter((l) => l.route).map((l) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`);
    expect(caminhos).not.toContain('post /:id/assign');
    expect(caminhos).not.toContain('put /:id/return');
    expect(caminhos).not.toContain('get /available');
    expect(frota.atribuir).toBeUndefined();
    expect(frota.devolver).toBeUndefined();
  });
});

describe('viatura numa reserva', () => {
  it('sem_viatura_nao_verifica_nada', async () => {
    expect(await verificarViatura({ operatorId: 'op1', fleetId: null, checkIn: '2026-12-20' })).toBeNull();
    expect(estado.consultas).toHaveLength(0);
  });

  it('viatura_de_outro_operador_e_recusada', async () => {
    estado.responder = (q) => (q.tabela === 'fleet' ? { data: null, error: null } : { data: [], error: null });
    const falha = await verificarViatura({ operatorId: 'op1', fleetId: 'f-outro', checkIn: '2026-12-20' });
    expect(falha).toMatchObject({ status: 400, code: 'INVALID_FLEET' });
    expect(de('fleet')[0].filtros).toEqual(expect.arrayContaining([['eq', 'id', 'f-outro'], ['eq', 'operator_id', 'op1']]));
  });

  it('viatura_ja_ocupada_nesse_dia_e_recusada_mas_a_propria_reserva_nao_conta', async () => {
    estado.responder = (q) => (q.tabela === 'fleet' ? { data: { id: 'f1' }, error: null } : { data: [{ id: 'r2' }], error: null });
    const falha = await verificarViatura({ operatorId: 'op1', fleetId: 'f1', checkIn: '2026-12-20', ignorarReservaId: 'r1' });
    expect(falha).toMatchObject({ status: 409, code: 'FLEET_UNAVAILABLE' });
    const r = de('reservations')[0];
    expect(r.filtros).toEqual(expect.arrayContaining([['eq', 'operator_id', 'op1'], ['eq', 'fleet_id', 'f1'], ['eq', 'check_in', '2026-12-20'], ['neq', 'status', 'cancelled'], ['neq', 'id', 'r1']]));

    estado.responder = (q) => (q.tabela === 'fleet' ? { data: { id: 'f1' }, error: null } : { data: [], error: null });
    expect(await verificarViatura({ operatorId: 'op1', fleetId: 'f1', checkIn: '2026-12-20' })).toBeNull();
  });

  it('erro_da_bd_lanca_em_vez_de_deixar_passar', async () => {
    estado.responder = () => ({ data: null, error: { message: 'falhou' } });
    await expect(verificarViatura({ operatorId: 'op1', fleetId: 'f1', checkIn: '2026-12-20' })).rejects.toBeTruthy();
  });
});
