/**
 * SalDesk — Email Templates
 * Templates HTML profissionais para emails transaccionais.
 * Paleta: ocean-700 (#0D5470) + sand-500 (#D4A82A). Sem emojis.
 */

const { diaDaRecolha } = require('./saidas');

const OCEAN  = '#0D5470';
const SAND   = '#D4A82A';
const INK    = '#1A2332';
const MUTED  = '#6B7280';
const BORDER = '#E5E8EC';
const BG     = '#F9FAFB';

const FONT = "Arial, Helvetica, sans-serif";

function formatMoney(value, currency = 'EUR') {
  const n = Number(value || 0);
  return `${n.toFixed(2)} ${currency}`;
}

function formatDate(dateStr, idioma = 'pt') {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const locale = idioma === 'en' ? 'en-GB' : 'pt-PT';
  return d.toLocaleDateString(locale, { day: '2-digit', month: 'long', year: 'numeric' });
}

function formatDateShort(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/* Texto que vem de fora (cliente, operador, vendedor) antes de entrar em HTML ou num atributo */
function escapar(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/* Valor usado no assunto: sem quebras de linha */
function umaLinha(valor) {
  return String(valor ?? '').replace(/[\r\n]+/g, ' ');
}

/* ── Building blocks ── */

function logoBlock() {
  return `
    <tr>
      <td style="padding:24px 32px 0;background:#FFFFFF;text-align:center;">
        <div style="text-align:center; margin-bottom:24px;">
          <img src="https://saldesk.cv/logo-email.png" alt="SalDesk" width="160" style="display:inline-block;width:160px;max-width:160px;height:auto;" />
        </div>
      </td>
    </tr>`;
}

function ctaButton(url, label) {
  if (!url || !label) return '';
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 4px;">
      <tr>
        <td style="border-radius:4px;background:${OCEAN};">
          <a href="${url}" target="_blank"
             style="display:inline-block;padding:12px 28px;font-family:${FONT};font-size:14px;font-weight:bold;color:#FFFFFF;text-decoration:none;border-radius:4px;letter-spacing:0.3px;">
            ${label}
          </a>
        </td>
      </tr>
    </table>`;
}

/* value: texto simples, escapado aqui */
function detailRow(label, value) {
  if (value === null || value === undefined || value === '') return '';
  return `
    <tr>
      <td style="padding:9px 0;border-bottom:1px solid ${BORDER};font-family:${FONT};font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:0.5px;color:${MUTED};width:42%;">${label}</td>
      <td style="padding:9px 0;border-bottom:1px solid ${BORDER};font-family:${FONT};font-size:14px;color:${INK};text-align:right;">${escapar(value)}</td>
    </tr>`;
}

function detailsTable(rowsHtml) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 4px;">${rowsHtml}</table>`;
}

function sectionLabel(text) {
  return `<p style="margin:24px 0 4px;font-family:${FONT};font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:0.5px;color:${OCEAN};">${text}</p>`;
}

/* html: quem chama escapa o que vem de fora */
function paragraph(html) {
  return `<p style="margin:0 0 16px;font-family:${FONT};font-size:14px;line-height:1.6;color:${INK};">${html}</p>`;
}

/* ── Layout ── */

function wrapEmail({ title, introHtml, bodyHtml, ctaUrl, ctaLabel }) {
  return `<!DOCTYPE html>
<html lang="pt">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
</head>
<body style="margin:0;padding:0;background:${BG};font-family:${FONT};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BG};padding:24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#FFFFFF;border-radius:8px;overflow:hidden;border:1px solid ${BORDER};">
          ${logoBlock()}
          <tr>
            <td style="padding:32px 28px;">
              <h1 style="margin:0 0 12px;font-family:${FONT};font-size:20px;font-weight:bold;color:${INK};">${title}</h1>
              ${introHtml || ''}
              ${bodyHtml || ''}
              ${ctaButton(ctaUrl, ctaLabel)}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background:${BG};border-top:1px solid ${BORDER};text-align:center;">
              <p style="margin:0;font-family:${FONT};font-size:11px;color:${MUTED};letter-spacing:0.3px;">
                Powered by SalDesk &middot; saldesk.cv
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// '08:30:00' -> '08:30'
function horaCurta(hora) {
  return hora ? String(hora).slice(0, 5) : null;
}

/* Hora do local de recolha escolhido; quando e na vespera da saida, tambem o dia ("23:45 na véspera (…)"). */
function horaDaRecolha(checkIn, pickupTime, startTime, idioma) {
  const hora = horaCurta(pickupTime);
  const dia = diaDaRecolha(checkIn, pickupTime, startTime);
  if (!hora || dia === checkIn) return hora;
  return `${hora} ${idioma === 'en' ? 'the day before' : 'na véspera'} (${formatDate(dia, idioma)})`;
}

/* ── a) Confirmacao ao cliente ── */

/* Janela de recolha por omissao para actividades com recolha no
   alojamento (buggy/passeios) -- pedido explicito do utilizador, nao
   inventado: e o horario real que estes operadores usam na pratica.
   So aparece com o hotel do cliente (pickupLocation), nunca sozinha nem
   ao lado de um local de recolha escolhido (pickupName). */
const DEFAULT_PICKUP_WINDOW_PT = '09:00 — 09:30';
const DEFAULT_PICKUP_WINDOW_EN = '9:00 AM — 9:30 AM';

/* pickupName e pickupTime: local de recolha escolhido e a hora gravada (pode nao haver). startTime: hora da
   saida, para saber se a recolha e na vespera.
   pickupLocation: hotel do cliente; so conta quando nao ha local escolhido. */
function confirmacaoClienteEmail({
  idioma = 'pt',
  customerName,
  tourName,
  checkIn,
  checkOut,
  guests,
  total,
  currency = 'EUR',
  operator,
  status = 'pending',
  pickupName,
  pickupTime,
  startTime,
  pickupLocation,
}) {
  const en = idioma === 'en';
  const confirmed = status === 'confirmed';
  const operatorName = operator?.name || (en ? 'the operator' : 'o operador');
  const operatorNameHtml = escapar(operatorName);
  const customerNameHtml = escapar(customerName);

  const subject = umaLinha(confirmed
    ? (en ? `Booking confirmed with ${operatorName} — ${tourName}` : `Reserva confirmada com ${operatorName} — ${tourName}`)
    : (en ? `Booking received — ${tourName}`  : `Reserva recebida — ${tourName}`));

  const dateLabel = (checkOut && checkOut !== checkIn)
    ? `${formatDate(checkIn, idioma)} → ${formatDate(checkOut, idioma)}`
    : formatDate(checkIn, idioma);

  const introConfirmed = en
    ? `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">Hello ${customerNameHtml}, your reservation with <strong>${operatorNameHtml}</strong> is confirmed. Here is your summary.</p>`
    : `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">Olá ${customerNameHtml}, a sua reserva com <strong>${operatorNameHtml}</strong> está confirmada. Aqui fica o resumo.</p>`;
  const introPending = en
    ? `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">Hello ${customerNameHtml}, we received your reservation request with <strong>${operatorNameHtml}</strong>. Here is a summary. Our team will confirm availability shortly.</p>`
    : `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">Olá ${customerNameHtml}, recebemos o seu pedido de reserva com <strong>${operatorNameHtml}</strong>. Aqui fica o resumo. A nossa equipa vai confirmar a disponibilidade em breve.</p>`;
  const intro = confirmed ? introConfirmed : introPending;

  const localRecolha = pickupName || pickupLocation;
  let horaRecolha = null;
  if (pickupName) horaRecolha = horaDaRecolha(checkIn, pickupTime, startTime, idioma);
  else if (pickupLocation) horaRecolha = en ? DEFAULT_PICKUP_WINDOW_EN : DEFAULT_PICKUP_WINDOW_PT;
  const ondeRecolha = en
    ? `at the location${horaRecolha ? ' and time' : ''} above`
    : `no local${horaRecolha ? ' e hora' : ''} acima`;

  const details = detailsTable([
    detailRow(en ? 'Service'         : 'Serviço',         tourName),
    detailRow(en ? 'Date'            : 'Data',            dateLabel),
    detailRow(en ? 'Pick-up location': 'Local de recolha', localRecolha),
    detailRow(en ? 'Pick-up time'    : 'Hora de recolha',  horaRecolha),
    detailRow(en ? 'Guests'          : 'Pessoas',          guests),
    detailRow(en ? 'Total'           : 'Total',            formatMoney(total, currency)),
  ].join(''));

  const contactBits = [];
  if (operator?.email) contactBits.push(`<a href="mailto:${escapar(operator.email)}" style="color:${OCEAN};">${escapar(operator.email)}</a>`);
  if (operator?.phone) contactBits.push(escapar(operator.phone));
  const contact = contactBits.length ? ` (${contactBits.join(' · ')})` : '';

  const nextStepsConfirmed = en
    ? paragraph(`<strong>Good to know:</strong> ${localRecolha ? `our team will pick you up ${ondeRecolha}. For` : 'for'} any questions, contact ${operatorNameHtml}${contact}.`)
    : paragraph(`<strong>A saber:</strong> ${localRecolha ? `a nossa equipa vai recolhê-lo(a) ${ondeRecolha}. Para` : 'para'} qualquer questão, contacte ${operatorNameHtml}${contact}.`);
  const nextStepsPending = en
    ? paragraph(`<strong>Next steps:</strong> our team will review your request and confirm by email. For any questions, contact ${operatorNameHtml}${contact}.`)
    : paragraph(`<strong>Próximos passos:</strong> a nossa equipa vai analisar o seu pedido e confirmar por email. Para qualquer questão, contacte ${operatorNameHtml}${contact}.`);
  const nextSteps = confirmed ? nextStepsConfirmed : nextStepsPending;

  const html = wrapEmail({
    title: confirmed ? (en ? 'Booking confirmed' : 'Reserva confirmada') : (en ? 'Booking received' : 'Reserva recebida'),
    introHtml: intro,
    bodyHtml: details + nextSteps,
    ctaUrl: operator?.slug ? `https://saldesk.cv/book/${escapar(operator.slug)}` : undefined,
    ctaLabel: en ? 'View booking details' : 'Ver detalhes da reserva',
  });

  const summaryLine = en
    ? (confirmed ? `Your reservation with ${operatorName} is confirmed. Summary:` : `We received your reservation request with ${operatorName}. Summary:`)
    : (confirmed ? `A sua reserva com ${operatorName} está confirmada. Resumo:` : `Recebemos o seu pedido de reserva com ${operatorName}. Resumo:`);
  const closingLine = en
    ? (confirmed
        ? `${localRecolha ? `Our team will pick you up ${ondeRecolha}. ` : ''}Questions? Contact ${operatorName}${operator?.email ? ` (${operator.email})` : ''}.`
        : `Our team will confirm availability shortly. Questions? Contact ${operatorName}${operator?.email ? ` (${operator.email})` : ''}.`)
    : (confirmed
        ? `${localRecolha ? `A nossa equipa vai recolhê-lo(a) ${ondeRecolha}. ` : ''}Dúvidas? Contacte ${operatorName}${operator?.email ? ` (${operator.email})` : ''}.`
        : `A nossa equipa vai confirmar a disponibilidade em breve. Dúvidas? Contacte ${operatorName}${operator?.email ? ` (${operator.email})` : ''}.`);

  const textLines = en
    ? [
        `Hello ${customerName},`,
        '',
        summaryLine,
        `- Service: ${tourName}`,
        `- Date: ${dateLabel}`,
        ...(localRecolha ? [`- Pick-up location: ${localRecolha}`] : []),
        ...(horaRecolha ? [`- Pick-up time: ${horaRecolha}`] : []),
        `- Guests: ${guests}`,
        `- Total: ${formatMoney(total, currency)}`,
        '',
        closingLine,
      ]
    : [
        `Olá ${customerName},`,
        '',
        summaryLine,
        `- Serviço: ${tourName}`,
        `- Data: ${dateLabel}`,
        ...(localRecolha ? [`- Local de recolha: ${localRecolha}`] : []),
        ...(horaRecolha ? [`- Hora de recolha: ${horaRecolha}`] : []),
        `- Pessoas: ${guests}`,
        `- Total: ${formatMoney(total, currency)}`,
        '',
        closingLine,
      ];

  return { subject, html, text: textLines.join('\n') };
}

/* ── b) Notificacao ao operador ── */

function notificacaoOperadorEmail({
  operatorName,
  tourName,
  checkIn,
  checkOut,
  guests,
  total,
  currency = 'EUR',
  customer = {},
  notes,
  sellerName,
  confirmada = false,
  pickupName,
  pickupTime,
  startTime,
  hotel,
}) {
  /* Confirmacao automatica: a reserva paga no local ja chega confirmada, o operador nao a tem de aceitar */
  const avisoConfirmada = 'Esta reserva ficou confirmada automaticamente (pagamento no local). Não precisa de a aceitar.';
  const subject = `${confirmada ? 'Nova reserva confirmada' : 'Nova reserva'} — ${umaLinha(tourName)} | ${formatDateShort(checkIn)}`;

  const dateLabel = (checkOut && checkOut !== checkIn)
    ? `${formatDate(checkIn, 'pt')} → ${formatDate(checkOut, 'pt')}`
    : formatDate(checkIn, 'pt');

  const introText = sellerName
    ? `Olá ${escapar(operatorName)}, o seu colaborador <strong>${escapar(sellerName)}</strong> registou uma nova reserva.`
    : `Olá ${escapar(operatorName)}, recebeu uma nova reserva através da SalDesk.`;
  const intro = `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">${introText}</p>`
    + (confirmada ? `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:#15803d;font-weight:600;">${avisoConfirmada}</p>` : '');

  const horaRecolha = pickupName ? horaDaRecolha(checkIn, pickupTime, startTime, 'pt') : null;

  const reservaDetails = detailsTable([
    detailRow('Serviço',  tourName),
    detailRow('Data',     dateLabel),
    detailRow('Local de recolha', pickupName),
    detailRow('Hora de recolha',  horaRecolha),
    detailRow('Hotel',    hotel),
    detailRow('Pessoas',  guests),
    detailRow('Total',    formatMoney(total, currency)),
  ].join(''));

  const clienteDetails = detailsTable([
    detailRow('Nome',     customer.name),
    detailRow('Email',    customer.email),
    detailRow('Telefone', customer.phone),
    detailRow('País',     customer.country),
  ].join(''));

  const notesBlock = notes
    ? sectionLabel('Notas especiais') + paragraph(escapar(notes))
    : '';

  const html = wrapEmail({
    title: 'Nova reserva recebida',
    introHtml: intro,
    bodyHtml: sectionLabel('Detalhes da reserva') + reservaDetails
      + sectionLabel('Cliente') + clienteDetails
      + notesBlock,
    ctaUrl: 'https://app.saldesk.cv/reservas',
    ctaLabel: 'Ver no dashboard',
  });

  const textLines = [
    `Olá ${operatorName},`,
    '',
    sellerName
      ? `O seu colaborador ${sellerName} registou uma nova reserva.`
      : 'Recebeu uma nova reserva através da SalDesk.',
    ...(confirmada ? ['', avisoConfirmada] : []),
    '',
    'Detalhes da reserva:',
    `- Serviço: ${tourName}`,
    `- Data: ${dateLabel}`,
    ...(pickupName ? [`- Local de recolha: ${pickupName}`] : []),
    ...(horaRecolha ? [`- Hora de recolha: ${horaRecolha}`] : []),
    ...(hotel ? [`- Hotel: ${hotel}`] : []),
    `- Pessoas: ${guests}`,
    `- Total: ${formatMoney(total, currency)}`,
    '',
    'Cliente:',
    `- Nome: ${customer.name || ''}`,
    `- Email: ${customer.email || ''}`,
    `- Telefone: ${customer.phone || ''}`,
    `- País: ${customer.country || ''}`,
  ];
  if (notes) textLines.push('', `Notas especiais: ${notes}`);
  textLines.push('', 'Ver no dashboard: https://app.saldesk.cv/reservas');

  return { subject, html, text: textLines.join('\n') };
}

/* ── c) Convite de acesso para colaborador ── */

function staffInviteEmail({ name, operatorName, link }) {
  const subject = 'O seu acesso à SalDesk';

  const intro = `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">Olá ${escapar(name)}, a equipa de <strong>${escapar(operatorName)}</strong> criou o seu acesso à SalDesk. Defina a sua password para começar a usar o portal de colaborador.</p>`;

  const body = paragraph('Depois de definir a password, faça login em app.saldesk.cv com o seu email.');

  const html = wrapEmail({
    title: 'O seu acesso à SalDesk',
    introHtml: intro,
    bodyHtml: body,
    ctaUrl: link,
    ctaLabel: 'Definir password',
  });

  const text = [
    `Olá ${name},`,
    '',
    `A equipa de ${operatorName} criou o seu acesso à SalDesk.`,
    `Defina a sua password: ${link}`,
    '',
    'Depois faça login em https://app.saldesk.cv/login',
  ].join('\n');

  return { subject, html, text };
}

/* ── d) Recuperacao de password ── */

function passwordResetEmail({ name, link }) {
  const subject = 'Repor a sua password SalDesk';

  const intro = `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">Olá ${escapar(name)}, recebemos um pedido para repor a sua password. Clique no botão abaixo para definir uma nova.</p>`;

  const body = paragraph('Se não foi você a pedir, pode ignorar este email. A sua password actual não muda.');

  const html = wrapEmail({
    title: 'Repor a sua password',
    introHtml: intro,
    bodyHtml: body,
    ctaUrl: link,
    ctaLabel: 'Repor password',
  });

  const text = [
    `Olá ${name || ''},`,
    '',
    'Recebemos um pedido para repor a sua password SalDesk.',
    `Defina uma nova password: ${link}`,
    '',
    'Se não foi você a pedir, ignore este email.',
  ].join('\n');

  return { subject, html, text };
}

/* ── Confirmacao do email do viajante (area do viajante: reservas, recibos e avaliacoes) ── */

function travelerVerifyEmail({ name, link, lang = 'pt' }) {
  const en = lang === 'en';
  const ola = en ? `Hi${name ? ` ${name}` : ''},` : `Olá${name ? ` ${name}` : ''},`;
  const subject = en ? 'Confirm your email on SalDesk' : 'Confirme o seu email na SalDesk';
  const intro = `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">${escapar(ola)} ${en
    ? 'thank you for creating your traveller account on SalDesk.'
    : 'obrigado por criar a sua conta de viajante na SalDesk.'}</p>`;
  const body = paragraph(en
    ? 'Please confirm that this email is yours. You will then see your bookings with Cape Verde operators, download your receipts and leave reviews.'
    : 'Confirme que este email é seu. A partir daí vê as suas reservas nos operadores de Cabo Verde, descarrega os recibos e deixa avaliações.')
    + paragraph(en
      ? `The link is valid for 48 hours. If you did not create this account, you can ignore this email.`
      : `O link é válido durante 48 horas. Se não foi você a criar esta conta, pode ignorar este email.`)
    + `<p style="margin:24px 0 0;font-family:${FONT};font-size:14px;line-height:1.6;color:${INK};">${en ? 'Best wishes,' : 'Um abraço,'}<br>Rits Delgado<br><span style="color:${MUTED};font-size:12px;">${en ? 'Founder, SalDesk' : 'Fundador, SalDesk'}</span></p>`;
  const html = wrapEmail({
    title: en ? 'Confirm your email' : 'Confirme o seu email',
    introHtml: intro,
    bodyHtml: body,
    ctaUrl: link,
    ctaLabel: en ? 'Confirm email' : 'Confirmar email',
  });
  const text = (en ? [
    ola, '',
    'Thank you for creating your traveller account on SalDesk.',
    'Please confirm that this email is yours. You will then see your bookings with Cape Verde operators, download your receipts and leave reviews.',
    '', `Confirm your email: ${link}`, '',
    'The link is valid for 48 hours. If you did not create this account, you can ignore this email.',
    '', 'Best wishes,', 'Rits Delgado', 'Founder, SalDesk',
  ] : [
    ola, '',
    'Obrigado por criar a sua conta de viajante na SalDesk.',
    'Confirme que este email é seu. A partir daí vê as suas reservas nos operadores de Cabo Verde, descarrega os recibos e deixa avaliações.',
    '', `Confirmar o email: ${link}`, '',
    'O link é válido durante 48 horas. Se não foi você a criar esta conta, pode ignorar este email.',
    '', 'Um abraço,', 'Rits Delgado', 'Fundador, SalDesk',
  ]).join('\n');
  return { subject, html, text };
}

/* ── e) Primeiro acesso ao painel (operador configurado directamente
   pela equipa SalDesk, nunca passou pelo /register) ── */

function operatorFirstAccessEmail({ name, operatorName, link }) {
  const subject = `Bem-vindo à SalDesk, ${umaLinha(operatorName)}`;

  const intro = `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">Olá! Sou o Rits, fundador da SalDesk. Configurei pessoalmente o seu painel e fico contente por ter a <strong>${escapar(operatorName)}</strong> entre os primeiros operadores na plataforma.</p>`;

  const body = paragraph('A SalDesk nasceu aqui na Ilha do Sal para que os operadores turísticos de Cabo Verde recebam reservas directas sem pagar comissão a nenhuma OTA.')
    + paragraph('Para começar, só falta definir a sua password de acesso.');

  const signOff = paragraph('Qualquer dúvida, mesmo a mais simples, responda directamente a este email. Vou ler e responder pessoalmente.')
    + `<p style="margin:24px 0 0;font-family:${FONT};font-size:14px;line-height:1.6;color:${INK};">Um abraço,<br>Rits Delgado<br><span style="color:${MUTED};font-size:12px;">Fundador, SalDesk</span></p>`;

  const html = wrapEmail({
    title: 'Bem-vindo à SalDesk',
    introHtml: intro,
    bodyHtml: body,
    ctaUrl: link,
    ctaLabel: 'Aceder ao meu painel',
  });
  const htmlComSignOff = html.replace(ctaButton(link, 'Aceder ao meu painel'), ctaButton(link, 'Aceder ao meu painel') + signOff);

  const text = [
    'Olá!',
    '',
    `Sou o Rits, fundador da SalDesk. Configurei pessoalmente o seu painel e fico contente por ter a ${operatorName} entre os primeiros operadores na plataforma.`,
    '',
    'A SalDesk nasceu aqui na Ilha do Sal para que os operadores turísticos de Cabo Verde recebam reservas directas sem pagar comissão a nenhuma OTA.',
    '',
    `Definir password de acesso: ${link}`,
    '',
    'Qualquer dúvida, responda directamente a este email. Vou ler e responder pessoalmente.',
    '',
    'Um abraço,',
    'Rits Delgado',
    'Fundador, SalDesk',
  ].join('\n');

  return { subject, html: htmlComSignOff, text };
}

/* ── f) Boas-vindas automaticas ao concluir o primeiro passo do onboarding
   (createOperator em onboardingController.js) -- pedido real do fundador,
   que ate agora enviava isto manualmente a cada novo operador (ex. Soares
   Holiday Tours). Ao contrario de operatorFirstAccessEmail (operador
   configurado directamente pela equipa, sem password ainda), aqui o
   operador ja tem sessao propria iniciada -- so falta configurar o
   primeiro servico, sem nenhum link magico envolvido. */
function operatorWelcomeEmail({ operatorName }) {
  const subject = `Bem-vindo à SalDesk, ${umaLinha(operatorName)}!`;
  const ctaUrl = 'https://app.saldesk.cv/unidades';
  const ctaLabel = 'Adicionar o meu primeiro tour';

  const intro = `<p style="margin:0 0 20px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">Olá! Bem-vindo à SalDesk. Fico contente por ter a <strong>${escapar(operatorName)}</strong> na plataforma.</p>`;

  const body = paragraph('Falta só um passo para começarem a receber reservas directas, sem pagar comissão nenhuma: adicionar o vosso primeiro tour/actividade no painel, em "Tours &amp; Actividades".')
    + paragraph('Basta o nome, uma foto e o preço. Depois já podem partilhar o link de reserva directa com os vossos clientes.');

  const signOff = paragraph('Se preferirem, posso ajudar a configurar por WhatsApp ou videochamada. Basta responder a este email a dizer que dia e hora vos dá jeito.')
    + `<p style="margin:24px 0 0;font-family:${FONT};font-size:14px;line-height:1.6;color:${INK};">Um abraço,<br>Rits Delgado<br><span style="color:${MUTED};font-size:12px;">Fundador, SalDesk</span></p>`;

  const html = wrapEmail({ title: 'Bem-vindo à SalDesk', introHtml: intro, bodyHtml: body, ctaUrl, ctaLabel });
  const htmlComSignOff = html.replace(ctaButton(ctaUrl, ctaLabel), ctaButton(ctaUrl, ctaLabel) + signOff);

  const text = [
    'Olá!',
    '',
    `Bem-vindo à SalDesk. Fico contente por ter a ${operatorName} na plataforma.`,
    '',
    'Falta só um passo para começarem a receber reservas directas, sem pagar comissão nenhuma: adicionar o vosso primeiro tour/actividade no painel, em "Tours & Actividades".',
    '',
    'Basta o nome, uma foto e o preço. Depois já podem partilhar o link de reserva directa com os vossos clientes.',
    '',
    `Painel: ${ctaUrl}`,
    '',
    'Se preferirem, posso ajudar a configurar por WhatsApp ou videochamada. Basta responder a este email.',
    '',
    'Um abraço,',
    'Rits Delgado',
    'Fundador, SalDesk',
  ].join('\n');

  return { subject, html: htmlComSignOff, text };
}

/* ── g) Aviso ao operador sobre uma reserva entre parceiros (nova, cancelada).
   So vai para operators.email; nunca leva dados de contacto do turista. ── */
function avisoParceiroEmail({ titulo, texto, ctaUrl }) {
  const ctaLabel = 'Abrir no SalDesk';
  const html = wrapEmail({
    title: escapar(titulo),
    bodyHtml: paragraph(escapar(texto)),
    ctaUrl,
    ctaLabel,
  });
  const text = [texto, '', `${ctaLabel}: ${ctaUrl}`].join('\n');
  return { subject: umaLinha(titulo), html, text };
}

module.exports = {
  confirmacaoClienteEmail,
  notificacaoOperadorEmail,
  staffInviteEmail,
  passwordResetEmail,
  travelerVerifyEmail,
  operatorWelcomeEmail,
  operatorFirstAccessEmail,
  avisoParceiroEmail,
};
