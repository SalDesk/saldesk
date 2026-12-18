/* Verificacao do sistema (2026-12-18): Frota. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Fleet from '../pages/Fleet';
import useUiStore from '../store/uiStore';
import { listFleet, updateFleet, deleteFleet } from '../services/fleetService';
import { listUnits } from '../services/unitsService';
import { uploadImage } from '../services/uploadService';

vi.mock('../services/fleetService', () => ({
  listFleet: vi.fn(), createFleet: vi.fn(), updateFleet: vi.fn(), deleteFleet: vi.fn(), getFleetAvailability: vi.fn(),
}));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));
vi.mock('../services/uploadService', async (orig) => ({ ...(await orig()), uploadImage: vi.fn() }));
vi.mock('../utils/hojeCaboVerde', () => ({ hojeCaboVerde: () => '2026-12-20' }));

const erroApi = (mensagem) => Object.assign(new Error('falha'), { response: { data: { error: mensagem } } });
const BUGGY = (over = {}) => ({ id: 'f1', name: 'Buggy Azul', type: 'vehicle', status: 'available', capacity: 2, images: [], ...over });

beforeEach(() => {
  useUiStore.setState({ lang: 'pt' });
  listFleet.mockReset().mockResolvedValue([BUGGY()]);
  listUnits.mockReset().mockResolvedValue([]);
  updateFleet.mockReset();
  deleteFleet.mockReset();
  uploadImage.mockReset();
  vi.spyOn(console, 'error');
  vi.spyOn(console, 'warn');
});
afterEach(() => {
  cleanup();
  expect(console.error).not.toHaveBeenCalled();
  expect(console.warn).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe('Frota: carregar', () => {
  it('se_a_frota_nao_carrega_mostra_o_erro_e_deixa_tentar_de_novo', async () => {
    listFleet.mockRejectedValueOnce(erroApi('falhou'));
    render(<Fleet />);
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(/Não foi possível carregar a frota/);
    expect(screen.queryByText('Sem itens de frota registados')).toBeNull();
    fireEvent.click(within(alerta).getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Buggy Azul')).toBeTruthy();
    expect(listFleet).toHaveBeenCalledTimes(2);
  });

  it('se_so_os_tours_falham_a_frota_aparece_na_mesma', async () => {
    listUnits.mockRejectedValueOnce(erroApi('falhou'));
    render(<Fleet />);
    expect(await screen.findByText('Buggy Azul')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Frota: eliminar', () => {
  it('se_nao_se_pode_eliminar_mostra_o_motivo_e_a_viatura_fica', async () => {
    deleteFleet.mockRejectedValueOnce(Object.assign(new Error('x'), { response: { status: 409, data: { code: 'FLEET_IN_USE', error: 'em uso' } } }));
    render(<Fleet />);
    await screen.findByText('Buggy Azul');
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    const dialogo = await screen.findByRole('dialog');
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Eliminar' }));
    const alerta = await within(screen.getByRole('dialog')).findByRole('alert');
    expect(alerta.textContent).toMatch(/em uso/i);
    expect(screen.getAllByText('Buggy Azul').length).toBeGreaterThan(0);
  });
});

describe('Frota: formulario', () => {
  it('a_foto_e_enviada_para_o_armazenamento_e_grava_se_o_link', async () => {
    uploadImage.mockResolvedValueOnce({ url: 'https://cdn.exemplo.cv/buggy.jpg' });
    updateFleet.mockResolvedValueOnce(BUGGY({ images: ['https://cdn.exemplo.cv/buggy.jpg'] }));
    render(<Fleet />);
    await screen.findByText('Buggy Azul');
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    const ficheiro = new File(['x'], 'buggy.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Foto da viatura'), { target: { files: [ficheiro] } });
    await waitFor(() => expect(uploadImage).toHaveBeenCalledWith(ficheiro));
    await screen.findByRole('img', { name: 'Viatura' });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(updateFleet).toHaveBeenCalled());
    expect(updateFleet.mock.calls[0][1].images).toEqual(['https://cdn.exemplo.cv/buggy.jpg']);
  });

  it('foto_grande_demais_nao_e_enviada_e_aparece_o_aviso', async () => {
    render(<Fleet />);
    await screen.findByText('Buggy Azul');
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    const grande = new File(['x'], 'grande.jpg', { type: 'image/jpeg' });
    Object.defineProperty(grande, 'size', { value: 6 * 1024 * 1024 });
    fireEvent.change(screen.getByLabelText('Foto da viatura'), { target: { files: [grande] } });
    expect(await screen.findByText(/grande\.jpg/)).toBeTruthy();
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it('capacidade_fora_da_lista_aparece_como_esta_gravada', async () => {
    listFleet.mockResolvedValueOnce([BUGGY({ capacity: 5 })]);
    render(<Fleet />);
    await screen.findByText('Buggy Azul');
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    const select = screen.getByLabelText('Capacidade (lugares)');
    expect(select.value).toBe('5');
    expect(within(select).getByRole('option', { name: '5 lugares' })).toBeTruthy();
  });

  it('o_estado_tem_a_nota_de_que_se_muda_a_mao', async () => {
    render(<Fleet />);
    await screen.findByText('Buggy Azul');
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    expect(screen.getByText(/as reservas não o mudam/)).toBeTruthy();
  });
});

describe('Frota: manutencao', () => {
  it('a_manutencao_de_hoje_nao_aparece_atrasada_e_a_de_ontem_sim_sem_palavra_repetida', async () => {
    listFleet.mockResolvedValueOnce([
      BUGGY({ id: 'a', name: 'Hoje', next_maintenance_at: '2026-12-20T00:00:00+00:00' }),
      BUGGY({ id: 'b', name: 'Ontem', next_maintenance_at: '2026-12-19T00:00:00+00:00' }),
    ]);
    render(<Fleet />);
    expect(await screen.findByText('Manutenção: 2026-12-20')).toBeTruthy();
    const atrasada = screen.getByText(/Manutenção atrasada/);
    expect(atrasada.textContent.trim()).toBe('Manutenção atrasada: 2026-12-19');
  });
});
