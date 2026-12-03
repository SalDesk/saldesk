import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RestaurantDashboard from '../pages/dashboard/RestaurantDashboard';
import useUiStore from '../store/uiStore';
import { listUnits } from '../services/unitsService';
import { listReservations } from '../services/reservationsService';
import { listOrders } from '../services/ordersService';

/* Sem rede: todos os servicos usados pelo dashboard sao simulados */
vi.mock('../services/unitsService', () => ({
  listUnits: vi.fn(),
}));
vi.mock('../services/reservationsService', () => ({
  listReservations: vi.fn(),
}));
vi.mock('../services/ordersService', () => ({
  listOrders: vi.fn(),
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

/* Mesa completa; sobrepoe-se o que interessa a cada teste */
function mesa(over) {
  return { id: 'm1', name: 'Mesa 1', unit_type: 'table', status: 'available', is_active: true, ...over };
}

/* Reserva completa; o turno vai em notes_guest (JSON) */
function reserva(over, turno) {
  return {
    id: 'r', unit_id: 'm1', status: 'confirmed', guests: 2, check_in: HOJE, check_out: HOJE,
    customer_name: 'Cliente', notes_guest: turno ? JSON.stringify({ turno }) : '{}',
    ...over,
  };
}

/* Pre-pedido ligado a uma reserva do dia dado */
function pedido(id, reservationId, dia = HOJE, over = {}) {
  return { id, reservation_id: reservationId, status: 'pending', reservations: { check_in: dia }, ...over };
}

/* Responde conforme o pedido exato: hoje, janela de 13 dias antes a 14 depois e pagamentos por regularizar.
   Qualquer outra forma de argumentos lanca, para apanhar pedidos perdidos. */
function respostaPorPar(params, { hoje, janela = [], porPagar = [] }) {
  if (Object.keys(params || {}).join(',') === 'payment_status' && params.payment_status === 'pending,partial') {
    return porPagar;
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

function carregaServicos({ units = [mesa()], hoje = [], janela = [], porPagar = [], pedidos = [] } = {}) {
  listUnits.mockReset().mockResolvedValue(units);
  listOrders.mockReset().mockResolvedValue(pedidos);
  listReservations.mockReset().mockImplementation(async (params) => (
    respostaPorPar(params, { hoje, janela, porPagar })
  ));
}

function servicosAFalhar() {
  const erro = new Error('falha de rede');
  listUnits.mockReset().mockRejectedValue(erro);
  listReservations.mockReset().mockRejectedValue(erro);
  listOrders.mockReset().mockRejectedValue(erro);
}

function renderRestaurant() {
  return render(
    <MemoryRouter future={FUTURE}>
      <RestaurantDashboard />
    </MemoryRouter>
  );
}

describe('RestaurantDashboard (Hoje)', () => {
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

  it('mostra o mapa de mesas', async () => {
    renderRestaurant();
    expect(await screen.findByText('Mesa 1')).toBeInTheDocument();
    expect(screen.getByText('Mapa de Mesas — Hoje')).toBeInTheDocument();
  });

  it('clicar numa mesa abre o detalhe e fecha', async () => {
    carregaServicos({ units: [mesa({ id: 'm1', name: 'Mesa 1' })] });
    renderRestaurant();
    fireEvent.click(await screen.findByText('Mesa 1'));
    expect(screen.getByText('Mesa disponível.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByText('Mesa disponível.')).not.toBeInTheDocument();
  });

  it('reserva pendente de hoje aparece no painel de atenção', async () => {
    carregaServicos({
      units: [mesa(), mesa({ id: 'm2', name: 'Mesa 2' })],
      hoje: [reserva({ id: 'p1', status: 'pending' }), reserva({ id: 'p2', status: 'pending', unit_id: 'm2' })],
    });
    renderRestaurant();
    const item = await screen.findByText('2 reserva(s) pendente(s) para hoje');
    expect(item.closest('li').querySelector('[data-severity="warning"]')).not.toBeNull();
    expect(screen.getByText('Requer atenção')).toBeInTheDocument();
    expect(screen.queryByText('Tudo em ordem')).not.toBeInTheDocument();
    /* a linha abre as reservas */
    fireEvent.click(screen.getByRole('button', { name: /2 reserva\(s\) pendente\(s\) para hoje/ }));
    expect(navigateMock).toHaveBeenLastCalledWith('/reservas');
  });

  it('sem pendentes mostra Tudo em ordem', async () => {
    carregaServicos({ hoje: [reserva({ id: 'c1', status: 'confirmed' })] });
    renderRestaurant();
    expect(await screen.findByText('Tudo em ordem')).toBeInTheDocument();
    expect(screen.getByText('Requer atenção')).toBeInTheDocument();
  });

  it('o dashboard não repete as ações do cabeçalho', async () => {
    renderRestaurant();
    await screen.findByText('Mesa 1');
    expect(screen.queryByRole('button', { name: 'Nova reserva' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver calendário' })).not.toBeInTheDocument();
  });

  it('sem reservas mostra o estado vazio da agenda', async () => {
    renderRestaurant();
    const vazio = await screen.findByText('Nada agendado para hoje');
    expect(vazio).toHaveClass('font-display');
  });

  it('os quatro cartões aparecem e Pessoas hoje lê o total com a nota por serviço', async () => {
    carregaServicos({
      hoje: [
        reserva({ id: 'a1', status: 'confirmed', guests: 3, start_time: '13:00:00', customer_name: 'Ana Almoço' }),
        reserva({ id: 'j1', status: 'confirmed', guests: 4, start_time: '20:00:00', customer_name: 'Rui Jantar' }),
        reserva({ id: 'n1', status: 'pending', guests: 2, customer_name: 'Eva Sem Hora' }),
      ],
      pedidos: [pedido('o1', 'j1')],
    });
    renderRestaurant();
    await screen.findByText('Reservas hoje');
    ['Reservas hoje', 'Pessoas hoje', 'Pré-pedidos hoje', 'Por receber']
      .forEach((rotulo) => expect(cartao(rotulo)).toBeTruthy());
    const reservas = cartao('Reservas hoje');
    expect(within(reservas).getByText('3')).toBeInTheDocument();
    expect(within(reservas).getByText('1 por confirmar')).toBeInTheDocument();
    /* quem nao tem hora conta no total mas em nenhum servico */
    const pessoas = cartao('Pessoas hoje');
    expect(within(pessoas).getByText('9')).toBeInTheDocument();
    expect(within(pessoas).getByText('3 ao almoço · 4 ao jantar')).toBeInTheDocument();
    const prePedidos = cartao('Pré-pedidos hoje');
    expect(within(prePedidos).getByText('1')).toBeInTheDocument();
    expect(within(prePedidos).getByText('de 3 reservas')).toBeInTheDocument();
  });

  it('todas as reservas confirmadas dizem Todas confirmadas', async () => {
    carregaServicos({ hoje: [reserva({ id: 'c1', status: 'confirmed', start_time: '13:00:00' })] });
    renderRestaurant();
    await screen.findByText('Reservas hoje');
    expect(within(cartao('Reservas hoje')).getByText('Todas confirmadas')).toBeInTheDocument();
  });

  it('um prato nunca conta: nem a reserva nem o pré-pedido', async () => {
    carregaServicos({
      units: [mesa(), { id: 'p1', name: 'Atum', unit_type: 'menu_item', status: 'available', is_active: true }],
      hoje: [
        reserva({ id: 'r1', unit_id: 'm1', guests: 2, start_time: '13:00:00' }),
        reserva({ id: 'd1', unit_id: 'p1', guests: 5, start_time: '13:00:00', customer_name: 'Prato Reservado' }),
      ],
      pedidos: [pedido('o1', 'r1'), pedido('o2', 'd1')],
    });
    renderRestaurant();
    await screen.findByText('Reservas hoje');
    expect(within(cartao('Reservas hoje')).getByText('1')).toBeInTheDocument();
    const pessoas = cartao('Pessoas hoje');
    expect(within(pessoas).getByText('2')).toBeInTheDocument();
    expect(within(pessoas).getByText('2 ao almoço · 0 ao jantar')).toBeInTheDocument();
    const prePedidos = cartao('Pré-pedidos hoje');
    expect(within(prePedidos).getByText('1')).toBeInTheDocument();
    expect(within(prePedidos).getByText('de 1 reservas')).toBeInTheDocument();
    /* o prato fica fora da agenda */
    expect(screen.queryByRole('button', { name: /Prato Reservado/ })).not.toBeInTheDocument();
  });

  it('uma reserva sem hora conta em Reservas hoje e aparece no fim da agenda', async () => {
    carregaServicos({
      hoje: [
        reserva({ id: 'o1', status: 'pending', customer_name: 'Eva Outros' }),
        reserva({ id: 'j1', customer_name: 'Rui Jantar', start_time: '20:30:00' }),
        reserva({ id: 'a1', customer_name: 'Ana Almoço', start_time: '13:00:00' }),
      ],
      pedidos: [pedido('ord1', 'j1')],
    });
    renderRestaurant();
    const jantar = await screen.findByRole('button', { name: /Rui Jantar/ });
    const almoco = screen.getByRole('button', { name: /Ana Almoço/ });
    const semHora = screen.getByRole('button', { name: /Eva Outros/ });
    expect(within(cartao('Reservas hoje')).getByText('3')).toBeInTheDocument();
    expect(jantar).toHaveTextContent('pré-pedido');
    expect(almoco).not.toHaveTextContent('pré-pedido');
    expect(almoco.compareDocumentPosition(jantar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(jantar.compareDocumentPosition(semHora) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('o pedido da janela vai de 13 dias antes a 14 depois e nao ha pedido de check-ins', async () => {
    renderRestaurant();
    await screen.findByText('Reservas hoje');
    await waitFor(() => expect(listReservations).toHaveBeenCalledTimes(3));
    const pedidos = listReservations.mock.calls.map(([params]) => params);
    pedidos.forEach((p) => {
      expect(p).not.toHaveProperty('from');
      expect(p).not.toHaveProperty('to');
    });
    expect(pedidos).toContainEqual({ stay_from: diaLocal(-13), stay_to: diaLocal(14) });
    expect(pedidos).toContainEqual({ stay_from: HOJE, stay_to: HOJE });
    expect(pedidos).toContainEqual({ payment_status: 'pending,partial' });
    expect(pedidos).not.toContainEqual({ status: 'checked_in' });
    expect(listOrders).toHaveBeenCalled();
    /* so pre-pedidos: os pedidos de QR e de balcao nao gastam o limite de 200 */
    listOrders.mock.calls.forEach(([filtros]) => expect(filtros).toEqual({ source: 'reservation' }));
  });

  it('uma janela de 1000 linhas mostra a nota no mapa e tira a tendência dos cartões', async () => {
    /* ha reservas na semana passada: sem a regra, haveria variacao para mostrar */
    const mil = Array.from({ length: 1000 }, (_, i) => reserva({ id: `m${i}`, check_in: diaLocal(-7), check_out: diaLocal(-7), start_time: '13:00:00' }));
    carregaServicos({
      janela: mil,
      hoje: [reserva({ id: 'h1', start_time: '13:00:00' })],
      pedidos: [pedido('o1', 'h1'), pedido('o2', 'm1', diaLocal(-7))],
    });
    renderRestaurant();
    await screen.findByText('Reservas hoje');
    expect((await screen.findAllByText(/Lista possivelmente incompleta/)).length).toBeGreaterThanOrEqual(1);
    document.querySelectorAll('[data-tile]').forEach((el) => expect(el.querySelector('svg')).toBeNull());
    document.querySelectorAll('[data-tile]').forEach((el) => expect(el.querySelector('.rounded-full')).toBeNull());
    /* o valor de hoje mantem-se */
    expect(within(cartao('Reservas hoje')).getByText('1')).toBeInTheDocument();
  });

  it('com a janela util os cartões têm tendência e variação face à semana passada', async () => {
    carregaServicos({
      hoje: [reserva({ id: 'h1', guests: 2 }), reserva({ id: 'h2', guests: 2 })],
      janela: [reserva({ id: 'w1', check_in: diaLocal(-7), check_out: diaLocal(-7) })],
    });
    renderRestaurant();
    await screen.findByText('Reservas hoje');
    const reservas = cartao('Reservas hoje');
    expect(reservas.querySelector('svg')).not.toBeNull();
    expect(within(reservas).getByText('+1')).toBeInTheDocument();
  });

  it('uma lista de 200 pré-pedidos mostra o valor de hoje sem tendência', async () => {
    const duzentos = Array.from({ length: 200 }, (_, i) => pedido(`o${i}`, `x${i}`, i < 150 ? HOJE : diaLocal(-1)));
    /* cada pedido de hoje tem a sua reserva de mesa de hoje */
    const reservasHoje = Array.from({ length: 150 }, (_, i) => reserva({ id: `x${i}`, start_time: '13:00:00' }));
    carregaServicos({ hoje: reservasHoje, pedidos: duzentos });
    renderRestaurant();
    await screen.findByText('Pré-pedidos hoje');
    const prePedidos = cartao('Pré-pedidos hoje');
    expect(within(prePedidos).getByText('150')).toBeInTheDocument();
    expect(prePedidos.querySelector('svg')).toBeNull();
    expect(prePedidos.querySelector('.rounded-full')).toBeNull();
    /* os outros cartoes mantem a tendencia */
    expect(cartao('Reservas hoje').querySelector('svg')).not.toBeNull();
  });

  it('com menos de 200 pré-pedidos o cartão tem tendência', async () => {
    carregaServicos({ hoje: [reserva({ id: 'h1', start_time: '13:00:00' })], pedidos: [pedido('o1', 'h1')] });
    renderRestaurant();
    await screen.findByText('Pré-pedidos hoje');
    expect(cartao('Pré-pedidos hoje').querySelector('svg')).not.toBeNull();
  });

  it('pré-pedidos a falhar mostram um traço e não apagam os outros cartões', async () => {
    carregaServicos({ hoje: [reserva({ id: 'h1', start_time: '13:00:00' })] });
    listOrders.mockReset().mockRejectedValue(new Error('falha de rede'));
    renderRestaurant();
    await screen.findByText('Pré-pedidos hoje');
    expect(within(cartao('Pré-pedidos hoje')).getByText('—')).toBeInTheDocument();
    expect(within(cartao('Reservas hoje')).getByText('1')).toBeInTheDocument();
  });

  it('uma reserva concluida aparece na agenda e o total da agenda iguala o cartao Reservas hoje', async () => {
    carregaServicos({
      hoje: [
        reserva({ id: 'a1', customer_name: 'Ana Almoço', start_time: '13:00:00', status: 'checked_out' }),
        reserva({ id: 'j1', customer_name: 'Rui Jantar', start_time: '20:00:00' }),
      ],
    });
    renderRestaurant();
    expect(await screen.findByRole('button', { name: /Ana Almoço/ })).toBeInTheDocument();
    expect(within(cartao('Reservas hoje')).getByText('2')).toBeInTheDocument();
    expect(screen.getByText(/^2 reservas · 4 pessoas$/)).toBeInTheDocument();
  });

  it('o cartao da mesa mostra o turno e a ocasiao traduzidos', async () => {
    carregaServicos({
      hoje: [reserva({
        id: 'c1', status: 'checked_in', start_time: '20:00:00', customer_name: 'Rui Jantar',
        notes_guest: JSON.stringify({ turno: 'jantar', ocasiao: 'lua_de_mel' }),
      })],
    });
    renderRestaurant();
    const mapa = (await screen.findByText('Mapa de Mesas — Hoje')).closest('section');
    fireEvent.click(await within(mapa).findByText('Mesa 1'));
    const detalhe = screen.getByText(/Turno Jantar/).parentElement;
    expect(within(detalhe).getByText('Lua-de-mel')).toBeInTheDocument();
    expect(screen.queryByText(/Turno jantar/)).not.toBeInTheDocument();
  });

  it('pre-pedidos contam reservas distintas e ignoram reservas canceladas', async () => {
    carregaServicos({
      hoje: [
        reserva({ id: 'r1', start_time: '13:00:00' }),
        reserva({ id: 'r2', start_time: '14:00:00' }),
        reserva({ id: 'x1', start_time: '15:00:00', status: 'cancelled' }),
      ],
      pedidos: [pedido('o1', 'r1'), pedido('o2', 'r1'), pedido('o3', 'x1')],
    });
    renderRestaurant();
    await screen.findByText('Reservas hoje');
    const prePedidos = cartao('Pré-pedidos hoje');
    expect(within(prePedidos).getByText('1')).toBeInTheDocument();
    expect(within(prePedidos).getByText('de 2 reservas')).toBeInTheDocument();
  });

  it('a maré da sala mostra os grupos de almoço e jantar', async () => {
    carregaServicos({
      hoje: [
        reserva({ id: 'a1', guests: 3, start_time: '13:00:00' }),
        reserva({ id: 'j1', guests: 4, start_time: '20:00:00' }),
      ],
    });
    renderRestaurant();
    const mare = (await screen.findByText('Maré da sala')).closest('section');
    expect(within(mare).getByText('Almoço')).toBeInTheDocument();
    expect(within(mare).getByText('Jantar')).toBeInTheDocument();
    expect(within(mare).getByText('13:00')).toBeInTheDocument();
    expect(within(mare).getByText('20:00')).toBeInTheDocument();
  });

  it('"Abrir reserva" abre o modal com o id', async () => {
    carregaServicos({ hoje: [reserva({ id: 'c1', customer_name: 'Ana Almoço', start_time: '13:00:00' })] });
    renderRestaurant();
    fireEvent.click(await screen.findByRole('button', { name: /Ana Almoço/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Abrir reserva/ }));
    expect(await screen.findByTestId('modal-reserva')).toHaveTextContent('c1');
  });

  it('Requer atenção lista a reserva pendente e o pagamento por regularizar', async () => {
    carregaServicos({
      hoje: [reserva({ id: 'p1', status: 'pending', start_time: '13:00:00' })],
      porPagar: [reserva({ id: 'rp', check_in: diaLocal(-2), check_out: diaLocal(-2), total_price: 100, amount_paid: 0, payment_status: 'pending' })],
    });
    renderRestaurant();
    expect(await screen.findByText('1 reserva(s) pendente(s) para hoje')).toBeInTheDocument();
    expect(screen.getByText('1 pagamento(s) por regularizar')).toBeInTheDocument();
  });

  it('o mapa largo começa em hoje e tem 14 colunas de dias', async () => {
    renderRestaurant();
    await screen.findByText('Reservas hoje');
    const tabela = (await screen.findAllByRole('table'))[0];
    const colunas = within(tabela).getAllByRole('columnheader');
    /* a primeira coluna e o servico; depois os 14 dias, a comecar em hoje */
    expect(colunas).toHaveLength(15);
    expect(colunas[1].getAttribute('aria-label')).toMatch(new RegExp(`, ${Number(HOJE.slice(8, 10))}$`));
    /* almoco e jantar */
    expect(within(tabela).getByText('Almoço')).toBeInTheDocument();
    expect(within(tabela).getByText('Jantar')).toBeInTheDocument();
  });

  it('a primeira coluna do mapa e sempre hoje, mesmo apos remontar depois da meia-noite', async () => {
    carregaServicos();
    listReservations.mockReset().mockResolvedValue([]);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(Date.now() + 36 * 3600 * 1000) });
    try {
      renderRestaurant();
      await screen.findByText('Reservas hoje');
      const tabelas = await screen.findAllByRole('table');
      tabelas.forEach((tabela) => {
        const colunas = within(tabela).getAllByRole('columnheader');
        expect(colunas[1].getAttribute('aria-label')).toMatch(new RegExp(`, ${Number(HOJE.slice(8, 10))}$`));
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('com a janela a falhar mostra o erro dos dias e mantém o valor de hoje', async () => {
    carregaServicos({ hoje: [reserva({ id: 'c1', status: 'confirmed', start_time: '13:00:00' })] });
    const base = listReservations.getMockImplementation();
    listReservations.mockImplementation(async (params) => {
      if (params.stay_from === diaLocal(-13)) throw new Error('falha de rede');
      return base(params);
    });
    renderRestaurant();
    await screen.findByText('Reservas hoje');
    expect((await screen.findAllByText('Não foi possível carregar as reservas dos próximos dias.')).length).toBeGreaterThan(0);
    expect(within(cartao('Reservas hoje')).getByText('1')).toBeInTheDocument();
  });

  it('em inglês os cartões e a maré têm os textos em inglês', async () => {
    useUiStore.setState({ lang: 'en' });
    carregaServicos({ hoje: [reserva({ id: 'a1', start_time: '13:00:00' })] });
    renderRestaurant();
    expect(await screen.findByText('Bookings today')).toBeInTheDocument();
    expect(screen.getByText('Dining-room tide')).toBeInTheDocument();
    expect(screen.getByText('Guests today')).toBeInTheDocument();
    expect(screen.getByText('Pre-orders today')).toBeInTheDocument();
    expect(within(cartao('Guests today')).getByText('2 at lunch · 0 at dinner')).toBeInTheDocument();
  });

  it('serviços a falhar mostram estados vazios sem erro', async () => {
    servicosAFalhar();
    renderRestaurant();
    expect(await screen.findByText('Tudo em ordem')).toBeInTheDocument();
    expect(screen.getByText('Sem mesas registadas.')).toBeInTheDocument();
    expect((await screen.findAllByText('Não foi possível carregar as reservas de hoje.')).length).toBeGreaterThan(0);
    await waitFor(() => expect(listUnits).toHaveBeenCalled());
  });

  it('reservas sem campos não rebentam', async () => {
    const vazia = { id: 'x', status: 'pending' };
    carregaServicos({ hoje: [vazia], janela: [vazia] });
    renderRestaurant();
    expect(await screen.findByText('Mesa 1')).toBeInTheDocument();
    /* sem mesa a reserva nao entra na agenda, e nada rebenta */
    expect(screen.getByText('Nada agendado para hoje')).toBeInTheDocument();
  });
});
