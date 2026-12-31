import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ReservationForm from '../components/reservations/ReservationForm';
import ReservationDetailModal from '../components/reservations/ReservationDetailModal';
import ReservationCard from '../components/reservations/ReservationCard';
import useUiStore from '../store/uiStore';
import { getReservation, changeStatus, deleteReservation, quoteReservation } from '../services/reservationsService';
import { getFleetAvailability } from '../services/fleetService';
import { getPickupsAvailability } from '../services/pickupsService';
import { precoEstimado } from '../utils/opcoesActividade';

/* Sem rede: so os servicos que estes componentes importam */
vi.mock('../services/reservationsService', () => ({
  getReservation: vi.fn(),
  changeStatus: vi.fn(),
  deleteReservation: vi.fn(),
  quoteReservation: vi.fn(),
}));
/* Sem rede: a secao de servicos de parceiros consulta as reservas de parceiro */
vi.mock('../services/partnerBookingsService', () => ({ listPartnerBookings: vi.fn(() => new Promise(() => {})), listAvailableOffers: vi.fn(), createPartnerBooking: vi.fn(), cancelPartnerBooking: vi.fn() }));
vi.mock('../services/fleetService', () => ({
  getFleetAvailability: vi.fn(),
}));
vi.mock('../services/pickupsService', () => ({ getPickupsAvailability: vi.fn() }));
vi.mock('../services/messagingService', () => ({
  sendReservationMessage: vi.fn(),
  markMessageOpened: vi.fn(),
}));

/* Datas locais relativas a hoje, nunca fixas nem em UTC */
function dataLocal(dias = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return d.toLocaleDateString('en-CA');
}
function formatada(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
const AMANHA = dataLocal(1);
const MAIS_QUATRO = dataLocal(4);

/* O campo que esta por baixo de uma etiqueta (a etiqueta e o campo partilham o mesmo bloco) */
function campo(texto) {
  const etiqueta = screen.getByText(texto);
  return etiqueta.parentElement.querySelector('input, select, textarea');
}
function botao(nome) {
  return screen.getByRole('button', { name: nome });
}
function preencher(texto, valor) {
  fireEvent.change(campo(texto), { target: { value: valor } });
}

describe('Formulário, detalhe e cartão de reserva', () => {
  let errSpy;
  let warnSpy;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    getReservation.mockReset();
    changeStatus.mockReset();
    deleteReservation.mockReset();
    quoteReservation.mockReset();
    /* por omissao a disponibilidade de buggys nunca responde: nenhuma actualizacao fora do teste */
    getFleetAvailability.mockReset().mockImplementation(() => new Promise(() => {}));
    getPickupsAvailability.mockReset().mockImplementation(() => new Promise(() => {}));
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    /* nenhum erro ou aviso no consolo */
    expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    warnSpy.mockRestore();
  });

  /* ---------------------------------------------------------------- */
  describe('ReservationForm', () => {
    const QUARTO = { id: 'u1', name: 'Quarto 1', base_price: 50 };
    const TOUR_SEM_HORARIOS = { id: 't1', name: 'Tour Norte', base_price: 25, description: 'Passeio' };
    const TOUR_COM_HORARIOS = {
      id: 't2', name: 'Tour Sul', base_price: 25,
      description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: 6 }] }),
    };
    const MESA = { id: 'm1', name: 'Mesa 4', base_price: 0 };
    const OPCOES = [
      { id: 'o2', name_pt: 'Grupo privado', name_en: 'Private group', type: 'per_group', price: 200 },
      { id: 'o1', name_pt: 'Por pessoa', name_en: 'Per person', type: 'per_person', price: 50, price_child: 30 },
      { id: 'o3', name_pt: 'Buggy 2h', name_en: 'Buggy 2h', type: 'per_vehicle', price: 90, seats: 2 },
    ];
    const TOUR_COM_OPCOES = {
      id: 't3', name: 'Buggy Sal', base_price: 25,
      description: JSON.stringify({ options: OPCOES, time_slots: [{ time: '09:00', capacity: 8 }] }),
    };

    function renderForm(over = {}) {
      const props = {
        reservation: null,
        units: [QUARTO, TOUR_SEM_HORARIOS, TOUR_COM_HORARIOS, MESA, TOUR_COM_OPCOES],
        operatorType: 'hotel',
        onSave: vi.fn(),
        onCancel: vi.fn(),
        loading: false,
        error: '',
        ...over,
      };
      render(<ReservationForm {...props} />);
      return props;
    }

    function preencherCliente() {
      preencher('Cliente', 'Maria Silva');
      preencher('Email', 'maria@exemplo.com');
    }

    it('hotel: mostra os campos de hoje e o botão de criar', () => {
      renderForm();
      for (const e of ['Unidade', 'Check-in', 'Check-out', 'Cliente', 'Email', 'Telefone', 'Nacionalidade', 'Hóspedes', 'Fonte', 'Notas internas']) {
        expect(screen.getByText(e)).toBeInTheDocument();
      }
      expect(campo('Hóspedes')).toHaveValue(1);
      expect(campo('Fonte')).toHaveValue('manual');
      expect(screen.getByText('Código ISO 2')).toBeInTheDocument();
      expect(screen.getByRole('checkbox')).not.toBeChecked();
      expect(botao('Nova reserva')).toBeInTheDocument();
      expect(botao('Cancelar')).toBeInTheDocument();
    });

    it('hotel: preencher e submeter entrega o objecto exacto (vazios incluidos, hóspedes número)', () => {
      const props = renderForm();
      preencher('Unidade', 'u1');
      preencher('Check-in', AMANHA);
      preencher('Check-out', MAIS_QUATRO);
      preencherCliente();
      preencher('Hóspedes', '3');
      fireEvent.click(botao('Nova reserva'));
      expect(props.onSave).toHaveBeenCalledTimes(1);
      expect(props.onSave).toHaveBeenCalledWith({
        unit_id: 'u1',
        customer_name: 'Maria Silva',
        customer_email: 'maria@exemplo.com',
        customer_phone: '',
        customer_country: '',
        check_in: AMANHA,
        check_out: MAIS_QUATRO,
        guests: 3,
        tour_time: '09:00',
        start_time: null,
        source: 'manual',
        notes: '',
        whatsapp_opt_in: false,
        fleet_id: null,
      });
    });

    it('hotel: todos os campos opcionais, fonte e consentimento de WhatsApp', () => {
      const props = renderForm();
      preencher('Unidade', 'u1');
      preencher('Check-in', AMANHA);
      preencher('Check-out', MAIS_QUATRO);
      preencherCliente();
      preencher('Telefone', '+238 900 0000');
      preencher('Nacionalidade', 'PT');
      preencher('Fonte', 'viator');
      preencher('Notas internas', 'Chega tarde');
      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.click(botao('Nova reserva'));
      expect(props.onSave).toHaveBeenCalledWith({
        unit_id: 'u1',
        customer_name: 'Maria Silva',
        customer_email: 'maria@exemplo.com',
        customer_phone: '+238 900 0000',
        customer_country: 'PT',
        check_in: AMANHA,
        check_out: MAIS_QUATRO,
        guests: 1,
        tour_time: '09:00',
        start_time: null,
        source: 'viator',
        notes: 'Chega tarde',
        whatsapp_opt_in: true,
        fleet_id: null,
      });
    });

    it('hotel: pre-visualiza o preço pelas noites', () => {
      renderForm();
      preencher('Unidade', 'u1');
      preencher('Check-in', AMANHA);
      preencher('Check-out', MAIS_QUATRO);
      expect(screen.getByText('3 noite(s)')).toBeInTheDocument();
      expect(screen.getByText('€150.00')).toBeInTheDocument();
    });

    it('a pré-visualização desconta a percentagem da semana, como o servidor', () => {
      const dia = (n) => { const d = new Date(`${AMANHA}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
      renderForm({ units: [{ ...QUARTO, base_price: 50, description: '{"discount_week":10}' }] });
      preencher('Unidade', 'u1');
      preencher('Check-in', AMANHA);
      preencher('Check-out', dia(6));
      expect(screen.getByText('€300.00')).toBeInTheDocument();
      preencher('Check-out', dia(7));
      expect(screen.getByText('€315.00')).toBeInTheDocument();
    });

    it('os campos obrigatórios mostram o asterisco (o componente de campo não passa required ao elemento)', () => {
      renderForm();
      for (const e of ['Unidade', 'Check-in', 'Check-out', 'Cliente', 'Email']) {
        expect(screen.getByText(e)).toHaveTextContent(`${e}*`);
      }
      for (const e of ['Telefone', 'Nacionalidade', 'Hóspedes', 'Fonte', 'Notas internas']) {
        expect(screen.getByText(e)).not.toHaveTextContent('*');
      }
      expect(campo('Check-out')).not.toHaveAttribute('min');
      preencher('Check-in', AMANHA);
      expect(campo('Check-out')).toHaveAttribute('min', AMANHA);
      expect(campo('Hóspedes')).toHaveAttribute('min', '1');
    });

    it('mostra o erro recebido por prop', () => {
      renderForm({ error: 'Unidade ocupada nessas datas' });
      expect(screen.getByText('Unidade ocupada nessas datas')).toBeInTheDocument();
    });

    it('sem erro não mostra caixa de erro', () => {
      renderForm();
      expect(screen.queryByText('Unidade ocupada nessas datas')).not.toBeInTheDocument();
    });

    it('a carregar o botão de submeter fica desactivado', () => {
      renderForm({ loading: true });
      expect(botao('Nova reserva')).toBeDisabled();
    });

    it('Cancelar chama onCancel e não submete', () => {
      const props = renderForm();
      fireEvent.click(botao('Cancelar'));
      expect(props.onCancel).toHaveBeenCalledTimes(1);
      expect(props.onSave).not.toHaveBeenCalled();
    });

    it('a fonte oferece as seis origens de hoje', () => {
      renderForm();
      const opcoes = within(campo('Fonte')).getAllByRole('option').map(o => [o.value, o.textContent]);
      expect(opcoes).toEqual([
        ['direct', 'Directa'],
        ['booking_com', 'Booking.com'],
        ['airbnb', 'Airbnb'],
        ['viator', 'Viator'],
        ['getyourguide', 'GetYourGuide'],
        ['manual', 'Manual'],
      ]);
    });

    it('a escolha de um buggy livre entra no objecto como fleet_id', async () => {
      getPickupsAvailability.mockResolvedValue([]);
      getFleetAvailability.mockReset().mockResolvedValue([
        { id: 'f1', name: 'Buggy 1', capacity: 4, available: true },
        { id: 'f2', name: 'Buggy 2', capacity: 4, available: false },
      ]);
      const props = renderForm({ operatorType: 'activity' });
      preencher('Tour / Actividade', 't1');
      preencher('Data do tour', AMANHA);
      fireEvent.click(await screen.findByRole('button', { name: /Buggy 1/ }));
      preencherCliente();
      fireEvent.click(botao('Nova reserva'));
      await waitFor(() => expect(props.onSave).toHaveBeenCalled());
      expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ fleet_id: 'f1', unit_id: 't1' }));
      expect(getFleetAvailability).toHaveBeenCalledWith('t1', AMANHA);
    });

    it('actividade sem horários: hora livre, data repetida na saída e hora nas notas', async () => {
      getPickupsAvailability.mockResolvedValue([]);
      const props = renderForm({ operatorType: 'activity' });
      preencher('Tour / Actividade', 't1');
      preencher('Data do tour', AMANHA);
      preencher('Hora', '10:30');
      preencherCliente();
      preencher('Hóspedes', '2');
      preencher('Notas internas', 'Vegetariano');
      expect(screen.getByText('2 pessoa(s)')).toBeInTheDocument();
      expect(screen.getByText('€50.00')).toBeInTheDocument();
      fireEvent.click(botao('Nova reserva'));
      await waitFor(() => expect(props.onSave).toHaveBeenCalled());
      expect(props.onSave).toHaveBeenCalledWith({
        unit_id: 't1',
        customer_name: 'Maria Silva',
        customer_email: 'maria@exemplo.com',
        customer_phone: '',
        customer_country: '',
        check_in: AMANHA,
        check_out: AMANHA,
        guests: 2,
        tour_time: '10:30',
        start_time: null,
        source: 'manual',
        notes: 'Hora: 10:30 | Vegetariano',
        whatsapp_opt_in: false,
        fleet_id: null,
      });
    });

    it('actividade com horários: escolhe um horário e o start_time acompanha-o', async () => {
      getPickupsAvailability.mockResolvedValue([]);
      const props = renderForm({ operatorType: 'activity' });
      preencher('Tour / Actividade', 't2');
      preencher('Data do tour', AMANHA);
      expect(within(campo('Horário')).getAllByRole('option').map(o => o.textContent)).toEqual([
        'Seleccionar horário...', '09:00 (8 lugares)', '14:00 (6 lugares)',
      ]);
      preencher('Horário', '14:00');
      preencherCliente();
      fireEvent.click(botao('Nova reserva'));
      await waitFor(() => expect(props.onSave).toHaveBeenCalled());
      expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({
        unit_id: 't2', check_in: AMANHA, check_out: AMANHA, tour_time: '14:00', start_time: '14:00', notes: 'Hora: 14:00',
      }));
    });

    it('actividade sem opções não mostra a escolha da opção nem os veiculos', () => {
      renderForm({ operatorType: 'activity' });
      preencher('Tour / Actividade', 't2');
      expect(screen.queryByText('Opção')).not.toBeInTheDocument();
      expect(screen.queryByText('Veículos')).not.toBeInTheDocument();
    });

    it('actividade com opções: comeca na mais barata, a previsão e a da opção e envia option_id', async () => {
      getPickupsAvailability.mockResolvedValue([]);
      const props = renderForm({ operatorType: 'activity' });
      preencher('Tour / Actividade', 't3');
      preencher('Data do tour', AMANHA);
      expect(within(campo('Opção')).getAllByRole('option').map(o => [o.value, o.textContent])).toEqual([
        ['o2', 'Grupo privado · €200 por grupo'],
        ['o1', 'Por pessoa · €50 por pessoa'],
        ['o3', 'Buggy 2h · €90 por veículo (2 lugares)'],
      ]);
      expect(campo('Opção')).toHaveValue('o1');
      preencher('Hóspedes', '2');
      expect(screen.getByText('€100.00')).toBeInTheDocument();
      expect(screen.queryByText('€50.00')).not.toBeInTheDocument();
      expect(screen.queryByText('Veículos')).not.toBeInTheDocument();
      preencher('Horário', '09:00');
      preencherCliente();
      fireEvent.click(botao('Nova reserva'));
      await waitFor(() => expect(props.onSave).toHaveBeenCalled());
      const enviado = props.onSave.mock.calls[0][0];
      expect(enviado).toMatchObject({ unit_id: 't3', guests: 2, option_id: 'o1', start_time: '09:00' });
      expect(enviado).not.toHaveProperty('vehicles');
    });

    it('opção por veiculo: mostra os veiculos (mínimo pelas pessoas), previsão = precoEstimado e envia vehicles', async () => {
      getPickupsAvailability.mockResolvedValue([]);
      const props = renderForm({ operatorType: 'activity' });
      preencher('Tour / Actividade', 't3');
      preencher('Data do tour', AMANHA);
      preencher('Opção', 'o3');
      preencher('Hóspedes', '5');
      expect(campo('Veículos')).toHaveValue(3);
      expect(campo('Veículos')).toHaveAttribute('min', '3');
      expect(campo('Veículos')).toHaveAttribute('max', '5');
      expect(screen.getByText('Mínimo 3, máximo 5')).toBeInTheDocument();
      const op = OPCOES[2];
      expect(screen.getByText(`€${precoEstimado(op, { adults: 5, vehicles: 3 }).toFixed(2)}`)).toBeInTheDocument();
      expect(screen.getByText('€270.00')).toBeInTheDocument();
      preencher('Veículos', '4');
      expect(screen.getByText(`€${precoEstimado(op, { adults: 5, vehicles: 4 }).toFixed(2)}`)).toBeInTheDocument();
      expect(screen.getByText('5 pessoa(s) · 4 veículo(s)')).toBeInTheDocument();
      preencher('Horário', '09:00');
      preencherCliente();
      fireEvent.click(botao('Nova reserva'));
      await waitFor(() => expect(props.onSave).toHaveBeenCalled());
      expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ unit_id: 't3', guests: 5, option_id: 'o3', vehicles: 4 }));
    });

    it('opção por veiculo: um pedido fora dos limites e corrigido na previsão (o campo tem min e max)', () => {
      renderForm({ operatorType: 'activity' });
      preencher('Tour / Actividade', 't3');
      preencher('Data do tour', AMANHA);
      preencher('Opção', 'o3');
      preencher('Hóspedes', '5');
      preencher('Veículos', '9');
      expect(screen.getByText('5 pessoa(s) · 5 veículo(s)')).toBeInTheDocument();
      expect(screen.getByText('€450.00')).toBeInTheDocument();
      preencher('Veículos', '1');
      expect(screen.getByText('5 pessoa(s) · 3 veículo(s)')).toBeInTheDocument();
      expect(screen.getByText('€270.00')).toBeInTheDocument();
    });

    it('opção por veiculo: o campo mostra o valor limitado que vai ser reservado', () => {
      renderForm({ operatorType: 'activity' });
      preencher('Tour / Actividade', 't3');
      preencher('Data do tour', AMANHA);
      preencher('Opção', 'o3');
      preencher('Hóspedes', '5');
      const veiculos = campo('Veículos');
      // a escrever o numero fica como foi escrito; ao sair do campo corrige-se
      fireEvent.focus(veiculos);
      fireEvent.change(veiculos, { target: { value: '10' } });
      expect(veiculos.value).toBe('10');
      fireEvent.blur(veiculos);
      expect(veiculos.value).toBe('5');
      expect(screen.getByText('5 pessoa(s) · 5 veículo(s)')).toBeInTheDocument();
      fireEvent.focus(veiculos);
      fireEvent.change(veiculos, { target: { value: '1' } });
      fireEvent.blur(veiculos);
      expect(veiculos.value).toBe('3');
      // sem foco (ex.: menos pessoas) o campo acompanha o limite
      preencher('Hóspedes', '2');
      expect(campo('Veículos').value).toBe('1');
    });

    it('opção por veiculo: menos pessoas baixa o mínimo e os veiculos acompanham', async () => {
      getPickupsAvailability.mockResolvedValue([]);
      const props = renderForm({ operatorType: 'activity' });
      preencher('Tour / Actividade', 't3');
      preencher('Data do tour', AMANHA);
      preencher('Opção', 'o3');
      preencher('Hóspedes', '4');
      expect(campo('Veículos')).toHaveValue(2);
      preencher('Veículos', '4');
      preencher('Hóspedes', '1');
      expect(campo('Veículos')).toHaveValue(1);
      expect(screen.getByText('€90.00')).toBeInTheDocument();
      preencher('Horário', '09:00');
      preencherCliente();
      fireEvent.click(botao('Nova reserva'));
      await waitFor(() => expect(props.onSave).toHaveBeenCalled());
      expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ option_id: 'o3', vehicles: 1, guests: 1 }));
    });

    it('em inglês as opções usam o nome e a unidade em inglês', () => {
      useUiStore.setState({ lang: 'en' });
      renderForm({ operatorType: 'activity' });
      preencher('Tour / Activity', 't3');
      expect(within(campo('Option')).getAllByRole('option').map(o => o.textContent)).toEqual([
        'Private group · €200 per group', 'Per person · €50 per person', 'Buggy 2h · €90 per vehicle (2 seats)',
      ]);
    });

    it('edição de uma reserva com opções não mostra a escolha da opção', () => {
      renderForm({
        operatorType: 'activity',
        reservation: { id: 'r9', unit_id: 't3', customer_name: 'Rui', customer_email: 'rui@exemplo.com', check_in: AMANHA, check_out: AMANHA, guests: 2 },
      });
      expect(screen.queryByText('Opção')).not.toBeInTheDocument();
    });

    it('restaurante: data e hora da reserva, sem pre-visualizacao de preço', () => {
      const props = renderForm({ operatorType: 'restaurant' });
      preencher('Unidade', 'm1');
      preencher('Data da reserva', AMANHA);
      expect(campo('Hora')).toHaveValue('19:00');
      preencher('Hora', '20:30');
      preencherCliente();
      preencher('Hóspedes', '4');
      expect(screen.queryByText(/pessoa\(s\)/)).not.toBeInTheDocument();
      fireEvent.click(botao('Nova reserva'));
      expect(props.onSave).toHaveBeenCalledWith({
        unit_id: 'm1',
        customer_name: 'Maria Silva',
        customer_email: 'maria@exemplo.com',
        customer_phone: '',
        customer_country: '',
        check_in: AMANHA,
        check_out: AMANHA,
        guests: 4,
        tour_time: '09:00',
        start_time: '20:30',
        source: 'manual',
        notes: '',
        whatsapp_opt_in: false,
        fleet_id: null,
      });
    });

    it('edição: parte dos valores da reserva, esconde o consentimento e mostra Guardar', () => {
      const reservation = {
        id: 'r1', unit_id: 'u1', customer_name: 'João Pires', customer_email: 'joao@exemplo.com',
        customer_phone: '+238 911', customer_country: 'DE', check_in: AMANHA, check_out: MAIS_QUATRO,
        guests: 2, start_time: '18:45:00', source: 'airbnb', notes: 'Nota antiga', fleet_id: 'f9',
      };
      const props = renderForm({ reservation });
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      expect(campo('Cliente')).toHaveValue('João Pires');
      expect(campo('Fonte')).toHaveValue('airbnb');
      expect(botao('Guardar')).toBeInTheDocument();
      preencher('Telefone', '+238 922');
      fireEvent.click(botao('Guardar'));
      expect(props.onSave).toHaveBeenCalledWith({
        unit_id: 'u1',
        customer_name: 'João Pires',
        customer_email: 'joao@exemplo.com',
        customer_phone: '+238 922',
        customer_country: 'DE',
        check_in: AMANHA,
        check_out: MAIS_QUATRO,
        guests: 2,
        tour_time: '18:45',
        start_time: null,
        source: 'airbnb',
        notes: 'Nota antiga',
        whatsapp_opt_in: false,
        fleet_id: 'f9',
      });
    });
  });

  /* Verificacao 2026-12-04: editar pessoas ou data nao recalculava o preco nem verificava lugares, a
     hora de um passeio voltava sempre a 09:00 e as notas ganhavam outro "Hora:" a cada gravacao */
  describe('ReservationForm: editar', () => {
    const TOUR = {
      id: 't2', name: 'Tour Sul', base_price: 40,
      description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: 6 }] }),
    };
    const RESERVA = {
      id: 'r1', unit_id: 't2', customer_name: 'Ana', customer_email: 'ana@exemplo.cv',
      check_in: AMANHA, check_out: AMANHA, guests: 2, start_time: '14:00:00', notes: 'Hora: 14:00 | Vegetariano', source: 'manual',
    };
    function renderEdicao(over = {}) {
      const props = { reservation: RESERVA, units: [TOUR], operatorType: 'activity', onSave: vi.fn(), onCancel: vi.fn(), loading: false, error: '', ...over };
      render(<ReservationForm {...props} />);
      return props;
    }

    it('parte da hora da reserva e nao repete o "Hora:" nas notas', () => {
      const props = renderEdicao();
      expect(campo('Horário')).toHaveValue('14:00');
      expect(campo('Notas internas')).toHaveValue('Vegetariano');
      fireEvent.click(botao('Guardar'));
      expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ start_time: '14:00', notes: 'Hora: 14:00 | Vegetariano' }));
    });

    it('sem mudar nada nao pede preco ao servidor nem mostra a previsao local', () => {
      renderEdicao();
      expect(quoteReservation).not.toHaveBeenCalled();
      expect(screen.queryByText('€80.00')).not.toBeInTheDocument();
    });

    it('mais pessoas: pede o preco ao servidor e mostra o antigo e o novo', async () => {
      quoteReservation.mockResolvedValue({ anterior: 80, novo: 240, recalculado: true, motivo: null });
      renderEdicao();
      preencher('Hóspedes', '6');
      await waitFor(() => expect(quoteReservation).toHaveBeenLastCalledWith('r1', {
        unit_id: 't2', check_in: AMANHA, check_out: AMANHA, guests: 6, start_time: '14:00',
      }));
      expect(await screen.findByText('Novo preço: €80.00 → €240.00')).toBeInTheDocument();
    });

    it('preco de canal: diz que se mantem e porque', async () => {
      quoteReservation.mockResolvedValue({ anterior: 80, novo: 80, recalculado: false, motivo: 'source' });
      renderEdicao();
      preencher('Hóspedes', '3');
      expect(await screen.findByText('O preço mantém-se (€80.00): preço do canal de venda.')).toBeInTheDocument();
    });

    it('reserva importada sem hora: grava outros campos sem escolher horario', () => {
      const props = renderEdicao({ reservation: { ...RESERVA, start_time: null, notes: '' } });
      expect(campo('Horário')).toHaveValue('');
      preencher('Telefone', '+238 911');
      fireEvent.click(botao('Guardar'));
      expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ customer_phone: '+238 911', start_time: '' }));
      expect(quoteReservation).not.toHaveBeenCalled();
    });

    it('restaurante sem hora guardada: abrir e gravar nao inventa as 19:00', () => {
      const props = renderEdicao({
        operatorType: 'restaurant', units: [{ id: 'm1', name: 'Mesa 4', base_price: 0 }],
        reservation: { ...RESERVA, unit_id: 'm1', start_time: null, notes: '' },
      });
      expect(campo('Hora')).toHaveValue('');
      fireEvent.click(botao('Guardar'));
      expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ start_time: '' }));
      expect(quoteReservation).not.toHaveBeenCalled();
    });

    it('sem vagas: mostra o aviso do servidor antes de gravar', async () => {
      quoteReservation.mockRejectedValue({ response: { status: 409, data: { error: 'Sem vagas neste horário', code: 'UNAVAILABLE' } } });
      renderEdicao();
      preencher('Hóspedes', '12');
      expect(await screen.findByText('Sem vagas neste horário')).toBeInTheDocument();
    });
  });

  /* ---------------------------------------------------------------- */
  describe('ReservationForm: local de recolha', () => {
    const horarios = { time_slots: [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: 6 }] };
    const TOUR = { id: 't2', name: 'Tour Sul', base_price: 25, description: JSON.stringify(horarios) };
    const TOUR_LIVRE = { id: 't1', name: 'Tour Norte', base_price: 25, description: 'Passeio' };
    const BUGGY = {
      id: 't3', name: 'Buggy Sal', base_price: 25,
      description: JSON.stringify({ ...horarios, options: [{ id: 'o3', name_pt: 'Buggy 2h', type: 'per_vehicle', price: 90, seats: 2 }] }),
    };
    const local = (over) => ({
      pickup_point_id: 'p1', name: 'Hotel Morabeza', address: null, minutes_before: 30, pickup_time: '08:30',
      price: 5, quota: null, remaining: null, price_basis: 'person', ...over,
    });
    const LOCAIS = [
      local(),
      local({ pickup_point_id: 'p2', name: 'Hotel Belorizonte', pickup_time: '08:15', price: 0, quota: 4, remaining: 1 }),
    ];

    function renderForm(over = {}) {
      const props = {
        reservation: null, units: [TOUR, TOUR_LIVRE, BUGGY], operatorType: 'activity',
        onSave: vi.fn(), onCancel: vi.fn(), loading: false, error: '', ...over,
      };
      const { rerender } = render(<ReservationForm {...props} />);
      return { ...props, mudarProps: (mais) => rerender(<ReservationForm {...props} {...mais} />) };
    }
    /* Actividade com horarios, dia e hora escolhidos, e o cliente preenchido */
    async function comLocais(unidade = 't2') {
      const props = renderForm();
      preencher('Tour / Actividade', unidade);
      preencher('Data do tour', AMANHA);
      preencher('Cliente', 'Maria Silva');
      preencher('Email', 'maria@exemplo.com');
      await screen.findByLabelText('Local de recolha');
      return props;
    }
    const gravar = () => fireEvent.click(botao('Nova reserva'));
    const AVISO = 'O local escolhido já não está disponível para esta reserva. Escolha outro local ou «Sem recolha».';

    it('so pede os locais com actividade, dia e um horario da actividade', async () => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      renderForm({ initial: { tour_time: '10:00' } });
      preencher('Tour / Actividade', 't2');
      preencher('Data do tour', AMANHA);
      expect(getPickupsAvailability).not.toHaveBeenCalled();
      expect(screen.queryByLabelText('Local de recolha')).not.toBeInTheDocument();
      preencher('Horário', '14:00');
      expect(await screen.findByLabelText('Local de recolha')).toHaveValue('');
      expect(getPickupsAvailability).toHaveBeenCalledTimes(1);
      expect(getPickupsAvailability).toHaveBeenCalledWith('t2', { date: AMANHA, time: '14:00', option: undefined, lang: 'pt' });
    });

    it('sem horarios manda so o dia; com opcao manda a opcao e, em alemao, lang en', async () => {
      getPickupsAvailability.mockResolvedValue([]);
      renderForm();
      preencher('Tour / Actividade', 't1');
      preencher('Data do tour', AMANHA);
      await waitFor(() => expect(getPickupsAvailability).toHaveBeenLastCalledWith('t1', { date: AMANHA, time: undefined, option: undefined, lang: 'pt' }));
      cleanup();
      useUiStore.setState({ lang: 'de' });
      renderForm({ initial: { unit_id: 't3', check_in: AMANHA, check_out: AMANHA } });
      await waitFor(() => expect(getPickupsAvailability).toHaveBeenLastCalledWith('t3', { date: AMANHA, time: '09:00', option: 'o3', lang: 'en' }));
    });

    it('uma resposta atrasada da hora anterior e ignorada', async () => {
      const respostas = {};
      getPickupsAvailability.mockImplementation((id, { time }) => new Promise((ok) => { respostas[time] = ok; }));
      renderForm({ initial: { unit_id: 't2', check_in: AMANHA, check_out: AMANHA } });
      preencher('Horário', '14:00');
      respostas['14:00']([local({ name: 'Local da tarde' })]);
      expect(await screen.findByRole('option', { name: /Local da tarde/ })).toBeInTheDocument();
      respostas['09:00']([local({ name: 'Local da manha' })]);
      await Promise.resolve();
      await waitFor(() => expect(screen.queryByRole('option', { name: /Local da manha/ })).not.toBeInTheDocument());
      expect(screen.getByRole('option', { name: /Local da tarde/ })).toBeInTheDocument();
    });

    it('actividade sem locais: nada de novo no ecra e o corpo de sempre', async () => {
      getPickupsAvailability.mockResolvedValue([]);
      const props = renderForm({ initial: { unit_id: 't2', check_in: AMANHA, check_out: AMANHA, customer_name: 'Ana', customer_email: 'ana@exemplo.cv' } });
      await waitFor(() => expect(getPickupsAvailability).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByText(/recolha/i)).not.toBeInTheDocument());
      gravar();
      expect(props.onSave).toHaveBeenCalledWith({
        unit_id: 't2', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', customer_phone: '', customer_country: '',
        check_in: AMANHA, check_out: AMANHA, guests: 1, tour_time: '09:00', start_time: '09:00', source: 'manual',
        notes: 'Hora: 09:00', whatsapp_opt_in: false, fleet_id: null,
      });
    });

    it('cada local mostra hora, preco com a base e lugares; sem lugares para todos fica desactivado', async () => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      await comLocais();
      const opcoes = () => within(screen.getByLabelText('Local de recolha')).getAllByRole('option');
      expect(opcoes().map((o) => [o.textContent, o.disabled])).toEqual([
        ['Sem recolha', false],
        ['Hotel Morabeza · 08:30 · €5.00 por pessoa', false],
        ['Hotel Belorizonte · 08:15 · recolha gratuita · lugares livres: 1', false],
      ]);
      preencher('Hóspedes', '2');
      expect(opcoes().map((o) => o.disabled)).toEqual([false, false, true]);
    });

    it('o local escolhido segue em pickup_point_id, entra na estimativa e nenhum total e enviado', async () => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      const props = await comLocais();
      preencher('Hóspedes', '2');
      expect(screen.queryByText('Total estimado')).not.toBeInTheDocument();
      preencher('Local de recolha', 'p1');
      expect(screen.getByText('Local de recolha: Hotel Morabeza').parentElement).toHaveTextContent('€10.00');
      expect(screen.getByText('Total estimado').parentElement).toHaveTextContent('€60.00');
      gravar();
      const corpo = props.onSave.mock.calls[0][0];
      expect(corpo).toMatchObject({ unit_id: 't2', guests: 2, start_time: '09:00', pickup_point_id: 'p1' });
      expect(Object.keys(corpo).filter((k) => /total|price|amount/.test(k))).toEqual([]);
    });

    it('sem recolha escolhida o corpo nao leva pickup_point_id', async () => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      const props = await comLocais();
      gravar();
      expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('pickup_point_id');
    });

    it('preco por viatura multiplica pelos veiculos da reserva', async () => {
      getPickupsAvailability.mockResolvedValue([local({ price: 20, price_basis: 'vehicle' })]);
      await comLocais('t3');
      preencher('Hóspedes', '3');
      preencher('Local de recolha', 'p1');
      expect(screen.getByRole('option', { name: /€20\.00 por viatura/ })).toBeInTheDocument();
      expect(screen.getByText('Total estimado').parentElement).toHaveTextContent('€220.00');
    });

    it('mais pessoas do que os lugares do local: avisa, mantem a escolha e nao deixa gravar', async () => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      const props = await comLocais();
      preencher('Local de recolha', 'p2');
      preencher('Hóspedes', '2');
      expect(screen.getByRole('alert')).toHaveTextContent(AVISO);
      expect(campo('Local de recolha')).toHaveValue('p2');
      gravar();
      expect(props.onSave).not.toHaveBeenCalled();
      expect(campo('Local de recolha')).toHaveFocus();
      preencher('Local de recolha', '');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      gravar();
      expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('pickup_point_id');
    });

    it('outra hora sem esse local: o nome continua la, com o aviso, e nao grava', async () => {
      getPickupsAvailability.mockImplementation(async (id, { time }) => (time === '09:00' ? LOCAIS : [LOCAIS[1]]));
      const props = await comLocais();
      preencher('Local de recolha', 'p1');
      preencher('Horário', '14:00');
      gravar(); // ainda sem resposta: tambem nao segue
      expect(await screen.findByText(AVISO)).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'Hotel Morabeza' })).toBeDisabled();
      expect(campo('Local de recolha')).toHaveValue('p1');
      gravar();
      expect(props.onSave).not.toHaveBeenCalled();
    });

    it('outra actividade volta a Sem recolha, mesmo que tenha o mesmo local', async () => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      const props = await comLocais();
      preencher('Local de recolha', 'p1');
      preencher('Tour / Actividade', 't3');
      expect(await screen.findByLabelText('Local de recolha')).toHaveValue('');
      preencher('Tour / Actividade', 't2');
      expect(await screen.findByLabelText('Local de recolha')).toHaveValue('');
      gravar();
      expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('pickup_point_id');
    });

    it('gravar com a lista a caminho espera por ela: sem locais segue sozinho', async () => {
      const pedidos = respostasAMao();
      const props = renderForm({ initial: COMPLETO });
      gravar();
      expect(botao('Nova reserva')).toBeDisabled();
      expect(props.onSave).not.toHaveBeenCalled();
      pedidos[0].ok([]);
      await waitFor(() => expect(props.onSave).toHaveBeenCalledTimes(1));
      expect(botao('Nova reserva')).toBeEnabled();
    });

    it('num browser sem requestSubmit (Safari 15) tambem segue sozinho', async () => {
      const original = HTMLFormElement.prototype.requestSubmit;
      HTMLFormElement.prototype.requestSubmit = undefined;
      try {
        const pedidos = respostasAMao();
        const props = renderForm({ initial: COMPLETO });
        gravar();
        pedidos[0].ok([]);
        await waitFor(() => expect(props.onSave).toHaveBeenCalledTimes(1));
      } finally {
        HTMLFormElement.prototype.requestSubmit = original;
      }
    });

    it('sem requestSubmit, um campo obrigatorio apagado durante a espera nao deixa gravar', async () => {
      const original = HTMLFormElement.prototype.requestSubmit;
      HTMLFormElement.prototype.requestSubmit = undefined;
      const reportar = vi.spyOn(HTMLFormElement.prototype, 'reportValidity');
      try {
        const pedidos = respostasAMao();
        const props = renderForm({ initial: COMPLETO });
        gravar();
        const nome = document.querySelector('form input[required]');
        fireEvent.change(nome, { target: { value: '' } });
        expect(nome).toBeInvalid();
        pedidos[0].ok([]);
        await waitFor(() => expect(reportar).toHaveBeenCalled());
        expect(props.onSave).not.toHaveBeenCalled();
      } finally {
        reportar.mockRestore();
        HTMLFormElement.prototype.requestSubmit = original;
      }
    });

    it.each([
      ['com locais, para no campo', (p) => p.ok(LOCAIS), () => campo('Local de recolha')],
      ['com falha, para no aviso', (p) => p.falha(new Error('rede')), () => screen.getByRole('alert').parentElement],
    ])('gravar com a lista a caminho: %s', async (_nome, responder, foco) => {
      const pedidos = respostasAMao();
      const props = renderForm({ initial: COMPLETO });
      gravar();
      responder(pedidos[0]);
      await waitFor(() => expect(botao('Nova reserva')).toBeEnabled());
      expect(props.onSave).not.toHaveBeenCalled();
      expect(foco()).toHaveFocus();
      gravar();
      expect(props.onSave).toHaveBeenCalledTimes(1);
    });

    it('a lista falha com um local ja escolhido: diz para escolher «Sem recolha» ou tentar de novo', async () => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      const props = await comLocais();
      preencher('Local de recolha', 'p1');
      getPickupsAvailability.mockRejectedValue(new Error('rede'));
      preencher('Horário', '14:00');
      expect(await screen.findByText('Não foi possível carregar os locais de recolha. Escolha «Sem recolha» ou tente de novo.')).toBeInTheDocument();
      expect(screen.queryByText(/pode ser gravada/)).toBeNull();
      gravar();
      expect(props.onSave).not.toHaveBeenCalled();
      preencher('Local de recolha', '');
      expect(screen.getByText(/a reserva pode ser gravada sem recolha/)).toBeInTheDocument();
      gravar();
      expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('pickup_point_id');
    });

    it('a morada do local aparece na lista e por baixo do campo', async () => {
      getPickupsAvailability.mockResolvedValue([local({ address: 'Rua 1 de Junho, Santa Maria' })]);
      await comLocais();
      expect(screen.getByRole('option', { name: 'Hotel Morabeza · Rua 1 de Junho, Santa Maria · 08:30 · €5.00 por pessoa' })).toBeInTheDocument();
      preencher('Local de recolha', 'p1');
      expect(campo('Local de recolha')).toHaveAccessibleDescription('Rua 1 de Junho, Santa Maria · 08:30 · €5.00 por pessoa');
    });

    it('recolha depois da hora da saida: diz que e na vespera, com o dia', async () => {
      const cedo = { ...TOUR, description: JSON.stringify({ time_slots: [{ time: '05:00', capacity: 8 }] }) };
      getPickupsAvailability.mockResolvedValue([local({ pickup_time: '23:00' })]);
      renderForm({ units: [cedo], initial: { unit_id: 't2', check_in: '2027-01-15', check_out: '2027-01-15', tour_time: '05:00' } });
      expect(await screen.findByRole('option', { name: 'Hotel Morabeza · 23:00 na véspera (14 de janeiro) · €5.00 por pessoa' })).toBeInTheDocument();
    });

    it('com saidas a lista de horas nao mostra os lugares do horario', () => {
      renderForm({ units: [{ ...TOUR, uses_departures: true }], initial: { unit_id: 't2' } });
      expect(within(campo('Horário')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Seleccionar horário...', '09:00', '14:00']);
    });

    describe('actividade so com preco privado', () => {
      const privado = (meta) => ({ id: 'tp', name: 'Barco privado', base_price: 0, description: JSON.stringify({ ...horarios, ...meta }) });
      const abrir = (unit, guests) => renderForm({ units: [unit], initial: { unit_id: 'tp', check_in: AMANHA, check_out: AMANHA, guests } });
      const ESCALOES = [{ pax_min: 1, pax_max: 4, price: 120 }, { pax_min: 5, pax_max: 8, price: 200 }];

      it.each([
        ['preco fixo', { price_private: 150 }, 3, '€150.00'],
        ['escalao do grupo', { price_tiers: ESCALOES }, 5, '€200.00'],
      ])('a estimativa e o total do grupo, com a recolha pela base do servidor: %s', async (_n, meta, pessoas, total) => {
        getPickupsAvailability.mockResolvedValue([local({ price: 20, price_basis: 'vehicle' })]);
        abrir(privado(meta), pessoas);
        await screen.findByLabelText('Local de recolha');
        expect(screen.getByText(total)).toBeInTheDocument();
        preencher('Local de recolha', 'p1');
        expect(screen.getByText('Local de recolha: Hotel Morabeza').parentElement).toHaveTextContent('€20.00');
      });

      it('sem preco para o grupo diz isso, nunca €0.00', () => {
        abrir(privado({ price_tiers: ESCALOES }), 9);
        expect(screen.getByText('Sem preço para este grupo.')).toBeInTheDocument();
        expect(screen.queryByText('€0.00')).toBeNull();
      });

      it('com preco por pessoa continua a ser por pessoa', () => {
        abrir({ ...privado({ price_private: 150 }), base_price: 30 }, 2);
        expect(screen.getByText('€60.00')).toBeInTheDocument();
      });
    });

    it('a lista falha: uma frase, repetir, e a reserva grava-se sem recolha', async () => {
      getPickupsAvailability.mockRejectedValueOnce(new Error('rede')).mockResolvedValue(LOCAIS);
      const props = renderForm({ initial: { unit_id: 't2', check_in: AMANHA, check_out: AMANHA, customer_name: 'Ana', customer_email: 'ana@exemplo.cv' } });
      expect(await screen.findByText('Não foi possível carregar os locais de recolha; a reserva pode ser gravada sem recolha.')).toBeInTheDocument();
      gravar();
      expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('pickup_point_id');
      fireEvent.click(botao('Tentar de novo'));
      expect(await screen.findByLabelText('Local de recolha')).toBeInTheDocument();
      expect(screen.queryByText(/Não foi possível carregar/)).not.toBeInTheDocument();
    });

    it.each(['PICKUP_FULL', 'INVALID_PICKUP'])('%s ao gravar: mostra a mensagem e pede a lista outra vez, sem perder nada', async (codigo) => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      const props = await comLocais();
      preencher('Local de recolha', 'p1');
      gravar();
      const antes = getPickupsAvailability.mock.calls.length;
      getPickupsAvailability.mockResolvedValue([LOCAIS[1]]);
      props.mudarProps({ error: 'Mensagem do servidor', errorCode: codigo });
      expect(screen.getByText('Mensagem do servidor')).toBeInTheDocument();
      expect(await screen.findByText(AVISO)).toBeInTheDocument();
      expect(getPickupsAvailability).toHaveBeenCalledTimes(antes + 1);
      expect(campo('Cliente')).toHaveValue('Maria Silva');
    });

    it('um erro que nao e da recolha nao pede a lista outra vez', async () => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      const props = await comLocais();
      const antes = getPickupsAvailability.mock.calls.length;
      props.mudarProps({ error: 'Sem vagas neste horário', errorCode: 'UNAVAILABLE' });
      expect(getPickupsAvailability).toHaveBeenCalledTimes(antes);
    });

    /* Respostas pela ordem dos pedidos, para as dar quando o teste quiser */
    function respostasAMao() {
      const pedidos = [];
      getPickupsAvailability.mockImplementation(() => new Promise((ok, falha) => { pedidos.push({ ok, falha }); }));
      return pedidos;
    }
    const COMPLETO = { unit_id: 't2', check_in: AMANHA, check_out: AMANHA, customer_name: 'Ana', customer_email: 'ana@exemplo.cv' };

    it('voltar a mesma hora nao aproveita a resposta antiga: espera pela nova', async () => {
      const pedidos = respostasAMao();
      const props = renderForm({ initial: COMPLETO });
      pedidos[0].ok(LOCAIS);
      await screen.findByLabelText('Local de recolha');
      preencher('Local de recolha', 'p1');
      preencher('Horário', '14:00');
      preencher('Horário', '09:00');
      expect(pedidos).toHaveLength(3);
      expect(screen.queryByRole('option', { name: /€5\.00/ })).not.toBeInTheDocument();
      gravar();
      expect(props.onSave).not.toHaveBeenCalled();
      pedidos[2].ok([LOCAIS[1]]);
      expect(await screen.findByText(AVISO)).toBeInTheDocument();
    });

    it('a primeira carga diz que esta a carregar; sem locais nao fica nada, nem ao mudar de dia', async () => {
      const pedidos = respostasAMao();
      renderForm({ initial: COMPLETO });
      expect(screen.getByRole('status')).toHaveTextContent('A carregar os locais de recolha...');
      pedidos[0].ok([]);
      await waitFor(() => expect(screen.queryByText(/recolha/i)).not.toBeInTheDocument());
      preencher('Data do tour', MAIS_QUATRO);
      expect(pedidos).toHaveLength(2);
      expect(screen.queryByText(/recolha/i)).not.toBeInTheDocument();
    });

    it('com o campo das pessoas vazio conta uma pessoa', async () => {
      getPickupsAvailability.mockResolvedValue([LOCAIS[1], local({ pickup_point_id: 'p3', name: 'Cheio', remaining: 0 })]);
      await comLocais();
      preencher('Hóspedes', '');
      expect(screen.getByRole('option', { name: /Cheio/ })).toBeDisabled();
      expect(screen.getByRole('option', { name: /Hotel Belorizonte/ })).toBeEnabled();
    });

    it('com um local escolhido, a falha da lista descreve o campo e a recusa ao gravar e anunciada', async () => {
      getPickupsAvailability.mockResolvedValue(LOCAIS);
      const props = await comLocais();
      preencher('Local de recolha', 'p1');
      getPickupsAvailability.mockRejectedValue(new Error('rede'));
      preencher('Horário', '14:00');
      const falha = await screen.findByText(/Não foi possível carregar os locais/);
      expect(campo('Local de recolha')).toHaveAccessibleDescription(falha.textContent);
      props.mudarProps({ error: 'Sem vagas neste horário', errorCode: 'UNAVAILABLE' });
      expect(screen.getByText('Sem vagas neste horário')).toHaveAttribute('role', 'alert');
    });

    it.each([['com locais', LOCAIS], ['sem locais', []]])('repetir a lista nao perde o foco quando o botao desaparece (%s)', async (_nome, lista) => {
      const pedidos = respostasAMao();
      renderForm({ initial: COMPLETO });
      pedidos[0].falha(new Error('rede'));
      const repetir = await screen.findByRole('button', { name: 'Tentar de novo' });
      repetir.focus();
      fireEvent.click(repetir);
      expect(repetir).not.toBeInTheDocument();
      expect(document.body).not.toHaveFocus();
      expect(document.activeElement).toHaveTextContent('A carregar os locais de recolha...');
      pedidos[1].ok(lista);
      await waitFor(() => expect(screen.queryByText('A carregar os locais de recolha...')).not.toBeInTheDocument());
      expect(document.body).not.toHaveFocus();
    });

    describe('ao editar', () => {
      const RESERVA = {
        id: 'r1', unit_id: 't2', customer_name: 'Ana', customer_email: 'ana@exemplo.cv', check_in: AMANHA, check_out: AMANHA,
        guests: 2, start_time: '09:00:00', notes: '', source: 'manual',
        pickup_point_id: 'p1', pickup_name: 'Hotel Morabeza', pickup_time: '08:30:00',
      };

      it('mostra o local gravado em texto, sem campo, e nao o envia', () => {
        const props = renderForm({ reservation: RESERVA });
        expect(screen.getByText('Local de recolha').parentElement).toHaveTextContent('Hotel Morabeza · 08:30');
        expect(campo('Local de recolha')).toBeNull();
        expect(getPickupsAvailability).not.toHaveBeenCalled();
        fireEvent.click(botao('Guardar'));
        expect(props.onSave.mock.calls[0][0]).not.toHaveProperty('pickup_point_id');
      });

      it('sem recolha gravada nao mostra nada', () => {
        renderForm({ reservation: { ...RESERVA, pickup_point_id: null, pickup_name: null, pickup_time: null } });
        expect(screen.queryByText('Local de recolha')).not.toBeInTheDocument();
      });

      it('pickup_removido: diz que a nova actividade nao tem o local e que a recolha sai', async () => {
        quoteReservation.mockResolvedValue({ anterior: 60, novo: 50, recalculado: true, motivo: null, pickup_removido: true });
        renderForm({ reservation: RESERVA });
        preencher('Tour / Actividade', 't1');
        expect(await screen.findByText('A nova actividade não tem este local de recolha. Ao gravar, a recolha sai da reserva.')).toBeInTheDocument();
      });
    });
  });

  describe('ReservationDetailModal', () => {
    const COMPLETA = {
      id: 'abcdef12-3456-7890', status: 'confirmed', source: 'viator',
      units: { name: 'Tour Norte', unit_type: 'tour' },
      total_price: 123.4, amount_paid: 50,
      check_in: AMANHA, check_out: MAIS_QUATRO, start_time: '19:30:00', guests: 3,
      payment_status: 'paid', payment_method: 'vinti4',
      customer_name: 'Maria Silva', customer_email: 'maria@exemplo.com', customer_phone: '+238 900 0000', customer_country: 'PT',
      fleet: { name: 'Buggy 1', capacity: 4 },
      notes: 'Chega tarde',
      created_at: new Date().toISOString(),
    };

    function renderDetalhe(over = {}) {
      const props = { reservationId: 'abcdef12-3456-7890', open: true, onClose: vi.fn(), ...over };
      render(<ReservationDetailModal {...props} />);
      return props;
    }

    /* Verificacao 2026-12-04: as notas da equipa (vendedor da praia, reembolsos) nao apareciam em lado nenhum */
    it('mostra as notas da equipa, sem a lista de verificacao guardada em JSON', async () => {
      getReservation.mockResolvedValue({ ...COMPLETA, notes_internal: '{"kms":120}\nVendedor: Rui (Praia)\nReembolso PayPal 20 EUR' });
      renderDetalhe();
      expect(await screen.findByText('Notas da equipa')).toBeInTheDocument();
      expect(screen.getByText(/Vendedor: Rui \(Praia\)/)).toBeInTheDocument();
      expect(screen.queryByText(/kms/)).not.toBeInTheDocument();
    });

    it('sem notas da equipa (ou so JSON) nao mostra o bloco', async () => {
      getReservation.mockResolvedValue({ ...COMPLETA, notes_internal: '{"kms":120}' });
      renderDetalhe();
      await screen.findByText('Maria Silva');
      expect(screen.queryByText('Notas da equipa')).not.toBeInTheDocument();
    });

    /* Valor por baixo de um rotulo do detalhe */
    const valorDe = (rotulo) => screen.getByText(rotulo).nextElementSibling;

    it('com recolha mostra o local, a hora e o preco da recolha', async () => {
      getReservation.mockResolvedValue({ ...COMPLETA, pickup_name: 'Hotel A', pickup_time: '08:30:00', pickup_price: 5, pickup_total: 10 });
      renderDetalhe();
      await screen.findByText('Maria Silva');
      expect(valorDe('Local de recolha')).toHaveTextContent(/^Hotel A · 08:30$/);
      expect(valorDe('Preço da recolha')).toHaveTextContent(/^€10.00$/);
    });

    it('recolha depois da hora da saida: diz que e na vespera, com o dia', async () => {
      getReservation.mockResolvedValue({ ...COMPLETA, check_in: '2027-01-15', start_time: '05:00:00', pickup_name: 'Hotel A', pickup_time: '23:00:00' });
      renderDetalhe();
      await screen.findByText('Maria Silva');
      expect(valorDe('Local de recolha')).toHaveTextContent(/^Hotel A · 23:00 na véspera \(14 de janeiro\)$/);
    });

    it('recolha gratuita e sem hora: so o nome do local', async () => {
      getReservation.mockResolvedValue({ ...COMPLETA, pickup_name: 'Hotel A', pickup_time: null, pickup_price: 0, pickup_total: 0 });
      renderDetalhe();
      await screen.findByText('Maria Silva');
      expect(valorDe('Local de recolha')).toHaveTextContent(/^Hotel A$/);
      expect(screen.queryByText('Preço da recolha')).not.toBeInTheDocument();
    });

    it('sem recolha nao ha nenhuma linha dela', async () => {
      getReservation.mockResolvedValue({ ...COMPLETA, pickup_name: null, pickup_time: null, pickup_total: null });
      renderDetalhe();
      await screen.findByText('Maria Silva');
      expect(screen.queryByText(/recolha/i)).not.toBeInTheDocument();
    });

    it('pede a reserva pelo id e mostra todos os campos', async () => {
      getReservation.mockResolvedValue(COMPLETA);
      renderDetalhe();
      expect(await screen.findByText('Maria Silva')).toBeInTheDocument();
      expect(getReservation).toHaveBeenCalledWith('abcdef12-3456-7890');
      expect(screen.getByRole('heading', { name: 'Detalhes da reserva' })).toBeInTheDocument();
      expect(screen.getByText('Confirmada')).toBeInTheDocument();
      expect(screen.getByText('Viator')).toBeInTheDocument();
      expect(screen.getByText('#abcdef12')).toBeInTheDocument();
      expect(screen.getByText('Tour Norte')).toBeInTheDocument();
      expect(screen.getByText('tour')).toBeInTheDocument();
      expect(screen.getByText('€123.40')).toBeInTheDocument();
      expect(screen.getByText('Pago: €50.00')).toBeInTheDocument();
      expect(screen.getByText(formatada(AMANHA))).toBeInTheDocument();
      expect(screen.getByText(formatada(MAIS_QUATRO))).toBeInTheDocument();
      expect(screen.getByText('19:30')).toBeInTheDocument();
      expect(screen.getByText('3')).toBeInTheDocument();
      expect(screen.getByText('VINTI4')).toBeInTheDocument();
      expect(screen.getByText('maria@exemplo.com')).toBeInTheDocument();
      expect(screen.getByText('+238 900 0000')).toBeInTheDocument();
      expect(screen.getByText('PT')).toBeInTheDocument();
      expect(screen.getByText('Buggy 1 (4 lugares)')).toBeInTheDocument();
      expect(screen.getByText('Chega tarde')).toBeInTheDocument();
      for (const e of ['Check-in', 'Check-out', 'Hora', 'Hóspedes', 'Estado do pagamento', 'Método de pagamento', 'Cliente', 'Email', 'Telefone', 'Viatura', 'Notas', 'Criada em']) {
        expect(screen.getByText(e)).toBeInTheDocument();
      }
    });

    it('o estado do pagamento aparece traduzido', async () => {
      getReservation.mockResolvedValue(COMPLETA);
      renderDetalhe();
      expect(await screen.findByText('Maria Silva')).toBeInTheDocument();
      expect(screen.getByText('Pago')).toBeInTheDocument();
    });

    it('as ações de WhatsApp aparecem conforme o estado da reserva', async () => {
      getReservation.mockResolvedValue(COMPLETA);
      renderDetalhe();
      expect(await screen.findByText('Maria Silva')).toBeInTheDocument();
      expect(botao('Confirmação')).toBeEnabled();
      expect(botao('Lembrete')).toBeEnabled();
    });

    it('no mesmo dia não repete a saída e sem extras esconde os blocos opcionais', async () => {
      getReservation.mockResolvedValue({
        id: 'x1', status: 'pending', source: 'manual', units: { name: 'Quarto 1' }, total_price: 80,
        check_in: AMANHA, check_out: AMANHA, guests: 2, customer_name: 'Rui Rosa',
      });
      renderDetalhe({ reservationId: 'x1' });
      expect(await screen.findByText('Rui Rosa')).toBeInTheDocument();
      expect(screen.queryByText('Check-out')).not.toBeInTheDocument();
      expect(screen.queryByText('Hora')).not.toBeInTheDocument();
      expect(screen.queryByText('Viatura')).not.toBeInTheDocument();
      expect(screen.queryByText('Notas')).not.toBeInTheDocument();
      expect(screen.queryByText('Estado do pagamento')).not.toBeInTheDocument();
      expect(screen.getByText('Pendente')).toBeInTheDocument();
    });

    it('mostra o erro do servidor', async () => {
      getReservation.mockRejectedValue({ response: { data: { error: 'Reserva não encontrada' } } });
      renderDetalhe();
      expect(await screen.findByText('Reserva não encontrada')).toBeInTheDocument();
    });

    it('fechar chama onClose', async () => {
      getReservation.mockResolvedValue(COMPLETA);
      const props = renderDetalhe();
      expect(await screen.findByText('Maria Silva')).toBeInTheDocument();
      fireEvent.click(botao('Fechar'));
      expect(props.onClose).toHaveBeenCalledTimes(1);
    });

    it('fechado não pede a reserva', () => {
      renderDetalhe({ open: false });
      expect(getReservation).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  /* ---------------------------------------------------------------- */
  describe('ReservationCard', () => {
    function reserva(over = {}) {
      return {
        id: 'r1', status: 'pending', source: 'direct', units: { name: 'Quarto 1' }, total_price: 150, guests: 2,
        check_in: AMANHA, check_out: MAIS_QUATRO, customer_name: 'Maria Silva', customer_country: 'PT',
        ...over,
      };
    }

    function renderCartao(r = reserva(), over = {}) {
      const props = { reservation: r, onUpdate: vi.fn(), onEdit: vi.fn(), onView: vi.fn(), ...over };
      render(<ReservationCard {...props} />);
      return props;
    }

    it('mostra cliente, estado, origem, unidade, total, hóspedes e datas', () => {
      renderCartao();
      expect(screen.getByText('Maria Silva')).toBeInTheDocument();
      expect(screen.getByText('· PT')).toBeInTheDocument();
      expect(screen.getByText('Pendente')).toBeInTheDocument();
      expect(screen.getByText('Directa')).toBeInTheDocument();
      expect(screen.getByText('Quarto 1')).toBeInTheDocument();
      expect(screen.getByText('€150.00')).toBeInTheDocument();
      expect(screen.getByText('2 hósp.')).toBeInTheDocument();
      expect(screen.getByText(formatada(AMANHA))).toBeInTheDocument();
      expect(screen.getByText(formatada(MAIS_QUATRO))).toBeInTheDocument();
    });

    it('usa a base de cartão Maré: branco, com borda de cartão e cantos de 18 px', () => {
      const { container } = render(<ReservationCard reservation={reserva()} onUpdate={vi.fn()} onEdit={vi.fn()} onView={vi.fn()} />);
      expect(container.firstChild).toHaveClass('bg-white', 'border', 'border-mare-card', 'rounded-[18px]');
    });

    it('mostra o buggy quando a reserva tem um', () => {
      renderCartao(reserva({ fleet: { name: 'Buggy 1', capacity: 4 } }));
      expect(screen.getByText('Buggy 1 (4 lugares)')).toBeInTheDocument();
    });

    it('Ver e Editar chamam as props com a reserva', () => {
      const r = reserva();
      const props = renderCartao(r);
      fireEvent.click(botao('Ver'));
      expect(props.onView).toHaveBeenCalledWith(r);
      fireEvent.click(botao('Editar'));
      expect(props.onEdit).toHaveBeenCalledWith(r);
    });

    it('o botão de avançar muda o estado e devolve a reserva actualizada', async () => {
      changeStatus.mockResolvedValue({ id: 'r1', status: 'confirmed' });
      const props = renderCartao();
      fireEvent.click(botao('Confirmar'));
      await waitFor(() => expect(props.onUpdate).toHaveBeenCalledTimes(1));
      expect(changeStatus).toHaveBeenCalledWith('r1', 'confirmed');
      expect(props.onUpdate).toHaveBeenCalledWith({ id: 'r1', status: 'confirmed' });
    });

    it('o botão de avançar segue o estado: confirmada passa a Check-in, check-in a Check-out', () => {
      renderCartao(reserva({ status: 'confirmed' }));
      expect(botao('Check-in')).toBeInTheDocument();
      cleanup();
      renderCartao(reserva({ status: 'checked_in' }));
      expect(botao('Check-out')).toBeInTheDocument();
    });

    it('sem próximo estado não ha botão de avançar nem de eliminar', () => {
      renderCartao(reserva({ status: 'checked_out' }));
      expect(screen.getAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual(['Ver', 'Editar']);
    });

    it('pendente: eliminar pede confirmação e depois apaga', async () => {
      deleteReservation.mockResolvedValue();
      const props = renderCartao();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      fireEvent.click(botao('Eliminar'));
      const dialogo = await screen.findByRole('dialog');
      expect(within(dialogo).getByText('Tem a certeza que quer eliminar esta reserva?')).toBeInTheDocument();
      fireEvent.click(within(dialogo).getByRole('button', { name: 'Eliminar' }));
      await waitFor(() => expect(props.onUpdate).toHaveBeenCalledTimes(1));
      expect(deleteReservation).toHaveBeenCalledWith('r1');
      expect(props.onUpdate).toHaveBeenCalledWith(null, 'r1');
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('cancelar a confirmação não apaga', async () => {
      const props = renderCartao();
      fireEvent.click(botao('Eliminar'));
      const dialogo = await screen.findByRole('dialog');
      fireEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(deleteReservation).not.toHaveBeenCalled();
      expect(props.onUpdate).not.toHaveBeenCalled();
    });

    it('cancelada também pode ser eliminada, confirmada não', () => {
      renderCartao(reserva({ status: 'cancelled' }));
      expect(botao('Eliminar')).toBeInTheDocument();
      cleanup();
      renderCartao(reserva({ status: 'confirmed' }));
      expect(screen.queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument();
    });
  });
});
