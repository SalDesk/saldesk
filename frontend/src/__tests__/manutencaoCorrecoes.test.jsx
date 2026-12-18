/* Manutencao (verificacao do sistema): erros visiveis, gravar sobre a viatura actual, dias contados
   no calendario de Cabo Verde, "expira hoje", data da proxima revisao com alerta, apagar uma
   intervencao, valores negativos recusados e tipos com acentos. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Maintenance from '../pages/Maintenance';
import { listUnits, getUnit, updateUnit } from '../services/unitsService';
import { diasAte } from '../utils/diasAte';

vi.mock('../services/unitsService', () => ({ listUnits: vi.fn(), getUnit: vi.fn(), updateUnit: vi.fn() }));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

function viatura(meta) {
  return { id: 'v1', name: 'Panda', unit_type: 'Economico', status: 'active', description: JSON.stringify({ plate: 'AA-11-BB', ...meta }) };
}

function abrir() {
  return render(<MemoryRouter future={FUTURE}><Maintenance /></MemoryRouter>);
}

/* 18/12/2026 as 23:30 em Cabo Verde = 19/12 00:30 UTC */
const AGORA = new Date('2026-12-19T00:30:00Z');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AGORA);
  listUnits.mockReset();
  getUnit.mockReset();
  updateUnit.mockReset().mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('diasAte', () => {
  it('conta dias de calendario a partir de hoje em Cabo Verde', () => {
    expect(diasAte('2026-12-18')).toBe(0);
    expect(diasAte('2026-12-20')).toBe(2);
    expect(diasAte('2026-12-17')).toBe(-1);
    expect(diasAte('')).toBeNull();
    expect(diasAte('lixo')).toBeNull();
  });
});

describe('Manutencao: correcoes', () => {
  it('erro ao carregar mostra aviso e tentar de novo, nunca "sem alertas"', async () => {
    listUnits.mockRejectedValueOnce(new Error('rede')).mockResolvedValue([viatura({})]);
    abrir();
    expect(await screen.findByText('Não foi possível carregar as viaturas.')).toBeInTheDocument();
    expect(screen.queryByText(/Tudo em ordem|Sem alertas/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(screen.queryByText('Não foi possível carregar as viaturas.')).not.toBeInTheDocument());
  });

  it('documento que expira hoje: "expira hoje" e urgente; dias contados no calendario de Cabo Verde', async () => {
    listUnits.mockResolvedValue([viatura({ seguro_expiry: '2026-12-18', iuc_expiry: '2026-12-20' })]);
    abrir();
    expect(await screen.findByText('Seguro — expira hoje')).toBeInTheDocument();
    expect(screen.getByText('IUC — expira em 2 dias (2026-12-20)')).toBeInTheDocument();
  });

  it('viatura inactiva nao gera alertas; continua na tabela de documentos', async () => {
    listUnits.mockResolvedValue([
      viatura({ seguro_expiry: '2026-12-10' }),
      { id: 'v2', name: 'Hilux', unit_type: 'SUV', status: 'inactive',
        description: JSON.stringify({ plate: 'ZZ-99-ZZ', seguro_expiry: '2026-12-10', next_revision_km: 100, current_km: 900 }) },
    ]);
    abrir();
    expect(await screen.findAllByText('Seguro — expirado há 8 dias')).toHaveLength(1);
    expect(screen.queryByText(/Revisão — atrasada/)).not.toBeInTheDocument();
    expect(screen.getByText('2 viatura(s) · 1 alerta(s)')).toBeInTheDocument();
    /* a tabela de documentos continua a mostrar a viatura parada */
    expect(screen.getAllByText(/ZZ-99-ZZ/).length).toBeGreaterThan(0);
  });

  it('a data da proxima revisao gera alerta', async () => {
    listUnits.mockResolvedValue([viatura({ revisao_expiry: '2026-12-25' })]);
    abrir();
    expect(await screen.findByText('Revisão — expira em 7 dias (2026-12-25)')).toBeInTheDocument();
  });

  async function registar(campos) {
    fireEvent.click(await screen.findByRole('button', { name: 'Registar intervenção' }));
    const dialogo = await screen.findByRole('dialog');
    const selects = within(dialogo).getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: 'v1' } });
    if (campos.tipo) fireEvent.change(selects[1], { target: { value: campos.tipo } });
    const datas = dialogo.querySelectorAll('input[type="date"]');
    if (campos.next_date) fireEvent.change(datas[1], { target: { value: campos.next_date } });
    const numeros = dialogo.querySelectorAll('input[type="number"]');
    if (campos.km !== undefined) fireEvent.change(numeros[0], { target: { value: campos.km } });
    if (campos.cost !== undefined) fireEvent.change(numeros[1], { target: { value: campos.cost } });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Registar' }));
    return dialogo;
  }

  it('grava sobre a viatura lida no momento (nao apaga intervencoes de outra pessoa) e guarda a data da revisao', async () => {
    listUnits.mockResolvedValue([viatura({ maintenance_history: [] })]);
    getUnit.mockResolvedValue(viatura({ maintenance_history: [{ id: 7, tipo: 'Pneus', date: '2026-12-18' }] }));
    abrir();
    await registar({ tipo: 'Revisao', next_date: '2027-06-01' });
    await waitFor(() => expect(updateUnit).toHaveBeenCalled());
    expect(getUnit).toHaveBeenCalledWith('v1');
    const meta = JSON.parse(updateUnit.mock.calls[0][1].description);
    expect(meta.maintenance_history.map((h) => h.tipo)).toEqual(['Revisao', 'Pneus']);
    expect(meta.revisao_expiry).toBe('2027-06-01');
  });

  it('erro ao gravar fica no formulario, que continua aberto', async () => {
    listUnits.mockResolvedValue([viatura({})]);
    getUnit.mockResolvedValue(viatura({}));
    updateUnit.mockRejectedValue(Object.assign(new Error('x'), { response: { status: 403, data: { code: 'OPERATOR_ONLY', error: 'Apenas para operadores.' } } }));
    abrir();
    const dialogo = await registar({});
    expect(await within(dialogo).findByRole('alert')).toHaveTextContent('Apenas para operadores.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('km ou custo negativos sao recusados sem gravar', async () => {
    listUnits.mockResolvedValue([viatura({})]);
    abrir();
    const dialogo = await registar({ cost: '-5' });
    expect(await within(dialogo).findByRole('alert')).toHaveTextContent('não podem ser negativos');
    expect(updateUnit).not.toHaveBeenCalled();
  });

  it('apagar uma intervencao pede confirmacao e grava o historico sem ela', async () => {
    const historico = [{ id: 1, tipo: 'Inspecao', date: '2026-12-01' }, { id: 2, tipo: 'Oleo', date: '2026-11-01' }];
    listUnits.mockResolvedValue([viatura({ maintenance_history: historico })]);
    getUnit.mockResolvedValue(viatura({ maintenance_history: historico }));
    abrir();
    expect(await screen.findByText('Óleo')).toBeInTheDocument();
    expect(screen.getAllByText('Inspeção').length).toBeGreaterThan(1); // cabecalho da tabela e historico
    fireEvent.click(screen.getAllByRole('button', { name: 'Apagar intervenção' })[0]);
    expect(updateUnit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Apagar' }));
    await waitFor(() => expect(updateUnit).toHaveBeenCalled());
    const meta = JSON.parse(updateUnit.mock.calls[0][1].description);
    expect(meta.maintenance_history.map((h) => h.id)).toEqual([2]);
  });
});
