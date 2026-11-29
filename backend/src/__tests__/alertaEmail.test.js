/* Alertas ao fundador: primeiro pelo SMTP do Hostinger, com reserva no SendGrid.
   Um SendGrid bloqueado (como a 2026-11-28) nao pode calar o aviso. */
const { enviarAlertaEmail } = require('../helpers/alertaEmail');

const MSG = { to: 'fundador@x.cv', subject: 'SalDesk: alerta de emails (falha)', text: 'texto do alerta' };
const SMTP = { ALERT_SMTP_USER: 'noreply@saldesk.cv', ALERT_SMTP_PASS: 'SEGREDO' };

function transporteFalso(sendMail = jest.fn(() => Promise.resolve({ messageId: 'm1' }))) {
  const opcoes = [];
  const criarTransporte = jest.fn((o) => { opcoes.push(o); return { sendMail }; });
  return { criarTransporte, sendMail, opcoes };
}

describe('enviarAlertaEmail', () => {
  let erro;
  beforeEach(() => { erro = jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => erro.mockRestore());

  it('sem_SMTP_configurado_usa_o_SendGrid_como_hoje', async () => {
    const t = transporteFalso();
    const enviarSendgrid = jest.fn(() => Promise.resolve());
    const via = await enviarAlertaEmail(MSG, { env: {}, criarTransporte: t.criarTransporte, enviarSendgrid });
    expect(via).toBe('sendgrid');
    expect(t.criarTransporte).not.toHaveBeenCalled();
    expect(enviarSendgrid).toHaveBeenCalledTimes(1);
    expect(enviarSendgrid).toHaveBeenCalledWith({ ...MSG, kind: 'alert' });
  });

  it('com_SMTP_envia_pelo_Hostinger_e_nao_chama_o_SendGrid', async () => {
    const t = transporteFalso();
    const enviarSendgrid = jest.fn();
    const via = await enviarAlertaEmail(MSG, { env: SMTP, criarTransporte: t.criarTransporte, enviarSendgrid });
    expect(via).toBe('smtp');
    expect(enviarSendgrid).not.toHaveBeenCalled();
    expect(t.sendMail).toHaveBeenCalledWith({
      from: { name: 'SalDesk', address: 'noreply@saldesk.cv' },
      to: MSG.to, subject: MSG.subject, text: MSG.text,
    });
  });

  it('por_omissao_smtp_hostinger_porta_465_seguro_com_tempo_limite', async () => {
    const t = transporteFalso();
    await enviarAlertaEmail(MSG, { env: SMTP, criarTransporte: t.criarTransporte, enviarSendgrid: jest.fn() });
    expect(t.opcoes[0]).toMatchObject({
      host: 'smtp.hostinger.com', port: 465, secure: true,
      auth: { user: 'noreply@saldesk.cv', pass: 'SEGREDO' },
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 15000,
    });
  });

  it('porta_587_usa_STARTTLS_obrigatorio_e_o_host_pode_ser_outro', async () => {
    const t = transporteFalso();
    await enviarAlertaEmail(MSG, { env: { ...SMTP, ALERT_SMTP_HOST: 'smtp.outro.cv', ALERT_SMTP_PORT: '587' }, criarTransporte: t.criarTransporte, enviarSendgrid: jest.fn() });
    expect(t.opcoes[0]).toMatchObject({ host: 'smtp.outro.cv', port: 587, secure: false, requireTLS: true });
  });

  it('SMTP_a_falhar_cai_no_SendGrid_uma_vez_sem_mostrar_a_palavra_passe', async () => {
    const t = transporteFalso(jest.fn(() => Promise.reject(new Error('auth failed for pass SEGREDO'))));
    const enviarSendgrid = jest.fn(() => Promise.resolve());
    const via = await enviarAlertaEmail(MSG, { env: SMTP, criarTransporte: t.criarTransporte, enviarSendgrid });
    expect(via).toBe('sendgrid');
    expect(enviarSendgrid).toHaveBeenCalledTimes(1);
    const registado = erro.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(registado).toContain('[Alerta] SMTP falhou');
    expect(registado).not.toContain('SEGREDO');
  });

  it('SMTP_e_SendGrid_a_falhar_rejeita', async () => {
    const t = transporteFalso(jest.fn(() => Promise.reject(new Error('smtp em baixo'))));
    const enviarSendgrid = jest.fn(() => Promise.reject(new Error('sendgrid em baixo')));
    await expect(enviarAlertaEmail(MSG, { env: SMTP, criarTransporte: t.criarTransporte, enviarSendgrid }))
      .rejects.toThrow('sendgrid em baixo');
  });
});
