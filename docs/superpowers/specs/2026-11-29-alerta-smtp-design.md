# Alertas ao fundador por SMTP do Hostinger (sem depender do SendGrid)

Date: 2026-11-29. Owner: Rits Delgado. Small change, approved in chat ("sim, avança").

## Why

On 2026-11-28 SendGrid refused every send for about 26 hours. The failed-email alert itself goes out by SendGrid email, and the WhatsApp channel (OpenWA) was also down, so nobody was told. A hotel application waited more than a day.

## What

- **Which alerts:** the founder alert email for failed emails (`alertarFundador` in `backend/src/services/emailRetryService.js`) and the OpenWA alert email (`alertadorPorOmissao` in `backend/src/messaging/router.js`).
- **First route:** Hostinger SMTP (`smtp.hostinger.com`, port 465, TLS), sent as `noreply@saldesk.cv`, to the same address as today (`ALERT_EMAIL` / `OPENWA_ALERT_EMAIL` / `BCC_EMAIL`).
- **Fallback:** today's SendGrid path (`enviarEmail` with `kind: 'alert'`), used when SMTP is not configured (`ALERT_SMTP_USER` / `ALERT_SMTP_PASS` missing) or when the SMTP send fails. When SMTP works there is no duplicate alert.
- **WhatsApp alert:** unchanged.
- **Password:** never passes through the builder. A script on the VPS asks for it (hidden input) and writes it to `backend/.env`.
- **Check:** after deploy, one test alert to the founder's address confirms it arrives.

## Approaches considered

1. **Hostinger SMTP for alerts.** Chosen by the owner ("avança com a tua escolha"). No new account, nothing to install on devices, and SPF already includes Hostinger.
2. **Telegram bot.** Very reliable, but a new app and bot to set up.
3. **Web push.** Already in the code but never used in production (0 subscriptions), and browsers can delay it.

## Non-goals

- Hostinger as a fallback for all transactional emails, such as customers' confirmations. The owner decides later.
- Any change to the WhatsApp channel, the retry queue or SendGrid.

## Builder calls

- New backend dependency: `nodemailer`.
- Environment variables:
  - `ALERT_SMTP_USER` and `ALERT_SMTP_PASS`;
  - optional `ALERT_SMTP_HOST`, default `smtp.hostinger.com`;
  - optional `ALERT_SMTP_PORT`, default 465.
- SMTP timeout of 15 s, so a hung SMTP never blocks the worker cycle.
