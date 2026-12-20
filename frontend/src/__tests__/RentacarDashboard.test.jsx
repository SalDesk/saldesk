import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RentacarDashboard from '../pages/dashboard/RentacarDashboard';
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

/* O detalhe da reserva e simulado: so interessa que abre com o id certo */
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

/* Data relativa a hoje (negativo = passado), nunca fica desactualizada */
function dataEmDias(dias) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return d.toLocaleDateString('en-CA');
}
const HOJE = dataEmDias(0);

/* Viatura completa; os dados do veiculo vao em description (JSON) */
function viatura(meta, over) {
  return {
    id: 'v1', name: 'Viatura 1', unit_type: 'car', status: 'available', is_active: true,
    description: JSON.stringify(meta),
    ...over,
  };
}

/* Reserva completa; sobrepoe-se o que interessa a cada teste */
function reserva(over) {
  return {
    id: 'r', unit_id: 'v1', status: 'confirmed', check_in: HOJE,
    check_out: dataEmDias(5), customer_name: 'Cliente', total_price: 100, ...over,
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
  if (de === dataEmDias(-13) && ate === dataEmDias(14)) return janela;
  throw new Error(`pedido inesperado ${de} ${ate}`);
}

/* Cartao de indicador pelo seu rotulo */
function cartao(rotulo) {
  return screen.getAllByText(rotulo).map((el) => el.closest('[data-tile]')).find(Boolean);
}

function carregaServicos({ units = [viatura({ plate: 'AA-00-AA' })], hoje = [], checkedIn = [], porPagar = [], janela = [] } = {}) {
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

function renderRentacar() {
  return render(
    <MemoryRouter future={FUTURE}>
      <RentacarDashboard />
    </MemoryRouter>
  );
}

describe('RentacarDashboard (Hoje)', () => {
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

  it('documento que expira hoje diz "expira hoje" e a data da revisão também avisa', async () => {
    const { hojeCaboVerde } = await import('../utils/hojeCaboVerde');
    const hoje = hojeCaboVerde();
    const [a, m, d] = hoje.split('-').map(Number);
    const daqui5 = new Date(Date.UTC(a, m - 1, d + 5)).toISOString().slice(0, 10);
    carregaServicos({
      units: [
        viatura({ plate: 'H-00-OJ', seguro_expiry: hoje }, { id: 'v1' }),
        viatura({ plate: 'R-55-EV', revisao_expiry: daqui5 }, { id: 'v2' }),
      ],
    });
    renderRentacar();
    expect(await screen.findByText('H-00-OJ: Seguro expira hoje')).toBeInTheDocument();
    expect(screen.getByText('R-55-EV: Revisão expira em 5d')).toBeInTheDocument();
  });

  it('documento expirado aparece como crítico', async () => {
    carregaServicos({
      units: [
        /* o aviso vem primeiro na lista: o painel tem de por o expirado antes */
        viatura({ plate: 'W-22-CD', iuc_expiry: dataEmDias(10) }, { id: 'v1' }),
        viatura({ plate: 'E-11-AB', seguro_expiry: dataEmDias(-1) }, { id: 'v2' }),
      ],
    });
    renderRentacar();
    const expirado = await screen.findByText('E-11-AB: Seguro expirado');
    expect(expirado).toBeInTheDocument();
    const aviso = screen.getByText(/^W-22-CD: IUC expira em \d+d$/);
    /* o expirado vem antes do aviso no painel */
    expect(
      expirado.compareDocumentPosition(aviso) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    /* gravidade critica no ponto do item expirado */
    expect(expirado.closest('li').querySelector('[data-severity="critical"]')).not.toBeNull();
    expect(aviso.closest('li').querySelector('[data-severity="warning"]')).not.toBeNull();
    expect(screen.queryByText('Tudo em ordem')).not.toBeInTheDocument();
    /* a linha abre a frota */
    fireEvent.click(screen.getByRole('button', { name: /E-11-AB: Seguro expirado/ }));
    expect(navigateMock).toHaveBeenLastCalledWith('/unidades');
  });

  it('revisão atrasada conta como crítica', async () => {
    carregaServicos({
      units: [viatura({ plate: 'R-33-EF', next_revision_km: 10000, current_km: 10400 })],
    });
    renderRentacar();
    const item = await screen.findByText('R-33-EF: revisão atrasada (400km)');
    expect(item.closest('li').querySelector('[data-severity="critical"]')).not.toBeNull();
  });

  it('aviso a menos de 30 dias', async () => {
    carregaServicos({
      units: [viatura({ plate: 'W-22-CD', inspecao_expiry: dataEmDias(10) })],
    });
    renderRentacar();
    const aviso = await screen.findByText(/^W-22-CD: Inspeção expira em \d+d$/);
    expect(aviso.closest('li').querySelector('[data-severity="warning"]')).not.toBeNull();
    expect(aviso.closest('li').querySelector('[data-severity="critical"]')).toBeNull();
    expect(screen.queryByText('Tudo em ordem')).not.toBeInTheDocument();
  });

  it('viatura inactiva não gera alertas de documentos', async () => {
    carregaServicos({
      units: [
        viatura({ plate: 'I-00-NA', seguro_expiry: dataEmDias(-1), next_revision_km: 100, current_km: 900 }, { id: 'v9', status: 'inactive' }),
      ],
    });
    renderRentacar();
    expect(await screen.findByText('Tudo em ordem')).toBeInTheDocument();
    expect(screen.queryByText(/I-00-NA: /)).not.toBeInTheDocument();
  });

  it('documento a mais de 30 dias não gera alerta', async () => {
    carregaServicos({
      units: [viatura({ plate: 'F-44-GH', seguro_expiry: dataEmDias(90) })],
    });
    renderRentacar();
    expect(await screen.findByText('Tudo em ordem')).toBeInTheDocument();
  });

  it('sem alertas mostra Tudo em ordem', async () => {
    renderRentacar();
    expect(await screen.findByText('Tudo em ordem')).toBeInTheDocument();
    expect(screen.getByText('Requer atenção')).toBeInTheDocument();
    /* sem levantamentos nem devolucoes: a agenda mostra o estado vazio */
    expect(screen.getByText('Nada agendado para hoje')).toBeInTheDocument();
  });

  it('a frota continua a mostrar o veiculo', async () => {
    carregaServicos({
      units: [viatura({ plate: 'P-55-IJ', brand: 'Toyota', model: 'Yaris' })],
    });
    renderRentacar();
    expect(await screen.findByText('P-55-IJ')).toBeInTheDocument();
    expect(screen.getByText('Toyota Yaris')).toBeInTheDocument();
    expect(screen.getByText('Frota — Estado actual')).toBeInTheDocument();
  });

  it('mostra os quatro cartoes e as viaturas na rua hoje', async () => {
    carregaServicos({
      units: [
        viatura({ plate: 'AA-11-AA' }, { id: 'v1' }),
        viatura({ plate: 'BB-22-BB' }, { id: 'v2' }),
        viatura({ plate: 'CC-33-CC' }, { id: 'v3' }),
      ],
      hoje: [
        reserva({ id: 'a', unit_id: 'v1', status: 'checked_in', check_in: dataEmDias(-2), check_out: dataEmDias(3) }),
        reserva({ id: 'b', unit_id: 'v2', status: 'checked_in', check_in: dataEmDias(-4), check_out: HOJE }),
      ],
    });
    renderRentacar();
    await screen.findByText('Levantamentos hoje');
    ['Devoluções hoje', 'Carros na rua hoje', 'Por receber'].forEach((r) => expect(cartao(r)).toBeTruthy());
    const rua = cartao('Carros na rua hoje');
    expect(within(rua).getByText('2')).toBeInTheDocument();
    expect(within(rua).getByText('2 de 3 viaturas')).toBeInTheDocument();
    expect(within(cartao('Levantamentos hoje')).getByText('0')).toBeInTheDocument();
    expect(within(cartao('Levantamentos hoje')).getByText('Todos confirmados')).toBeInTheDocument();
    expect(within(cartao('Devoluções hoje')).getByText('1')).toBeInTheDocument();
    expect(within(cartao('Devoluções hoje')).getByText('1 ainda na rua')).toBeInTheDocument();
  });

  it('levantamentos por confirmar aparecem na nota', async () => {
    carregaServicos({ hoje: [reserva({ id: 'p', status: 'pending' })] });
    renderRentacar();
    await screen.findByText('Levantamentos hoje');
    expect(within(cartao('Levantamentos hoje')).getByText('1 por confirmar')).toBeInTheDocument();
  });

  it('aluguer levantado com devolução ultrapassada conta em Carros na rua hoje', async () => {
    /* a devolucao era ontem: a sobreposicao de hoje nao o traz, so o pedido dos levantamentos feitos */
    carregaServicos({
      units: [
        viatura({ plate: 'AA-11-AA' }, { id: 'v1', name: 'Viatura 1' }),
        viatura({ plate: 'BB-22-BB' }, { id: 'v2', name: 'Viatura 2' }),
      ],
      checkedIn: [
        reserva({ id: 'o', unit_id: 'v1', status: 'checked_in', check_in: dataEmDias(-5), check_out: dataEmDias(-1), customer_name: 'Cliente Atrasado' }),
      ],
    });
    renderRentacar();
    const cartaoVeiculo = async (matricula) => (await screen.findByText(matricula)).closest('button');
    await waitFor(async () => expect(within(await cartaoVeiculo('AA-11-AA')).getByText('Ocupado')).toBeInTheDocument());
    expect(within(await cartaoVeiculo('BB-22-BB')).getByText('Disponível')).toBeInTheDocument();
    const rua = cartao('Carros na rua hoje');
    expect(within(rua).getByText('1')).toBeInTheDocument();
    expect(within(rua).getByText('1 de 2 viaturas')).toBeInTheDocument();
  });

  it('a mesma reserva devolvida pelos três pedidos conta uma só vez', async () => {
    const devolve = reserva({ id: 'b', unit_id: 'v1', status: 'checked_in', check_in: dataEmDias(-4), check_out: HOJE, customer_name: 'Rui Devolve' });
    carregaServicos({ units: [viatura({ plate: 'AA-11-AA' })], hoje: [devolve], checkedIn: [devolve], janela: [devolve] });
    renderRentacar();
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Devolução · Rui Devolve/ })).toHaveLength(1));
    expect(within(cartao('Devoluções hoje')).getByText('1')).toBeInTheDocument();
    expect(within(cartao('Carros na rua hoje')).getByText('1 de 1 viaturas')).toBeInTheDocument();
  });

  it('o pedido da janela vai de 13 dias antes a 14 depois', async () => {
    renderRentacar();
    await screen.findByText('Levantamentos hoje');
    await waitFor(() => expect(listReservations).toHaveBeenCalledTimes(4));
    const pedidos = listReservations.mock.calls.map(([params]) => params);
    pedidos.forEach((p) => {
      expect(p).not.toHaveProperty('from');
      expect(p).not.toHaveProperty('to');
    });
    expect(pedidos).toContainEqual({ stay_from: dataEmDias(-13), stay_to: dataEmDias(14) });
    expect(pedidos).toContainEqual({ stay_from: HOJE, stay_to: HOJE });
    expect(pedidos).toContainEqual({ status: 'checked_in' });
    expect(pedidos).toContainEqual({ payment_status: 'pending,partial' });
  });

  it('uma janela de 1000 linhas mostra a nota de truncagem e tira a tendência dos cartões', async () => {
    const mil = Array.from({ length: 1000 }, (_, i) => reserva({ id: `m${i}`, check_in: dataEmDias(-3), check_out: dataEmDias(-2) }));
    carregaServicos({ janela: mil, hoje: [reserva({ id: 'h1', check_in: HOJE })] });
    renderRentacar();
    await screen.findByText('Levantamentos hoje');
    /* nota na mare e no mapa */
    expect((await screen.findAllByText(/Lista possivelmente incompleta/)).length).toBeGreaterThanOrEqual(2);
    document.querySelectorAll('[data-tile]').forEach((el) => expect(el.querySelector('svg')).toBeNull());
    /* o valor de hoje mantem-se, sem etiqueta de variacao */
    expect(within(cartao('Levantamentos hoje')).getByText('1')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-tile]').length).toBeGreaterThan(0);
    document.querySelectorAll('[data-tile]').forEach((el) => expect(el.querySelector('.rounded-full')).toBeNull());
  });

  it('a agenda mostra levantamento e devolução e "Abrir reserva" abre o modal com o id', async () => {
    carregaServicos({
      units: [viatura({ plate: 'L-66-KL', brand: 'Kia', model: 'Picanto' }), viatura({ plate: 'M-77-MN' }, { id: 'v2' })],
      hoje: [
        reserva({ id: 'c1', status: 'confirmed', start_time: '09:30:00', customer_name: 'Ana Levanta' }),
        reserva({ id: 'c2', unit_id: 'v2', status: 'checked_in', check_in: dataEmDias(-3), check_out: HOJE, customer_name: 'Rui Devolve' }),
      ],
    });
    renderRentacar();
    const lev = await screen.findByRole('button', { name: /Levantamento · Ana Levanta/ });
    expect(screen.getByRole('button', { name: /Devolução · Rui Devolve/ })).toBeInTheDocument();
    fireEvent.click(lev);
    fireEvent.click(await screen.findByRole('button', { name: /Abrir reserva/ }));
    expect(await screen.findByTestId('modal-reserva')).toHaveTextContent('c1');
    /* a frota fica */
    expect(screen.getByText('Frota — Estado actual')).toBeInTheDocument();
  });

  it('Requer atenção lista o alerta de documento e o aluguer por pagar', async () => {
    carregaServicos({
      units: [viatura({ plate: 'E-11-AB', seguro_expiry: dataEmDias(-1) })],
      porPagar: [reserva({ id: 'rp', status: 'confirmed', check_in: dataEmDias(-2), total_price: 100, amount_paid: 0, payment_status: 'pending' })],
    });
    renderRentacar();
    expect(await screen.findByText('E-11-AB: Seguro expirado')).toBeInTheDocument();
    expect(await screen.findByText('1 pagamento(s) por regularizar')).toBeInTheDocument();
  });

  it('a primeira coluna do mapa largo é hoje', async () => {
    renderRentacar();
    await screen.findByText('Levantamentos hoje');
    const tabelas = await screen.findAllByRole('table');
    expect(tabelas.length).toBeGreaterThan(0);
    tabelas.forEach((tabela) => {
      const colunas = within(tabela).getAllByRole('columnheader');
      expect(colunas[1].getAttribute('aria-label')).toMatch(new RegExp(`, ${Number(HOJE.slice(8, 10))}$`));
    });
  });

  it('em inglês os cartões e a maré têm os textos em inglês', async () => {
    useUiStore.setState({ lang: 'en' });
    renderRentacar();
    expect(await screen.findByText('Pick-ups today')).toBeInTheDocument();
    expect(screen.getByText('Fleet tide')).toBeInTheDocument();
  });

  it('uma chamada a falhar não apaga os dados das outras', async () => {
    const levanta = reserva({ id: 'c1', status: 'confirmed', customer_name: 'Ana Levanta' });
    carregaServicos({ units: [viatura({ plate: 'E-11-AB', seguro_expiry: dataEmDias(-1) })], hoje: [levanta] });
    const base = listReservations.getMockImplementation();
    listReservations.mockImplementation(async (params) => {
      if (params.stay_from === dataEmDias(-13)) throw new Error('falha de rede');
      return base(params);
    });
    renderRentacar();
    expect(await screen.findByRole('button', { name: /Levantamento · Ana Levanta/ })).toBeInTheDocument();
    expect(screen.getByText('E-11-AB: Seguro expirado')).toBeInTheDocument();
    expect((await screen.findAllByText('Não foi possível carregar as reservas dos próximos dias.')).length).toBeGreaterThan(0);
    expect(within(cartao('Levantamentos hoje')).getByText('1')).toBeInTheDocument();
  });

  it('serviços a falhar mostram erros e estados vazios sem rebentar', async () => {
    servicosAFalhar();
    renderRentacar();
    expect(await screen.findByText('Tudo em ordem')).toBeInTheDocument();
    expect(screen.getByText('Sem viaturas registadas.')).toBeInTheDocument();
    expect((await screen.findAllByText('Não foi possível carregar as reservas de hoje.')).length).toBeGreaterThan(0);
    await waitFor(() => expect(listUnits).toHaveBeenCalled());
  });

  it('reservas sem campos não rebentam', async () => {
    const vazia = { id: 'x', status: 'pending' };
    carregaServicos({ units: [{ id: 'u9', name: 'Viatura 9' }], hoje: [vazia], janela: [vazia] });
    renderRentacar();
    expect((await screen.findAllByText('Viatura 9')).length).toBeGreaterThan(0);
    expect(screen.getByText('Tudo em ordem')).toBeInTheDocument();
  });
});
