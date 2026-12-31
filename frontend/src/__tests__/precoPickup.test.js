import { describe, expect, it } from 'vitest';
import { precoPickup } from '../utils/precoPickup';

/* Os mesmos casos de backend/src/__tests__/saidasHelpers.test.js (precoPickup), para as duas contas nao se
   afastarem. La a base vem de basePickup; aqui vem ja decidida pelo servidor em price_basis. */
describe('precoPickup: a mesma conta do servidor', () => {
  it('por pessoa multiplica pelas pessoas; por viatura pelas viaturas, no minimo uma', () => {
    expect(precoPickup({ price: 5, price_basis: 'person' }, { pessoas: 3 })).toBe(15);
    expect(precoPickup({ price: 20, price_basis: 'vehicle' }, { pessoas: 6, viaturas: 2 })).toBe(40);
    expect(precoPickup({ price: 20, price_basis: 'vehicle' }, { pessoas: 6 })).toBe(20);
    expect(precoPickup({ price: 3.333, price_basis: 'person' }, { pessoas: 3 })).toBe(10);
  });

  it('por pessoa ignora as viaturas da reserva, como no servidor', () => {
    expect(precoPickup({ price: 5, price_basis: 'person' }, { pessoas: 3, viaturas: 2 })).toBe(15);
  });

  it('arredonda aos centimos pela mesma formula', () => {
    expect(precoPickup({ price: 1.005, price_basis: 'person' }, { pessoas: 1 })).toBe(1.01);
  });

  it('sem local, sem preco ou sem pessoas da zero', () => {
    expect(precoPickup(null, { pessoas: 3 })).toBe(0);
    expect(precoPickup({ price: 0, price_basis: 'vehicle' }, { viaturas: 2 })).toBe(0);
    expect(precoPickup({ price: 5, price_basis: 'person' })).toBe(0);
  });
});
