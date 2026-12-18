/* Verificacao do sistema (2026-12-17): Automacoes e Marketing no painel. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Automations from '../pages/Automations';
import Marketing from '../pages/Marketing';
import useAuthStore from '../store/authStore';
import {
  listAutomations, createAutomation, updateAutomation, toggleAutomation, getLogsAll,
} from '../services/automationsService';
import { getBookingLink, getMarketingStats, getWidgetCode, getQrCode, getReferrals } from '../services/marketingService';
import { listUnits } from '../services/unitsService';

vi.mock('../services/automationsService', () => ({
  listAutomations: vi.fn(), createAutomation: vi.fn(), updateAutomation: vi.fn(),
  toggleAutomation: vi.fn(), getLogsAll: vi.fn(),
}));
vi.mock('../services/marketingService', () => ({
  getBookingLink: vi.fn(), getMarketingStats: vi.fn(), getWidgetCode: vi.fn(), getQrCode: vi.fn(), getReferrals: vi.fn(),
}));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));

const erroServidor = (code, error) => Object.assign(new Error(error), { response: { data: { code, error } } });
const T_EMAIL = 'Nova reserva — Email de confirmação';
const cabecalho = (titulo) => screen.getByText(titulo).parentElement.parentElement;
const cartao = (titulo) => screen.getByText(titulo).closest('article');

let origCreate;
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  origCreate = URL.createObjectURL;
  URL.createObjectURL = vi.fn(() => 'blob:qr');
  useAuthStore.setState({ token: 'tok', operator: { id: 'op1', slug: 'mar-azul', name: 'Mar Azul', operator_type: 'restaurant' } });
  listAutomations.mockReset().mockResolvedValue([]);
  getLogsAll.mockReset().mockResolvedValue([]);
  [createAutomation, updateAutomation, toggleAutomation].forEach(f => f.mockReset());
  getBookingLink.mockReset().mockResolvedValue({ url: 'https://app.saldesk.cv/book/mar-azul' });
  getMarketingStats.mockReset().mockResolvedValue({ profile_views: 10, clicks: 2, bookings_direct: 1, conversion_rate: 10, sources: { public: 3, admin: 2, direct: 1, partner: 1, conect: 1 } });
  getWidgetCode.mockReset().mockResolvedValue({ html: '<iframe></iframe>' });
  getQrCode.mockReset().mockResolvedValue(new Blob(['png'], { type: 'image/png' }));
  getReferrals.mockReset().mockResolvedValue({ referral_link: 'https://saldesk.cv/operadores.html?ref=mar-azul', referred: [{ id: 'r1', nome_negocio: 'Hotel A', status: 'prospeccao' }], total: 1, convertidos: 0 });
  listUnits.mockReset().mockResolvedValue([
    { id: 'm1', name: 'Mesa 1', unit_type: 'Esplanada' },
    { id: 'p1', name: 'Cachupa', unit_type: 'menu_item' },
  ]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  URL.createObjectURL = origCreate;
  useAuthStore.setState({ token: null, operator: null });
});

const montarAutomacoes = () => render(<MemoryRouter><Automations /></MemoryRouter>);

describe('Automações', () => {
  it('erro_ao_carregar_avisa_e_nao_mostra_interruptores_que_criariam_repetidas', async () => {
    listAutomations.mockRejectedValueOnce(new Error('rede')).mockResolvedValueOnce([]);
    montarAutomacoes();
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar as automações');
    expect(screen.queryByText(T_EMAIL)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText(T_EMAIL)).toBeInTheDocument();
    expect(listAutomations).toHaveBeenCalledTimes(2);
  });

  it('erro_ao_activar_aparece_no_cartao', async () => {
    createAutomation.mockRejectedValue(erroServidor('AUTOMATION_EXISTS', 'Esta automação já existe'));
    montarAutomacoes();
    await screen.findByText(T_EMAIL);
    fireEvent.click(cabecalho(T_EMAIL).querySelector('button'));
    expect(await within(cartao(T_EMAIL)).findByRole('alert')).toHaveTextContent('Esta automação já existe');
  });

  it('erro_ao_guardar_aparece_e_a_edicao_continua_aberta', async () => {
    createAutomation.mockRejectedValue(erroServidor('TOO_LONG', 'Texto demasiado longo'));
    montarAutomacoes();
    await screen.findByText(T_EMAIL);
    fireEvent.click(cabecalho(T_EMAIL));
    fireEvent.click(screen.getByRole('button', { name: 'Editar template' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar template' }));
    expect(await within(cartao(T_EMAIL)).findByRole('alert')).toHaveTextContent('Texto demasiado longo');
    expect(screen.getByRole('button', { name: 'Guardar template' })).toBeInTheDocument();
  });

  it('o_antigo_pedido_de_avaliacao_sai_e_ha_um_aviso_para_a_pagina_Feedback', async () => {
    /* a pagina Feedback e das actividades: so ai aparece o aviso */
    useAuthStore.setState({ operator: { id: 'op1', slug: 'mar-azul', name: 'Mar Azul', operator_type: 'activity' } });
    montarAutomacoes();
    await screen.findByText(T_EMAIL);
    expect(screen.queryByText('D+1 — Pedido de avaliação')).toBeNull();
    const aviso = screen.getByText(/O pedido de avaliação depois do tour é enviado/);
    expect(within(aviso.closest('p')).getByRole('link')).toHaveAttribute('href', '/feedback');
  });

  it('os_modelos_nao_prometem_codigos_que_nao_existem_e_levam_a_pagina_do_operador', async () => {
    montarAutomacoes();
    await screen.findByText(T_EMAIL);
    fireEvent.click(cabecalho('D+7 — Convite para voltar'));
    const texto = cartao('D+7 — Convite para voltar').textContent;
    expect(texto).not.toMatch(/VOLTA10|saldesk\.cv/);
    expect(texto).toContain('{link_reserva}');
    fireEvent.click(cabecalho('D-7 — Email de preparação'));
    fireEvent.click(within(cartao('D-7 — Email de preparação')).getByRole('button', { name: 'Editar template' }));
    expect(within(cartao('D-7 — Email de preparação')).getByLabelText('Mensagem PT').value).toContain('Até breve!');
  });

  it('a_variavel_entra_no_campo_onde_se_estava_a_escrever', async () => {
    montarAutomacoes();
    await screen.findByText(T_EMAIL);
    fireEvent.click(cabecalho(T_EMAIL));
    fireEvent.click(screen.getByRole('button', { name: 'Editar template' }));
    const en = screen.getByLabelText('Mensagem EN');
    const pt = screen.getByLabelText('Mensagem PT');
    const antesPt = pt.value;
    fireEvent.focus(en);
    fireEvent.click(screen.getByRole('button', { name: '{guia}' }));
    expect(en.value.endsWith('{guia}')).toBe(true);
    expect(pt.value).toBe(antesPt);
  });

  it('a_pre_visualizacao_mostra_o_nome_do_operador_e_a_data_como_no_envio', async () => {
    montarAutomacoes();
    await screen.findByText(T_EMAIL);
    fireEvent.click(cabecalho(T_EMAIL));
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    const c = cartao(T_EMAIL);
    expect(within(c).getByText('Mar Azul')).toBeInTheDocument();
    expect(c.textContent).toContain('15/06/2026');
  });

  it('o_historico_mostra_data_automacao_e_cliente', async () => {
    getLogsAll.mockResolvedValue([{ id: 'l1', sent_at: '2026-03-01T10:00:00Z', channel: 'email', status: 'sent', automation_name: 'Lembrete 7 dias', customer_name: 'Ana Silva' }]);
    montarAutomacoes();
    await screen.findByText(T_EMAIL);
    fireEvent.click(screen.getByRole('tab', { name: 'Histórico de envios' }));
    expect(await screen.findByText('Lembrete 7 dias')).toBeInTheDocument();
    expect(screen.getByText('Ana Silva')).toBeInTheDocument();
    expect(screen.queryByText('—')).toBeNull();
  });

  it('o_historico_que_falha_avisa_em_vez_de_dizer_que_nao_ha_envios', async () => {
    getLogsAll.mockRejectedValue(new Error('rede'));
    montarAutomacoes();
    await screen.findByText(T_EMAIL);
    fireEvent.click(screen.getByRole('tab', { name: 'Histórico de envios' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar o histórico');
  });
});

describe('Marketing', () => {
  async function montar() {
    render(<Marketing />);
    await screen.findByText('Marketing');
    await waitFor(() => expect(getQrCode).toHaveBeenCalled());
    await act(async () => {});
  }

  it('o_qr_de_uma_mesa_pede_unitId_e_so_lista_mesas', async () => {
    await montar();
    const sel = screen.getByLabelText('QR Code para');
    expect([...sel.options].map(o => o.textContent)).toEqual(['Perfil público — link de reserva', 'Mesa 1']);
    fireEvent.change(sel, { target: { value: 'm1' } });
    await waitFor(() => expect(getQrCode).toHaveBeenLastCalledWith(expect.objectContaining({ unitId: 'm1' })));
    expect(getQrCode.mock.lastCall[0]).not.toHaveProperty('unit_id');
    expect(screen.getByText('https://app.saldesk.cv/book/mar-azul/mesa/m1')).toBeInTheDocument();
  });

  it('fora_dos_restaurantes_nao_ha_escolha_de_unidade', async () => {
    useAuthStore.setState({ operator: { id: 'op1', slug: 'mar-azul', name: 'Mar Azul', operator_type: 'activity' } });
    await montar();
    expect(screen.queryByLabelText('QR Code para')).toBeNull();
    expect(screen.getByText('https://app.saldesk.cv/book/mar-azul')).toBeInTheDocument();
  });

  it('o_svg_e_pedido_ao_servidor_em_svg', async () => {
    await montar();
    getQrCode.mockResolvedValueOnce(new Blob(['<svg/>'], { type: 'image/svg+xml' }));
    fireEvent.click(screen.getByRole('button', { name: 'SVG' }));
    await waitFor(() => expect(getQrCode).toHaveBeenLastCalledWith(expect.objectContaining({ format: 'svg' })));
  });

  it('o_qr_que_falha_avisa', async () => {
    getQrCode.mockRejectedValue(new Error('rede'));
    render(<Marketing />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível gerar o código QR');
  });

  it('estatisticas_que_falham_avisam_em_vez_de_mostrar_zeros', async () => {
    getMarketingStats.mockRejectedValue(new Error('rede'));
    await montar();
    fireEvent.click(screen.getByRole('tab', { name: 'Estatísticas' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar as estatísticas');
    expect(screen.queryByText(/endpoint|\/marketing\/stats/)).toBeNull();
  });

  it('as_origens_tem_nomes_traduzidos_e_o_cartao_dos_posts_saiu', async () => {
    await montar();
    fireEvent.click(screen.getByRole('tab', { name: 'Estatísticas' }));
    await screen.findByText('Página de reservas');
    for (const nome of ['Painel', 'Directa', 'Parceiro', 'Conect']) expect(screen.getByText(nome)).toBeInTheDocument();
    expect(screen.queryByText('admin')).toBeNull();
    expect(screen.queryByText(/^Posts/)).toBeNull();
    expect(screen.getByText('visitas que acabaram em reserva')).toBeInTheDocument();
  });

  it('a_indicacao_em_prospeccao_tem_nome', async () => {
    await montar();
    fireEvent.click(screen.getByRole('tab', { name: 'Indicações' }));
    expect(await screen.findByText('Prospecção')).toBeInTheDocument();
  });

  it('sem_ligacao_do_servidor_usa_o_endereco_da_app', async () => {
    getBookingLink.mockRejectedValue(new Error('rede'));
    await montar();
    fireEvent.click(screen.getByRole('tab', { name: 'Estatísticas' }));
    expect(await screen.findByText(`${window.location.origin}/book/mar-azul`)).toBeInTheDocument();
  });
});
