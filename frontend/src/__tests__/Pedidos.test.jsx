import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Pedidos from '../pages/Pedidos';
import { listOrders, changeOrderStatus } from '../services/ordersService';
import { listUnits } from '../services/unitsService';
import useUiStore from '../store/uiStore';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

/* Sem rede: so os servicos da pagina sao simulados */
vi.mock('../services/ordersService', () => ({
  listOrders: vi.fn(),
  changeOrderStatus: vi.fn(),
}));
vi.mock('../services/unitsService', () => ({
  listUnits: vi.fn(),
}));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const CRIADO = '2026-03-10T12:34:00';

function hora(iso) {
  return new Date(iso).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
}

function pedido(over) {
  return {
    id: 'aaaaaaaa-0001',
    status: 'received',
    total_price: 37.5,
    notes: 'Alergia a marisco',
    created_at: CRIADO,
    units: { name: 'Mesa A', description: '{"number":4}' },
    order_items: [
      { id: 'i1', quantity: 2, unit_name: 'Bacalhau', unit_price: 15, notes: 'sem sal' },
      { id: 'i2', quantity: 1, unit_name: 'Agua', unit_price: 7.5 },
    ],
    ...over,
  };
}

const CINCO = [
  pedido({ id: 'aaaaaaaa-0001', status: 'received' }),
  pedido({ id: 'bbbbbbbb-0002', status: 'preparing', units: { name: 'Mesa B', description: '{"number":7}' }, order_items: [{ id: 'i3', quantity: 3, unit_name: 'Sumo', unit_price: 3 }], total_price: 9 }),
  pedido({ id: 'cccccccc-0003', status: 'ready', units: { name: 'Esplanada', description: '{}' }, order_items: [], total_price: 0 }),
  pedido({ id: 'dddddddd-0004', status: 'delivered', units: null }),
  pedido({ id: 'eeeeeeee-0005', status: 'cancelled' }),
];

const MESAS = [
  { id: 'u1', name: 'Mesa 4', unit_type: 'table' },
  { id: 'u2', name: 'Bacalhau', unit_type: 'menu_item' },
  { id: 'u3', name: 'Degustacao', unit_type: 'tasting_menu' },
];

describe('Pedidos', () => {
  let errSpy;
  let warnSpy;
  let esperaErros;

  beforeEach(() => {
    esperaErros = false;
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    listOrders.mockReset().mockResolvedValue(CINCO);
    changeOrderStatus.mockReset().mockImplementation(async (id, status) => ({ ...CINCO.find(o => o.id === id), status }));
    listUnits.mockReset().mockResolvedValue(MESAS);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    if (!esperaErros) expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    warnSpy.mockRestore();
  });

  async function abre() {
    render(
      <MemoryRouter future={FUTURE}>
        <Pedidos />
      </MemoryRouter>
    );
    await screen.findByText('5 pedido(s)');
  }

  function linhas() {
    return within(screen.getByRole('table')).getAllByRole('row').slice(1);
  }
  function celulas(linha) {
    return within(linha).getAllByRole('cell').map(c => c.textContent);
  }
  /* o chip de filtro e sempre o primeiro botao com esse nome (vem antes da tabela) */
  function chip(nome) {
    return screen.getAllByRole('button', { name: nome })[0];
  }

  it('lista os pedidos com mesa, itens, total, estado e hora', async () => {
    await abre();
    const [l1, l2, l3, l4] = linhas();
    expect(celulas(l1).slice(0, 6)).toEqual(['aaaaaaaa', 'Mesa 4', '2x Bacalhau, 1x Agua', '€37.50', 'Recebido', hora(CRIADO)]);
    /* mesa sem numero mostra o nome da unidade; sem unidade mostra o travessao */
    expect(celulas(l3)[1]).toBe('Esplanada');
    expect(celulas(l4)[1]).toBe('—');
    expect(celulas(l2)[1]).toBe('Mesa 7');
  });

  it('a referencia do pedido usa n-500 (contraste)', async () => {
    await abre();
    const ref = within(linhas()[0]).getByText('aaaaaaaa');
    expect(ref.className.split(/\s+/)).toContain('text-n-500');
    expect(ref.className.split(/\s+/)).not.toContain('text-n-400');
  });

  it('o subtitulo conta os pedidos', async () => {
    await abre();
    expect(screen.getByText('5 pedido(s)')).toBeInTheDocument();
  });

  it('o chip de estado pede a lista com status e "Hoje e em curso" pede a vista da cozinha', async () => {
    await abre();
    expect(listOrders).toHaveBeenLastCalledWith({ recentes: '1' });
    fireEvent.click(chip('Pronto'));
    await waitFor(() => expect(listOrders).toHaveBeenLastCalledWith({ status: 'ready' }));
    fireEvent.click(chip('Hoje e em curso'));
    await waitFor(() => expect(listOrders).toHaveBeenLastCalledWith({ recentes: '1' }));
  });

  it('o filtro de estado e um grupo de botoes com aria-pressed', async () => {
    await abre();
    expect(chip('Hoje e em curso')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('Recebido')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(chip('Recebido'));
    await waitFor(() => expect(chip('Recebido')).toHaveAttribute('aria-pressed', 'true'));
    expect(chip('Hoje e em curso')).toHaveAttribute('aria-pressed', 'false');
  });

  it('o filtro de mesa envia unit_id e a lista de mesas exclui pratos e menus', async () => {
    await abre();
    const sel = screen.getByDisplayValue('Todas as mesas');
    expect([...sel.options].map(o => o.textContent)).toEqual(['Todas as mesas', 'Mesa 4']);
    fireEvent.change(sel, { target: { value: 'u1' } });
    await waitFor(() => expect(listOrders).toHaveBeenLastCalledWith({ recentes: '1', unit_id: 'u1' }));
  });

  it.each([
    ['received', 'Preparar', 'preparing'],
    ['preparing', 'Pronto', 'ready'],
    ['ready', 'Entregar', 'delivered'],
  ])('avancar de %s: o botao %s chama changeOrderStatus com %s e substitui a linha', async (estado, rotulo, proximo) => {
    await abre();
    const antes = linhas().length;
    const linha = linhas().find(l => celulas(l)[4] === { received: 'Recebido', preparing: 'Em preparação', ready: 'Pronto' }[estado]);
    const botao = within(linha).getByRole('button', { name: rotulo });
    fireEvent.click(botao);
    const id = CINCO.find(o => o.status === estado).id;
    await waitFor(() => expect(changeOrderStatus).toHaveBeenCalledWith(id, proximo));
    await waitFor(() => expect(linhas().some(l => celulas(l)[0] === id.slice(0, 8) && celulas(l)[4] === { preparing: 'Em preparação', ready: 'Pronto', delivered: 'Entregue' }[proximo])).toBe(true));
    expect(linhas()).toHaveLength(antes);
  });

  it('cancelar envia cancelled, so nos estados recebido, em preparacao e pronto', async () => {
    await abre();
    const todas = linhas();
    const comCancelar = todas.filter(l => within(l).queryByRole('button', { name: 'Cancelar' }));
    expect(comCancelar.map(l => celulas(l)[4])).toEqual(['Recebido', 'Em preparação', 'Pronto']);
    fireEvent.click(within(comCancelar[0]).getByRole('button', { name: 'Cancelar' }));
    expect(changeOrderStatus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }));
    await waitFor(() => expect(changeOrderStatus).toHaveBeenCalledWith('aaaaaaaa-0001', 'cancelled'));
    await waitFor(() => expect(celulas(linhas()[0])[4]).toBe('Cancelado'));
  });

  it('o botao de cancelar fica desactivado enquanto o pedido esta a ser enviado', async () => {
    let conclui;
    changeOrderStatus.mockImplementation(() => new Promise(r => { conclui = () => r({ ...CINCO[0], status: 'cancelled' }); }));
    await abre();
    const botao = within(linhas()[0]).getByRole('button', { name: 'Cancelar' });
    expect(botao).not.toBeDisabled();
    fireEvent.click(botao);
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }));
    await waitFor(() => expect(botao).toBeDisabled());
    expect(botao.className).toContain('disabled:opacity-50');
    await act(async () => { conclui(); });
    await waitFor(() => expect(celulas(linhas()[0])[4]).toBe('Cancelado'));
  });

  it('entregue e cancelado nao tem avancar nem cancelar', async () => {
    await abre();
    for (const l of linhas().filter(l => ['Entregue', 'Cancelado'].includes(celulas(l)[4]))) {
      expect(within(l).queryByRole('button', { name: 'Cancelar' })).not.toBeInTheDocument();
      for (const nome of ['Preparar', 'Pronto', 'Entregar']) {
        expect(within(l).queryByRole('button', { name: nome })).not.toBeInTheDocument();
      }
    }
  });

  it('ver detalhes abre o modal com itens, notas e total', async () => {
    await abre();
    fireEvent.click(within(linhas()[0]).getByRole('button', { name: 'Ver detalhes' }));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByText('Pedido — Mesa 4')).toBeInTheDocument();
    expect(within(dialogo).getByText('2x Bacalhau')).toBeInTheDocument();
    expect(within(dialogo).getByText('sem sal')).toBeInTheDocument();
    expect(within(dialogo).getByText('€30.00')).toBeInTheDocument();
    expect(within(dialogo).getByText('Notas do pedido')).toBeInTheDocument();
    expect(within(dialogo).getByText('Alergia a marisco')).toBeInTheDocument();
    expect(within(dialogo).getByText('Total')).toBeInTheDocument();
    expect(within(dialogo).getByText('€37.50')).toBeInTheDocument();
  });

  it('recarrega a cada 15 s com o mesmo filtro', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    render(
      <MemoryRouter future={FUTURE}>
        <Pedidos />
      </MemoryRouter>
    );
    await act(async () => {});
    expect(listOrders).toHaveBeenCalledTimes(1);
    fireEvent.click(chip('Entregue'));
    await act(async () => {});
    expect(listOrders).toHaveBeenLastCalledWith({ status: 'delivered' });
    const antes = listOrders.mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(15000); });
    expect(listOrders.mock.calls.length).toBe(antes + 1);
    expect(listOrders).toHaveBeenLastCalledWith({ status: 'delivered' });
  });

  it('sem pedidos mostra o vazio', async () => {
    listOrders.mockResolvedValue([]);
    render(
      <MemoryRouter future={FUTURE}>
        <Pedidos />
      </MemoryRouter>
    );
    expect(await screen.findByText('Sem pedidos.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('servicos a falhar nao rebentam', async () => {
    esperaErros = true;
    listOrders.mockRejectedValue(new Error('rede'));
    listUnits.mockRejectedValue(new Error('rede'));
    render(
      <MemoryRouter future={FUTURE}>
        <Pedidos />
      </MemoryRouter>
    );
    expect(await screen.findByText('Não foi possível carregar os pedidos.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
    expect(screen.queryByText('Sem pedidos.')).not.toBeInTheDocument();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('mare: o cabecalho traz o eyebrow Operação', async () => {
    useUiStore.setState({ lang: 'pt' });
    await abre();
    expect(document.querySelector('[data-eyebrow]')).toHaveTextContent('Operação');
  });

  it('mare: a lista e um cartao Mare, o estado e Badge e valores, horas e mesas vao em mono', async () => {
    useUiStore.setState({ lang: 'pt' });
    await abre();
    const cartao = screen.getByRole('table').closest('.border-mare-card');
    expect(cartao.className).toContain('rounded-[18px]');
    const [l1] = linhas();
    expect(within(l1).getByText('Recebido').className).toContain('app:rounded-full');
    for (const texto of ['€37.50', 'Mesa 4', hora(CRIADO)]) {
      const el = within(l1).getByText(texto);
      expect(el.className).toContain('font-mono');
      expect(el.className).toContain('tabular-nums');
    }
  });

  it('mare: cancelar e ver detalhes sao botoes de icone com 44 px no telemovel', async () => {
    useUiStore.setState({ lang: 'pt' });
    await abre();
    const [l1] = linhas();
    for (const nome of ['Cancelar', 'Ver detalhes']) {
      expect(within(l1).getByRole('button', { name: nome }).className).toContain('min-h-11');
    }
  });
});

/* Painel em ingles: os rotulos mudam, o que se grava (estados) fica igual */
describe('Pedidos em ingles', () => {
  /* nomes de pratos e de mesas sao dados do operador, nao texto do painel */
  const DADOS = ['Bacalhau', 'Agua', 'Sumo', 'Esplanada', 'Alergia a marisco', 'sem sal', 'Mesa 4', 'Degustacao'];
  let errSpy;
  let warnSpy;

  beforeEach(() => {
    useUiStore.setState({ lang: 'en' });
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    listOrders.mockReset().mockResolvedValue(CINCO);
    changeOrderStatus.mockReset().mockImplementation(async (id, status) => ({ ...CINCO.find(o => o.id === id), status }));
    listUnits.mockReset().mockResolvedValue(MESAS);
  });

  afterEach(() => {
    cleanup();
    useUiStore.setState({ lang: 'pt' });
    expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    warnSpy.mockRestore();
  });

  async function abreEn() {
    render(
      <MemoryRouter future={FUTURE}>
        <Pedidos />
      </MemoryRouter>
    );
    await screen.findByText('5 order(s)');
  }
  function linhas() {
    return within(screen.getByRole('table')).getAllByRole('row').slice(1);
  }
  function celulas(linha) {
    return within(linha).getAllByRole('cell').map(c => c.textContent);
  }
  function chip(nome) {
    return screen.getAllByRole('button', { name: nome })[0];
  }

  it('mostra_colunas_estados_hora_e_mesas_em_ingles_sem_portugues', async () => {
    await abreEn();
    expect(screen.getByRole('heading', { name: 'Orders' })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getAllByRole('columnheader').map(c => c.textContent))
      .toEqual(['Ref', 'Table', 'Items', 'Total', 'Status', 'Time', '']);
    const hora = new Date(CRIADO).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    expect(celulas(linhas()[0]).slice(0, 6)).toEqual(['aaaaaaaa', 'Table 4', '2x Bacalhau, 1x Agua', '€37.50', 'Received', hora]);
    expect(celulas(linhas()[1])[1]).toBe('Table 7');
    expect(linhas().map(l => celulas(l)[4])).toEqual(['Received', 'Preparing', 'Ready', 'Delivered', 'Cancelled']);
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('All tables')).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
    expect(chavesCruas(['orders'])).toEqual([]);
  });

  it('o_chip_de_estado_em_ingles_pede_o_valor_gravado', async () => {
    await abreEn();
    fireEvent.click(chip('Preparing'));
    await waitFor(() => expect(listOrders).toHaveBeenLastCalledWith({ status: 'preparing' }));
    fireEvent.click(chip('Today and open'));
    await waitFor(() => expect(listOrders).toHaveBeenLastCalledWith({ recentes: '1' }));
  });

  it.each([
    ['Received', 'Prepare', 'preparing'],
    ['Preparing', 'Ready', 'ready'],
    ['Ready', 'Deliver', 'delivered'],
  ])('avancar_em_ingles_de_%s_pelo_botao_%s_grava_o_estado_%s', async (rotuloEstado, botao, gravado) => {
    await abreEn();
    const linha = linhas().find(l => celulas(l)[4] === rotuloEstado);
    fireEvent.click(within(linha).getByRole('button', { name: botao }));
    const estadoAntes = { Received: 'received', Preparing: 'preparing', Ready: 'ready' }[rotuloEstado];
    const id = CINCO.find(o => o.status === estadoAntes).id;
    await waitFor(() => expect(changeOrderStatus).toHaveBeenCalledWith(id, gravado));
  });

  it('cancelar_em_ingles_grava_cancelled_e_o_estado_aparece_traduzido', async () => {
    await abreEn();
    const primeira = linhas()[0];
    fireEvent.click(within(primeira).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
    await waitFor(() => expect(changeOrderStatus).toHaveBeenCalledWith('aaaaaaaa-0001', 'cancelled'));
    await waitFor(() => expect(celulas(linhas()[0])[4]).toBe('Cancelled'));
  });

  it('o_detalhe_em_ingles_traduz_titulo_notas_e_total', async () => {
    await abreEn();
    fireEvent.click(within(linhas()[0]).getByRole('button', { name: 'View details' }));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByText('Order — Table 4')).toBeInTheDocument();
    expect(within(dialogo).getByText('Order notes')).toBeInTheDocument();
    expect(within(dialogo).getByText('Total')).toBeInTheDocument();
    expect(within(dialogo).getByText('€37.50')).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
  });

  it('sem_pedidos_em_ingles_mostra_o_vazio', async () => {
    listOrders.mockResolvedValue([]);
    render(
      <MemoryRouter future={FUTURE}>
        <Pedidos />
      </MemoryRouter>
    );
    expect(await screen.findByText('No orders.')).toBeInTheDocument();
  });
});
