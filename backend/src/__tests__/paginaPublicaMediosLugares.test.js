/* Pagina publica, problemas medios (verificacao de 2026-12-08): regras de lugares.
   - Os lugares retidos pela GetYourGuide (ota_reservation_holds 'held', por expirar) contam nas
     vagas da reserva publica, como ja contavam na propria GYG.
   - Corrida pelo ultimo lugar: depois de gravar, a reserva confirma que ficou com o lugar; se
     outra gravada antes ja o ocupou, perde (perdeuOLugar). */
const {
  verificarDisponibilidadeSlot, listarSlotsComDisponibilidade, verificarDisponibilidade, perdeuOLugar,
} = require('../helpers/bookingHelpers');
const { hojeCaboVerde } = require('../helpers/pedidoAvaliacao');

function dia(offset) {
  const d = new Date(`${hojeCaboVerde()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
const D = dia(3);
const FUTURO = new Date(Date.now() + 3600000).toISOString();
const PASSADO = new Date(Date.now() - 3600000).toISOString();

/* Base de dados falsa: aplica os filtros em JS sobre as linhas de cada tabela */
function bdFalsa(tabelas) {
  return {
    from(t) {
      const f = [];
      const b = {
        select: () => b, order: () => b, limit: () => b, range: () => b,
        eq: (k, v) => { f.push((r) => r[k] === v); return b; },
        neq: (k, v) => { f.push((r) => r[k] !== v); return b; },
        in: (k, vs) => { f.push((r) => vs.includes(r[k])); return b; },
        gt: (k, v) => { f.push((r) => r[k] > v); return b; },
        gte: (k, v) => { f.push((r) => r[k] >= v); return b; },
        lt: (k, v) => { f.push((r) => r[k] < v); return b; },
        lte: (k, v) => { f.push((r) => r[k] <= v); return b; },
        not: (k, op, v) => {
          if (op === 'is') f.push((r) => r[k] !== null && r[k] !== undefined);
          else if (op === 'in') { const ids = String(v).replace(/[()]/g, '').split(','); f.push((r) => !ids.includes(r[k])); }
          return b;
        },
        then: (ok, ko) => Promise.resolve({ data: (tabelas[t] || []).filter((r) => f.every((fn) => fn(r))), error: null }).then(ok, ko),
      };
      return b;
    },
  };
}

const reserva = (extra) => ({
  unit_id: 'u1', check_in: D, check_out: D, start_time: '10:00:00', guests: 1, status: 'confirmed',
  is_group_booking: false, created_at: '2026-12-08T10:00:00.000Z', ...extra,
});
const hold = (extra) => ({
  unit_id: 'u1', check_in: D, check_out: D, start_time: '10:00:00', participants: 2, status: 'held',
  is_group_booking: false, expires_at: FUTURO, ...extra,
});

describe('lugares retidos pela GetYourGuide contam na reserva publica', () => {
  it('horario: 3 reservados + 2 retidos pela GYG numa lotacao de 6 so deixam 1 lugar', async () => {
    const bd = bdFalsa({ reservations: [reserva({ id: 'a', guests: 3 })], ota_reservation_holds: [hold()] });
    expect(await verificarDisponibilidadeSlot(bd, 'u1', D, '10:00', 2, 6)).toBe(false);
    expect(await verificarDisponibilidadeSlot(bd, 'u1', D, '10:00', 1, 6)).toBe(true);
    const [slot] = await listarSlotsComDisponibilidade(bd, 'u1', D, [{ time: '10:00', capacity: 6 }]);
    expect(slot.remaining).toBe(1);
  });

  it('horario: retido expirado, ja convertido ou de outro horario nao conta', async () => {
    const bd = bdFalsa({
      reservations: [reserva({ id: 'a', guests: 3 })],
      ota_reservation_holds: [hold({ expires_at: PASSADO }), hold({ status: 'booked' }), hold({ start_time: '15:00:00' })],
    });
    expect(await verificarDisponibilidadeSlot(bd, 'u1', D, '10:00', 3, 6)).toBe(true);
  });

  it('horario: retido de grupo (privado) ocupa o horario inteiro', async () => {
    const bd = bdFalsa({ reservations: [], ota_reservation_holds: [hold({ is_group_booking: true, participants: 1 })] });
    expect(await verificarDisponibilidadeSlot(bd, 'u1', D, '10:00', 1, 6)).toBe(false);
    const [slot] = await listarSlotsComDisponibilidade(bd, 'u1', D, [{ time: '10:00', capacity: 6 }]);
    expect(slot).toMatchObject({ remaining: 0, privateAvailable: false });
  });

  it('dia inteiro: com comHolds o retido da GYG ocupa o dia; sem a opcao (caminho da propria GYG) nao', async () => {
    const bd = bdFalsa({ reservations: [], blocked_dates: [], ota_reservation_holds: [hold({ start_time: null })] });
    expect(await verificarDisponibilidade(bd, 'u1', D, D, null, { comHolds: true })).toBe(false);
    expect(await verificarDisponibilidade(bd, 'u1', D, D)).toBe(true);
    expect(await verificarDisponibilidade(bd, 'u1', dia(4), dia(4), null, { comHolds: true })).toBe(true);
  });
});

describe('perdeuOLugar: corrida pelo ultimo lugar', () => {
  const capacidade = 4;
  it('horario: a reserva gravada depois perde se ja nao cabe', async () => {
    const bd = bdFalsa({
      reservations: [
        reserva({ id: 'a', guests: 3, created_at: '2026-12-08T10:00:00.000Z' }),
        reserva({ id: 'b', guests: 2, created_at: '2026-12-08T10:00:00.500Z' }),
      ],
      ota_reservation_holds: [],
    });
    const b = { id: 'b', unit_id: 'u1', check_in: D, guests: 2, is_group_booking: false };
    const a = { id: 'a', unit_id: 'u1', check_in: D, guests: 3, is_group_booking: false };
    expect(await perdeuOLugar(bd, b, { slotTime: '10:00', capacidade })).toBe(true);
    expect(await perdeuOLugar(bd, a, { slotTime: '10:00', capacidade })).toBe(false);
  });

  it('horario: no mesmo instante desempata pelo id (sempre a mesma ordem para as duas)', async () => {
    const t = '2026-12-08T10:00:00.000Z';
    const bd = bdFalsa({
      reservations: [reserva({ id: 'b', guests: 3, created_at: t }), reserva({ id: 'a', guests: 3, created_at: t })],
      ota_reservation_holds: [],
    });
    expect(await perdeuOLugar(bd, { id: 'a', unit_id: 'u1', check_in: D, guests: 3 }, { slotTime: '10:00', capacidade })).toBe(false);
    expect(await perdeuOLugar(bd, { id: 'b', unit_id: 'u1', check_in: D, guests: 3 }, { slotTime: '10:00', capacidade })).toBe(true);
  });

  it('horario: cabendo as duas, nenhuma perde; retidos da GYG contam antes', async () => {
    const bd = bdFalsa({
      reservations: [reserva({ id: 'a', guests: 1 }), reserva({ id: 'b', guests: 1, created_at: '2026-12-08T10:00:01.000Z' })],
      ota_reservation_holds: [],
    });
    expect(await perdeuOLugar(bd, { id: 'b', unit_id: 'u1', check_in: D, guests: 1 }, { slotTime: '10:00', capacidade })).toBe(false);
    const comHold = bdFalsa({
      reservations: [reserva({ id: 'b', guests: 2 })],
      ota_reservation_holds: [hold({ participants: 3 })],
    });
    expect(await perdeuOLugar(comHold, { id: 'b', unit_id: 'u1', check_in: D, guests: 2 }, { slotTime: '10:00', capacidade })).toBe(true);
  });

  it('horario: uma reserva privada so fica se nao houver ninguem antes; depois dela ninguem cabe', async () => {
    const bd = bdFalsa({
      reservations: [
        reserva({ id: 'a', guests: 1 }),
        reserva({ id: 'g', guests: 2, is_group_booking: true, created_at: '2026-12-08T10:00:01.000Z' }),
      ],
      ota_reservation_holds: [],
    });
    expect(await perdeuOLugar(bd, { id: 'g', unit_id: 'u1', check_in: D, guests: 2, is_group_booking: true }, { slotTime: '10:00', capacidade })).toBe(true);
    const grupoPrimeiro = bdFalsa({
      reservations: [
        reserva({ id: 'g', guests: 2, is_group_booking: true }),
        reserva({ id: 'a', guests: 1, created_at: '2026-12-08T10:00:01.000Z' }),
      ],
      ota_reservation_holds: [],
    });
    expect(await perdeuOLugar(grupoPrimeiro, { id: 'a', unit_id: 'u1', check_in: D, guests: 1 }, { slotTime: '10:00', capacidade })).toBe(true);
  });

  it('dia inteiro (actividade sem horarios): perde quem foi gravado depois de outra reserva no mesmo dia', async () => {
    const bd = bdFalsa({
      reservations: [
        reserva({ id: 'a', start_time: null }),
        reserva({ id: 'b', start_time: null, created_at: '2026-12-08T10:00:01.000Z' }),
      ],
      ota_reservation_holds: [],
    });
    expect(await perdeuOLugar(bd, { id: 'b', unit_id: 'u1', check_in: D }, {})).toBe(true);
    expect(await perdeuOLugar(bd, { id: 'a', unit_id: 'u1', check_in: D }, {})).toBe(false);
  });

  it('dia inteiro: um retido da GYG nesse dia tambem ganha', async () => {
    const bd = bdFalsa({
      reservations: [reserva({ id: 'a', start_time: null })],
      ota_reservation_holds: [hold({ start_time: null })],
    });
    expect(await perdeuOLugar(bd, { id: 'a', unit_id: 'u1', check_in: D }, {})).toBe(true);
  });
});
