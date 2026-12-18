/* Pedidos (verificacao do sistema): vista por omissao "hoje e em curso", erros visiveis,
   confirmacao antes de cancelar, pre-pedidos com a data da reserva e respostas antigas ignoradas. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Pedidos from '../pages/Pedidos';
import { listOrders, changeOrderStatus } from '../services/ordersService';
import { listUnits } from '../services/unitsService';

vi.mock('../services/ordersService', () => ({ listOrders: vi.fn(), changeOrderStatus: vi.fn() }));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

function pedido(over) {
  return {
    id: 'aaaaaaaa-0001', status: 'received', source: 'qr', total_price: 10, created_at: '2026-12-18T12:00:00',
    units: { name: 'Mesa A', description: '{"number":4}' },
    order_items: [{ id: 'i1', quantity: 1, unit_name: 'Atum', unit_price: 10 }],
    ...over,
  };
}

function abrir() {
  return render(<MemoryRouter future={FUTURE}><Pedidos /></MemoryRouter>);
}

const linhas = () => screen.getAllByRole('row').slice(1);

beforeEach(() => {
  listOrders.mockReset().mockResolvedValue([pedido()]);
  changeOrderStatus.mockReset().mockImplementation(async (id, status) => pedido({ id, status }));
  listUnits.mockReset().mockResolvedValue([]);
});
afterEach(() => cleanup());

describe('Pedidos: correcoes', () => {
  it('sem filtro de estado pede a vista da cozinha (por acabar e de hoje)', async () => {
    abrir();
    await screen.findByText('Atum', { exact: false });
    expect(listOrders).toHaveBeenLastCalledWith({ recentes: '1' });
    expect(screen.getByRole('button', { name: 'Hoje e em curso' })).toBeInTheDocument();
  });

  it('erro ao carregar mostra aviso e tentar de novo, nao "Sem pedidos"', async () => {
    listOrders.mockRejectedValueOnce(new Error('rede'));
    abrir();
    expect(await screen.findByText('Não foi possível carregar os pedidos.')).toBeInTheDocument();
    expect(screen.queryByText('Sem pedidos.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await screen.findByText('Atum', { exact: false });
    expect(screen.queryByText('Não foi possível carregar os pedidos.')).not.toBeInTheDocument();
  });

  it('erro ao avancar mostra a mensagem do servidor e recarrega a lista', async () => {
    const erro = Object.assign(new Error('x'), { response: { status: 409, data: { code: 'ORDER_CHANGED', error: 'alterado' } } });
    changeOrderStatus.mockRejectedValueOnce(erro);
    abrir();
    await screen.findByText('Atum', { exact: false });
    const chamadas = listOrders.mock.calls.length;
    fireEvent.click(within(linhas()[0]).getByRole('button', { name: 'Preparar' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(listOrders.mock.calls.length).toBeGreaterThan(chamadas));
  });

  it('cancelar pede confirmacao antes de enviar', async () => {
    abrir();
    await screen.findByText('Atum', { exact: false });
    fireEvent.click(within(linhas()[0]).getByRole('button', { name: 'Cancelar' }));
    expect(changeOrderStatus).not.toHaveBeenCalled();
    expect(screen.getByText(/Não é possível desfazer/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }));
    await waitFor(() => expect(changeOrderStatus).toHaveBeenCalledWith('aaaaaaaa-0001', 'cancelled'));
  });

  it('pre-pedido mostra o dia e a hora da reserva', async () => {
    listOrders.mockResolvedValue([pedido({ source: 'reservation', reservations: { check_in: '2026-12-20', start_time: '19:30:00', status: 'confirmed' } })]);
    abrir();
    expect(await screen.findByText('Pré-pedido · 20/12 19:30')).toBeInTheDocument();
  });

  it('uma resposta antiga nao substitui a lista do filtro novo', async () => {
    let antiga;
    listOrders.mockReset()
      .mockImplementationOnce(() => new Promise((r) => { antiga = r; }))
      .mockResolvedValue([pedido({ id: 'bbbbbbbb-0002', status: 'ready', order_items: [{ id: 'i2', quantity: 1, unit_name: 'Sumo', unit_price: 3 }] })]);
    abrir();
    fireEvent.click(screen.getByRole('button', { name: 'Pronto' }));
    await screen.findByText('Sumo', { exact: false });
    antiga([pedido()]);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Atum', { exact: false })).not.toBeInTheDocument();
    expect(screen.getByText('Sumo', { exact: false })).toBeInTheDocument();
  });
});
