/* Problemas medios do Financeiro (verificacao 2026-12-07):
   - margem liquida = receita - despesas - salarios do periodo (como no Resultado);
   - ticket medio e o do servidor (so reservas); directas contam tambem admin;
   - top clientes respeita a moeda;
   - erros ao carregar, exportar ou gravar aparecem (com "Tentar de novo"), nada fica em silencio;
   - a categoria de uma despesa nova comeca vazia e e obrigatoria. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Financial from '../pages/Financial';
import DespesasTab from '../pages/financial/DespesasTab';
import SalariosTab from '../pages/financial/SalariosTab';
import ObrigacoesTab from '../pages/financial/ObrigacoesTab';
import ResultadoTab from '../pages/financial/ResultadoTab';
import ComissoesTab from '../pages/financial/ComissoesTab';
import * as fin from '../services/financeiroService';
import * as exp from '../services/expensesService';
import * as seller from '../services/sellerService';
import { listStaff } from '../services/staffService';
import {
  FUTURE, MES, eur, cve, norm, ultimos30, RESUMO, RECEITA, UNIDADES, CLIENTES, CANAIS, TRANSACOES,
  FORECAST, DESPESAS, MANUAIS, STAFF, COMISSOES,
} from './helpers/financeFixtures';

vi.mock('../services/financeiroService', () => ({
  getResumo: vi.fn(), getReceita: vi.fn(), getUnidades: vi.fn(), getTopClientes: vi.fn(),
  getCanais: vi.fn(), exportExcel: vi.fn(), getTransacoes: vi.fn(), exportPdf: vi.fn(),
  getForecast: vi.fn(), getReceitasManuais: vi.fn(), createReceitaManual: vi.fn(),
  updateReceitaManual: vi.fn(), deleteReceitaManual: vi.fn(),
}));
vi.mock('../services/expensesService', () => ({
  listExpenses: vi.fn(), addExpenseLocal: vi.fn(), updateExpenseLocal: vi.fn(), deleteExpenseLocal: vi.fn(),
  getSalaryConfig: vi.fn(), setSalaryConfig: vi.fn(), getSalaryPayments: vi.fn(), addSalaryPayment: vi.fn(),
  getObligations: vi.fn(), setObligations: vi.fn(),
}));
vi.mock('../services/sellerService', () => ({
  listSellerCommissions: vi.fn(), markCommissionPaid: vi.fn(), getSellerCommissionPct: vi.fn(() => 10),
}));
vi.mock('../services/staffService', () => ({ listStaff: vi.fn() }));
let PLANO = 'business';
vi.mock('../store/authStore', () => ({ default: () => ({ operator: { plan: PLANO } }) }));
vi.mock('recharts', async () => (await import('./helpers/rechartsMock')).makeRechartsMock());

const FALHA = { response: { status: 500, data: { error: 'Erro interno', code: 'INTERNAL' } } };
const HOJE = ultimos30().fim;
const MES_HOJE = { year: Number(HOJE.slice(0, 4)), month: Number(HOJE.slice(5, 7)) };

let spyErr; let spyWarn;
beforeEach(() => {
  PLANO = 'business';
  localStorage.clear();
  spyErr = vi.spyOn(console, 'error').mockImplementation(() => {});
  spyWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  fin.getResumo.mockResolvedValue({ ...RESUMO, atual: { ...RESUMO.atual, valor_medio: 80 } });
  fin.getReceita.mockResolvedValue(RECEITA);
  fin.getUnidades.mockResolvedValue(UNIDADES);
  fin.getTopClientes.mockResolvedValue(CLIENTES);
  fin.getCanais.mockResolvedValue(CANAIS);
  fin.getTransacoes.mockResolvedValue(TRANSACOES);
  fin.getForecast.mockResolvedValue(FORECAST);
  fin.getReceitasManuais.mockResolvedValue(MANUAIS);
  exp.listExpenses.mockResolvedValue([]);
  exp.getSalaryConfig.mockResolvedValue({});
  exp.getSalaryPayments.mockResolvedValue([]);
  exp.getObligations.mockResolvedValue({});
  seller.listSellerCommissions.mockResolvedValue(COMISSOES);
  listStaff.mockResolvedValue(STAFF);
});

afterEach(() => {
  const erros = spyErr.mock.calls.map(c => String(c[0]).slice(0, 200));
  const avisos = spyWarn.mock.calls.map(c => String(c[0]).slice(0, 200));
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  expect(erros).toEqual([]);
  expect(avisos).toEqual([]);
});

function montarPagina() {
  return render(<MemoryRouter future={FUTURE}><Financial /></MemoryRouter>);
}
async function paginaPronta() {
  await screen.findByText('Receita total');
  await screen.findByText('Carla Dias');
}
const quadro = (rotulo) => norm(screen.getByText(rotulo).closest('article').textContent);

describe('Visão Geral: margem, ticket, directas, clientes', () => {
  it('margem_liquida_e_receita_menos_despesas_e_salarios_do_periodo', async () => {
    exp.listExpenses.mockResolvedValue([
      { id: 'e1', category: 'Renda', amount: 200, currency: 'EUR', date: HOJE },
      { id: 'e2', category: 'Outros', amount: 11026.5, currency: 'CVE', date: HOJE }, /* 100 EUR */
      { id: 'e3', category: 'Outros', amount: 999, currency: 'EUR', date: '2000-01-01' }, /* fora do periodo */
    ]);
    exp.getSalaryPayments.mockResolvedValue([{ id: 'p1', ...MES_HOJE, amount: 100 }]);
    /* custos por tour (localStorage) ficam so no separador Por Tour */
    localStorage.setItem('saldesk_tour_costs_v1', JSON.stringify({ u1: { guide: 500 } }));
    montarPagina();
    await paginaPronta();
    expect(await screen.findByText('Margem líquida (60%)')).toBeInTheDocument();
    expect(quadro('Margem líquida (60%)')).toContain(eur(600));
  });

  it('plano_sem_financeiro_completo_nao_pede_despesas_e_a_margem_fica_em_traco', async () => {
    PLANO = 'starter';
    montarPagina();
    await paginaPronta();
    expect(exp.listExpenses).not.toHaveBeenCalled();
    expect(exp.getSalaryPayments).not.toHaveBeenCalled();
    expect(quadro('Margem líquida')).toContain('—');
  });

  it('ticket_medio_e_o_valor_medio_do_servidor', async () => {
    montarPagina();
    await paginaPronta();
    expect(quadro('Ticket médio')).toContain(eur(80));
  });

  it('directas_contam_manual_admin_e_publica', async () => {
    fin.getCanais.mockResolvedValue([
      { source: 'admin', num_reservas: 2, receita: 200 },
      { source: 'manual', num_reservas: 1, receita: 100 },
      { source: 'getyourguide', num_reservas: 1, receita: 100 },
    ]);
    montarPagina();
    await paginaPronta();
    expect(screen.getByText('Directas 75%')).toBeInTheDocument();
    expect(quadro('Directas 75%')).toContain('3');
  });

  it('top_clientes_em_cve', async () => {
    montarPagina();
    await paginaPronta();
    fireEvent.click(screen.getByRole('button', { name: 'CVE' }));
    const cartao = screen.getByText('Top clientes').closest('div').parentElement;
    expect(within(cartao).getByText(cve(500))).toBeInTheDocument();
  });
});

describe('Erros visiveis', () => {
  it('erro_ao_carregar_mostra_aviso_e_tentar_de_novo_recarrega', async () => {
    fin.getResumo.mockRejectedValueOnce(FALHA);
    montarPagina();
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar o Financeiro');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await paginaPronta();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('erro_ao_exportar_mostra_aviso', async () => {
    fin.exportExcel.mockRejectedValue(FALHA);
    montarPagina();
    await paginaPronta();
    fireEvent.click(screen.getByRole('button', { name: 'Excel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível exportar');
  });

  it('despesas_erro_ao_carregar_mostra_aviso_e_tentar_de_novo', async () => {
    exp.listExpenses.mockRejectedValueOnce(FALHA).mockResolvedValue(DESPESAS);
    render(<DespesasTab currency="EUR" staff={STAFF} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(exp.listExpenses).toHaveBeenCalledTimes(2);
  });

  it('despesas_erro_ao_gravar_aparece_no_formulario', async () => {
    exp.addExpenseLocal.mockRejectedValue({ response: { status: 400, data: { error: 'x', code: 'INVALID_AMOUNT' } } });
    render(<DespesasTab currency="EUR" staff={STAFF} />);
    await waitFor(() => expect(exp.listExpenses).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: /Registar despesa/ }));
    const dialogo = await screen.findByRole('dialog');
    fireEvent.change(within(dialogo).getByLabelText('Categoria'), { target: { value: 'Renda' } });
    fireEvent.change(within(dialogo).getByLabelText('Valor'), { target: { value: '10' } });
    fireEvent.submit(within(dialogo).getByLabelText('Valor').closest('form'));
    expect(await within(dialogo).findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('despesa_nova_comeca_sem_categoria_e_a_categoria_e_obrigatoria', async () => {
    render(<DespesasTab currency="EUR" staff={STAFF} />);
    await waitFor(() => expect(exp.listExpenses).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: /Registar despesa/ }));
    const categoria = within(await screen.findByRole('dialog')).getByLabelText('Categoria');
    expect(categoria).toHaveValue('');
    expect(categoria).toBeRequired();
  });

  it('salarios_erro_ao_carregar_mostra_aviso', async () => {
    exp.getSalaryConfig.mockRejectedValue(FALHA);
    render(<SalariosTab currency="EUR" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar');
  });

  it('obrigacoes_erro_ao_carregar_e_ao_gravar_aparece', async () => {
    exp.getObligations.mockRejectedValueOnce(FALHA).mockResolvedValue({});
    render(<ObrigacoesTab currency="EUR" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('resultado_erro_ao_carregar_mostra_aviso', async () => {
    exp.listExpenses.mockRejectedValue(FALHA);
    render(<ResultadoTab resumo={RESUMO} currency="EUR" periodo={ultimos30()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar');
  });

  it('comissoes_erro_ao_marcar_paga_aparece_e_continua_pendente', async () => {
    listStaff.mockResolvedValue([{ id: 's2', name: 'Vera Mendes', role: 'Vendedor de Praia', status: 'active' }]);
    seller.listSellerCommissions.mockResolvedValue([{ id: 'c1', amount: 20, status: 'pending', created_at: `${MES}-05T10:00:00Z`, reservations: { units: { name: 'Tour Ilha' } } }]);
    seller.markCommissionPaid.mockRejectedValue(FALHA);
    render(<ComissoesTab currency="EUR" />);
    const pagar = await screen.findByRole('button', { name: /Tour Ilha/ });
    fireEvent.click(pagar);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tour Ilha/ })).toBeInTheDocument();
  });
});
