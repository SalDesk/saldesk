import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CatalogoApiCard from '../pages/integrations/CatalogoApiCard';
import { obterChave, criarChave, apagarChave } from '../services/catalogKeysService';
import useUiStore from '../store/uiStore';

vi.mock('../services/catalogKeysService', () => ({
  obterChave: vi.fn(), criarChave: vi.fn(), apagarChave: vi.fn(),
}));

const SEM = { exists: false, last4: null, created_at: null, last_used_at: null };
const COM = { exists: true, last4: 'a1b2', created_at: '2026-12-20T10:00:00Z', last_used_at: null };
const NOVA = 'sdk_' + 'x'.repeat(36) + 'a1b2';

beforeEach(() => {
  useUiStore.setState({ lang: 'pt' });
  obterChave.mockReset();
  criarChave.mockReset();
  apagarChave.mockReset();
});
afterEach(() => cleanup());

describe('CatalogoApiCard', () => {
  it('sem_chave_mostra_criar_e_nao_apagar', async () => {
    obterChave.mockResolvedValue(SEM);
    render(<CatalogoApiCard />);
    expect(await screen.findByRole('button', { name: 'Criar chave' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Apagar chave' })).toBeNull();
    expect(screen.getByText('API de catálogo')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Documentação' }).getAttribute('href')).toBe('https://saldesk.cv/api');
  });

  it('com_chave_mostra_os_ultimos_4_e_a_data', async () => {
    obterChave.mockResolvedValue(COM);
    render(<CatalogoApiCard />);
    expect(await screen.findByText('sdk_••••a1b2')).toBeTruthy();
    expect(screen.getByText(/criada a 20\/12\/2026/)).toBeTruthy();
    expect(screen.getByText(/ainda não usada/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Criar chave nova' })).toBeTruthy();
  });

  it('criar_mostra_a_chave_e_o_aviso_e_ao_recarregar_a_chave_desaparece', async () => {
    obterChave.mockResolvedValueOnce(SEM).mockResolvedValue(COM);
    criarChave.mockResolvedValue({ key: NOVA, last4: 'a1b2', created_at: COM.created_at });
    const { unmount } = render(<CatalogoApiCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Criar chave' }));
    expect(await screen.findByText(NOVA)).toBeTruthy();
    expect(screen.getByText('Guarde a chave agora. Não volta a aparecer.')).toBeTruthy();
    unmount();
    render(<CatalogoApiCard />);
    expect(await screen.findByText('sdk_••••a1b2')).toBeTruthy();
    expect(screen.queryByText(NOVA)).toBeNull();
  });

  it('criar_chave_nova_pede_confirmacao', async () => {
    obterChave.mockResolvedValue(COM);
    criarChave.mockResolvedValue({ key: NOVA, last4: 'a1b2', created_at: COM.created_at });
    render(<CatalogoApiCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Criar chave nova' }));
    expect(screen.getByText('O site que usa a chave actual deixa de funcionar. Continuar?')).toBeTruthy();
    expect(criarChave).not.toHaveBeenCalled();
  });

  it('apagar_so_chama_o_servico_depois_de_confirmar', async () => {
    obterChave.mockResolvedValue(COM);
    apagarChave.mockResolvedValue({ deleted: true });
    render(<CatalogoApiCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Apagar chave' }));
    expect(apagarChave).not.toHaveBeenCalled();
    expect(screen.getByText('O site que usa a chave actual deixa de funcionar. Continuar?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(apagarChave).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: 'Criar chave' })).toBeTruthy();
  });

  it('cancelar_a_confirmacao_nao_apaga', async () => {
    obterChave.mockResolvedValue(COM);
    render(<CatalogoApiCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Apagar chave' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(apagarChave).not.toHaveBeenCalled();
  });

  it('em_ingles_nao_mostra_portugues', async () => {
    useUiStore.setState({ lang: 'en' });
    obterChave.mockResolvedValue(SEM);
    render(<CatalogoApiCard />);
    expect(await screen.findByRole('button', { name: 'Create key' })).toBeTruthy();
    expect(screen.getByText('Catalogue API')).toBeTruthy();
  });
});
