/* Despesas e salarios: so para planos Pro ou Business (o painel ja escondia, o servidor nao
   bloqueava); valores e moedas validados como nas receitas manuais. */
const mockInseridos = [];
const mockActualizados = [];
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = {};
    let modo = null;
    let linha = null;
    b.select = () => b;
    b.eq = () => b;
    b.order = () => b;
    b.insert = (l) => { modo = 'insert'; linha = l; return b; };
    b.update = (l) => { modo = 'update'; linha = l; return b; };
    const resolver = () => {
      if (modo === 'insert') { mockInseridos.push([tabela, linha]); return { data: { id: 'novo', ...linha }, error: null }; }
      if (modo === 'update') { mockActualizados.push([tabela, linha]); return { data: { id: 'x', ...linha }, error: null }; }
      return { data: [], error: null };
    };
    b.single = async () => resolver();
    b.maybeSingle = async () => resolver();
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const requirePlano = require('../middleware/requirePlano');
const { criarDespesa, actualizarDespesa } = require('../controllers/expensesController');

function resposta() {
  const res = { statusCode: 200, corpo: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (j) => { res.corpo = j; return res; };
  return res;
}

async function chamar(fn, req) {
  const res = resposta();
  const next = jest.fn();
  await fn({ params: {}, body: {}, ...req }, res, next);
  if (next.mock.calls.length && next.mock.calls[0][0]) throw next.mock.calls[0][0];
  return { res, next };
}

beforeEach(() => { mockInseridos.length = 0; mockActualizados.length = 0; });

describe('requirePlano', () => {
  it.each([['pro'], ['business']])('plano %s passa', async (plan) => {
    const { res, next } = await chamar(requirePlano('pro'), { operator: { id: 'op1', plan } });
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.corpo).toBeNull();
  });

  it.each([['starter'], [null], ['desconhecido']])('plano %p recusado com PLAN_REQUIRED', async (plan) => {
    const { res, next } = await chamar(requirePlano('pro'), { operator: { id: 'op1', plan } });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.corpo.code).toBe('PLAN_REQUIRED');
  });
});

describe('validacao de despesas', () => {
  it.each([[0], [-5], ['abc'], ['']])('valor %p recusado sem gravar', async (amount) => {
    const { res } = await chamar(criarDespesa, { operator: { id: 'op1' }, body: { category: 'Renda', amount, date: '2026-12-05' } });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe('INVALID_AMOUNT');
    expect(mockInseridos).toHaveLength(0);
  });

  it('moeda desconhecida recusada', async () => {
    const { res } = await chamar(criarDespesa, { operator: { id: 'op1' }, body: { category: 'Renda', amount: 10, currency: 'USD', date: '2026-12-05' } });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe('INVALID_CURRENCY');
  });

  it('despesa valida grava em numero', async () => {
    const { res } = await chamar(criarDespesa, { operator: { id: 'op1' }, body: { category: 'Renda', amount: '30.5', currency: 'CVE', date: '2026-12-05' } });
    expect(res.statusCode).toBe(201);
    expect(mockInseridos[0][1]).toMatchObject({ amount: 30.5, currency: 'CVE' });
  });

  it('actualizar com valor invalido e recusado', async () => {
    const { res } = await chamar(actualizarDespesa, { operator: { id: 'op1' }, params: { id: 'e1' }, body: { amount: -1 } });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe('INVALID_AMOUNT');
    expect(mockActualizados).toHaveLength(0);
  });
});

describe('validacao de receitas manuais ao actualizar', () => {
  it('valor zero recusado', async () => {
    const { actualizarReceitaManual } = require('../controllers/financeiroController');
    const { res } = await chamar(actualizarReceitaManual, { operator: { id: 'op1' }, params: { id: 'm1' }, body: { amount: 0 } });
    expect(res.statusCode).toBe(400);
    expect(res.corpo.code).toBe('INVALID_AMOUNT');
    expect(mockActualizados).toHaveLength(0);
  });
});
