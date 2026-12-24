/* Colaboradores: dono confirmado em todas as escritas, validacao, historico preservado, ferias e tarefas. */
let mockBd;
const mockAuthAdmin = { createUser: jest.fn(), deleteUser: jest.fn(), generateLink: jest.fn() };
const mockEmail = jest.fn();
const mockNotify = jest.fn();
const mockEmit = jest.fn();

jest.mock('../config/supabase', () => {
  const igual = (a, b) => String(a) === String(b);
  function consulta(tabela) {
    const f = []; let op = 'select'; let corpo; let opts = {}; let um = false; let head = false;
    const correr = () => {
      const linhas = (mockBd[tabela] ||= []);
      const acha = () => linhas.filter((l) => f.every((g) => g(l)));
      if (mockBd.erros?.[`${tabela}.${op}`]) return { data: null, error: new Error(mockBd.erros[`${tabela}.${op}`]) };
      let r;
      if (op === 'select') r = acha();
      if (op === 'insert') {
        r = [].concat(corpo).map((c) => ({ id: `${tabela}-${linhas.length + Math.random()}`, ...c }));
        linhas.push(...r);
      }
      if (op === 'update') { r = acha(); r.forEach((l) => Object.assign(l, corpo)); }
      if (op === 'delete') { r = acha(); mockBd[tabela] = linhas.filter((l) => !r.includes(l)); }
      if (op === 'upsert') {
        const ch = opts.onConflict.split(',');
        r = [].concat(corpo).map((c) => {
          const ex = linhas.find((l) => ch.every((k) => igual(l[k], c[k])));
          if (ex) return Object.assign(ex, c);
          linhas.push({ ...c }); return c;
        });
      }
      if (um) return { data: r[0] ? { ...r[0] } : null, error: r[0] || um === 'maybe' ? null : new Error('0 rows') };
      return { data: head ? null : r.map((x) => ({ ...x })), count: r.length, error: null };
    };
    const q = {
      select: (_c, o) => { if (o?.head) head = true; return q; },
      insert: (c) => { op = 'insert'; corpo = c; return q; },
      update: (c) => { op = 'update'; corpo = c; return q; },
      upsert: (c, o) => { op = 'upsert'; corpo = c; opts = o; return q; },
      delete: () => { op = 'delete'; return q; },
      eq: (k, v) => { f.push((l) => igual(l[k], v)); return q; },
      neq: (k, v) => { f.push((l) => !igual(l[k], v)); return q; },
      in: (k, v) => { f.push((l) => v.some((x) => igual(x, l[k]))); return q; },
      gte: (k, v) => { f.push((l) => l[k] >= v); return q; },
      lte: (k, v) => { f.push((l) => l[k] <= v); return q; },
      lt: (k, v) => { f.push((l) => l[k] < v); return q; },
      not: (k) => { f.push((l) => l[k] != null); return q; },
      order: () => q, limit: () => q,
      single: () => { um = 'single'; return q; },
      maybeSingle: () => { um = 'maybe'; return q; },
      then: (a, b) => Promise.resolve().then(correr).then(a, b),
    };
    return q;
  }
  return { supabaseAdmin: { from: consulta, auth: { admin: mockAuthAdmin } } };
});
jest.mock('../helpers/emailHelper', () => ({ enviarEmail: (...a) => mockEmail(...a) }));
jest.mock('../services/pushService', () => ({ notifyStaff: (...a) => mockNotify(...a), notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: (...a) => mockEmit(...a), emitToUser: jest.fn() }));

const s = require('../controllers/staffController');
const rh = require('../controllers/staffHrController');
const a = require('../controllers/assignmentController');

const OP = { id: 'opA', name: 'Op A', plan: 'business' };
async function chamar(fn, { op = OP, staff = null, params = {}, body = {}, query = {} } = {}) {
  const res = { statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  let erro = null;
  await fn({ operator: staff ? null : op, staff, params, body, query }, res, (e) => { erro = e; });
  if (erro) { res.statusCode = 500; res.erro = erro; }
  return res;
}
const codigo = (r) => `${r.statusCode} ${r.body?.code || ''}`.trim();

beforeEach(() => {
  jest.clearAllMocks();
  mockAuthAdmin.createUser.mockResolvedValue({ data: { user: { id: 'u-novo' } }, error: null });
  mockAuthAdmin.generateLink.mockResolvedValue({ data: { properties: { action_link: 'https://link' } }, error: null });
  mockAuthAdmin.deleteUser.mockResolvedValue({ error: null });
  mockEmail.mockResolvedValue();
  mockBd = {
    operators: [],
    travelers: [],
    units: [{ id: 'uA', operator_id: 'opA' }, { id: 'uB', operator_id: 'opB' }],
    fleet: [{ id: 'vA', operator_id: 'opA' }, { id: 'vB', operator_id: 'opB' }],
    staff: [
      { id: 'a1', operator_id: 'opA', name: 'Ana', role: 'Guia', status: 'active', email: 'ana@x.cv', phone: '1', commission_pct: 12, push_subscription: 'p', user_id: null, total_jobs_completed: 2 },
      { id: 'a2', operator_id: 'opA', name: 'Rui', role: 'Condutor', status: 'active', email: 'rui@x.cv', user_id: 'u-rui' },
      { id: 'a3', operator_id: 'opA', name: 'Zé', role: 'Guia', status: 'inactive', email: 'ze@x.cv', user_id: null },
      { id: 'b1', operator_id: 'opB', name: 'Outro', role: 'Guia', status: 'active', user_id: null },
    ],
    reservations: [
      { id: 'rA', operator_id: 'opA', status: 'confirmed', check_in: '2027-01-10', customer_name: 'Maria' },
      { id: 'rX', operator_id: 'opA', status: 'cancelled', check_in: '2027-01-10', customer_name: 'X' },
      { id: 'rB', operator_id: 'opB', status: 'confirmed', check_in: '2027-01-10' },
    ],
    job_assignments: [], staff_leave: [], staff_availability: [], staff_leave_balance: [],
  };
});

describe('lista', () => {
  it('um colaborador so ve dos colegas o nome, cargo, foto e estado', async () => {
    const r = await chamar(s.listar, { staff: { id: 'a2', operator_id: 'opA' } });
    expect(Object.keys(r.body.data[0]).sort()).toEqual(['id', 'name', 'photo_url', 'role', 'status']);
  });
  it('o operador continua a ver a ficha completa', async () => {
    const r = await chamar(s.listar);
    expect(r.body.data.find((x) => x.id === 'a1').commission_pct).toBe(12);
  });
});

describe('criar e editar', () => {
  const novo = (b, op) => chamar(s.criar, { op, body: { name: 'Novo', role: 'Guia', ...b } });
  it.each([
    [{ name: '   ' }, 'MISSING_FIELDS'],
    [{ email: 'sem-arroba' }, 'INVALID_EMAIL'],
    [{ commission_pct: 51 }, 'INVALID_COMMISSION'],
    [{ commission_pct: -1 }, 'INVALID_COMMISSION'],
    [{ commission_pct: 'abc' }, 'INVALID_COMMISSION'],
    [{ hire_date: '2026-02-31' }, 'INVALID_DATES'],
    [{ seller_tour_ids: ['uB'] }, 'INVALID_UNITS'],
    [{ tour_ids: ['uB'] }, 'INVALID_UNITS'],
    [{ bio: 'x'.repeat(1001) }, 'TOO_LONG'],
    [{ languages: 'pt' }, 'INVALID_VALUE'],
    [{ languages: ['x'.repeat(31)] }, 'INVALID_VALUE'],
    [{ photo_url: 'javascript:alert(1)' }, 'INVALID_PHOTO'],
    [{ photo_url: `data:image/png;base64,${'A'.repeat(3 * 1024 * 1024)}` }, 'INVALID_PHOTO'],
  ])('recusa %#: %j', async (b, code) => {
    const r = await novo(b);
    expect(codigo(r)).toBe(`400 ${code}`);
    expect(mockBd.staff).toHaveLength(4);
  });
  it('comissao 0 fica 0 e os campos vazios ficam null', async () => {
    const r = await novo({ commission_pct: 0, hire_date: '', email: '', seller_tour_ids: ['uA'] });
    expect(r.statusCode).toBe(201);
    expect(r.body.data).toMatchObject({ commission_pct: 0, hire_date: null, email: null, seller_tour_ids: ['uA'] });
  });
  it('idiomas, apresentacao e tours do guia ficam gravados', async () => {
    const r = await novo({ languages: ['pt', 'en', 'pt', ' '], bio: '  Guia da ilha  ', tour_ids: ['uA', 'uA'] });
    expect(r.statusCode).toBe(201);
    expect(r.body.data).toMatchObject({ languages: ['pt', 'en'], bio: 'Guia da ilha', tour_ids: ['uA'] });
    const e = await chamar(s.actualizar, { params: { id: r.body.data.id }, body: { bio: '', languages: [], tour_ids: [] } });
    expect(e.statusCode).toBe(200);
    expect(e.body.data).toMatchObject({ bio: null, languages: [], tour_ids: [] });
  });
  it('plano starter: o limite de 2 activos vale tambem no servidor', async () => {
    expect(codigo(await novo({}, { ...OP, plan: 'starter' }))).toBe('403 STAFF_LIMIT');
    mockBd.staff[0].status = 'inactive';
    expect((await novo({}, { ...OP, plan: 'starter' })).statusCode).toBe(201);
  });
  it('plano starter: reactivar acima do limite e recusado', async () => {
    const r = await chamar(s.actualizar, { op: { ...OP, plan: 'starter' }, params: { id: 'a3' }, body: { status: 'active' } });
    expect(codigo(r)).toBe('403 STAFF_LIMIT');
  });
  it('vendedor de praia: recusado no Starter, aceite no Pro e no Business', async () => {
    mockBd.staff = mockBd.staff.filter((x) => x.id === 'b1');
    const vendedor = { role: ' Vendedor de Praia ' };
    expect(codigo(await novo(vendedor, { ...OP, plan: 'starter' }))).toBe('403 SELLER_PLAN');
    expect((await novo({ role: 'Guia' }, { ...OP, plan: 'starter' })).statusCode).toBe(201);
    expect((await novo(vendedor, { ...OP, plan: 'pro' })).statusCode).toBe(201);
    expect((await novo(vendedor, { ...OP, plan: 'business' })).statusCode).toBe(201);
  });
  it('vendedor de praia no Starter: nem por mudanca de cargo nem por reactivacao', async () => {
    const op = { ...OP, plan: 'starter' };
    const editar = (id, body) => chamar(s.actualizar, { op, params: { id }, body });
    expect(codigo(await editar('a1', { role: 'Vendedor de Praia' }))).toBe('403 SELLER_PLAN');
    expect(mockBd.staff.find((x) => x.id === 'a1').role).not.toBe('Vendedor de Praia');

    /* quem ja era vendedor (conta que desceu de plano) continua editavel e pode mudar de cargo */
    mockBd.staff = mockBd.staff.filter((x) => x.id === 'a1');
    Object.assign(mockBd.staff[0], { role: 'Vendedor de Praia', status: 'active' });
    expect((await editar('a1', { role: 'Vendedor de Praia', phone: '9' })).statusCode).toBe(200);
    expect((await editar('a1', { status: 'inactive' })).statusCode).toBe(200);
    expect(codigo(await editar('a1', { status: 'active' }))).toBe('403 SELLER_PLAN');
    expect((await editar('a1', { status: 'active', role: 'Guia' })).statusCode).toBe(200);
  });
  it('editar com data vazia grava null (antes dava "Nao encontrado")', async () => {
    const r = await chamar(s.actualizar, { params: { id: 'a1' }, body: { hire_date: '', name: ' Ana B ' } });
    expect(r.body.data).toMatchObject({ hire_date: null, name: 'Ana B' });
  });
  it('editar: nome vazio, estado invalido e colaborador alheio', async () => {
    expect(codigo(await chamar(s.actualizar, { params: { id: 'a1' }, body: { name: '' } }))).toBe('400 MISSING_FIELDS');
    expect(codigo(await chamar(s.actualizar, { params: { id: 'a1' }, body: { status: 'x' } }))).toBe('400 INVALID_STATUS');
    expect(codigo(await chamar(s.actualizar, { params: { id: 'b1' }, body: { name: 'Z' } }))).toBe('404 NOT_FOUND');
  });
  it('uma falha da base de dados nao se disfarca de "Nao encontrado"', async () => {
    mockBd.erros = { 'staff.update': 'ligacao' };
    expect((await chamar(s.actualizar, { params: { id: 'a1' }, body: { name: 'Z' } })).statusCode).toBe(500);
  });
  it('o email de quem ja tem conta nao muda (o login ficava no antigo)', async () => {
    expect(codigo(await chamar(s.actualizar, { params: { id: 'a2' }, body: { email: 'novo@x.cv' } }))).toBe('409 STAFF_EMAIL_LOCKED');
    expect((await chamar(s.actualizar, { params: { id: 'a2' }, body: { email: 'Rui@x.cv ', phone: '9' } })).statusCode).toBe(200);
  });
  it('perfil proprio: foto invalida recusada', async () => {
    const r = await chamar(s.actualizarPerfilProprio, { staff: mockBd.staff[1], body: { photo_url: 'http://x/y' } });
    expect(codigo(r)).toBe('400 INVALID_PHOTO');
  });
});

describe('eliminar', () => {
  it.each([['job_assignments', 'staff_id'], ['salary_payments', 'staff_id'], ['seller_commissions', 'seller_id'], ['reservations', 'seller_id']])(
    'com historico em %s nao se elimina', async (tabela, col) => {
      (mockBd[tabela] ||= []).push({ id: 'h', operator_id: 'opA', [col]: 'a1' });
      expect(codigo(await chamar(s.eliminar, { params: { id: 'a1' } }))).toBe('409 STAFF_HAS_HISTORY');
      expect(mockBd.staff.some((x) => x.id === 'a1')).toBe(true);
    });
  it('se o historico nao puder ser lido, nao elimina', async () => {
    mockBd.erros = { 'salary_payments.select': 'x' };
    expect((await chamar(s.eliminar, { params: { id: 'a1' } })).statusCode).toBe(500);
    expect(mockBd.staff).toHaveLength(4);
  });
  it('de outro operador ou inexistente: 404', async () => {
    expect(codigo(await chamar(s.eliminar, { params: { id: 'b1' } }))).toBe('404 NOT_FOUND');
  });
  it('sem historico elimina e retira a conta de acesso', async () => {
    expect((await chamar(s.eliminar, { params: { id: 'a2' } })).statusCode).toBe(200);
    expect(mockAuthAdmin.deleteUser).toHaveBeenCalledWith('u-rui');
  });
  it('a conta fica se tambem for de viajante ou operador', async () => {
    mockBd.travelers.push({ id: 't', user_id: 'u-rui' });
    await chamar(s.eliminar, { params: { id: 'a2' } });
    expect(mockAuthAdmin.deleteUser).not.toHaveBeenCalled();
  });
});

describe('conta de acesso', () => {
  const conta = (id = 'a1') => chamar(s.createAccount, { params: { id } });
  it('email ja registado, com a frase verdadeira do Supabase', async () => {
    mockAuthAdmin.createUser.mockResolvedValue({ data: {}, error: { message: 'A user with this email address has already been registered', code: 'email_exists' } });
    expect(codigo(await conta())).toBe('409 EMAIL_EXISTS');
  });
  it('colaborador inactivo nao recebe conta', async () => {
    expect(codigo(await conta('a3'))).toBe('400 STAFF_INACTIVE');
  });
  it('se a ligacao ao colaborador falhar, a conta criada e desfeita', async () => {
    mockBd.erros = { 'staff.update': 'x' };
    expect((await conta()).statusCode).toBe(500);
    expect(mockAuthAdmin.deleteUser).toHaveBeenCalledWith('u-novo');
  });
  it('sem link ou com o email a falhar, a conta fica e a resposta diz que o email nao seguiu', async () => {
    mockAuthAdmin.generateLink.mockResolvedValue({ data: null, error: new Error('x') });
    const r = await conta();
    expect([r.statusCode, r.body.data.email_sent]).toEqual([201, false]);
    expect(mockEmail).not.toHaveBeenCalled();
  });
  it('caso normal', async () => {
    const r = await conta();
    expect([r.statusCode, r.body.data.email_sent, mockBd.staff[0].user_id]).toEqual([201, true, 'u-novo']);
  });
});

describe('disponibilidade', () => {
  const por = (o) => chamar(s.setAvailability, o);
  it('nao grava para colaborador de outro operador', async () => {
    expect(codigo(await por({ params: { id: 'b1' }, body: { dates: [{ date: '2027-01-01' }] } }))).toBe('404 NOT_FOUND');
  });
  it('datas invalidas ou lista vazia', async () => {
    expect(codigo(await por({ params: { id: 'a1' }, body: { dates: [{ date: '2027-13-01' }] } }))).toBe('400 INVALID_DATES');
    expect(codigo(await por({ params: { id: 'a1' }, body: { dates: [] } }))).toBe('400 MISSING_FIELDS');
  });
  it('um dia de ferias aprovadas nao volta a disponivel por aqui', async () => {
    mockBd.staff_leave.push({ staff_id: 'a1', operator_id: 'opA', status: 'approved', start_date: '2027-01-01', end_date: '2027-01-05' });
    const r = await por({ params: { id: 'a1' }, body: { dates: [{ date: '2027-01-03', is_available: true }] } });
    expect(codigo(r)).toBe('409 ON_LEAVE');
  });
  it('os dias indisponiveis podem ser lidos, so pelo proprio ou pelo operador dono', async () => {
    mockBd.staff_availability.push(
      { staff_id: 'a1', operator_id: 'opA', date: '2027-01-03', is_available: false, notes: null },
      { staff_id: 'a1', operator_id: 'opA', date: '2027-01-04', is_available: false, notes: 'Férias/ausência' },
    );
    const r = await chamar(s.getAvailability, { params: { id: 'a1' }, query: { from: '2027-01-01', to: '2027-01-31' } });
    expect(r.body.data).toEqual([
      { date: '2027-01-03', is_available: false, on_leave: false },
      { date: '2027-01-04', is_available: false, on_leave: true },
    ]);
    expect(codigo(await chamar(s.getAvailability, { staff: { id: 'a2', operator_id: 'opA' }, params: { id: 'a1' } }))).toBe('403 FORBIDDEN');
    expect(codigo(await chamar(s.getAvailability, { params: { id: 'b1' } }))).toBe('404 NOT_FOUND');
  });
});

describe('ferias', () => {
  const pedir = (body, extra = {}) => chamar(rh.criarFerias, { params: { id: 'a1' }, body, ...extra });
  const dias = () => mockBd.staff_availability.map((d) => d.date).sort();
  it.each([
    [{ type: 'praia', start_date: '2027-01-01', end_date: '2027-01-02' }, '400 INVALID_LEAVE_TYPE'],
    [{ start_date: '2027-01-40', end_date: '2027-02-02' }, '400 INVALID_DATES'],
    [{ start_date: '2027-01-05', end_date: '2027-01-02' }, '400 INVALID_DATES'],
    [{ start_date: '2027-01-01', end_date: '2030-01-02' }, '400 INVALID_DATES'],
  ])('recusa %j', async (b, c) => { expect(codigo(await pedir(b))).toBe(c); });
  it('nao aceita dois pedidos sobre os mesmos dias, mas um rejeitado nao conta', async () => {
    mockBd.staff_leave.push({ id: 'l0', staff_id: 'a1', operator_id: 'opA', status: 'rejected', start_date: '2027-01-01', end_date: '2027-01-05' });
    expect((await pedir({ start_date: '2027-01-01', end_date: '2027-01-03' })).statusCode).toBe(201);
    expect(codigo(await pedir({ start_date: '2027-01-03', end_date: '2027-01-08' }))).toBe('409 LEAVE_OVERLAP');
  });
  it('anular ferias aprovadas liberta os dias, menos os de outra ausencia aprovada ou marcados a mao', async () => {
    const r = await pedir({ start_date: '2027-01-01', end_date: '2027-01-04' });
    mockBd.staff_leave.push({ id: 'l2', staff_id: 'a1', operator_id: 'opA', status: 'approved', start_date: '2027-01-04', end_date: '2027-01-04' });
    mockBd.staff_availability.push({ staff_id: 'a1', operator_id: 'opA', date: '2027-01-02T', is_available: false, notes: null });
    expect(dias()).toHaveLength(5);
    await chamar(rh.actualizarEstadoFerias, { params: { id: 'a1', leaveId: r.body.data.id }, body: { status: 'rejected' } });
    expect(dias()).toEqual(['2027-01-02T', '2027-01-04']);
  });
  it('falha a marcar os dias nao passa em silencio', async () => {
    mockBd.erros = { 'staff_availability.upsert': 'x' };
    expect((await pedir({ start_date: '2027-01-01', end_date: '2027-01-04' })).statusCode).toBe(500);
  });
  it('saldo: so conta ferias, e so os dias do ano pedido', async () => {
    const f = (type, start_date, end_date) => mockBd.staff_leave.push({ staff_id: 'a1', operator_id: 'opA', status: 'approved', type, start_date, end_date });
    f('vacation', '2026-12-30', '2027-01-02'); f('sick', '2027-03-01', '2027-03-20'); f('vacation', '2027-12-31', '2028-01-04');
    const r = await chamar(rh.obterSaldoFerias, { params: { id: 'a1' }, query: { year: '2027' } });
    expect(r.body.data.used_days).toBe(2); /* 1 jan e 31 dez (sextas); 2 jan e sabado */
  });
  it('saldo: conta dias uteis, sem sabados nem domingos', async () => {
    const usados = async (start_date, end_date) => {
      mockBd.staff_leave = [{ staff_id: 'a1', operator_id: 'opA', status: 'approved', type: 'vacation', start_date, end_date }];
      return (await chamar(rh.obterSaldoFerias, { params: { id: 'a1' }, query: { year: '2027' } })).body.data.used_days;
    };
    expect(await usados('2027-03-01', '2027-03-14')).toBe(10); /* duas semanas completas */
    expect(await usados('2027-03-05', '2027-03-08')).toBe(2);  /* sexta a segunda */
    expect(await usados('2027-03-06', '2027-03-07')).toBe(0);  /* so o fim-de-semana */
    expect(await usados('2027-01-01', '2027-12-31')).toBe(261);
  });
  it('direito: so para colaborador do operador e com numero valido', async () => {
    const por = (id, body) => chamar(rh.actualizarSaldoFerias, { params: { id }, body });
    expect(codigo(await por('b1', { year: 2027, entitled_days: 22 }))).toBe('404 NOT_FOUND');
    expect(codigo(await por('a1', { year: 2027, entitled_days: -3 }))).toBe('400 INVALID_DAYS');
    expect(codigo(await por('a1', { year: 2027, entitled_days: 'x' }))).toBe('400 INVALID_DAYS');
    expect((await por('a1', { year: 2027, entitled_days: 22.5 })).statusCode).toBe(200);
  });
  it('documento com endereco que nao seja http(s) e recusado', async () => {
    expect(codigo(await chamar(rh.criarDocumento, { params: { id: 'a1' }, body: { name: 'C', file_url: 'javascript:1' } }))).toBe('400 INVALID_FILE');
  });
  it('a visao geral nao esconde uma falha', async () => {
    mockBd.erros = { 'staff_leave.select': 'x' };
    expect((await chamar(rh.obterVisaoGeralRH)).statusCode).toBe(500);
  });
});

describe('trabalhos e tarefas', () => {
  const comp = (b) => chamar(a.criarComposta, { body: { reservation_id: 'rA', guide_id: 'a1', driver_id: 'a2', ...b } });
  it.each([
    [{ reservation_id: 'rB' }, '404 NOT_FOUND'], [{ guide_id: 'b1' }, '404 NOT_FOUND'],
    [{ driver_id: 'b1' }, '404 NOT_FOUND'], [{ vehicle_id: 'vB' }, '404 NOT_FOUND'],
    [{ guide_id: 'a3' }, '400 STAFF_INACTIVE'], [{ reservation_id: 'rX' }, '400 RESERVATION_CANCELLED'],
  ])('atribuicao guia+condutor recusa %j', async (b, c) => {
    expect(codigo(await comp(b))).toBe(c);
    expect(mockBd.job_assignments).toHaveLength(0);
  });
  it('guia de ferias nesse dia e recusado; repetir a mesma pessoa na reserva tambem', async () => {
    mockBd.staff_availability.push({ staff_id: 'a1', operator_id: 'opA', date: '2027-01-10', is_available: false });
    expect(codigo(await comp())).toBe('409 STAFF_UNAVAILABLE');
    mockBd.staff_availability = [];
    expect((await comp({ vehicle_id: 'vA' })).statusCode).toBe(201);
    expect(codigo(await comp())).toBe('409 ALREADY_ASSIGNED');
  });
  it('avisa as duas pessoas e o painel', async () => {
    await comp();
    expect(mockNotify).toHaveBeenCalledTimes(2);
    expect(mockEmit).toHaveBeenCalledWith('opA', 'assignment:new', expect.anything());
  });
  it('varias tarefas na mesma reserva para a mesma pessoa continuam possiveis', async () => {
    const t = () => chamar(a.criar, { body: { reservation_id: 'rA', staff_id: 'a1', notes_manager: '{"title":"x"}' } });
    expect([(await t()).statusCode, (await t()).statusCode]).toEqual([201, 201]);
  });
  const mudar = (status, o = {}) => chamar(a.mudarStatus, { params: { id: 'j' }, body: { status }, ...o });
  const trabalho = (x) => mockBd.job_assignments.push({ id: 'j', operator_id: 'opA', staff_id: 'a1', status: 'pending', ...x });
  it('o operador inicia e conclui uma tarefa pendente (os botoes do quadro)', async () => {
    trabalho();
    expect((await mudar('in_progress')).statusCode).toBe(200);
    expect((await mudar('completed')).statusCode).toBe(200);
    expect(mockBd.staff[0].total_jobs_completed).toBe(3);
  });
  it('o colaborador continua a ter de confirmar primeiro', async () => {
    trabalho();
    expect(codigo(await mudar('in_progress', { staff: { id: 'a1', operator_id: 'opA' } }))).toBe('400 INVALID_TRANSITION');
  });
  it('tarefa sem pessoa conclui sem tocar em colaborador nenhum', async () => {
    trabalho({ staff_id: null });
    mockBd.erros = { 'staff.update': 'nao devia' };
    expect((await mudar('completed')).statusCode).toBe(200);
  });
});

it('email ja registado: reconhece as duas frases do Supabase', () => {
  const { emailJaRegistado } = require('../helpers/erroContaExistente');
  expect(emailJaRegistado({ message: 'User already registered' })).toBe(true);
  expect(emailJaRegistado({ message: 'A user with this email address has already been registered' })).toBe(true);
  expect(emailJaRegistado({ code: 'email_exists', message: '' })).toBe(true);
  expect(emailJaRegistado({ message: 'Password too short' })).toBe(false);
  expect(emailJaRegistado(null)).toBe(false);
});
