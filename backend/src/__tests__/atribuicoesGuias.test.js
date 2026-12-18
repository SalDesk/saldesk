/* Guias (verificacao do sistema 2026-12-18): a mesma pessoa nao fica em dois servicos a mesma hora, a
   indisponibilidade conta todos os dias da reserva, as tarefas do quadro gravam-se com o papel 'task' e
   nao contam como tours, e uma reserva cancelada cancela as suas atribuicoes. */
let mockBd;
const mockEmit = jest.fn();

jest.mock('../config/supabase', () => {
  const igual = (a, b) => String(a) === String(b);
  /* 'reservations.check_in' le dentro da reserva juntada */
  const valor = (l, k) => k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), l);
  function consulta(tabela) {
    const f = []; let op = 'select'; let corpo; let um = false; let colunas = '';
    const juntar = (l) => {
      if (tabela !== 'job_assignments' || !/reservations/.test(colunas)) return { ...l };
      const r = (mockBd.reservations || []).find((x) => x.id === l.reservation_id);
      return { ...l, reservations: r ? { ...r } : null };
    };
    const correr = () => {
      const linhas = (mockBd[tabela] ||= []);
      if (mockBd.erros?.[`${tabela}.${op}`]) return { data: null, error: new Error(mockBd.erros[`${tabela}.${op}`]) };
      const acha = () => linhas.filter((l) => f.every((g) => g(juntar(l))));
      let r;
      if (op === 'select') r = acha().map(juntar);
      if (op === 'insert') {
        r = [].concat(corpo).map((c, i) => ({ id: `${tabela}-${linhas.length + i}`, ...c }));
        linhas.push(...r);
      }
      if (op === 'update') { r = acha(); r.forEach((l) => Object.assign(l, corpo)); r = r.map(juntar); }
      if (um) return { data: r[0] ? { ...r[0] } : null, error: r[0] || um === 'maybe' ? null : new Error('0 rows') };
      return { data: r, error: null };
    };
    const q = {
      select: (c) => { if (op === 'select' || c) colunas = c || colunas; return q; },
      insert: (c) => { op = 'insert'; corpo = c; return q; },
      update: (c) => { op = 'update'; corpo = c; return q; },
      eq: (k, v) => { f.push((l) => igual(valor(l, k), v)); return q; },
      neq: (k, v) => { f.push((l) => !igual(valor(l, k), v)); return q; },
      in: (k, v) => { f.push((l) => v.some((x) => igual(x, valor(l, k)))); return q; },
      gte: (k, v) => { f.push((l) => valor(l, k) >= v); return q; },
      lte: (k, v) => { f.push((l) => valor(l, k) <= v); return q; },
      lt: (k, v) => { f.push((l) => valor(l, k) < v); return q; },
      order: () => q, limit: () => q,
      single: () => { um = 'single'; return q; },
      maybeSingle: () => { um = 'maybe'; return q; },
      then: (a, b) => Promise.resolve().then(correr).then(a, b),
    };
    return q;
  }
  return { supabaseAdmin: { from: consulta } };
});
jest.mock('../services/pushService', () => ({ notifyStaff: jest.fn(), notifyOperator: jest.fn() }));
jest.mock('../services/socketService', () => ({ emitToOperator: (...a) => mockEmit(...a), emitToUser: jest.fn() }));

const a = require('../controllers/assignmentController');
const { cancelarAtribuicoesDaReserva } = require('../helpers/atribuicoesReserva');

const OP = { id: 'opA', name: 'Op A' };
async function chamar(fn, { staff = null, params = {}, body = {} } = {}) {
  const res = { statusCode: 200 };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  let erro = null;
  await fn({ operator: staff ? null : OP, staff, params, body, query: {} }, res, (e) => { erro = e; });
  if (erro) { res.statusCode = 500; res.erro = erro; }
  return res;
}
const codigo = (r) => `${r.statusCode} ${r.body?.code || ''}`.trim();

const reserva = (id, x) => ({ id, operator_id: 'opA', status: 'confirmed', check_in: '2027-01-10', check_out: '2027-01-10', customer_name: 'Cliente', ...x });
const trabalho = (id, x) => ({ id, operator_id: 'opA', staff_id: 'a1', status: 'pending', role: 'guide', ...x });

beforeEach(() => {
  jest.clearAllMocks();
  mockBd = {
    fleet: [],
    staff: [
      { id: 'a1', operator_id: 'opA', name: 'Ana', role: 'Guia', status: 'active', total_jobs_completed: 2 },
      { id: 'a2', operator_id: 'opA', name: 'Rui', role: 'Condutor', status: 'active', total_jobs_completed: 0 },
    ],
    reservations: [reserva('rNova', { start_time: '09:00', duration_minutes: 180 })],
    job_assignments: [],
    staff_availability: [],
  };
});

describe('a mesma pessoa em dois servicos a mesma hora', () => {
  const simples = (b) => chamar(a.criar, { body: { reservation_id: 'rNova', staff_id: 'a1', ...b } });
  const composta = (b) => chamar(a.criarComposta, { body: { reservation_id: 'rNova', guide_id: 'a1', driver_id: 'a2', ...b } });
  const outra = (x, t = {}) => {
    mockBd.reservations.push(reserva('rOutra', x));
    mockBd.job_assignments.push(trabalho('jOutro', { reservation_id: 'rOutra', ...t }));
  };

  it('horas que se cruzam no mesmo dia: recusa a atribuicao simples e a composta', async () => {
    outra({ start_time: '11:00', duration_minutes: 60 });
    const r = await simples();
    expect(codigo(r)).toBe('409 STAFF_DOUBLE_BOOKED');
    expect(r.body.error).toContain('Ana');
    expect(codigo(await composta())).toBe('409 STAFF_DOUBLE_BOOKED');
    expect(mockBd.job_assignments).toHaveLength(1);
  });

  it('o condutor tambem conta', async () => {
    outra({ start_time: '10:00' }, { staff_id: 'a2', role: 'driver' });
    expect(codigo(await composta())).toBe('409 STAFF_DOUBLE_BOOKED');
  });

  it('sem duracao, o outro servico conta 2 horas', async () => {
    outra({ start_time: '07:30', duration_minutes: null });
    expect(codigo(await simples())).toBe('409 STAFF_DOUBLE_BOOKED');
    mockBd.reservations[1].start_time = '07:00';
    expect((await simples()).statusCode).toBe(201);
  });

  it('horas que nao se cruzam no mesmo dia: aceita', async () => {
    outra({ start_time: '14:00', duration_minutes: 60 });
    expect((await simples()).statusCode).toBe(201);
  });

  it('sem hora numa das reservas, o mesmo dia ja e conflito', async () => {
    outra({ start_time: null });
    expect(codigo(await simples())).toBe('409 STAFF_DOUBLE_BOOKED');
    mockBd.reservations[1].start_time = '15:00';
    mockBd.reservations[0].start_time = null;
    expect(codigo(await simples())).toBe('409 STAFF_DOUBLE_BOOKED');
  });

  it('reserva de varios dias que inclui o dia do servico: conflito', async () => {
    outra({ check_in: '2027-01-09', check_out: '2027-01-12', start_time: null });
    expect(codigo(await simples())).toBe('409 STAFF_DOUBLE_BOOKED');
  });

  it('dias diferentes, ou uma reserva que acaba no dia do servico: aceita', async () => {
    outra({ check_in: '2027-01-11', check_out: '2027-01-11', start_time: '09:00' });
    expect((await simples()).statusCode).toBe(201);
    mockBd.job_assignments = [trabalho('jOutro', { reservation_id: 'rOutra' })];
    Object.assign(mockBd.reservations[1], { check_in: '2027-01-08', check_out: '2027-01-10', start_time: null });
    expect((await simples()).statusCode).toBe(201);
  });

  it.each([
    ['a atribuicao cancelada', {}, { status: 'cancelled' }],
    ['a tarefa do quadro', {}, { role: 'task' }],
    ['a reserva cancelada', { status: 'cancelled' }, {}],
    ['outra pessoa', {}, { staff_id: 'a2' }],
  ])('%s nao conta', async (_n, x, t) => {
    outra({ start_time: '10:00', ...x }, t);
    expect((await simples()).statusCode).toBe(201);
  });

  it('uma tarefa do quadro nao verifica conflitos', async () => {
    outra({ start_time: '10:00' });
    const r = await simples({ notes_manager: '{"title":"Preparar"}', role: 'task' });
    expect(r.statusCode).toBe(201);
  });
});

describe('indisponibilidade em todos os dias da reserva', () => {
  const simples = () => chamar(a.criar, { body: { reservation_id: 'rLonga', staff_id: 'a1' } });
  beforeEach(() => { mockBd.reservations.push(reserva('rLonga', { check_in: '2027-01-10', check_out: '2027-01-13' })); });
  const fora = (date) => mockBd.staff_availability.push({ staff_id: 'a1', operator_id: 'opA', date, is_available: false });

  it('um dia a meio da reserva conta', async () => {
    fora('2027-01-12');
    const r = await simples();
    expect(codigo(r)).toBe('409 STAFF_UNAVAILABLE');
    expect(r.body.error).toContain('2027-01-12');
  });

  it('o dia de saida nao conta', async () => {
    fora('2027-01-13');
    expect((await simples()).statusCode).toBe(201);
  });

  it('reserva de um so dia continua a ver esse dia', async () => {
    fora('2027-01-10');
    expect(codigo(await chamar(a.criar, { body: { reservation_id: 'rNova', staff_id: 'a1' } }))).toBe('409 STAFF_UNAVAILABLE');
  });
});

describe('tarefas do quadro com o papel task', () => {
  it('grava o papel que vem (task) e por omissao guide', async () => {
    await chamar(a.criar, { body: { reservation_id: 'rNova', staff_id: 'a1', notes_manager: '{"title":"x"}', role: 'task' } });
    await chamar(a.criar, { body: { reservation_id: 'rNova', staff_id: 'a2' } });
    expect(mockBd.job_assignments.map((j) => j.role)).toEqual(['task', 'guide']);
  });

  it('papel fora da lista e recusado', async () => {
    const r = await chamar(a.criar, { body: { reservation_id: 'rNova', staff_id: 'a1', role: 'admin' } });
    expect(codigo(r)).toBe('400 INVALID_VALUE');
    expect(mockBd.job_assignments).toHaveLength(0);
  });

  it('concluir uma tarefa nao soma tours ao guia; concluir um servico soma', async () => {
    mockBd.job_assignments.push(trabalho('jT', { reservation_id: 'rNova', role: 'task' }));
    mockBd.job_assignments.push(trabalho('jG', { reservation_id: 'rNova' }));
    expect((await chamar(a.mudarStatus, { params: { id: 'jT' }, body: { status: 'completed' } })).statusCode).toBe(200);
    expect(mockBd.staff[0].total_jobs_completed).toBe(2);
    expect((await chamar(a.mudarStatus, { params: { id: 'jG' }, body: { status: 'completed' } })).statusCode).toBe(200);
    expect(mockBd.staff[0].total_jobs_completed).toBe(3);
  });
});

describe('reserva cancelada', () => {
  it.each(['in_progress', 'completed'])('nao deixa passar a %s', async (status) => {
    mockBd.reservations[0].status = 'cancelled';
    mockBd.job_assignments.push(trabalho('j', { reservation_id: 'rNova' }));
    expect(codigo(await chamar(a.mudarStatus, { params: { id: 'j' }, body: { status } }))).toBe('409 RESERVATION_CANCELLED');
    expect(mockBd.job_assignments[0].status).toBe('pending');
    expect(mockBd.staff[0].total_jobs_completed).toBe(2);
  });

  it('cancelar a atribuicao continua possivel', async () => {
    mockBd.reservations[0].status = 'cancelled';
    mockBd.job_assignments.push(trabalho('j', { reservation_id: 'rNova' }));
    expect((await chamar(a.mudarStatus, { params: { id: 'j' }, body: { status: 'cancelled' } })).statusCode).toBe(200);
  });

  it('cancelarAtribuicoesDaReserva cancela as atribuicoes por fazer dessa reserva, do operador', async () => {
    mockBd.job_assignments.push(
      trabalho('p', { reservation_id: 'rNova' }),
      trabalho('c', { reservation_id: 'rNova', status: 'confirmed' }),
      trabalho('i', { reservation_id: 'rNova', status: 'in_progress' }),
      trabalho('f', { reservation_id: 'rNova', status: 'completed' }),
      trabalho('o', { reservation_id: 'rOutra' }),
      trabalho('x', { reservation_id: 'rNova', operator_id: 'opB' }),
    );
    await cancelarAtribuicoesDaReserva('opA', 'rNova');
    expect(Object.fromEntries(mockBd.job_assignments.map((j) => [j.id, j.status]))).toEqual({
      p: 'cancelled', c: 'cancelled', i: 'cancelled', f: 'completed', o: 'pending', x: 'pending',
    });
  });

  it('uma falha lanca para quem chama decidir', async () => {
    mockBd.erros = { 'job_assignments.update': 'bd em baixo' };
    await expect(cancelarAtribuicoesDaReserva('opA', 'rNova')).rejects.toThrow('bd em baixo');
  });
});
