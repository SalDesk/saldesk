const { horaRecolha, diaDaRecolha, saidasEmLote, precoPickup, capacidadeEfectiva, erroDeLugar, resolverPickup, basePickup } = require('../helpers/saidas');
const { criarBd } = require('./apoio/bdMemoria');

describe('saidas: funcoes puras', () => {
  test('horaRecolha subtrai minutos e da a volta a meia-noite', () => {
    expect(horaRecolha('09:00', 30)).toBe('08:30');
    expect(horaRecolha('00:15', 30)).toBe('23:45');
    expect(horaRecolha('09:00:00', 0)).toBe('09:00');
  });

  test('diaDaRecolha: hora de recolha depois da hora da saida quer dizer na vespera', () => {
    expect(diaDaRecolha('2027-03-10', '23:45:00', '00:15')).toBe('2027-03-09');
    expect(diaDaRecolha('2027-03-01', '23:45', '00:15:00')).toBe('2027-02-28');
    expect(diaDaRecolha('2027-03-10', '08:30:00', '09:00')).toBe('2027-03-10');
    expect(diaDaRecolha('2027-03-10', '09:00', '09:00:00')).toBe('2027-03-10'); // zero minutos antes
    expect(diaDaRecolha('2027-03-10', null, '09:00')).toBe('2027-03-10');
    expect(diaDaRecolha('2027-03-10', '08:30', null)).toBe('2027-03-10');
  });

  test('precoPickup: grupo por pessoa, privado por viatura', () => {
    expect(precoPickup({ price: 5 }, { pessoas: 3, privado: false })).toBe(15);
    expect(precoPickup({ price: 20 }, { pessoas: 6, privado: true, viaturas: 2 })).toBe(40);
    expect(precoPickup({ price: 20 }, { pessoas: 6, privado: true })).toBe(20);
    expect(precoPickup({ price: 3.333 }, { pessoas: 3, privado: false })).toBe(10);
  });

  test('basePickup: por viatura em privado ou com opcao por veiculo, senao por pessoa', () => {
    expect(basePickup({ mode: 'private', vehicles: null })).toBe('vehicle');
    expect(basePickup({ mode: 'per_person', vehicles: 2 })).toBe('vehicle');
    expect(basePickup({ mode: 'per_person', vehicles: null })).toBe('person');
    expect(basePickup({ mode: 'per_person' })).toBe('person');
  });

  test('capacidadeEfectiva usa a saida quando existe', () => {
    expect(capacidadeEfectiva({ capacity: 10 })).toEqual({ capacity: 10, closed: false });
    expect(capacidadeEfectiva({ capacity: 10 }, { capacity: 6, status: 'closed' }))
      .toEqual({ capacity: 6, closed: true });
    expect(capacidadeEfectiva({ capacity: 10 }, { capacity: 6, status: 'cancelled' }).closed).toBe(true);
    expect(capacidadeEfectiva({ capacity: 10 }, { capacity: 6, status: 'open' }).closed).toBe(false);
  });

  test('erroDeLugar reconhece os erros da BD', () => {
    expect(erroDeLugar({ message: 'DEPARTURE_FULL' }).code).toBe('DEPARTURE_FULL');
    expect(erroDeLugar({ message: 'raise: PICKUP_FULL ctx' }).status).toBe(409);
    expect(erroDeLugar({ message: 'CAPACITY_BELOW_BOOKED' })).toEqual({
      status: 409, code: 'CAPACITY_BELOW_BOOKED',
      error: 'Os lugares não podem ficar abaixo dos que já estão reservados.', message_en: 'Places cannot go below those already booked.',
    });
    expect(erroDeLugar({ message: 'x' })).toBeNull();
    expect(erroDeLugar(null)).toBeNull();
  });
});

describe('resolverPickup', () => {
  function bd(linhas) {
    const b = { select: () => b, eq: () => b, then: (ok, ko) => Promise.resolve({ data: linhas, error: null }).then(ok, ko) };
    return { from: () => b };
  }
  const LINHA = { pickup_point_id: 'p1', minutes_before: 30, price: '5.00', quota: null, pickup_points: { name_pt: 'Hotel A', active: true } };
  const unit = { id: 'u1', operator_id: 'op1' };

  test('sem hora de inicio a hora de recolha fica a null', async () => {
    const { pickup } = await resolverPickup(bd([LINHA]), unit, {}, { pickupPointId: 'p1', pessoas: 2 });
    expect(pickup).toEqual({ pickup_point_id: 'p1', pickup_name: 'Hotel A', pickup_time: null, pickup_price: 5, pickup_total: 10 });
  });

  test('com hora de inicio subtrai os minutos', async () => {
    const { pickup } = await resolverPickup(bd([LINHA]), unit, {}, { pickupPointId: 'p1', startTime: '09:00', pessoas: 2 });
    expect(pickup.pickup_time).toBe('08:30');
  });
});

describe('saidasEmLote', () => {
  test('le todas as saidas do intervalo, tambem depois das primeiras 1000', async () => {
    const bd = criarBd();
    const dia = (i) => new Date(Date.UTC(2027, 0, 1 + Math.floor(i / 24))).toISOString().slice(0, 10);
    const departures = Array.from({ length: 1056 }, (_, i) => ({
      id: `d${String(i).padStart(4, '0')}`, unit_id: 'u1', date: dia(i), start_time: `${String(i % 24).padStart(2, '0')}:00:00`,
      capacity: 5, status: i === 1055 ? 'closed' : 'open', pickup_mode: 'shared', capacity_custom: false,
    }));
    bd.repor({ departures });
    const mapa = await saidasEmLote(bd.supabaseAdmin, 'u1', '2027-01-01', '2027-12-31');
    expect(Object.values(mapa).reduce((n, d) => n + Object.keys(d).length, 0)).toBe(1056);
    expect(mapa[dia(1055)]['23:00'].status).toBe('closed');
  });
});
