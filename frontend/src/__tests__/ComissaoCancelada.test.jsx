/* A comissao de uma reserva cancelada aparece como Cancelada e nao entra em nenhum total
   (Financeiro > Comissoes, cartao do vendedor e portal do vendedor). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ComissoesTab from '../pages/financial/ComissoesTab';
import SellerCard from '../pages/staff/SellerCard';
import BeachSeller from '../pages/BeachSeller';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import { CARGO_VENDEDOR } from '../pages/staff/shared';
import { listStaff, getMyProfile } from '../services/staffService';
import { listReservations } from '../services/reservationsService';
import { listSellerCommissions } from '../services/sellerService';

vi.mock('../services/staffService', () => ({ listStaff: vi.fn(), getMyProfile: vi.fn() }));
vi.mock('../services/reservationsService', () => ({ listReservations: vi.fn(), createReservation: vi.fn() }));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/sellerService', () => ({
  listSellerCommissions: vi.fn(), markCommissionPaid: vi.fn(),
}));
vi.mock('../components/shared/StaffChat', () => ({ default: () => null }));

const agora = new Date();
const MES = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`;
const com = (id, amount, status) => ({ id, amount, status, percentage: 10, tour_name: id, created_at: `${MES}-01T10:00:00Z`, reservations: { customer_name: id, total_price: amount * 10 } });
const LISTA = [com('A', 20, 'pending'), com('B', 30, 'paid'), com('C', 400, 'cancelled')];
const VENDEDOR = { id: 's1', name: 'Zy', role: CARGO_VENDEDOR, status: 'active', commission_pct: 10 };
const ver = (el) => render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{el}</MemoryRouter>);
const ecra = () => document.body.textContent.replace(/\s/g, ' ');

beforeEach(() => {
  useUiStore.setState({ lang: 'pt' });
  useAuthStore.setState({ user: { id: 's1', email: 'zy@x.cv', user_metadata: { name: 'Zy', staff_id: 's1' } } });
  listStaff.mockResolvedValue([VENDEDOR]);
  getMyProfile.mockResolvedValue({ commission_pct: 10 });
  listReservations.mockResolvedValue([]);
  listSellerCommissions.mockResolvedValue(LISTA);
});
afterEach(cleanup);

describe('comissao cancelada', () => {
  it('Financeiro: fora do total, do por pagar e da contagem; a linha diz Cancelada', async () => {
    ver(<ComissoesTab currency="EUR" />);
    const linha = (await screen.findByText('C')).parentElement;
    expect(linha.textContent).toMatch(/Cancelada/);
    expect(linha.querySelector('button')).toBeNull();
    expect(ecra()).toMatch(/2 reserva\(s\)/);
    const valor = (rotulo) => screen.getAllByText(rotulo).find((e) => e.previousElementSibling)?.previousElementSibling.textContent;
    expect(valor('Total')).toMatch(/50/);
    expect(valor('Pendente')).toMatch(/20/);
  });
  it.each([
    [null, 'Sem comissão definida · 2 reserva(s) este mês'],
    [0, '0% comissão · 2 reserva(s) este mês'],
  ])('Financeiro: percentagem %s, e as comissoes registadas ficam', async (commission_pct, texto) => {
    listStaff.mockResolvedValue([{ ...VENDEDOR, commission_pct }]);
    ver(<ComissoesTab currency="EUR" />);
    expect(await screen.findByText(texto)).toBeInTheDocument();
    expect(screen.getByText('Total').previousElementSibling.textContent).toMatch(/50/);
  });
  it('so canceladas: nao ha nada a pagar', async () => {
    listSellerCommissions.mockResolvedValue([LISTA[2]]);
    ver(<ComissoesTab currency="EUR" />);
    await screen.findByText('C');
    expect(screen.queryByRole('button', { name: /Registar pag/ })).toBeNull();
  });
  it('cartao do vendedor: o total do mes nao a conta', async () => {
    ver(<SellerCard seller={VENDEDOR} />);
    expect(await screen.findByText('€50')).toBeInTheDocument();
    expect(screen.getByText('€20')).toBeInTheDocument();
  });
  it('portal do vendedor: fora dos totais e com o estado Cancelado', async () => {
    ver(<BeachSeller />);
    fireEvent.click(await screen.findByRole('button', { name: 'As minhas comissões' }));
    const linha = (await screen.findByText('C')).closest('.rounded-2xl');
    expect(linha.textContent).toMatch(/Cancelado/);
    expect(linha.textContent).not.toMatch(/Pendente/);
    expect(screen.getByText('Total').previousElementSibling.textContent).toBe('€50');
    expect(ecra()).not.toContain('€450');
  });
  it('portal do vendedor: a venda cancelada nao promete comissao', async () => {
    listReservations.mockResolvedValue([{ id: 'r1', customer_name: 'Ana', unit_name: 'Tour', guests: 1, status: 'cancelled', total_price: 370, created_at: agora.toISOString(), check_in: '2026-12-20' }]);
    ver(<BeachSeller />);
    await screen.findByText('Ana');
    expect(ecra()).toContain('€370');
    expect(ecra()).not.toMatch(/€37(?!0)/);
  });
});
