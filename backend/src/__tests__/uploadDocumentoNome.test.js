/* Verificacao das Mensagens (bloco B): os anexos passam a ser carregados por POST /upload/document.
   O nome do ficheiro era so a hora (Date.now()) -- previsivel para quem saiba o id do operador.
   Passa a levar uma parte aleatoria. */
jest.mock('../middleware/auth', () => (req, res, next) => next());
jest.mock('fs', () => ({ mkdirSync: jest.fn(), writeFileSync: jest.fn() }));

const fs = require('fs');
const router = require('../routes/uploadDocument');

function handlerDocumento() {
  const camada = router.stack.find((l) => l.route && l.route.path === '/document');
  const pilha = camada.route.stack;
  return pilha[pilha.length - 1].handle;
}

async function carregar() {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  await handlerDocumento()({ operator: { id: 'op-1' }, file: { mimetype: 'application/pdf', buffer: Buffer.from('x') } }, res);
  return res.json.mock.calls[0][0];
}

it('o nome do ficheiro guardado nao e previsivel e o url aponta para ele', async () => {
  const a = await carregar();
  const b = await carregar();
  const nomeA = fs.writeFileSync.mock.calls[0][0].split(/[\\/]/).pop();
  const nomeB = fs.writeFileSync.mock.calls[1][0].split(/[\\/]/).pop();
  expect(nomeA).toMatch(/^\d+-[0-9a-f]{32}\.pdf$/);
  expect(nomeA).not.toBe(nomeB);
  expect(a.data.url.endsWith(`/documents/${nomeA}`)).toBe(true);
  expect(b.data.url.endsWith(`/documents/${nomeB}`)).toBe(true);
});
