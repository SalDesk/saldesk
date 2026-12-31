/* getCalendar: reservas de um so dia (check_in === check_out) tem de aparecer no primeiro dia do periodo. */

const estado = { selects: [], selectsUnidades: [], unidades: [] };

const LINHAS = [
  { id: 'tour', check_in: '2026-12-10', check_out: '2026-12-10', status: 'confirmed', job_assignments: [{ staff_id: 'g1', status: 'confirmed' }, { staff_id: null, status: 'pending' }, { staff_id: 'g2', status: 'pending' }, { staff_id: 'g3', status: 'cancelled' }] },
  { id: 'saiu', check_in: '2026-12-08', check_out: '2026-12-10', status: 'confirmed' },
  { id: 'hotel', check_in: '2026-12-09', check_out: '2026-12-12', status: 'confirmed' },
];

jest.mock('../config/supabase', () => {
  function construir(tabela) {
    const filtros = [];
    const b = {};
    ['eq', 'neq', 'in', 'order'].forEach((m) => { b[m] = jest.fn(() => b); });
    b.select = jest.fn((cols) => { if (tabela === 'reservations') estado.selects.push(cols); if (tabela === 'units') estado.selectsUnidades.push(cols); return b; });
    b.gt = jest.fn((col, v) => { filtros.push((r) => r[col] > v); return b; });
    b.gte = jest.fn((col, v) => { filtros.push((r) => r[col] >= v); return b; });
    b.lte = jest.fn((col, v) => { filtros.push((r) => r[col] <= v); return b; });
    const resolver = () => {
      if (tabela === 'reservations') return { data: LINHAS.filter((r) => filtros.every((f) => f(r))), error: null };
      if (tabela === 'units') return { data: estado.unidades, error: null };
      if (tabela === 'operators') return { data: { operator_type: estado.tipo || 'activity' }, error: null };
      return { data: [], error: null };
    };
    b.single = jest.fn(() => Promise.resolve(resolver()));
    b.maybeSingle = b.single;
    b.then = (ok, ko) => Promise.resolve(resolver()).then(ok, ko);
    return b;
  }
  return { supabaseAdmin: { from: jest.fn((t) => construir(t)) } };
});

const { getCalendar } = require('../controllers/calendarController');

async function chamar() {
  const res = { status: jest.fn(() => res), json: jest.fn(() => res) };
  const next = jest.fn();
  await getCalendar({ query: { start: '2026-12-10', end: '2026-12-16' }, operator: { id: 'op1' } }, res, next);
  return res;
}

describe('getCalendar', () => {
  beforeEach(() => { estado.selects.length = 0; estado.selectsUnidades.length = 0; });

  it('inclui reservas de um so dia no primeiro dia do periodo', async () => {
    const res = await chamar();
    const ids = res.json.mock.calls[0][0].data.reservations.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(['tour', 'hotel']));
    expect(ids).not.toContain('saiu');
  });

  it('pede source e start_time', async () => {
    await chamar();
    expect(estado.selects[0]).toContain('source');
    expect(estado.selects[0]).toContain('start_time');
  });

  /* Verificacao 2026-12-04: o filtro de guia usava staff_id/guide_id, que nao vinham do servidor
     (os guias estao em job_assignments), e os lugares do dia usavam unit.capacity, tambem em falta */
  it('devolve os guias de cada reserva em staff_ids, sem nulos nem atribuicoes canceladas', async () => {
    const res = await chamar();
    expect(estado.selects[0]).toContain('job_assignments(staff_id, status)');
    const tour = res.json.mock.calls[0][0].data.reservations.find((r) => r.id === 'tour');
    expect(tour.staff_ids).toEqual(['g1', 'g2']);
    expect(tour).not.toHaveProperty('job_assignments');
  });

  it('actividade: lugares do dia sao a soma dos horarios, ou a capacidade sem horarios', async () => {
    estado.tipo = 'activity';
    estado.unidades = [
      { id: 'u1', name: 'Buggy', unit_type: 'tour', capacity: 6, description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: 4 }] }) },
      { id: 'u2', name: 'Barco', unit_type: 'tour', capacity: 10, description: 'texto livre' },
    ];
    const res = await chamar();
    const [u1, u2] = res.json.mock.calls[0][0].data.units;
    expect(u1).toEqual({ id: 'u1', name: 'Buggy', unit_type: 'tour', lugares_dia: 12, uses_departures: false });
    expect(u2.lugares_dia).toBe(10);
  });

  it('actividade com saidas: leva os horarios da ficha, numa so leitura das unidades', async () => {
    estado.tipo = 'activity';
    const time_slots = [{ time: '09:00:00', capacity: '8' }, { time: '14:00' }, { time: '09:00', capacity: 3 }, { time: 'tarde', capacity: 5 }];
    const unidade = (id, uses_departures, description) => ({ id, name: id, unit_type: 'tour', capacity: 6, uses_departures, description });
    estado.unidades = [
      unidade('com', true, JSON.stringify({ time_slots })), unidade('vazia', true, 'texto livre'),
      unidade('sem', false, JSON.stringify({ time_slots: [{ time: '09:00', capacity: 8 }] })),
    ];
    const [com, vazia, sem] = (await chamar()).json.mock.calls[0][0].data.units;
    expect(com).toMatchObject({ uses_departures: true, time_slots: [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: null }] });
    expect(vazia).toMatchObject({ uses_departures: true, time_slots: [], lugares_dia: 6 });
    expect(sem.uses_departures).toBe(false);
    expect(sem).not.toHaveProperty('time_slots');
    expect(estado.selectsUnidades).toHaveLength(1);
    expect(estado.selectsUnidades[0]).toContain('uses_departures');
  });

  it('hotel e outros tipos nao mostram lugares', async () => {
    estado.tipo = 'hotel';
    estado.unidades = [{ id: 'q1', name: 'Quarto', unit_type: 'room', capacity: 2, description: null }];
    const res = await chamar();
    expect(res.json.mock.calls[0][0].data.units[0]).toEqual({ id: 'q1', name: 'Quarto', unit_type: 'room', lugares_dia: null });
  });
});
