/* API de catalogo: a chave identifica o operador. Ordem: chave, plano activo, plano Pro/Business,
   perfil completo. */
const estado = { chave: null, operador: null, updates: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { tabela, filtros: {}, aActualizar: null };
    b.select = jest.fn(() => b);
    b.eq = jest.fn((col, val) => { b.filtros[col] = val; return b; });
    b.update = jest.fn((valores) => { b.aActualizar = valores; return b; });
    const resolver = () => {
      if (b.aActualizar) { estado.updates.push({ tabela, valores: b.aActualizar, filtros: { ...b.filtros } }); return { data: null, error: null }; }
      if (tabela === 'operator_api_keys') {
        const c = estado.chave;
        return { data: c && c.key_hash === b.filtros.key_hash ? c : null, error: null };
      }
      if (tabela === 'operators') {
        const o = estado.operador;
        return { data: o && o.id === b.filtros.id ? o : null, error: null };
      }
      return { data: null, error: null };
    };
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { hashChave } = require('../helpers/chaveCatalogo');
const { requireCatalogKey, _limparMemoria } = require('../middleware/requireCatalogKey');

const CHAVE = 'sdk_' + 'a'.repeat(40);
const futuro = new Date(Date.now() + 10 * 86400000).toISOString();
const passado = new Date(Date.now() - 10 * 86400000).toISOString();

async function correr(header, ip = '1.1.1.1') {
  const req = { ip, headers: header === undefined ? {} : { authorization: header } };
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await requireCatalogKey(req, res, next);
  return {
    req, next,
    status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : null,
    code: res.json.mock.calls.length ? res.json.mock.calls[0][0].code : null,
  };
}

beforeEach(() => {
  _limparMemoria();
  estado.updates = [];
  estado.chave = { id: 'k1', operator_id: 'op1', key_hash: hashChave(CHAVE) };
  estado.operador = {
    id: 'op1', slug: 'zy-tours', operator_type: 'activity', onboarding_complete: true,
    plan: 'business', plan_status: 'trial', trial_ends_at: futuro, plan_paid_until: null,
  };
});

describe('requireCatalogKey', () => {
  it('sem_cabecalho_da_401_INVALID_KEY', async () => {
    const r = await correr(undefined);
    expect([r.status, r.code]).toEqual([401, 'INVALID_KEY']);
    expect(r.next).not.toHaveBeenCalled();
  });

  it('chave_desconhecida_da_401', async () => {
    const r = await correr('Bearer sdk_' + 'b'.repeat(40));
    expect([r.status, r.code]).toEqual([401, 'INVALID_KEY']);
  });

  it('cabecalho_sem_Bearer_da_401', async () => {
    const r = await correr(CHAVE);
    expect(r.status).toBe(401);
  });

  it('plano_parado_da_402_PLAN_INACTIVE', async () => {
    estado.operador.trial_ends_at = passado;
    const r = await correr(`Bearer ${CHAVE}`);
    expect([r.status, r.code]).toEqual([402, 'PLAN_INACTIVE']);
  });

  it('plano_starter_da_403_PLAN_REQUIRED', async () => {
    estado.operador.plan = 'starter';
    const r = await correr(`Bearer ${CHAVE}`);
    expect([r.status, r.code]).toEqual([403, 'PLAN_REQUIRED']);
  });

  it('perfil_incompleto_da_404_NOT_FOUND', async () => {
    estado.operador.onboarding_complete = false;
    const r = await correr(`Bearer ${CHAVE}`);
    expect([r.status, r.code]).toEqual([404, 'NOT_FOUND']);
  });

  it('chave_valida_passa_com_o_operador_no_pedido', async () => {
    const r = await correr(`Bearer ${CHAVE}`);
    expect(r.next).toHaveBeenCalledWith();
    expect(r.req.catalogOperator.id).toBe('op1');
    expect(r.req.catalogKeyId).toBe('k1');
  });

  it('ultimo_uso_escrito_uma_so_vez_por_minuto', async () => {
    await correr(`Bearer ${CHAVE}`);
    await correr(`Bearer ${CHAVE}`);
    const usos = estado.updates.filter((u) => u.tabela === 'operator_api_keys');
    expect(usos).toHaveLength(1);
    expect(usos[0].filtros.id).toBe('k1');
    expect(typeof usos[0].valores.last_used_at).toBe('string');
  });
});

describe('tentativas com chave errada', () => {
  it('a_31a_chave_errada_do_mesmo_IP_da_429_mas_uma_chave_valida_passa', async () => {
    for (let i = 0; i < 30; i++) expect((await correr('Bearer sdk_errada' + i)).status).toBe(401);
    const bloqueada = await correr('Bearer sdk_errada31');
    expect([bloqueada.status, bloqueada.code]).toEqual([429, 'RATE_LIMITED']);
    const valida = await correr(`Bearer ${CHAVE}`);
    expect(valida.next).toHaveBeenCalledWith();
    expect((await correr('Bearer sdk_errada', '2.2.2.2')).status).toBe(401);
  });
});

describe('limite por chave (120 por minuto)', () => {
  it('o_121o_pedido_da_mesma_chave_da_429_e_outra_chave_continua', async () => {
    for (let i = 0; i < 120; i++) expect((await correr(`Bearer ${CHAVE}`)).next).toHaveBeenCalledWith();
    const r = await correr(`Bearer ${CHAVE}`);
    expect([r.status, r.code]).toEqual([429, 'RATE_LIMITED']);
    expect(r.next).not.toHaveBeenCalled();
  });

  it('respostas_402_403_404_tambem_contam_no_limite_da_chave', async () => {
    estado.operador.plan = 'starter';
    for (let i = 0; i < 120; i++) expect((await correr(`Bearer ${CHAVE}`)).status).toBe(403);
    const r = await correr(`Bearer ${CHAVE}`);
    expect([r.status, r.code]).toEqual([429, 'RATE_LIMITED']);
  });
});

describe('cabecalho Authorization', () => {
  it('bearer_em_minusculas_ou_maiusculas_e_aceite', async () => {
    expect((await correr(`bearer ${CHAVE}`)).next).toHaveBeenCalledWith();
    expect((await correr(`BEARER ${CHAVE}`)).next).toHaveBeenCalledWith();
  });
});

