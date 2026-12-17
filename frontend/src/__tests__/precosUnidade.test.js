import { describe, expect, it } from 'vitest';
import { descontoPorDuracao, escalaoDoGrupo } from '../utils/precosUnidade';

/* Os mesmos casos do servidor (backend/src/__tests__/servicosCanais.test.js): o preco mostrado e o cobrado */
describe('descontoPorDuracao', () => {
  it.each([
    [{ discount_week: 10, discount_month: 20 }, 6, 0],
    [{ discount_week: 10, discount_month: 20 }, 7, 10],
    [{ discount_week: 10, discount_month: 20 }, 30, 20],
    [{ discount_week: 10 }, 30, 10],
    [{ discount_week: 150 }, 7, 0],
    [{}, 30, 0],
    [null, 30, 0],
  ])('%j com %i dias: %i%%', (meta, dias, esperado) => {
    expect(descontoPorDuracao(meta, dias)).toBe(esperado);
  });
});

describe('escalaoDoGrupo', () => {
  it('escaloes sobrepostos: ganha o de menor maximo que cobre o grupo', () => {
    const tiers = [{ pax_min: 1, pax_max: 4, price: 20 }, { pax_min: 1, pax_max: 6, price: 30 }, { pax_min: 1, pax_max: 5, price: 25 }];
    expect([1, 4, 5, 6].map((n) => escalaoDoGrupo(tiers, n).price)).toEqual([20, 20, 25, 30]);
    expect(escalaoDoGrupo(tiers, 7)).toBeUndefined();
    expect(escalaoDoGrupo(undefined, 1)).toBeUndefined();
  });
});
