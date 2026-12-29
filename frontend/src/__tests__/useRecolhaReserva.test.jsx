/* O que a coluna de reserva publica mostra entre uma resposta e a escolha seguinte. O resto do
   comportamento esta em ReservaActividade.test.jsx. */
import { describe, expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import useRecolhaReserva from '../hooks/useRecolhaReserva';

const local = (id) => ({ pickup_point_id: id, name: id, pickup_time: '08:30', price: 0, remaining: null });
const COTACAO = { total: 90, error: null, pickupPedido: '' };

describe('useRecolhaReserva', () => {
  it('a escolha feita pela pagina que ja nao serve sai sem dizer que o local deixou de estar disponivel', async () => {
    const listas = { '2027-01-14': [local('a')], '2027-01-15': [local('b'), local('c')] };
    const pedir = async (_, { date }) => listas[date];
    const vistos = [];
    const { result, rerender } = renderHook(({ date }) => {
      const r = useRecolhaReserva({
        unitId: 'u1', pedido: { date }, pessoas: 2, pontoEncontro: '', cotacao: COTACAO, aCotar: false, repetirCotacao: () => {}, pedir,
      });
      vistos.push(r.indisponivel);
      return r;
    }, { initialProps: { date: '2027-01-14' } });
    await waitFor(() => expect(result.current.local?.pickup_point_id).toBe('a'));
    rerender({ date: '2027-01-15' });
    await waitFor(() => expect(result.current.locais).toHaveLength(2));
    await waitFor(() => expect(result.current.escolhido).toBeNull());
    expect(vistos).not.toContain(true);
    expect(result.current.pronta).toBe(false);
  });
});
