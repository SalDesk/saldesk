/* Email de alerta ao fundador que nao depende do SendGrid.

   Primeiro tenta o SMTP do Hostinger (caixa @saldesk.cv, ALERT_SMTP_USER / ALERT_SMTP_PASS no .env).
   Sem SMTP configurado, ou se o SMTP falhar, usa o caminho de sempre (SendGrid, kind 'alert', que fica
   em fila e volta a tentar). Assim um SendGrid bloqueado nao cala o aviso e, com o SMTP a funcionar,
   nao ha alertas em duplicado. */

const TEMPO_LIMITE_MS = 15000;

function smtpConfigurado(env) {
  return !!(env.ALERT_SMTP_USER && env.ALERT_SMTP_PASS);
}

/* A mensagem de erro do SMTP nunca leva a palavra-passe para os logs */
function semSegredo(texto, env) {
  const segredo = env.ALERT_SMTP_PASS;
  const s = String(texto || '');
  return segredo ? s.split(segredo).join('***') : s;
}

async function enviarAlertaEmail({ to, subject, text }, { env = process.env, criarTransporte, enviarSendgrid } = {}) {
  if (smtpConfigurado(env)) {
    const porta = Number(env.ALERT_SMTP_PORT) || 465;
    try {
      const criar = criarTransporte || require('nodemailer').createTransport;
      const transporte = criar({
        host: env.ALERT_SMTP_HOST || 'smtp.hostinger.com',
        port: porta,
        secure: porta === 465,
        /* noutra porta (587) o STARTTLS e obrigatorio: as credenciais nunca seguem em claro */
        requireTLS: porta !== 465,
        auth: { user: env.ALERT_SMTP_USER, pass: env.ALERT_SMTP_PASS },
        connectionTimeout: TEMPO_LIMITE_MS,
        greetingTimeout: TEMPO_LIMITE_MS,
        socketTimeout: TEMPO_LIMITE_MS,
      });
      await transporte.sendMail({ from: { name: 'SalDesk', address: env.ALERT_SMTP_USER }, to, subject, text });
      return 'smtp';
    } catch (err) {
      console.error('[Alerta] SMTP falhou:', semSegredo(err && err.message, env));
    }
  }
  const enviar = enviarSendgrid || require('./emailHelper').enviarEmail;
  await enviar({ to, subject, text, kind: 'alert' });
  return 'sendgrid';
}

module.exports = { enviarAlertaEmail };
