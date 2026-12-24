const { horaRecolha, precoPickup, capacidadeEfectiva, erroDeLugar, resolverPickup, basePickup } = require('../helpers/saidas');

describe('saidas: funcoes puras', () => {
  test('horaRecolha subtrai minutos e da a volta a meia-noite', () => {
    expect(horaRecolha('09:00', 30)).toBe('08:30');
    expect(horaRecolha('00:15', 30)).toBe('23:45');
    expect(horaRecolha('09:00:00', 0)).toBe('09:00');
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
    expect(erroDeLugar({ message: 'CAPACITY_BELOW_BOOKED' }).code).toBe('CAPACITY_BELOW_BOOKED');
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
