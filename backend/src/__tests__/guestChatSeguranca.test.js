/* Chat da pagina publica: so le e escreve numa conversa quem tem a chave dela.
   Um email que ja e cliente tem de confirmar um codigo enviado para esse email. */
process.env.ENCRYPTION_KEY = 'b'.repeat(64);

jest.mock('../helpers/bookingHelpers', () => ({}));
jest.mock('../helpers/customerHelper', () => ({ obterOuCriarCliente: jest.fn(), procurarClientePorEmail: jest.fn() }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve({ ok: true })) }));
jest.mock('../helpers/languageHelper', () => ({ detectarIdioma: jest.fn() }));
jest.mock('../helpers/emailTemplates', () => ({}));
jest.mock('../controllers/vouchersController', () => ({}));
jest.mock('../controllers/affiliatesController', () => ({}));
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));
jest.mock('../services/discoverCatalogService', () => ({ getDiscoverCatalog: jest.fn() }));
jest.mock('../services/pushService', () => ({ notifyOperator: jest.fn(() => Promise.resolve()) }));
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn() }));

const estado = { operador: null, clientes: {}, inseridas: [], historico: [], notificacoes: [] };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { op: 'select', linha: null, filtros: {} };
    ['select', 'in', 'gte', 'order', 'limit', 'or'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.eq = jest.fn((col, v) => { b.filtros[col] = v; return b; });
    b.insert = jest.fn((linha) => { b.op = 'insert'; b.linha = linha; return b; });
    const resolver = () => {
      if (tabela === 'operators') return { data: estado.operador, error: null };
      if (tabela === 'customers') {
        const c = estado.clientes[b.filtros.id];
        return { data: c && c.operator_id === b.filtros.operator_id ? c : null, error: null };
      }
      if (tabela === 'messages' && b.op === 'insert') {
        estado.inseridas.push(b.linha);
        return { data: { id: `m${estado.inseridas.length}`, sender_type: b.linha.sender_type, content: b.linha.content, channel: 'internal', created_at: 't' }, error: null };
      }
      if (tabela === 'messages') return { data: estado.historico, error: null };
      if (tabela === 'notifications' && b.op === 'insert') { estado.notificacoes.push(b.linha); return { error: null }; }
      return { data: [], error: null };
    };
    b.maybeSingle = jest.fn(() => Promise.resolve(resolver()));
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { obterOuCriarCliente, procurarClientePorEmail } = require('../helpers/customerHelper');
const { enviarEmail } = require('../helpers/emailHelper');
const { sendGuestChatMessage, getGuestChatHistory, verifyGuestChat } = require('../controllers/publicController');
const sessao = require('../helpers/chatPublicoSessao');

const MARIA = { id: 'c-maria', operator_id: 'op1', name: 'Maria', email: 'maria@example.com' };

function resposta() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

async function chamar(fn, req) {
  const res = resposta();
  const next = jest.fn();
  await fn({ params: { slug: 'demo' }, query: {}, body: {}, ...req }, res, next);
  const status = res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200;
  return { status, corpo: res.json.mock.calls[0]?.[0], next };
}

beforeEach(() => {
  jest.clearAllMocks();
  sessao._limparMemoria();
  estado.operador = { id: 'op1', name: 'Sal Aventura', business_name: null, email: 'op@example.com', push_subscription: null, chat_auto_reply: null };
  estado.clientes = { [MARIA.id]: MARIA };
  estado.inseridas = [];
  estado.notificacoes = [];
  estado.historico = [{ id: 'h1', sender_type: 'guest', content: 'mensagem privada' }];
  procurarClientePorEmail.mockResolvedValue(null);
  obterOuCriarCliente.mockResolvedValue({ id: 'c-novo', name: 'Novo' });
});

describe('historico da conversa', () => {
  it('sem chave recusa e nao devolve mensagens', async () => {
    const { status, corpo } = await chamar(getGuestChatHistory, { body: { customer_id: MARIA.id } });
    expect(status).toBe(403);
    expect(corpo.code).toBe('CHAT_FORBIDDEN');
    expect(corpo.data).toBeUndefined();
  });

  it('com a chave de outra conversa recusa', async () => {
    const outra = sessao.chaveConversa('op1', 'c-outro');
    const { status } = await chamar(getGuestChatHistory, { body: { customer_id: MARIA.id, token: outra } });
    expect(status).toBe(403);
  });

  it('o numero de cliente no endereco ja nao chega', async () => {
    const { status } = await chamar(getGuestChatHistory, { query: { customer_id: MARIA.id } });
    expect(status).toBe(403);
  });

  it('com a chave certa devolve as mensagens', async () => {
    const token = sessao.chaveConversa('op1', MARIA.id);
    const { status, corpo } = await chamar(getGuestChatHistory, { body: { customer_id: MARIA.id, token } });
    expect(status).toBe(200);
    expect(corpo.data).toEqual(estado.historico);
  });
});

describe('enviar mensagem', () => {
  it('email novo: cria o cliente, grava a mensagem e devolve a chave', async () => {
    const { status, corpo } = await chamar(sendGuestChatMessage, { body: { name: 'Novo', email: 'novo@example.com', content: 'Ola' } });
    expect(status).toBe(201);
    expect(corpo.data.customer_id).toBe('c-novo');
    expect(sessao.chaveValida('op1', 'c-novo', corpo.data.token)).toBe(true);
    expect(estado.inseridas.filter((l) => l.sender_type === 'guest')).toHaveLength(1);
  });

  it('a notificacao da mensagem vem na lingua do operador', async () => {
    estado.operador.language = 'en';
    await chamar(sendGuestChatMessage, { body: { name: 'Novo', email: 'novo@example.com', content: 'Ola' } });
    expect(estado.notificacoes.map((n) => n.content)).toEqual(['Novo sent a message through the website chat']);
  });

  it('email de cliente existente: nao grava, nao devolve o cliente e envia um codigo para esse email', async () => {
    procurarClientePorEmail.mockResolvedValue(MARIA);
    const { status, corpo } = await chamar(sendGuestChatMessage, { body: { name: 'Intruso', email: 'Maria@Example.com ', content: 'Ola' } });
    expect(status).toBe(202);
    expect(corpo.data).toEqual({ verification_required: true });
    expect(JSON.stringify(corpo)).not.toContain(MARIA.id);
    expect(estado.inseridas).toHaveLength(0);
    expect(obterOuCriarCliente).not.toHaveBeenCalled();
    expect(enviarEmail).toHaveBeenCalledTimes(1);
    const email = enviarEmail.mock.calls[0][0];
    expect(email.to).toBe('maria@example.com');
    expect(email.fromName).toBe('Sal Aventura');
    expect(email.text).toContain(sessao.codigoVerificacao('op1', MARIA.id));
    expect(email.html).toContain(sessao.codigoVerificacao('op1', MARIA.id));
  });

  it('nao reenvia o codigo mais do que uma vez por minuto', async () => {
    procurarClientePorEmail.mockResolvedValue(MARIA);
    await chamar(sendGuestChatMessage, { body: { email: MARIA.email, content: 'a' } });
    const segundo = await chamar(sendGuestChatMessage, { body: { email: MARIA.email, content: 'b' } });
    expect(segundo.status).toBe(202);
    expect(enviarEmail).toHaveBeenCalledTimes(1);
  });

  it('codigo em ingles quando o widget esta em ingles', async () => {
    procurarClientePorEmail.mockResolvedValue(MARIA);
    await chamar(sendGuestChatMessage, { body: { email: MARIA.email, content: 'a', lang: 'en' } });
    expect(enviarEmail.mock.calls[0][0].subject).toMatch(/code/i);
  });

  it('com numero de cliente mas sem chave recusa e nao grava', async () => {
    const { status, corpo } = await chamar(sendGuestChatMessage, { body: { customer_id: MARIA.id, content: 'Ola' } });
    expect(status).toBe(403);
    expect(corpo.code).toBe('CHAT_FORBIDDEN');
    expect(estado.inseridas).toHaveLength(0);
  });

  it('com numero de cliente e chave certa grava na conversa', async () => {
    const token = sessao.chaveConversa('op1', MARIA.id);
    const { status, corpo } = await chamar(sendGuestChatMessage, { body: { customer_id: MARIA.id, token, content: 'Ola' } });
    expect(status).toBe(201);
    expect(corpo.data.customer_id).toBe(MARIA.id);
    expect(corpo.data.token).toBe(token);
    expect(estado.inseridas[0]).toMatchObject({ sender_id: MARIA.id, sender_type: 'guest', content: 'Ola' });
  });
});

describe('confirmar o codigo', () => {
  beforeEach(() => procurarClientePorEmail.mockResolvedValue(MARIA));

  it('codigo certo devolve o cliente e a chave da conversa', async () => {
    const code = sessao.codigoVerificacao('op1', MARIA.id);
    const { status, corpo } = await chamar(verifyGuestChat, { body: { email: MARIA.email, code } });
    expect(status).toBe(200);
    expect(corpo.data).toMatchObject({ customer_id: MARIA.id, name: 'Maria' });
    expect(sessao.chaveValida('op1', MARIA.id, corpo.data.token)).toBe(true);
  });

  it('codigo errado recusa sem dizer de quem e', async () => {
    const certo = sessao.codigoVerificacao('op1', MARIA.id);
    const errado = certo === '123456' ? '654321' : '123456';
    const { status, corpo } = await chamar(verifyGuestChat, { body: { email: MARIA.email, code: errado } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_CODE');
    expect(corpo.data).toBeUndefined();
  });

  it('email que nao e cliente da a mesma resposta que codigo errado', async () => {
    procurarClientePorEmail.mockResolvedValue(null);
    const { status, corpo } = await chamar(verifyGuestChat, { body: { email: 'x@example.com', code: '123456' } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_CODE');
  });

  it('depois de 5 tentativas erradas bloqueia, mesmo com o codigo certo', async () => {
    const certo = sessao.codigoVerificacao('op1', MARIA.id);
    const errado = certo === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) await chamar(verifyGuestChat, { body: { email: MARIA.email, code: errado } });
    const { status, corpo } = await chamar(verifyGuestChat, { body: { email: MARIA.email, code: certo } });
    expect(status).toBe(429);
    expect(corpo.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('sem email ou sem codigo pede os campos', async () => {
    const { status, corpo } = await chamar(verifyGuestChat, { body: { email: MARIA.email } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('MISSING_FIELDS');
  });
});
