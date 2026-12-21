/* API de catalogo: o dono da conta cria, ve e apaga a chave na pagina Integracoes. A chave em
   claro so sai na resposta de criar; na BD fica o hash. */
jest.mock('../middleware/auth', () => (req, res, next) => next());
jest.mock('../middleware/requireOperator', () => (req, res, next) => next());
jest.mock('../middleware/requirePlanActive', () => (req, res, next) => next());

const estado = { linha: null, ops: [], erroInsert: null };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { tabela, accao: 'select', filtros: {}, valores: null };
    b.select = jest.fn(() => b);
    b.eq = jest.fn((col, val) => { b.filtros[col] = val; return b; });
    b.delete = jest.fn(() => { b.accao = 'delete'; return b; });
    b.insert = jest.fn((v) => { b.accao = 'insert'; b.valores = v; return b; });
    b.upsert = jest.fn((v, opcoes) => { b.accao = 'upsert'; b.valores = v; b.opcoes = opcoes; return b; });
    const resolver = () => {
      estado.ops.push({ accao: b.accao, filtros: { ...b.filtros }, valores: b.valores, opcoes: b.opcoes });
      if (b.accao === 'insert' || b.accao === 'upsert') {
        if (estado.erroInsert) return { data: null, error: estado.erroInsert };
        estado.linha = { ...b.valores, created_at: '2026-12-20T12:00:00Z', last_used_at: null };
        return { data: estado.linha, error: null };
      }
      if (b.accao === 'delete') { estado.linha = null; return { data: null, error: null }; }
      return { data: estado.linha, error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { hashChave } = require('../helpers/chaveCatalogo');
const catalogKeys = require('../routes/catalogKeys');

const OPERADOR = { id: 'op1', plan: 'business' };

function resposta() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}
function rota(metodo) {
  const camada = catalogKeys.stack.find((l) => l.route && l.route.path === '/' && l.route.methods[metodo]);
  return camada.route.stack[camada.route.stack.length - 1].handle;
}
async function chamar(metodo, operador = OPERADOR) {
  const res = resposta();
  const next = jest.fn();
  await rota(metodo)({ operator: operador }, res, next);
  return {
    status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200,
    corpo: res.json.mock.calls.length ? res.json.mock.calls[0][0] : undefined,
    erro: next.mock.calls.length ? next.mock.calls[0][0] : undefined,
  };
}

beforeEach(() => {
  estado.linha = null;
  estado.ops = [];
  estado.erroInsert = null;
});

describe('gestao da chave da API de catalogo', () => {
  it('GET_sem_chave_diz_que_nao_existe', async () => {
    const r = await chamar('get');
    expect(r.corpo.data).toEqual({ exists: false, last4: null, created_at: null, last_used_at: null });
  });

  it('POST_devolve_a_chave_uma_vez_e_guarda_so_o_hash', async () => {
    const r = await chamar('post');
    expect(r.status).toBe(201);
    const { key, last4 } = r.corpo.data;
    expect(key).toMatch(/^sdk_/);
    expect(last4).toBe(key.slice(-4));
    const insert = estado.ops.find((o) => o.accao === 'insert' || o.accao === 'upsert');
    expect(insert.valores).toEqual(expect.objectContaining({ operator_id: 'op1', key_hash: hashChave(key), key_last4: key.slice(-4), last_used_at: null }));
    expect(JSON.stringify(insert.valores)).not.toContain(key);
  });

  it('GET_depois_de_criar_nunca_devolve_a_chave_nem_o_hash', async () => {
    await chamar('post');
    const r = await chamar('get');
    expect(r.corpo.data.exists).toBe(true);
    expect(r.corpo.data).not.toHaveProperty('key');
    expect(r.corpo.data).not.toHaveProperty('key_hash');
    expect(r.corpo.data.last4).toHaveLength(4);
  });

  it('POST_substitui_a_chave_numa_so_escrita_por_operador', async () => {
    await chamar('post');
    estado.ops = [];
    const r = await chamar('post');
    expect(r.status).toBe(201);
    expect(estado.ops.map((o) => o.accao)).toEqual(['upsert']);
    expect(estado.ops[0].opcoes).toEqual({ onConflict: 'operator_id' });
    expect(estado.ops[0].valores.operator_id).toBe('op1');
  });

  it('erro_da_BD_ao_inserir_vai_para_next_e_nunca_da_201', async () => {
    estado.erroInsert = { message: 'falhou' };
    const r = await chamar('post');
    expect(r.erro).toBeTruthy();
    expect(r.status).not.toBe(201);
  });

  it('DELETE_apaga_a_chave_do_operador', async () => {
    await chamar('post');
    const r = await chamar('delete');
    expect(r.corpo.data).toEqual({ deleted: true });
    expect(estado.linha).toBeNull();
  });

  it('operador_starter_leva_403_antes_da_rota', async () => {
    const camadas = catalogKeys.stack.filter((l) => !l.route);
    const req = { operator: { id: 'op1', plan: 'starter' } };
    const res = resposta();
    let parou = false;
    for (const camada of camadas) {
      let seguiu = false;
      await camada.handle(req, res, () => { seguiu = true; });
      if (!seguiu) { parou = true; break; }
    }
    expect(parou).toBe(true);
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
