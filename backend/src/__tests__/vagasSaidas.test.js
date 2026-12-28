/* Vagas das actividades: saidas (capacidade e estado proprios por dia e hora) aplicadas aos
   horarios, e a regra de capacidade para actividades sem horarios (erro 1 do diagnostico:
   antes, uma so reserva ocupava o dia inteiro). Base falsa em memoria que aplica os filtros. */
const {
  verificarLugarDia, ocupacaoDiasEmLote, diasLivresDoMes, listarSlotsComDisponibilidade,
  verificarDisponibilidadeSlot, perdeuOLugar, ocupacaoSlotsEmLote,
} = require('../helpers/bookingHelpers');
const { lugarAindaLivre } = require('../helpers/lugarRetido');

const BD = {};
let tabelaComErro = null; /* as consultas a esta tabela respondem { data: null, error } */

function fakeSupabase() {
  function construir(tabela) {
    const filtros = [];
    const b = {};
    b.select = () => b;
    b.order = () => b;
    b.limit = () => b;
    b.range = () => b;
    b.eq = (k, v) => { filtros.push((r) => r[k] === v); return b; };
    b.neq = (k, v) => { filtros.push((r) => r[k] !== v); return b; };
    b.in = (k, v) => { filtros.push((r) => v.includes(r[k])); return b; };
    b.gte = (k, v) => { filtros.push((r) => r[k] >= v); return b; };
    b.gt = (k, v) => { filtros.push((r) => r[k] > v); return b; };
    b.lte = (k, v) => { filtros.push((r) => r[k] <= v); return b; };
    b.lt = (k, v) => { filtros.push((r) => r[k] < v); return b; };
    b.not = (k, op, v) => {
      if (op === 'is' && v === null) filtros.push((r) => r[k] !== null && r[k] !== undefined);
      if (op === 'in') { const lista = String(v).replace(/[()]/g, '').split(','); filtros.push((r) => !lista.includes(r[k])); }
      return b;
    };
    const linhas = () => (BD[tabela] || []).filter((r) => filtros.every((f) => f(r)));
    const resposta = (dados) => (tabela === tabelaComErro
      ? { data: null, error: { message: `falha em ${tabela}` } }
      : { data: dados(), error: null });
    b.maybeSingle = () => Promise.resolve(resposta(() => linhas()[0] || null));
    b.single = b.maybeSingle;
    b.then = (ok, ko) => Promise.resolve(resposta(linhas)).then(ok, ko);
    return b;
  }
  return { from: jest.fn((t) => construir(t)) };
}

const FUTURO = new Date(Date.now() + 3600 * 1000).toISOString();
const PASSADO = new Date(Date.now() - 3600 * 1000).toISOString();
const DIA = '2027-03-10';
const AGORA = new Date('2027-03-01T10:00:00Z');

let seq = 0;
const reserva = (extra = {}) => ({
  id: `r${++seq}`, unit_id: 'u1', check_in: DIA, check_out: DIA, start_time: null, guests: 1,
  is_group_booking: false, status: 'confirmed', created_at: `2027-01-01T00:00:${String(seq).padStart(2, '0')}Z`, ...extra,
});
const retido = (extra = {}) => ({
  unit_id: 'u1', check_in: DIA, check_out: DIA, start_time: null, participants: 1,
  is_group_booking: false, status: 'held', expires_at: FUTURO, ...extra,
});
const saida = (extra = {}) => ({
  id: `d${++seq}`, unit_id: 'u1', date: DIA, start_time: '09:00:00', capacity: 10,
  status: 'open', pickup_mode: 'shared', capacity_custom: false, ...extra,
});

let sb;
beforeEach(() => {
  tabelaComErro = null;
  BD.reservations = [];
  BD.ota_reservation_holds = [];
  BD.blocked_dates = [];
  BD.departures = [];
  BD.units = [{ id: 'u1', capacity: 10, uses_departures: true }];
  sb = fakeSupabase();
});

describe('verificarLugarDia (sem horarios)', () => {
  const unit = { id: 'u1', capacity: 10 };

  it('capacidade 10 com 4 reservados aceita 6 e recusa 7', async () => {
    BD.reservations = [reserva({ guests: 4 })];
    expect(await verificarLugarDia(sb, unit, DIA, 6, false)).toBe(true);
    expect(await verificarLugarDia(sb, unit, DIA, 7, false)).toBe(false);
  });

  it('com uma reserva privada no dia recusa 1', async () => {
    BD.reservations = [reserva({ guests: 2, is_group_booking: true })];
    expect(await verificarLugarDia(sb, unit, DIA, 1, false)).toBe(false);
  });

  it('privado com 1 pessoa ja reservada e recusado', async () => {
    BD.reservations = [reserva({ guests: 1 })];
    expect(await verificarLugarDia(sb, unit, DIA, 2, true)).toBe(false);
  });

  it('privado num dia vazio cabe', async () => {
    expect(await verificarLugarDia(sb, unit, DIA, 4, true)).toBe(true);
  });

  it('so conta reservas activas da mesma unidade e do mesmo dia, e exclui a reserva pedida', async () => {
    BD.reservations = [
      reserva({ guests: 9, status: 'cancelled' }),
      reserva({ guests: 9, unit_id: 'u2' }),
      reserva({ guests: 9, check_in: '2027-03-11', check_out: '2027-03-11' }),
      reserva({ id: 'propria', guests: 9 }),
    ];
    expect(await verificarLugarDia(sb, unit, DIA, 10, false)).toBe(false);
    expect(await verificarLugarDia(sb, unit, DIA, 10, false, 'propria')).toBe(true);
    expect(await verificarLugarDia(sb, unit, DIA, 10, false, ['propria'])).toBe(true);
  });

  it('retidos da GYG validos que cobrem o dia contam (formato antigo e novo)', async () => {
    BD.ota_reservation_holds = [
      retido({ participants: 3, check_out: '2027-03-11' }), /* antigo: check_out = dia seguinte */
      retido({ participants: 2 }), /* novo: check_out = check_in */
      retido({ participants: 5, expires_at: PASSADO }), /* expirado */
      retido({ participants: 5, status: 'converted' }),
      retido({ participants: 5, check_in: '2027-03-09', check_out: '2027-03-10' }), /* acaba antes */
    ];
    expect(await verificarLugarDia(sb, unit, DIA, 5, false)).toBe(true);
    expect(await verificarLugarDia(sb, unit, DIA, 6, false)).toBe(false);
  });

  it('retido privado ocupa o dia inteiro', async () => {
    BD.ota_reservation_holds = [retido({ participants: 2, is_group_booking: true })];
    expect(await verificarLugarDia(sb, unit, DIA, 1, false)).toBe(false);
  });

  it('capacidade vazia conta 1', async () => {
    expect(await verificarLugarDia(sb, { id: 'u1', capacity: null }, DIA, 1, false)).toBe(true);
    expect(await verificarLugarDia(sb, { id: 'u1', capacity: 0 }, DIA, 2, false)).toBe(false);
    BD.reservations = [reserva({ guests: 1 })];
    expect(await verificarLugarDia(sb, { id: 'u1' }, DIA, 1, false)).toBe(false);
  });

  it('dia bloqueado nunca tem lugar', async () => {
    BD.blocked_dates = [{ unit_id: 'u1', date: DIA }];
    expect(await verificarLugarDia(sb, unit, DIA, 1, false)).toBe(false);
  });
});

describe('ocupacaoDiasEmLote', () => {
  it('soma pessoas por dia, privado conta Infinity, retidos cobrem os dias do intervalo', async () => {
    BD.reservations = [
      reserva({ guests: 4 }),
      reserva({ guests: 2, start_time: '09:00:00' }),
      reserva({ guests: 3, check_in: '2027-03-11', check_out: '2027-03-11', is_group_booking: true }),
      reserva({ guests: 1, check_in: '2027-03-11', check_out: '2027-03-11' }),
      reserva({ guests: 7, status: 'checked_out' }),
    ];
    BD.ota_reservation_holds = [
      retido({ participants: 2, check_in: '2027-03-12', check_out: '2027-03-13' }),
      retido({ participants: 1, check_in: '2027-03-09', check_out: '2027-03-09' }), /* fora do intervalo */
    ];
    const mapa = await ocupacaoDiasEmLote(sb, 'u1', DIA, '2027-03-13');
    expect(mapa).toEqual({ [DIA]: 6, '2027-03-11': Infinity, '2027-03-12': 2 });
  });
});

describe('diasLivresDoMes', () => {
  it('sem horarios: 4 de 10 ocupados fica livre para 6 e ocupado para 7', async () => {
    BD.reservations = [reserva({ guests: 4 })];
    const unit = { id: 'u1', capacity: 10 };
    const seis = await diasLivresDoMes(sb, unit, {}, { month: '2027-03', pax: 6, agora: AGORA });
    expect(seis.days[DIA]).toBe(true);
    const sete = await diasLivresDoMes(sb, unit, {}, { month: '2027-03', pax: 7, agora: AGORA });
    expect(sete.days[DIA]).toBeUndefined();
    expect(sete.days['2027-03-11']).toBe(true);
  });

  it('sem horarios, privado precisa do dia vazio', async () => {
    BD.reservations = [reserva({ guests: 1 })];
    const r = await diasLivresDoMes(sb, { id: 'u1', capacity: 10 }, {}, { month: '2027-03', pax: 2, mode: 'private', agora: AGORA });
    expect(r.days[DIA]).toBeUndefined();
    expect(r.days['2027-03-11']).toBe(true);
  });

  it('sem horarios conta os retidos da GYG e os dias bloqueados', async () => {
    BD.ota_reservation_holds = [retido({ participants: 8 })];
    BD.blocked_dates = [{ unit_id: 'u1', date: '2027-03-11' }];
    const r = await diasLivresDoMes(sb, { id: 'u1', capacity: 10 }, {}, { month: '2027-03', pax: 3, agora: AGORA });
    expect(r.days[DIA]).toBeUndefined();
    expect(r.days['2027-03-11']).toBeUndefined();
    expect(r.days['2027-03-12']).toBe(true);
  });

  it('com horarios e uma saida fechada, o dia so e livre se outro horario tiver lugar', async () => {
    const meta = { time_slots: [{ time: '09:00', capacity: 10 }, { time: '15:00', capacity: 4 }] };
    const unit = { id: 'u1', capacity: 10, uses_departures: true };
    BD.departures = [saida({ start_time: '09:00:00', status: 'closed' })];
    BD.reservations = [reserva({ guests: 4, start_time: '15:00:00' })];
    const cheio = await diasLivresDoMes(sb, unit, meta, { month: '2027-03', pax: 1, agora: AGORA });
    expect(cheio.days[DIA]).toBeUndefined();
    expect(cheio.days['2027-03-11']).toBe(true);

    BD.reservations = [reserva({ guests: 2, start_time: '15:00:00' })];
    const livre = await diasLivresDoMes(sb, unit, meta, { month: '2027-03', pax: 2, agora: AGORA });
    expect(livre.days[DIA]).toBe(true);
  });

  it('com horarios usa a capacidade da saida', async () => {
    const meta = { time_slots: [{ time: '09:00', capacity: 10 }] };
    BD.departures = [saida({ capacity: 3 })];
    const r = await diasLivresDoMes(sb, { id: 'u1', uses_departures: true }, meta, { month: '2027-03', pax: 4, agora: AGORA });
    expect(r.days[DIA]).toBeUndefined();
    expect(r.days['2027-03-11']).toBe(true);
  });

  it('actividade sem uses_departures ignora as saidas que ficaram na BD', async () => {
    const meta = { time_slots: [{ time: '09:00', capacity: 10 }] };
    BD.departures = [saida({ status: 'closed' })];
    BD.units = [{ id: 'u1', capacity: 10, uses_departures: false }];
    const comUnidade = await diasLivresDoMes(sb, { id: 'u1', uses_departures: false }, meta, { month: '2027-03', pax: 1, agora: AGORA });
    expect(comUnidade.days[DIA]).toBe(true);
    /* sem a coluna no objecto da unidade, vai ler units.uses_departures */
    const semColuna = await diasLivresDoMes(sb, { id: 'u1' }, meta, { month: '2027-03', pax: 1, agora: AGORA });
    expect(semColuna.days[DIA]).toBe(true);
  });
});

describe('listarSlotsComDisponibilidade com saidas', () => {
  const slots = [{ time: '09:00', capacity: 10 }, { time: '15:00', capacity: 8 }];

  it('saida com capacidade 6 e 2 ocupados devolve remaining 4', async () => {
    BD.departures = [saida({ capacity: 6 })];
    BD.reservations = [reserva({ guests: 2, start_time: '09:00:00' })];
    const r = await listarSlotsComDisponibilidade(sb, 'u1', DIA, slots);
    expect(r[0]).toEqual({ time: '09:00', capacity: 6, remaining: 4, privateAvailable: false, closed: false });
    expect(r[1]).toEqual({ time: '15:00', capacity: 8, remaining: 8, privateAvailable: true, closed: false });
  });

  it('saida fechada da remaining 0 e privateAvailable false', async () => {
    BD.departures = [saida({ start_time: '15:00:00', status: 'closed' })];
    const r = await listarSlotsComDisponibilidade(sb, 'u1', DIA, slots);
    expect(r[1]).toMatchObject({ time: '15:00', remaining: 0, privateAvailable: false, closed: true });
    expect(r[0]).toMatchObject({ remaining: 10, privateAvailable: true, closed: false });
  });

  it('actividade que desligou as saidas volta aos horarios', async () => {
    BD.units = [{ id: 'u1', capacity: 10, uses_departures: false }];
    BD.departures = [saida({ capacity: 2, status: 'closed' })];
    const r = await listarSlotsComDisponibilidade(sb, 'u1', DIA, slots);
    expect(r[0]).toEqual({ time: '09:00', capacity: 10, remaining: 10, privateAvailable: true, closed: false });
  });

  it('dia bloqueado fecha todos os horarios', async () => {
    BD.blocked_dates = [{ unit_id: 'u1', date: DIA }];
    const r = await listarSlotsComDisponibilidade(sb, 'u1', DIA, slots);
    expect(r.every((s) => s.remaining === 0 && s.privateAvailable === false && s.closed === true)).toBe(true);
  });
});

describe('verificarDisponibilidadeSlot com saidas', () => {
  it('usa a capacidade da saida', async () => {
    BD.departures = [saida({ capacity: 6 })];
    BD.reservations = [reserva({ guests: 2, start_time: '09:00:00' })];
    expect(await verificarDisponibilidadeSlot(sb, 'u1', DIA, '09:00', 4, 10)).toBe(true);
    expect(await verificarDisponibilidadeSlot(sb, 'u1', DIA, '09:00', 5, 10)).toBe(false);
  });

  it('saida fechada recusa, mesmo vazia e em privado', async () => {
    BD.departures = [saida({ status: 'closed' })];
    expect(await verificarDisponibilidadeSlot(sb, 'u1', DIA, '09:00', 1, 10)).toBe(false);
    expect(await verificarDisponibilidadeSlot(sb, 'u1', DIA, '09:00', 1, 10, null, true)).toBe(false);
  });

  it('privado: com saidas o grupo tem de caber na capacidade; sem saidas basta o horario vazio', async () => {
    const cabe = (pessoas) => verificarDisponibilidadeSlot(sb, 'u1', DIA, '09:00', pessoas, 10, null, true);
    expect(await cabe(10)).toBe(true);
    expect(await cabe(11)).toBe(false); /* saida ainda por criar: vale a capacidade do horario */
    BD.departures = [saida({ capacity: 12 })];
    expect(await cabe(12)).toBe(true);
    expect(await cabe(13)).toBe(false);
    BD.units = [{ id: 'u1', capacity: 10, uses_departures: false }];
    expect(await cabe(13)).toBe(true);
    BD.reservations = [reserva({ guests: 1, start_time: '09:00:00' })];
    expect(await cabe(1)).toBe(false);
  });

  it('sem saida mantem a capacidade passada', async () => {
    BD.reservations = [reserva({ guests: 2, start_time: '09:00:00' })];
    expect(await verificarDisponibilidadeSlot(sb, 'u1', DIA, '09:00', 8, 10)).toBe(true);
    expect(await verificarDisponibilidadeSlot(sb, 'u1', DIA, '09:00', 9, 10)).toBe(false);
  });
});

describe('perdeuOLugar sem horario', () => {
  it('capacidade 10, 4 antes e esta de 6 fica; esta de 7 perde', async () => {
    const antes = reserva({ guests: 4 });
    const seis = reserva({ guests: 6 });
    BD.reservations = [antes, seis];
    expect(await perdeuOLugar(sb, seis, { capacidade: 10 })).toBe(false);

    const sete = reserva({ guests: 7 });
    BD.reservations = [antes, sete];
    expect(await perdeuOLugar(sb, sete, { capacidade: 10 })).toBe(true);
  });

  it('a primeira reserva nao conta as que vieram depois', async () => {
    const primeira = reserva({ guests: 6 });
    BD.reservations = [primeira, reserva({ guests: 7 })];
    expect(await perdeuOLugar(sb, primeira, { capacidade: 10 })).toBe(false);
  });

  it('retidos da GYG contam antes', async () => {
    const esta = reserva({ guests: 6 });
    BD.reservations = [esta];
    BD.ota_reservation_holds = [retido({ participants: 5 })];
    expect(await perdeuOLugar(sb, esta, { capacidade: 10 })).toBe(true);
  });

  it('privada antes faz perder; esta privada perde se houver alguem antes', async () => {
    const privada = reserva({ guests: 2, is_group_booking: true });
    const depois = reserva({ guests: 1 });
    BD.reservations = [privada, depois];
    expect(await perdeuOLugar(sb, depois, { capacidade: 10 })).toBe(true);
    expect(await perdeuOLugar(sb, privada, { capacidade: 10 })).toBe(false);

    const normal = reserva({ guests: 1 });
    const privadaDepois = reserva({ guests: 2, is_group_booking: true });
    BD.reservations = [normal, privadaDepois];
    expect(await perdeuOLugar(sb, privadaDepois, { capacidade: 10 })).toBe(true);
  });

  it('sem capacidade mantem a regra antiga: qualquer reserva antes faz perder', async () => {
    const antes = reserva({ guests: 1 });
    const esta = reserva({ guests: 1 });
    BD.reservations = [antes, esta];
    expect(await perdeuOLugar(sb, esta, {})).toBe(true);
    expect(await perdeuOLugar(sb, esta, { capacidade: 0 })).toBe(true);
    expect(await perdeuOLugar(sb, antes, {})).toBe(false);
  });
});

/* Passeio privado sem horarios: uma reserva ou um retido, de quantas pessoas for, ocupa o dia inteiro */
describe('passeio privado sem horarios', () => {
  const privado = { id: 'u1', capacity: 10, description: JSON.stringify({ tour_type: 'privado' }) };

  it('com uma reserva por pessoa ou um retido no dia, nao cabe mais ninguem; no dia vazio cabe', async () => {
    expect(await verificarLugarDia(sb, privado, DIA, 4, false)).toBe(true);
    BD.reservations = [reserva({ id: 'r', guests: 2 })];
    expect(await verificarLugarDia(sb, privado, DIA, 1, false)).toBe(false);
    expect(await verificarLugarDia(sb, privado, DIA, 5, false, 'r')).toBe(true);
    BD.reservations = [];
    BD.ota_reservation_holds = [retido({ participants: 2 })];
    expect(await verificarLugarDia(sb, privado, DIA, 1, false)).toBe(false);
  });

  it('o calendario do mes tira o dia, em qualquer modo', async () => {
    BD.reservations = [reserva({ guests: 2 })];
    for (const mode of ['per_person', 'private']) {
      const { days } = await diasLivresDoMes(sb, privado, { tour_type: 'privado' }, { month: '2027-03', mode, agora: AGORA });
      expect(days[DIA]).toBeUndefined();
      expect(days['2027-03-11']).toBe(true);
    }
  });

  it('com horarios, ou em grupo, os lugares continuam partilhados', async () => {
    BD.reservations = [reserva({ guests: 2 })];
    const grupo = { ...privado, description: JSON.stringify({ tour_type: 'grupo' }) };
    expect(await verificarLugarDia(sb, grupo, DIA, 8, false)).toBe(true);
    BD.reservations = [reserva({ guests: 2, start_time: '09:00:00' })];
    const meta = { tour_type: 'privado', time_slots: [{ time: '09:00', capacity: 10 }] };
    const { days } = await diasLivresDoMes(sb, privado, meta, { month: '2027-03', pax: 8, agora: AGORA });
    expect(days[DIA]).toBe(true);
  });
});

/* Um erro da BD nunca pode ser lido como "ha lugar" */
describe('erros da BD', () => {
  it('perdeuOLugar e listarSlotsComDisponibilidade rejeitam com erro nas reservas', async () => {
    tabelaComErro = 'reservations';
    const falha = { message: 'falha em reservations' };
    await expect(perdeuOLugar(sb, reserva(), { capacidade: 10 })).rejects.toMatchObject(falha);
    await expect(perdeuOLugar(sb, reserva({ start_time: '09:00' }), { slotTime: '09:00', capacidade: 10 })).rejects.toMatchObject(falha);
    await expect(listarSlotsComDisponibilidade(sb, 'u1', DIA, [{ time: '09:00', capacity: 10 }])).rejects.toMatchObject(falha);
  });

  const unit = { id: 'u1', capacity: 10 };
  const meta = { time_slots: [{ time: '09:00', capacity: 10 }] };

  it.each(['reservations', 'ota_reservation_holds', 'blocked_dates'])('verificarLugarDia rejeita com erro em %s', async (tabela) => {
    tabelaComErro = tabela;
    await expect(verificarLugarDia(sb, unit, DIA, 1, false)).rejects.toMatchObject({ message: `falha em ${tabela}` });
  });

  it.each(['reservations', 'ota_reservation_holds'])('ocupacaoDiasEmLote rejeita com erro em %s', async (tabela) => {
    tabelaComErro = tabela;
    await expect(ocupacaoDiasEmLote(sb, 'u1', DIA, '2027-03-11')).rejects.toMatchObject({ message: `falha em ${tabela}` });
  });

  it.each(['reservations', 'ota_reservation_holds'])('com horarios, um erro em %s rejeita', async (tabela) => {
    tabelaComErro = tabela;
    const falha = { message: `falha em ${tabela}` };
    await expect(verificarDisponibilidadeSlot(sb, 'u1', DIA, '09:00', 1, 10)).rejects.toMatchObject(falha);
    await expect(ocupacaoSlotsEmLote(sb, 'u1', DIA, '2027-03-11')).rejects.toMatchObject(falha);
  });

  it('diasLivresDoMes rejeita com erro nos dias bloqueados', async () => {
    tabelaComErro = 'blocked_dates';
    await expect(diasLivresDoMes(sb, unit, {}, { month: '2027-03', agora: AGORA })).rejects.toMatchObject({ message: 'falha em blocked_dates' });
  });

  it('com saidas, um erro a ler units.uses_departures rejeita', async () => {
    BD.departures = [saida({ status: 'closed' })];
    tabelaComErro = 'units';
    await expect(verificarDisponibilidadeSlot(sb, 'u1', DIA, '09:00', 1, 10)).rejects.toMatchObject({ message: 'falha em units' });
    await expect(diasLivresDoMes(sb, { id: 'u1' }, meta, { month: '2027-03', agora: AGORA })).rejects.toMatchObject({ message: 'falha em units' });
  });
});

/* Pagamento tardio: o lugar da reserva expirada ainda existe? */
describe('lugarAindaLivre sem horarios', () => {
  const unidade = (tipo) => [{ id: 'u1', capacity: 10, uses_departures: false, description: '{}', operators: { operator_type: tipo } }];
  const minha = (extra = {}) => reserva({ id: 'minha', guests: 6, ...extra });

  beforeEach(() => { BD.units = unidade('activity'); });

  it('a segunda familia do dia ainda tem lugar, sem contar a propria reserva', async () => {
    const r = minha();
    BD.reservations = [reserva({ guests: 4 }), r];
    expect(await lugarAindaLivre(sb, r, AGORA)).toBe(true);
  });

  it('dia cheio: ja nao ha lugar', async () => {
    const r = minha({ status: 'cancelled' });
    BD.reservations = [reserva({ guests: 5 }), r];
    expect(await lugarAindaLivre(sb, r, AGORA)).toBe(false);
  });

  it('reserva privada precisa do dia vazio', async () => {
    const r = minha({ guests: 2, is_group_booking: true });
    BD.reservations = [reserva({ guests: 1 })];
    expect(await lugarAindaLivre(sb, r, AGORA)).toBe(false);
    BD.reservations = [];
    expect(await lugarAindaLivre(sb, r, AGORA)).toBe(true);
  });

  it.each(['hotel', 'rentacar'])('%s mantem uma reserva por periodo', async (tipo) => {
    BD.units = unidade(tipo);
    const r = minha({ guests: 1, check_out: '2027-03-12' });
    BD.reservations = [reserva({ guests: 1, check_out: '2027-03-12' })];
    expect(await lugarAindaLivre(sb, r, AGORA)).toBe(false);
    BD.reservations = [];
    expect(await lugarAindaLivre(sb, r, AGORA)).toBe(true);
  });

  it('erro a ler a unidade rejeita', async () => {
    tabelaComErro = 'units';
    await expect(lugarAindaLivre(sb, minha(), AGORA)).rejects.toMatchObject({ message: 'falha em units' });
  });
});
