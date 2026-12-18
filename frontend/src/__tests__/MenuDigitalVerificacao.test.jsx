/* Menu Digital, verificacao do sistema (2026-12-18): ligacao da app (nao do site), erros que
   ficavam calados (carregar, eliminar, disponibilidade, QR, Conect, menu de degustacao), preco
   maior que zero, nome e pratos em ingles no menu de degustacao e erro antigo que passava de um
   formulario para o outro. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MenuDigital from '../pages/MenuDigital';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import api from '../services/api';
import { listUnits, createUnit, updateUnit, deleteUnit, updateConectStatus } from '../services/unitsService';

vi.mock('../services/unitsService', () => ({
  listUnits: vi.fn(), createUnit: vi.fn(), updateUnit: vi.fn(), deleteUnit: vi.fn(), updateConectStatus: vi.fn(),
}));
vi.mock('../services/api', () => ({ default: { get: vi.fn() } }));
vi.mock('../components/shared/ImageUploader', () => ({ default: () => null }));
vi.mock('../components/shared/ConectRow', async () => {
  const React = await import('react');
  return {
    default: ({ unit, onSubmitConect }) =>
      React.createElement('button', { type: 'button', onClick: () => onSubmitConect(unit) }, `Conect ${unit.name}`),
  };
});

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const LINK_APP = 'https://app.saldesk.cv/book/sabor-do-sal';

const PRATO = {
  id: 'd1', name: 'Atum', unit_type: 'menu_item', base_price: 10, status: 'active', images: [], conect_status: 'draft',
  description: JSON.stringify({ category: 'pratos_principais' }),
};
const MENU = {
  id: 't1', name: 'Menu Chef', unit_type: 'tasting_menu', base_price: 45, status: 'active', images: [], conect_status: 'draft',
  description: JSON.stringify({ name_en: 'Chef menu', items: [{ name_pt: 'Entrada', name_en: 'Starter' }] }),
};

function respostaApi(url) {
  if (url === '/marketing/booking-link') return Promise.resolve({ data: { data: { url: LINK_APP } } });
  return Promise.resolve({ data: new Blob(['x']) });
}

let errSpy;
beforeEach(() => {
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  useUiStore.setState({ lang: 'pt' });
  useAuthStore.setState({ operator: { slug: 'sabor-do-sal' } });
  listUnits.mockReset().mockResolvedValue([PRATO, MENU]);
  createUnit.mockReset().mockImplementation(async (dados) => ({ id: 'novo', images: [], ...dados }));
  updateUnit.mockReset().mockImplementation(async (id, dados) => ({ ...[PRATO, MENU].find(u => u.id === id), ...dados }));
  deleteUnit.mockReset().mockResolvedValue({});
  updateConectStatus.mockReset().mockResolvedValue({ ...PRATO, conect_status: 'pending_review' });
  api.get.mockReset().mockImplementation(respostaApi);
});
afterEach(() => {
  cleanup();
  useAuthStore.setState({ operator: null });
  const erros = errSpy.mock.calls.length;
  vi.restoreAllMocks();
  expect(erros).toBe(0);
});

async function abre() {
  render(<MemoryRouter future={FUTURE}><MenuDigital /></MemoryRouter>);
  await screen.findByText('Atum');
}
function campo(dialogo, etiqueta) {
  return within(dialogo).getAllByText(etiqueta).find(e => e.tagName === 'LABEL').nextElementSibling;
}

describe('ligacao do menu', () => {
  it('mostra e copia a ligacao da app (a do servidor), nao a do site saldesk.cv', async () => {
    const escrever = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: escrever }, configurable: true });
    await abre();
    expect(await screen.findByText(LINK_APP)).toBeInTheDocument();
    expect(screen.queryByText('https://saldesk.cv/book/sabor-do-sal')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Copiar ligação' }));
    await waitFor(() => expect(escrever).toHaveBeenCalledWith(LINK_APP));
  });

  it('se o servidor falhar usa a origem da propria app', async () => {
    api.get.mockImplementation((url) => (url === '/marketing/booking-link' ? Promise.reject(new Error('rede')) : respostaApi(url)));
    await abre();
    expect(await screen.findByText(`${window.location.origin}/book/sabor-do-sal`)).toBeInTheDocument();
  });
});

describe('erros que ficavam calados', () => {
  it('falha ao carregar mostra o erro e um botao para tentar de novo', async () => {
    listUnits.mockRejectedValueOnce(new Error('rede'));
    render(<MemoryRouter future={FUTURE}><MenuDigital /></MemoryRouter>);
    expect(await screen.findByText('Não foi possível carregar o menu.')).toBeInTheDocument();
    expect(screen.queryByText('Nenhum prato nesta categoria.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Atum')).toBeInTheDocument();
    expect(screen.queryByText('Não foi possível carregar o menu.')).toBeNull();
  });

  it('eliminar um prato ja pedido mostra o motivo traduzido e o aviso fica aberto', async () => {
    deleteUnit.mockRejectedValueOnce({ response: { status: 409, data: { code: 'UNIT_IN_USE', error: 'Este serviço tem reservas ou pedidos e não pode ser eliminado.' } } });
    await abre();
    fireEvent.click(screen.getAllByRole('button', { name: 'Eliminar' })[0]);
    const dialogo = await screen.findByRole('dialog');
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Eliminar' }));
    expect(await within(dialogo).findByText(/Este serviço tem reservas ou pedidos/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    /* o prato continua na grelha (e no aviso) */
    expect(screen.getAllByText('Atum')).toHaveLength(2);
    /* ao fechar e voltar a abrir, o erro antigo ja nao aparece */
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getAllByRole('button', { name: 'Eliminar' })[0]);
    const outra = await screen.findByRole('dialog');
    expect(within(outra).queryByText(/Este serviço tem reservas/)).toBeNull();
  });

  it('falha ao mudar a disponibilidade mostra um erro', async () => {
    updateUnit.mockRejectedValueOnce(new Error('rede'));
    await abre();
    fireEvent.click(screen.getByRole('button', { name: 'Alternar disponibilidade' }));
    expect(await screen.findByText('Não foi possível mudar a disponibilidade.')).toBeInTheDocument();
  });

  it('falha ao descarregar o QR mostra um erro', async () => {
    api.get.mockImplementation((url) => (url === '/marketing/qrcode' ? Promise.reject(new Error('rede')) : respostaApi(url)));
    await abre();
    fireEvent.click(screen.getByRole('button', { name: 'Descarregar QR Code' }));
    expect(await screen.findByText('Não foi possível descarregar o QR Code.')).toBeInTheDocument();
  });

  it('falha no Conect mostra um erro e nao escreve na consola', async () => {
    updateConectStatus.mockRejectedValueOnce({ response: { data: { code: 'INVALID_TRANSITION' } } });
    await abre();
    fireEvent.click(screen.getByRole('button', { name: 'Conect Atum' }));
    expect(await screen.findByText('Não foi possível actualizar o estado no Conect.')).toBeInTheDocument();
  });

  it('o menu de degustacao mostra o erro de gravar dentro do modal', async () => {
    createUnit.mockRejectedValueOnce(new Error('rede'));
    await abre();
    fireEvent.click(screen.getByRole('button', { name: 'Menu Degustação' }));
    const dialogo = await screen.findByRole('dialog');
    fireEvent.change(campo(dialogo, 'Nome do menu'), { target: { value: 'Menu Mar' } });
    fireEvent.change(campo(dialogo, 'Preço por pessoa (€)'), { target: { value: '30' } });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Criar menu' }));
    expect(await within(dialogo).findByText('Erro ao guardar')).toBeInTheDocument();
  });

  it('o erro de um formulario nao aparece ao abrir outro', async () => {
    createUnit.mockRejectedValueOnce(new Error('rede'));
    await abre();
    fireEvent.click(screen.getByRole('button', { name: 'Novo Prato' }));
    const dialogo = await screen.findByRole('dialog');
    fireEvent.change(campo(dialogo, 'Nome PT'), { target: { value: 'Bacalhau' } });
    fireEvent.change(campo(dialogo, 'Preço (€)'), { target: { value: '9' } });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Adicionar prato' }));
    expect(await within(dialogo).findByText('Erro ao guardar')).toBeInTheDocument();
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getAllByRole('button', { name: 'Editar' })[0]);
    const outro = await screen.findByRole('dialog');
    expect(within(outro).getByText('Editar Prato')).toBeInTheDocument();
    expect(within(outro).queryByText('Erro ao guardar')).toBeNull();
  });
});

describe('preco maior que zero', () => {
  it('um prato a 0 nao se grava e diz porque', async () => {
    await abre();
    fireEvent.click(screen.getByRole('button', { name: 'Novo Prato' }));
    const dialogo = await screen.findByRole('dialog');
    fireEvent.change(campo(dialogo, 'Nome PT'), { target: { value: 'Agua' } });
    fireEvent.change(campo(dialogo, 'Preço (€)'), { target: { value: '0' } });
    fireEvent.submit(campo(dialogo, 'Preço (€)').closest('form'));
    expect(await within(dialogo).findByText('O preço tem de ser maior que zero.')).toBeInTheDocument();
    expect(createUnit).not.toHaveBeenCalled();
  });

  it('um menu de degustacao a 0 nao se grava', async () => {
    await abre();
    fireEvent.click(screen.getByRole('button', { name: 'Menu Degustação' }));
    const dialogo = await screen.findByRole('dialog');
    fireEvent.change(campo(dialogo, 'Nome do menu'), { target: { value: 'Menu Mar' } });
    fireEvent.change(campo(dialogo, 'Preço por pessoa (€)'), { target: { value: '0' } });
    fireEvent.submit(campo(dialogo, 'Nome do menu').closest('form'));
    expect(await within(dialogo).findByText('O preço tem de ser maior que zero.')).toBeInTheDocument();
    expect(createUnit).not.toHaveBeenCalled();
  });
});

describe('menu de degustacao em ingles', () => {
  it('grava o nome e os pratos em ingles na descricao', async () => {
    await abre();
    fireEvent.click(screen.getByRole('button', { name: 'Menu Degustação' }));
    const dialogo = await screen.findByRole('dialog');
    fireEvent.change(campo(dialogo, 'Nome do menu'), { target: { value: 'Menu Mar' } });
    fireEvent.change(campo(dialogo, 'Nome do menu EN'), { target: { value: 'Sea menu' } });
    fireEvent.change(campo(dialogo, 'Preço por pessoa (€)'), { target: { value: '30' } });
    fireEvent.change(within(dialogo).getByPlaceholderText('Nome do prato'), { target: { value: 'Polvo' } });
    fireEvent.change(within(dialogo).getByPlaceholderText('Nome do prato (EN)'), { target: { value: 'Octopus' } });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Criar menu' }));
    await waitFor(() => expect(createUnit).toHaveBeenCalledTimes(1));
    const meta = JSON.parse(createUnit.mock.calls[0][0].description);
    expect(meta.name_en).toBe('Sea menu');
    expect(meta.items).toEqual([expect.objectContaining({ name_pt: 'Polvo', name_en: 'Octopus' })]);
  });

  it('editar traz o nome e os pratos em ingles ja gravados', async () => {
    await abre();
    fireEvent.click(screen.getByRole('button', { name: 'Editar menu' }));
    const dialogo = await screen.findByRole('dialog');
    expect(campo(dialogo, 'Nome do menu EN').value).toBe('Chef menu');
    expect(within(dialogo).getByPlaceholderText('Nome do prato (EN)').value).toBe('Starter');
  });
});
