/* Clientes: pesquisa com texto livre, criar sem gravar por cima de um cliente existente
   e enviar email ao cliente a partir do detalhe. */
const estado = { tabelas: {}, chamadas: [], erroInsert: null };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    let linhas = (estado.tabelas[tabela] || []).slice();
    let resultado = null;
    const b = {};
    const registar = (op, ...args) => estado.chamadas.push({ tabela, op, args });
    b.select = jest.fn(() => b);
    b.order = jest.fn(() => b);
    b.or = jest.fn((f) => { registar('or', f); return b; });
    b.eq = jest.fn((c, v) => { linhas = linhas.filter((r) => r[c] === v); return b; });
    b.insert = jest.fn((row) => {
      registar('insert', row);
      resultado = estado.erroInsert
        ? { data: null, error: estado.erroInsert }
        : { data: { id: 'novo', ...row }, error: null };
      return b;
    });
    b.upsert = jest.fn((row) => { registar('upsert', row); resultado = { data: { id: 'up', ...row }, error: null }; return b; });
    b.maybeSingle = jest.fn(() => Promise.resolve(resultado || { data: linhas[0] || null, error: null }));
    b.single = b.maybeSingle;
    b.then = (ok, ko) => Promise.resolve(resultado || { data: linhas, error: null }).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));

const { listar, criar, enviarEmailCliente } = require('../controllers/customersController');
const { enviarEmail } = require('../helpers/emailHelper');

const OPERADOR = { id: 'op1', name: 'Sal Buggy', email: 'buggy@exemplo.cv' };
const CLIENTE = {
  id: 'c1', operator_id: 'op1', name: 'Ana Ferreira', email: 'ana@turista.cv', phone: '+351910000000',
  country_code: 'PT', tags: ['VIP'], custom_price: 45, notes: 'Prefere manha',
};

function resposta() {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  return res;
}
async function chamar(fn, req) {
  const res = resposta();
  const next = jest.fn();
  await fn({ operator: OPERADOR, params: {}, query: {}, body: {}, ...req }, res, next);
  return { res, next };
}
const chamadas = (op) => estado.chamadas.filter((c) => c.op === op);

beforeEach(() => {
  jest.clearAllMocks();
  estado.tabelas = { customers: [CLIENTE] };
  estado.chamadas = [];
  estado.erroInsert = null;
});

describe('listar', () => {
  it('pesquisa com virgula vai entre aspas e nao parte o filtro', async () => {
    const { res, next } = await chamar(listar, { query: { search: 'Silva, Ana' } });
    expect(next).not.toHaveBeenCalled();
    expect(chamadas('or')[0].args[0]).toBe('name.ilike."%Silva, Ana%",email.ilike."%Silva, Ana%"');
    expect(res.json).toHaveBeenCalled();
  });
});

describe('criar', () => {
  it('email que ja existe e recusado e o cliente existente fica intacto', async () => {
    const { res } = await chamar(criar, { body: { name: 'Outro Nome', email: ' ANA@turista.cv ' } });
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      code: 'CUSTOMER_EXISTS', error: 'Já existe um cliente com este email.', data: { id: 'c1' },
    }));
    expect(chamadas('insert')).toHaveLength(0);
    expect(chamadas('upsert')).toHaveLength(0);
  });

  it('email novo cria o cliente com insert (nunca upsert)', async () => {
    const { res } = await chamar(criar, { body: { name: 'Rui Lopes', email: 'Rui@Exemplo.cv', country_code: 'pt', custom_price: '30' } });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(chamadas('upsert')).toHaveLength(0);
    expect(chamadas('insert')[0].args[0]).toEqual(expect.objectContaining({
      operator_id: 'op1', name: 'Rui Lopes', email: 'rui@exemplo.cv', country_code: 'PT', custom_price: 30,
    }));
  });

  it('se outro pedido criar o mesmo email ao mesmo tempo, responde 409 em vez de erro', async () => {
    estado.tabelas.customers = [];
    estado.erroInsert = { code: '23505', message: 'duplicate key value' };
    const { res, next } = await chamar(criar, { body: { name: 'Rui Lopes', email: 'rui@exemplo.cv' } });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'CUSTOMER_EXISTS' }));
  });
});

describe('enviarEmailCliente', () => {
  const enviar = (body, params = { id: 'c1' }) => chamar(enviarEmailCliente, { params, body });

  it('envia ao email do cliente com o nome do operador e respostas para o operador', async () => {
    const { res } = await enviar({ subject: ' Confirmacao ', body: 'Ola Ana,\nAte amanha.' });
    expect(res.status).not.toHaveBeenCalledWith(expect.any(Number));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Email enviado' }));
    expect(enviarEmail).toHaveBeenCalledTimes(1);
    const args = enviarEmail.mock.calls[0][0];
    expect(args).toEqual(expect.objectContaining({
      to: 'ana@turista.cv', subject: 'Confirmacao', fromName: 'Sal Buggy', replyTo: 'buggy@exemplo.cv',
    }));
    expect(args.text).toContain('Ola Ana,\nAte amanha.');
    expect(args.html).toContain('Ola Ana,<br>Ate amanha.');
    expect(args.html).toContain('Sal Buggy');
  });

  it('o texto do operador e escapado no html', async () => {
    await enviar({ subject: 'Teste', body: '<script>alert(1)</script> & "x"' });
    const { html } = enviarEmail.mock.calls[0][0];
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;');
  });

  it('sem assunto ou mensagem responde 400 e nao envia', async () => {
    const { res } = await enviar({ subject: '  ', body: 'x' });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'MISSING_FIELDS' }));
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('assunto ou mensagem demasiado longos responde 400', async () => {
    const { res } = await enviar({ subject: 'a'.repeat(201), body: 'x' });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'TOO_LONG' }));
    const longo = await enviar({ subject: 'ok', body: 'b'.repeat(5001) });
    expect(longo.res.status).toHaveBeenCalledWith(400);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('cliente de outro operador ou inexistente responde 404', async () => {
    estado.tabelas.customers = [{ ...CLIENTE, operator_id: 'op2' }];
    const { res } = await enviar({ subject: 'a', body: 'b' });
    expect(res.status).toHaveBeenCalledWith(404);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('cliente sem email responde 400', async () => {
    estado.tabelas.customers = [{ ...CLIENTE, email: null }];
    const { res } = await enviar({ subject: 'a', body: 'b' });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'NO_EMAIL' }));
  });

  it('falha no envio responde 502 com mensagem clara', async () => {
    enviarEmail.mockRejectedValueOnce(new Error('Unauthorized'));
    const { res, next } = await enviar({ subject: 'a', body: 'b' });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      code: 'EMAIL_FAILED', error: 'Não foi possível enviar o email. Tente de novo mais tarde.',
    }));
  });
});
