import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Reservations from '../pages/Reservations';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import { listReservations, createReservation, changeStatus, getReservation, sendVoucher } from '../services/reservationsService';
import { listUnits } from '../services/unitsService';
import { listStaff } from '../services/staffService';
import { getPickupsAvailability } from '../services/pickupsService';

/* Sem rede: todos os servicos usados pela pagina e pelos componentes que ela renderiza
   sao simulados */
vi.mock('../services/reservationsService', () => ({
  listReservations: vi.fn(),
  createReservation: vi.fn(),
  updateReservation: vi.fn(),
  changeStatus: vi.fn(),
  deleteReservation: vi.fn(),
  getReservation: vi.fn(),
  sendVoucher: vi.fn(),
  quoteReservation: vi.fn(),
}));
vi.mock('../services/unitsService', () => ({
  listUnits: vi.fn(),
}));
vi.mock('../services/staffService', () => ({
  listStaff: vi.fn(),
}));
vi.mock('../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));
vi.mock('../services/fleetService', () => ({
  listFleet: vi.fn().mockResolvedValue([]),
  getFleetAvailability: vi.fn().mockResolvedValue([]),
}));
vi.mock('../services/pickupsService', () => ({ getPickupsAvailability: vi.fn() }));
vi.mock('../services/assignmentService', () => ({
  createCompositeAssignment: vi.fn(),
}));
vi.mock('../services/messagingService', () => ({
  sendReservationMessage: vi.fn(),
  markMessageOpened: vi.fn(),
}));

/* Navegacao simulada */
const navigateMock = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: () => navigateMock,
}));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

/* Datas locais relativas a hoje, nunca fixas nem em UTC */
function dataLocal(dias = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return d.toLocaleDateString('en-CA');
}
const HOJE = dataLocal(0);
const AMANHA = dataLocal(1);

function unidade(over) {
  return { id: 'u1', name: 'Tour Pedra de Lume', unit_type: 'tour', status: 'active', ...over };
}

/* Reserva completa; sobrepoe-se o que interessa a cada teste */
function reserva(over) {
  return {
    id: 'aaaaaaaa-0001', unit_id: 'u1', status: 'confirmed', guests: 2, source: 'direct',
    check_in: HOJE, check_out: AMANHA, customer_name: 'Cliente Alfa', total_price: 100,
    notes_guest: '{}', units: { name: 'Tour Pedra de Lume' },
    ...over,
  };
}

const DUAS = [
  reserva({ id: 'aaaaaaaa-0001', status: 'confirmed', customer_name: 'Cliente Alfa' }),
  reserva({ id: 'bbbbbbbb-0002', status: 'pending', customer_name: 'Cliente Beta' }),
];

function carregaServicos({ reservas = DUAS, units = [unidade()], staff = [] } = {}) {
  listReservations.mockReset().mockResolvedValue(reservas);
  listUnits.mockReset().mockResolvedValue(units);
  listStaff.mockReset().mockResolvedValue(staff);
  changeStatus.mockReset().mockImplementation(async (id, status) => ({ ...reservas.find(r => r.id === id), status }));
  getReservation.mockReset().mockResolvedValue(reserva({ id: 'aaaaaaaa-0001', customer_email: 'alfa@exemplo.cv' }));
}

function servicosAFalhar() {
  const erro = new Error('falha de rede');
  listReservations.mockReset().mockRejectedValue(erro);
  listUnits.mockReset().mockRejectedValue(erro);
  listStaff.mockReset().mockRejectedValue(erro);
  changeStatus.mockReset().mockRejectedValue(erro);
  getReservation.mockReset().mockRejectedValue(erro);
}

function renderPagina(tipo) {
  useAuthStore.setState({ operator: tipo ? { operator_type: tipo } : null });
  return render(
    <MemoryRouter future={FUTURE}>
      <Reservations />
    </MemoryRouter>
  );
}

describe('Reservations', () => {
  let errSpy;
  let warnSpy;
  let esperaErros;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    navigateMock.mockReset();
    carregaServicos();
    esperaErros = false;
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    /* nenhum erro ou aviso no consolo, salvo no caso explicito de servicos a falhar */
    if (!esperaErros) expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    warnSpy.mockRestore();
    useAuthStore.setState({ operator: null });
  });

  it('enquanto carrega nao mostra 0 resultados', async () => {
    let soltar;
    listReservations.mockReset().mockReturnValue(new Promise((ok) => { soltar = ok; }));
    renderPagina('activity');
    expect(screen.getByRole('heading', { name: 'Reservas' })).toBeInTheDocument();
    expect(screen.queryByText('0 resultado(s)')).toBeNull();
    soltar(DUAS);
    expect(await screen.findByText('2 resultado(s)')).toBeInTheDocument();
  });

  describe('por tipo de operador', () => {
    it('atividade: título e colunas da tabela de tours', async () => {
      renderPagina('activity');
      expect(screen.getByRole('heading', { name: 'Reservas' })).toBeInTheDocument();
      expect(await screen.findByText('Tour')).toBeInTheDocument();
      expect(screen.getByText('Origem')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Manifesto' })).toBeInTheDocument();
      expect(screen.getAllByText('Cliente Alfa').length).toBeGreaterThan(0);
    });

    it('rent-a-car: título e colunas de viatura, levantamento e devolução', async () => {
      carregaServicos({
        reservas: [reserva({ customer_name: 'Cliente Alfa', status: 'confirmed' })],
        units: [unidade({ name: 'Carro 1', unit_type: 'vehicle', description: '{"brand":"Fiat","model":"Panda","plate":"S-01-AB"}' })],
      });
      renderPagina('rentacar');
      expect(screen.getByRole('heading', { name: 'Reservas' })).toBeInTheDocument();
      expect(await screen.findByText('Viatura')).toBeInTheDocument();
      expect(screen.getByText('Devolução')).toBeInTheDocument();
      expect(screen.getByText('Fiat Panda')).toBeInTheDocument();
      /* o cabecalho Levantamento tambem e um botao (ordenacao): a accao procura-se na linha */
      expect(within(screen.getAllByRole('row')[1]).getByRole('button', { name: 'Levantamento' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Manifesto' })).not.toBeInTheDocument();
    });

    it('restaurante: título e colunas de mesa, turno e ocasião', async () => {
      carregaServicos({
        reservas: [reserva({ customer_name: 'Cliente Alfa', start_time: '20:30:00' })],
        units: [unidade({ name: 'M3', unit_type: 'table', description: '{"number":3}' })],
      });
      renderPagina('restaurant');
      expect(screen.getByRole('heading', { name: 'Reservas' })).toBeInTheDocument();
      expect(await screen.findByText('Mesa')).toBeInTheDocument();
      expect(screen.getByText('Ocasião')).toBeInTheDocument();
      expect(screen.getByText('Mesa 3')).toBeInTheDocument();
      expect(screen.getByText('20:30')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Jantar' })).toBeInTheDocument();
    });

    it('hotel: título e cartões de reserva', async () => {
      renderPagina('hotel');
      expect(screen.getByRole('heading', { name: 'Reservas' })).toBeInTheDocument();
      expect(await screen.findByText('Cliente Alfa')).toBeInTheDocument();
      expect(screen.getByText('Cliente Beta')).toBeInTheDocument();
      expect(screen.queryByText('Tour')).not.toBeInTheDocument();
      expect(screen.queryByText('Viatura')).not.toBeInTheDocument();
    });

    it('tipo em falta: trata como hotel e mostra cartões', async () => {
      renderPagina(null);
      expect(screen.getByRole('heading', { name: 'Reservas' })).toBeInTheDocument();
      expect(await screen.findByText('Cliente Alfa')).toBeInTheDocument();
      expect(screen.queryByText('Tour')).not.toBeInTheDocument();
    });

    it('hotel sem reservas mostra a mensagem de vazio', async () => {
      carregaServicos({ reservas: [] });
      renderPagina('hotel');
      expect(await screen.findByText('Sem resultados')).toBeInTheDocument();
    });
  });

  describe('filtro de estado', () => {
    it('atividade: Confirmada esconde as outras e Todas volta a mostra-las', async () => {
      renderPagina('activity');
      await screen.findByText('Tour');
      expect(screen.getAllByText('Cliente Beta').length).toBeGreaterThan(0);
      expect(screen.getByText('2 resultado(s)')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Confirmada' }));
      expect(screen.getAllByText('Cliente Alfa').length).toBeGreaterThan(0);
      expect(screen.queryByText('Cliente Beta')).not.toBeInTheDocument();
      expect(screen.getByText('1 resultado(s)')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Todas' }));
      expect(screen.getAllByText('Cliente Beta').length).toBeGreaterThan(0);
      expect(screen.getByText('2 resultado(s)')).toBeInTheDocument();
    });

    it('hotel: Confirmada esconde as outras e Todas volta a mostra-las', async () => {
      renderPagina('hotel');
      await screen.findByText('Cliente Beta');

      fireEvent.click(screen.getByRole('button', { name: 'Confirmada' }));
      expect(screen.getByText('Cliente Alfa')).toBeInTheDocument();
      expect(screen.queryByText('Cliente Beta')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Todas' }));
      expect(screen.getByText('Cliente Beta')).toBeInTheDocument();
    });
  });

  describe('pagamento não concluído', () => {
    it('o chip mostra só a reserva abandonada e o seu estado diz Pagamento não concluído', async () => {
      carregaServicos({
        reservas: [
          reserva({ id: 'aaaaaaaa-0001', status: 'confirmed', customer_name: 'Cliente Alfa' }),
          reserva({ id: 'bbbbbbbb-0002', status: 'cancelled', cancel_reason: 'payment_not_completed', customer_name: 'Cliente Beta' }),
          reserva({ id: 'cccccccc-0003', status: 'cancelled', cancel_reason: null, customer_name: 'Cliente Gama' }),
        ],
      });
      renderPagina('hotel');
      await screen.findByText('Cliente Alfa');

      fireEvent.click(screen.getByRole('button', { name: 'Pagamento não concluído' }));
      expect(screen.getByText('Cliente Beta')).toBeInTheDocument();
      expect(screen.queryByText('Cliente Alfa')).not.toBeInTheDocument();
      expect(screen.queryByText('Cliente Gama')).not.toBeInTheDocument();
      /* o chip e o rotulo do cartao */
      expect(screen.getAllByText('Pagamento não concluído').length).toBe(2);
    });
  });

  describe('barra de filtros', () => {
    const TRES = [
      reserva({ id: 'aaaaaaaa-0001', unit_id: 'u1', status: 'confirmed', source: 'direct', check_in: HOJE, customer_name: 'Cliente Alfa' }),
      reserva({ id: 'bbbbbbbb-0002', unit_id: 'u2', status: 'pending', source: 'viator', check_in: AMANHA, customer_name: 'Cliente Beta', units: { name: 'Tour Salinas' } }),
      reserva({ id: 'cccccccc-0003', unit_id: 'u1', status: 'cancelled', source: 'viator', check_in: AMANHA, customer_name: 'Cliente Gama' }),
    ];
    const DUAS_UNIDADES = [unidade(), unidade({ id: 'u2', name: 'Tour Salinas' })];

    function carregaTres() {
      carregaServicos({ reservas: TRES, units: DUAS_UNIDADES });
    }

    function campoData(container) {
      return container.querySelector('input[type="date"]');
    }

    it('o estado e um grupo de botões aria-pressed, com Todas seleccionada por defeito', async () => {
      carregaTres();
      renderPagina('activity');
      await screen.findByText('Tour');
      /* so os chips tem aria-pressed (a tabela tem outros botoes, p.ex. a accao Check-in) */
      const chips = screen.getAllByRole('button').filter(b => b.hasAttribute('aria-pressed'));
      expect(chips.map(b => b.textContent)).toEqual(['Todas', 'Pendente', 'Confirmada', 'Check-in', 'Check-out', 'Cancelada', 'Pagamento não concluído']);
      expect(screen.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Confirmada' })).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(screen.getByRole('button', { name: 'Confirmada' }));
      expect(screen.getByRole('button', { name: 'Confirmada' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('atividade: o selector de tour filtra por unit_id e a contagem acompanha', async () => {
      carregaTres();
      renderPagina('activity');
      await screen.findByText('Tour');
      expect(screen.getByText('3 resultado(s)')).toBeInTheDocument();

      fireEvent.change(screen.getByDisplayValue('Todos os tours'), { target: { value: 'u2' } });
      expect(screen.getAllByText('Cliente Beta').length).toBeGreaterThan(0);
      expect(screen.queryByText('Cliente Alfa')).not.toBeInTheDocument();
      expect(screen.queryByText('Cliente Gama')).not.toBeInTheDocument();
      expect(screen.getByText('1 resultado(s)')).toBeInTheDocument();
    });

    it('atividade: o campo de data filtra por check_in (data local) e a contagem acompanha', async () => {
      carregaTres();
      const { container } = renderPagina('activity');
      await screen.findByText('Tour');

      fireEvent.change(campoData(container), { target: { value: AMANHA } });
      expect(campoData(container)).toHaveValue(AMANHA);
      expect(screen.queryByText('Cliente Alfa')).not.toBeInTheDocument();
      expect(screen.getAllByText('Cliente Beta').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Cliente Gama').length).toBeGreaterThan(0);
      expect(screen.getByText('2 resultado(s)')).toBeInTheDocument();
    });

    it('atividade: o selector de origem filtra por source', async () => {
      carregaTres();
      renderPagina('activity');
      await screen.findByText('Tour');

      fireEvent.change(screen.getByDisplayValue('Todas as origens'), { target: { value: 'viator' } });
      expect(screen.queryByText('Cliente Alfa')).not.toBeInTheDocument();
      expect(screen.getByText('2 resultado(s)')).toBeInTheDocument();
    });

    it('atividade: os filtros combinam-se e Limpar repoe todos', async () => {
      carregaTres();
      const { container } = renderPagina('activity');
      await screen.findByText('Tour');
      expect(screen.queryByRole('button', { name: 'Limpar' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Cancelada' }));
      fireEvent.change(screen.getByDisplayValue('Todos os tours'), { target: { value: 'u1' } });
      fireEvent.change(campoData(container), { target: { value: AMANHA } });
      fireEvent.change(screen.getByDisplayValue('Todas as origens'), { target: { value: 'viator' } });
      expect(screen.getByText('1 resultado(s)')).toBeInTheDocument();
      expect(screen.getAllByText('Cliente Gama').length).toBeGreaterThan(0);

      fireEvent.click(screen.getByRole('button', { name: 'Limpar' }));
      expect(screen.getByText('3 resultado(s)')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByDisplayValue('Todos os tours')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Todas as origens')).toBeInTheDocument();
      expect(campoData(container)).toHaveValue('');
      expect(screen.queryByRole('button', { name: 'Limpar' })).not.toBeInTheDocument();
    });

    it('hotel: o segundo bloco de estado também e aria-pressed e filtra', async () => {
      carregaTres();
      renderPagina('hotel');
      await screen.findByText('Cliente Alfa');
      expect(screen.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('3 resultado(s)')).toBeInTheDocument();
      /* o layout nao-actividade nao tem selectores nem data */
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Cancelada' }));
      expect(screen.getByRole('button', { name: 'Cancelada' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByText('Cliente Gama')).toBeInTheDocument();
      expect(screen.queryByText('Cliente Alfa')).not.toBeInTheDocument();
      expect(screen.getByText('1 resultado(s)')).toBeInTheDocument();
    });

    it('restaurante: estado e turno são grupos de botões aria-pressed independentes', async () => {
      carregaServicos({
        reservas: [
          reserva({ id: 'aaaaaaaa-0001', status: 'confirmed', start_time: '13:00:00', customer_name: 'Cliente Alfa' }),
          reserva({ id: 'bbbbbbbb-0002', status: 'confirmed', start_time: '20:30:00', customer_name: 'Cliente Beta' }),
        ],
        units: [unidade({ name: 'M1', unit_type: 'table', description: '{"number":1}' })],
      });
      renderPagina('restaurant');
      await screen.findByText('Mesa');
      expect(screen.getByRole('button', { name: 'Todos turnos' })).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(screen.getByRole('button', { name: 'Jantar' }));
      expect(screen.getByRole('button', { name: 'Jantar' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Todas' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByText('Cliente Alfa')).not.toBeInTheDocument();
      expect(screen.getAllByText('Cliente Beta').length).toBeGreaterThan(0);

      fireEvent.click(screen.getByRole('button', { name: 'Pendente' }));
      await waitFor(() => expect(screen.queryByText('Cliente Beta')).not.toBeInTheDocument());
      expect(screen.getByText('0 resultado(s)')).toBeInTheDocument();
    });
  });

  describe('accoes', () => {
    it('Nova reserva abre o formulário', async () => {
      renderPagina('activity');
      await screen.findByText('Tour');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Nova reserva' }));
      const dialogo = await screen.findByRole('dialog');
      expect(within(dialogo).getByRole('heading', { name: 'Nova reserva' })).toBeInTheDocument();
      fireEvent.click(within(dialogo).getByRole('button', { name: 'Fechar' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('local de recolha cheio ao gravar: mostra a mensagem e pede a lista outra vez', async () => {
      getPickupsAvailability.mockReset().mockResolvedValue([{
        pickup_point_id: 'p1', name: 'Hotel Morabeza', pickup_time: null, price: 0, remaining: null, price_basis: 'person',
      }]);
      createReservation.mockReset().mockRejectedValue({ response: { status: 409, data: { error: 'Este local de recolha já não tem lugares suficientes.', code: 'PICKUP_FULL' } } });
      renderPagina('activity');
      await screen.findByText('Tour');
      fireEvent.click(screen.getByRole('button', { name: 'Nova reserva' }));
      const dialogo = within(await screen.findByRole('dialog'));
      const mudar = (etiqueta, value) => fireEvent.change(dialogo.getByLabelText(etiqueta), { target: { value } });
      mudar(/^Tour \/ Actividade/, 'u1');
      mudar(/^Data do tour/, AMANHA);
      mudar(/^Cliente/, 'Maria Silva');
      mudar(/^Email/, 'maria@exemplo.cv');
      fireEvent.change(await dialogo.findByLabelText('Local de recolha'), { target: { value: 'p1' } });
      fireEvent.click(dialogo.getByRole('button', { name: 'Nova reserva' }));
      expect(await dialogo.findByText('Este local de recolha já não tem lugares suficientes.')).toBeInTheDocument();
      await waitFor(() => expect(getPickupsAvailability).toHaveBeenCalledTimes(2));
      expect(createReservation).toHaveBeenCalledWith(expect.objectContaining({ pickup_point_id: 'p1' }));
      await waitFor(() => expect(dialogo.queryByText('A carregar os locais de recolha...')).not.toBeInTheDocument());
      expect(dialogo.getByLabelText('Local de recolha')).toHaveValue('p1');
    });

    it('o botão Ver abre o detalhe da reserva', async () => {
      renderPagina('activity');
      await screen.findByText('Tour');
      fireEvent.click(screen.getAllByRole('button', { name: 'Ver' })[0]);
      expect(await screen.findByText('Detalhes da reserva')).toBeInTheDocument();
      expect(getReservation).toHaveBeenCalledWith('aaaaaaaa-0001');
      expect(await screen.findByText('alfa@exemplo.cv')).toBeInTheDocument();
    });

    it('atividade: avançar estado chama changeStatus com o próximo estado', async () => {
      renderPagina('activity');
      await screen.findByText('Tour');
      /* a reserva pendente (Cliente Beta) avanca para confirmada */
      fireEvent.click(screen.getAllByRole('button', { name: 'Confirmar' })[0]);
      await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('bbbbbbbb-0002', 'confirmed'));
      /* depois de actualizada deixa de haver reservas pendentes para confirmar */
      await waitFor(() => expect(screen.queryAllByRole('button', { name: 'Confirmar' })).toHaveLength(0));
    });

    /* Verificacao 2026-12-04: a rota do voucher nao existia e o erro so ia para a consola */
    it('atividade: Enviar voucher envia e confirma no ecra', async () => {
      sendVoucher.mockReset().mockResolvedValue({ data: null, message: 'Voucher enviado' });
      renderPagina('activity');
      await screen.findByText('Tour');
      fireEvent.click(screen.getAllByRole('button', { name: 'Enviar voucher' })[0]);
      await waitFor(() => expect(sendVoucher).toHaveBeenCalledWith('aaaaaaaa-0001'));
      expect(await screen.findByText('Voucher enviado a Cliente Alfa.')).toBeInTheDocument();
    });

    it('atividade: Enviar voucher sem email do cliente mostra o motivo', async () => {
      sendVoucher.mockReset().mockRejectedValue({ response: { status: 400, data: { error: 'A reserva não tem email do cliente.', code: 'NO_CUSTOMER_EMAIL' } } });
      renderPagina('activity');
      await screen.findByText('Tour');
      fireEvent.click(screen.getAllByRole('button', { name: 'Enviar voucher' })[0]);
      expect(await screen.findByText('A reserva não tem email do cliente.')).toBeInTheDocument();
    });

    it('restaurante: Sentar chama changeStatus com checked_in', async () => {
      carregaServicos({
        reservas: [reserva({ id: 'cccccccc-0003', status: 'confirmed', start_time: '13:00:00' })],
        units: [unidade({ name: 'M1', unit_type: 'table', description: '{"number":1}' })],
      });
      renderPagina('restaurant');
      fireEvent.click(await screen.findByRole('button', { name: 'Sentar' }));
      await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('cccccccc-0003', 'checked_in'));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Liberar mesa' })).toBeInTheDocument());
    });

    it('rent-a-car: Levantamento abre o modal de levantamento', async () => {
      carregaServicos({
        reservas: [reserva({ status: 'confirmed' })],
        units: [unidade({ name: 'Carro 1', unit_type: 'vehicle', description: '{}' })],
      });
      renderPagina('rentacar');
      await screen.findByText('Viatura');
      fireEvent.click(within(screen.getAllByRole('row')[1]).getByRole('button', { name: 'Levantamento' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
    });
  });

  describe('serviços a falhar', () => {
    it.each(['activity', 'rentacar', 'restaurant', 'hotel'])('%s: a página não rebenta', async (tipo) => {
      servicosAFalhar();
      esperaErros = true;
      renderPagina(tipo);
      expect(screen.getByRole('heading', { name: 'Reservas' })).toBeInTheDocument();
      await waitFor(() => expect(screen.getByText('Sem resultados')).toBeInTheDocument());
      expect(screen.getByRole('heading', { name: 'Reservas' })).toBeInTheDocument();
      expect(screen.getByText('0 resultado(s)')).toBeInTheDocument();
    });
  });
});

function formataDia(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

describe('Reservations: estilo Mare', () => {
  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    navigateMock.mockReset();
    carregaServicos();
  });
  afterEach(() => {
    cleanup();
    useAuthStore.setState({ operator: null });
  });

  it('o cabecalho traz o eyebrow Operacao (EN Operations)', async () => {
    const { container, unmount } = renderPagina('activity');
    await screen.findByText('Tour');
    expect(container.querySelector('[data-eyebrow]')).toHaveTextContent('Operação');
    unmount();
    useUiStore.setState({ lang: 'en' });
    const { container: c2 } = renderPagina('activity');
    await screen.findByText('Tour');
    expect(c2.querySelector('[data-eyebrow]')).toHaveTextContent('Operations');
  });

  it('a lista de atividades fica num cartao Mare, sem segundo contorno', async () => {
    renderPagina('activity');
    const tabela = await screen.findByRole('table');
    const cartao = tabela.closest('.rounded-\\[18px\\]');
    expect(cartao).not.toBeNull();
    expect(cartao).toHaveClass('bg-white', 'border', 'border-mare-card');
    expect(cartao.className).not.toMatch(/border-n-200|shadow-sm/);
  });

  it('data e total usam font-mono e a origem e uma pilula com o mesmo texto', async () => {
    renderPagina('activity');
    const tabela = within(await screen.findByRole('table'));
    expect(tabela.getAllByText(formataDia(HOJE))[0]).toHaveClass('font-mono', 'tabular-nums');
    expect(tabela.getAllByText('€100')[0]).toHaveClass('font-mono', 'tabular-nums');
    const origem = tabela.getAllByText('Directo')[0];
    expect(origem).toHaveClass('rounded-full');
    expect(origem).not.toHaveClass('font-mono');
    expect(origem.tagName).toBe('SPAN');
    expect(origem.closest('button')).toBeNull();
  });

  it('hotel: os cartoes de reserva usam as classes de cartao Mare', async () => {
    renderPagina('hotel');
    const nome = await screen.findByText('Cliente Alfa');
    const cartao = nome.closest('.rounded-\\[18px\\]');
    expect(cartao).not.toBeNull();
    expect(cartao).toHaveClass('bg-white', 'border', 'border-mare-card');
  });
});
