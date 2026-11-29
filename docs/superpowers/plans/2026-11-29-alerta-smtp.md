# Alertas por SMTP do Hostinger — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Founder alert emails go out through Hostinger SMTP, falling back to SendGrid.

**Architecture:** One helper `enviarAlertaEmail` (SMTP first, SendGrid fallback) is used by the two alert senders. An owner-run script stores the SMTP password.

**Tech Stack:** Node/Express backend, nodemailer, jest.

**Spec:** `docs/superpowers/specs/2026-11-29-alerta-smtp-design.md`

## Global Constraints

- Comments in Portuguese without accents. Keep line endings. No emojis.
- Never print or log the SMTP password, and never commit secrets.
- Backend tests: `npx jest <file>` from `backend/`; the whole suite is `npx jest`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. SMTP not configured: behaviour identical to today (the alert goes by SendGrid).
2. SMTP throws or times out: the SendGrid fallback is used once and the alert is not lost.
3. SMTP works: SendGrid is not called, so there is no duplicate.
4. The script never echoes the password and never duplicates lines in `.env` on a second run.
5. An error message from nodemailer must not leak the password into the logs.

---

### Task 1: `enviarAlertaEmail` helper

**Files:**
- Create: `backend/src/helpers/alertaEmail.js`
- Test: `backend/src/__tests__/alertaEmail.test.js`
- Modify: `backend/package.json` (add `nodemailer`)

**Produces:** `enviarAlertaEmail({ to, subject, text }, { env = process.env, criarTransporte, enviarSendgrid } = {}) -> Promise<'smtp' | 'sendgrid'>`.
- **With SMTP configured** (`env.ALERT_SMTP_USER` and `env.ALERT_SMTP_PASS` set):
  - transport: host `env.ALERT_SMTP_HOST || 'smtp.hostinger.com'`; port `Number(env.ALERT_SMTP_PORT) || 465`; `secure` is `port === 465`; auth from the two variables; connection, greeting and socket timeouts of 15000 ms;
  - `from: { name: 'SalDesk', address: env.ALERT_SMTP_USER }`;
  - returns `'smtp'` on success.
- **Fallback, when SMTP is not configured or throws:**
  - if SMTP threw, it logs `[Alerta] SMTP falhou: <message, with the password removed>`;
  - it calls `enviarSendgrid({ to, subject, text, kind: 'alert' })` (default: `enviarEmail` from emailHelper) and returns `'sendgrid'`;
  - if that also throws, the error propagates.
- `criarTransporte` defaults to `nodemailer.createTransport`.

- [ ] Tests (fail first):
  - no SMTP env: SendGrid is called once, it returns `'sendgrid'`, and the transport is never created;
  - SMTP env set: `sendMail` is called with the from address, to, subject and text, SendGrid is not called, and it returns `'smtp'`;
  - defaults: port 465 with `secure: true`, host `smtp.hostinger.com`;
  - `sendMail` throws `new Error('auth failed for pass SEGREDO')` with `ALERT_SMTP_PASS='SEGREDO'`: SendGrid is called once, and the logged message does not contain `SEGREDO`;
  - both fail: it rejects.
- [ ] Implement, run `npm install nodemailer`, run the test file, and commit `feat: alerta ao fundador por SMTP do Hostinger com reserva no SendGrid`.

### Task 2: Use it in both alert senders

**Files:**
- Modify: `backend/src/services/emailRetryService.js` (the `alertarFundador` email channel)
- Modify: `backend/src/messaging/router.js` (`alertadorPorOmissao`)
- Test: `backend/src/__tests__/emailRetry.test.js` and `backend/src/__tests__/messagingOpenwa.test.js`, or a new `alertaCanais.test.js`

**Changes:**
- `alertarFundador`: the email channel calls `enviarAlertaEmail({ to: para, subject, text })` instead of `enviarEmail(... kind 'alert')`, with the same subject and text.
- `alertadorPorOmissao`: `enviar` becomes `enviarAlertaEmail` (`criarAlertador` passes `{ to, subject, text }`).

- [ ] Tests (fail first), with `jest.mock('../helpers/alertaEmail')`:
  - `alertarFundador('x', 'falha', { env: { ALERT_EMAIL: 'f@x.cv' } })` calls `enviarAlertaEmail` once, with `to: 'f@x.cv'` and subject `SalDesk: alerta de emails (falha)`;
  - the router's default alerter uses `enviarAlertaEmail`.
- [ ] Implement, run `npx jest` (whole suite), and commit `feat: alertas de emails e do OpenWA saem primeiro por SMTP`.

### Task 3: Owner-run scripts

**Files:**
- Create: `backend/scripts/alertas/configurar-smtp.sh`
- Create: `backend/scripts/alertas/testar-alerta.js`
- Test: `backend/src/__tests__/alertaScripts.test.js` (reads the files as text)

**`configurar-smtp.sh`** (POSIX sh, run on the VPS as saldesk):
- asks for the mailbox, default `noreply@saldesk.cv`;
- asks for the password with `stty -echo`, so it is never echoed;
- writes `ALERT_SMTP_USER=` and `ALERT_SMTP_PASS=` into `/var/www/saldesk/repo/backend/.env`, removing any old lines first so reruns do not duplicate them;
- keeps the existing file permissions;
- prints only "guardado".

**`testar-alerta.js`:**
- loads `backend/.env`;
- sends one test alert through `enviarAlertaEmail` to `ALERT_EMAIL || BCC_EMAIL`;
- prints which path was used (`smtp` or `sendgrid`) and never prints env values.

- [ ] Tests (fail first):
  - the sh script contains `stty -echo`;
  - it never echoes the password variable;
  - it removes existing `ALERT_SMTP_` lines before appending;
  - the js script requires `../../src/helpers/alertaEmail` and does not print `process.env`.
- [ ] Implement, run `npx jest`, and commit `feat: scripts para configurar e testar o alerta por SMTP`.
