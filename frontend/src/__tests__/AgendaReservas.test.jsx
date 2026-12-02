import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import AgendaReservas from '../components/dashboard/AgendaReservas';
import useUiStore from '../store/uiStore';
import { eurosDecimais } from '../pages/reservations/shared';
import { eventosRestaurante } from '../pages/dashboard/agendaTipos';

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

describe('AgendaReservas rentacar', () => {
  const VIATURAS = [
    { id: 'v1', name: 'Carro 1', description: JSON.stringify({ brand: 'Toyota', model: 'Yaris', plate: 'AB-12-CD' }) },
    { id: 'v2', name: 'Carro Sem Meta', description: '' },
  ];
  const ALUGUERES = [
    { id: 'a1', unit_id: 'v1', status: 'checked_in', customer_name: 'Rui Costa', customer_country: 'PT', guests: 2, check_in: '2026-11-29', check_out: '2026-12-02', total_price: 300, amount_paid: 100, driver_included: true },
    { id: 'a2', unit_id: 'v2', status: 'confirmed', customer_name: 'Eva Lind', customer_country: 'DE', guests: 1, check_in: '2026-12-02', check_out: '2026-12-04', total_price: 100, amount_paid: 100, driver_included: false },
    { id: 'a3', unit_id: 'v2', status: 'pending', customer_name: 'Zoe Ray', customer_country: 'DE', guests: 1, check_in: '2026-12-02', check_out: '2026-12-03', total_price: 50, amount_paid: 0 },
  ];
  const EV = [
    { id: 'devolucao|a1', tipo: 'devolucao', inicio: null, inicioMin: null, titulo: 'Devolucao · Rui Costa', detalhe: 'Toyota Yaris', pendentes: 1 },
    { id: 'levantamento|a2', tipo: 'levantamento', inicio: '09:30', inicioMin: 570, titulo: 'Levantamento · Eva Lind', detalhe: 'Carro Sem Meta', pendentes: 0 },
  ];
  const montarR = (extra = {}) => render(<AgendaReservas tipo="rentacar" eventos={EV} reservas={ALUGUERES} unidades={VIATURAS} vazio={<p>Sem nada</p>} {...extra} />);
  const linhasR = () => screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'));

  it('a levantamento com hora lista primeiro e a devolucao sem hora no fim com traco', () => {
    montarR();
    const b = linhasR();
    expect(b[0]).toHaveTextContent('09:30');
    expect(b[1]).toHaveTextContent('—');
    expect(b[1]).toHaveTextContent('Devolucao');
  });

  it('as pilulas mostram Levantamento, Devolução e Por confirmar', () => {
    montarR();
    expect(linhasR()[0]).toHaveTextContent('Levantamento');
    expect(linhasR()[1]).toHaveTextContent('Devolução');
    cleanup();
    montarR({ eventos: [{ id: 'levantamento|a3', tipo: 'levantamento', inicio: '10:00', inicioMin: 600, titulo: 'Levantamento · Zoe Ray', detalhe: '' }] });
    expect(linhasR()[0]).toHaveTextContent('Por confirmar');
  });

  it('o cabecalho usa o resumo do rent-a-car', () => {
    montarR();
    expect(screen.getByText('1 levantamentos · 1 devoluções')).toBeInTheDocument();
  });

  it('a devolucao mostra viatura, dias e motorista, sem Pessoas', () => {
    montarR();
    fireEvent.click(linhasR()[1]);
    const painel = screen.getByRole('complementary', { name: 'Detalhe da reserva' });
    expect(within(painel).getByText('Viatura').nextElementSibling).toHaveTextContent('Toyota Yaris · AB-12-CD');
    expect(within(painel).getByText('Dias').nextElementSibling).toHaveTextContent(/^3$/);
    expect(within(painel).getByText('Motorista').nextElementSibling).toHaveTextContent('Sim');
    expect(within(painel).getByText('Cliente').nextElementSibling).toHaveTextContent('Rui Costa');
    expect(within(painel).queryByText('Pessoas')).toBeNull();
    expect(within(painel).getByText(eurosDecimais(200))).toBeInTheDocument();
  });

  it('sem meta usa o nome da viatura e sem motorista nao mostra a linha', () => {
    montarR();
    const painel = screen.getByRole('complementary', { name: 'Detalhe da reserva' });
    expect(within(painel).getByText('Viatura').nextElementSibling).toHaveTextContent('Carro Sem Meta');
    expect(within(painel).queryByText('Motorista')).toBeNull();
  });

  it('Abrir reserva abre o modal com o id', () => {
    montarR();
    fireEvent.click(linhasR()[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir reserva' }));
    expect(screen.getByText('modal:a1')).toBeInTheDocument();
  });

  it('em ingles mostra Pick-up, Return e Vehicle', () => {
    useUiStore.setState({ lang: 'en' });
    montarR();
    expect(linhasR()[0]).toHaveTextContent('Pick-up');
    expect(linhasR()[1]).toHaveTextContent('Return');
    const painel = screen.getByRole('complementary', { name: 'Booking detail' });
    expect(within(painel).getByText('Vehicle')).toBeInTheDocument();
  });
});

/* ── Restaurante: reservas de mesa ─────────────────────────── */
describe('AgendaReservas restaurante', () => {
  const MESAS = [
    { id: 'm4', name: 'Mesa quatro', unit_type: 'table', description: JSON.stringify({ number: 4, zone: 'esplanada' }) },
    { id: 'm7', name: 'Balcao', unit_type: 'table', description: 'texto livre' },
  ];
  const RES = [
    { id: 'a', unit_id: 'm4', status: 'confirmed', customer_name: 'Bia Jantar', customer_country: 'PT', guests: 4, check_in: '2026-12-02', start_time: '20:00', notes_guest: JSON.stringify({ ocasiao: 'Aniversário', pedidos_especiais: 'Sem gluten' }) },
    { id: 'b', unit_id: 'm7', status: 'confirmed', customer_name: 'Caio Almoco', guests: 2, check_in: '2026-12-02', start_time: '13:00', notes_guest: '{nao json' },
    { id: 'c', unit_id: 'm7', status: 'pending', customer_name: 'Dani SemHora', guests: 3, check_in: '2026-12-02' },
  ];
  const tStub = (k, p) => (p && p.name) || k;
  const eventos = (pedidos = []) => eventosRestaurante({ reservas: RES, unidades: MESAS, pedidos, hoje: '2026-12-02', t: tStub });
  const montarRest = (extra = {}) => render(
    <AgendaReservas tipo="restaurant" eventos={eventos(extra.pedidos)} reservas={RES} unidades={MESAS} vazio={<p>Sem nada</p>} {...extra} />,
  );
  const linhasRest = () => screen.getAllByRole('button').filter((b) => b.hasAttribute('aria-pressed'));
  const painel = () => screen.getByRole('complementary', { name: /Detalhe da reserva|Booking detail/ });

  it('ordena 13:00, 20:00 e sem hora no fim', () => {
    montarRest();
    const b = linhasRest();
    expect(b).toHaveLength(3);
    expect(b[0]).toHaveTextContent('13:00');
    expect(b[1]).toHaveTextContent('20:00');
    expect(b[2]).toHaveTextContent('—');
  });

  it('pilulas: almoco, jantar, por confirmar e mesa sem hora', () => {
    montarRest();
    const b = linhasRest();
    expect(b[0]).toHaveTextContent('Almoço');
    expect(b[1]).toHaveTextContent('Jantar');
    expect(b[2]).toHaveTextContent('Por confirmar');
    cleanup();
    const sem = RES.map((r) => (r.id === 'c' ? { ...r, status: 'confirmed' } : r));
    render(<AgendaReservas tipo="restaurant" eventos={eventosRestaurante({ reservas: sem, unidades: MESAS, hoje: '2026-12-02', t: tStub })} reservas={sem} unidades={MESAS} vazio={null} />);
    expect(linhasRest()[2]).toHaveTextContent('Mesa');
  });

  it('o cabecalho mostra o resumo do restaurante', () => {
    montarRest();
    expect(screen.getByText('3 reservas · 9 pessoas')).toBeInTheDocument();
  });

  it('detalhe das 20:00: mesa, hora, pessoas, pre-pedido e ocasiao', () => {
    montarRest({ pedidos: [{ id: 'o1', reservation_id: 'a', status: 'confirmed' }] });
    fireEvent.click(linhasRest()[1]);
    const p = painel();
    const valor = (rotulo) => within(p).getByText(rotulo).nextElementSibling;
    expect(valor('Mesa')).toHaveTextContent('Mesa 4 · Esplanada');
    expect(valor('Hora')).toHaveTextContent('20:00');
    expect(valor('Pessoas')).toHaveTextContent(/^4$/);
    expect(valor('Pré-pedido')).toHaveTextContent('Sim');
    expect(valor('Ocasião')).toHaveTextContent('Aniversário');
    expect(valor('Pedidos especiais')).toHaveTextContent('Sem gluten');
  });

  it('JSON invalido em notes_guest nao mostra ocasiao nem rebenta; mesa cai no nome da unidade', () => {
    montarRest();
    const p = painel();
    expect(within(p).queryByText('Ocasião')).toBeNull();
    expect(within(p).queryByText('Pedidos especiais')).toBeNull();
    expect(within(p).getByText('Balcao')).toBeInTheDocument();
  });

  it('pedido cancelado da Nao no pre-pedido', () => {
    montarRest({ pedidos: [{ id: 'o1', reservation_id: 'a', status: 'cancelled' }] });
    fireEvent.click(linhasRest()[1]);
    expect(within(painel()).getByText('Pré-pedido').nextElementSibling).toHaveTextContent('Não');
  });

  it('ocasiao guardada como chave aparece traduzida, sem a chave crua', () => {
    const res = RES.map((r) => (r.id === 'a' ? { ...r, notes_guest: JSON.stringify({ ocasiao: 'lua_de_mel' }) } : r));
    render(<AgendaReservas tipo="restaurant" eventos={eventosRestaurante({ reservas: res, unidades: MESAS, hoje: '2026-12-02', t: tStub })} reservas={res} unidades={MESAS} vazio={null} />);
    fireEvent.click(linhasRest()[1]);
    const p = painel();
    expect(within(p).getByText('Ocasião').nextElementSibling).toHaveTextContent('Lua-de-mel');
    expect(within(p).queryByText('lua_de_mel')).toBeNull();
  });

  it('em ingles mostra Table, Pre-order e Lunch', () => {
    useUiStore.setState({ lang: 'en' });
    montarRest({ pedidos: [{ id: 'o1', reservation_id: 'b', status: 'confirmed' }] });
    expect(linhasRest()[0]).toHaveTextContent('Lunch');
    const p = painel();
    expect(within(p).getByText('Table')).toBeInTheDocument();
    expect(within(p).getByText('Pre-order').nextElementSibling).toHaveTextContent('Yes');
  });
});
