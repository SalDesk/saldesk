/* Coluna do local de recolha e do hotel na lista de participantes */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, cleanup } from '@testing-library/react';
import ManifestoModal from '../pages/reservations/ManifestoModal';
import useUiStore from '../store/uiStore';

const DIA = '2027-03-10';
const HOTEL = { notes_guest: JSON.stringify({ hotel: 'Hotel Morabeza', room: '12' }) };
const RECOLHA = { pickup_name: 'Hotel A', pickup_time: '08:30:00' };

function linhas(reservas) {
  const reservations = reservas.map((r, i) => ({
    id: `r${i}`, unit_id: 't1', status: 'confirmed', check_in: DIA, guests: 2, customer_name: `Cliente ${i}`, total_price: 80, ...r,
  }));
  render(<ManifestoModal open onClose={vi.fn()} reservations={reservations} units={[{ id: 't1', name: 'Volta à ilha' }]} tourIdInicial="t1" dataInicial={DIA} />);
  return within(screen.getByRole('table')).getAllByRole('row').slice(1, -1).map((l) => within(l).getAllByRole('cell'));
}
const coluna = (r) => linhas([r])[0][3];

describe('ManifestoModal: local de recolha e hotel', () => {
  beforeEach(() => useUiStore.setState({ lang: 'pt' }));
  afterEach(() => cleanup());

  it('com recolha mostra o local e a hora', () => {
    expect(coluna(RECOLHA)).toHaveTextContent(/^Hotel A · 08:30$/);
  });

  it('recolha depois da hora da saida: diz que e na vespera, com o dia', () => {
    expect(coluna({ ...RECOLHA, start_time: '05:00:00', pickup_time: '23:00:00' })).toHaveTextContent(/^Hotel A · 23:00 na véspera \(9 de março\)$/);
  });

  it('dados do cliente que nao sao texto nem numero sao ignorados, sem partir a lista', () => {
    const celulas = coluna({ notes_guest: JSON.stringify({ hotel: { nome: 'X' }, room: ['1'], special_requirements: { a: 1 } }) }).closest('tr').querySelectorAll('td');
    expect(celulas[3]).toHaveTextContent(/^—$/);
    expect(celulas[5]).toHaveTextContent(/^—$/);
    cleanup();
    expect(coluna({ notes_guest: JSON.stringify({ hotel: 'Hotel B', room: 12 }) })).toHaveTextContent(/^Hotel B — 12$/);
  });

  it('sem hora gravada mostra so o local', () => {
    expect(coluna({ ...RECOLHA, pickup_time: null })).toHaveTextContent(/^Hotel A$/);
  });

  it('com recolha e hotel, o hotel e o quarto vao por baixo, em texto mais pequeno', () => {
    const celula = coluna({ ...RECOLHA, ...HOTEL });
    const [recolha, hotel] = celula.querySelectorAll('p');
    expect(recolha).toHaveTextContent(/^Hotel A · 08:30$/);
    expect(hotel).toHaveTextContent(/^Hotel Morabeza — 12$/);
    expect(celula).toHaveClass('text-xs');
    expect(hotel).toHaveClass('text-[11px]');
  });

  it('sem recolha fica como estava: hotel e quarto, ou um traco', () => {
    const [comHotel, semNada] = linhas([HOTEL, {}]);
    expect(comHotel[3]).toHaveTextContent(/^Hotel Morabeza — 12$/);
    expect(semNada[3]).toHaveTextContent(/^—$/);
  });

  it.each([
    ['pedido especial', JSON.stringify({ hotel: 'Hotel Morabeza', special_requirements: 'Vegetariana' }), 'Vegetariana'],
    ['hotel sem pedido (venda na praia)', JSON.stringify({ phone: '', hotel: 'Hotel Morabeza', room: '12', special_requirements: '' }), '—'],
    ['texto simples de uma reserva antiga', 'Chega tarde, 2 cadeirinhas', 'Chega tarde, 2 cadeirinhas'],
    ['texto simples que e um numero', '12', '12'],
    ['JSON sem dados', 'null', '—'],
    ['sem notas', null, '—'],
  ])('requisitos especiais: %s', (_n, notes_guest, esperado) => {
    expect(linhas([{ notes_guest }])[0][5].textContent).toBe(esperado);
  });

  it('ao imprimir sai a folha com o resumo e a tabela, sem os filtros nem o botao', () => {
    linhas([RECOLHA]);
    const folha = screen.getByRole('table').closest('.folha-impressao');
    expect(folha).toHaveTextContent('Volta à ilha · 10/03/2027');
    expect(folha.querySelector('select, input')).toBeNull();
    expect(within(folha).getByRole('button', { name: 'Exportar PDF' })).toHaveClass('print:hidden');
  });

  it('a ordem continua a ser pelo nome do cliente', () => {
    const nomes = linhas([
      { customer_name: 'Zeca', ...RECOLHA, pickup_time: '07:00:00' }, { customer_name: 'Ana', ...RECOLHA }, { customer_name: 'Maria' },
    ]).map((c) => c[1].textContent);
    expect(nomes).toEqual(['Ana', 'Maria', 'Zeca']);
  });

  it.each([
    ['pt', 'Local de recolha / Hotel'], ['en', 'Pickup point / Hotel'], ['de', 'Abholort / Hotel'], ['nl', 'Ophaalpunt / Hotel'],
  ])('titulo da coluna em %s', (lang, titulo) => {
    useUiStore.setState({ lang });
    linhas([RECOLHA]);
    expect(screen.getByRole('columnheader', { name: titulo })).toBeInTheDocument();
  });
});
