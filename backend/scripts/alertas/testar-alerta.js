/* Envia um alerta de teste ao fundador pelo mesmo caminho dos alertas reais (helpers/alertaEmail.js)
   e diz por onde saiu: 'smtp' (Hostinger) ou 'sendgrid' (reserva). Nunca mostra valores do .env.
   Correr na VPS: node scripts/alertas/testar-alerta.js (a partir de /var/www/saldesk/repo/backend). */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const { enviarAlertaEmail } = require('../../src/helpers/alertaEmail');

const para = process.env.ALERT_EMAIL || process.env.BCC_EMAIL;
if (!para) {
  console.log('Sem ALERT_EMAIL nem BCC_EMAIL no .env: nada enviado.');
  process.exit(1);
}

enviarAlertaEmail({
  to: para,
  subject: 'SalDesk: alerta de teste',
  text: 'Teste do canal de alertas ao fundador. Se este email chegou, os avisos de emails por entregar e do OpenWA chegam mesmo com o SendGrid em baixo.',
})
  .then((via) => {
    console.log(`Alerta de teste enviado por: ${via}`);
    process.exit(0);
  })
  .catch((err) => {
    const caminhos = process.env.ALERT_SMTP_USER && process.env.ALERT_SMTP_PASS ? 'pelo SMTP e pelo SendGrid' : 'pelo SendGrid (SMTP nao configurado)';
    console.log(`O alerta de teste falhou ${caminhos}:`, err && err.message);
    /* da tempo ao registo da falha (email_failures) antes de sair */
    setTimeout(() => process.exit(1), 2000);
  });
