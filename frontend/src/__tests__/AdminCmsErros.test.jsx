/* CMS do fundador: quando gravar falha, o ecra diz que falhou (antes nao dizia nada). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AdminCms from '../pages/admin/AdminCms';
import { ToastContainer } from '../components/ui/Toast';
import useToastStore from '../store/toastStore';
import api from '../services/api';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

beforeEach(() => {
  useToastStore.setState({ toasts: [] });
  api.get.mockReset().mockResolvedValue({ data: { data: [] } });
  api.post.mockReset();
});
afterEach(cleanup);

it('mostra o erro do servidor quando nao consegue guardar', async () => {
  api.post.mockRejectedValue({ response: { data: { error: 'Faltam campos obrigatórios.' } } });
  render(<MemoryRouter><AdminCms /><ToastContainer /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'FAQs' }));
  fireEvent.click((await screen.findAllByRole('button', { name: /^(Novo|Nova|Adicionar)/ }))[0]);
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Guardar' }));
  expect(await screen.findByText('Faltam campos obrigatórios.')).toBeInTheDocument();
});

it('mostra que nao conseguiu carregar', async () => {
  api.get.mockRejectedValue(new Error('rede'));
  render(<MemoryRouter><AdminCms /><ToastContainer /></MemoryRouter>);
  expect((await screen.findAllByText('Não foi possível carregar.')).length).toBeGreaterThan(0);
});
