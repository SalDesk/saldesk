import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Automations from '../pages/Automations';
import {
  listAutomations, createAutomation, updateAutomation, toggleAutomation, getLogsAll,
} from '../services/automationsService';

import useUiStore from '../store/uiStore';
import useAuthStore from '../store/authStore';
import AutomationCard from '../components/automations/AutomationCard';
import AutomationForm from '../components/automations/AutomationForm';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';
vi.mock('../services/automationsService', () => ({
  listAutomations: vi.fn(), createAutomation: vi.fn(), updateAutomation: vi.fn(),
  toggleAutomation: vi.fn(), getLogsAll: vi.fn(),
}));

const HEX = /#[0-9A-Fa-f]{3,8}(?![0-9A-Za-z])/;
const NOMEADAS = /(?:^|[\s"'])(?:[a-z-]+:)?(?:text|bg|border|fill|ring)-(?:green|yellow|blue|red|amber)-\d/;

const T_EMAIL = 'Nova reserva — Email de confirmação';
const T_WHATS = 'Nova reserva — WhatsApp de boas-vindas';
const T_D7 = 'D-7 — Email de preparação';
const T_D3 = 'D-3 — Email com instruções';
const T_D1 = 'D-1 — WhatsApp de lembrete';
/* o antigo "D+1 — Pedido de avaliação" saiu: o pedido com link e enviado a partir da pagina Feedback */
const TITULOS = [T_EMAIL, T_WHATS, T_D7, T_D3, T_D1, 'D+7 — Convite para voltar', 'D+30 — Newsletter de novos tours'];

const A1 = { id: 'a1', trigger_type: 'booking_confirmed', trigger_days: null, channel: 'email', active: true, subject_pt: 'Assunto PT guardado', subject_en: 'Subject EN saved', message_pt: 'Mensagem guardada PT', message_en: 'Saved message EN' };
const A2 = { id: 'a2', trigger_type: 'days_before_checkin', trigger_days: 7, channel: 'email', active: false, subject: 'Assunto antigo', message_pt: 'Corpo D7' };
const A3 = { id: 'a3', trigger_type: 'days_before_checkin', trigger_days: '3', channel: 'email', active: true };
const A9 = { id: 'a9', trigger_type: 'outro', trigger_days: null, channel: 'sms', active: true };

let spyErr; let spyWarn;
beforeEach(() => {
  spyErr = vi.spyOn(console, 'error').mockImplementation(() => {});
  spyWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  /* a nota do pedido de avaliacao (pagina Feedback) e das actividades */
  useAuthStore.setState({ operator: { id: 'op1', operator_type: 'activity' } });
  listAutomations.mockReset().mockResolvedValue([A1, A2, A3, A9]);
  getLogsAll.mockReset().mockResolvedValue([]);
  [createAutomation, updateAutomation, toggleAutomation].forEach(f => f.mockReset());
});
afterEach(() => {
  /* ler as contagens ANTES de restaurar os espioes */
  const erros = spyErr.mock.calls.map(c => String(c[0]).slice(0, 200));
  const avisos = spyWarn.mock.calls.map(c => String(c[0]).slice(0, 200));
  cleanup();
  vi.restoreAllMocks();
  expect(erros).toEqual([]);
  expect(avisos).toEqual([]);
});

async function montar() {
  const r = render(<Automations />);
  await screen.findByText(T_EMAIL);
  return r;
}
/* o p do titulo fica dentro do bloco de texto, dentro do cabecalho clicavel */
const cabecalho = (titulo) => screen.getByText(titulo).parentElement.parentElement;
const abrir = (titulo) => fireEvent.click(cabecalho(titulo));
const interruptor = (titulo) => cabecalho(titulo).querySelector('button');
const esbatida = (titulo) => cabecalho(titulo).closest('.opacity-70') !== null;
const campo = (etiqueta, tag = 'input') => screen.getByText(etiqueta).parentElement.querySelector(tag);
const botao = (nome) => screen.getByRole('button', { name: nome });
const separador = (rotulo) => screen.getAllByText(rotulo).find(e => e.closest('button')).closest('button');

/* ───────────────────────── caracterizacao: estrutura e sequencias ───────────────────────── */

describe('Automações: lista de sequências', () => {
  it('mostra_as_sete_sequencias_e_o_subtitulo_com_as_activas', async () => {
    await montar();
    expect(screen.getByText('Automações de comunicação')).toBeInTheDocument();
    TITULOS.forEach(t => expect(screen.getByText(t)).toBeInTheDocument());
    expect(screen.queryByText('D+1 — Pedido de avaliação')).not.toBeInTheDocument();
    expect(screen.getByText('Email imediato ao cliente após confirmação')).toBeInTheDocument();
    expect(screen.getByText('7 dias antes do tour')).toBeInTheDocument();
    expect(screen.getByText('30 dias após o tour')).toBeInTheDocument();
    expect(screen.getByText('3 sequência(s) activa(s)')).toBeInTheDocument();
    expect(screen.getAllByText('Email')).toHaveLength(5);
    expect(screen.getAllByText('WhatsApp')).toHaveLength(2);
    expect(screen.getByText('Variáveis disponíveis:').parentElement.textContent).toContain('{nome_cliente} · {nome_tour} · {data} · {hora} · {guia} · {ponto_encontro} · {link_reserva}');
    const aviso = screen.getByText(/O pedido de avaliação depois do tour é enviado/);
    expect(within(aviso).getByRole('link', { name: 'Feedback' })).toHaveAttribute('href', '/feedback');
  });

  it('noutros tipos de operador nao mostra a nota nem o link para a pagina Feedback (so existe para actividades)', async () => {
    useAuthStore.setState({ operator: { id: 'op1', operator_type: 'hotel' } });
    await montar();
    expect(screen.getByText('Variáveis disponíveis:')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Feedback' })).not.toBeInTheDocument();
    expect(screen.queryByText(/pedido de avaliação depois do tour/)).not.toBeInTheDocument();
  });

  it('encontra_a_automacao_por_tipo_canal_e_dias', async () => {
    await montar();
    expect(esbatida(T_EMAIL)).toBe(false);
    expect(esbatida(T_D7)).toBe(true);
    expect(esbatida(T_D3)).toBe(false);
    expect(esbatida(T_WHATS)).toBe(true);
    expect(esbatida(T_D1)).toBe(true);
  });

  it('trigger_days_em_falta_ou_zero_casa_com_a_reserva_confirmada', async () => {
    listAutomations.mockResolvedValue([{ id: 'z', trigger_type: 'booking_confirmed', trigger_days: 0, channel: 'whatsapp', active: true }]);
    await montar();
    expect(esbatida(T_WHATS)).toBe(false);
    expect(esbatida(T_EMAIL)).toBe(true);
  });

  it('sem_automacoes_todas_ficam_inactivas_e_esbatidas', async () => {
    listAutomations.mockResolvedValue([]);
    await montar();
    TITULOS.forEach(t => expect(esbatida(t)).toBe(true));
    expect(screen.getByText('0 sequência(s) activa(s)')).toBeInTheDocument();
  });

  it('listAutomations_a_falhar_avisa_sem_cartoes_e_nulo_mostra_as_sequencias', async () => {
    /* sem a lista, os interruptores apareceriam desligados e criariam automacoes repetidas */
    listAutomations.mockRejectedValue(new Error('x'));
    render(<Automations />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar as automações.');
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
    expect(screen.queryByText(T_EMAIL)).not.toBeInTheDocument();
    expect(screen.getByText('0 sequência(s) activa(s)')).toBeInTheDocument();
    cleanup();
    listAutomations.mockResolvedValue(null);
    await montar();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    TITULOS.forEach(t => expect(screen.getByText(t)).toBeInTheDocument());
    expect(screen.getByText('0 sequência(s) activa(s)')).toBeInTheDocument();
  });

  it('em_carga_mostra_o_spinner_e_nao_as_sequencias', () => {
    listAutomations.mockReturnValue(new Promise(() => {}));
    const { container } = render(<Automations />);
    expect(screen.getByText('Automações de comunicação')).toBeInTheDocument();
    expect(container.querySelector('.animate-spin')).toBeInTheDocument();
    expect(screen.queryByText(T_EMAIL)).not.toBeInTheDocument();
  });
});

describe('Automações: cartão de sequência', () => {
  it('abrir_mostra_assunto_e_mensagem_PT_lidos_da_automacao_ou_dos_valores_por_omissao', async () => {
    await montar();
    abrir(T_EMAIL);
    expect(screen.getByText('Assunto PT guardado')).toBeInTheDocument();
    expect(screen.getByText('Mensagem guardada PT')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar template' })).toBeInTheDocument();
    abrir(T_EMAIL);
    expect(screen.queryByText('Mensagem guardada PT')).not.toBeInTheDocument();
    abrir(T_D7);
    expect(screen.getByText('Assunto antigo')).toBeInTheDocument();
    abrir(T_D7);
    abrir(T_WHATS);
    expect(screen.getByText(/^Olá \{nome_cliente\}! Confirmamos a sua reserva/)).toBeInTheDocument();
    expect(screen.queryByText('Assunto PT')).not.toBeInTheDocument();
    abrir(T_WHATS);
    abrir(T_D3);
    expect(screen.getByText('Instruções finais para o seu tour — {nome_tour}')).toBeInTheDocument();
  });

  it('activar_sem_automacao_chama_createAutomation_com_os_valores_por_omissao_e_active_true', async () => {
    createAutomation.mockResolvedValue({ id: 'n1', trigger_type: 'booking_confirmed', trigger_days: null, channel: 'whatsapp', active: true });
    await montar();
    fireEvent.click(interruptor(T_WHATS));
    await waitFor(() => expect(createAutomation).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Boas-vindas WhatsApp', trigger_type: 'booking_confirmed', trigger_days: null, channel: 'whatsapp',
      subject: '', subject_pt: '', subject_en: '', active: true,
      message_pt: expect.stringContaining('Olá {nome_cliente}! Confirmamos'), message_en: expect.stringContaining('Hello {nome_cliente}!'),
    })));
    await waitFor(() => expect(esbatida(T_WHATS)).toBe(false));
    expect(screen.getByText('4 sequência(s) activa(s)')).toBeInTheDocument();
    expect(screen.queryByText(/Confirmamos a sua reserva/)).not.toBeInTheDocument();
  });

  it('activar_e_desactivar_com_automacao_chama_toggleAutomation_com_o_estado_invertido', async () => {
    toggleAutomation.mockImplementation(async (id, active) => (id === 'a2' ? { ...A2, active } : { ...A1, active }));
    await montar();
    fireEvent.click(interruptor(T_D7));
    await waitFor(() => expect(toggleAutomation).toHaveBeenCalledWith('a2', true));
    await waitFor(() => expect(esbatida(T_D7)).toBe(false));
    fireEvent.click(interruptor(T_EMAIL));
    await waitFor(() => expect(toggleAutomation).toHaveBeenLastCalledWith('a1', false));
    await waitFor(() => expect(esbatida(T_EMAIL)).toBe(true));
  });

  it('falha_ao_alternar_deixa_o_estado_e_mostra_o_erro_do_servidor_no_cartao', async () => {
    toggleAutomation.mockRejectedValue(Object.assign(new Error('x'), { response: { data: { error: 'Sem permissão' } } }));
    await montar();
    fireEvent.click(interruptor(T_D7));
    const cartaoD7 = cabecalho(T_D7).parentElement;
    expect(await within(cartaoD7).findByRole('alert')).toHaveTextContent('Sem permissão');
    expect(esbatida(T_D7)).toBe(true);
    await waitFor(() => expect(interruptor(T_D7)).not.toBeDisabled());
  });

  it('editar_template_mostra_variaveis_assuntos_e_mensagens', async () => {
    await montar();
    abrir(T_EMAIL);
    fireEvent.click(botao('Editar template'));
    expect(screen.getByText('Variáveis — clique para inserir no campo onde está a escrever')).toBeInTheDocument();
    ['{nome_cliente}', '{nome_tour}', '{data}', '{hora}', '{guia}', '{ponto_encontro}', '{link_reserva}'].forEach(v => {
      expect(screen.getByRole('button', { name: v })).toBeInTheDocument();
    });
    expect(campo('Assunto PT')).toHaveValue('Assunto PT guardado');
    expect(campo('Assunto EN')).toHaveValue('Subject EN saved');
    expect(campo('Mensagem PT', 'textarea')).toHaveValue('Mensagem guardada PT');
    expect(campo('Mensagem EN', 'textarea')).toHaveValue('Saved message EN');
    abrir(T_EMAIL);
    abrir(T_D1);
    fireEvent.click(botao('Editar template'));
    expect(screen.queryByText('Assunto PT')).not.toBeInTheDocument();
    expect(campo('Mensagem PT', 'textarea')).toBeInTheDocument();
  });

  it('clicar_numa_variavel_acrescenta_ao_campo_com_foco_por_omissao_o_corpo_PT', async () => {
    await montar();
    abrir(T_EMAIL);
    fireEvent.click(botao('Editar template'));
    fireEvent.click(botao('{data}'));
    expect(campo('Mensagem PT', 'textarea')).toHaveValue('Mensagem guardada PT{data}');
    expect(campo('Mensagem EN', 'textarea')).toHaveValue('Saved message EN');
    fireEvent.focus(campo('Assunto PT'));
    fireEvent.click(botao('{link_reserva}'));
    expect(campo('Assunto PT')).toHaveValue('Assunto PT guardado{link_reserva}');
    expect(campo('Mensagem PT', 'textarea')).toHaveValue('Mensagem guardada PT{data}');
  });

  it('guardar_sem_automacao_chama_createAutomation_com_campos_pt_en_e_active_true', async () => {
    listAutomations.mockResolvedValue([]);
    createAutomation.mockResolvedValue({ id: 'n1', trigger_type: 'booking_confirmed', trigger_days: null, channel: 'email', active: true, subject_pt: 'S PT', subject_en: 'Subject default', message_pt: 'M PT', message_en: 'M EN' });
    await montar();
    abrir(T_EMAIL);
    fireEvent.click(botao('Editar template'));
    fireEvent.change(campo('Assunto PT'), { target: { value: 'S PT' } });
    fireEvent.change(campo('Mensagem PT', 'textarea'), { target: { value: 'M PT' } });
    fireEvent.change(campo('Mensagem EN', 'textarea'), { target: { value: 'M EN' } });
    fireEvent.click(botao('Guardar template'));
    await waitFor(() => expect(createAutomation).toHaveBeenCalledWith({
      name: 'Confirmação de reserva', trigger_type: 'booking_confirmed', trigger_days: null, channel: 'email',
      subject: 'S PT', subject_pt: 'S PT', subject_en: 'Your booking is confirmed — {nome_tour}',
      message_pt: 'M PT', message_en: 'M EN', active: true,
    }));
    expect(await screen.findByRole('button', { name: 'Editar template' })).toBeInTheDocument();
    expect(screen.getByText('S PT')).toBeInTheDocument();
    expect(screen.getByText('1 sequência(s) activa(s)')).toBeInTheDocument();
  });

  it('guardar_com_automacao_chama_updateAutomation_com_o_id_e_active_mantido', async () => {
    updateAutomation.mockImplementation(async (id, dados) => ({ ...A2, ...dados }));
    await montar();
    abrir(T_D7);
    fireEvent.click(botao('Editar template'));
    expect(campo('Assunto PT')).toHaveValue('Assunto antigo');
    fireEvent.change(campo('Assunto EN'), { target: { value: 'New EN' } });
    fireEvent.click(botao('Guardar template'));
    await waitFor(() => expect(updateAutomation).toHaveBeenCalledWith('a2', {
      name: 'Lembrete 7 dias', trigger_type: 'days_before_checkin', trigger_days: 7, channel: 'email',
      subject: 'Assunto antigo', subject_pt: 'Assunto antigo', subject_en: 'New EN',
      message_pt: 'Corpo D7', message_en: expect.stringContaining('Hello {nome_cliente}'), active: false,
    }));
    expect(await screen.findByRole('button', { name: 'Editar template' })).toBeInTheDocument();
    expect(esbatida(T_D7)).toBe(true);
  });

  it('cancelar_fecha_a_edicao_sem_guardar_e_mantem_o_rascunho', async () => {
    await montar();
    abrir(T_EMAIL);
    fireEvent.click(botao('Editar template'));
    fireEvent.change(campo('Mensagem PT', 'textarea'), { target: { value: 'Rascunho' } });
    fireEvent.click(botao('Cancelar'));
    expect(updateAutomation).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Editar template' })).toBeInTheDocument();
    expect(screen.getByText('Rascunho')).toBeInTheDocument();
  });
});

describe('Automações: pre-visualizacao', () => {
  it('preview_substitui_as_variaveis_pelos_dados_de_exemplo_em_PT_e_EN', async () => {
    listAutomations.mockResolvedValue([]);
    const { container } = await montar();
    abrir(T_EMAIL);
    fireEvent.click(botao('Preview'));
    /* sem operador na sessao, o cabecalho do email diz SalDesk */
    expect(screen.getByText('SalDesk')).toBeInTheDocument();
    expect(screen.getByText('Assunto: A sua reserva foi confirmada — Kitesurf Lesson')).toBeInTheDocument();
    const corpo = container.querySelector('pre').textContent;
    expect(corpo).toContain('Olá Maria Santos,');
    expect(corpo).toContain('Kitesurf Lesson em 15/06/2026 às 09:00');
    expect(corpo).toContain('Encontro ou recolha: Praia de Santa Maria, Sal');
    expect(corpo).toContain('Guia: João Silva');
    expect(corpo).not.toMatch(/\{[a-z_]+\}/);
    expect(screen.getByText('Preview com dados de exemplo. Variáveis substituídas no envio real.')).toBeInTheDocument();
    fireEvent.click(botao('EN'));
    expect(screen.getByText('Assunto: Your booking is confirmed — Kitesurf Lesson')).toBeInTheDocument();
    expect(container.querySelector('pre').textContent).toContain('Hello Maria Santos,');
    fireEvent.click(botao('Ocultar'));
    expect(container.querySelector('pre')).toBeNull();
  });

  it('preview_do_WhatsApp_nao_tem_assunto_e_mostra_a_hora', async () => {
    listAutomations.mockResolvedValue([]);
    const { container } = await montar();
    abrir(T_D1);
    fireEvent.click(botao('Preview'));
    expect(screen.getByText('WhatsApp Preview')).toBeInTheDocument();
    expect(screen.getByText('09:00')).toBeInTheDocument();
    expect(screen.getByText('Preview com dados de exemplo.')).toBeInTheDocument();
    expect(screen.queryByText(/^Assunto:/)).not.toBeInTheDocument();
    expect(container.querySelector('pre').textContent).toContain('Olá Maria Santos! Lembrete: o seu tour *Kitesurf Lesson* é amanhã em 15/06/2026 às 09:00.');
  });

  it('na_edicao_Ver_preview_alterna_e_corpo_vazio_mostra_sem_conteudo', async () => {
    const { container } = await montar();
    abrir(T_EMAIL);
    fireEvent.click(botao('Editar template'));
    fireEvent.change(campo('Mensagem PT', 'textarea'), { target: { value: '' } });
    fireEvent.click(screen.getByText('Ver preview').closest('button'));
    expect(container.querySelector('pre').textContent).toBe('(sem conteúdo)');
    fireEvent.click(screen.getByText('Ocultar preview').closest('button'));
    expect(container.querySelector('pre')).toBeNull();
  });
});

describe('Automações: separadores', () => {
  it('o_separador_Historico_mostra_o_historico_e_voltar_as_sequencias', async () => {
    await montar();
    fireEvent.click(separador('Histórico de envios'));
    expect(await screen.findByText('Sem histórico de envios.')).toBeInTheDocument();
    expect(screen.queryByText(T_EMAIL)).not.toBeInTheDocument();
    fireEvent.click(separador('Sequências'));
    expect(screen.getByText(T_EMAIL)).toBeInTheDocument();
  });
});

/* ───────────────────────── design system: estrutura e sequencias ───────────────────────── */

describe('Automações: design system (estrutura e sequências)', () => {
  it('separadores_sao_Tabs', async () => {
    await montar();
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Sequências' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Histórico de envios' })).toHaveAttribute('aria-selected', 'false');
  });

  it('o_cabecalho_da_sequencia_tem_aria_expanded_abre_com_Enter_e_Espaco_e_o_interruptor_nao_o_alterna', async () => {
    await montar();
    const cab = cabecalho(T_EMAIL);
    expect(cab).toHaveAttribute('role', 'button');
    expect(cab).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(cab, { key: 'Enter' });
    expect(cab).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(cab, { key: ' ' });
    expect(cab).toHaveAttribute('aria-expanded', 'false');
    fireEvent.keyDown(interruptor(T_EMAIL), { key: 'Enter' });
    expect(cab).toHaveAttribute('aria-expanded', 'false');
  });

  it('o_interruptor_tem_nome_com_o_titulo_e_aria_pressed', async () => {
    await montar();
    expect(screen.getByRole('button', { name: `Desactivar ${T_EMAIL}`, pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Activar ${T_D7}`, pressed: false })).toBeInTheDocument();
  });

  it('os_botoes_PT_e_EN_da_pre_visualizacao_tem_aria_pressed', async () => {
    await montar();
    abrir(T_EMAIL);
    fireEvent.click(botao('Preview'));
    expect(screen.getByRole('button', { name: 'PT', pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    expect(screen.getByRole('button', { name: 'EN', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PT', pressed: false })).toBeInTheDocument();
  });

  it('os_campos_do_editor_tem_nome_acessivel', async () => {
    await montar();
    abrir(T_EMAIL);
    fireEvent.click(botao('Editar template'));
    ['Assunto PT', 'Assunto EN', 'Mensagem PT', 'Mensagem EN'].forEach(e => expect(screen.getByLabelText(e)).toBeInTheDocument());
  });

  it('sem_hexadecimais_cores_nomeadas_ou_text_error_com_todas_as_sequencias_em_leitura_edicao_e_preview', async () => {
    const { container } = await montar();
    let html = container.innerHTML;
    abrir(T_EMAIL);
    html += container.innerHTML;
    fireEvent.click(botao('Editar template'));
    fireEvent.click(screen.getByText('Ver preview').closest('button'));
    html += container.innerHTML;
    abrir(T_EMAIL);
    abrir(T_D1);
    fireEvent.click(botao('Preview'));
    html += container.innerHTML;
    expect(html).not.toMatch(HEX);
    expect(html).not.toMatch(NOMEADAS);
    expect(html.replace(/text-error ml-0[.]5/g, '')).not.toMatch(/(?:text|bg|border)-error/);
  });
});

/* ───────────────────────── caracterizacao: historico de envios ───────────────────────── */

const fmtData = (d) => new Date(d).toLocaleDateString('pt-PT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
/* o servidor devolve as linhas ja planas: { id, sent_at, channel, status, error_message, automation_name, customer_name } */
const LOGS = [
  { id: 'l1', sent_at: '2026-11-05T10:30:00Z', automation_name: 'Lembrete 7 dias', customer_name: 'Maria', channel: 'email', status: 'sent', error_message: null },
  { id: 'l2', sent_at: '2026-11-04T08:00:00Z', automation_name: 'Instruções D-3', customer_name: 'João', channel: 'whatsapp', status: 'failed', error_message: 'Número inválido' },
  /* campos antigos (created_at, automation.name, recipient_name) ja nao se leem */
  { id: 'l3', created_at: '2026-11-03T08:00:00Z', automation: { name: 'Via objecto' }, recipient_name: 'Antigo', channel: 'email', status: 'pending' },
  { id: 'l4', channel: 'whatsapp', status: 'queued' },
  { id: 'l5', channel: 'email' },
];
const celulas = (tr) => [...tr.querySelectorAll('td')].map(td => td.textContent);
const linhas = () => screen.getAllByRole('row').slice(1);
async function abrirHistorico(logs = LOGS) {
  getLogsAll.mockResolvedValue(logs);
  const r = await montar();
  fireEvent.click(separador('Histórico de envios'));
  await waitFor(() => expect(getLogsAll).toHaveBeenCalled());
  return r;
}

describe('Automações: histórico', () => {
  it('lista_data_automacao_cliente_canal_e_estado_com_alternativas_e_travessoes', async () => {
    await abrirHistorico();
    await screen.findByText('Lembrete 7 dias');
    const r = linhas();
    expect(r).toHaveLength(5);
    expect(celulas(r[0]).map(t => t.replace(/\s/g, ' '))).toEqual([fmtData('2026-11-05T10:30:00Z').replace(/\s/g, ' '), 'Lembrete 7 dias', 'Maria', 'Email', 'Enviado']);
    expect(celulas(r[1]).slice(1)).toEqual(['Instruções D-3', 'João', 'WhatsApp', 'Falhou']);
    expect(celulas(r[2])).toEqual(['—', '—', '—', 'Email', 'pending']);
    expect(celulas(r[3])).toEqual(['—', '—', '—', 'WhatsApp', 'queued']);
    expect(celulas(r[4])).toEqual(['—', '—', '—', 'Email', '—']);
  });

  it('o_historico_so_carrega_ao_abrir_o_separador_e_uma_vez', async () => {
    await montar();
    expect(getLogsAll).not.toHaveBeenCalled();
    fireEvent.click(separador('Histórico de envios'));
    await screen.findByText('Sem histórico de envios.');
    fireEvent.click(separador('Sequências'));
    fireEvent.click(separador('Histórico de envios'));
    expect(getLogsAll).toHaveBeenCalledTimes(1);
  });

  it('mostra_no_maximo_100_linhas_e_o_aviso_com_o_total', async () => {
    const muitos = Array.from({ length: 120 }, (_, i) => ({ id: `m${i}`, channel: 'email', status: 'sent', customer_name: `C${i}` }));
    await abrirHistorico(muitos);
    await screen.findByText('C0');
    expect(linhas()).toHaveLength(100);
    expect(screen.getByText('A mostrar 100 de 120 registos')).toBeInTheDocument();
    cleanup();
    getLogsAll.mockReset();
    await abrirHistorico(muitos.slice(0, 100));
    await screen.findByText('C0');
    expect(screen.queryByText(/A mostrar/)).not.toBeInTheDocument();
  });

  it('sem_registos_mostra_o_vazio_com_a_descricao', async () => {
    await abrirHistorico([]);
    expect(await screen.findByText('Sem histórico de envios.')).toBeInTheDocument();
    expect(screen.getByText('Os envios aparecerão aqui após as primeiras automações serem disparadas.')).toBeInTheDocument();
  });

  it('em_carga_mostra_o_spinner', async () => {
    getLogsAll.mockReturnValue(new Promise(() => {}));
    const { container } = await montar();
    fireEvent.click(separador('Histórico de envios'));
    await waitFor(() => expect(container.querySelector('.animate-spin')).toBeInTheDocument());
    expect(screen.queryByText('Sem histórico de envios.')).not.toBeInTheDocument();
  });

  it('getLogsAll_a_falhar_avisa_e_nao_volta_a_tentar_e_nulo_mostra_o_vazio', async () => {
    getLogsAll.mockRejectedValue(new Error('x'));
    await montar();
    fireEvent.click(separador('Histórico de envios'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar o histórico de envios.');
    expect(screen.queryByText('Sem histórico de envios.')).not.toBeInTheDocument();
    fireEvent.click(separador('Sequências'));
    fireEvent.click(separador('Histórico de envios'));
    expect(getLogsAll).toHaveBeenCalledTimes(1);
    cleanup();
    getLogsAll.mockReset().mockResolvedValue(null);
    await montar();
    fireEvent.click(separador('Histórico de envios'));
    expect(await screen.findByText('Sem histórico de envios.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

/* ───────────────────────── design system: historico ───────────────────────── */

describe('Automações: design system (histórico)', () => {
  it('a_tabela_e_Table_com_as_cinco_colunas', async () => {
    await abrirHistorico();
    await screen.findByText('Lembrete 7 dias');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['Data', 'Automação', 'Cliente', 'Canal', 'Estado']);
  });

  it('o_estado_e_Badge_com_a_variante_certa', async () => {
    await abrirHistorico();
    await screen.findByText('Lembrete 7 dias');
    expect(screen.getByText('Enviado').className).toContain('var(--success-light)');
    expect(screen.getByText('Falhou').className).toContain('var(--error-light)');
    expect(screen.getByText('pending').className).toContain('var(--warning-light)');
    expect(screen.getByText('queued').className).toContain('bg-n-100');
  });

  it('o_vazio_e_EmptyState', async () => {
    await abrirHistorico([]);
    expect(await screen.findByText('Sem histórico de envios.')).toHaveClass('font-display');
  });

  it('sem_hexadecimais_cores_nomeadas_ou_text_error_no_historico', async () => {
    const { container } = await abrirHistorico();
    await screen.findByText('Lembrete 7 dias');
    const html = container.innerHTML;
    expect(html).not.toMatch(HEX);
    expect(html).not.toMatch(NOMEADAS);
    expect(html.replace(/text-error ml-0[.]5/g, '')).not.toMatch(/(?:text|bg|border)-error/);
  });
});

/* ───────────────────────── painel em ingles ───────────────────────── */

/* Textos escritos ao cliente (modelos por omissao, dados de exemplo): ficam em portugues em qualquer lingua do painel */
const TEXTOS_CLIENTE = ['Olá {nome_cliente}', 'A sua reserva foi confirmada', 'Confirmação de reserva', 'Maria Santos', 'João Silva', 'Praia de Santa Maria', 'Mensagem guardada', 'Assunto PT guardado'];

describe('Automações: painel em inglês', () => {
  const E_EMAIL = 'New booking — Confirmation email';
  const E_WHATS = 'New booking — Welcome WhatsApp';

  beforeEach(() => { useUiStore.setState({ lang: 'en' }); });
  afterEach(() => { cleanup(); useUiStore.setState({ lang: 'pt' }); });

  async function montarEn() {
    const r = render(<Automations />);
    await screen.findByText(E_EMAIL);
    return r;
  }

  it('mostra_as_sequencias_e_os_rotulos_em_ingles_sem_portugues_nem_chaves_cruas', async () => {
    await montarEn();
    expect(screen.getByText('Communication Automations')).toBeInTheDocument();
    expect(screen.getByText('3 active sequence(s)')).toBeInTheDocument();
    expect(screen.getByText('Available variables:').parentElement.textContent).toContain('{nome_cliente} · {nome_tour}');
    expect(screen.getByText('D+7 — Invitation to come back')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Feedback page' })).toHaveAttribute('href', '/feedback');
    expect(screen.getByText('30 days after the tour')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deactivate New booking — Confirmation email' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Activate D-7 — Preparation email' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Sequences', 'Sending history']);
    expect(portuguesNoEcra(TEXTOS_CLIENTE)).toEqual([]);
    expect(chavesCruas(['automations'])).toEqual([]);
  });

  it('o_editor_e_a_pre_visualizacao_em_ingles_mantem_os_modelos_do_cliente_em_portugues', async () => {
    await montarEn();
    fireEvent.click(screen.getByText(E_EMAIL).parentElement.parentElement);
    expect(screen.getByText('Subject PT')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit template' }));
    expect(screen.getByText('Variables — click to insert into the field you are editing')).toBeInTheDocument();
    expect(screen.getByLabelText('Message PT').value).toBe('Mensagem guardada PT');
    fireEvent.click(screen.getByRole('button', { name: 'View preview' }));
    expect(screen.getByText('Preview with sample data. Variables are replaced when the message is actually sent.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Message PT'), { target: { value: '' } });
    expect(screen.getByText('(no content)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save template' })).toBeInTheDocument();
    expect(portuguesNoEcra(TEXTOS_CLIENTE)).toEqual([]);
    expect(chavesCruas(['automations'])).toEqual([]);
  });

  it('activar_em_ingles_grava_os_mesmos_ids_e_o_mesmo_modelo_em_portugues_que_em_portugues', async () => {
    createAutomation.mockResolvedValue({ id: 'n1', trigger_type: 'booking_confirmed', trigger_days: null, channel: 'whatsapp', active: true });
    /* em portugues */
    useUiStore.setState({ lang: 'pt' });
    const pt = await montar();
    fireEvent.click(interruptor(T_WHATS));
    await waitFor(() => expect(createAutomation).toHaveBeenCalledTimes(1));
    const payloadPt = createAutomation.mock.calls[0][0];
    pt.unmount();
    createAutomation.mockClear();
    /* em ingles */
    useUiStore.setState({ lang: 'en' });
    await montarEn();
    fireEvent.click(screen.getByText(E_WHATS).parentElement.parentElement.querySelector('button'));
    await waitFor(() => expect(createAutomation).toHaveBeenCalledTimes(1));
    const payloadEn = createAutomation.mock.calls[0][0];
    expect(payloadEn).toEqual(payloadPt);
    expect(payloadEn).toMatchObject({ trigger_type: 'booking_confirmed', trigger_days: null, channel: 'whatsapp', name: 'Boas-vindas WhatsApp' });
    expect(payloadEn.message_pt).toMatch(/^Olá \{nome_cliente\}! Confirmamos a sua reserva/);
  });

  it('o_historico_em_ingles_traduz_colunas_e_estados_e_mantem_os_valores_desconhecidos', async () => {
    getLogsAll.mockResolvedValue([
      { id: 'l1', sent_at: '2026-11-05T10:30:00Z', automation_name: 'Reminder', customer_name: 'Maria', channel: 'email', status: 'sent' },
      { id: 'l2', channel: 'whatsapp', status: 'failed' },
      { id: 'l3', channel: 'email', status: 'queued' },
    ]);
    await montarEn();
    fireEvent.click(separador('Sending history'));
    await screen.findByText('Reminder');
    const cabecalhos = within(screen.getByRole('table')).getAllByRole('columnheader').map(h => h.textContent);
    expect(cabecalhos).toEqual(['Date', 'Automation', 'Customer', 'Channel', 'Status']);
    const r = linhas();
    expect(celulas(r[0])[4]).toBe('Sent');
    expect(celulas(r[1])[4]).toBe('Failed');
    expect(celulas(r[2])[4]).toBe('queued');
    /* en-GB: "05 Nov, 10:30" em vez de "05 nov., 10:30" */
    expect(celulas(r[0])[0]).toMatch(/^05 Nov/);
    expect(portuguesNoEcra(['Maria'])).toEqual([]);
  });

  it('o_vazio_do_historico_em_ingles', async () => {
    await montarEn();
    fireEvent.click(separador('Sending history'));
    await screen.findByText('No sending history.');
    expect(screen.getByText('Messages will appear here once the first automations have been triggered.')).toBeInTheDocument();
  });
});

describe('Automações: cartão e formulário em inglês', () => {
  beforeEach(() => { useUiStore.setState({ lang: 'en' }); });
  afterEach(() => { cleanup(); useUiStore.setState({ lang: 'pt' }); });

  const AUTO = { id: 'x1', name: 'Lembrete 7 dias', trigger_type: 'days_before_checkin', trigger_days: 7, channel: 'whatsapp', subject: 'Assunto guardado', active: true };

  it('o_cartao_traduz_gatilho_estado_canal_e_confirmacao_de_eliminar', () => {
    render(<AutomationCard automation={AUTO} onUpdate={() => {}} onEdit={() => {}} onDelete={() => {}} />);
    expect(screen.getByText('7 days before check-in')).toBeInTheDocument();
    expect(screen.getByText('Subject: Assunto guardado')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('WhatsApp')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Toggle automation' })).toBeInTheDocument();
    const fichasApagar = screen.getByRole('button', { name: 'Delete' }).className.split(/\s+/);
    expect(fichasApagar).toContain('text-[var(--error)]');
    expect(fichasApagar).not.toContain('text-n-500');
    expect(fichasApagar).toContain('hover:bg-[var(--error-light)]');
    expect(fichasApagar).not.toContain('hover:text-error');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText('This action cannot be undone.', { exact: false })).toBeInTheDocument();
    expect(portuguesNoEcra(['Lembrete 7 dias', 'Assunto guardado'])).toEqual([]);
    expect(chavesCruas(['automations'])).toEqual([]);
  });

  it('o_botao_de_editar_e_um_botao_so_com_icone_de_44px_e_chama_onEdit', () => {
    const onEdit = vi.fn();
    render(<AutomationCard automation={AUTO} onUpdate={() => {}} onEdit={onEdit} onDelete={() => {}} />);
    const botao = screen.getByRole('button', { name: 'Edit' });
    const fichas = botao.className.split(/\s+/);
    expect(fichas).toContain('min-h-11');
    expect(fichas).toContain('rounded-full');
    expect(fichas).toContain('text-n-500');
    expect(fichas).toContain('hover:text-ocean-700');
    expect(fichas).not.toContain('h-8');
    fireEvent.click(botao);
    expect(onEdit).toHaveBeenCalledWith(AUTO);
  });

  it('um_gatilho_desconhecido_mostra_se_tal_e_qual', () => {
    render(<AutomationCard automation={{ ...AUTO, trigger_type: 'outro' }} onUpdate={() => {}} onEdit={() => {}} onDelete={() => {}} />);
    expect(screen.getByText('outro')).toBeInTheDocument();
  });

  it('o_formulario_escolhido_em_ingles_grava_os_valores_do_gatilho_e_do_canal', () => {
    const onSave = vi.fn();
    const { container } = render(<AutomationForm onSave={onSave} onCancel={() => {}} />);
    const [gatilho, canal] = screen.getAllByRole('combobox');
    expect(within(gatilho).getAllByRole('option').map(o => o.textContent)).toEqual([
      'Booking confirmation', 'Check-in reminder', 'Thank-you after checkout', 'X days before check-in', 'X days after checkout',
    ]);
    fireEvent.change(gatilho, { target: { value: 'days_after_checkout' } });
    fireEvent.change(canal, { target: { value: 'whatsapp' } });
    expect(screen.getByText('Days after checkout')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Number of days/), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(/^Automation name/), { target: { value: 'Obrigado' } });
    fireEvent.submit(container.querySelector('form'));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: 'Obrigado', trigger_type: 'days_after_checkout', trigger_days: 3, channel: 'whatsapp' }));
    expect(screen.getByRole('button', { name: 'Create automation' })).toBeInTheDocument();
    expect(portuguesNoEcra(['Olá {{nome}}'])).toEqual([]);
    expect(chavesCruas(['automations'])).toEqual([]);
  });

  it('os_exemplos_de_mensagem_ao_cliente_do_formulario_ficam_em_portugues', () => {
    render(<AutomationForm onSave={() => {}} onCancel={() => {}} />);
    expect(screen.getByLabelText(/^Message in Portuguese/).placeholder).toMatch(/^Olá \{\{nome\}\}/);
    expect(screen.getByLabelText(/^Message in English/).placeholder).toMatch(/^Hello \{\{nome\}\}/);
    /* o exemplo do assunto e uma dica ao operador: traduz-se; os exemplos do corpo sao texto do cliente */
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'email' } });
    expect(screen.getByLabelText(/^Email subject/).placeholder).toBe('E.g. Your booking is confirmed');
  });
});

describe('Automações: formulário em português', () => {
  it('o_exemplo_do_assunto_continua_igual_em_portugues', () => {
    render(<AutomationForm onSave={() => {}} onCancel={() => {}} />);
    expect(screen.getByLabelText(/^Assunto do email/).placeholder).toBe('Ex: A sua reserva foi confirmada');
  });
});

/* ───────────────────────── estilo Mare ───────────────────────── */

describe('Automações: estilo Mare', () => {
  it('mostra_o_eyebrow_da_area_Crescimento', async () => {
    await montar();
    expect(document.querySelector('[data-eyebrow]')).toHaveTextContent('Crescimento');
  });

  it('cada_sequencia_e_um_cartao_Mare_que_continua_esbatido_quando_inactiva', async () => {
    await montar();
    for (const titulo of TITULOS) {
      const c = cabecalho(titulo).parentElement;
      expect(c.className).toContain('bg-white');
      expect(c.className).toContain('border-mare-card');
      expect(c.className).toContain('rounded-[18px]');
    }
    expect(cabecalho(T_D7).parentElement.className).toContain('opacity-70');
    expect(cabecalho(T_EMAIL).parentElement.className).not.toContain('opacity-70');
  });

  it('o_titulo_da_sequencia_e_um_cabecalho_Sora_e_o_aviso_das_variaveis_e_uma_caixa_quieta', async () => {
    await montar();
    const h = screen.getByRole('heading', { name: T_EMAIL });
    expect(h.className).toContain('font-display');
    expect(h.className).toContain('text-ocean-900');
    const aviso = screen.getByText('Variáveis disponíveis:').closest('div');
    expect(aviso.className).toContain('bg-mare-head');
    expect(aviso.className).toContain('rounded-[14px]');
  });

  it('os_separadores_continuam_a_alternar_e_o_historico_vazio_fica_num_cartao_Mare', async () => {
    await montar();
    fireEvent.click(separador('Histórico de envios'));
    const vazio = await screen.findByText('Sem histórico de envios.');
    const cartaoVazio = vazio.closest('section');
    expect(cartaoVazio.className).toContain('border-mare-card');
    fireEvent.click(separador('Sequências'));
    expect(await screen.findByText(T_EMAIL)).toBeInTheDocument();
  });

  it('o_historico_com_dados_fica_num_cartao_Mare_e_a_data_e_mono', async () => {
    getLogsAll.mockResolvedValue([{ id: 'l1', sent_at: '2026-11-05T10:30:00Z', automation_name: 'X', customer_name: 'Ana', channel: 'email', status: 'sent' }]);
    await montar();
    fireEvent.click(separador('Histórico de envios'));
    const tabela = await screen.findByRole('table');
    expect(tabela.closest('section').className).toContain('border-mare-card');
    expect(within(tabela).getByText('Ana')).toBeInTheDocument();
    const data = within(tabela).getAllByRole('row')[1].querySelectorAll('td')[0].querySelector('span');
    expect(data.className).toContain('font-mono');
    expect(data.className).toContain('tabular-nums');
  });

  it('o_interruptor_activar_desactivar_tem_area_de_toque_de_44px', async () => {
    await montar();
    const b = screen.getByRole('button', { name: `Desactivar ${T_EMAIL}` });
    /* border-2 faz o pseudo-elemento medir-se a partir da caixa de preenchimento: 32x16 + 2x6 e 2x14 = 44x44 */
    const classes = b.className.split(/\s+/);
    expect(classes).toContain('before:-inset-x-1.5');
    expect(classes).toContain('before:-inset-y-3.5');
    expect(classes).toContain('focus-visible:outline-none');
    expect(classes).toContain('focus-visible:ring-sand-500');
  });

  it('os_botoes_de_PT_EN_e_as_variaveis_tem_44px_no_telemovel_e_anel_de_foco', async () => {
    await montar();
    abrir(T_EMAIL);
    fireEvent.click(botao('Editar template'));
    const v = screen.getByRole('button', { name: /nome_cliente/ });
    expect(v.className).toContain('min-h-11');
    expect(v.className).toContain('focus-visible:ring-sand-500');
    fireEvent.click(screen.getByText('Ver preview').closest('button'));
    expect(screen.getByRole('button', { name: 'PT' }).className).toContain('min-h-11');
  });
});
