/* Verificacao das Mensagens (2026-12-06): conversas com a SalDesk ordenadas ascendente com limite
   (as novas deixavam de aparecer), fundador sem aviso quando o operador escreve, recipient_id cru
   no filtro .or, resposta por email ao cliente saia como SalDesk sem reply-to e so em texto. */
const mockEstado = { chamadas: [], respostas: {} };

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const reg = { tabela, ops: [] };
    mockEstado.chamadas.push(reg);
    const b = {};
    ['select', 'eq', 'or', 'order', 'limit', 'range', 'update', 'insert', 'neq', 'in'].forEach((m) => {
      b[m] = jest.fn((...args) => { reg.ops.push([m, ...args]); return b; });
    });
    const resolver = () => {
      const r = mockEstado.respostas[tabela];
      const valor = typeof r === 'function' ? r(reg) : r;
      return valor || { data: [], error: null, count: 0 };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});
jest.mock('../services/socketService', () => ({ emitToOperator: jest.fn(), emitToAdmin: jest.fn(), getOnlineOperatorIds: jest.fn(() => []) }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/whatsappHelper', () => ({ enviarWhatsApp: jest.fn(() => Promise.resolve()) }));
jest.mock('../helpers/alertaEmail', () => ({ enviarAlertaEmail: jest.fn(() => Promise.resolve()) }));

const messageController = require('../controllers/messageController');
const founderChat = require('../controllers/founderChatController');
const { enviarEmail } = require('../helpers/emailHelper');
const { enviarAlertaEmail } = require('../helpers/alertaEmail');

const OPERADOR = { id: '11111111-1111-4111-8111-111111111111', name: 'Sal Buggy', email: 'buggy@exemplo.cv' };
const CLIENTE_ID = '22222222-2222-4222-8222-222222222222';

async function chamar(fn, req) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await fn({ operator: OPERADOR, params: {}, query: {}, body: {}, ...req }, res, next);
  return { status: res.status.mock.calls[0]?.[0] ?? 200, corpo: res.json.mock.calls[0]?.[0], erro: next.mock.calls[0]?.[0] };
}
const opsDe = (tabela) => mockEstado.chamadas.filter((c) => c.tabela === tabela).map((c) => c.ops);

beforeEach(() => {
  jest.clearAllMocks();
  mockEstado.chamadas = [];
  mockEstado.respostas = {};
  delete process.env.ALERT_EMAIL;
  process.env.BCC_EMAIL = 'contacto@exemplo.cv';
});

describe('listar mensagens', () => {
  it('recipient_id que nao e um id valido e recusado (nunca entra cru no filtro)', async () => {
    const { status, corpo } = await chamar(messageController.listar, { query: { recipient_id: 'x),or(id.neq.0' } });
    expect(status).toBe(400);
    expect(corpo.code).toBe('INVALID_ID');
    expect(opsDe('messages').flat().some((o) => o[0] === 'or')).toBe(false);
  });

  it('recipient_id valido filtra a conversa', async () => {
    await chamar(messageController.listar, { query: { recipient_id: CLIENTE_ID } });
    const or = opsDe('messages')[0].find((o) => o[0] === 'or');
    expect(or[1]).toContain(`recipient_id.eq.${CLIENTE_ID}`);
  });
});

describe('responder ao cliente por email', () => {
  it('sai com o nome do operador, reply-to do operador, assunto proprio e HTML escapado', async () => {
    mockEstado.respostas.customers = { data: { name: 'Ana', email: 'ana@turista.cv', phone: null }, error: null };
    mockEstado.respostas.messages = { data: { id: 'm1' }, error: null };
    await chamar(messageController.enviar, { body: { content: 'Olá <Ana>\nAté amanhã', recipient_id: CLIENTE_ID, recipient_type: 'guest', channel: 'email' } });
    expect(enviarEmail).toHaveBeenCalledTimes(1);
    const email = enviarEmail.mock.calls[0][0];
    expect(email).toMatchObject({ to: 'ana@turista.cv', fromName: 'Sal Buggy', replyTo: 'buggy@exemplo.cv', subject: 'Mensagem de Sal Buggy' });
    expect(email.html).toContain('Olá &lt;Ana&gt;<br>Até amanhã');
    expect(email.text).toContain('Olá <Ana>');
  });
});

describe('conversa com a SalDesk', () => {
  const MSGS_DESC = [{ id: 'm3', created_at: '2026-12-03' }, { id: 'm2', created_at: '2026-12-02' }, { id: 'm1', created_at: '2026-12-01' }];

  it('lado do operador: le as 100 mais recentes e devolve-as por ordem cronologica', async () => {
    mockEstado.respostas.admin_messages = (reg) => (reg.ops.some((o) => o[0] === 'order') ? { data: MSGS_DESC, error: null } : { data: null, error: null });
    const { corpo } = await chamar(founderChat.getConversation, {});
    const ordem = opsDe('admin_messages')[0].find((o) => o[0] === 'order');
    expect(ordem).toEqual(['order', 'created_at', { ascending: false }]);
    expect(corpo.data.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });

  it('operador escreve e o fundador nao tem nada por ler: recebe um aviso por email', async () => {
    mockEstado.respostas.admin_messages = (reg) => (reg.ops.some((o) => o[0] === 'insert')
      ? { data: { id: 'novo', content: 'Preciso de ajuda' }, error: null }
      : { data: [], error: null, count: 0 });
    await chamar(founderChat.sendMessage, { body: { content: 'Preciso de ajuda' } });
    expect(enviarAlertaEmail).toHaveBeenCalledTimes(1);
    const aviso = enviarAlertaEmail.mock.calls[0][0];
    expect(aviso.to).toBe('contacto@exemplo.cv');
    expect(aviso.subject).toContain('Sal Buggy');
    expect(aviso.text).toContain('Preciso de ajuda');
  });

  it('ja havia mensagens do operador por ler: nao repete o aviso', async () => {
    mockEstado.respostas.admin_messages = (reg) => (reg.ops.some((o) => o[0] === 'insert')
      ? { data: { id: 'novo', content: 'Outra' }, error: null }
      : { data: [{ id: 'antiga' }], error: null, count: 1 });
    await chamar(founderChat.sendMessage, { body: { content: 'Outra' } });
    expect(enviarAlertaEmail).not.toHaveBeenCalled();
  });
});

/* Bloco B: as nao lidas por conversa so contavam o que chegava com a pagina aberta */
describe('ultima actividade e nao lidas por conversa', () => {
  it('devolve as nao lidas recebidas por conversa (cliente, colaborador, grupo)', async () => {
    const OP = OPERADOR.id;
    mockEstado.respostas.messages = (reg) => (reg.ops.some((o) => o[0] === 'eq' && o[1] === 'is_read')
      ? { data: [
        { sender_id: 'cli1', sender_type: 'guest', recipient_id: null, group_id: null },
        { sender_id: 'cli1', sender_type: 'guest', recipient_id: null, group_id: null },
        { sender_id: 'st1', sender_type: 'staff', recipient_id: OP, group_id: null },
        { sender_id: 'st2', sender_type: 'staff', recipient_id: 'st3', group_id: null },
        { sender_id: 'st1', sender_type: 'staff', recipient_id: null, group_id: 'g1' },
      ], error: null }
      : { data: [{ sender_id: 'cli1', recipient_id: OP, group_id: null, created_at: '2026-12-10' }], error: null });
    const { corpo } = await chamar(messageController.listarUltimaActividade, {});
    expect(corpo.data).toEqual({ cli1: '2026-12-10' });
    expect(corpo.unread).toEqual({ cli1: 2, st1: 1, g1: 1 });
  });
});
