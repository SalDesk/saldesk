/* Copia oculta (BCC) para contacto@ sem links nem codigos pessoais (verificacao de 2026-12-08).
   Todos os emails seguem com copia oculta para contacto@saldesk.cv. Nos que levam um link ou codigo
   pessoal (pedido de avaliacao, recuperacao de password, convite, primeiro acesso, confirmacao de
   email, codigo do chat), quem lesse essa caixa podia agir em nome do cliente (ex. avaliar por ele,
   mudar-lhe a password). Esses emails saem agora sem BCC, e a caixa recebe uma copia a parte com os
   segredos retirados. */
jest.mock('@sendgrid/mail', () => ({ setApiKey: jest.fn(), send: jest.fn() }));
const inseridos = [];
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: jest.fn(() => ({ insert: jest.fn((linha) => { inseridos.push(linha); return Promise.resolve({ error: null }); }) })),
  },
}));

const fs = require('fs');
const path = require('path');
const sgMail = require('@sendgrid/mail');
const { enviarEmail, reenviarGuardado } = require('../helpers/emailHelper');

const ANTES = { ...process.env };
const LINK = 'https://app.saldesk.cv/review/abc123token';
const LINK_AUTH = 'https://x.supabase.co/auth/v1/verify?token=tok999&type=recovery&redirect_to=https://app.saldesk.cv/reset-password';

beforeEach(() => {
  process.env.SENDGRID_FROM_EMAIL = 'noreply@saldesk.cv';
  process.env.BCC_EMAIL = 'contacto@saldesk.cv';
  sgMail.send.mockReset().mockResolvedValue([{ statusCode: 202 }]);
  inseridos.length = 0;
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => { process.env = ANTES; });

describe('enviarEmail com segredos', () => {
  it('o email ao cliente sai sem copia oculta e com o link', async () => {
    await enviarEmail({ to: 'ana@turista.cv', subject: 'Avalie', text: `Clique: ${LINK}`, segredos: [LINK] });
    const principal = sgMail.send.mock.calls[0][0];
    expect(principal.to).toBe('ana@turista.cv');
    expect(principal.bcc).toBeUndefined();
    expect(principal.text).toContain(LINK);
  });

  it('a caixa recebe uma copia a parte, sem o link, a dizer para quem foi', async () => {
    await enviarEmail({ to: 'ana@turista.cv', subject: 'Avalie', text: `Clique: ${LINK}`, html: `<a href="${LINK}">${LINK}</a>`, segredos: [LINK] });
    expect(sgMail.send).toHaveBeenCalledTimes(2);
    const copia = sgMail.send.mock.calls[1][0];
    expect(copia.to).toBe('contacto@saldesk.cv');
    expect(copia.bcc).toBeUndefined();
    expect(copia.subject).toBe('[Cópia] Avalie');
    expect(copia.text).not.toContain('abc123token');
    expect(copia.html).not.toContain('abc123token');
    expect(copia.text).toContain('ana@turista.cv');
    expect(copia.text).toContain('[retirado da cópia]');
  });

  it('tambem retira o link quando o html o escreve com &amp;', async () => {
    const html = `<a href="${LINK_AUTH.replace(/&/g, '&amp;')}">Repor</a>`;
    await enviarEmail({ to: 'op@exemplo.cv', subject: 'Repor password', text: LINK_AUTH, html, segredos: [LINK_AUTH] });
    const copia = sgMail.send.mock.calls[1][0];
    expect(copia.html).not.toContain('tok999');
    expect(copia.text).not.toContain('tok999');
  });

  it('retira o link e o codigo solto, mesmo quando um esta dentro do outro', async () => {
    await enviarEmail({ to: 'ana@turista.cv', subject: 'Codigo', text: 'Codigo 482913 e link https://a/b?c=482913', segredos: ['https://a/b?c=482913', '482913'] });
    const copia = sgMail.send.mock.calls[1][0];
    expect(copia.text).not.toContain('482913');
  });

  it('uma falha a enviar a copia nunca faz falhar o email ao cliente', async () => {
    sgMail.send.mockResolvedValueOnce([{ statusCode: 202 }]).mockRejectedValueOnce(new Error('falhou'));
    await expect(enviarEmail({ to: 'ana@turista.cv', subject: 's', text: LINK, segredos: [LINK] })).resolves.toBeUndefined();
    expect(inseridos).toHaveLength(0);
  });

  it('se o email ao cliente falhar, guarda-o para reenvio marcado sem copia e nao envia copia', async () => {
    const erro = Object.assign(new Error('Service Unavailable'), { code: 503 });
    sgMail.send.mockRejectedValueOnce(erro);
    await expect(enviarEmail({ to: 'ana@turista.cv', subject: 's', text: LINK, segredos: [LINK] })).rejects.toThrow();
    expect(sgMail.send).toHaveBeenCalledTimes(1);
    expect(inseridos[0].payload.semCopia).toBe(true);
  });

  it('o reenvio de um email guardado sem copia continua sem copia oculta', async () => {
    await reenviarGuardado({ to: 'ana@turista.cv', subject: 's', text: LINK, html: null, attachments: [], semCopia: true });
    expect(sgMail.send.mock.calls[0][0].bcc).toBeUndefined();
  });

  it('sem segredos fica tudo como antes: um envio, com copia oculta', async () => {
    await enviarEmail({ to: 'ana@turista.cv', subject: 'Reserva confirmada', text: 'Obrigado' });
    expect(sgMail.send).toHaveBeenCalledTimes(1);
    expect(sgMail.send.mock.calls[0][0].bcc).toBe('contacto@saldesk.cv');
  });
});

/* Os emails com links ou codigos pessoais passam esses segredos ao enviarEmail */
describe('emails com links ou codigos pessoais', () => {
  const RAIZ = path.join(__dirname, '..');
  function chamadas(rel) {
    const codigo = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
    const lista = [];
    let i = codigo.indexOf('enviarEmail(');
    while (i !== -1) {
      let nivel = 0;
      let j = i + 'enviarEmail'.length;
      for (; j < codigo.length; j += 1) {
        if (codigo[j] === '(') nivel += 1;
        if (codigo[j] === ')') { nivel -= 1; if (nivel === 0) break; }
      }
      lista.push(codigo.slice(i, j + 1));
      i = codigo.indexOf('enviarEmail(', j);
    }
    return lista.filter((c) => !c.startsWith('enviarEmail({ to, subject')); // definicao da funcao
  }
  const comSegredos = (rel) => chamadas(rel).filter((c) => /segredos\s*:/.test(c)).length;

  it.each([
    ['services/pedidoAvaliacaoService.js', 1],
    ['controllers/authController.js', 1],
    ['controllers/travelerAuthController.js', 1],
    ['controllers/staffController.js', 1],
    ['controllers/adminController.js', 2],
    ['helpers/verificacaoEmailViajante.js', 1],
    ['controllers/publicController.js', 1],
  ])('%s: %i envio(s) com segredos', (rel, n) => {
    expect(comSegredos(rel)).toBe(n);
  });
});
