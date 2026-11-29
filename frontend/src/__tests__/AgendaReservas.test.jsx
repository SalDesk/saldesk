import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import AgendaReservas from '../components/dashboard/AgendaReservas';
import useUiStore from '../store/uiStore';
import { eurosDecimais } from '../pages/reservations/shared';

vi.mock('../components/reservations/ReservationDetailModal', () => ({
  default: ({ reservationId, open }) => (open ? <div>{`modal:${reservationId}`}</div> : null),
}));

const UNIDADES = [{ id: 'q1', name: 'Quarto Azul' }, { id: 'q2', name: 'Suite Mar' }];
const RESERVAS = [
  { id: 'r1', unit_id: 'q1', status: 'checked_in', customer_name: 'Ana Silva', customer_country: 'PT', guests: 2, check_in: '2026-11-27', check_out: '2026-11-29', total_price: 300, amount_paid: 300 },
  { id: 'r2', unit_id: 'q2', status: 'pending', customer_name: 'Hans Meyer', customer_country: 'DE', guests: 3, check_in: '2026-11-29', check_out: '2026-12-01', total_price: 200, amount_paid: 80 },
];
const EVENTOS = [
  { id: 'chegada|r2', tipo: 'chegada', inicio: '14:00', inicioMin: 840, titulo: 'Chegada · Hans Meyer', detalhe: 'Suite Mar · 3 pessoa(s)', pendentes: 1 },
  { id: 'partida|r1', tipo: 'partida', inicio: '11:00', inicioMin: 660, titulo: 'Partida · Ana Silva', detalhe: 'Quarto Azul · 2 pessoa(s)', pendentes: 0 },
];

function montar(extra = {}) {
  render(<AgendaReservas eventos={EVENTOS} reservas={RESERVAS} unidades={UNIDADES} vazio={<p>Sem nada</p>} {...extra} />);
}
const linhas = () => screen.getAllByRole('button', { name: /Partida|Chegada/ }).filter((b) => b.hasAttribute('aria-pressed'));

beforeEach(() => { useUiStore.setState({ lang: 'pt' }); });
afterEach(() => { cleanup(); });

describe('AgendaReservas', () => {
  it('ordena por hora, escolhe a primeira e mostra as pilulas', () => {
    montar();
    const b = linhas();
    expect(b).toHaveLength(2);
    expect(b[0]).toHaveTextContent('11:00');
    expect(b[0]).toHaveAttribute('aria-pressed', 'true');
    expect(b[0]).toHaveTextContent('Partida');
    expect(b[1]).toHaveTextContent('14:00');
    expect(b[1]).toHaveTextContent('Por confirmar');
    expect(screen.getByText('1 chegadas · 1 partidas')).toBeInTheDocument();
  });

  it('sem hospedes, o detalhe mostra 1 como a linha da agenda', () => {
    const sem = RESERVAS.map((r) => (r.id === 'r2' ? { ...r, guests: undefined } : r));
    montar({ reservas: sem });
    fireEvent.click(linhas()[1]);
    const painel = screen.getByRole('complementary', { name: 'Detalhe da reserva' });
    const pessoas = within(painel).getByText('Pessoas').nextElementSibling;
    expect(pessoas).toHaveTextContent(/^1$/);
  });

  it('clicar noutra linha mostra o detalhe da reserva', () => {
    montar();
    fireEvent.click(linhas()[1]);
    const painel = screen.getByRole('complementary', { name: 'Detalhe da reserva' });
    expect(within(painel).getByText('Hans Meyer')).toBeInTheDocument();
    expect(within(painel).getByText('Alemanha')).toBeInTheDocument();
    expect(within(painel).getByText('Suite Mar')).toBeInTheDocument();
    expect(within(painel).getByText('2')).toBeInTheDocument();
    expect(within(painel).getByText(eurosDecimais(120))).toBeInTheDocument();
  });

  it('Abrir reserva abre o modal com o id da reserva escolhida', () => {
    montar();
    fireEvent.click(linhas()[1]);
    expect(screen.queryByText('modal:r2')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir reserva' }));
    expect(screen.getByText('modal:r2')).toBeInTheDocument();
  });

  it('sem a reserva nao ha botao Abrir reserva', () => {
    montar({ reservas: [] });
    expect(screen.queryByRole('button', { name: 'Abrir reserva' })).toBeNull();
    const painel = screen.getByRole('complementary', { name: 'Detalhe da reserva' });
    expect(within(painel).getByText('Partida · Ana Silva')).toBeInTheDocument();
  });

  it('erro substitui a lista e sem eventos mostra o vazio', () => {
    montar({ erro: 'Falhou' });
    expect(screen.getByText('Falhou')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /Partida|Chegada/ })).toHaveLength(0);
    cleanup();
    montar({ eventos: [] });
    expect(screen.getByText('Sem nada')).toBeInTheDocument();
  });

  it('cada linha tem o token min-h-11', () => {
    montar();
    linhas().forEach((b) => expect(b.className.split(/\s+/)).toContain('min-h-11'));
  });

  it('em ingles mostra Open booking e Germany', () => {
    useUiStore.setState({ lang: 'en' });
    montar();
    fireEvent.click(linhas()[1]);
    expect(screen.getByRole('button', { name: 'Open booking' })).toBeInTheDocument();
    expect(screen.getByText('Germany')).toBeInTheDocument();
  });
});
