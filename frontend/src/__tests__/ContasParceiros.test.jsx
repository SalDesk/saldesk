import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ContasParceiros from '../pages/partners/ContasParceiros';
import useUiStore from '../store/uiStore';
import { getPartnerAccounts, markPartnerBookingsPaid } from '../services/partnerBookingsService';

vi.mock('../services/partnerBookingsService', () => ({
  getPartnerAccounts: vi.fn(),
  markPartnerBookingsPaid: vi.fn(),
}));

/* Hoje fixo: so o Date e simulado, para nao estragar o waitFor */
const AGORA = new Date('2026-12-03T12:00:00Z');

const CONTAS = {
  month: '2026-12',
  receber: [{
    partner_operator_id: 'op2', partner_name: 'Blue Sal', total: 300, pendente: 180,
    linhas: [
      { id: 'b1', service_date: '2026-12-05', start_time: '09:00:00', unit_name: 'Mergulho Santa Maria', guests: 2, partner_price: 80, paid_at: null, paid_method: null },
      { id: 'b2', service_date: '2026-12-06', start_time: '14:00:00', unit_name: 'Barco Pedra de Lume', guests: 4, partner_price: 100, paid_at: null, paid_method: null },
      { id: 'b3', service_date: '2026-12-01', start_time: '09:00:00', unit_name: 'Passeio de buggy', guests: 2, partner_price: 120, paid_at: '2026-12-02T10:00:00Z', paid_method: 'cash' },
    ],
  }],
  pagar: [{
    partner_operator_id: 'op3', partner_name: 'Sal Aventura', total: 90, pendente: 90,
    linhas: [
      { id: 'b9', service_date: '2026-12-10', start_time: '10:00:00', unit_name: 'Kitesurf iniciacao', guests: 3, partner_price: 90, paid_at: null, paid_method: null },
    ],
  }],
};

beforeEach(() => {
  vi.useFakeTimers({ now: AGORA, toFake: ['Date'] });
  useUiStore.setState({ lang: 'pt' });
  vi.clearAllMocks();
  getPartnerAccounts.mockResolvedValue(CONTAS);
  markPartnerBookingsPaid.mockResolvedValue({ marked: 2 });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Contas com parceiros', () => {
  it('mostra a receber e a pagar do mes', async () => {
    render(<ContasParceiros />);
    await screen.findByText('Blue Sal');
    expect(getPartnerAccounts).toHaveBeenCalledWith('2026-12');
    const receber = screen.getByRole('region', { name: 'A receber' });
    const pagar = screen.getByRole('region', { name: 'A pagar' });
    const cartaoBlue = within(receber).getByRole('article', { name: 'Blue Sal' });
    expect(cartaoBlue).toHaveTextContent('€300.00');
    expect(cartaoBlue).toHaveTextContent('€180.00');
    expect(cartaoBlue).toHaveTextContent('Mergulho Santa Maria');
    expect(cartaoBlue).toHaveTextContent('05/12/2026');
    expect(cartaoBlue).toHaveTextContent('2 pessoas');
    expect(within(cartaoBlue).getAllByText('Por pagar')).toHaveLength(2);
    expect(within(cartaoBlue).getAllByText('Pago')).toHaveLength(1);
    expect(within(pagar).getByRole('article', { name: 'Sal Aventura' })).toHaveTextContent('Kitesurf iniciacao');
  });

  it('marcar o mes como pago envia todos os ids por pagar com o metodo escolhido', async () => {
    render(<ContasParceiros />);
    await screen.findByText('Blue Sal');
    fireEvent.click(screen.getByRole('button', { name: 'Marcar o mês como pago' }));
    /* antes do metodo nada e enviado */
    expect(markPartnerBookingsPaid).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Transferência' }));
    await waitFor(() => expect(markPartnerBookingsPaid).toHaveBeenCalledWith({ ids: ['b1', 'b2'], method: 'transfer' }));
    await waitFor(() => expect(getPartnerAccounts).toHaveBeenCalledTimes(2));
  });

  it('avisa a pagina depois de marcar como pago, para os totais se actualizarem', async () => {
    const onPaid = vi.fn();
    render(<ContasParceiros onPaid={onPaid} />);
    await screen.findByText('Blue Sal');
    fireEvent.click(screen.getAllByRole('button', { name: 'Marcar como pago' })[0]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Transferência' }));
    await waitFor(() => expect(onPaid).toHaveBeenCalledTimes(1));
  });

  it('nao avisa a pagina quando marcar como pago falha', async () => {
    const onPaid = vi.fn();
    markPartnerBookingsPaid.mockRejectedValue(new Error('falhou'));
    render(<ContasParceiros onPaid={onPaid} />);
    await screen.findByText('Blue Sal');
    fireEvent.click(screen.getAllByRole('button', { name: 'Marcar como pago' })[0]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Transferência' }));
    await screen.findByRole('alert');
    expect(onPaid).not.toHaveBeenCalled();
  });

  it('marcar uma linha como paga pede o metodo e envia so esse id', async () => {
    render(<ContasParceiros />);
    await screen.findByText('Blue Sal');
    fireEvent.click(screen.getAllByRole('button', { name: 'Marcar como pago' })[1]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Numerário' }));
    await waitFor(() => expect(markPartnerBookingsPaid).toHaveBeenCalledWith({ ids: ['b2'], method: 'cash' }));
  });

  it('a pagar nao tem botao de marcar', async () => {
    getPartnerAccounts.mockResolvedValue({ ...CONTAS, receber: [] });
    render(<ContasParceiros />);
    await screen.findByText('Sal Aventura');
    expect(screen.queryByRole('button', { name: 'Marcar como pago' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Marcar o mês como pago' })).not.toBeInTheDocument();
  });

  it('mes vazio mostra a mensagem', async () => {
    getPartnerAccounts.mockResolvedValue({ month: '2026-12', receber: [], pagar: [] });
    render(<ContasParceiros />);
    expect(await screen.findByText('Sem reservas de parceiros neste mês.')).toBeInTheDocument();
  });

  it('as setas mudam o mes carregado', async () => {
    render(<ContasParceiros />);
    await screen.findByText('Blue Sal');
    fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }));
    await waitFor(() => expect(getPartnerAccounts).toHaveBeenLastCalledWith('2026-11'));
    fireEvent.click(screen.getByRole('button', { name: 'Mês seguinte' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mês seguinte' }));
    await waitFor(() => expect(getPartnerAccounts).toHaveBeenLastCalledWith('2027-01'));
  });

  it('resposta antiga de outro mes nao substitui o mes actual', async () => {
    const adiado = () => { let res; const p = new Promise(r => { res = r; }); return { p, res }; };
    const nov = adiado(); const out = adiado();
    const conta = (nome) => ({ month: 'x', receber: [{ partner_operator_id: nome, partner_name: nome, total: 1, pendente: 1, linhas: [] }], pagar: [] });
    getPartnerAccounts.mockImplementation((m) => (m === '2026-11' ? nov.p : m === '2026-10' ? out.p : Promise.resolve(CONTAS)));
    render(<ContasParceiros />);
    await screen.findByText('Blue Sal');
    fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }));
    await waitFor(() => expect(getPartnerAccounts).toHaveBeenLastCalledWith('2026-10'));
    await act(async () => { out.res(conta('Parceiro Outubro')); });
    await act(async () => { nov.res(conta('Parceiro Novembro')); });
    expect(await screen.findByText('Parceiro Outubro')).toBeInTheDocument();
    expect(screen.queryByText('Parceiro Novembro')).not.toBeInTheDocument();
  });
});
