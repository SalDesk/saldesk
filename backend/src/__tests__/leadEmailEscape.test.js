/* Candidatura publica (POST /public/leads, sem login): o que a pessoa escreve entra em dois emails,
   e um deles vai para a morada que ela propria indicou. */
jest.mock('../config/supabase', () => ({
  supabaseAdmin: { from: jest.fn(() => ({ insert: jest.fn(() => Promise.resolve({ error: null })) })) },
}));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));

const { enviarEmail } = require('../helpers/emailHelper');
const { submitLead } = require('../controllers/publicController');

async function candidatar(extra = {}) {
  enviarEmail.mockClear();
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
  const next = jest.fn();
  await submitLead({ body: { nome: 'Ana Silva', email: 'ana@exemplo.cv', aceita_termos: true, ...extra } }, res, next);
  expect(next).not.toHaveBeenCalled();
  const [equipa, candidato] = enviarEmail.mock.calls.map(([m]) => m);
  return { res, equipa, candidato };
}

const MAU = '<a href="https://mau.example">clique</a>';

/* A morada e escrita por quem preenche, por isso nada do que essa pessoa escreve pode ir no email */
test.each([
  MAU, 'Ganhou 500 euros https://mau.example', 'veja t.co/abc', 'saldé.com/x', 'fale com a@b.cv',
  'Conta bloqueada. Ligue ja +238 991 23 45', 'Ana Silva',
])('o email ao candidato nao leva o nome escrito: %s', async (nome) => {
  const { candidato } = await candidatar({ nome });
  expect(candidato.to).toBe('ana@exemplo.cv');
  expect(`${candidato.subject}${candidato.html}${candidato.text}`).not.toContain(nome);
  expect(candidato.html).toContain('Olá,</h2>');
  expect(candidato.text).toMatch(/^Olá, recebemos/);
});

test('o email vai para a morada sem espacos a volta', async () => {
  const { candidato } = await candidatar({ email: ' ana@exemplo.cv ' });
  expect(candidato.to).toBe('ana@exemplo.cv');
});

test.each([
  'nome', 'telefone', 'funcao', 'nome_negocio', 'tipo_negocio', 'localizacao', 'anos_operacao', 'clientes_mes',
  'url_site', 'num_funcionarios', 'volume_mensal', 'plano_interesse', 'quando_comecar', 'como_soube',
  'horario_contacto', 'comentarios',
])('no email da equipa o campo %s aparece como texto', async (campo) => {
  const { equipa } = await candidatar({ [campo]: MAU });
  expect(equipa.html).not.toContain(MAU);
  expect(equipa.html).toContain('&lt;a href=');
});

test.each(['como_gere_reservas', 'desafios', 'otas'])('e a lista %s tambem', async (campo) => {
  const { equipa } = await candidatar({ [campo]: ['Viator', MAU] });
  expect(equipa.html).not.toContain(MAU);
  expect(equipa.html).toContain('Viator, &lt;a href=');
});

test('o assunto do email da equipa nao leva quebras de linha', async () => {
  const { equipa } = await candidatar({ nome_negocio: 'Hotel\r\nBcc: x@y.z' });
  expect(equipa.subject).not.toMatch(/[\r\n]/);
});

test.each([
  ['lista', { email: ['a@b.cv', '@'] }],
  ['texto antes da morada', { email: 'Ganhou 500 euros, veja https://mau.example <vitima@exemplo.cv>' }],
  ['duas moradas', { email: 'a@b.cv, c@d.cv' }],
  ['nome que nao e texto', { nome: { toString: 1, valueOf: 1 } }],
  ['nome so com espacos', { nome: '   ' }],
])('recusa sem enviar nada: %s', async (_, extra) => {
  const { res } = await candidatar(extra);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(enviarEmail).not.toHaveBeenCalled();
});
