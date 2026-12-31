/* Erros encontrados no teste de todas as areas (2026-12-31): valores errados davam erro 500, reembolsar uma
   reserva por pagar era aceite, e a importacao de clientes ignorava ficheiros feitos no Excel portugues. */
const mockEstado = { resposta: {}, escritas: [] };
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: (tabela) => {
      const q = {};
      let op = 'select';
      ['select', 'eq', 'order', 'in'].forEach((m) => { q[m] = () => q; });
      ['insert', 'update'].forEach((m) => { q[m] = (v) => { op = m; mockEstado.escritas.push({ tabela, op, v }); return q; }; });
      const r = () => Promise.resolve(op === 'select' ? { data: mockEstado.resposta[tabela] ?? null, error: null } : { data: { id: 'n1' }, error: null });
      q.single = r; q.maybeSingle = r; q.then = (a, b) => r().then(a, b);
      return q;
    },
  },
}));
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: jest.fn(() => Promise.resolve()) }));
jest.mock('../middleware/auth', () => (req, res, next) => next());

async function chamar(fn, req) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res), set: jest.fn(() => res), redirect: jest.fn(() => res) };
  const next = jest.fn();
  await fn({ operator: { id: 'op1' }, params: { id: 'x1' }, query: {}, body: {}, ...req }, res, next);
  return { status: res.status.mock.calls[0]?.[0] ?? 200, corpo: res.json.mock.calls[0]?.[0], res, next };
}
const ultimoHandler = (router, caminho) => router.stack.find((l) => l.route?.path === caminho).route.stack.at(-1).handle;

beforeEach(() => { mockEstado.resposta = {}; mockEstado.escritas = []; });

describe('vouchers', () => {
  const { criar, actualizar } = require('../controllers/vouchersController');
  it.each([
    [{ value: 'abc' }], [{ value: -5 }], [{ value: 150 }], [{ type: 'zzz' }], [{ expires_at: 'nada' }],
  ])('criar com %j e recusado sem gravar', async (mau) => {
    const r = await chamar(criar, { body: { code: 'A', type: 'percent', value: 10, ...mau } });
    expect([r.status, r.corpo.code]).toEqual([400, 'INVALID_VALUE']);
    expect(mockEstado.escritas).toHaveLength(0);
  });
  it('desconto fixo acima de 100 e aceite', async () => {
    expect((await chamar(criar, { body: { code: 'A', type: 'fixed', value: 150 } })).status).toBe(201);
  });
  it('editar para mais de 100% e recusado, tambem quando so vem o valor', async () => {
    mockEstado.resposta.vouchers = { type: 'percent', value: 10 };
    const r = await chamar(actualizar, { body: { value: 150 } });
    expect([r.status, r.corpo.code]).toEqual([400, 'INVALID_VALUE']);
    expect(mockEstado.escritas).toHaveLength(0);
  });
  it('desligar um voucher continua a funcionar', async () => {
    expect((await chamar(actualizar, { body: { active: false } })).status).toBe(200);
  });
});

describe('clientes', () => {
  const { criar, importarCsv } = require('../controllers/customersController');
  it('nome que nao e texto e recusado com 400', async () => {
    const r = await chamar(criar, { body: { name: 123, email: 'a@b.cv' } });
    expect(r.status).toBe(400);
  });
  it('importa o ficheiro que o proprio painel exporta, com ponto e virgula do Excel', async () => {
    mockEstado.resposta.customers = [];
    const texto = 'Nome;Email;Telefone;Pais;Idioma;Visitas\n"Maria Silva";maria@x.cv;+238 991;CV;pt;2\nSem email;;;;;\n';
    const r = await chamar(importarCsv, { file: { buffer: Buffer.from(texto, 'utf-8') } });
    expect(r.corpo.data).toEqual({ imported: 1, updated: 0, skipped: 1 });
    expect(mockEstado.escritas[0].v).toMatchObject({ name: 'Maria Silva', email: 'maria@x.cv', phone: '+238 991', country_code: 'CV' });
  });
});

describe('reembolso', () => {
  const { refund } = require('../controllers/paymentController');
  it.each(['pending', null, 'refunded'])('reserva com pagamento %s nao se reembolsa', async (payment_status) => {
    mockEstado.resposta.reservations = { payment_status, payment_method: 'cash', customer_email: 'a@b.cv' };
    const r = await chamar(refund, { body: { reservation_id: 'r1' } });
    expect([r.status, r.corpo.code]).toEqual([409, 'NOTHING_TO_REFUND']);
    expect(mockEstado.escritas).toHaveLength(0);
  });
  it('reserva paga reembolsa-se', async () => {
    mockEstado.resposta.reservations = { payment_status: 'paid', payment_method: 'cash', customer_email: 'a@b.cv' };
    expect((await chamar(refund, { body: { reservation_id: 'r1' } })).status).toBe(200);
  });
});

it('o codigo QR publico pode ser mostrado na app, que esta noutro dominio', async () => {
  const handler = ultimoHandler(require('../routes/public'), '/:slug/qrcode');
  const { res } = await chamar(handler, { params: { slug: 'zy' } });
  expect(res.set).toHaveBeenCalledWith('Cross-Origin-Resource-Policy', 'cross-origin');
  expect(res.redirect).toHaveBeenCalled();
});

it('um ficheiro que nao e imagem e recusado com 400', async () => {
  const fs = require('fs');
  const mk = jest.spyOn(fs, 'mkdirSync').mockImplementation(() => {});
  const err = jest.spyOn(console, 'error').mockImplementation(() => {});
  const r = await chamar(ultimoHandler(require('../routes/upload'), '/image'), { file: { mimetype: 'image/png', buffer: Buffer.from('<script>') } });
  expect(r.status).toBe(400);
  expect(r.corpo.error).toBe('Formato inválido. Use JPG, PNG ou WebP.');
  mk.mockRestore(); err.mockRestore();
});
