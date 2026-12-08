import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Financial from '../pages/Financial';
import TransacoesTable from '../pages/financial/TransacoesTable';
import Comparativo from '../pages/financial/Comparativo';
import PorTourTab from '../pages/financial/PorTourTab';
import PrevisaoTab from '../pages/financial/PrevisaoTab';
import CaixaTab from '../pages/financial/CaixaTab';
import CostEditModal from '../pages/financial/CostEditModal';
import KpiCard from '../components/financial/KpiCard';
import RevenueChart from '../components/financial/RevenueChart';
import ChannelChart from '../components/financial/ChannelChart';
import ServiceBarChart from '../components/financial/ServiceBarChart';
import TopCustomersList from '../components/financial/TopCustomersList';
import * as fin from '../services/financeiroService';
import * as exp from '../services/expensesService';
import * as seller from '../services/sellerService';
import { listStaff } from '../services/staffService';
import { coresDosGraficos, dadosDoGrafico } from './helpers/rechartsMock';
import {
  FUTURE, MES, eur, cve, fmtDate, RESUMO, RECEITA, UNIDADES, CLIENTES, CANAIS, TRANSACOES,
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
vi.mock('../store/authStore', () => ({ default: () => ({ operator: { plan: 'business' } }) }));
vi.mock('recharts', async () => (await import('./helpers/rechartsMock')).makeRechartsMock());

let spyErr; let spyWarn;

beforeEach(() => {
  localStorage.clear();
  spyErr = vi.spyOn(console, 'error').mockImplementation(() => {});
  spyWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  fin.getResumo.mockResolvedValue(RESUMO);
  fin.getReceita.mockResolvedValue(RECEITA);
  fin.getUnidades.mockResolvedValue(UNIDADES);
  fin.getTopClientes.mockResolvedValue(CLIENTES);
  fin.getCanais.mockResolvedValue(CANAIS);
  fin.getTransacoes.mockResolvedValue(TRANSACOES);
  fin.getForecast.mockResolvedValue(FORECAST);
  fin.getReceitasManuais.mockResolvedValue(MANUAIS);
  exp.listExpenses.mockResolvedValue(DESPESAS);
  exp.getSalaryConfig.mockResolvedValue({});
  exp.getSalaryPayments.mockResolvedValue([]);
  exp.getObligations.mockResolvedValue({});
  seller.listSellerCommissions.mockResolvedValue(COMISSOES);
  listStaff.mockResolvedValue(STAFF);
});

afterEach(() => {
  /* ler as contagens ANTES de restaurar os espioes */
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
  await screen.findByText('Carla Dias'); /* transacoes carregadas */
}
const HEX = /#[0-9A-Fa-f]{3,8}(?![0-9A-Za-z])/;
const NOMEADAS = /(?:^|[\s"'])(?:[a-z-]+:)?(?:text|bg|border)-(?:green|yellow|blue|red)-\d/;

/* ───────────────────────── caracterizacao ───────────────────────── */

describe('Visão Geral: KPIs e gráficos da página', () => {
  it('kpis_receita_directas_ticket_medio_e_margem_sem_custos', async () => {
    exp.listExpenses.mockResolvedValue([]);
    montarPagina();
    await paginaPronta();
    expect(screen.getByText('Receita total')).toBeInTheDocument();
    expect(screen.getAllByText(eur(1000)).length).toBeGreaterThan(0);
    expect(screen.getByText('vs período ant.')).toBeInTheDocument();
    expect(screen.getByText('Directas 60%')).toBeInTheDocument();
    expect(screen.getByText('4 via OTA')).toBeInTheDocument();
    expect(screen.getByText('Ticket médio')).toBeInTheDocument();
    expect(screen.getAllByText(eur(100)).length).toBeGreaterThan(0);
    /* sem despesas nem salarios a margem e a propria receita e o rotulo nao leva percentagem */
    expect(await screen.findByText('Margem líquida')).toBeInTheDocument();
  });

  it('custos_por_tour_nao_entram_na_margem_liquida', async () => {
    /* os custos por tour (localStorage) ficam no separador Por Tour; a margem e receita - despesas - salarios */
    localStorage.setItem('saldesk_tour_costs_v1', JSON.stringify({ u1: { guide: 100, transport: 50 } }));
    exp.listExpenses.mockResolvedValue([]);
    montarPagina();
    await paginaPronta();
    expect(await screen.findByText('Margem líquida')).toBeInTheDocument();
    expect(screen.queryByText('Margem líquida (85%)')).toBeNull();
    expect(screen.getByText('crescimento')).toBeInTheDocument();
  });

  it('top_clientes_mostra_os_nomes_e_valores', async () => {
    montarPagina();
    await paginaPronta();
    const cartao = screen.getByText('Top clientes').closest('div').parentElement;
    expect(within(cartao).getByText('Ana Silva')).toBeInTheDocument();
    expect(within(cartao).getByText('€500')).toBeInTheDocument();
    expect(within(cartao).getByText('Bruno Costa')).toBeInTheDocument();
  });

  it('comparativo_so_aparece_com_periodo_anterior', async () => {
    montarPagina();
    await paginaPronta();
    expect(screen.getByText('Comparativo com período anterior')).toBeInTheDocument();
    cleanup();
    fin.getResumo.mockResolvedValue({ atual: RESUMO.atual });
    montarPagina();
    await paginaPronta();
    expect(screen.queryByText('Comparativo com período anterior')).toBeNull();
  });

  it('actualizar_repete_getTransacoes', async () => {
    montarPagina();
    await paginaPronta();
    expect(fin.getTransacoes).toHaveBeenCalledTimes(1);
    const botao = screen.getByText('Transações').parentElement.querySelector('button');
    fireEvent.click(botao);
    await waitFor(() => expect(fin.getTransacoes).toHaveBeenCalledTimes(2));
    await screen.findByText('Carla Dias');
  });

  it('moeda_cve_converte_os_graficos_e_a_tabela', async () => {
    montarPagina();
    await paginaPronta();
    fireEvent.click(screen.getByRole('button', { name: 'CVE' }));
    expect(screen.getAllByText(cve(1000)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(cve(200)).length).toBeGreaterThan(0); /* transacao t1 */
    const barras = dadosDoGrafico('bar');
    expect(barras.map(b => b.receita)).toEqual([66159, 44106]); /* 600 e 400 EUR a 110,265 */
  });
});

describe('TransacoesTable', () => {
  const montar = (props = {}) => render(<TransacoesTable transacoes={TRANSACOES} currency="EUR" loading={false} {...props} />);

  it('mostra_as_colunas_e_as_linhas', () => {
    montar();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Data', 'Cliente', 'Serviço', 'Canal', 'Método', 'Montante', 'Estado', '']); /* a ultima coluna e a accao de registar pagamento */
    const linha = screen.getByText('Ana Silva').closest('tr');
    expect(linha).toHaveTextContent(fmtDate(`${MES}-03`));
    expect(linha).toHaveTextContent('Tour Ilha');
    expect(linha).toHaveTextContent('Directa');
    expect(linha).toHaveTextContent('PayPal');
    expect(linha).toHaveTextContent(eur(200));
    expect(linha).toHaveTextContent('Pago');
    expect(screen.getByText('Carla Dias').closest('tr')).toHaveTextContent('Pendente');
    expect(screen.getByText('Carla Dias').closest('tr')).toHaveTextContent('Manual');
    expect(screen.getByText('3 transação(ões)')).toBeInTheDocument();
  });

  it('filtra_por_pesquisa_no_cliente_ou_no_servico', () => {
    montar();
    fireEvent.change(screen.getByPlaceholderText('Pesquisar...'), { target: { value: 'carla' } });
    expect(screen.getByText('1 transação(ões)')).toBeInTheDocument();
    expect(screen.queryByText('Ana Silva')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Pesquisar...'), { target: { value: 'MERG' } });
    expect(screen.getByText('Bruno Costa')).toBeInTheDocument();
    expect(screen.queryByText('Carla Dias')).toBeNull();
  });

  it('filtra_por_metodo_e_por_estado', () => {
    montar();
    const [metodo, estado] = screen.getAllByRole('combobox');
    fireEvent.change(metodo, { target: { value: 'cash' } });
    expect(screen.getByText('2 transação(ões)')).toBeInTheDocument();
    expect(screen.queryByText('Ana Silva')).toBeNull();
    fireEvent.change(estado, { target: { value: 'pending' } });
    expect(screen.getByText('1 transação(ões)')).toBeInTheDocument();
    expect(screen.getByText('Carla Dias')).toBeInTheDocument();
    expect(Array.from(metodo.options).map(o => o.textContent)).toEqual(['Todos os métodos', 'PayPal', 'SISP', 'Dinheiro', 'Transferência']);
    expect(Array.from(estado.options).map(o => o.textContent)).toEqual(['Todos os estados', 'Pago', 'Pendente', 'Parcial', 'Reembolsado']);
  });

  it('mostra_no_maximo_50_linhas', () => {
    const muitas = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, check_in: `${MES}-03`, customer_name: `Cliente ${i}`, total_price: 10 }));
    montar({ transacoes: muitas });
    expect(screen.getAllByRole('row')).toHaveLength(51); /* cabecalho + 50 */
    expect(screen.getByText('60 transação(ões)')).toBeInTheDocument();
  });

  it('campos_em_falta_dao_travessao_e_zero', () => {
    montar({ transacoes: [{ id: 'x' }] });
    const linha = screen.getAllByRole('row')[1];
    expect(linha).toHaveTextContent(eur(0));
    expect(within(linha).getAllByText('—').length).toBeGreaterThanOrEqual(5);
  });

  it('moeda_cve_converte_o_montante', () => {
    montar({ currency: 'CVE' });
    expect(screen.getByText('Ana Silva').closest('tr')).toHaveTextContent(cve(200));
  });

  it('sem_transacoes_mostra_o_vazio', () => {
    montar({ transacoes: [] });
    expect(screen.getByText('Sem transações no período')).toBeInTheDocument();
    montar({ transacoes: null });
    expect(screen.getAllByText('Sem transações no período')).toHaveLength(2);
  });

  it('em_carga_mostra_o_spinner_e_nao_a_tabela', () => {
    montar({ loading: true });
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('Sem transações no período')).toBeNull();
  });
});

describe('Comparativo', () => {
  it('mostra_actual_anterior_e_variacao', () => {
    render(<Comparativo resumo={RESUMO} currency="EUR" />);
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Métrica', 'Período actual', 'Período anterior', 'Variação']);
    const receita = screen.getByText('Receita').closest('tr');
    expect(receita).toHaveTextContent(eur(1000));
    expect(receita).toHaveTextContent(eur(800));
    /* a diferenca em dinheiro (1000 - 800) e a percentagem; nunca a % como se fosse dinheiro */
    expect(receita).toHaveTextContent(`+${eur(200)} (+25%)`);
    expect(screen.getByText('Reservas').closest('tr')).toHaveTextContent('+25');
    const ocup = screen.getByText('Ocupação').closest('tr');
    expect(ocup).toHaveTextContent('50.0%');
    expect(ocup).toHaveTextContent('40.0%');
    expect(ocup).toHaveTextContent('+10.0 p.p.');
  });

  it('variacao_zero_ou_nula_mostra_travessao_e_negativa_nao_leva_mais', () => {
    const resumo = { ...RESUMO, anterior: { ...RESUMO.anterior, receita: 1000 }, variacao: { receita: 0, num_reservas: null, taxa_ocupacao: -5 } };
    render(<Comparativo resumo={resumo} currency="EUR" />);
    expect(within(screen.getByText('Receita').closest('tr')).getByText('—')).toBeInTheDocument();
    expect(within(screen.getByText('Reservas').closest('tr')).getByText('—')).toBeInTheDocument();
    expect(screen.getByText('Ocupação').closest('tr')).toHaveTextContent('-5.0 p.p.');
  });

  it('receita_a_descer_mostra_menos_e_a_percentagem_negativa', () => {
    render(<Comparativo resumo={{ ...RESUMO, atual: { ...RESUMO.atual, receita: 600 } }} currency="EUR" />);
    expect(screen.getByText('Receita').closest('tr')).toHaveTextContent(`-${eur(200)} (-25%)`);
  });

  it('nao_desenha_nada_sem_periodo_anterior_ou_variacao', () => {
    const { container } = render(<Comparativo resumo={{ atual: RESUMO.atual, variacao: RESUMO.variacao }} currency="EUR" />);
    expect(container).toBeEmptyDOMElement();
    const outro = render(<Comparativo resumo={null} currency="EUR" />);
    expect(outro.container).toBeEmptyDOMElement();
  });

  it('moeda_cve_converte_receita_e_variacao', () => {
    render(<Comparativo resumo={RESUMO} currency="CVE" />);
    expect(screen.getByText('Receita').closest('tr')).toHaveTextContent(cve(1000));
    expect(screen.getByText('Receita').closest('tr')).toHaveTextContent(`+${cve(200)} (+25%)`);
  });
});

describe('Gráficos de receitas', () => {
  it('canais_consolidam_directa_com_public_e_manual_com_admin', () => {
    render(<ChannelChart data={[
      { source: 'direct', num_reservas: 2, receita: 100 }, { source: 'public', num_reservas: 3, receita: 50 },
      { source: 'admin', num_reservas: 1, receita: 10 }, { source: 'manual', num_reservas: 4, receita: 20 },
      { source: 'booking_com', num_reservas: 5, receita: 70 },
    ]} />);
    expect(dadosDoGrafico('pie')).toEqual([
      { name: 'Directa', num_reservas: 5, receita: 150 },
      { name: 'Manual', num_reservas: 5, receita: 30 },
      { name: 'Booking.com', num_reservas: 5, receita: 70 },
    ]);
  });

  it('canais_sem_dados_mostra_o_texto', () => {
    render(<ChannelChart data={[]} />);
    expect(screen.getByText('Sem dados')).toBeInTheDocument();
  });

  it('top_5_servicos_ordenados_por_receita_com_nome_cortado_aos_16', () => {
    const unidades = [
      { name: 'A', receita: 10, num_reservas: 1 }, { name: 'Passeio de barco muito comprido', receita: 90, num_reservas: 2 },
      { name: 'C', receita: 30, num_reservas: 3 }, { name: 'D', receita: 20, num_reservas: 4 },
      { name: 'E', receita: 50, num_reservas: 5 }, { name: 'F', receita: 40, num_reservas: 6 },
    ];
    render(<ServiceBarChart data={unidades} currency="EUR" />);
    const d = dadosDoGrafico('bar');
    expect(d.map(x => x.receita)).toEqual([90, 50, 40, 30, 20]);
    expect(d[0].name).toBe('Passeio de barco…');
    expect(d[0].fullName).toBe('Passeio de barco muito comprido');
  });

  it('servicos_sem_dados_mostra_o_texto', () => {
    render(<ServiceBarChart data={[]} />);
    expect(screen.getByText('Sem dados de serviços')).toBeInTheDocument();
  });

  it('receita_por_periodo_converte_etiquetas_e_valores', () => {
    render(<RevenueChart data={[{ periodo: '2026-11-03', receita: 10, num_reservas: 2 }]} granularidade="day" currency="CVE" />);
    const d = dadosDoGrafico('area');
    expect(d).toEqual([{ label: '3 Nov', receita: 1103, reservas: 2 }]); /* 10 EUR a 110,265 */
    cleanup();
    render(<RevenueChart data={[{ periodo: '2026-11', receita: 10 }]} granularidade="month" currency="EUR" />);
    expect(dadosDoGrafico('area')[0].label).toBe('Nov 2026');
  });

  it('receita_por_periodo_sem_dados_mostra_o_texto', () => {
    render(<RevenueChart data={[]} granularidade="day" />);
    expect(screen.getByText('Sem dados para o período seleccionado')).toBeInTheDocument();
  });

  it('top_clientes_barra_proporcional_ao_maior_e_vazio', () => {
    const { container } = render(<TopCustomersList data={CLIENTES} />);
    const barras = container.querySelectorAll('[style*="width"]');
    expect(barras[0].style.width).toBe('100%');
    expect(barras[1].style.width).toBe('60%');
    cleanup();
    render(<TopCustomersList data={[]} />);
    expect(screen.getByText('Sem dados')).toBeInTheDocument();
  });
});

/* ───────────────────────── design system ───────────────────────── */

describe('Visão Geral com o design system', () => {
  it('as_duas_tabelas_tem_role_table_e_as_colunas_esperadas', () => {
    render(<TransacoesTable transacoes={TRANSACOES} currency="EUR" loading={false} />);
    const tabela = screen.getByRole('table');
    expect(within(tabela).getAllByRole('columnheader')).toHaveLength(8); /* + accao de registar pagamento */
    cleanup();
    render(<Comparativo resumo={RESUMO} currency="EUR" />);
    expect(within(screen.getByRole('table')).getAllByRole('columnheader')).toHaveLength(4);
  });

  it('os_campos_de_filtro_tem_nome_acessivel', () => {
    render(<TransacoesTable transacoes={TRANSACOES} currency="EUR" loading={false} />);
    expect(screen.getByLabelText('Pesquisar transações')).toBeInTheDocument();
    expect(screen.getByLabelText('Método de pagamento')).toBeInTheDocument();
    expect(screen.getByLabelText('Estado do pagamento')).toBeInTheDocument();
  });

  it('transacoes_e_comparativo_sem_hexadecimais_nem_cores_nomeadas', () => {
    const { container } = render(<><TransacoesTable transacoes={TRANSACOES} currency="EUR" loading={false} /><Comparativo resumo={RESUMO} currency="EUR" /></>);
    const html = container.innerHTML;
    expect(html).not.toMatch(HEX);
    expect(html).not.toMatch(NOMEADAS);
    expect(html).not.toMatch(/text-error/);
  });

  it('o_estado_pago_usa_os_tokens_de_sucesso', () => {
    render(<TransacoesTable transacoes={TRANSACOES} currency="EUR" loading={false} />);
    const pago = within(screen.getByText('Ana Silva').closest('tr')).getByText('Pago');
    expect(pago.className).toContain('var(--success)');
    expect(pago.className).toContain('var(--success-light)');
    const pendente = within(screen.getByText('Carla Dias').closest('tr')).getByText('Pendente');
    expect(pendente.className).toContain('var(--warning)');
  });

  it('o_vazio_das_transacoes_usa_o_EmptyState', () => {
    render(<TransacoesTable transacoes={[]} currency="EUR" loading={false} />);
    expect(screen.getByText('Sem transações no período')).toHaveClass('font-display');
  });

  it('o_botao_de_actualizar_transacoes_tem_nome_acessivel', async () => {
    montarPagina();
    await paginaPronta();
    expect(screen.getByRole('button', { name: 'Actualizar transações' })).toBeInTheDocument();
  });

  it('os_graficos_da_visao_geral_so_usam_cores_var', async () => {
    montarPagina();
    await paginaPronta();
    const cores = coresDosGraficos();
    expect(cores.length).toBeGreaterThan(10);
    expect(cores.filter(c => !c.startsWith('var(--'))).toEqual([]);
  });

  it('o_delta_positivo_do_KpiCard_usa_o_token_de_sucesso', () => {
    render(<KpiCard label="Receita" value={100} delta={5} format="euro" />);
    const delta = screen.getByText('+€5').closest('div');
    expect(delta.className).toContain('var(--success)');
    expect(delta.className).not.toMatch(HEX);
  });
});

/* ───────────────────────── Tarefa 4: Por Tour, Previsao e Caixa ───────────────────────── */

const CUSTOS = { u1: { guide: 100, transport: 50, tickets: 0, meals: 0, other: 0 } };
/* funciona antes (fundo da linha) e depois (data-destaque no nome) da migracao */
function destaqueDaLinha(tr) {
  if (tr.className.includes('ECFDF5')) return 'melhor';
  if (tr.className.includes('bg-red-50')) return 'pior';
  const el = tr.querySelector('[data-destaque]');
  return el ? el.getAttribute('data-destaque') : null;
}
const montarPorTour = (props = {}) => render(<PorTourTab unidades={UNIDADES} currency="EUR" costs={CUSTOS} onEditCosts={() => {}} {...props} />);

describe('Por Tour', () => {
  it('calcula_custo_margem_e_percentagem_a_partir_dos_custos_guardados', () => {
    montarPorTour();
    expect(screen.getByText('Custos operacionais por tour')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Tour', 'Reservas', 'Receita bruta', 'Custo', 'Margem', '%', '']);
    const u1 = screen.getAllByText('Tour Ilha').pop().closest('tr');
    expect(u1).toHaveTextContent(eur(600));
    expect(u1).toHaveTextContent(eur(150)); /* custo */
    expect(u1).toHaveTextContent(eur(450)); /* margem */
    expect(u1).toHaveTextContent('75.0%');
    /* sem custos guardados: custo, margem e % ficam em travessao */
    const u2 = screen.getAllByText('Mergulho').pop().closest('tr');
    expect(u2).toHaveTextContent(eur(400));
    expect(within(u2).getAllByText('—')).toHaveLength(3);
  });

  it('a_maior_margem_e_melhor_e_a_menor_e_pior_so_se_forem_diferentes', () => {
    montarPorTour();
    expect(destaqueDaLinha(screen.getAllByText('Mergulho').pop().closest('tr'))).toBe('melhor'); /* 100% */
    expect(destaqueDaLinha(screen.getAllByText('Tour Ilha').pop().closest('tr'))).toBe('pior'); /* 75% */
    cleanup();
    montarPorTour({ unidades: [UNIDADES[0]] });
    expect(destaqueDaLinha(screen.getAllByText('Tour Ilha').pop().closest('tr'))).toBe('melhor'); /* so uma: nunca pior */
    cleanup();
    montarPorTour({ costs: {} });
    const linhas = [screen.getAllByText('Tour Ilha').pop().closest('tr'), screen.getAllByText('Mergulho').pop().closest('tr')];
    expect(linhas.map(destaqueDaLinha)).toEqual(['melhor', 'melhor']); /* margem de 100% nas duas */
  });

  it('unidade_com_receita_zero_nao_tem_margem_nem_destaque', () => {
    montarPorTour({ unidades: [{ unit_id: 'u9', name: 'Vazio', receita: 0, num_reservas: 0 }] });
    expect(destaqueDaLinha(screen.getByText('Vazio').closest('tr'))).toBeNull();
  });

  it('editar_custos_chama_onEditCosts_com_o_id_e_o_nome', () => {
    const onEdit = vi.fn();
    montarPorTour({ onEditCosts: onEdit });
    fireEvent.click(within(screen.getAllByText('Tour Ilha').pop().closest('tr')).getByRole('button'));
    expect(onEdit).toHaveBeenCalledWith('u1', 'Tour Ilha');
  });

  it('sem_dados_mostra_o_vazio', () => {
    montarPorTour({ unidades: [] });
    expect(screen.getByText('Sem dados de tours no período.')).toBeInTheDocument();
    cleanup();
    montarPorTour({ unidades: null });
    expect(screen.getByText('Sem dados de tours no período.')).toBeInTheDocument();
  });
});

describe('CostEditModal', () => {
  const montar = (props = {}) => render(<CostEditModal open onClose={() => {}} unitId="u1" unitName="Tour Ilha" costs={CUSTOS.u1} onSave={() => {}} {...props} />);

  it('mostra_os_cinco_campos_com_os_valores_e_o_total', () => {
    montar();
    expect(screen.getByText('Custos — Tour Ilha')).toBeInTheDocument();
    const campos = screen.getAllByRole('spinbutton');
    expect(campos).toHaveLength(5);
    expect(campos.map(c => c.value)).toEqual(['100', '50', '0', '0', '0']);
    expect(screen.getByText('€150.00')).toBeInTheDocument();
    ['Guia / Instrutor', 'Transporte', 'Bilhetes / Entrada', 'Refeições', 'Outros'].forEach(r => expect(screen.getByText(r)).toBeInTheDocument());
  });

  it('o_total_soma_os_cinco_e_guardar_envia_os_campos_e_fecha', () => {
    const onSave = vi.fn(); const onClose = vi.fn();
    montar({ onSave, onClose });
    const campos = screen.getAllByRole('spinbutton');
    fireEvent.change(campos[2], { target: { value: '20.5' } });
    fireEvent.change(campos[4], { target: { value: '9' } });
    expect(screen.getByText('€179.50')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(onSave).toHaveBeenCalledWith('u1', { guide: 100, transport: 50, tickets: '20.5', meals: 0, other: '9' });
    expect(onClose).toHaveBeenCalled();
  });

  it('sem_custos_comeca_a_zero_e_cancelar_so_fecha', () => {
    const onSave = vi.fn(); const onClose = vi.fn();
    montar({ costs: undefined, onSave, onClose });
    expect(screen.getAllByRole('spinbutton').map(c => c.value)).toEqual(['0', '0', '0', '0', '0']);
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onClose).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('na_pagina_guardar_grava_em_localStorage', async () => {
    montarPagina();
    await paginaPronta();
    fireEvent.click(screen.getAllByText('Por Tour')[0]);
    const linha = (await screen.findAllByText('Tour Ilha')).pop().closest('tr');
    fireEvent.click(within(linha).getByRole('button'));
    const campos = await screen.findAllByRole('spinbutton');
    fireEvent.change(campos[0], { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(JSON.parse(localStorage.getItem('saldesk_tour_costs_v1'))).toEqual({ u1: { guide: '100', transport: 0, tickets: 0, meals: 0, other: 0 } });
    expect(screen.queryByText('Custos — Tour Ilha')).toBeNull();
  });
});

describe('Previsão', () => {
  it('mostra_kpis_semanas_e_o_aviso_abaixo_de_80_da_media', () => {
    render(<PrevisaoTab forecast={FORECAST} currency="EUR" loading={false} />);
    expect(screen.getByText('Previsão abaixo da média histórica. Considera ações de marketing.')).toBeInTheDocument();
    expect(screen.getByText('Receita confirmada (próximo período)')).toBeInTheDocument();
    [500, 700, 900].forEach(v => expect(screen.getAllByText(eur(v)).length).toBeGreaterThan(0));
    expect(screen.getByText('Previsão semanal')).toBeInTheDocument();
    expect(screen.getByText('Semana 1')).toBeInTheDocument();
    expect(screen.getByText('2 reserva(s)')).toBeInTheDocument();
    expect(screen.getByText(eur(250))).toBeInTheDocument();
  });

  it('sem_aviso_a_80_ou_mais_da_media_ou_sem_media_e_sem_semanas_sem_cartao', () => {
    render(<PrevisaoTab forecast={{ ...FORECAST, confirmed_future_revenue: 720, weeks: [] }} currency="EUR" loading={false} />);
    expect(screen.queryByText(/Previsão abaixo da média/)).toBeNull();
    expect(screen.queryByText('Previsão semanal')).toBeNull();
    cleanup();
    render(<PrevisaoTab forecast={{ ...FORECAST, historical_avg: 0, confirmed_future_revenue: 0 }} currency="EUR" loading={false} />);
    expect(screen.queryByText(/Previsão abaixo da média/)).toBeNull();
  });

  it('etiqueta_da_semana_cai_para_week', () => {
    render(<PrevisaoTab forecast={{ ...FORECAST, weeks: [{ week: '2026-W45', num_reservas: 1, receita: 10 }] }} currency="EUR" loading={false} />);
    expect(screen.getByText('2026-W45')).toBeInTheDocument();
  });

  it('sem_dados_mostra_a_mensagem_e_o_endpoint', () => {
    render(<PrevisaoTab forecast={null} currency="EUR" loading={false} />);
    expect(screen.getByText('Dados de previsão não disponíveis.')).toBeInTheDocument();
    expect(screen.getByText('GET /financial/forecast')).toBeInTheDocument();
  });

  it('em_carga_so_mostra_o_spinner', () => {
    render(<PrevisaoTab forecast={FORECAST} currency="EUR" loading />);
    expect(screen.queryByText('Previsão semanal')).toBeNull();
    expect(screen.queryByText('Dados de previsão não disponíveis.')).toBeNull();
  });
});

describe('Caixa', () => {
  it('soma_total_confirmado_e_por_confirmar_so_de_dinheiro', () => {
    render(<CaixaTab transacoes={TRANSACOES} currency="EUR" loading={false} />);
    expect(screen.getByText(eur(230))).toBeInTheDocument(); /* 150 + 80 */
    expect(screen.getByText(eur(150), { selector: 'p' })).toBeInTheDocument(); /* confirmado */
    expect(screen.getByText(eur(80), { selector: 'p' })).toBeInTheDocument(); /* por confirmar */
    ['Total recebido', 'Confirmado', 'Por confirmar'].forEach(r => expect(screen.getByText(r)).toBeInTheDocument());
    expect(screen.getByText('Pagamentos em dinheiro')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Data', 'Cliente', 'Serviço', 'Montante', 'Estado']);
    expect(screen.queryByText('Ana Silva')).toBeNull(); /* paypal nao aparece */
    expect(screen.getByText('Bruno Costa').closest('tr')).toHaveTextContent('Pago');
    expect(screen.getByText('Carla Dias').closest('tr')).toHaveTextContent('Pendente');
  });

  it('moeda_cve_converte', () => {
    render(<CaixaTab transacoes={TRANSACOES} currency="CVE" loading={false} />);
    expect(screen.getByText(cve(230))).toBeInTheDocument();
  });

  it('sem_dinheiro_mostra_o_vazio_e_zeros', () => {
    render(<CaixaTab transacoes={[TRANSACOES[0]]} currency="EUR" loading={false} />);
    expect(screen.getByText('Sem pagamentos em dinheiro no período.')).toBeInTheDocument();
    expect(screen.getAllByText(eur(0))).toHaveLength(3);
  });

  it('em_carga_mostra_os_cartoes_e_o_spinner_sem_tabela', () => {
    render(<CaixaTab transacoes={TRANSACOES} currency="EUR" loading />);
    expect(screen.getByText('Total recebido')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('Sem pagamentos em dinheiro no período.')).toBeNull();
  });
});

describe('Por Tour, Previsão e Caixa com o design system', () => {
  it('a_tabela_por_tour_tem_role_table_e_o_destaque_esta_no_nome', () => {
    montarPorTour();
    expect(within(screen.getByRole('table')).getAllByRole('columnheader')).toHaveLength(7);
    const marcados = [...document.querySelectorAll('[data-destaque]')];
    expect(marcados.map(m => [m.getAttribute('data-destaque'), m.textContent])).toEqual([['pior', 'Tour Ilha'], ['melhor', 'Mergulho']]);
    expect(marcados[0].className).toContain('var(--error-light)');
    expect(marcados[1].className).toContain('var(--success-light)');
  });

  it('editar_custos_tem_nome_acessivel_por_tour', () => {
    montarPorTour();
    expect(screen.getByRole('button', { name: 'Editar custos de Tour Ilha' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar custos de Mergulho' })).toBeInTheDocument();
  });

  it('os_campos_do_modal_tem_nome_acessivel', () => {
    render(<CostEditModal open onClose={() => {}} unitId="u1" unitName="Tour Ilha" costs={CUSTOS.u1} onSave={() => {}} />);
    ['Guia / Instrutor', 'Transporte', 'Bilhetes / Entrada', 'Refeições', 'Outros'].forEach(r => expect(screen.getByLabelText(r)).toBeInTheDocument());
  });

  it('os_vazios_usam_o_EmptyState', () => {
    montarPorTour({ unidades: [] });
    expect(screen.getByText('Sem dados de tours no período.')).toHaveClass('font-display');
    cleanup();
    render(<PrevisaoTab forecast={null} currency="EUR" loading={false} />);
    expect(screen.getByText('Dados de previsão não disponíveis.')).toHaveClass('font-display');
    cleanup();
    render(<CaixaTab transacoes={[]} currency="EUR" loading={false} />);
    expect(screen.getByText('Sem pagamentos em dinheiro no período.')).toHaveClass('font-display');
  });

  it('a_tabela_da_caixa_tem_role_table', () => {
    render(<CaixaTab transacoes={TRANSACOES} currency="EUR" loading={false} />);
    expect(within(screen.getByRole('table')).getAllByRole('columnheader')).toHaveLength(5);
  });

  it('aviso_da_previsao_usa_tokens_e_os_quadros_da_caixa_tem_tom', () => {
    render(<PrevisaoTab forecast={FORECAST} currency="EUR" loading={false} />);
    const aviso = screen.getByText(/Previsão abaixo da média/).closest('div');
    expect(aviso.className).toContain('var(--warning-light)');
    cleanup();
    render(<CaixaTab transacoes={TRANSACOES} currency="EUR" loading={false} />);
    /* o tom agora vive na marca do quadro MareStat (turquesa = confirmado, areia = por confirmar), nunca no valor */
    const marca = (rotulo) => screen.getByText(rotulo).closest('article').querySelector('[data-mare-stat-tint]').className;
    expect(marca('Confirmado')).toContain('turquoise');
    expect(marca('Por confirmar')).toContain('sand');
  });

  it('nenhuma_das_quatro_pecas_tem_hexadecimais_cores_nomeadas_ou_text_error', () => {
    const { container } = render(<>
      <PorTourTab unidades={UNIDADES} currency="EUR" costs={CUSTOS} onEditCosts={() => {}} />
      <PrevisaoTab forecast={FORECAST} currency="EUR" loading={false} />
      <CaixaTab transacoes={TRANSACOES} currency="EUR" loading={false} />
      <CostEditModal open onClose={() => {}} unitId="u1" unitName="Tour Ilha" costs={CUSTOS.u1} onSave={() => {}} />
    </>);
    const html = container.innerHTML + document.body.innerHTML;
    expect(html).not.toMatch(HEX);
    expect(html).not.toMatch(NOMEADAS);
    expect(html).not.toMatch(/text-error/);
  });
});

/* ───────────────────────── estilo Mare: custos e graficos ───────────────────────── */

describe('Custos e graficos do Financeiro no estilo Mare', () => {
  it('a_caixa_do_total_dos_custos_e_interior_Mare_e_o_total_e_mono', () => {
    render(<CostEditModal open onClose={() => {}} unitId="u1" unitName="Tour Ilha" costs={CUSTOS.u1} onSave={() => {}} />);
    const total = screen.getByText('€150.00');
    expect(total).toHaveClass('font-mono', 'tabular-nums');
    expect(total.parentElement).toHaveClass('rounded-[14px]', 'border', 'border-mare-card', 'bg-mare-head');
  });

  it('receita_por_periodo_usa_a_linguagem_dos_graficos', () => {
    const { container } = render(<RevenueChart data={[{ periodo: '2026-11-03', receita: 10, num_reservas: 2 }]} granularidade="day" />);
    const g = container.querySelector('[data-chart="area"]');
    expect(JSON.parse(g.getAttribute('data-keys'))).toEqual(['receita']);
    expect(g.getAttribute('data-grid-vertical')).toBe('false');
    const cores = JSON.parse(g.getAttribute('data-colors'));
    expect(cores).toContain('var(--n200)');
    expect(cores).toContain('var(--ocean-500)');
    expect(cores).not.toContain('var(--ocean-700)');
    expect(cores.filter(c => !c.startsWith('var(--'))).toEqual([]);
  });

  it('top_servicos_usa_a_linguagem_dos_graficos_e_destaca_o_primeiro_em_areia', () => {
    const { container } = render(<ServiceBarChart data={[{ name: 'A', receita: 10, num_reservas: 1 }, { name: 'B', receita: 20, num_reservas: 1 }]} />);
    const g = container.querySelector('[data-chart="bar"]');
    expect(JSON.parse(g.getAttribute('data-keys'))).toEqual(['receita']);
    /* barras horizontais: sem linhas horizontais, as guias verticais do eixo dos valores ficam */
    expect(g.getAttribute('data-grid-horizontal')).toBe('false');
    expect(g.getAttribute('data-grid-vertical')).not.toBe('false');
    const cores = JSON.parse(g.getAttribute('data-colors'));
    expect(cores).toContain('var(--n200)');
    expect(cores).toContain('var(--ocean-500)');
    expect(cores).toContain('var(--sand-500)');
    expect(cores.filter(c => !c.startsWith('var(--'))).toEqual([]);
  });

  it('canais_so_usa_tons_de_oceano_areia_e_neutros', () => {
    const { container } = render(<ChannelChart data={[{ source: 'direct', num_reservas: 2, receita: 1 }, { source: 'airbnb', num_reservas: 1, receita: 1 }]} />);
    const cores = JSON.parse(container.querySelector('[data-chart="pie"]').getAttribute('data-colors'));
    expect(cores.length).toBeGreaterThan(0);
    expect(cores.filter(c => !/^var\(--(ocean|sand|n)-?\d+\)$/.test(c))).toEqual([]);
  });

  it('top_clientes_mostra_valores_mono_e_barra_oceano_e_vazios_legiveis', () => {
    const { container } = render(<TopCustomersList data={CLIENTES} />);
    const barra = container.querySelector('[style*="width"]');
    expect(barra).toHaveClass('bg-ocean-500');
    expect(barra.parentElement).toHaveClass('bg-n-100');
    expect(container.querySelector('.font-mono.tabular-nums')).not.toBeNull();
    cleanup();
    render(<TopCustomersList data={[]} />);
    expect(screen.getByText('Sem dados')).toHaveClass('text-n-500');
    cleanup();
    render(<ChannelChart data={[]} />);
    expect(screen.getByText('Sem dados')).toHaveClass('text-n-500');
  });
});
