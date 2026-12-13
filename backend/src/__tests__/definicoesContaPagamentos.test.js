/* Definicoes, bloco 1 (verificacao de 2026-12-09), do lado do servidor:
   - moeda: so CVE ou EUR, e nao muda depois de haver servicos ou reservas (os precos nao sao
     convertidos -- 15 000 CVE passariam a 15 000 EUR);
   - Pagamentos: "configurado" so com as duas partes das credenciais, valores sem espacos a volta,
     e um erro ao gravar ja nao responde "guardadas". */
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn() }));
jest.mock('../helpers/emailTemplates', () => ({ operatorWelcomeEmail: jest.fn() }));
jest.mock('../middleware/auth', () => (req, res, next) => next());
jest.mock('../middleware/requireOperator', () => (req, res, next) => next());
jest.mock('../middleware/requirePlanActive', () => (req, res, next) => next());

const estado = { contagens: { units: 0, reservations: 0 }, atualizacao: null, erroUpdate: null, lido: null };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { tabela, head: false, update: null };
    b.select = jest.fn((cols, opts) => { if (opts && opts.head) b.head = true; return b; });
    ['eq', 'neq', 'in', 'limit'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.update = jest.fn((valores) => { estado.atualizacao = valores; b.aActualizar = true; return b; });
    const resolver = () => {
      if (b.head) return { data: null, count: estado.contagens[tabela] || 0, error: null };
      if (b.aActualizar) return { data: { id: 'op1', ...estado.atualizacao }, error: estado.erroUpdate };
      if (tabela === 'operators') return { data: estado.lido, error: null };
      return { data: null, error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { updateOperator } = require('../controllers/onboardingController');
const marketing = require('../routes/marketing');
const { encrypt, decrypt } = require('../utils/encrypt');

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
  return {
    status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200,
    corpo: res.json.mock.calls.length ? res.json.mock.calls[0][0] : undefined,
    erro: next.mock.calls.length ? next.mock.calls[0][0] : undefined,
  };
}
const OPERADOR = { id: 'op1', name: 'Sal Aventura', slug: 'sal-aventura', currency: 'CVE' };
const guardar = (corpo) => chamar(updateOperator, { operator: OPERADOR, body: corpo });

function rota(metodo, caminho) {
  const camada = marketing.stack.find((l) => l.route && l.route.path === caminho && l.route.methods[metodo]);
  return camada.route.stack[camada.route.stack.length - 1].handle;
}

beforeEach(() => {
  jest.clearAllMocks();
  estado.contagens = { units: 0, reservations: 0 };
  estado.atualizacao = null;
  estado.erroUpdate = null;
  estado.lido = null;
});

describe('updateOperator: moeda', () => {
  it.each(['USD', 'GBP', 'cve', ''])('recusa %p (so CVE ou EUR)', async (moeda) => {
    const { status, corpo } = await guardar({ currency: moeda });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_CURRENCY');
    expect(estado.atualizacao).toBeNull();
  });

  it('sem servicos nem reservas, muda', async () => {
    const { status } = await guardar({ currency: 'EUR' });
    expect(status).toBe(200);
    expect(estado.atualizacao.currency).toBe('EUR');
  });

  it.each(['units', 'reservations'])('com %s ja criados, nao muda (409) e diz para falar com o suporte', async (tabela) => {
    estado.contagens[tabela] = 3;
    const { status, corpo } = await guardar({ currency: 'EUR', name: 'Novo nome' });
    expect(status).toBe(409);
    expect(corpo.code).toBe('CURRENCY_LOCKED');
    expect(corpo.error).toMatch(/suporte/);
    expect(estado.atualizacao).toBeNull();
  });

  it('enviar a mesma moeda que ja tem nao e uma mudanca', async () => {
    estado.contagens.units = 3;
    const { status } = await guardar({ currency: 'CVE', name: 'Novo nome' });
    expect(status).toBe(200);
    expect(estado.atualizacao.name).toBe('Novo nome');
  });
});

describe('PUT /marketing/payment-settings', () => {
  const put = (body) => chamar(rota('put', '/payment-settings'), { operator: OPERADOR, body });

  it('grava os valores sem espacos a volta', async () => {
    await put({ paypal_client_id: '  AbC123 \n', paypal_client_secret: ' segredo ' });
    expect(decrypt(estado.atualizacao.paypal_client_id_enc)).toBe('AbC123');
    expect(decrypt(estado.atualizacao.paypal_client_secret_enc)).toBe('segredo');
  });

  it('se a gravacao falhar, passa o erro (ja nao responde "guardadas")', async () => {
    estado.erroUpdate = { message: 'falhou' };
    const { corpo, erro } = await put({ paypal_client_id: 'AbC123' });
    expect(corpo).toBeUndefined();
    expect(erro).toBeTruthy();
  });
});

describe('GET /marketing/payment-settings', () => {
  const get = () => chamar(rota('get', '/payment-settings'), { operator: OPERADOR });

  it('PayPal ou Vinti4 so "configurado" com as duas partes', async () => {
    estado.lido = { paypal_client_id_enc: encrypt('AbC123'), sisp_merchant_id_enc: encrypt('900001') };
    let { corpo } = await get();
    expect(corpo.data.has_paypal).toBe(false);
    expect(corpo.data.has_sisp).toBe(false);

    estado.lido = { paypal_client_id_enc: encrypt('AbC123'), paypal_client_secret_enc: encrypt('s'), sisp_merchant_id_enc: encrypt('900001'), sisp_api_key_enc: encrypt('k') };
    ({ corpo } = await get());
    expect(corpo.data.has_paypal).toBe(true);
    expect(corpo.data.has_sisp).toBe(true);
    expect(JSON.stringify(corpo)).not.toMatch(/segredo|"s"|"k"/);
  });
});

/* ───── bloco 3 (verificacao de 2026-12-09) ───── */

describe('updateOperator: idioma e nome (bloco 3)', () => {
  it.each(['de', 'fr', 'xx', ''])('recusa o idioma %p (so pt ou en tem efeito)', async (idioma) => {
    const { status, corpo } = await guardar({ language: idioma });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_LANGUAGE');
    expect(estado.atualizacao).toBeNull();
  });
  it('aceita en', async () => {
    const { status } = await guardar({ language: 'en' });
    expect(status).toBe(200);
    expect(estado.atualizacao.language).toBe('en');
  });
  it.each(['', '   '])('recusa nome vazio %p', async (nome) => {
    const { status, corpo } = await guardar({ name: nome });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_NAME');
  });
  it('grava o nome sem espacos a volta', async () => {
    await guardar({ name: '  Sal Aventura  ' });
    expect(estado.atualizacao.name).toBe('Sal Aventura');
  });
});

describe('Pagamentos: retirar credenciais (bloco 3)', () => {
  const put = (corpo) => chamar(rota('put', '/payment-settings'), { operator: OPERADOR, body: corpo });
  it('retirar PayPal apaga as tres partes', async () => {
    const { status } = await put({ remove_paypal: true });
    expect(status).toBe(200);
    expect(estado.atualizacao).toMatchObject({ paypal_client_id_enc: null, paypal_client_secret_enc: null, paypal_webhook_id_enc: null });
    expect(estado.atualizacao).not.toHaveProperty('sisp_merchant_id_enc');
  });
  it('retirar SISP apaga as duas partes', async () => {
    await put({ remove_sisp: true });
    expect(estado.atualizacao).toMatchObject({ sisp_merchant_id_enc: null, sisp_api_key_enc: null });
    expect(estado.atualizacao).not.toHaveProperty('paypal_client_id_enc');
  });
  it('campo vazio continua a querer dizer "manter"', async () => {
    await put({ paypal_client_id: '' });
    expect(estado.atualizacao).not.toHaveProperty('paypal_client_id_enc');
  });
});

describe('widget: nome do operador escapado (bloco 3)', () => {
  it('aspas e < > no nome nao partem o codigo colado', async () => {
    const res = resposta();
    rota('get', '/widget-code')({ operator: { ...OPERADOR, name: 'Hotel "Sol" <b> -- Mar' } }, res, jest.fn());
    const html = res.json.mock.calls[0][0].data.html;
    expect(html).toContain('title="Reservar em Hotel &quot;Sol&quot; &lt;b&gt;');
    expect(html).not.toContain('"Sol"');
    expect(html.split('-->')).toHaveLength(2); // so o fim do comentario
  });
});
