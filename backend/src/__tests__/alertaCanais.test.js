/* Os dois emails de alerta ao fundador (emails por entregar e OpenWA em baixo) saem por
   enviarAlertaEmail: SMTP do Hostinger primeiro, SendGrid so como reserva. */
jest.mock('../helpers/alertaEmail', () => ({ enviarAlertaEmail: jest.fn(() => Promise.resolve('smtp')) }));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../config/supabase', () => ({ supabaseAdmin: { from: jest.fn() } }));

const { enviarAlertaEmail } = require('../helpers/alertaEmail');
const { enviarEmail } = require('../helpers/emailHelper');
const { alertarFundador } = require('../services/emailRetryService');
const { alertadorPorOmissao } = require('../messaging/router');

describe('canais dos alertas ao fundador', () => {
  let erro;
  beforeEach(() => {
    jest.clearAllMocks();
    erro = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => erro.mockRestore());

  it('alerta_de_emails_sai_por_enviarAlertaEmail_e_nao_directamente_pelo_SendGrid', async () => {
    await alertarFundador('3 email(s) por entregar', 'falha', { env: { ALERT_EMAIL: 'f@x.cv' } });
    expect(enviarAlertaEmail).toHaveBeenCalledTimes(1);
    expect(enviarAlertaEmail).toHaveBeenCalledWith({
      to: 'f@x.cv', subject: 'SalDesk: alerta de emails (falha)', text: '3 email(s) por entregar',
    });
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it('sem_destinatario_nao_envia_email_de_alerta', async () => {
    await alertarFundador('x', 'falha', { env: {} });
    expect(enviarAlertaEmail).not.toHaveBeenCalled();
  });

  it('alerta_do_OpenWA_sai_por_enviarAlertaEmail', async () => {
    const alertar = alertadorPorOmissao({ OPENWA_ALERT_EMAIL: 'f@x.cv' });
    expect(await alertar('OpenWA indisponivel (timeout)')).toBe(true);
    expect(enviarAlertaEmail).toHaveBeenCalledTimes(1);
    const [msg] = enviarAlertaEmail.mock.calls[0];
    expect(msg.to).toBe('f@x.cv');
    expect(msg.subject).toBe('SalDesk: alerta da camada de mensagens (OpenWA)');
    expect(msg.text).toContain('OpenWA indisponivel (timeout)');
    expect(enviarEmail).not.toHaveBeenCalled();
  });
});
