/* Verificacao das Avaliacoes (2026-12-17): ecra das Avaliacoes e do Feedback. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Reviews from '../pages/Reviews';
import Feedback from '../pages/Feedback';
import api from '../services/api';
import { listReservations } from '../services/reservationsService';
import useAuthStore from '../store/authStore';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));
vi.mock('../services/reservationsService', () => ({ listReservations: vi.fn() }));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const erroServidor = (status, error, code) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { error, code } } });

function dia(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
}

let errSpy;
beforeEach(() => {
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  api.get.mockReset(); api.post.mockReset(); api.put.mockReset();
  listReservations.mockReset();
});
afterEach(() => {
  cleanup();
  const erros = errSpy.mock.calls.length;
  errSpy.mockRestore();
  useAuthStore.setState({ operator: null });
  expect(erros).toBe(0);
});

/* ───────────────────────── Avaliacoes ───────────────────────── */

const AV1 = {
  id: 'a1', rating: 5, comment: 'Excelente', created_at: '2026-03-12T10:00:00Z', is_public: true, reply_text: null,
  customers: { name: 'Ana', country_code: 'CV' }, reservations: { customer_name: 'Ana Silva', units: { id: 'u1', name: 'Buggy Tour' } },
};
const AV2 = {
  id: 'a2', rating: 4, comment: 'Bom', created_at: '2026-03-11T10:00:00Z', is_public: true, reply_text: 'Obrigado pela visita',
  replied_at: '2026-03-12T10:00:00Z', customers: null, reservations: { customer_name: 'Rui Lopes', units: { id: 'u2', name: 'Mergulho' } },
};
const AV3 = {
  id: 'a3', rating: 3, comment: null, created_at: '2026-03-10T10:00:00Z', is_public: true, reply_text: null,
  customers: { name: 'Eva', country_code: 'PT' }, reservations: null,
};

function servicosReviews({ lista = [AV1, AV2, AV3], falha = false } = {}) {
  api.get.mockImplementation(async (url) => {
    if (falha) throw erroServidor(500, 'Erro interno', 'INTERNAL');
    if (url === '/reviews') return { data: { data: lista } };
    if (url === '/reviews/stats') return { data: { data: { total: lista.length, average: 4, distribution: [] } } };
    if (url === '/units') return { data: { data: [] } };
    throw new Error(`pedido inesperado: ${url}`);
  });
}
async function abreReviews() {
  render(<MemoryRouter future={FUTURE}><Reviews /></MemoryRouter>);
  await screen.findByText(/no total/);
}

describe('Avaliações (painel)', () => {
  it('depois_de_responder_o_cartao_mantem_cliente_e_servico', async () => {
    servicosReviews();
    api.put.mockResolvedValue({ data: { data: { id: 'a1', reply_text: 'Obrigado!', replied_at: '2026-03-13T10:00:00Z' } } });
    await abreReviews();
    fireEvent.click(screen.getAllByRole('button', { name: 'Responder' })[0]);
    const dialogo = await screen.findByRole('dialog');
    fireEvent.change(within(dialogo).getByRole('textbox'), { target: { value: 'Obrigado!' } });
    fireEvent.submit(dialogo.querySelector('form'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Obrigado!')).toBeInTheDocument();
    expect(screen.getByText('Ana · CV')).toBeInTheDocument();
    expect(screen.getAllByText('Buggy Tour').length).toBeGreaterThan(0);
  });

  it('erro_ao_responder_aparece_no_modal_que_fica_aberto', async () => {
    servicosReviews();
    api.put.mockRejectedValue(erroServidor(400, 'Resposta demasiado longa (máximo 1000 caracteres)', 'TOO_LONG'));
    await abreReviews();
    fireEvent.click(screen.getAllByRole('button', { name: 'Responder' })[0]);
    const dialogo = await screen.findByRole('dialog');
    fireEvent.change(within(dialogo).getByRole('textbox'), { target: { value: 'Olá' } });
    fireEvent.submit(dialogo.querySelector('form'));
    expect(await within(dialogo).findByRole('alert')).toHaveTextContent('Resposta demasiado longa');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a_resposta_tem_limite_de_1000_caracteres', async () => {
    servicosReviews();
    await abreReviews();
    fireEvent.click(screen.getAllByRole('button', { name: 'Responder' })[0]);
    expect(within(await screen.findByRole('dialog')).getByRole('textbox')).toHaveAttribute('maxLength', '1000');
  });

  it('erro_ao_carregar_avisa_e_tentar_de_novo_volta_a_pedir', async () => {
    servicosReviews({ falha: true });
    render(<MemoryRouter future={FUTURE}><Reviews /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar as avaliações');
    servicosReviews();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('Excelente')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a_resposta_publicada_pode_ser_corrigida', async () => {
    servicosReviews();
    api.put.mockResolvedValue({ data: { data: { id: 'a2', reply_text: 'Obrigado pela visita, volte sempre', replied_at: '2026-03-14T10:00:00Z' } } });
    await abreReviews();
    fireEvent.click(screen.getByRole('button', { name: 'Editar resposta' }));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByText('Editar resposta')).toBeInTheDocument();
    const caixa = within(dialogo).getByRole('textbox');
    expect(caixa.value).toBe('Obrigado pela visita');
    fireEvent.change(caixa, { target: { value: 'Obrigado pela visita, volte sempre' } });
    fireEvent.submit(dialogo.querySelector('form'));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/reviews/a2/reply', { reply_text: 'Obrigado pela visita, volte sempre' }));
    expect(await screen.findByText('Obrigado pela visita, volte sempre')).toBeInTheDocument();
  });

  it('cliente_sem_ficha_mostra_o_nome_da_reserva_e_a_pesquisa_encontra_o', async () => {
    servicosReviews();
    await abreReviews();
    expect(screen.getByText('Rui Lopes')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Pesquisar...'), { target: { value: 'rui' } });
    expect(screen.getByText('1 resultado(s)')).toBeInTheDocument();
    expect(screen.getByText('Bom')).toBeInTheDocument();
  });

  it('sem_nome_nenhum_aparece_cliente_anonimo_com_acento', async () => {
    servicosReviews({ lista: [{ ...AV3, customers: null }] });
    await abreReviews();
    expect(screen.getByText('Cliente anónimo')).toBeInTheDocument();
  });

  it('o_numero_sem_resposta_e_o_filtro_mostram_as_mesmas_avaliacoes', async () => {
    servicosReviews();
    await abreReviews();
    expect(screen.getByText('3 no total · 1 sem resposta')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ver agora' }));
    expect(screen.getByText('1 resultado(s)')).toBeInTheDocument();
  });
});

/* ───────────────────────── Feedback ───────────────────────── */

function reserva(id, over) {
  return {
    id, unit_id: 'u1', units: { name: 'Buggy Tour' }, customer_name: `Cliente ${id}`, customer_email: `${id}@exemplo.cv`,
    status: 'confirmed', source: 'public', check_in: dia(-2), check_out: dia(-2), ...over,
  };
}
const RESERVAS = [
  reserva('f1'),
  reserva('f2', { status: 'checked_out', check_out: dia(-4) }),
  reserva('f3', { status: 'checked_in', check_out: dia(-1) }),
  reserva('x-cancelada', { status: 'cancelled' }),
  reserva('x-pendente', { status: 'pending' }),
  reserva('x-hoje', { check_in: dia(0), check_out: dia(0) }),
  reserva('x-parceiro', { source: 'partner' }),
  reserva('f4', { customer_email: '', check_out: dia(-6) }),
];

function servicosFeedback({ template = null, templateFalha = false, pedidos = [], avaliacoes = [] } = {}) {
  api.get.mockImplementation(async (url) => {
    if (url === '/reviews') return { data: { data: avaliacoes } };
    if (url === '/reviews/requests') return { data: { data: pedidos } };
    if (url === '/reviews/template') {
      if (templateFalha) throw erroServidor(500, 'Erro interno', 'INTERNAL');
      return { data: { data: template } };
    }
    if (url === '/reviews/settings') return { data: { data: { review_auto_request: true } } };
    throw new Error(`pedido inesperado: ${url}`);
  });
}
async function abreFeedback() {
  render(<MemoryRouter future={FUTURE}><Feedback /></MemoryRouter>);
  await screen.findByText('Tours realizados');
  await waitFor(() => expect(document.querySelector('.animate-spin')).toBeNull());
}
const kpi = (rotulo) => screen.getByText(rotulo).closest('article').querySelector('p.font-display').textContent;
const linhas = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const linhaDe = (nome) => linhas().find((l) => within(l).queryByText(nome));

describe('Feedback (painel)', () => {
  it('conta_as_reservas_terminadas_e_nao_so_as_com_checkout_marcado', async () => {
    listReservations.mockResolvedValue(RESERVAS);
    servicosFeedback({ avaliacoes: [{ id: 'v1', reservation_id: 'f2', rating: 5 }] });
    await abreFeedback();
    expect(listReservations).toHaveBeenCalledWith({ stay_to: dia(-1) });
    expect(kpi('Tours realizados')).toBe('4');
    expect(kpi('Taxa de resposta')).toBe('25%');
    fireEvent.click(screen.getByText('Pendentes (3)'));
    expect(linhas().map((l) => within(l).getAllByRole('cell')[0].textContent)).toEqual(['Cliente f3', 'Cliente f1', 'Cliente f4']);
  });

  it('mostra_se_o_pedido_ja_foi_enviado_e_quando', async () => {
    listReservations.mockResolvedValue(RESERVAS);
    servicosFeedback({ pedidos: [{ reservation_id: 'f1', requested_at: '2026-12-01T10:00:00.000Z', expires_at: '2026-12-31T10:00:00.000Z' }] });
    await abreFeedback();
    fireEvent.click(screen.getByText('Pendentes (4)'));
    expect(within(linhaDe('Cliente f1')).getByText(/^Pedido a 01/)).toBeInTheDocument();
    expect(within(linhaDe('Cliente f1')).getByRole('button', { name: 'Reenviar pedido' })).toBeInTheDocument();
    expect(within(linhaDe('Cliente f3')).getByText('Por pedir')).toBeInTheDocument();
    expect(within(linhaDe('Cliente f3')).getByRole('button', { name: 'Enviar pedido' })).toBeInTheDocument();
  });

  it('reserva_sem_email_nao_tem_botao', async () => {
    listReservations.mockResolvedValue(RESERVAS);
    servicosFeedback();
    await abreFeedback();
    fireEvent.click(screen.getByText('Pendentes (4)'));
    expect(within(linhaDe('Cliente f4')).getByText('Sem e-mail')).toBeInTheDocument();
    expect(within(linhaDe('Cliente f4')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('enviar_mostra_enviado_e_um_erro_aparece_na_linha', async () => {
    listReservations.mockResolvedValue(RESERVAS);
    servicosFeedback();
    api.post.mockImplementation(async (url, corpo) => {
      if (corpo.reservation_id === 'f3') throw erroServidor(409, 'Esta reserva já foi avaliada', 'ALREADY_REVIEWED');
      return { data: { data: { link: 'x' } } };
    });
    await abreFeedback();
    fireEvent.click(screen.getByText('Pendentes (4)'));
    fireEvent.click(within(linhaDe('Cliente f1')).getByRole('button', { name: 'Enviar pedido' }));
    await waitFor(() => expect(within(linhaDe('Cliente f1')).getByText('Enviado')).toBeInTheDocument());
    expect(within(linhaDe('Cliente f1')).getByRole('button', { name: 'Reenviar pedido' })).toBeInTheDocument();
    fireEvent.click(within(linhaDe('Cliente f3')).getByRole('button', { name: 'Enviar pedido' }));
    expect(await within(linhaDe('Cliente f3')).findByRole('alert')).toHaveTextContent('Esta reserva já foi avaliada');
  });

  it('se_o_modelo_nao_carregar_nao_deixa_gravar_por_cima', async () => {
    listReservations.mockResolvedValue([]);
    servicosFeedback({ templateFalha: true });
    await abreFeedback();
    fireEvent.click(screen.getByText('Template'));
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar o modelo');
    expect(screen.getByRole('button', { name: 'Guardar template' })).toBeDisabled();
  });

  it('erro_ao_gravar_o_modelo_mostra_a_mensagem_do_servidor', async () => {
    listReservations.mockResolvedValue([]);
    servicosFeedback();
    api.put.mockRejectedValue(erroServidor(400, 'O pedido de avaliação tem de incluir {link_avaliacao}', 'MISSING_REVIEW_LINK'));
    await abreFeedback();
    fireEvent.click(screen.getByText('Template'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar template' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('tem de incluir {link_avaliacao}');
    expect(screen.queryByRole('button', { name: 'Guardado' })).not.toBeInTheDocument();
  });

  it('a_pre_visualizacao_troca_todas_as_variaveis_e_mostra_o_operador_e_o_link_real', async () => {
    useAuthStore.setState({ operator: { name: 'Logan Tours' } });
    listReservations.mockResolvedValue([]);
    servicosFeedback({ template: { body_pt: '{nome_cliente} e {nome_cliente}\n{link_avaliacao}' } });
    await abreFeedback();
    fireEvent.click(screen.getByText('Template'));
    expect(screen.getByText(/Maria Santos e Maria Santos/)).toBeInTheDocument();
    expect(screen.getByText(/https:\/\/app\.saldesk\.cv\/review\//)).toBeInTheDocument();
    expect(screen.getByText('Logan Tours')).toBeInTheDocument();
  });

  it('actualizar_volta_a_pedir_os_dados_sem_recarregar_a_pagina', async () => {
    listReservations.mockResolvedValue([]);
    servicosFeedback();
    await abreFeedback();
    listReservations.mockResolvedValue([reserva('f9')]);
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(kpi('Tours realizados')).toBe('1'));
    expect(listReservations).toHaveBeenCalledTimes(2);
  });
});
