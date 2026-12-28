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

test('o nome nao entra como HTML no email enviado a quem se candidata', async () => {
  const { candidato } = await candidatar({ nome: MAU });
  expect(candidato.to).toBe('ana@exemplo.cv');
  expect(candidato.html).not.toContain('mau.example"');
  expect(candidato.html).not.toContain(MAU);
});

test.each([
  ['endereco completo', 'Ganhou 500 euros https://mau.example'],
  ['endereco sem protocolo', 'veja www.mau.example'],
  ['dominio simples', 'veja mau.example/premio'],
  ['texto longo', 'a'.repeat(81)],
])('um nome que nao e um nome (%s) fica fora do email ao candidato', async (_, nome) => {
  const { candidato } = await candidatar({ nome });
  expect(candidato.html).not.toContain(nome);
  expect(candidato.text).not.toContain(nome);
  expect(candidato.html).toContain('Olá,');
  expect(candidato.text).toMatch(/^Olá, recebemos/);
});

test.each(['Ana Silva', "José D'Areia", 'Maria J. Lopes', 'Silva & Filho'])('um nome normal aparece: %s', async (nome) => {
  const { candidato } = await candidatar({ nome });
  expect(candidato.text).toContain(`Olá ${nome}, recebemos`);
  expect(candidato.html).toContain(`Olá ${nome.replace('&', '&amp;').replace("'", '&#39;')},`);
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

test('um email que nao e texto e recusado', async () => {
  const { res } = await candidatar({ email: ['a@b.cv', '@'] });
  expect(res.status).toHaveBeenCalledWith(400);
  expect(enviarEmail).not.toHaveBeenCalled();
});
