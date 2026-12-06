/* Emails enviados em nome de um operador: saem do endereco da SalDesk, com o nome do operador,
   e as respostas do cliente vao para o email do operador. */
jest.mock('@sendgrid/mail', () => ({ setApiKey: jest.fn(), send: jest.fn() }));
jest.mock('../config/supabase', () => ({ supabaseAdmin: {} }));

const { montarMensagem } = require('../helpers/emailHelper');

const ANTES = { ...process.env };
beforeEach(() => {
  process.env.SENDGRID_FROM_EMAIL = 'noreply@saldesk.cv';
  process.env.BCC_EMAIL = 'contacto@saldesk.cv';
});
afterAll(() => { process.env = ANTES; });

describe('montarMensagem', () => {
  it('por omissao sai como SalDesk e sem endereco de resposta', () => {
    const m = montarMensagem({ to: 'ana@turista.cv', subject: 's', text: 'x' });
    expect(m.from).toEqual({ email: 'noreply@saldesk.cv', name: 'SalDesk' });
    expect(m.replyTo).toBeUndefined();
    expect(m.bcc).toBe('contacto@saldesk.cv');
  });

  it('com fromName e replyTo sai com o nome do operador e as respostas vao para ele', () => {
    const m = montarMensagem({ to: 'ana@turista.cv', subject: 's', text: 'x', fromName: 'Sal Buggy', replyTo: 'buggy@exemplo.cv' });
    expect(m.from).toEqual({ email: 'noreply@saldesk.cv', name: 'Sal Buggy' });
    expect(m.replyTo).toBe('buggy@exemplo.cv');
    expect(m.bcc).toBe('contacto@saldesk.cv');
  });
});
