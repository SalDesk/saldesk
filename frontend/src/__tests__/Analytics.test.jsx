import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Analytics from '../pages/Analytics';
import { getReviewsStats, getMarketingStats, getCustomerOrigins } from '../services/analyticsService';
import { getResumo, getUnidades } from '../services/financeiroService';
import { listUnits } from '../services/unitsService';
import useUiStore from '../store/uiStore';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';
import { coresDosGraficos } from './helpers/rechartsMock';

/* Sem rede: so os servicos da pagina sao simulados */
vi.mock('../services/analyticsService', () => ({
  getReviewsStats: vi.fn(),
  getMarketingStats: vi.fn(),
  getCustomerOrigins: vi.fn(),
}));
vi.mock('../services/financeiroService', () => ({ getResumo: vi.fn(), getUnidades: vi.fn() }));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));

/* O ResponsiveContainer real nao desenha nada no jsdom: o recharts e simulado pelo helper partilhado,
   que expoe cores, dados, chaves das series e a grelha de cada grafico */
vi.mock('recharts', async () => (await import('./helpers/rechartsMock')).makeRechartsMock());

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const CHAVE = 'saldesk_competition_v1';

function eur(v) { return `€${Math.round(Number(v || 0))}`; }

/* Score so com dados reais (verificacao das Analises, 2026-12-18):
   crescimento (1234 vs 984 = +25,4% -> 25) + ocupacao (70 -> 20) + avaliacoes (4,2 -> 16)
   + fidelizacao (30% de clientes que voltaram -> 20) = 81 em 100 */
const RESUMO = {
  atual: { receita: 1234, num_reservas: 18, taxa_ocupacao: 70 },
  anterior: { receita: 984, num_reservas: 20, taxa_ocupacao: 50 },
  /* o servidor manda a diferenca absoluta das reservas; a pagina calcula a percentagem */
  variacao: { receita: 25, num_reservas: -2 },
};
const ORIGENS = {
  origins: [{ country_code: 'PT', count: 3 }, { country_code: 'GB', count: 2 }, { country_code: 'DE', count: 1 }, { country_code: 'XX', count: 1 }],
  new_last_30_days: 4,
  repeat_pct: 30,
  total: 9,
};
const MARKETING = { profile_views: 0, clicks: 0, bookings_direct: 0, conversion_rate: 0, sources: {} };

const UNIDADES = [
  { id: 'u1', name: 'Buggy Tour', base_price: 60 },
  { id: 'u2', name: 'Mergulho', base_price: 45 },
  { id: 'u3', name: 'Kitesurf', base_price: 20 },
  { id: 'u4', name: 'Barco', base_price: 35 },
  { id: 'u5', name: 'Quad', base_price: 41 },
  { id: 'u6', name: 'Passeio', base_price: 30 },
  { id: 'u7', name: 'Snorkel', base_price: 25 },
  { id: 'u8', name: 'Pesca', base_price: 80 },
  { id: 'u9', name: 'Extra nono', base_price: 99 },
];

/* GET /financial/unidades: reservas dos ultimos 30 dias por servico (so os 5 mais reservados aparecem) */
const DESEMPENHO = [
  { id: 'u1', name: 'Buggy Tour', num_reservas: 20, receita: 900, taxa_ocupacao: 40 },
  { id: 'u2', name: 'Mergulho', num_reservas: 15, receita: 600, taxa_ocupacao: 30 },
  { id: 'u3', name: 'Kitesurf', num_reservas: 10, receita: 300, taxa_ocupacao: 20 },
  { id: 'u4', name: 'Barco', num_reservas: 5, receita: 100, taxa_ocupacao: 10 },
  { id: 'u5', name: 'Quad', num_reservas: 2, receita: 0, taxa_ocupacao: 5 },
  { id: 'u6', name: 'Passeio', num_reservas: 25, receita: 1200, taxa_ocupacao: 50 },
  { id: 'u7', name: 'Snorkel', num_reservas: 1, receita: 0, taxa_ocupacao: 1 },
];

/* Os quatro componentes com dados: [receita actual, anterior, ocupacao, rating, % que voltaram] */
function comComponentes(receita, anterior, ocupacao, rating, voltaram) {
  getResumo.mockResolvedValue({ atual: { receita, num_reservas: 1, taxa_ocupacao: ocupacao }, anterior: { receita: anterior, num_reservas: 1 } });
  getReviewsStats.mockResolvedValue({ average: rating, total: 5 });
  getCustomerOrigins.mockResolvedValue({ ...ORIGENS, repeat_pct: voltaram });
}

/* classifica a cor do arco do medidor em bom / aviso / mau */
function tom(texto) {
  if (/--success/.test(texto)) return 'bom';
  if (/--sand-500/.test(texto)) return 'aviso';
  if (/--error/.test(texto)) return 'mau';
  return 'outro';
}

/* o ponto do quadro (MareStat sem icone) diz o tom: turquesa = bom, areia = aviso, oceano = neutro */
function tomDoQuadro(valorEl) {
  const ponto = valorEl.closest('article').querySelector('[data-mare-stat-tint]');
  if (!ponto) return 'neutro';
  if (/error/.test(ponto.className)) return 'mau';
  if (/turquoise/.test(ponto.className)) return 'bom';
  if (/sand/.test(ponto.className)) return 'aviso';
  return 'neutro';
}

const erroDoServidor = (error, status = 500, code = 'INTERNAL_ERROR') => Object.assign(new Error('x'), { isAxiosError: true, response: { status, data: { error, code } } });

describe('Analytics', () => {
  let errSpy;
  let warnSpy;
  let abrir;
  let aleatorio;

  beforeEach(() => {
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    aleatorio = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    abrir = vi.spyOn(window, 'open').mockImplementation(() => null);
    localStorage.clear();
    getResumo.mockReset().mockResolvedValue(RESUMO);
    getReviewsStats.mockReset().mockResolvedValue({ average: 4.2, total: 10 });
    getMarketingStats.mockReset().mockResolvedValue(MARKETING);
    getCustomerOrigins.mockReset().mockResolvedValue(ORIGENS);
    listUnits.mockReset().mockResolvedValue(UNIDADES);
    getUnidades.mockReset().mockResolvedValue(DESEMPENHO);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.useRealTimers();
    /* a guarda conta ANTES de restaurar os espioes */
    const erros = errSpy.mock.calls.length;
    const avisos = warnSpy.mock.calls.length;
    vi.restoreAllMocks();
    expect(erros).toBe(0);
    expect(avisos).toBe(0);
  });

  async function abre() {
    const r = render(
      <MemoryRouter future={FUTURE}>
        <Analytics />
      </MemoryRouter>
    );
    await screen.findByText('Score de Saúde do Negócio');
    return r;
  }

  /* cada seccao e um cartao: sobe do titulo ate ao cartao branco */
  function cartao(titulo) {
    return screen.getByText(titulo, { selector: 'h3' }).closest('section');
  }
  function resumo() {
    return screen.getByText('Resumo — Últimos 30 dias').parentElement;
  }
  /* valor de um quadro de numeros (MareStat): o rotulo e o valor vivem no mesmo <article> */
  function valor(raiz, rotulo) {
    return within(raiz).getByText(rotulo, { selector: 'p' }).closest('article').querySelector('p.font-display');
  }
  function graficos(nome) {
    return [...document.querySelectorAll(`[data-chart="${nome}"]`)];
  }
  function linhaDe(nome) {
    return screen.getAllByText(nome).find(e => e.closest('table')).closest('tr');
  }
  function circuloPreenchido() {
    return document.querySelector('svg circle[stroke-dasharray]');
  }
  function medidor() {
    return document.querySelector('svg[viewBox="0 0 160 160"]');
  }
  const barra = (rotulo) => screen.getByText(rotulo).parentElement.textContent;
  const linhaFunil = (rotulo) => within(cartao('Funil de Conversão')).getByText(rotulo).closest('div.flex.items-center.gap-4');

  it('pede_os_ultimos_30_dias_de_cabo_verde_e_os_servicos', async () => {
    /* 00:30 UTC de 18 de Dezembro ainda e dia 17 em Cabo Verde (UTC-1) */
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T00:30:00Z'));
    await abre();
    expect(getResumo).toHaveBeenCalledWith('2026-11-18', '2026-12-17');
    expect(getUnidades).toHaveBeenCalledWith('2026-11-18', '2026-12-17');
    expect(getReviewsStats).toHaveBeenCalledTimes(1);
    expect(getMarketingStats).toHaveBeenCalledTimes(1);
    expect(getCustomerOrigins).toHaveBeenCalledTimes(1);
    expect(listUnits).toHaveBeenCalledTimes(1);
  });

  it('score_so_com_dados_reais', async () => {
    await abre();
    expect(within(medidor()).getByText('81')).toBeTruthy();
    expect(barra('Crescimento de receita')).toBe('Crescimento de receita25/25');
    expect(barra('Taxa de ocupação')).toBe('Taxa de ocupação20/25');
    /* o endpoint /reviews/stats devolve `average` (4,2 -> 16 pontos) */
    expect(barra('Avaliações')).toBe('Avaliações16/25');
    /* fidelizacao real: 30% dos clientes voltaram */
    expect(barra('Fidelização')).toBe('Fidelização20/25');
  });

  it('componente_sem_dados_fica_de_fora_e_o_score_e_reescalado', async () => {
    getReviewsStats.mockResolvedValue({ average: 0, total: 0 });
    getCustomerOrigins.mockResolvedValue({ ...ORIGENS, repeat_pct: null });
    await abre();
    /* 25 + 20 em 50 = 90 */
    expect(within(medidor()).getByText('90')).toBeTruthy();
    expect(barra('Avaliações')).toBe('AvaliaçõesSem dados');
    expect(barra('Fidelização')).toBe('FidelizaçãoSem dados');
  });

  it('sem_receita_no_periodo_anterior_o_crescimento_nao_conta', async () => {
    getResumo.mockResolvedValue({ ...RESUMO, anterior: { receita: 0, num_reservas: 0 }, variacao: { receita: 100, num_reservas: 18 } });
    await abre();
    expect(barra('Crescimento de receita')).toBe('Crescimento de receitaSem dados');
    /* 20 + 16 + 20 em 75 = 74,7 -> 75 */
    expect(within(medidor()).getByText('75')).toBeTruthy();
  });

  it('com_menos_de_dois_componentes_nao_ha_score', async () => {
    getResumo.mockResolvedValue({ ...RESUMO, anterior: { receita: 0, num_reservas: 0 } });
    getReviewsStats.mockResolvedValue({ average: 0, total: 0 });
    getCustomerOrigins.mockResolvedValue({ ...ORIGENS, repeat_pct: null });
    await abre();
    expect(circuloPreenchido()).toBeNull();
    expect(within(cartao('Score de Saúde do Negócio')).getByText('Sem dados')).toBeTruthy();
    expect(screen.getByText(/São precisos pelo menos dois indicadores com dados/)).toBeTruthy();
    expect(valor(cartao('Relatório dos últimos 30 dias'), 'Score de saúde').textContent).toBe('—');
  });

  it('os_limiares_do_crescimento_e_da_ocupacao', async () => {
    const casos = [
      /* [receita actual (anterior 100), ocupação, crescimento esperado, ocupação esperada] */
      [125, 90, 25, 25], [115, 70, 20, 20], [105, 50, 15, 14], [95, 30, 8, 8], [80, 10, 3, 3],
    ];
    for (const [receita, ocupacao, cresc, ocup] of casos) {
      getResumo.mockResolvedValue({ atual: { receita, taxa_ocupacao: ocupacao }, anterior: { receita: 100 } });
      await abre();
      expect(barra('Crescimento de receita')).toBe(`Crescimento de receita${cresc}/25`);
      expect(barra('Taxa de ocupação')).toBe(`Taxa de ocupação${ocup}/25`);
      cleanup();
    }
  });

  it('os_limiares_da_fidelizacao', async () => {
    for (const [pct, pontos] of [[45, 25], [30, 20], [20, 14], [10, 8], [2, 3], [0, 3]]) {
      getCustomerOrigins.mockResolvedValue({ ...ORIGENS, repeat_pct: pct });
      await abre();
      expect(barra('Fidelização')).toBe(`Fidelização${pontos}/25`);
      cleanup();
    }
  });

  it('o_rating_le_average_do_endpoint_e_conta_para_o_score', async () => {
    getReviewsStats.mockResolvedValue({ average: 4.9, total: 3 });
    await abre();
    expect(barra('Avaliações')).toBe('Avaliações25/25');
    expect(valor(resumo(), 'Avaliação global').textContent).toBe('4.9');
  });

  it('rotulo_do_medidor_bom_moderado_critico', async () => {
    const casos = [
      /* combinacoes que dao exactamente os limites */
      [[105, 100, 70, 4.5, 20], '70', 'Bom', 'bom'],        /* 15 + 20 + 21 + 14 = 70 */
      [[125, 100, 70, 4.0, 10], '69', 'Moderado', 'aviso'], /* 25 + 20 + 16 + 8 = 69 */
      [[80, 100, 50, 4.9, 10], '50', 'Moderado', 'aviso'],  /* 3 + 14 + 25 + 8 = 50 */
      [[95, 100, 30, 4.9, 10], '49', 'Crítico', 'mau'],     /* 8 + 8 + 25 + 8 = 49 */
    ];
    for (const [args, pontos, rotulo, cor] of casos) {
      comComponentes(...args);
      await abre();
      expect(within(medidor()).getByText(pontos)).toBeTruthy();
      expect(screen.getByText(rotulo)).toBeTruthy();
      expect(tom(circuloPreenchido().getAttribute('stroke'))).toBe(cor);
      cleanup();
    }
  });

  it('resumo_30_dias_receita_reservas_novos_clientes_e_avaliacao_com_variacao', async () => {
    await abre();
    const r = resumo();
    expect(valor(r, 'Receita').textContent).toBe(eur(1234));
    expect(valor(r, 'Receita').closest('article').textContent).toContain('+25%');
    expect(valor(r, 'Reservas').textContent).toBe('18');
    /* 18 contra 20 reservas = -10% (o servidor manda -2, a diferenca absoluta) */
    expect(valor(r, 'Reservas').closest('article').textContent).toContain('-10%');
    expect(valor(r, 'Reservas').closest('article').textContent).not.toContain('-2%');
    expect(valor(r, 'Novos clientes').textContent).toBe('4');
    expect(valor(r, 'Avaliação global').textContent).toBe('4.2');
  });

  it('sem_periodo_anterior_a_variacao_diz_novo_e_nunca_mais_100', async () => {
    getResumo.mockResolvedValue({ atual: { receita: 500, num_reservas: 5, taxa_ocupacao: 10 }, anterior: { receita: 0, num_reservas: 0 }, variacao: { receita: 100, num_reservas: 5 } });
    await abre();
    const r = resumo();
    for (const rotulo of ['Receita', 'Reservas']) {
      const quadro = valor(r, rotulo).closest('article').textContent;
      expect(quadro).toContain('novo');
      expect(quadro).not.toContain('%');
    }
  });

  it('receita_e_reservas_a_zero_mostram_zero_e_nao_travessao', async () => {
    getResumo.mockResolvedValue({ atual: { receita: 0, num_reservas: 0, taxa_ocupacao: 0 }, anterior: { receita: 0, num_reservas: 0 } });
    await abre();
    expect(valor(resumo(), 'Receita').textContent).toBe('€0');
    expect(valor(resumo(), 'Reservas').textContent).toBe('0');
    expect(valor(resumo(), 'Receita').closest('article').textContent).not.toContain('novo');
    const rel = cartao('Relatório dos últimos 30 dias');
    expect(valor(rel, 'Receita').textContent).toBe('€0');
    expect(valor(rel, 'Reservas').textContent).toBe('0');
  });

  it('uma_falha_mostra_o_erro_e_tentar_de_novo_volta_a_pedir', async () => {
    getResumo.mockRejectedValueOnce(erroDoServidor('Ocorreu um erro. Tente de novo.'));
    await abre();
    const alerta = screen.getByRole('alert');
    expect(alerta.textContent).toContain('Ocorreu um erro. Tente de novo.');
    /* uma falha nunca parece zeros nem um score */
    expect(circuloPreenchido()).toBeNull();
    expect(valor(resumo(), 'Receita').textContent).toBe('—');
    expect(valor(resumo(), 'Reservas').textContent).toBe('—');
    fireEvent.click(within(alerta).getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(getResumo).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(valor(resumo(), 'Receita').textContent).toBe(eur(1234));
  });

  it('o_plano_sem_acesso_mostra_a_mensagem_do_servidor', async () => {
    getMarketingStats.mockRejectedValue(erroDoServidor('Esta funcionalidade não está incluída no plano actual.', 403, 'PLAN_REQUIRED'));
    await abre();
    expect(screen.getByRole('alert').textContent).toContain('Esta funcionalidade não está incluída no plano actual.');
    expect(valor(cartao('Taxa de Abandono'), 'Visitas ao perfil').textContent).toBe('—');
    expect(valor(cartao('Taxa de Abandono'), 'Taxa de abandono').textContent).toBe('—');
  });

  it('todos_os_servicos_a_falhar_nao_mostram_numeros_inventados', async () => {
    [getResumo, getReviewsStats, getMarketingStats, getCustomerOrigins, listUnits, getUnidades]
      .forEach(f => f.mockRejectedValue(new Error('x')));
    await abre();
    expect(screen.getByRole('alert').textContent).toContain('Não foi possível carregar todos os dados das Análises.');
    expect(circuloPreenchido()).toBeNull();
    expect(screen.queryByText('Moderado')).toBeNull();
    expect(screen.queryByText(/Por serviço/)).toBeNull();
    expect(valor(resumo(), 'Receita').textContent).toBe('—');
    expect(valor(resumo(), 'Novos clientes').textContent).toBe('—');
    expect(screen.getByText('Sem dados de origem disponíveis.')).toBeTruthy();
    expect(screen.queryByText('Funil de Conversão')).toBeNull();
    expect(screen.getByText('Sem serviços registados para comparar.')).toBeTruthy();
  });

  it('nenhum_texto_de_programador_no_ecra', async () => {
    [getResumo, getReviewsStats, getMarketingStats, getCustomerOrigins]
      .forEach(f => f.mockRejectedValue(new Error('x')));
    await abre();
    expect(document.body.textContent).not.toMatch(/\/financial\/stats|\/marketing\/stats|endpoint|Implemente|Configure/);
  });

  it('origens_vem_do_endpoint_por_contagem_com_percentagem_e_nomes_dos_paises', async () => {
    await abre();
    const lista = screen.getByText('Origem de Clientes').parentElement;
    const nomes = [...lista.querySelectorAll('span.w-20')].map(s => s.textContent);
    expect(nomes).toEqual(['Portugal', 'Reino Unido', 'Alemanha', 'XX']);
    const pt = screen.getByText('Portugal').parentElement;
    expect(pt.textContent).toContain('PT');
    expect(pt.textContent).toContain('42.9%');
    expect(screen.getByText('Reino Unido').parentElement.textContent).toContain('28.6%');
  });

  it('as_origens_mostram_no_maximo_8_paises_e_o_grafico_recebe_os_mesmos_8', async () => {
    getCustomerOrigins.mockResolvedValue({ ...ORIGENS, origins: Array.from({ length: 12 }, (_, i) => ({ country_code: String.fromCharCode(65 + i) + 'Z', count: 12 - i })) });
    await abre();
    const lista = screen.getByText('Origem de Clientes').parentElement;
    expect(lista.querySelectorAll('span.w-20')).toHaveLength(8);
    const dados = JSON.parse(graficos('bar')[0].getAttribute('data-data'));
    expect(dados).toHaveLength(8);
  });

  it('sem_origens_mostra_os_dois_vazios', async () => {
    getCustomerOrigins.mockResolvedValue({ origins: [], new_last_30_days: 0, repeat_pct: null, total: 0 });
    await abre();
    expect(screen.getByText('Sem dados de origem disponíveis.')).toBeTruthy();
    expect(screen.getByText('Sem dados disponíveis.')).toBeTruthy();
    expect(graficos('bar')).toHaveLength(0);
    expect(valor(resumo(), 'Novos clientes').textContent).toBe('0');
  });

  it('funil_das_visitas_as_reservas_pela_pagina_publica', async () => {
    getMarketingStats.mockResolvedValue({ ...MARKETING, profile_views: 1000, bookings_direct: 40 });
    await abre();
    expect(linhaFunil('Visitas à página pública').textContent).toContain((1000).toLocaleString());
    expect(linhaFunil('Visitas à página pública').textContent).not.toContain('%');
    expect(linhaFunil('Reservas pela página pública').textContent).toContain('40');
    expect(linhaFunil('Reservas pela página pública').textContent).toContain('4.0%');
    expect(screen.getByText('% indica taxa de conversão para o passo anterior.')).toBeTruthy();
  });

  it('sem_estatisticas_de_marketing_o_funil_nao_aparece', async () => {
    getMarketingStats.mockRejectedValue(new Error('x'));
    await abre();
    expect(screen.queryByText('Funil de Conversão')).toBeNull();
  });

  it('relatorio_abre_mailto_com_assunto_e_corpo', async () => {
    await abre();
    fireEvent.click(screen.getByRole('button', { name: /Enviar por email/ }));
    expect(abrir).toHaveBeenCalledTimes(1);
    const url = abrir.mock.calls[0][0];
    expect(url.startsWith(`mailto:?subject=${encodeURIComponent('SalDesk — Relatório dos últimos 30 dias')}&body=`)).toBe(true);
    const corpo = decodeURIComponent(url.split('&body=')[1]);
    expect(corpo).toBe(
      'Score de Saúde: 81/100\n' +
      `Receita: ${eur(1234)}\n` +
      'Reservas: 18\n' +
      'Avaliação global: 4.2\n\n' +
      `Gerado em SalDesk — ${new Date().toLocaleDateString('pt-PT')}`
    );
  });

  it('o_relatorio_mostra_quatro_numeros_com_o_score_pela_cor', async () => {
    getReviewsStats.mockResolvedValue({ average: 4.5, total: 8 });
    await abre();
    const c = cartao('Relatório dos últimos 30 dias');
    /* 25 + 20 + 21 + 20 = 86 */
    expect(valor(c, 'Score de saúde').textContent).toBe('86/100');
    expect(valor(c, 'Receita').textContent).toBe(eur(1234));
    expect(valor(c, 'Reservas').textContent).toBe('18');
    expect(valor(c, 'Avaliação global').textContent).toBe('4.5 / 5.0');
    expect(tomDoQuadro(valor(c, 'Score de saúde'))).toBe('bom');
    cleanup();
    comComponentes(125, 100, 70, 4.0, 10); /* 69 */
    await abre();
    expect(tomDoQuadro(valor(cartao('Relatório dos últimos 30 dias'), 'Score de saúde'))).toBe('aviso');
    cleanup();
    comComponentes(80, 100, 50, 4.9, 10); /* 50 */
    await abre();
    expect(tomDoQuadro(valor(cartao('Relatório dos últimos 30 dias'), 'Score de saúde'))).toBe('aviso');
    cleanup();
    comComponentes(95, 100, 30, 4.9, 10); /* 49 */
    await abre();
    expect(tomDoQuadro(valor(cartao('Relatório dos últimos 30 dias'), 'Score de saúde'))).toBe('mau');
    expect(screen.getByText('Crítico')).toBeTruthy();
  });

  it('taxa_de_abandono_usa_as_reservas_pela_pagina_e_os_limiares', async () => {
    /* 18 reservas pela pagina publica: [visitas, % esperada, tom] */
    const casos = [[100, '82%', 'mau'], [90, '80%', 'mau'], [50, '64%', 'aviso'], [45, '60%', 'bom'], [40, '55%', 'bom']];
    for (const [visitas, texto, cor] of casos) {
      getMarketingStats.mockResolvedValue({ ...MARKETING, profile_views: visitas, bookings_direct: 18 });
      await abre();
      const c = cartao('Taxa de Abandono');
      expect(valor(c, 'Reservas pela página pública').textContent).toBe('18');
      const v = valor(c, 'Taxa de abandono');
      expect(v.textContent).toBe(texto);
      expect(tomDoQuadro(v)).toBe(cor);
      cleanup();
    }
  });

  it('a_taxa_de_abandono_nunca_sai_de_0_a_100', async () => {
    getMarketingStats.mockResolvedValue({ ...MARKETING, profile_views: 10, bookings_direct: 15 });
    await abre();
    expect(valor(cartao('Taxa de Abandono'), 'Taxa de abandono').textContent).toBe('0%');
  });

  it('as_reservas_de_todos_os_canais_nao_entram_no_abandono', async () => {
    /* o resumo tem 18 reservas (todos os canais); pela pagina so 2 */
    getMarketingStats.mockResolvedValue({ ...MARKETING, profile_views: 100, bookings_direct: 2 });
    await abre();
    expect(valor(cartao('Taxa de Abandono'), 'Taxa de abandono').textContent).toBe('98%');
  });

  it('o_aviso_de_abandono_so_aparece_acima_de_70', async () => {
    getMarketingStats.mockResolvedValue({ ...MARKETING, profile_views: 62, bookings_direct: 18 });
    await abre();
    expect(screen.getByText('Alta taxa de abandono (71%).')).toBeTruthy();
    cleanup();
    getMarketingStats.mockResolvedValue({ ...MARKETING, profile_views: 60, bookings_direct: 18 });
    await abre();
    expect(valor(cartao('Taxa de Abandono'), 'Taxa de abandono').textContent).toBe('70%');
    expect(tomDoQuadro(valor(cartao('Taxa de Abandono'), 'Taxa de abandono'))).toBe('aviso');
    expect(screen.queryByText(/Alta taxa de abandono/)).toBeNull();
  });

  it('sem_visitas_o_abandono_mostra_travessao_e_as_reservas_mostram_zero', async () => {
    await abre();
    const c = cartao('Taxa de Abandono');
    expect(valor(c, 'Visitas ao perfil').textContent).toBe('0');
    expect(valor(c, 'Reservas pela página pública').textContent).toBe('0');
    expect(valor(c, 'Taxa de abandono').textContent).toBe('—');
  });

  it('popularidade_por_servico_vem_das_reservas_reais_relativas_ao_mais_reservado', async () => {
    await abre();
    const c = cartao('Taxa de Abandono');
    const linha = (nome) => within(c).getByText(nome).closest('div.flex.items-center');
    /* 25, 20, 15, 10, 5 reservas sobre o maximo (25): 100, 80, 60, 40, 20; so os 5 mais reservados */
    expect(linha('Passeio').textContent).toContain('100%');
    expect(linha('Buggy Tour').textContent).toContain('80%');
    expect(linha('Mergulho').textContent).toContain('60%');
    expect(linha('Kitesurf').textContent).toContain('40%');
    expect(linha('Barco').textContent).toContain('20%');
    expect(within(c).queryByText('Quad')).toBeNull();
    const ordem = [...c.querySelectorAll('span.truncate')].map(e => e.textContent);
    expect(ordem).toEqual(['Passeio', 'Buggy Tour', 'Mergulho', 'Kitesurf', 'Barco']);
    /* abaixo de 50%: aviso "melhora fotos" */
    expect(within(c).getAllByText('melhora fotos')).toHaveLength(2);
    expect(linha('Barco').textContent).toContain('melhora fotos');
    expect(linha('Mergulho').textContent).not.toContain('melhora fotos');
    expect(within(c).getByText(/Por serviço \(reservas dos últimos 30 dias\)/)).toBeTruthy();
    expect(within(c).queryByText(/estimad/)).toBeNull();
    expect(aleatorio).not.toHaveBeenCalled();
  });

  it('sem_reservas_em_nenhum_servico_mostra_zero_e_nao_aconselha_melhorar_fotos', async () => {
    getUnidades.mockResolvedValue([{ id: 'u1', name: 'Buggy Tour', num_reservas: 0 }, { id: 'u2', name: 'Mergulho', num_reservas: 0 }]);
    await abre();
    const c = cartao('Taxa de Abandono');
    expect(within(c).getByText('Buggy Tour').closest('div.flex.items-center').textContent).toContain('0%');
    expect(within(c).queryByText('melhora fotos')).toBeNull();
  });

  it('sem_servicos_nao_ha_popularidade', async () => {
    getUnidades.mockResolvedValue([]);
    await abre();
    expect(within(cartao('Taxa de Abandono')).queryByText(/Por serviço/)).toBeNull();
  });

  it('tabela_da_concorrencia_tem_as_cinco_colunas_neutras_e_no_maximo_8_servicos', async () => {
    await abre();
    const tabela = screen.getByRole('table');
    const colunas = within(tabela).getAllByRole('columnheader').map(h => h.textContent);
    expect(colunas).toEqual(['Serviço', 'Preço SalDesk', 'Preço do concorrente', 'Posição no mercado', '']);
    expect(within(tabela).getAllByRole('row')).toHaveLength(1 + 8);
    expect(within(tabela).queryByText('Extra nono')).toBeNull();
    expect(linhaDe('Buggy Tour').textContent).toContain('€60');
    /* sem preco do concorrente */
    expect(linhaDe('Buggy Tour').textContent).toContain('Não definido');
    expect(linhaDe('Buggy Tour').textContent).toContain('—');
  });

  it('um_preco_com_centimos_mostra_as_duas_casas', async () => {
    listUnits.mockResolvedValue([{ id: 'u1', name: 'Buggy Tour', base_price: 45.5 }]);
    await abre();
    expect(linhaDe('Buggy Tour').textContent).toContain('€45.50');
  });

  it('concorrencia_posicao_acima_abaixo_e_na_media', async () => {
    localStorage.setItem(CHAVE, JSON.stringify({ u1: { price: 40 }, u2: { price: 40 }, u3: { price: 40 }, u4: { price: 40 }, u5: { price: 40 }, u6: { price: 30 } }));
    await abre();
    /* limiares 5 e 20: 60 vs 40 = +50%; 45 vs 40 = +12,5 -> +13%; 20 vs 40 = -50%; 35 vs 40 = -12,5 -> -12%; 41 vs 40 = 2,5 */
    const dica = 'Considera reduzir para aumentar conversão';
    expect(linhaDe('Buggy Tour').textContent).toContain('+50% acima');
    expect(linhaDe('Buggy Tour').textContent).toContain(dica);
    expect(linhaDe('Mergulho').textContent).toContain('+13% acima');
    expect(linhaDe('Mergulho').textContent).not.toContain(dica);
    /* abaixo: sem sinal de menos ("50% abaixo", nunca "-50% abaixo") */
    expect(linhaDe('Kitesurf').textContent).toContain('50% abaixo');
    expect(linhaDe('Kitesurf').textContent).not.toContain('-50%');
    expect(linhaDe('Barco').textContent).toContain('12% abaixo');
    expect(linhaDe('Barco').textContent).not.toContain('-12%');
    expect(linhaDe('Quad').textContent).toContain('Na média');
    expect(linhaDe('Passeio').textContent).toContain('Na média');
    expect(linhaDe('Buggy Tour').textContent).toContain('€40');
  });

  it('os_precos_guardados_sao_lidos_ao_abrir_e_um_json_estragado_e_ignorado', async () => {
    localStorage.setItem(CHAVE, '{não e json');
    await abre();
    expect(linhaDe('Buggy Tour').textContent).toContain('Não definido');
  });

  it('editar_preco_guarda_em_localStorage_saldesk_competition_v1', async () => {
    localStorage.setItem(CHAVE, JSON.stringify({ u1: { price: 40, nota: 'x' } }));
    await abre();
    /* editar o u1: o campo abre com o valor guardado */
    fireEvent.click(within(linhaDe('Buggy Tour')).getByRole('button'));
    const campo = within(linhaDe('Buggy Tour')).getByPlaceholderText('Ex: 45');
    expect(campo.value).toBe('40');
    fireEvent.change(campo, { target: { value: '55' } });
    fireEvent.click(within(linhaDe('Buggy Tour')).getByRole('button'));
    expect(JSON.parse(localStorage.getItem(CHAVE))).toEqual({ u1: { price: 55, nota: 'x' } });
    expect(linhaDe('Buggy Tour').textContent).toContain('€55');
    expect(within(linhaDe('Buggy Tour')).queryByPlaceholderText('Ex: 45')).toBeNull();
    /* editar outro servico junta-se ao que ja existia */
    fireEvent.click(within(linhaDe('Mergulho')).getByRole('button'));
    fireEvent.change(within(linhaDe('Mergulho')).getByPlaceholderText('Ex: 45'), { target: { value: '38' } });
    fireEvent.click(within(linhaDe('Mergulho')).getByRole('button'));
    expect(JSON.parse(localStorage.getItem(CHAVE))).toEqual({ u1: { price: 55, nota: 'x' }, u2: { price: 38 } });
    expect(linhaDe('Mergulho').textContent).toContain('+18% acima');
  });

  it('guardar_o_campo_vazio_limpa_o_preco', async () => {
    localStorage.setItem(CHAVE, JSON.stringify({ u1: { price: 40 } }));
    await abre();
    fireEvent.click(within(linhaDe('Buggy Tour')).getByRole('button'));
    fireEvent.change(within(linhaDe('Buggy Tour')).getByPlaceholderText('Ex: 45'), { target: { value: '' } });
    fireEvent.click(within(linhaDe('Buggy Tour')).getByRole('button'));
    expect(JSON.parse(localStorage.getItem(CHAVE))).toEqual({ u1: { price: 0 } });
    expect(linhaDe('Buggy Tour').textContent).toContain('Não definido');
  });

  it('sem_servicos_mostra_o_vazio_da_concorrencia', async () => {
    listUnits.mockResolvedValue([]);
    await abre();
    expect(screen.getByText('Sem serviços registados para comparar.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  /* Verificacao do Menu digital (2026-12-18): pratos, menus de degustacao e servicos inactivos
     nao entram na comparacao de precos */
  it('a_concorrencia_nao_mostra_pratos_menus_nem_inactivos', async () => {
    listUnits.mockResolvedValue([
      { id: 'u1', name: 'Buggy Tour', base_price: 60 },
      { id: 'p1', name: 'Cachupa', base_price: 12, unit_type: 'menu_item' },
      { id: 't1', name: 'Menu do Chef', base_price: 45, unit_type: 'tasting_menu' },
      { id: 'i1', name: 'Passeio antigo', base_price: 30, status: 'inactive' },
    ]);
    await abre();
    expect(linhaDe('Buggy Tour')).toBeTruthy();
    for (const nome of ['Cachupa', 'Menu do Chef', 'Passeio antigo']) expect(screen.queryByText(nome)).toBeNull();
  });

  it('actualizar_repete_os_pedidos', async () => {
    await abre();
    fireEvent.click(screen.getByRole('button', { name: /Actualizar/ }));
    await waitFor(() => expect(getResumo).toHaveBeenCalledTimes(2));
    expect(listUnits).toHaveBeenCalledTimes(2);
    expect(getCustomerOrigins).toHaveBeenCalledTimes(2);
  });

  /* ---- estilo Mare ---- */
  it('mostra_o_sobretitulo_da_area_Gestao_tambem_a_carregar', async () => {
    render(<MemoryRouter future={FUTURE}><Analytics /></MemoryRouter>);
    expect(document.querySelector('[data-eyebrow]').textContent).toBe('Gestão');
    await screen.findByText('Score de Saúde do Negócio');
    expect(document.querySelector('[data-eyebrow]').textContent).toBe('Gestão');
  });

  it('os_numeros_do_resumo_do_relatorio_e_do_abandono_sao_quadros_MareStat', async () => {
    await abre();
    const rotulos = [
      [resumo(), ['Receita', 'Reservas', 'Novos clientes', 'Avaliação global']],
      [cartao('Relatório dos últimos 30 dias'), ['Score de saúde', 'Receita', 'Reservas', 'Avaliação global']],
      [cartao('Taxa de Abandono'), ['Visitas ao perfil', 'Reservas pela página pública', 'Taxa de abandono']],
    ];
    for (const [raiz, lista] of rotulos) {
      for (const r of lista) {
        const art = within(raiz).getByText(r, { selector: 'p' }).closest('article');
        expect(art.className).toContain('rounded-[18px]');
        expect(art.className).toContain('border-mare-card');
        expect(art.querySelector('p.font-display')).toBeTruthy();
      }
    }
  });

  it('cada_seccao_e_um_cartao_Mare_com_titulo_Sora_de_18px', async () => {
    await abre();
    const titulos = ['Score de Saúde do Negócio', 'Componentes do Score', 'Origem de Clientes', 'Distribuição por País',
      'Funil de Conversão', 'Relatório dos últimos 30 dias', 'Taxa de Abandono', 'Análise de Concorrência'];
    for (const nome of titulos) {
      const h = screen.getByText(nome, { selector: 'h3' });
      expect(h.className).toContain('font-display');
      expect(h.className).toContain('text-lg');
      expect(h.className).toContain('font-semibold');
      expect(h.className).toContain('text-ocean-900');
      const c = h.closest('section');
      expect(c.className).toContain('border-mare-card');
      expect(c.className).toContain('rounded-[18px]');
      expect(c.className).toContain('p-[22px]');
    }
  });

  it('o_grafico_de_paises_segue_a_linguagem_dos_graficos', async () => {
    await abre();
    const g = graficos('bar')[0];
    expect(JSON.parse(g.getAttribute('data-keys'))).toEqual(['count']);
    /* barras horizontais: a grelha mantem as linhas guia do eixo dos valores (vertical nao e desligado) */
    expect(g.getAttribute('data-grid-vertical')).not.toBe('false');
    const cores = JSON.parse(g.getAttribute('data-colors'));
    expect(cores).toContain('var(--n200)');
    expect(cores).toContain('var(--n500)');
    expect(cores).toContain('var(--ocean-500)');
    expect(cores).toContain('var(--sand-500)');
  });

  it('os_numeros_das_listas_e_da_tabela_usam_mono_com_algarismos_alinhados', async () => {
    getMarketingStats.mockResolvedValue({ ...MARKETING, profile_views: 1000, bookings_direct: 40 });
    await abre();
    const mono = (el) => { expect(el.className).toContain('font-mono'); expect(el.className).toContain('tabular-nums'); };
    mono(within(screen.getByText('Portugal').closest('div.flex')).getByText('42.9%'));
    mono(within(linhaFunil('Reservas pela página pública')).getByText('4.0%'));
    mono(within(linhaDe('Buggy Tour')).getByText('€60'));
    const pop = within(cartao('Taxa de Abandono')).getByText('Passeio').closest('div.flex.items-center');
    mono(within(pop).getByText('100%'));
  });

  /* ---- design system ---- */
  const SEM_COR_CRUA = (html) => {
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(html).not.toMatch(/(?:bg|text|border|ring)-(?:yellow|green|red)-\d/);
  };

  it('nenhuma_cor_crua_sobra_na_pagina_inteira_nem_no_medidor', async () => {
    getMarketingStats.mockResolvedValue({ ...MARKETING, profile_views: 100, bookings_direct: 18 });
    localStorage.setItem(CHAVE, JSON.stringify({ u1: { price: 40 }, u3: { price: 40 }, u5: { price: 40 }, u2: { price: 43 } }));
    const r = await abre();
    SEM_COR_CRUA(r.container.innerHTML);
    /* tambem em modo de edicao */
    fireEvent.click(within(linhaDe('Buggy Tour')).getByRole('button'));
    SEM_COR_CRUA(r.container.innerHTML);
  });

  it('o_alerta_de_erro_usa_o_token_de_erro', async () => {
    getResumo.mockRejectedValue(new Error('x'));
    const r = await abre();
    expect(screen.getByRole('alert').className).toContain('var(--error');
    SEM_COR_CRUA(r.container.innerHTML);
  });

  it('o_medidor_usa_tokens_no_arco_no_trilho_e_nos_textos', async () => {
    await abre();
    const circulos = [...medidor().querySelectorAll('circle')];
    expect(circulos[0].getAttribute('stroke')).toBe('var(--n200)');
    expect(circulos[1].getAttribute('stroke')).toBe('var(--success)');
    const textos = [...medidor().querySelectorAll('text')];
    expect(textos[0].getAttribute('fill')).toBe('var(--n900)');
    expect(textos[1].getAttribute('fill')).toBe('var(--n500)');
  });

  it('o_arco_do_medidor_muda_de_token_com_o_score', async () => {
    comComponentes(105, 100, 50, 4.2, 20); /* 15 + 14 + 16 + 14 = 59 */
    await abre();
    expect(circuloPreenchido().getAttribute('stroke')).toBe('var(--sand-500)');
    cleanup();
    comComponentes(80, 100, 10, 3.0, 2); /* 3 + 3 + 5 + 3 = 14 */
    await abre();
    expect(circuloPreenchido().getAttribute('stroke')).toBe('var(--error)');
  });

  it('os_graficos_recebem_cores_var_token_e_nenhum_hexadecimal', async () => {
    getCustomerOrigins.mockResolvedValue({ ...ORIGENS, origins: Array.from({ length: 8 }, (_, i) => ({ country_code: String.fromCharCode(65 + i) + 'Z', count: 1 })) });
    await abre();
    const cores = coresDosGraficos();
    expect(cores.length).toBeGreaterThan(0);
    cores.forEach(c => expect(c).toMatch(/^var\(--[a-z0-9-]+\)$/));
  });

  it('o_aviso_de_abandono_usa_o_token_de_aviso', async () => {
    getMarketingStats.mockResolvedValue({ ...MARKETING, profile_views: 100, bookings_direct: 18 });
    await abre();
    const aviso = screen.getByText(/Alta taxa de abandono/).closest('div.flex');
    expect(aviso.className).toContain('bg-[var(--warning-light)]');
  });

  it('os_botoes_de_editar_e_guardar_a_concorrencia_tem_nome_acessivel', async () => {
    await abre();
    const editar = within(linhaDe('Buggy Tour')).getByRole('button', { name: 'Editar preço' });
    fireEvent.click(editar);
    expect(within(linhaDe('Buggy Tour')).getByLabelText('Preço do concorrente')).toBeTruthy();
    expect(within(linhaDe('Buggy Tour')).getByRole('button', { name: 'Guardar preço' })).toBeTruthy();
    /* so o servico em edicao muda */
    expect(within(linhaDe('Mergulho')).getByRole('button', { name: 'Editar preço' })).toBeTruthy();
  });
});

describe('Analytics em inglês', () => {
  let abrir;
  /* dados dos testes que podem parecer portugueses (nomes dos servicos) */
  const DADOS = ['Buggy Tour', 'Mergulho', 'Kitesurf', 'Barco', 'Quad', 'Passeio', 'Snorkel', 'Pesca'];
  const eurEn = (v) => `€${Math.round(Number(v || 0)).toLocaleString('en-GB')}`;

  beforeEach(() => {
    useUiStore.setState({ lang: 'en' });
    abrir = vi.spyOn(window, 'open').mockImplementation(() => null);
    localStorage.clear();
    getResumo.mockReset().mockResolvedValue(RESUMO);
    getReviewsStats.mockReset().mockResolvedValue({ average: 4.2, total: 10 });
    getMarketingStats.mockReset().mockResolvedValue({ ...MARKETING, profile_views: 1000, bookings_direct: 180 });
    getCustomerOrigins.mockReset().mockResolvedValue(ORIGENS);
    listUnits.mockReset().mockResolvedValue(UNIDADES);
    getUnidades.mockReset().mockResolvedValue(DESEMPENHO);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.clear();
    useUiStore.setState({ lang: 'pt' });
  });

  async function abreEmIngles() {
    render(
      <MemoryRouter future={FUTURE}>
        <Analytics />
      </MemoryRouter>
    );
    await screen.findByText('Business health score');
  }

  it('a_pagina_inteira_em_ingles_sem_portugues', async () => {
    await abreEmIngles();
    expect(screen.getByRole('heading', { level: 1, name: 'Analytics' })).toBeInTheDocument();
    expect(screen.getByText('Strategic view of the business')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Refresh/ })).toBeInTheDocument();
    expect(screen.getByText('Good')).toBeInTheDocument();
    for (const r of ['Score components', 'Revenue growth', 'Occupancy rate', 'Reviews', 'Loyalty',
      'Summary — Last 30 days', 'New customers', 'Overall rating', 'Customer origin', 'Distribution by country',
      'Conversion funnel', 'Public page visits', 'Bookings via the public page',
      '% shows the conversion rate from the previous step.', 'Last 30 days report', 'Health score', 'Abandonment rate',
      'Profile visits', 'Competitor analysis', 'By service (bookings in the last 30 days)']) {
      expect(screen.getAllByText(r).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByText(eurEn(1234)).length).toBeGreaterThan(0);
    /* o funil agrupa os milhares pelo en-GB */
    expect(screen.getAllByText('1,000').length).toBeGreaterThan(0);
    /* paises pelo nome ingles; um codigo desconhecido mostra-se tal e qual */
    for (const p of ['Portugal', 'United Kingdom', 'Germany']) expect(screen.getByText(p)).toBeInTheDocument();
    expect(screen.getAllByText('XX')).toHaveLength(2); /* o codigo e o nome */
    expect(screen.getByText(/^High abandonment rate \(82%\)\./)).toBeInTheDocument();
    expect(screen.getAllByText('improve photos').length).toBeGreaterThan(0);
    const tabela = screen.getByRole('table');
    expect(within(tabela).getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Service', 'SalDesk price', 'Competitor price', 'Market position', '']);
    expect(within(tabela).getAllByText('Not set').length).toBeGreaterThan(0);
    expect(portuguesNoEcra(DADOS)).toEqual([]);
    expect(chavesCruas(['analytics'])).toEqual([]);
  });

  it('a_variacao_sem_periodo_anterior_diz_new', async () => {
    getResumo.mockResolvedValue({ atual: { receita: 500, num_reservas: 5, taxa_ocupacao: 10 }, anterior: { receita: 0, num_reservas: 0 } });
    await abreEmIngles();
    expect(screen.getAllByText('new').length).toBe(2);
  });

  it('o_relatorio_por_email_vai_em_ingles_com_a_data_inglesa', async () => {
    await abreEmIngles();
    fireEvent.click(screen.getByRole('button', { name: /Send by email/ }));
    const url = abrir.mock.calls[0][0];
    expect(url.startsWith(`mailto:?subject=${encodeURIComponent('SalDesk — Last 30 days report')}&body=`)).toBe(true);
    expect(decodeURIComponent(url.split('&body=')[1])).toBe(
      'Health score: 81/100\n' +
      `Revenue: ${eurEn(1234)}\n` +
      'Bookings: 18\n' +
      'Overall rating: 4.2\n\n' +
      `Generated in SalDesk — ${new Date().toLocaleDateString('en-GB')}`
    );
  });

  it('o_preco_do_concorrente_guarda_o_numero_e_a_posicao_em_ingles', async () => {
    await abreEmIngles();
    const linha = screen.getAllByText('Buggy Tour').find(e => e.closest('table')).closest('tr');
    fireEvent.click(within(linha).getByRole('button', { name: 'Edit price' }));
    const campo = within(linha).getByLabelText('Competitor price');
    expect(campo).toHaveAttribute('placeholder', 'e.g. 45');
    fireEvent.change(campo, { target: { value: '50' } });
    fireEvent.click(within(linha).getByRole('button', { name: 'Save price' }));
    expect(JSON.parse(localStorage.getItem(CHAVE))).toEqual({ u1: { price: 50 } });
    expect(linha).toHaveTextContent('+20% above');
  });

  it('servicos_a_falhar_mostram_o_erro_e_os_vazios_em_ingles', async () => {
    [getResumo, getReviewsStats, getMarketingStats, getCustomerOrigins, listUnits, getUnidades]
      .forEach(f => f.mockRejectedValue(new Error('x')));
    await abreEmIngles();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load all the Analytics data.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Moderate')).toBeNull();
    expect(screen.getByText('No origin data available.')).toBeInTheDocument();
    expect(screen.getByText('No data available.')).toBeInTheDocument();
    expect(screen.getByText('No services to compare.')).toBeInTheDocument();
    expect(screen.getByText(/At least two indicators with data are needed/)).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
  });
});
