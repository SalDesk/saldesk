import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PartnerOfferSection from '../components/partners/PartnerOfferSection';
import UnitForm from '../components/units/UnitForm';
import useUiStore from '../store/uiStore';
import { getPartnerOffer, savePartnerOffer } from '../services/partnerBookingsService';

vi.mock('../services/partnerBookingsService', () => ({
  getPartnerOffer: vi.fn(),
  savePartnerOffer: vi.fn(),
}));
vi.mock('../services/uploadService', () => ({
  uploadImage: vi.fn(),
  validateImageFile: vi.fn(() => null),
  ALLOWED_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
}));
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }) => <div>{children}</div>,
  TileLayer: () => null,
  Marker: () => null,
  useMapEvents: () => null,
}));
vi.mock('leaflet', () => ({ default: { divIcon: () => ({}) }, divIcon: () => ({}) }));

beforeEach(() => {
  useUiStore.setState({ lang: 'pt' });
  vi.clearAllMocks();
});
afterEach(() => { cleanup(); });

describe('PartnerOfferSection', () => {
  it('carrega a oferta e guarda com os valores escritos', async () => {
    getPartnerOffer.mockResolvedValue(null);
    savePartnerOffer.mockResolvedValue({});
    render(<PartnerOfferSection unit={{ id: 'u1' }} />);
    await waitFor(() => expect(getPartnerOffer).toHaveBeenCalledWith('u1'));
    const preco = await screen.findByLabelText('Preço de parceiro');
    fireEvent.change(preco, { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar partilha' }));
    await waitFor(() => expect(savePartnerOffer).toHaveBeenCalledWith('u1', {
      active: true, partner_price: 30, price_basis: 'per_person', cancel_hours: 24,
    }));
    expect(await screen.findByText('Partilha guardada')).toBeTruthy();
  });

  it('preco vazio mostra erro e nao chama o servico', async () => {
    getPartnerOffer.mockResolvedValue(null);
    render(<PartnerOfferSection unit={{ id: 'u1' }} />);
    await screen.findByLabelText('Preço de parceiro');
    fireEvent.click(screen.getByRole('button', { name: 'Guardar partilha' }));
    expect(await screen.findByText('Indique um preço de parceiro válido e um prazo em horas inteiras (0 a 720).')).toBeTruthy();
    expect(savePartnerOffer).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Preço de parceiro'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Prazo de cancelamento (horas antes)'), { target: { value: '1.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar partilha' }));
    expect(savePartnerOffer).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Prazo de cancelamento (horas antes)'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar partilha' }));
    expect(savePartnerOffer).not.toHaveBeenCalled();
  });

  it('mostra o erro do servidor', async () => {
    getPartnerOffer.mockResolvedValue(null);
    savePartnerOffer.mockRejectedValue({
      response: { data: { error: 'Para partilhar com parceiros, o passeio precisa de horários com lugares', code: 'PARTNER_OFFER_NEEDS_SLOTS' } },
    });
    render(<PartnerOfferSection unit={{ id: 'u1' }} />);
    fireEvent.change(await screen.findByLabelText('Preço de parceiro'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar partilha' }));
    expect(await screen.findByText(/precisa de horários com lugares/)).toBeTruthy();
  });

  it('sem unit.id mostra a dica e nao chama o servico', () => {
    render(<PartnerOfferSection unit={undefined} />);
    expect(screen.getByText('Guarde o passeio primeiro para o partilhar com parceiros.')).toBeTruthy();
    expect(getPartnerOffer).not.toHaveBeenCalled();
  });

  it('o UnitForm de actividade com unidade existente mostra a secção', async () => {
    getPartnerOffer.mockResolvedValue(null);
    render(
      <UnitForm
        operatorType="activity"
        unit={{ id: 'u1', name: 'Tour', unit_type: 'Tour', base_price: 10, capacity: 8, status: 'active', images: [] }}
        onSave={() => {}}
        onCancel={() => {}}
      />
    );
    expect(screen.getByText('Partilhar com parceiros')).toBeTruthy();
    await waitFor(() => expect(getPartnerOffer).toHaveBeenCalledWith('u1'));
  });
});
