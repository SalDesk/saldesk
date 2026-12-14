/* Verificacao 2026-12-04: bloquear dias com reservas activas nao avisava. Agora o servidor
   responde 409 BLOCK_HAS_BOOKINGS com o numero de reservas, e so bloqueia com confirmar: true
   (o bloqueio nao cancela as reservas). */
jest.mock('../helpers/otaSyncHelper', () => ({ dispararSyncImediato: jest.fn() }));

const mockEstado = {};
jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const b = { op: 'select', filtros: [] };
    ['select', 'order', 'neq', 'limit'].forEach((m) => { b[m] = jest.fn(() => b); });
    ['eq', 'in', 'lte', 'gte', 'lt', 'gt'].forEach((m) => { b[m] = jest.fn((...a) => { b.filtros.push([m, ...a]); return b; }); });
    b.upsert = jest.fn((linhas) => { b.op = 'upsert'; mockEstado.upserts.push(linhas); return b; });
    const resolver = () => {
      if (tabela === 'units') return { data: { id: 'u1' }, error: null };
      if (tabela === 'reservations') {
        mockEstado.filtrosReservas = b.filtros;
        return { data: mockEstado.reservas, error: null };
      }
      if (tabela === 'blocked_dates' && b.op === 'upsert') return { data: mockEstado.upserts.at(-1), error: null };
      return { data: [], error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { criarBloqueio } = require('../controllers/calendarController');

async function bloquear(body) {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await criarBloqueio({ operator: { id: 'op1' }, body }, res, next);
  return { status: res.status.mock.calls[0]?.[0], corpo: res.json.mock.calls[0]?.[0], erro: next.mock.calls[0]?.[0] };
}

beforeEach(() => {
  mockEstado.upserts = [];
  mockEstado.reservas = [];
});

it('dias com reservas activas: 409 com o numero de reservas e nada bloqueado', async () => {
  mockEstado.reservas = [
    { id: 'r1', check_in: '2026-12-20', check_out: '2026-12-22' },
    { id: 'r2', check_in: '2026-12-21', check_out: '2026-12-21' },
  ];
  const { status, corpo } = await bloquear({ unit_id: 'u1', dates: ['2026-12-21', '2026-12-22'] });
  expect(status).toBe(409);
  expect(corpo).toMatchObject({ code: 'BLOCK_HAS_BOOKINGS', reservas: 2 });
  expect(mockEstado.upserts).toHaveLength(0);
  expect(mockEstado.filtrosReservas).toEqual(expect.arrayContaining([['eq', 'unit_id', 'u1'], ['in', 'status', ['pending', 'confirmed', 'checked_in']]]));
});

it('reserva de hotel que sai no primeiro dia bloqueado nao conta', async () => {
  mockEstado.reservas = [{ id: 'r1', check_in: '2026-12-18', check_out: '2026-12-21' }];
  const { status } = await bloquear({ unit_id: 'u1', dates: ['2026-12-21'] });
  expect(status).toBe(201);
});

it('com confirmar: true bloqueia mesmo assim', async () => {
  mockEstado.reservas = [{ id: 'r1', check_in: '2026-12-21', check_out: '2026-12-21' }];
  const { status } = await bloquear({ unit_id: 'u1', dates: ['2026-12-21'], confirmar: true });
  expect(status).toBe(201);
  expect(mockEstado.upserts[0]).toEqual([{ unit_id: 'u1', date: '2026-12-21', reason: null }]);
});

it('sem reservas bloqueia logo', async () => {
  const { status } = await bloquear({ unit_id: 'u1', dates: ['2026-12-21'] });
  expect(status).toBe(201);
});
