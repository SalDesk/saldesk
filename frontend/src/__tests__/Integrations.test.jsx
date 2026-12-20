import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Integrations from '../pages/Integrations';
import { listUnits } from '../services/unitsService';
import useUiStore from '../store/uiStore';
import useAuthStore from '../store/authStore';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));
/* O cartao da API de catalogo tem o seu proprio teste (CatalogoApiCard.test.jsx) */
vi.mock('../services/catalogKeysService', () => ({
  obterChave: vi.fn(() => Promise.resolve({ exists: false, last4: null, created_at: null, last_used_at: null })),
  criarChave: vi.fn(), apagarChave: vi.fn(),
}));

const HEX = /#[0-9A-Fa-f]{3,8}(?![0-9A-Za-z])/;
const NOMEADAS = /(?:^|[\s"'])(?:[a-z-]+:)?(?:text|bg|border|fill|ring)-(?:green|yellow|blue|red|amber)-\d/;

/* So contam os servicos activos, que nao sao pratos do Menu Digital, com codigo GetYourGuide preenchido */
const UNIDADES = [
  { id: 'u1', name: 'Passeio de barco', unit_type: 'tour', status: 'active', ota_product_ids: { getyourguide: 'GYG-111', viator: null } },
  { id: 'u2', name: 'Sem codigo', unit_type: 'tour', status: 'active', ota_product_ids: { viator: 'V-9' } },
  { id: 'u3', name: 'Tour antigo', unit_type: 'tour', status: 'inactive', ota_product_ids: { getyourguide: 'GYG-333' } },
  { id: 'u4', name: 'Prato do dia', unit_type: 'menu_item', status: 'active', ota_product_ids: { getyourguide: 'GYG-444' } },
  { id: 'u5', name: 'Menu degustacao', unit_type: 'tasting_menu', status: 'active', ota_product_ids: { getyourguide: 'GYG-555' } },
  { id: 'u6', name: 'Codigo em branco', unit_type: 'tour', status: 'active', ota_product_ids: { getyourguide: '   ' } },
  { id: 'u7', name: 'Sem OTA', unit_type: 'tour', status: 'active', ota_product_ids: null },
  { id: 'u8', name: 'Mergulho', unit_type: 'tour', status: 'active', ota_product_ids: { getyourguide: ' GYG-888 ' } },
];
const SEM_GYG = UNIDADES.filter((u) => !['u1', 'u8'].includes(u.id));

let spyErr; let spyWarn;
beforeEach(() => {
  spyErr = vi.spyOn(console, 'error').mockImplementation(() => {});
  spyWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  listUnits.mockReset().mockResolvedValue(UNIDADES);
});
afterEach(() => {
  /* ler as contagens ANTES de restaurar os espioes */
  const erros = spyErr.mock.calls.map((c) => String(c[0]).slice(0, 200));
  const avisos = spyWarn.mock.calls.map((c) => String(c[0]).slice(0, 200));
  cleanup();
  vi.restoreAllMocks();
  expect(erros).toEqual([]);
  expect(avisos).toEqual([]);
});

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const desenhar = () => render(<MemoryRouter future={FUTURE}><Integrations /></MemoryRouter>);
async function montar() {
  const r = desenhar();
  await screen.findByText('GetYourGuide', { selector: 'h2' });
  return r;
}
const cartao = () => screen.getByText('GetYourGuide', { selector: 'h2' }).closest('article');

/* ───────────────────────── o que a pagina mostra ───────────────────────── */

describe('Canais: so a GetYourGuide', () => {
  it('carrega_os_servicos_e_mostra_o_cabecalho_sem_Viator', async () => {
    await montar();
    expect(listUnits).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Integrações')).toBeInTheDocument();
    expect(screen.getByText('Channel Manager — GetYourGuide')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actualizar' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Viator/);
  });

  it('nao_pede_chave_nem_tem_sincronizar_desligar_webhooks_ou_logs', async () => {
    await montar();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('input')).toBeNull();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    ['Configurar', 'Sincronizar', 'Desligar', 'Ligar'].forEach((nome) => {
      expect(screen.queryByRole('button', { name: nome })).not.toBeInTheDocument();
    });
    expect(document.body.textContent).not.toMatch(/API Key|webhook|Logs/i);
  });

  it('em_carga_mostra_o_spinner_e_nao_o_cartao_nem_o_estado', () => {
    listUnits.mockReturnValue(new Promise(() => {}));
    const { container } = desenhar();
    expect(container.querySelector('.animate-spin')).toBeInTheDocument();
    expect(screen.queryByText('GetYourGuide', { selector: 'h2' })).not.toBeInTheDocument();
    expect(screen.queryByText('Por ligar')).not.toBeInTheDocument();
    expect(screen.queryByText('Ligada')).not.toBeInTheDocument();
  });

  it('com_um_servico_activo_com_codigo_fica_Ligada_e_lista_os_servicos_com_o_codigo', async () => {
    await montar();
    const c = cartao();
    expect(c).toHaveTextContent('Plataforma global de actividades e tours');
    expect(within(c).getByText('Ligada')).toBeInTheDocument();
    expect(c).not.toHaveTextContent('Por ligar');
    const itens = within(c).getAllByRole('listitem');
    expect(itens.map((li) => li.textContent)).toEqual(['Passeio de barcoGYG-111', 'MergulhoGYG-888']);
    expect(within(itens[1]).getByText('GYG-888').className).toContain('font-mono');
  });

  it('inactivos_pratos_do_menu_e_codigos_em_branco_nao_contam', async () => {
    await montar();
    const c = cartao();
    ['Tour antigo', 'Prato do dia', 'Menu degustacao', 'Codigo em branco', 'Sem OTA', 'Sem codigo'].forEach((nome) => {
      expect(c).not.toHaveTextContent(nome);
    });
    ['GYG-333', 'GYG-444', 'GYG-555', 'V-9'].forEach((codigo) => expect(c).not.toHaveTextContent(codigo));
  });

  it('sem_servicos_com_codigo_fica_Por_ligar_e_diz_que_nenhum_servico_tem_o_codigo', async () => {
    listUnits.mockResolvedValue(SEM_GYG);
    await montar();
    const c = cartao();
    expect(within(c).getByText('Por ligar')).toBeInTheDocument();
    expect(c).not.toHaveTextContent('Ligada');
    expect(within(c).queryAllByRole('listitem')).toHaveLength(0);
    expect(c).toHaveTextContent('Nenhum serviço tem ainda o código de produto GetYourGuide.');
  });

  it('lista_vazia_ou_nula_fica_Por_ligar', async () => {
    listUnits.mockResolvedValue(null);
    await montar();
    expect(within(cartao()).getByText('Por ligar')).toBeInTheDocument();
  });

  it('explica_como_ligar_um_servico_e_leva_a_pagina_dos_servicos', async () => {
    await montar();
    const c = cartao();
    expect(c).toHaveTextContent('As reservas da GetYourGuide entram sozinhas quando o serviço tem o código de produto GetYourGuide.');
    expect(c).toHaveTextContent('Para ligar um serviço, abra-o na página de serviços e preencha «ID produto GetYourGuide».');
    const ligacao = within(c).getByRole('link', { name: 'Ir para os serviços' });
    expect(ligacao).toHaveAttribute('href', '/unidades');
  });

  it('falha_a_carregar_mostra_alerta_traduzido_com_tentar_de_novo_e_nao_Por_ligar', async () => {
    listUnits.mockRejectedValue(new Error('x'));
    desenhar();
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('Não foi possível carregar os serviços.');
    expect(screen.queryByText('Por ligar')).not.toBeInTheDocument();
    expect(screen.queryByText('GetYourGuide', { selector: 'h2' })).not.toBeInTheDocument();
    listUnits.mockResolvedValue(UNIDADES);
    fireEvent.click(within(alerta).getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Ligada')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(listUnits).toHaveBeenCalledTimes(2);
  });

  it('falha_com_razao_do_servidor_mostra_a_razao', async () => {
    listUnits.mockRejectedValue({ response: { data: { error: 'Sessão expirada' } } });
    desenhar();
    expect(await screen.findByRole('alert')).toHaveTextContent('Sessão expirada');
  });

  it('actualizar_recarrega', async () => {
    await montar();
    listUnits.mockResolvedValue(SEM_GYG);
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(listUnits).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Por ligar')).toBeInTheDocument();
  });
});

/* ───────────────────────── painel noutras linguas ───────────────────────── */

describe('Canais em ingles', () => {
  const DADOS = ['Passeio de barco', 'Mergulho'];
  beforeEach(() => { useUiStore.setState({ lang: 'en' }); });
  afterEach(() => { cleanup(); useUiStore.setState({ lang: 'pt' }); });

  it('cartao_ligado_em_ingles_sem_portugues_nem_chaves_cruas', async () => {
    await montar();
    expect(screen.getByText('Integrations')).toBeInTheDocument();
    expect(screen.getByText('Channel Manager — GetYourGuide')).toBeInTheDocument();
    const c = cartao();
    expect(c).toHaveTextContent('Global platform for activities and tours');
    expect(within(c).getByText('Connected')).toBeInTheDocument();
    expect(c).toHaveTextContent('GetYourGuide product ID');
    expect(within(c).getByRole('link', { name: 'Go to services' })).toHaveAttribute('href', '/unidades');
    expect(portuguesNoEcra(DADOS)).toEqual([]);
    expect(chavesCruas(['integrationsPage', 'nav', 'common', 'unitForm'])).toEqual([]);
  });

  it('por_ligar_e_erro_em_ingles', async () => {
    listUnits.mockResolvedValue(SEM_GYG);
    await montar();
    expect(within(cartao()).getByText('Not connected yet')).toBeInTheDocument();
    expect(portuguesNoEcra(SEM_GYG.map((u) => u.name))).toEqual([]);
    cleanup();
    listUnits.mockRejectedValue(new Error('x'));
    desenhar();
    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('Could not load the services.');
    expect(within(alerta).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(portuguesNoEcra()).toEqual([]);
  });

  it.each([['de'], ['nl']])('em_%s_nao_ha_chaves_cruas', async (lang) => {
    useUiStore.setState({ lang });
    await montar();
    expect(chavesCruas(['integrationsPage', 'nav', 'common', 'unitForm'])).toEqual([]);
    cleanup();
    listUnits.mockRejectedValue(new Error('x'));
    desenhar();
    await screen.findByRole('alert');
    expect(chavesCruas(['integrationsPage', 'nav', 'common', 'unitForm'])).toEqual([]);
  });
});

/* ───────────────────────── estilo Mare ───────────────────────── */

describe('Canais: estilo Mare', () => {
  it('mostra_o_eyebrow_da_area_Crescimento_tambem_em_carga', async () => {
    listUnits.mockReturnValue(new Promise(() => {}));
    desenhar();
    expect(document.querySelector('[data-eyebrow]')).toHaveTextContent('Crescimento');
  });

  it('o_cartao_e_um_cartao_Mare_com_estado_em_etiqueta_e_avatar_com_tokens', async () => {
    await montar();
    const c = cartao();
    expect(c.className).toContain('bg-white');
    expect(c.className).toContain('border-mare-card');
    expect(c.className).toContain('rounded-[18px]');
    expect(within(c).getByText('Ligada').closest('span[class*="rounded"]').className).toContain('app:rounded-full');
    expect(screen.getByText('G').className).toContain('bg-sand-600');
    const titulo = screen.getByText('GetYourGuide', { selector: 'h2' });
    expect(titulo.className).toContain('font-display');
    expect(titulo.className).toContain('text-ocean-900');
  });

  it('a_ligacao_para_os_servicos_tem_44px_no_telemovel', async () => {
    await montar();
    const l = screen.getByRole('link', { name: 'Ir para os serviços' });
    expect(l.className).toContain('min-h-11');
    expect(l.className).toContain('md:min-h-0');
  });

  it('sem_hexadecimais_nem_cores_nomeadas_ligada_por_ligar_e_erro', async () => {
    await montar();
    let html = document.body.innerHTML;
    cleanup();
    listUnits.mockResolvedValue(SEM_GYG);
    await montar();
    html += document.body.innerHTML;
    cleanup();
    listUnits.mockRejectedValue(new Error('x'));
    desenhar();
    await screen.findByRole('alert');
    html += document.body.innerHTML;
    expect(html).not.toMatch(HEX);
    expect(html).not.toMatch(NOMEADAS);
    expect(html).not.toMatch(/(?:text|bg|border)-error(?![-\w])/);
  });
});

describe('Integracoes noutros tipos de operador', () => {
  it('hotel_ve_so_a_API_de_catalogo_sem_GetYourGuide', async () => {
    useAuthStore.setState({ operator: { id: 'h1', operator_type: 'hotel' } });
    desenhar();
    expect(await screen.findByText('API de catálogo')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Criar chave' })).toBeInTheDocument();
    expect(screen.queryByText('GetYourGuide', { selector: 'h2' })).toBeNull();
    expect(listUnits).not.toHaveBeenCalled();
    /* desmontar antes de repor o operador, para a mudanca do store nao redesenhar a pagina fora de act */
    cleanup();
    useAuthStore.setState({ operator: null });
  });
});
