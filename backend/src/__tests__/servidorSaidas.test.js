/* As rotas novas no servidor real (server.js), por HTTP: registadas, com os middlewares das unidades, e
   com o PATCH aceite pelo CORS (o painel corre noutro dominio). A sessao vem do cabecalho x-teste. */
process.env.PORT = '0';
process.env.FRONTEND_URL = 'https://app.saldesk.cv';
jest.mock('../services/gygAviso', () => ({ avisarGyg: jest.fn() }));
jest.mock('../middleware/auth', () => (req, res, next) => {
  const quem = req.headers['x-teste'];
  if (!quem) return res.status(401).json({ code: 'UNAUTHORIZED' });
  req.operator = { op1: { id: 'op1', plan_status: 'active' }, op2: { id: 'op2', plan_status: 'active' }, suspenso: { id: 'op1', plan_status: 'suspended' } }[quem] || null;
  req.staff = quem === 'colaborador' ? { id: 's1', operator_id: 'op1' } : null;
  return next();
});
jest.mock('../config/supabase', () => {
  const bd = require('./apoio/bdMemoria').criarBd();
  return { supabaseAdmin: bd.supabaseAdmin, bd };
});

const http = require('http');
const { bd } = require('../config/supabase');

let server;
beforeAll(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  ({ server } = require('../../server'));
  if (!server.listening) await new Promise((ok) => { server.once('listening', ok); });
});
afterAll(() => new Promise((ok) => { server.close(ok); }));

beforeEach(() => bd.repor({
  operators: [{ id: 'op1', plan_status: 'active' }],
  units: [{ id: 'u1', operator_id: 'op1', uses_departures: true, pickup_mode: 'shared', description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 8 }] }) }],
  pickup_points: [{ id: 'A', operator_id: 'op1', name_pt: 'Hotel A', active: true }],
}));

function pedir(method, path, { quem, corpo, headers = {} } = {}) {
  return new Promise((ok, ko) => {
    const req = http.request({
      port: server.address().port, method, path: `/api/v1${path}`, agent: false,
      headers: { 'content-type': 'application/json', ...(quem ? { 'x-teste': quem } : {}), ...headers },
    }, (res) => {
      let texto = '';
      res.on('data', (c) => { texto += c; });
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, corpo: texto ? JSON.parse(texto) : null }));
    });
    req.on('error', ko);
    req.end(corpo === undefined ? undefined : JSON.stringify(corpo));
  });
}

const DIA = '2099-03-10';
const ROTAS = [
  ['GET', `/departures?unit_id=u1&from=${DIA}&to=${DIA}`], ['PATCH', '/departures', { unit_id: 'u1', date: DIA, start_time: '09:00', status: 'closed' }],
  ['GET', '/pickup-points'], ['POST', '/pickup-points', { name_pt: 'Hotel B' }], ['PUT', '/pickup-points/A', { name_pt: 'Hotel C' }], ['DELETE', '/pickup-points/A'],
  ['GET', '/units/u1/pickups'], ['PUT', '/units/u1/pickups', [{ pickup_point_id: 'A' }]], ['GET', `/units/u1/pickups-availability?date=${DIA}&time=09:00`],
].map(([method, path, corpo]) => [method, path, corpo]); // sempre tres valores: com menos, o jest passa um done
// As que falam de uma unidade ou de um local do op1: para o op2 nao existem
const COM_DONO = ROTAS.filter(([method, path]) => !(path === '/pickup-points' && ['GET', 'POST'].includes(method)));

test.each(ROTAS)('%s %s responde ao operador e recusa quem nao entrou, nao e da equipa ou tem o plano parado', async (method, path, corpo) => {
  expect((await pedir(method, path, { corpo })).status).toBe(401);
  expect(await pedir(method, path, { corpo, quem: 'viajante' })).toMatchObject({ status: 403, corpo: { code: 'FORBIDDEN' } });
  expect(await pedir(method, path, { corpo, quem: 'suspenso' })).toMatchObject({ status: 402, corpo: { code: 'PLAN_INACTIVE' } });
  expect(bd.escritas).toEqual([]);
  const r = await pedir(method, path, { corpo, quem: 'op1' });
  expect(r.status).toBe(method === 'POST' ? 201 : 200);
  expect(r.corpo.data).toBeDefined();
});

test.each(ROTAS)('%s %s: o colaborador le mas nao escreve', async (method, path, corpo) => {
  expect((await pedir(method, path, { corpo, quem: 'colaborador' })).status).toBe(method === 'GET' ? 200 : 403);
  expect(bd.escritas).toEqual([]);
});

test.each(COM_DONO)('%s %s: para outro operador da 404 e nada muda', async (method, path, corpo) => {
  expect(await pedir(method, path, { corpo, quem: 'op2' })).toMatchObject({ status: 404, corpo: { code: 'NOT_FOUND' } });
  expect(bd.escritas).toEqual([]);
});

test('a lista de locais de outro operador vem vazia', async () => {
  expect((await pedir('GET', '/pickup-points', { quem: 'op2' })).corpo.data).toEqual([]);
});

test('o CORS aceita PATCH vindo do painel', async () => {
  const r = await pedir('OPTIONS', '/departures', { headers: { origin: 'https://app.saldesk.cv', 'access-control-request-method': 'PATCH' } });
  expect(r.headers['access-control-allow-origin']).toBe('https://app.saldesk.cv');
  expect(r.headers['access-control-allow-methods']).toContain('PATCH');
});
