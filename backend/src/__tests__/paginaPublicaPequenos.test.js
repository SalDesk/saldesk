/* Pagina publica, problemas pequenos (verificacao de 2026-12-08), do lado do servidor:
   a pagina recebe a duracao e a unidade de preco dos servicos, os numeros reais (visitas de hoje
   e servico mais reservado nos ultimos 90 dias) e os erros dos codigos de desconto com acentos
   e em ingles. */
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));

const estado = { operador: null, unidades: [], visitas: 0, reservas: [], voucher: null, falhaVisitas: false, consultas: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { tabela, selects: [], filtros: [] };
    estado.consultas.push(b);
    b.select = jest.fn((cols, opts) => { b.selects.push(cols); b.opts = opts; return b; });
    ['eq', 'neq', 'order', 'in', 'limit', 'or', 'gte', 'lte', 'gt', 'lt', 'not', 'is'].forEach((m) => {
      b[m] = jest.fn((...args) => { b.filtros.push([m, ...args]); return b; });
    });
    const resolver = () => {
      if (tabela === 'operators') return { data: estado.operador, error: null };
      if (tabela === 'units') return { data: estado.unidades, error: null };
      if (tabela === 'page_views') return estado.falhaVisitas ? { data: null, count: null, error: { message: 'falhou' } } : { data: null, count: estado.visitas, error: null };
      if (tabela === 'reservations') return { data: estado.reservas, error: null };
      if (tabela === 'vouchers') return { data: estado.voucher, error: null };
      return { data: null, error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)), rpc: jest.fn() } };
});

const { getOperador, getUnit } = require('../controllers/publicController');
const { servicoMaisReservado } = require('../helpers/reservaPublica');
const { validarVoucher } = require('../controllers/vouchersController');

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

beforeEach(() => {
  jest.clearAllMocks();
  estado.consultas = [];
  estado.operador = {
    id: 'op1', name: 'Sal Aventura', slug: 'demo', operator_type: 'activity', onboarding_complete: true,
    plan_status: 'active', trial_ends_at: null, plan_paid_until: null,
  };
  estado.unidades = [{ id: 'u1', name: 'A' }, { id: 'u2', name: 'B' }];
  estado.visitas = 0;
  estado.reservas = [];
  estado.voucher = null;
  estado.falhaVisitas = false;
});

describe('servicoMaisReservado', () => {
  const linhas = (mapa) => Object.entries(mapa).flatMap(([id, n]) => Array.from({ length: n }, () => ({ unit_id: id })));

  it('devolve o servico com mais reservas quando tem pelo menos 3 e fica a frente', () => {
    expect(servicoMaisReservado(linhas({ u1: 2, u2: 5 }), ['u1', 'u2'])).toBe('u2');
  });
  it('empate no primeiro lugar: nenhum', () => {
    expect(servicoMaisReservado(linhas({ u1: 4, u2: 4 }), ['u1', 'u2'])).toBeNull();
  });
  it('menos de 3 reservas: nenhum', () => {
    expect(servicoMaisReservado(linhas({ u1: 2, u2: 0 }), ['u1', 'u2'])).toBeNull();
  });
  it('so conta servicos activos da pagina', () => {
    expect(servicoMaisReservado(linhas({ antigo: 9, u1: 3 }), ['u1', 'u2'])).toBe('u1');
  });
  it('com um so servico nao ha "mais popular"', () => {
    expect(servicoMaisReservado(linhas({ u1: 9 }), ['u1'])).toBeNull();
  });
});

describe('getOperador', () => {
  it('pede a duracao e a unidade de preco dos servicos', async () => {
    await chamar(getOperador, { params: { slug: 'demo' } });
    const consultaUnidades = estado.consultas.find((c) => c.tabela === 'units');
    expect(consultaUnidades.selects[0]).toMatch(/duration_minutes/);
    expect(consultaUnidades.selects[0]).toMatch(/price_unit/);
  });

  it('devolve as visitas reais de hoje (desde a meia-noite de Cabo Verde)', async () => {
    estado.visitas = 14;
    const { corpo } = await chamar(getOperador, { params: { slug: 'demo' } });
    expect(corpo.data.stats.views_today).toBe(14);
    const visitas = estado.consultas.find((c) => c.tabela === 'page_views');
    expect(visitas.opts).toEqual({ count: 'exact', head: true });
    const desde = visitas.filtros.find((f) => f[0] === 'gte');
    expect(desde[2]).toMatch(/T00:00:00-01:00$/);
  });

  it('devolve o servico mais reservado nos ultimos 90 dias, sem contar canceladas nem pendentes', async () => {
    estado.reservas = [{ unit_id: 'u2' }, { unit_id: 'u2' }, { unit_id: 'u2' }, { unit_id: 'u1' }];
    const { corpo } = await chamar(getOperador, { params: { slug: 'demo' } });
    expect(corpo.data.stats.popular_unit_id).toBe('u2');
    const reservas = estado.consultas.find((c) => c.tabela === 'reservations');
    expect(reservas.filtros).toEqual(expect.arrayContaining([['eq', 'operator_id', 'op1'], ['not', 'status', 'in', '(cancelled,pending)']]));
  });

  it('se a contagem de visitas falhar, a pagina abre na mesma (sem numeros)', async () => {
    estado.falhaVisitas = true;
    const { status, corpo } = await chamar(getOperador, { params: { slug: 'demo' } });
    expect(status).toBe(200);
    expect(corpo.data.operator.id).toBe('op1');
    expect(corpo.data.stats.views_today).toBeUndefined();
  });
});

describe('getUnit: servicos semelhantes', () => {
  it('pedem a duracao e a unidade de preco', async () => {
    estado.unidades = { id: 'u1', name: 'A', operator_id: 'op1', status: 'active', unit_type: 'tour' };
    await chamar(getUnit, { params: { slug: 'demo', unitId: 'u1' } });
    const semelhantes = estado.consultas.filter((c) => c.tabela === 'units').find((c) => c.filtros.some((f) => f[0] === 'neq'));
    expect(semelhantes.selects[0]).toMatch(/duration_minutes/);
    expect(semelhantes.selects[0]).toMatch(/price_unit/);
  });
});

describe('validarVoucher: erros com acentos e em ingles', () => {
  it('codigo inexistente', async () => {
    const r = await validarVoucher('op1', 'NADA', 'u1', 100);
    expect(r).toEqual(expect.objectContaining({ valid: false, error: 'Código inválido', error_en: 'Invalid code' }));
  });
  it('codigo expirado', async () => {
    estado.voucher = { id: 'v1', code: 'VELHO', active: true, expires_at: '2020-01-01', max_uses: 0, uses_count: 0, min_amount: 0, unit_ids: [] };
    const r = await validarVoucher('op1', 'VELHO', 'u1', 100);
    expect(r).toEqual(expect.objectContaining({ valid: false, error: 'Código expirado', error_en: 'This code has expired' }));
  });
  it('codigo de outro servico', async () => {
    estado.voucher = { id: 'v1', code: 'SO2', active: true, expires_at: null, max_uses: 0, uses_count: 0, min_amount: 0, unit_ids: ['u2'] };
    const r = await validarVoucher('op1', 'SO2', 'u1', 100);
    expect(r).toEqual(expect.objectContaining({ valid: false, error: 'Código não aplicável a este serviço', error_en: 'This code does not apply to this service' }));
  });
  it('valor minimo', async () => {
    estado.voucher = { id: 'v1', code: 'MIN', active: true, expires_at: null, max_uses: 0, uses_count: 0, min_amount: 200, unit_ids: [] };
    const r = await validarVoucher('op1', 'MIN', 'u1', 100);
    expect(r).toEqual(expect.objectContaining({ valid: false, error: 'Valor mínimo da reserva: 200', error_en: 'Minimum booking amount: 200' }));
  });
});
