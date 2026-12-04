import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PartnerServicesSection from '../components/partners/PartnerServicesSection';
import RescheduleModal from '../pages/reservations/RescheduleModal';
import useUiStore from '../store/uiStore';
import {
  listPartnerBookings, listAvailableOffers, createPartnerBooking, cancelPartnerBooking,
} from '../services/partnerBookingsService';

vi.mock('../services/partnerBookingsService', () => ({
  listPartnerBookings: vi.fn(),
  listAvailableOffers: vi.fn(),
  createPartnerBooking: vi.fn(),
  cancelPartnerBooking: vi.fn(),
}));
vi.mock('../services/reservationsService', () => ({ updateReservation: vi.fn() }));

/* Hoje fixo: nunca o relogio real. So o Date e simulado, para nao estragar o waitFor */
const AGORA = new Date('2026-12-03T12:00:00Z');

const RESERVA = { id: 'r1', status: 'confirmed', check_in: '2026-12-18', check_out: '2026-12-22', guests: 4 };

const RESERVA_PARCEIRO = {
  id: 'b1', unit_name: 'Mergulho Santa Maria', provider_name: 'Blue Sal', service_date: '2026-12-19', start_time: '09:00',
  guests: 4, partner_price: 120, sale_price: 160, currency: 'EUR', status: 'active',
  cancel_deadline: '2026-12-18T09:00:00Z', paid_at: null, can_cancel: true,
};

function ofertas(slots) {
  return {
    offers: [{
      id: 'o1', unit_id: 'u9', unit_name: 'Mergulho Santa Maria', partner_operator_id: 'op2', partner_name: 'Blue Sal',
      partner_price: 30, price_basis: 'per_person', cancel_hours: 24,
      slots: slots || [{ time: '09:00', capacity: 10, remaining: 6 }, { time: '14:00', capacity: 10, remaining: 2 }],
    }],
    other_currency_partners: [],
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: AGORA, toFake: ['Date'] });
  useUiStore.setState({ lang: 'pt' });
  vi.clearAllMocks();
  listPartnerBookings.mockResolvedValue([]);
  listAvailableOffers.mockResolvedValue(ofertas());
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

async function abrirModal(reservation = RESERVA, onChanged = vi.fn()) {
  render(<PartnerServicesSection reservation={reservation} onChanged={onChanged} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Adicionar serviço de parceiro' }));
  await screen.findByLabelText('Data');
  return onChanged;
}

describe('PartnerServicesSection', () => {
  it('numa reserva de parceiro nao mostra nada nem carrega servicos', async () => {
    const { container } = render(
      <PartnerServicesSection reservation={{ ...RESERVA, source: 'partner' }} onChanged={vi.fn()} />,
    );
    await Promise.resolve();
    expect(container.innerHTML).toBe('');
    expect(screen.queryByRole('button', { name: 'Adicionar serviço de parceiro' })).toBeNull();
    expect(listPartnerBookings).not.toHaveBeenCalled();
  });

  it('lista os servicos e o custo', async () => {
    listPartnerBookings.mockResolvedValue([RESERVA_PARCEIRO]);
    render(<PartnerServicesSection reservation={RESERVA} onChanged={vi.fn()} />);
    expect(await screen.findByText('Mergulho Santa Maria, Blue Sal, 4 pessoas, €160.00')).toBeTruthy();
    expect(screen.getByText('Custo €120.00')).toBeTruthy();
    expect(listPartnerBookings).toHaveBeenCalledWith('r1');
  });

  it('adicionar envia os dados escolhidos e recarrega', async () => {
    createPartnerBooking.mockResolvedValue({ id: 'b1' });
    const onChanged = await abrirModal();
    fireEvent.change(screen.getByLabelText('Data'), { target: { value: '2026-12-20' } });
    await waitFor(() => expect(listAvailableOffers).toHaveBeenLastCalledWith('2026-12-20'));
    await screen.findByRole('option', { name: '09:00 · 6 lugares livres' });
    fireEvent.change(screen.getByLabelText('Horário'), { target: { value: '09:00' } });
    expect(screen.getByLabelText('Custo (preço de parceiro)').value).toBe('€120.00');
    fireEvent.change(screen.getByLabelText('Preço de venda ao cliente'), { target: { value: '160' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reservar no parceiro' }));
    await waitFor(() => expect(createPartnerBooking).toHaveBeenCalledWith({
      seller_reservation_id: 'r1', offer_id: 'o1', service_date: '2026-12-20', start_time: '09:00', guests: 4, sale_price: 160,
    }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(listPartnerBookings.mock.calls.length).toBeGreaterThan(1);
  });

  it('preco de venda vazio nao grava zero', async () => {
    await abrirModal();
    await screen.findByRole('option', { name: '09:00 · 6 lugares livres' });
    fireEvent.change(screen.getByLabelText('Preço de venda ao cliente'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reservar no parceiro' }));
    expect(await screen.findByText(/preço de venda válido/)).toBeTruthy();
    expect(createPartnerBooking).not.toHaveBeenCalled();
  });

  it('horario sem lugares suficientes fica desactivado', async () => {
    await abrirModal();
    const livre = await screen.findByRole('option', { name: '09:00 · 6 lugares livres' });
    const curto = screen.getByRole('option', { name: '14:00 · 2 lugares livres' });
    expect(livre.disabled).toBe(false);
    expect(curto.disabled).toBe(true);
  });

  it('mostra parceiros com outra moeda', async () => {
    listAvailableOffers.mockResolvedValue({ offers: [], other_currency_partners: ['Hotel Dollar', 'Sal Tours'] });
    await abrirModal();
    expect(await screen.findByText('Hotel Dollar, Sal Tours: usa outra moeda. Por agora só é possível reservar serviços de parceiros com a mesma moeda.')).toBeTruthy();
    expect(screen.getByText('Os seus parceiros ainda não partilharam serviços para esta data.')).toBeTruthy();
  });

  it('erro PARTNER_UNAVAILABLE aparece no modal', async () => {
    createPartnerBooking.mockRejectedValue({ response: { data: { code: 'PARTNER_UNAVAILABLE', error: 'O parceiro não tem vagas suficientes neste horário.' } } });
    await abrirModal();
    await screen.findByRole('option', { name: '09:00 · 6 lugares livres' });
    fireEvent.click(screen.getByRole('button', { name: 'Reservar no parceiro' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toContain('O parceiro não tem vagas suficientes neste horário.');
    expect(screen.getByRole('button', { name: 'Reservar no parceiro' })).toBeTruthy();
  });

  it('remover chama cancelPartnerBooking e depois do prazo esta desactivado', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    cancelPartnerBooking.mockResolvedValue({});
    listPartnerBookings.mockResolvedValue([
      RESERVA_PARCEIRO,
      { ...RESERVA_PARCEIRO, id: 'b2', unit_name: 'Barco', can_cancel: false },
    ]);
    const onChanged = vi.fn();
    render(<PartnerServicesSection reservation={RESERVA} onChanged={onChanged} />);
    const botoes = await screen.findAllByRole('button', { name: 'Remover serviço' });
    expect(botoes).toHaveLength(2);
    expect(botoes[1].disabled).toBe(true);
    expect(botoes[1].getAttribute('title')).toBe('Prazo de cancelamento passou');
    fireEvent.click(botoes[0]);
    expect(window.confirm).toHaveBeenCalledWith('Remover este serviço? A reserva no parceiro é cancelada.');
    await waitFor(() => expect(cancelPartnerBooking).toHaveBeenCalledWith('b1'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('reserva cancelada nao mostra Adicionar', async () => {
    listPartnerBookings.mockResolvedValue([{ ...RESERVA_PARCEIRO, status: 'cancelled_by_provider', can_cancel: false }]);
    render(<PartnerServicesSection reservation={{ ...RESERVA, status: 'cancelled' }} onChanged={vi.fn()} />);
    expect(await screen.findByText('Cancelado pelo parceiro')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adicionar serviço de parceiro' })).toBeNull();
    cleanup();
    render(<PartnerServicesSection reservation={{ ...RESERVA, check_in: '2026-11-20', check_out: '2026-12-02' }} onChanged={vi.fn()} />);
    await waitFor(() => expect(listPartnerBookings).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Adicionar serviço de parceiro' })).toBeNull();
  });
});

describe('RescheduleModal com servicos de parceiros', () => {
  it('reagendar avisa quando ha servicos de parceiros', async () => {
    listPartnerBookings.mockResolvedValue([RESERVA_PARCEIRO]);
    render(<RescheduleModal reservation={RESERVA} open onClose={vi.fn()} onDone={vi.fn()} />);
    expect(await screen.findByText('Esta reserva tem serviços de parceiros. Mudar a data aqui não muda esses serviços.')).toBeTruthy();
    expect(listPartnerBookings).toHaveBeenCalledWith('r1');
  });
});
