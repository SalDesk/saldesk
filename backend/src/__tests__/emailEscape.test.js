/* O que vem de fora (cliente, operador, vendedor) entra como texto no HTML dos emails, nunca como HTML.
   O assunto e o texto simples ficam como foram escritos; no assunto saem as quebras de linha. */
const {
  confirmacaoClienteEmail, notificacaoOperadorEmail, staffInviteEmail, passwordResetEmail,
  travelerVerifyEmail, operatorWelcomeEmail, operatorFirstAccessEmail, avisoParceiroEmail,
} = require('../helpers/emailTemplates');

const MAU = '<b>x</b> "&\'';
const SEGURO = '&lt;b&gt;x&lt;/b&gt; &quot;&amp;&#39;';

const CLIENTE = {
  customerName: 'Ana', tourName: 'Volta à ilha', checkIn: '2027-03-10', checkOut: '2027-03-10', guests: 2, total: 80,
  operator: { name: 'Sal Aventura', email: 'op@exemplo.cv', phone: '+238 900', slug: 'sal-aventura' },
};
const OPERADOR = {
  operatorName: 'Sal Aventura', tourName: 'Volta à ilha', checkIn: '2027-03-10', checkOut: '2027-03-10', guests: 2, total: 80,
  customer: { name: 'Ana', email: 'ana@exemplo.cv', phone: '+238 911', country: 'PT' }, notes: 'Chega tarde', sellerName: 'Rui',
};

/* Copia dos dados com um valor trocado: 'customer.email' muda o campo de dentro */
function com(base, campo, valor) {
  const [fora, dentro] = campo.split('.');
  return { ...base, [fora]: dentro ? { ...base[fora], [dentro]: valor } : valor };
}
const semHtml = (html) => {
  expect(html).toContain(SEGURO);
  expect(html).not.toContain('<b>x');
};

describe('confirmacao ao cliente', () => {
  const CAMPOS = ['customerName', 'tourName', 'pickupLocation', 'currency', 'operator.name', 'operator.email', 'operator.phone', 'operator.slug'];
  const VARIANTES = [['pt', 'confirmed'], ['pt', 'pending'], ['en', 'confirmed'], ['en', 'pending']];

  it.each(CAMPOS.flatMap((c) => VARIANTES.map((v) => [c, ...v])))('%s com HTML fica escapado (%s, %s)', (campo, idioma, status) => {
    semHtml(confirmacaoClienteEmail({ ...com(CLIENTE, campo, MAU), idioma, status }).html);
  });

  it('aspas no email e no endereco do operador nao saem do atributo', () => {
    const { html } = confirmacaoClienteEmail({ ...CLIENTE, operator: { name: 'Sal', email: 'a" onclick="b', slug: 'c" onclick="d' } });
    expect(html).toContain('href="mailto:a&quot; onclick=&quot;b"');
    expect(html).toContain('href="https://saldesk.cv/book/c&quot; onclick=&quot;d"');
    expect(html).not.toContain('" onclick="');
  });

  it('o assunto e o texto ficam sem escape', () => {
    const e = confirmacaoClienteEmail({ ...CLIENTE, customerName: 'Silva & Filho', tourName: 'Sol & Mar', status: 'confirmed', operator: { name: "D'Areia" } });
    expect(e.subject).toBe("Reserva confirmada com D'Areia — Sol & Mar");
    expect(e.text).toContain('Olá Silva & Filho,');
    expect(e.text).toContain('- Serviço: Sol & Mar');
  });

  it.each(['pt', 'en'])('o assunto fica numa linha so (%s)', (idioma) => {
    for (const status of ['confirmed', 'pending']) {
      const { subject } = confirmacaoClienteEmail({ ...CLIENTE, idioma, status, tourName: 'Volta\r\nBcc: x', operator: { name: 'Sal\nAventura' } });
      expect(subject).not.toMatch(/[\r\n]/);
      expect(subject).toContain('Volta Bcc: x');
    }
  });
});

describe('aviso ao operador', () => {
  it.each([
    'operatorName', 'tourName', 'currency', 'notes', 'sellerName', 'customer.name', 'customer.email', 'customer.phone', 'customer.country',
  ])('%s com HTML fica escapado', (campo) => {
    semHtml(notificacaoOperadorEmail(com(OPERADOR, campo, MAU)).html);
  });

  it('sem vendedor, o nome do operador tambem', () => {
    semHtml(notificacaoOperadorEmail({ ...OPERADOR, sellerName: null, operatorName: MAU }).html);
  });

  it('o texto fica sem escape e o assunto numa linha so', () => {
    const e = notificacaoOperadorEmail({ ...OPERADOR, tourName: 'Sol &\nMar', notes: 'Alergia a <amendoim> & mel' });
    expect(e.text).toContain('Notas especiais: Alergia a <amendoim> & mel');
    expect(e.subject).toBe('Nova reserva — Sol & Mar | 10/03/2027');
  });
});

describe('outros emails com nomes escritos por pessoas', () => {
  const link = 'https://app.saldesk.cv/x?a=1&b=2';

  it.each([
    ['convite: colaborador', staffInviteEmail, { name: MAU, operatorName: 'Sal', link }],
    ['convite: operador', staffInviteEmail, { name: 'Rui', operatorName: MAU, link }],
    ['repor password', passwordResetEmail, { name: MAU, link }],
    ['confirmar email em pt', travelerVerifyEmail, { name: MAU, link }],
    ['confirmar email em en', travelerVerifyEmail, { name: MAU, link, lang: 'en' }],
    ['primeiro acesso', operatorFirstAccessEmail, { operatorName: MAU, link }],
    ['boas-vindas', operatorWelcomeEmail, { operatorName: MAU }],
    ['aviso de parceiro: titulo', avisoParceiroEmail, { titulo: MAU, texto: 'x', ctaUrl: link }],
    ['aviso de parceiro: texto', avisoParceiroEmail, { titulo: 'x', texto: MAU, ctaUrl: link }],
  ])('%s', (_n, email, dados) => {
    const e = email(dados);
    semHtml(e.html);
    expect(e.text + e.subject).toContain(MAU);
  });

  it.each([
    ['primeiro acesso', operatorFirstAccessEmail], ['boas-vindas', operatorWelcomeEmail],
  ])('%s: o assunto fica numa linha so', (_n, email) => {
    expect(email({ operatorName: 'Sal\r\nAventura', link }).subject).toContain('Sal Aventura');
  });

  it('aviso de parceiro: o assunto fica numa linha so', () => {
    expect(avisoParceiroEmail({ titulo: 'Reserva: Sol\r\nMar, 20/12', texto: 'x', ctaUrl: link }).subject).toBe('Reserva: Sol Mar, 20/12');
  });

  it('os links pessoais ficam iguais (a copia para registo procura-os para os retirar)', () => {
    for (const email of [staffInviteEmail, passwordResetEmail, travelerVerifyEmail, operatorFirstAccessEmail]) {
      expect(email({ name: 'Ana', operatorName: 'Sal', link }).html).toContain(`href="${link}"`);
    }
  });
});
