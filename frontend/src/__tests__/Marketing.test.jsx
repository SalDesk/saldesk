import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Marketing from '../pages/Marketing';
import useAuthStore from '../store/authStore';
import { getBookingLink, getMarketingStats, getWidgetCode, getQrCode, getReferrals } from '../services/marketingService';
import { listUnits } from '../services/unitsService';
import useUiStore from '../store/uiStore';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

vi.mock('../services/marketingService', () => ({
  getBookingLink: vi.fn(), getMarketingStats: vi.fn(), getWidgetCode: vi.fn(), getQrCode: vi.fn(), getReferrals: vi.fn(),
}));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));

const norm = (t) => t.replace(/\s/g, ' ');
const STORAGE_KEY = 'saldesk_social_posts_v1';

/* o QR por mesa so existe nos restaurantes; os pratos e menus de degustacao nao tem pagina de mesa */
const UNIDADES = [
  { id: 'u1', name: 'Mesa 1', unit_type: 'table' },
  { id: 'u2', name: 'Mesa 2', unit_type: 'table' },
  { id: 'p1', name: 'Cachupa', unit_type: 'menu_item' },
  { id: 'p2', name: 'Menu do chefe', unit_type: 'tasting_menu' },
];
const OPCOES_MESAS = ['Perfil público — link de reserva', 'Mesa 1', 'Mesa 2'];
/* ligacao de reserva devolvida pelo servidor (o QR codifica este endereco) */
const LINK = 'https://app.saldesk.cv/book/demo';
const WIDGET_SERVIDOR = '<!-- SalDesk Widget — Sal Aventura -->\n<iframe id="saldesk-widget-demo" src="https://app.saldesk.cv/book/demo?widget=1" width="100%" height="500" frameborder="0" title="Reservar em Sal Aventura"></iframe>';
const STATS = { profile_views: 120, clicks: 45, bookings_direct: 9, conversion_rate: 20, sources: { direct: 5, booking_com: 3, viator: 1, outro: 2 } };
const INDICACOES = {
  referral_link: 'https://saldesk.cv/operadores.html?ref=demo', total: 3, convertidos: 1,
  referred: [
    { id: 'r1', nome_negocio: 'Hotel A', created_at: '2026-11-01T12:00:00Z', status: 'convertido' },
    { id: 'r2', nome: 'Rent B', status: 'contactado' },
    { id: 'r3', nome_negocio: 'Café C', status: 'xyz' },
  ],
};

let spyErr; let spyWarn; let writeText; let origCreate; let origRevoke;
beforeEach(() => {
  localStorage.clear();
  spyErr = vi.spyOn(console, 'error').mockImplementation(() => {});
  spyWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  origCreate = URL.createObjectURL; origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = vi.fn(() => 'blob:qr');
  URL.revokeObjectURL = vi.fn();
  writeText = vi.fn().mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  useAuthStore.setState({ token: 'tok', operator: { id: 'op1', slug: 'demo', name: 'Sal Aventura' } });
  getBookingLink.mockReset().mockResolvedValue({ url: LINK });
  getMarketingStats.mockReset().mockResolvedValue(STATS);
  getWidgetCode.mockReset().mockResolvedValue({ html: WIDGET_SERVIDOR });
  getQrCode.mockReset().mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  getReferrals.mockReset().mockResolvedValue(INDICACOES);
  listUnits.mockReset().mockResolvedValue(UNIDADES);
});
afterEach(() => {
  /* ler as contagens ANTES de restaurar os espioes */
  const erros = spyErr.mock.calls.map(c => String(c[0]).slice(0, 200));
  const avisos = spyWarn.mock.calls.map(c => String(c[0]).slice(0, 200));
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
  URL.createObjectURL = origCreate; URL.revokeObjectURL = origRevoke;
  useAuthStore.setState({ token: null, operator: null });
  localStorage.clear();
  expect(erros).toEqual([]);
  expect(avisos).toEqual([]);
});

/* aguarda que a pagina assente: o QR gerado (ou, sem QR, o pedido feito) */
async function montar({ semQr = false } = {}) {
  const r = render(<Marketing />);
  await screen.findByText('Marketing');
  if (semQr) {
    await waitFor(() => expect(getQrCode).toHaveBeenCalled());
    await act(async () => {});
  } else {
    await screen.findByAltText('QR Code');
  }
  return r;
}
const separador = (rotulo) => screen.getAllByText(rotulo).find(e => e.closest('button')).closest('button');
const abrir = async (rotulo, ancora) => { fireEvent.click(separador(rotulo)); await screen.findByText(ancora); };
const campo = (etiqueta, tag = 'input') => screen.getByText(etiqueta).parentElement.querySelector(tag);
const amostras = (container) => [...container.querySelectorAll('button[style]')];
const valorKpi = (rotulo) => {
  const art = screen.getByText(rotulo).closest('article');
  return art ? art.querySelector('p.font-display').textContent : screen.getByText(rotulo).previousSibling.textContent;
};
const ultimaChamadaQr = () => getQrCode.mock.calls[getQrCode.mock.calls.length - 1][0];
/* operador restaurante: so assim aparece o seletor de unidade do QR */
const restaurante = (extra = {}) => useAuthStore.setState({ operator: { id: 'op1', slug: 'demo', name: 'Sal Aventura', operator_type: 'restaurant', ...extra } });

/* ───────────────────────── caracterizacao: pagina ───────────────────────── */

describe('Marketing: montagem', () => {
  it('pede_ao_montar_ligacao_codigo_estatisticas_e_indicacoes_e_unidades_so_nos_restaurantes', async () => {
    await montar();
    expect(screen.getByText('Marketing')).toBeInTheDocument();
    expect(screen.getByText('Ferramentas de divulgação e planeador de conteúdos')).toBeInTheDocument();
    expect(getBookingLink).toHaveBeenCalledTimes(1);
    expect(getWidgetCode).toHaveBeenCalledTimes(1);
    expect(getMarketingStats).toHaveBeenCalledTimes(1);
    expect(listUnits).not.toHaveBeenCalled();
    expect(getReferrals).toHaveBeenCalledTimes(1);
    expect(getQrCode).toHaveBeenCalledTimes(1);
    cleanup();
    restaurante();
    await montar();
    expect(listUnits).toHaveBeenCalledTimes(1);
  });

  it('abre_no_separador_QR_Code_e_o_planeador_nao_tem_separador', async () => {
    await montar();
    expect(screen.getByRole('tab', { name: 'QR Code' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Gerar preview' })).toBeInTheDocument();
    const rotulos = ['QR Code', 'Widget', 'Indicações', 'Estatísticas'];
    rotulos.forEach(r => expect(separador(r)).toBeInTheDocument());
    expect(screen.queryByText('Planeador')).not.toBeInTheDocument();
    expect(screen.queryByText('Planeador de Social Media')).not.toBeInTheDocument();
  });

  it('getBookingLink_getMarketingStats_e_getReferrals_a_falhar_usam_a_app_avisam_e_dao_os_valores_por_omissao', async () => {
    getBookingLink.mockRejectedValue(new Error('x'));
    getMarketingStats.mockRejectedValue(new Error('x'));
    getReferrals.mockRejectedValue(new Error('x'));
    await montar();
    /* sem ligacao do servidor, o endereco da propria app */
    expect(screen.getByText(`${window.location.origin}/book/demo`)).toBeInTheDocument();
    await abrir('Estatísticas', 'Visitas ao perfil');
    /* sem estatisticas, um aviso em vez de zeros a fingir */
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar as estatísticas.');
    expect(valorKpi('Taxa de conversão')).toBe('—');
    expect(screen.getByText(`${window.location.origin}/book/demo`)).toBeInTheDocument();
    await abrir('Indicações', 'O seu link de indicação');
    expect(screen.getByText('https://saldesk.cv/operadores.html?ref=demo')).toBeInTheDocument();
    expect(valorKpi('Indicações enviadas')).toBe('0');
    expect(screen.getByText('Ainda não indicou nenhum operador.')).toBeInTheDocument();
  });

  it('sem_slug_as_ligacoes_por_omissao_ficam_vazias', async () => {
    useAuthStore.setState({ operator: { id: 'op1', name: 'Sem Slug' } });
    getBookingLink.mockRejectedValue(new Error('x'));
    getReferrals.mockRejectedValue(new Error('x'));
    await montar();
    await abrir('Estatísticas', 'Visitas ao perfil');
    expect(screen.queryByText('Link de reserva directa')).not.toBeInTheDocument();
    await abrir('Indicações', 'O seu link de indicação');
    expect(screen.getByText('...')).toBeInTheDocument();
  });

  it('getWidgetCode_e_listUnits_a_falhar_nao_rebentam', async () => {
    restaurante();
    getWidgetCode.mockRejectedValue(new Error('x'));
    listUnits.mockRejectedValue(new Error('x'));
    await montar();
    await waitFor(() => expect(listUnits).toHaveBeenCalled());
    /* sem mesas, nao ha escolha de unidade */
    expect(screen.queryByLabelText('QR Code para')).not.toBeInTheDocument();
    await abrir('Widget', 'Código HTML');
    expect(document.querySelector('pre')).toBeNull();
    expect(screen.getByText('Não foi possível gerar o código do widget. Recarrega a página e tenta de novo.')).toBeInTheDocument();
  });

  it('listUnits_nulo_ou_so_com_pratos_nao_mostra_o_seletor', async () => {
    restaurante();
    listUnits.mockResolvedValue(null);
    await montar();
    await waitFor(() => expect(listUnits).toHaveBeenCalled());
    expect(screen.queryByLabelText('QR Code para')).not.toBeInTheDocument();
    cleanup();
    listUnits.mockResolvedValue(UNIDADES.filter(u => u.unit_type !== 'table'));
    await montar();
    await waitFor(() => expect(listUnits).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(screen.queryByLabelText('QR Code para')).not.toBeInTheDocument();
  });
});

/* ───────────────────────── caracterizacao: Codigo QR ───────────────────────── */

describe('Marketing: Código QR', () => {
  it('gera_ao_montar_com_size_300_e_color_sem_cardinal_e_mostra_o_endereco_real', async () => {
    await montar();
    expect(getQrCode).toHaveBeenCalledWith({ size: '300', color: '0D5470' });
    expect(screen.getByAltText('QR Code')).toHaveAttribute('src', 'blob:qr');
    expect(screen.getByText(LINK)).toBeInTheDocument();
    expect(screen.getByText('Tamanho — 300px')).toBeInTheDocument();
    /* fora dos restaurantes nao ha escolha de unidade */
    expect(screen.queryByLabelText('QR Code para')).not.toBeInTheDocument();
  });

  it('sem_ligacao_do_servidor_o_endereco_e_o_da_app_com_o_slug', async () => {
    getBookingLink.mockResolvedValue('');
    await montar();
    expect(screen.getByText(`${window.location.origin}/book/demo`)).toBeInTheDocument();
  });

  it('no_restaurante_mudar_a_mesa_regenera_com_unitId_e_o_endereco_acompanha', async () => {
    restaurante();
    await montar();
    const sel = await screen.findByLabelText('QR Code para');
    expect([...sel.options].map(o => o.textContent)).toEqual(OPCOES_MESAS);
    fireEvent.change(sel, { target: { value: 'u1' } });
    await waitFor(() => expect(getQrCode).toHaveBeenCalledTimes(2));
    expect(ultimaChamadaQr()).toEqual({ size: '300', color: '0D5470', unitId: 'u1' });
    expect(await screen.findByText(`${LINK}/mesa/u1`)).toBeInTheDocument();
    fireEvent.change(campo('QR Code para', 'select'), { target: { value: '' } });
    await waitFor(() => expect(getQrCode).toHaveBeenCalledTimes(3));
    expect(ultimaChamadaQr()).toEqual({ size: '300', color: '0D5470' });
    expect(await screen.findByText(LINK)).toBeInTheDocument();
  });

  it('mudar_cor_ou_tamanho_so_regenera_com_Gerar_preview_e_o_texto_da_cor_acompanha', async () => {
    const { container } = await montar();
    expect(screen.getByText('#0D5470')).toBeInTheDocument();
    fireEvent.click(amostras(container)[1]);
    expect(screen.getByText('#062A38')).toBeInTheDocument();
    fireEvent.change(container.querySelector('input[type="range"]'), { target: { value: '400' } });
    expect(screen.getByText('Tamanho — 400px')).toBeInTheDocument();
    expect(getQrCode).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar preview' }));
    await waitFor(() => expect(getQrCode).toHaveBeenCalledTimes(2));
    expect(ultimaChamadaQr()).toEqual({ size: '400', color: '062A38' });
  });

  it('o_seletor_de_cor_actualiza_a_cor_e_o_pedido', async () => {
    const { container } = await montar();
    fireEvent.change(container.querySelector('input[type="color"]'), { target: { value: '#112233' } });
    expect(screen.getByText('#112233')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gerar preview' }));
    await waitFor(() => expect(getQrCode).toHaveBeenCalledTimes(2));
    expect(ultimaChamadaQr().color).toBe('112233');
  });

  it('o_preview_mostra_o_spinner_a_imagem_ou_o_icone', async () => {
    getQrCode.mockReturnValue(new Promise(() => {}));
    const { container } = await montar({ semQr: true });
    expect(container.querySelector('svg.animate-spin[width="32"]')).toBeInTheDocument();
    expect(screen.queryByAltText('QR Code')).not.toBeInTheDocument();
    cleanup();
    getQrCode.mockReset().mockRejectedValue(new Error('x'));
    const r2 = await montar({ semQr: true });
    expect(r2.container.querySelector('svg.animate-spin[width="32"]')).not.toBeInTheDocument();
    expect(screen.queryByAltText('QR Code')).not.toBeInTheDocument();
    expect(r2.container.querySelector('svg.text-n-200')).toBeInTheDocument();
  });

  it('PNG_descarrega_qrcode_unidade_slug_ou_saldesk_png', async () => {
    const cliques = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { cliques.push({ href: this.href, download: this.download }); });
    restaurante();
    await montar();
    fireEvent.click(screen.getByRole('button', { name: 'PNG' }));
    expect(cliques).toEqual([{ href: 'blob:qr', download: 'qrcode-demo.png' }]);
    fireEvent.change(await screen.findByLabelText('QR Code para'), { target: { value: 'u2' } });
    await screen.findByText(`${LINK}/mesa/u2`);
    await screen.findByAltText('QR Code');
    fireEvent.click(screen.getByRole('button', { name: 'PNG' }));
    expect(cliques[1].download).toBe('qrcode-u2.png');
    cleanup();
    useAuthStore.setState({ operator: { id: 'op1' } });
    await montar();
    fireEvent.click(screen.getByRole('button', { name: 'PNG' }));
    expect(cliques[2].download).toBe('qrcode-saldesk.png');
  });

  it('SVG_pede_ao_servidor_o_svg_vectorial_com_os_parametros_actuais_e_descarrega_o', async () => {
    const cliques = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { cliques.push({ href: this.href, download: this.download }); });
    const svg = new Blob(['<svg/>'], { type: 'image/svg+xml' });
    URL.createObjectURL = vi.fn((b) => (b === svg ? 'blob:svg' : 'blob:qr'));
    await montar();
    getQrCode.mockResolvedValueOnce(svg);
    fireEvent.change(document.querySelector('input[type="range"]'), { target: { value: '400' } });
    fireEvent.click(screen.getByRole('button', { name: 'SVG' }));
    await waitFor(() => expect(cliques.length).toBe(1));
    expect(ultimaChamadaQr()).toEqual({ size: '400', color: '0D5470', format: 'svg' });
    expect(cliques[0]).toEqual({ href: 'blob:svg', download: 'qrcode-demo.svg' });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:svg');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('SVG_numa_mesa_leva_o_unitId_e_falhar_avisa', async () => {
    const cliques = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { cliques.push({ href: this.href, download: this.download }); });
    restaurante();
    await montar();
    fireEvent.change(await screen.findByLabelText('QR Code para'), { target: { value: 'u1' } });
    await waitFor(() => expect(getQrCode).toHaveBeenCalledTimes(2));
    await screen.findByAltText('QR Code');
    getQrCode.mockRejectedValueOnce(new Error('x'));
    fireEvent.click(screen.getByRole('button', { name: 'SVG' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível gerar o código QR.');
    expect(ultimaChamadaQr()).toEqual({ size: '300', color: '0D5470', unitId: 'u1', format: 'svg' });
    expect(cliques).toEqual([]);
  });

  it('descargas_desactivadas_sem_preview_ou_a_carregar', async () => {
    getQrCode.mockRejectedValue(new Error('x'));
    await montar({ semQr: true });
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível gerar o código QR.');
    expect(screen.getByRole('button', { name: 'PNG' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'SVG' })).toBeDisabled();
    cleanup();
    getQrCode.mockReset().mockReturnValue(new Promise(() => {}));
    await montar({ semQr: true });
    expect(screen.getByRole('button', { name: 'PNG' })).toBeDisabled();
  });
});

/* ───────────────────────── caracterizacao: Widget ───────────────────────── */

describe('Marketing: Widget', () => {
  it('o_codigo_do_servidor_aparece_tal_como_vem_sem_seletor_de_cor', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    expect(document.querySelector('pre').textContent).toBe(WIDGET_SERVIDOR);
    /* a cor nunca fez nada no codigo real (nao tem data-color): o seletor foi retirado */
    expect(screen.queryByText('Cor primaria')).toBeNull();
    expect(screen.queryByLabelText('Cor personalizada')).toBeNull();
  });

  it('diz_que_a_cor_do_widget_e_a_da_pagina_publica_e_aponta_para_o_Perfil_Publico', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    expect(screen.getByText(/A cor do widget é a da sua página pública/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Definições > Perfil Público' })).toHaveAttribute('href', '/definicoes?tab=perfil');
  });

  it('sem_codigo_do_servidor_mostra_o_aviso_e_nao_oferece_copiar_nem_um_script_inexistente', async () => {
    getWidgetCode.mockResolvedValue('');
    await montar();
    await abrir('Widget', 'Código HTML');
    expect(document.querySelector('pre')).toBeNull();
    expect(screen.getByText('Não foi possível gerar o código do widget. Recarrega a página e tenta de novo.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copiar' })).toBeNull();
    expect(document.body.textContent).not.toContain('widget.js');
  });

  it('alternar_Codigo_Preview_mostra_o_widget_real_num_iframe_da_pagina_publica', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    expect(document.querySelector('iframe')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(document.querySelector('pre')).toBeNull();
    const quadro = screen.getByTitle('Pré-visualização do widget');
    expect(quadro.tagName).toBe('IFRAME');
    /* preview=1: abrir o preview nao conta como visita nas Estatisticas */
    expect(quadro.getAttribute('src')).toBe('/book/demo?widget=1&preview=1');
    fireEvent.click(screen.getByRole('button', { name: 'Código' }));
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.querySelector('pre')).not.toBeNull();
  });

  it('o_iframe_do_preview_ajusta_a_altura_a_mensagem_do_widget_e_ignora_outras_origens', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const quadro = screen.getByTitle('Pré-visualização do widget');
    const mensagem = (data, source) => act(() => { window.dispatchEvent(new MessageEvent('message', { data, source })); });
    mensagem({ type: 'saldesk-widget-resize', height: 812 }, quadro.contentWindow);
    expect(quadro.style.height).toBe('812px');
    mensagem({ type: 'saldesk-widget-resize', height: 1500 }, window);
    mensagem({ type: 'outra-coisa', height: 2000 }, quadro.contentWindow);
    expect(quadro.style.height).toBe('812px');
  });

  it('copiar_chama_clipboard_com_o_codigo_do_servidor_e_mostra_Copiado_2s', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(writeText).toHaveBeenCalledWith(WIDGET_SERVIDOR);
    expect(screen.getByRole('button', { name: 'Copiado' })).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1999); });
    expect(screen.getByRole('button', { name: 'Copiado' })).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByRole('button', { name: 'Copiar' })).toBeInTheDocument();
    expect(screen.getByText('Cole este código no HTML do seu website onde quer que o formulário apareça.')).toBeInTheDocument();
  });

  it('avisa_que_o_pagamento_SISP_abre_em_ecra_inteiro_fora_do_site_do_operador', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    expect(screen.getByText(/pagamento com cartão cabo-verdiano \(SISP\) abre em ecrã inteiro/i)).toBeInTheDocument();
  });
});

/* ───────────────────────── caracterizacao: Indicacoes ───────────────────────── */

describe('Marketing: Indicações', () => {
  it('mostra_ligacao_contadores_e_lista_com_negocio_data_e_estado', async () => {
    await montar();
    await abrir('Indicações', 'O seu link de indicação');
    expect(screen.getByText('Indique outro operador')).toBeInTheDocument();
    expect(screen.getByText('https://saldesk.cv/operadores.html?ref=demo')).toBeInTheDocument();
    expect(valorKpi('Indicações enviadas')).toBe('3');
    expect(valorKpi('Convertidas')).toBe('1');
    expect(screen.getByText('As suas indicações (3)')).toBeInTheDocument();
    const linhas = screen.getAllByRole('row').slice(1).map(r => [...r.querySelectorAll('td')].map(td => td.textContent));
    expect(linhas[0]).toEqual(['Hotel A', new Date('2026-11-01T12:00:00Z').toLocaleDateString('pt-PT'), 'Convertido']);
    expect(linhas[1]).toEqual(['Rent B', '—', 'Contactado']);
    expect(linhas[2]).toEqual(['Café C', '—', 'xyz']);
  });

  it('sem_indicacoes_mostra_o_vazio_e_contadores_a_zero', async () => {
    getReferrals.mockResolvedValue({ referral_link: 'x', referred: [] });
    await montar();
    await abrir('Indicações', 'O seu link de indicação');
    expect(screen.getByText('As suas indicações (0)')).toBeInTheDocument();
    expect(screen.getByText('Ainda não indicou nenhum operador.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(valorKpi('Indicações enviadas')).toBe('0');
    expect(valorKpi('Convertidas')).toBe('0');
  });

  it('em_carga_os_contadores_pulsam', async () => {
    getReferrals.mockReturnValue(new Promise(() => {}));
    const { container } = await montar();
    await abrir('Indicações', 'O seu link de indicação');
    expect(container.querySelectorAll('.animate-pulse')).toHaveLength(2);
  });

  it('copiar_a_ligacao_chama_clipboard', async () => {
    await montar();
    await abrir('Indicações', 'O seu link de indicação');
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    expect(writeText).toHaveBeenCalledWith('https://saldesk.cv/operadores.html?ref=demo');
    expect(await screen.findByRole('button', { name: 'Copiado' })).toBeInTheDocument();
  });
});

/* ───────────────────────── caracterizacao: Estatisticas ───────────────────────── */

describe('Marketing: Estatísticas', () => {
  it('kpis_com_valores_e_com_zero_por_omissao', async () => {
    await montar();
    await abrir('Estatísticas', 'Visitas ao perfil');
    expect(valorKpi('Visitas ao perfil')).toBe('120');
    expect(valorKpi('Cliques no link')).toBe('45');
    expect(valorKpi('Reservas via link')).toBe('9');
    expect(valorKpi('Taxa de conversão')).toBe('20%');
    expect(screen.getAllByText('últimos 30 dias')).toHaveLength(3);
    expect(screen.getByText('visitas que acabaram em reserva')).toBeInTheDocument();
    cleanup();
    getMarketingStats.mockResolvedValue({});
    await montar();
    await abrir('Estatísticas', 'Visitas ao perfil');
    expect(valorKpi('Visitas ao perfil')).toBe('0');
    expect(valorKpi('Taxa de conversão')).toBe('0%');
  });

  it('em_carga_os_cartoes_pulsam', async () => {
    getMarketingStats.mockReturnValue(new Promise(() => {}));
    const { container } = await montar();
    await abrir('Estatísticas', 'Visitas ao perfil');
    expect(container.querySelectorAll('.animate-pulse')).toHaveLength(4);
  });

  it('o_cartao_dos_posts_do_mes_saiu_mesmo_com_posts_guardados_no_browser', async () => {
    /* o planeador esta escondido (so guardava no browser, nunca publicava): o cartao dos posts saiu com ele */
    const d = new Date();
    const mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    localStorage.setItem(STORAGE_KEY, JSON.stringify([{ id: 'a', scheduled_at: `${mes}-10T10:00`, status: 'publicado', text_pt: 'A' }]));
    await montar();
    await abrir('Estatísticas', 'Visitas ao perfil');
    expect(screen.queryByText(/^Posts — /)).not.toBeInTheDocument();
    expect(screen.queryByText('Publicados')).not.toBeInTheDocument();
  });

  it('localStorage_com_json_invalido_nao_rebenta', async () => {
    localStorage.setItem(STORAGE_KEY, '{não e json');
    await montar();
    await abrir('Estatísticas', 'Visitas ao perfil');
    expect(valorKpi('Visitas ao perfil')).toBe('120');
  });

  it('origens_ordenadas_com_barra_proporcional_e_etiquetas_conhecidas', async () => {
    const { container } = await montar();
    await abrir('Estatísticas', 'Origem das reservas');
    const etiquetas = [...container.querySelectorAll('span.w-20')].map(s => s.textContent);
    expect(etiquetas).toEqual(['Directa', 'Booking', 'outro', 'Viator']);
    const larguras = [...container.querySelectorAll('div.h-full.rounded-full')].map(d => d.style.width);
    expect(larguras).toEqual(['100%', '60%', '40%', '20%']);
    expect([...container.querySelectorAll('span.w-8.text-right')].map(s => s.textContent)).toEqual(['5', '3', '2', '1']);
  });

  it('as_origens_das_reservas_do_servidor_tem_nome', async () => {
    getMarketingStats.mockResolvedValue({ ...STATS, sources: { public: 6, admin: 5, partner: 4, conect: 3, direct: 2, manual: 1 } });
    const { container } = await montar();
    await abrir('Estatísticas', 'Origem das reservas');
    expect([...container.querySelectorAll('span.w-20')].map(s => s.textContent)).toEqual(['Página de reservas', 'Painel', 'Parceiro', 'Conect', 'Directa', 'Manual']);
  });

  it('sem_sources_ou_vazias_diz_que_nao_ha_reservas_sem_falar_do_endpoint', async () => {
    getMarketingStats.mockResolvedValue({ profile_views: 1 });
    await montar();
    await abrir('Estatísticas', 'Origem das reservas');
    expect(screen.getByText('Sem reservas nos últimos 30 dias.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/endpoint|\/marketing\/stats/);
    cleanup();
    getMarketingStats.mockResolvedValue({ profile_views: 1, sources: {} });
    await montar();
    await abrir('Estatísticas', 'Origem das reservas');
    expect(screen.getByText('Sem reservas nos últimos 30 dias.')).toBeInTheDocument();
  });

  it('ligacao_de_reserva_com_copiar_e_Abrir_so_com_ligacao', async () => {
    await montar();
    await abrir('Estatísticas', 'Link de reserva directa');
    expect(screen.getByText(LINK)).toBeInTheDocument();
    const abrirLink = screen.getByRole('link', { name: 'Abrir' });
    expect(abrirLink).toHaveAttribute('href', LINK);
    expect(abrirLink).toHaveAttribute('target', '_blank');
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    expect(writeText).toHaveBeenCalledWith(LINK);
    cleanup();
    getBookingLink.mockResolvedValue('');
    await montar();
    await abrir('Estatísticas', 'Visitas ao perfil');
    expect(screen.queryByText('Link de reserva directa')).not.toBeInTheDocument();
  });

  it('a_ligacao_pode_vir_como_texto_simples', async () => {
    getBookingLink.mockResolvedValue('https://saldesk.cv/book/outro');
    await montar();
    await abrir('Estatísticas', 'Link de reserva directa');
    expect(screen.getByText('https://saldesk.cv/book/outro')).toBeInTheDocument();
  });
});

/* ───────────────────────── design system: estrutura, Codigo QR e Widget ───────────────────────── */

const HEX = /#[0-9A-Fa-f]{3,8}(?![0-9A-Za-z])/;
const NOMEADAS = /(?:^|[\s"'])(?:[a-z-]+:)?(?:text|bg|border|fill|ring)-(?:green|yellow|blue|red|amber)-\d/;
/* so os atributos class: as cores escolhidas (style, value, texto) sao dados funcionais */
const classes = (root) => [...root.querySelectorAll('[class]')].map(e => e.getAttribute('class')).join(' ');
const semCoresForaDosTokens = (html) => {
  expect(html).not.toMatch(HEX);
  expect(html).not.toMatch(NOMEADAS);
  expect(html.replace(/text-error ml-0[.]5/g, '').replace(/hover:text-error/g, '')).not.toMatch(/(?:text|bg|border)-error/);
  expect(html).not.toMatch(/bg-red-/);
};

describe('Marketing: design system (estrutura, QR e Widget)', () => {
  it('separadores_sao_Tabs_sem_icones', async () => {
    await montar();
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'QR Code' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Widget' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('tab', { name: 'Indicações' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Estatísticas' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'QR Code' }).querySelector('svg')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Widget' }));
    expect(screen.getByRole('tab', { name: 'Widget' })).toHaveAttribute('aria-selected', 'true');
  });

  it('as_amostras_de_cor_do_QR_tem_nome_e_aria_pressed', async () => {
    await montar();
    expect(screen.getByRole('button', { name: 'Cor #0D5470', pressed: true })).toBeInTheDocument();
    const outra = screen.getByRole('button', { name: 'Cor #062A38', pressed: false });
    fireEvent.click(outra);
    expect(screen.getByRole('button', { name: 'Cor #062A38', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cor #0D5470', pressed: false })).toBeInTheDocument();
  });

  it('os_campos_do_QR_tem_nome_acessivel', async () => {
    restaurante();
    await montar();
    expect(await screen.findByLabelText('QR Code para')).toBeInTheDocument();
    expect(screen.getByLabelText('Cor personalizada')).toHaveAttribute('type', 'color');
    expect(screen.getByLabelText('Tamanho do QR code')).toHaveAttribute('type', 'range');
  });

  it('o_widget_tem_Codigo_Preview_com_aria_pressed', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    expect(screen.getByRole('button', { name: 'Código', pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('button', { name: 'Preview', pressed: true })).toBeInTheDocument();
  });

  it('o_botao_Copiar_e_type_button_e_copiado_usa_o_token_de_sucesso', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    const b = screen.getByRole('button', { name: 'Copiar' });
    expect(b).toHaveAttribute('type', 'button');
    expect(b.className).toContain('bg-ocean-50');
    fireEvent.click(b);
    const copiado = await screen.findByRole('button', { name: 'Copiado' });
    expect(copiado.className).toContain('var(--success-light)');
    expect(copiado.className).toContain('var(--success)');
  });

  it('o_cartao_KPI_e_MareStat', async () => {
    await montar();
    await abrir('Estatísticas', 'Visitas ao perfil');
    const art = screen.getByText('Visitas ao perfil').closest('article');
    expect(art.className).toContain('border-mare-card');
    expect(art.className).toContain('rounded-[18px]');
  });

  it('sem_hexadecimais_cores_nomeadas_ou_text_error_em_classes_nos_separadores_QR_e_Widget', async () => {
    const { container } = await montar();
    let html = classes(container);
    await abrir('Widget', 'Código HTML');
    html += classes(container);
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    html += classes(container);
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }));
    await screen.findByRole('button', { name: 'Copiado' });
    html += classes(container);
    semCoresForaDosTokens(html);
  });
});

/* ───────────────────────── design system: Indicacoes e Estatisticas ───────────────────────── */

const ehCard = (el) => { const c = el.closest('section'); return !!c && c.className.includes('border-mare-card') && c.className.includes('rounded-[18px]'); };

describe('Marketing: design system (Indicações e Estatísticas)', () => {
  it('a_tabela_de_indicacoes_e_Table_com_as_tres_colunas', async () => {
    await montar();
    await abrir('Indicações', 'O seu link de indicação');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Negócio', 'Data', 'Estado']);
    expect(ehCard(screen.getByText('O seu link de indicação'))).toBe(true);
  });

  it('o_estado_da_indicacao_e_Badge_com_a_variante_certa', async () => {
    getReferrals.mockResolvedValue({
      referral_link: 'x', total: 6, convertidos: 1,
      referred: [
        { id: '1', nome: 'N', status: 'novo' }, { id: '2', nome: 'P', status: 'proposta_enviada' },
        { id: '3', nome: 'C', status: 'convertido' }, { id: '4', nome: 'D', status: 'descartado' }, { id: '5', nome: 'X', status: 'xyz' },
        { id: '6', nome: 'R', status: 'prospeccao' },
      ],
    });
    await montar();
    await abrir('Indicações', 'O seu link de indicação');
    expect(screen.getByText('Prospecção').className).toContain('bg-n-100');
    expect(screen.getByText('Novo').className).toContain('var(--info-light)');
    expect(screen.getByText('Proposta enviada').className).toContain('bg-sand-50');
    expect(screen.getByText('Convertido').className).toContain('var(--success-light)');
    expect(screen.getByText('Descartado').className).toContain('bg-n-100');
    expect(screen.getByText('xyz').className).toContain('var(--info-light)');
  });

  it('o_vazio_das_indicacoes_e_EmptyState', async () => {
    getReferrals.mockResolvedValue({ referral_link: 'x', referred: [] });
    await montar();
    await abrir('Indicações', 'O seu link de indicação');
    expect(screen.getByText('Ainda não indicou nenhum operador.')).toHaveClass('font-display');
  });

  it('os_blocos_das_estatisticas_sao_Card', async () => {
    await montar();
    await abrir('Estatísticas', 'Origem das reservas');
    expect(ehCard(screen.getByText('Origem das reservas'))).toBe(true);
    expect(ehCard(screen.getByText('Link de reserva directa'))).toBe(true);
  });

  it('sem_hexadecimais_cores_nomeadas_ou_text_error_em_classes_nos_separadores_Indicacoes_e_Estatisticas', async () => {
    /* com o aviso de erro das estatisticas tambem visivel */
    getMarketingStats.mockRejectedValue(new Error('x'));
    const { container } = await montar();
    await abrir('Indicações', 'O seu link de indicação');
    let html = classes(container);
    await abrir('Estatísticas', 'Origem das reservas');
    html += classes(container);
    semCoresForaDosTokens(html);
  });
});

/* ───────────────────────── estilo Mare ───────────────────────── */

describe('Marketing: estilo Mare', () => {
  it('mostra_o_eyebrow_da_area_Crescimento', async () => {
    await montar();
    expect(document.querySelector('[data-eyebrow]').textContent).toBe('Crescimento');
  });

  it('os_separadores_continuam_a_trocar_de_conteudo', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    expect(screen.queryByAltText('QR Code')).toBeNull();
    await abrir('Estatísticas', 'Visitas ao perfil');
    expect(screen.queryByText('Código HTML')).toBeNull();
    fireEvent.click(separador('QR Code'));
    expect(screen.getByRole('tab', { name: 'QR Code' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('button', { name: 'Gerar preview' })).toBeInTheDocument();
  });

  it('as_quatro_contagens_das_estatisticas_sao_MareStat_com_os_mesmos_valores', async () => {
    await montar();
    await abrir('Estatísticas', 'Visitas ao perfil');
    const valores = ['Visitas ao perfil', 'Cliques no link', 'Reservas via link', 'Taxa de conversão'].map(r => {
      const art = screen.getByText(r).closest('article');
      expect(art.className).toContain('border-mare-card');
      expect(art.querySelector('[data-mare-stat-tint]')).not.toBeNull();
      return art.querySelector('p.font-display').textContent;
    });
    expect(valores).toEqual(['120', '45', '9', '20%']);
  });

  it('os_blocos_das_estatisticas_sao_cartoes_Mare_com_titulo_Sora_e_numeros_em_mono', async () => {
    await montar();
    await abrir('Estatísticas', 'Origem das reservas');
    const titulo = screen.getByText('Origem das reservas');
    expect(titulo.className).toContain('font-display');
    expect(titulo.className).toContain('text-lg');
    expect(titulo.className).toContain('text-ocean-900');
    expect(ehCard(titulo)).toBe(true);
    expect(ehCard(screen.getByText('Link de reserva directa'))).toBe(true);
    /* as contagens das origens em mono */
    const contagens = [...titulo.closest('section').querySelectorAll('span.w-8.text-right')];
    expect(contagens).toHaveLength(4);
    contagens.forEach(c => {
      expect(c.className).toContain('font-mono');
      expect(c.className).toContain('tabular-nums');
    });
    const ligacao = screen.getByText(LINK);
    expect(ligacao.className).toContain('break-all');
    expect(ligacao.parentElement.className).toContain('bg-mare-head');
  });

  it('o_QR_tem_controlos_e_pre_visualizacao_em_cartoes_Mare', async () => {
    await montar();
    expect(screen.getByLabelText('Cor personalizada').closest('section').className).toContain('border-mare-card');
    expect(screen.getByAltText('QR Code').closest('section').className).toContain('border-mare-card');
    expect(screen.getByText(LINK).parentElement.className).toContain('bg-mare-head');
    expect(screen.getByRole('button', { name: 'Gerar preview' })).toBeInTheDocument();
  });

  it('o_widget_tem_o_codigo_num_cartao_Mare_que_quebra_linhas_e_mantem_o_botao_Copiar', async () => {
    await montar();
    await abrir('Widget', 'Código HTML');
    const pre = document.querySelector('pre');
    expect(pre.className).toContain('break-all');
    expect(pre.className).toContain('font-mono');
    expect(pre.parentElement.className).toContain('bg-mare-head');
    expect(pre.parentElement.className).toContain('overflow-auto');
    expect(pre.closest('section').className).toContain('border-mare-card');
    expect(screen.getByRole('button', { name: 'Copiar' })).toBeInTheDocument();
  });

  it('as_indicacoes_sao_cartoes_Mare_com_MareStat_e_a_ligacao_quebra_linhas', async () => {
    await montar();
    await abrir('Indicações', 'O seu link de indicação');
    expect(screen.getByText('Indique outro operador').closest('section').className).toContain('border-mare-card');
    const ligacao = screen.getByText('https://saldesk.cv/operadores.html?ref=demo');
    expect(ligacao.className).toContain('break-all');
    expect(ligacao.className).toContain('font-mono');
    expect(ligacao.closest('section').className).toContain('border-mare-card');
    expect(screen.getByText('Indicações enviadas').closest('article').className).toContain('border-mare-card');
    expect(screen.getByRole('table').closest('section').className).toContain('border-mare-card');
    const data = screen.getAllByRole('row')[1].querySelectorAll('td')[1].firstChild;
    expect(data.className).toContain('font-mono');
  });
});

/* ───────────────────────── niveis de titulo ───────────────────────── */

describe('Marketing: niveis de titulo', () => {
  it('os_titulos_de_seccao_de_cada_separador_sao_h2_logo_a_seguir_ao_h1', async () => {
    await montar();
    expect(screen.getByRole('heading', { level: 2, name: 'Preview' })).toBeInTheDocument();
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
    await abrir('Indicações', 'O seu link de indicação');
    expect(screen.getByRole('heading', { level: 2, name: 'Indique outro operador' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /^As suas indicações/ })).toBeInTheDocument();
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
    await abrir('Estatísticas', 'Visitas ao perfil');
    for (const nome of ['Origem das reservas', 'Link de reserva directa']) {
      expect(screen.getByRole('heading', { level: 2, name: nome })).toBeInTheDocument();
    }
    expect(screen.queryByRole('heading', { name: /^Posts — / })).not.toBeInTheDocument();
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
  });
});

/* ───────────────────────── painel em ingles ───────────────────────── */

describe('Marketing em ingles', () => {
  /* dados dos testes e texto que vem do servidor */
  const DADOS = ['Mesa 1', 'Mesa 2', 'Hotel A', 'Rent B', 'Café C', 'Sal Aventura', 'Reservar em Sal Aventura'];
  beforeEach(() => { useUiStore.setState({ lang: 'en' }); });
  afterEach(() => { cleanup(); useUiStore.setState({ lang: 'pt' }); });

  async function montarEn() {
    const r = render(<Marketing />);
    await screen.findByAltText('QR code');
    return r;
  }

  it('o_separador_do_QR_code_segue_a_lingua_do_painel', async () => {
    restaurante();
    await montarEn();
    expect(screen.getByText('Promotion tools and content planner')).toBeInTheDocument();
    ['QR code', 'Widget', 'Referrals', 'Statistics'].forEach(r => expect(separador(r)).toBeInTheDocument());
    expect([...(await screen.findByLabelText('QR code for')).options].map(o => o.textContent)).toEqual(['Public profile — booking link', 'Mesa 1', 'Mesa 2']);
    expect(screen.getAllByText('Colour').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Colour #0D5470' })).toBeInTheDocument();
    expect(screen.getByLabelText('Custom colour')).toBeInTheDocument();
    expect(screen.getByText('Size — 300px')).toBeInTheDocument();
    expect(screen.getByLabelText('QR code size')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate preview' })).toBeInTheDocument();
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
    expect(chavesCruas(['marketingPage', 'nav'])).toEqual([]);
  });

  it('o_QR_continua_a_pedir_os_mesmos_parametros_gravados', async () => {
    restaurante();
    await montarEn();
    expect(ultimaChamadaQr()).toEqual({ size: '300', color: '0D5470' });
    fireEvent.change(await screen.findByLabelText('QR code for'), { target: { value: 'u2' } });
    await waitFor(() => expect(ultimaChamadaQr()).toEqual({ size: '300', color: '0D5470', unitId: 'u2' }));
  });

  it('o_QR_que_falha_avisa_em_ingles', async () => {
    getQrCode.mockRejectedValue(new Error('x'));
    render(<Marketing />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not generate the QR code.');
  });

  it('o_widget_traduz_so_as_explicacoes_e_o_codigo_fica_igual', async () => {
    await montarEn();
    await abrir('Widget', 'HTML code');
    expect(document.querySelector('pre').textContent).toBe(WIDGET_SERVIDOR);
    expect(screen.getByRole('button', { name: 'Code' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Paste this code into your website HTML where you want the form to appear.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings > Public profile' })).toHaveAttribute('href', '/definicoes?tab=perfil');
    expect(document.body.textContent).toContain('The widget colour is the one from your public page. Set it in Settings > Public profile.');
    expect(screen.getByText(/^Payment with a Cape Verdean card \(SISP\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByTitle('Widget preview')).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
  });

  it('sem_codigo_do_widget_mostra_o_aviso_em_ingles', async () => {
    getWidgetCode.mockRejectedValue(new Error('x'));
    await montarEn();
    await abrir('Widget', 'HTML code');
    expect(screen.getByText('Could not generate the widget code. Reload the page and try again.')).toBeInTheDocument();
  });

  it('as_indicacoes_em_ingles_com_estados_gravados_e_datas_do_ingles', async () => {
    await montarEn();
    await abrir('Referrals', 'Your referral link');
    expect(screen.getByText('Refer another operator')).toBeInTheDocument();
    expect(valorKpi('Referrals sent')).toBe('3');
    expect(screen.getAllByText('Converted')[0].closest('article').querySelector('p.font-display').textContent).toBe('1');
    expect(screen.getByText('Your referrals (3)')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Business', 'Date', 'Status']);
    const linhas = screen.getAllByRole('row').slice(1).map(r => [...r.querySelectorAll('td')].map(td => td.textContent));
    expect(linhas).toEqual([['Hotel A', '01/11/2026', 'Converted'], ['Rent B', '—', 'Contacted'], ['Café C', '—', 'xyz']]);
    expect(portuguesNoEcra(DADOS)).toEqual([]);
    cleanup();
    getReferrals.mockResolvedValue({ referral_link: 'x', total: 0, convertidos: 0, referred: [] });
    await montarEn();
    await abrir('Referrals', 'You have not referred any operator yet.');
    cleanup();
    getReferrals.mockResolvedValue({ referral_link: 'x', total: 1, convertidos: 0, referred: [{ id: 'r9', nome_negocio: 'Hotel A', status: 'prospeccao' }] });
    await montarEn();
    await abrir('Referrals', 'Prospecting');
  });

  it('as_estatisticas_em_ingles_com_as_origens', async () => {
    const { container } = await montarEn();
    await abrir('Statistics', 'Profile visits');
    expect(valorKpi('Profile visits')).toBe('120');
    expect(valorKpi('Link clicks')).toBe('45');
    expect(valorKpi('Bookings via link')).toBe('9');
    expect(valorKpi('Conversion rate')).toBe('20%');
    expect(screen.getAllByText('last 30 days')).toHaveLength(3);
    expect(screen.getByText('visits that ended in a booking')).toBeInTheDocument();
    expect(screen.queryByText(/^Posts — /)).not.toBeInTheDocument();
    expect(screen.getByText('Booking sources')).toBeInTheDocument();
    expect([...container.querySelectorAll('span.w-20')].map(s => s.textContent)).toEqual(['Direct', 'Booking', 'outro', 'Viator']);
    expect(screen.getByText('Direct booking link')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open' })).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
    cleanup();
    getMarketingStats.mockResolvedValue({ ...STATS, sources: { public: 6, admin: 5, partner: 4, conect: 3, manual: 1 } });
    const r2 = await montarEn();
    await abrir('Statistics', 'Booking sources');
    expect([...r2.container.querySelectorAll('span.w-20')].map(s => s.textContent)).toEqual(['Booking page', 'Dashboard', 'Partner', 'Conect', 'Manual']);
    cleanup();
    getMarketingStats.mockResolvedValue({ profile_views: 1 });
    await montarEn();
    await abrir('Statistics', 'Booking sources');
    expect(screen.getByText('No bookings in the last 30 days.')).toBeInTheDocument();
    cleanup();
    getMarketingStats.mockRejectedValue(new Error('x'));
    await montarEn();
    await abrir('Statistics', 'Booking sources');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the statistics.');
  });
});
