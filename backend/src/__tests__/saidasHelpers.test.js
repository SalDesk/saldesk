const { horaRecolha, precoPickup, capacidadeEfectiva, erroDeLugar } = require('../helpers/saidas');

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
