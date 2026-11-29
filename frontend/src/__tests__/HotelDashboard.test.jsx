import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HotelDashboard from '../pages/dashboard/HotelDashboard';
import useUiStore from '../store/uiStore';
import { listUnits } from '../services/unitsService';
import { listReservations } from '../services/reservationsService';

/* Sem rede: todos os servicos usados pelo dashboard sao simulados */
vi.mock('../services/unitsService', () => ({
  listUnits: vi.fn(),
}));
vi.mock('../services/reservationsService', () => ({
  listReservations: vi.fn(),
}));

/* O modal de detalhe carrega sozinho: aqui so interessa que abre com o id certo */
vi.mock('../components/reservations/ReservationDetailModal', () => ({
  default: ({ reservationId, open }) => (open ? <div data-testid="modal-reserva">{reservationId}</div> : null),
}));

/* Navegacao simulada */
const navigateMock = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: () => navigateMock,
}));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

/* Datas locais calculadas aqui, sem reutilizar o codigo em teste */
function diaLocal(deslocamento) {
  const d = new Date();
  d.setDate(d.getDate() + deslocamento);
  return d.toLocaleDateString('en-CA');
}
const HOJE = diaLocal(0);

/* Unidade completa; sobrepoe-se o que interessa a cada teste */
function unidade(over) {
  return { id: 'u1', name: 'Quarto 101', unit_type: 'double', status: 'available', is_active: true, ...over };
}

/* Reserva completa; sobrepoe-se o que interessa a cada teste */
function reserva(over) {
  return {
    id: 'r', unit_id: 'u1', status: 'confirmed', guests: 2, check_in: HOJE,
    check_out: diaLocal(3), customer_name: 'Cliente', ...over,
  };
}

/* Responde conforme o pedido exato: hoje (stay_from = stay_to = hoje), a janela de 13 dias antes a 14 depois,
   { status: 'checked_in' } e os pagamentos por regularizar. Qualquer outra forma lanca, para apanhar pedidos perdidos. */
function respostaPorPar(params, { hoje, checkedIn = [], porPagar = [], janela = [] }) {
  if (Object.keys(params || {}).join(',') === 'payment_status' && params.payment_status === 'pending,partial') {
    return porPagar;
  }
  if (Object.keys(params || {}).join(',') === 'status' && params.status === 'checked_in') {
    return checkedIn;
  }
  if (Object.keys(params || {}).sort().join(',') !== 'stay_from,stay_to') {
    throw new Error(`pedido inesperado ${JSON.stringify(params)}`);
  }
  const { stay_from: de, stay_to: ate } = params;
  if (de === HOJE && ate === HOJE) return hoje;
  if (de === diaLocal(-13) && ate === diaLocal(14)) return janela;
  throw new Error(`pedido inesperado ${de} ${ate}`);
}

/* Cartao de indicador pelo seu rotulo */
function cartao(rotulo) {
  return screen.getAllByText(rotulo).map((el) => el.closest('[data-tile]')).find(Boolean);
}

function carregaServicos({ units = [unidade()], hoje = [], checkedIn = [], porPagar = [], janela = [] } = {}) {
  listUnits.mockReset().mockResolvedValue(units);
  listReservations.mockReset().mockImplementation(async (params) => (
    respostaPorPar(params, { hoje, checkedIn, porPagar, janela })
  ));
}

function servicosAFalhar() {
  const erro = new Error('falha de rede');
  listUnits.mockReset().mockRejectedValue(erro);
  listReservations.mockReset().mockRejectedValue(erro);
}

function renderHotel() {
  return render(
    <MemoryRouter future={FUTURE}>
      <HotelDashboard />
    </MemoryRouter>
  );
}

describe('HotelDashboard (Hoje)', () => {
  let errSpy;
  let warnSpy;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    navigateMock.mockReset();
    carregaServicos();
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    /* nenhum erro ou aviso no consolo durante o teste */
    expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('manutenção, sem confirmação e limpeza aparecem no painel', async () => {
    carregaServicos({
      units: [
        unidade({ id: 'u1', name: 'Quarto 101', status: 'maintenance' }),
        unidade({ id: 'u2', name: 'Quarto 102', status: 'cleaning' }),
      ],
      hoje: [reserva({ id: 'p1', unit_id: 'u2', status: 'pending' })],
    });
    renderHotel();
    expect(await screen.findByText('1 unidade(s) em manutenção')).toBeInTheDocument();
    expect(screen.getByText('1 reserva(s) por confirmar')).toBeInTheDocument();
    expect(screen.getByText('1 limpeza(s) por fazer')).toBeInTheDocument();
    expect(screen.queryByText('Tudo em ordem')).not.toBeInTheDocument();
    /* cada linha abre o seu destino */
    fireEvent.click(screen.getByRole('button', { name: /1 reserva\(s\) por confirmar/ }));
    expect(navigateMock).toHaveBeenLastCalledWith('/reservas');
    fireEvent.click(screen.getByRole('button', { name: /1 limpeza\(s\) por fazer/ }));
    expect(navigateMock).toHaveBeenLastCalledWith('/housekeeping');
  });

  it('sem alertas mostra Tudo em ordem', async () => {
    renderHotel();
    expect(await screen.findByText('Tudo em ordem')).toBeInTheDocument();
    expect(screen.getByText('Requer atenção')).toBeInTheDocument();
  });

  it('o mapa continua a mostrar as unidades', async () => {
    renderHotel();
    expect((await screen.findAllByText('Quarto 101')).length).toBeGreaterThan(0);
    expect(screen.getByText('Mapa de Quartos — Hoje')).toBeInTheDocument();
  });

  it('os quatro cartões aparecem e a ocupação lê 67% com 2 de 3 quartos', async () => {
    carregaServicos({
      units: [
        unidade({ id: 'u1', name: 'Quarto 101' }),
        unidade({ id: 'u2', name: 'Quarto 102' }),
        unidade({ id: 'u3', name: 'Quarto 103' }),
      ],
      hoje: [
        reserva({ id: 'a', unit_id: 'u1', status: 'checked_in', check_in: diaLocal(-1), check_out: diaLocal(2) }),
        reserva({ id: 'b', unit_id: 'u2', status: 'confirmed', check_in: HOJE, check_out: diaLocal(3) }),
      ],
    });
    renderHotel();
    await screen.findByText('Chegadas hoje');
    ['Chegadas hoje', 'Partidas hoje', 'Ocupação esta noite', 'Por receber']
      .forEach((rotulo) => expect(cartao(rotulo)).toBeTruthy());
    const ocup = cartao('Ocupação esta noite');
    expect(within(ocup).getByText('67%')).toBeInTheDocument();
    expect(within(ocup).getByText('2 de 3 quartos')).toBeInTheDocument();
    expect(within(cartao('Chegadas hoje')).getByText('Todas confirmadas')).toBeInTheDocument();
  });

  it('chegadas por confirmar e partidas ainda no hotel aparecem nas notas', async () => {
    carregaServicos({
      units: [unidade({ id: 'u1' }), unidade({ id: 'u2', name: 'Quarto 102' })],
      hoje: [
        reserva({ id: 'p', unit_id: 'u1', status: 'pending', check_in: HOJE, check_out: diaLocal(2) }),
        reserva({ id: 's', unit_id: 'u2', status: 'checked_in', check_in: diaLocal(-2), check_out: HOJE }),
      ],
    });
    renderHotel();
    await screen.findByText('Chegadas hoje');
    expect(within(cartao('Chegadas hoje')).getByText('1 por confirmar')).toBeInTheDocument();
    expect(within(cartao('Partidas hoje')).getByText('1 ainda no hotel')).toBeInTheDocument();
  });

  it('check-in feito com saída ultrapassada conta na ocupação desta noite', async () => {
    /* a saida foi ontem, logo a sobreposicao de hoje nao o devolve; so o pedido dos check-ins feitos o traz */
    carregaServicos({
      units: [unidade({ id: 'u1', name: 'Quarto 101' }), unidade({ id: 'u2', name: 'Quarto 102' })],
      checkedIn: [
        reserva({ id: 'o', unit_id: 'u1', status: 'checked_in', check_in: diaLocal(-5), check_out: diaLocal(-1), customer_name: 'Hóspede Atrasado' }),
      ],
    });
    renderHotel();
    await screen.findByText('Ocupação esta noite');
    const ocup = cartao('Ocupação esta noite');
    expect(within(ocup).getByText('50%')).toBeInTheDocument();
    expect(within(ocup).getByText('1 de 2 quartos')).toBeInTheDocument();
  });

  it('a mesma reserva devolvida pelos três pedidos conta uma só vez', async () => {
    const saida = reserva({ id: 'b', unit_id: 'u1', status: 'checked_in', check_in: diaLocal(-3), check_out: HOJE, customer_name: 'Rui Saída' });
    carregaServicos({ hoje: [saida], checkedIn: [saida], janela: [saida] });
    renderHotel();
    await screen.findByText('Partidas hoje');
    expect(within(cartao('Partidas hoje')).getByText('1')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Partida · Rui Saída/ })).toHaveLength(1));
  });

  it('a primeira coluna do mapa e sempre hoje, mesmo apos remontar depois da meia-noite', async () => {
    carregaServicos();
    /* com o relogio adiantado os pedidos esperados mudam: o que interessa aqui e so a primeira coluna */
    listReservations.mockReset().mockResolvedValue([]);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(Date.now() + 36 * 3600 * 1000) });
    try {
      renderHotel();
      await screen.findByText('Chegadas hoje');
      const tabelas = await screen.findAllByRole('table');
      expect(tabelas.length).toBeGreaterThan(0);
      tabelas.forEach((tabela) => {
        const colunas = within(tabela).getAllByRole('columnheader');
        expect(colunas[1].getAttribute('aria-label')).toMatch(new RegExp(`, ${Number(HOJE.slice(8, 10))}$`));
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('o pedido da janela vai de 13 dias antes a 14 depois', async () => {
    renderHotel();
    await screen.findByText('Chegadas hoje');
    await waitFor(() => expect(listReservations).toHaveBeenCalledTimes(4));
    const pedidos = listReservations.mock.calls.map(([params]) => params);
    pedidos.forEach((p) => {
      expect(p).not.toHaveProperty('from');
      expect(p).not.toHaveProperty('to');
    });
    expect(pedidos).toContainEqual({ stay_from: diaLocal(-13), stay_to: diaLocal(14) });
    expect(pedidos).toContainEqual({ stay_from: HOJE, stay_to: HOJE });
    expect(pedidos).toContainEqual({ status: 'checked_in' });
    expect(pedidos).toContainEqual({ payment_status: 'pending,partial' });
  });

  it('uma janela de 1000 linhas mostra a nota de truncagem e tira a tendência dos cartões', async () => {
    const mil = Array.from({ length: 1000 }, (_, i) => reserva({ id: `m${i}`, check_in: diaLocal(-3), check_out: diaLocal(-2) }));
    carregaServicos({ janela: mil, hoje: [reserva({ id: 'h1', check_in: HOJE })] });
    renderHotel();
    await screen.findByText('Chegadas hoje');
    /* nota na mare e no mapa */
    expect((await screen.findAllByText(/Lista possivelmente incompleta/)).length).toBeGreaterThanOrEqual(2);
    document.querySelectorAll('[data-tile]').forEach((el) => expect(el.querySelector('svg')).toBeNull());
    /* o valor de hoje mantem-se, sem etiqueta de variacao */
    expect(within(cartao('Chegadas hoje')).getByText('1')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-tile]').length).toBeGreaterThan(0);
    document.querySelectorAll('[data-tile]').forEach((el) => expect(el.querySelector('.rounded-full')).toBeNull());
  });

  it('com a janela a falhar mostra o erro dos dias e mantém o valor de hoje', async () => {
    carregaServicos({ hoje: [reserva({ id: 'c1', status: 'confirmed' })] });
    const base = listReservations.getMockImplementation();
    listReservations.mockImplementation(async (params) => {
      if (params.stay_from === diaLocal(-13)) throw new Error('falha de rede');
      return base(params);
    });
    renderHotel();
    await screen.findByText('Chegadas hoje');
    expect((await screen.findAllByText('Não foi possível carregar as reservas dos próximos dias.')).length).toBeGreaterThan(0);
    expect(within(cartao('Chegadas hoje')).getByText('1')).toBeInTheDocument();
  });

  it('a agenda mostra partida e chegada e "Abrir reserva" abre o modal com o id', async () => {
    carregaServicos({
      units: [unidade(), unidade({ id: 'u2', name: 'Quarto 102' })],
      hoje: [
        reserva({ id: 'c1', status: 'confirmed', customer_name: 'Ana Entrada' }),
        reserva({ id: 'c2', unit_id: 'u2', status: 'checked_in', check_in: diaLocal(-3), check_out: HOJE, customer_name: 'Rui Saída' }),
      ],
    });
    renderHotel();
    const chegada = await screen.findByRole('button', { name: /Chegada · Ana Entrada/ });
    expect(screen.getByRole('button', { name: /Partida · Rui Saída/ })).toBeInTheDocument();
    fireEvent.click(chegada);
    fireEvent.click(await screen.findByRole('button', { name: /Abrir reserva/ }));
    expect(await screen.findByTestId('modal-reserva')).toHaveTextContent('c1');
  });

  it('Requer atenção lista a reserva por pagar', async () => {
    carregaServicos({
      porPagar: [reserva({ id: 'rp', status: 'confirmed', check_in: diaLocal(-2), total_price: 100, amount_paid: 0, payment_status: 'pending' })],
    });
    renderHotel();
    expect(await screen.findByText('1 pagamento(s) por regularizar')).toBeInTheDocument();
  });

  it('o valor por receber segue a lingua: 12 345 em PT e 12,345 em EN', async () => {
    const porPagar = [reserva({ id: 'rp', check_in: diaLocal(-1), total_price: 12345, amount_paid: 0, payment_status: 'pending' })];
    carregaServicos({ porPagar });
    renderHotel();
    /* em pt o dinheiro escreve-se sem separador de milhares */
    await screen.findAllByText('Por receber');
    expect(within(cartao('Por receber')).getByText('€12345')).toBeInTheDocument();
    cleanup();
    useUiStore.setState({ lang: 'en' });
    carregaServicos({ porPagar });
    renderHotel();
    await screen.findAllByText('To receive');
    expect(within(cartao('To receive')).getByText('€12,345')).toBeInTheDocument();
  });

  it('em inglês os cartões e a maré têm os textos em inglês', async () => {
    useUiStore.setState({ lang: 'en' });
    carregaServicos({ janela: [reserva({ id: 'x', check_in: diaLocal(1), check_out: diaLocal(3) })] });
    renderHotel();
    expect(await screen.findByText('Arrivals today')).toBeInTheDocument();
    expect(screen.getByText('Occupancy tide')).toBeInTheDocument();
  });

  it('serviços a falhar mostram erros e estados vazios sem rebentar', async () => {
    servicosAFalhar();
    renderHotel();
    expect(await screen.findByText('Tudo em ordem')).toBeInTheDocument();
    expect(screen.getByText('Sem unidades registadas.')).toBeInTheDocument();
    expect((await screen.findAllByText('Não foi possível carregar as reservas de hoje.')).length).toBeGreaterThan(0);
    await waitFor(() => expect(listUnits).toHaveBeenCalled());
  });

  it('reservas sem campos não rebentam', async () => {
    const vazia = { id: 'x', status: 'pending' };
    carregaServicos({ units: [{ id: 'u9', name: 'Quarto 9' }], hoje: [vazia] });
    renderHotel();
    expect((await screen.findAllByText('Quarto 9')).length).toBeGreaterThan(0);
    expect(screen.getByText('Tudo em ordem')).toBeInTheDocument();
  });
});
