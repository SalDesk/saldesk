import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Calendar from '../pages/Calendar';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import { getCalendar, createBlockedDates, deleteBlockedDate, updateReservation } from '../services/calendarService';
import { listStaff } from '../services/staffService';
import { listUnits } from '../services/unitsService';
import { createReservation, changeStatus } from '../services/reservationsService';
import { getFleetAvailability } from '../services/fleetService';
import { getPickupsAvailability } from '../services/pickupsService';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

/* Sem rede: os servicos da pagina sao simulados e rejeitam formas de argumentos desconhecidas */
vi.mock('../services/calendarService', () => ({
  getCalendar: vi.fn(),
  createBlockedDates: vi.fn(),
  deleteBlockedDate: vi.fn(),
  updateReservation: vi.fn(),
}));
vi.mock('../services/staffService', () => ({
  listStaff: vi.fn(),
}));
vi.mock('../services/reservationsService', () => ({ createReservation: vi.fn(), changeStatus: vi.fn() }));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));
vi.mock('../services/fleetService', () => ({ getFleetAvailability: vi.fn() }));
vi.mock('../services/pickupsService', () => ({ getPickupsAvailability: vi.fn() }));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DIAS_ABR = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/* ---- Datas (calculadas a parte da pagina, sem as funcoes dela) ---- */

function iso(ano, mes, dia) {
  return new Date(Date.UTC(ano, mes - 1, dia)).toISOString().slice(0, 10);
}

function somaDias(texto, n) {
  const [a, m, d] = texto.split('-').map(Number);
  return iso(a, m, d + n);
}

/* Segunda-feira da semana que contem a data (formato AAAA-MM-DD) */
function segundaDe(texto) {
  const [a, m, d] = texto.split('-').map(Number);
  const dow = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return iso(a, m, d + (dow === 0 ? -6 : 1 - dow));
}

/* "Hoje" tal como a pagina o define (data UTC do relogio) */
function hojeDaPagina() {
  return new Date().toISOString().slice(0, 10);
}

/* O que o cabecalho mostra para cada dia: numero + abreviatura */
function cabecalhoEsperado(inicio) {
  return Array.from({ length: 7 }, (_, i) => {
    const dia = somaDias(inicio, i);
    const dow = new Date(dia + 'T00:00:00Z').getUTCDay();
    return `${parseInt(dia.slice(8), 10)}${DIAS_ABR[dow]}`;
  });
}

/* ---- Dados ---- */

function unidade(over) {
  return { id: 'u1', name: 'Quarto Azul', unit_type: 'room', ...over };
}

const UNIDADES = [
  unidade({ id: 'u1', name: 'Quarto Azul' }),
  unidade({ id: 'u2', name: 'Quarto Verde' }),
];

const GUIAS = [
  { id: 'g1', name: 'Guia Ana' },
  { id: 'g2', name: 'Guia Rui' },
];

function reserva(over) {
  return {
    id: 'r1', unit_id: 'u1', status: 'confirmed', guests: 2,
    check_in: '2026-01-01', check_out: '2026-01-02', customer_name: 'Alfa Silva',
    ...over,
  };
}

/* Tres reservas relativas a uma segunda-feira: r1 multi-dia em u1 (guia g1),
   r2 de uma noite em u2 (guia g2), r3 no mesmo dia (domingo) em u2 (sem guia).
   Os guias vem do servidor em staff_ids (atribuicoes da reserva). */
function dadosDaSemana(seg, extra = {}) {
  return {
    units: UNIDADES,
    reservations: [
      reserva({ id: 'r1', unit_id: 'u1', customer_name: 'Alfa Silva', check_in: somaDias(seg, 1), check_out: somaDias(seg, 4), staff_ids: ['g1'] }),
      reserva({ id: 'r2', unit_id: 'u2', customer_name: 'Beta Costa', status: 'pending', check_in: somaDias(seg, 0), check_out: somaDias(seg, 1), staff_ids: ['g2'] }),
      reserva({ id: 'r3', unit_id: 'u2', customer_name: 'Gama Dias', check_in: somaDias(seg, 6), check_out: somaDias(seg, 6) }),
    ],
    blocked_dates: [],
    ...extra,
  };
}

let dadosActuais;

function carregaServicos({ dados, guias = GUIAS } = {}) {
  dadosActuais = dados;
  getCalendar.mockReset().mockImplementation((...args) => {
    if (args.length !== 2 || !ISO.test(args[0]) || !ISO.test(args[1])) {
      throw new Error(`getCalendar chamado com argumentos inesperados: ${JSON.stringify(args)}`);
    }
    return Promise.resolve(JSON.parse(JSON.stringify(dadosActuais)));
  });
  listStaff.mockReset().mockImplementation((...args) => {
    if (args.length !== 0) throw new Error(`listStaff chamado com argumentos inesperados: ${JSON.stringify(args)}`);
    return Promise.resolve(guias);
  });
}

function renderPagina() {
  return render(
    <MemoryRouter future={FUTURE}>
      <Calendar />
    </MemoryRouter>
  );
}

/* ---- Ajudantes de interaccao ---- */

/* Espera que o pedido em curso termine (o spinner desaparece) */
async function esperaCarregar() {
  await waitFor(() => {
    expect(getCalendar).toHaveBeenCalled();
    expect(document.querySelector('.animate-spin')).toBeNull();
  });
}

/* Executa uma accao que dispara novo pedido ao calendario e espera que acabe */
async function accaoQueRecarrega(accao) {
  const antes = getCalendar.mock.calls.length;
  accao();
  await waitFor(() => expect(getCalendar.mock.calls.length).toBe(antes + 1));
  await esperaCarregar();
}

async function abrePagina() {
  renderPagina();
  await esperaCarregar();
}

async function abreSemana() {
  await abrePagina();
  await accaoQueRecarrega(() => fireEvent.click(screen.getByRole('button', { name: 'Semana' })));
}

/* Os dois botoes de navegacao (so com icone): anterior e seguinte */
function botoesNav() {
  const vazios = screen.getAllByRole('button').filter(b => b.textContent === '');
  expect(vazios).toHaveLength(2);
  return { anterior: vazios[0], seguinte: vazios[1] };
}

function dias() {
  return [...document.querySelectorAll('thead th')].slice(1).map(th => th.textContent);
}

function celulas(nomeUnidade) {
  const linha = [...document.querySelectorAll('tbody tr')].find(tr => tr.querySelector('td')?.firstElementChild?.textContent === nomeUnidade);
  expect(linha).toBeTruthy();
  return [...linha.querySelectorAll('td')].slice(1).map(td => td.textContent);
}

function nomesDasUnidades() {
  return [...document.querySelectorAll('tbody tr td:first-child')].map(td => td.firstElementChild?.textContent).filter(Boolean);
}

/* Unidades na vista de mes: cabecalhos de coluna */
function colunasDoMes() {
  return [...document.querySelectorAll('thead th')].slice(1).map(th => th.firstElementChild.textContent);
}

/* Cartao de uma unidade na vista de dia (o nome esta em <p>, dentro de dois blocos) */
function cartaoDoDia(nome) {
  const p = screen.getAllByText(nome).find(e => e.tagName === 'P');
  return p.parentElement.parentElement.parentElement;
}

function seletor(textoOpcaoVazia) {
  return screen.getByDisplayValue(textoOpcaoVazia);
}

/* Cada campo do desenho do sistema traz a etiqueta logo por cima, no mesmo bloco.
   (O componente de campo nao liga a etiqueta por htmlFor, por isso getByLabelText nao serve.) */
function etiquetaDe(texto) {
  const etiqueta = screen.getAllByText(texto).find(e => e.tagName === 'LABEL');
  expect(etiqueta).toBeTruthy();
  return etiqueta;
}

describe('Calendar', () => {
  let errSpy;
  let warnSpy;
  let esperaErros;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    esperaErros = false;
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    /* nenhum erro ou aviso no consolo, salvo no caso explicito de servicos a falhar */
    if (!esperaErros) expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    warnSpy.mockRestore();
  });

  describe('semana actual', () => {
    let seg;

    beforeEach(() => {
      seg = segundaDe(hojeDaPagina());
      carregaServicos({ dados: dadosDaSemana(seg) });
    });

    it('mostra o título e, por omissao, a vista de mês com as unidades', async () => {
      await abrePagina();
      expect(screen.getByRole('heading', { name: 'Calendário' })).toBeInTheDocument();
      expect(screen.getByText('Gerir disponibilidade e reservas')).toBeInTheDocument();
      expect(colunasDoMes()).toEqual(['Quarto Azul', 'Quarto Verde']);
      /* a vista de mes tem a coluna "Dia", nao "Unidade" */
      expect(screen.getByRole('columnheader', { name: 'Dia' })).toBeInTheDocument();
      /* pedido do mes inteiro, em hora local */
      const hoje = new Date();
      const mm = String(hoje.getMonth() + 1).padStart(2, '0');
      const ultimo = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
      expect(getCalendar).toHaveBeenLastCalledWith(`${hoje.getFullYear()}-${mm}-01`, `${hoje.getFullYear()}-${mm}-${String(ultimo).padStart(2, '0')}`);
      expect(document.querySelectorAll('tbody tr')).toHaveLength(ultimo);
    });

    it('a grelha mostra os sete dias da semana actual e as unidades', async () => {
      await abreSemana();
      expect(getCalendar).toHaveBeenLastCalledWith(seg, somaDias(seg, 6));
      expect(screen.getByText('Unidade')).toBeInTheDocument();
      expect(dias()).toEqual(cabecalhoEsperado(seg));
      expect(dias()[0].endsWith('Seg')).toBe(true);
      expect(dias()[6].endsWith('Dom')).toBe(true);
      expect(nomesDasUnidades()).toEqual(['Quarto Azul', 'Quarto Verde']);
    });

    it('"seguinte" e "anterior" mudam os dias', async () => {
      await abreSemana();
      const { anterior, seguinte } = botoesNav();

      await accaoQueRecarrega(() => fireEvent.click(seguinte));
      expect(getCalendar).toHaveBeenLastCalledWith(somaDias(seg, 7), somaDias(seg, 13));
      expect(dias()).toEqual(cabecalhoEsperado(somaDias(seg, 7)));

      await accaoQueRecarrega(() => fireEvent.click(anterior));
      expect(dias()).toEqual(cabecalhoEsperado(seg));

      await accaoQueRecarrega(() => fireEvent.click(anterior));
      expect(getCalendar).toHaveBeenLastCalledWith(somaDias(seg, -7), somaDias(seg, -1));
      expect(dias()).toEqual(cabecalhoEsperado(somaDias(seg, -7)));
    });

    it('uma reserva multi-dia ocupa as celulas certas', async () => {
      await abreSemana();
      /* r1: entra na terca, sai na sexta (saida nao ocupa); r2: so a segunda; r3: mesmo dia, domingo */
      expect(celulas('Quarto Azul')).toEqual(['', 'Alfa', '·', '·', '', '', '']);
      expect(celulas('Quarto Verde')).toEqual(['Beta', '', '', '', '', '', 'Gama']);
      /* o titulo vai em cada celula ocupada */
      expect(screen.getAllByTitle('Alfa Silva · Confirmada')).toHaveLength(3);
      expect(screen.getAllByTitle('Beta Costa · Pendente')).toHaveLength(1);
    });

    it('uma reserva de um só dia (entrada = saída) ocupa só essa celula e não se repete', async () => {
      const umDia = reserva({ id: 'r9', unit_id: 'u1', customer_name: 'Delta Pires', check_in: somaDias(seg, 2), check_out: somaDias(seg, 2) });
      carregaServicos({ dados: { units: UNIDADES, reservations: [umDia], blocked_dates: [] } });
      await abreSemana();
      /* quarta-feira: so o nome; quinta a domingo continuam livres (antes repetia-se com '·') */
      expect(celulas('Quarto Azul')).toEqual(['', '', 'Delta', '', '', '', '']);
      expect(screen.getAllByTitle('Delta Pires · Confirmada')).toHaveLength(1);
    });

    it('varias_reservas_da_mesma_unidade_no_mesmo_dia_aparecem_todas', async () => {
      const dia = somaDias(seg, 2);
      const duas = [
        reserva({ id: 'r8', unit_id: 'u1', customer_name: 'Delta Pires', check_in: dia, check_out: dia }),
        reserva({ id: 'r9', unit_id: 'u1', customer_name: 'Omega Lopes', check_in: dia, check_out: dia, status: 'pending' }),
      ];
      carregaServicos({ dados: { units: UNIDADES, reservations: duas, blocked_dates: [] } });
      await abreSemana();
      expect(screen.getAllByTitle('Delta Pires · Confirmada')).toHaveLength(1);
      expect(screen.getAllByTitle('Omega Lopes · Pendente')).toHaveLength(1);
      expect(celulas('Quarto Azul')[2]).toBe('DeltaOmega');
      /* cada uma abre o seu detalhe */
      fireEvent.click(screen.getByTitle('Omega Lopes · Pendente'));
      expect(await screen.findByText('Detalhe da reserva')).toBeInTheDocument();
      expect(screen.getByText('Omega Lopes')).toBeInTheDocument();
    });

    it('uma_reserva_cancelada_nao_esconde_a_activa_do_mesmo_dia_e_fica_por_ultimo', async () => {
      const dia = somaDias(seg, 3);
      const duas = [
        reserva({ id: 'r8', unit_id: 'u1', customer_name: 'Cancelada Cruz', check_in: dia, check_out: dia, status: 'cancelled' }),
        reserva({ id: 'r9', unit_id: 'u1', customer_name: 'Activa Alves', check_in: dia, check_out: dia }),
      ];
      carregaServicos({ dados: { units: UNIDADES, reservations: duas, blocked_dates: [] } });
      await abreSemana();
      expect(celulas('Quarto Azul')[3]).toBe('ActivaCancelada');
    });

    /* Verificacao 2026-12-04: bloquear dias com reservas nao avisava, e um dia bloqueado so se
       desbloqueava na vista de dia (e nunca se tinha reservas) */
    function celulaDe(nomeUnidade, indiceDia) {
      const linha = [...document.querySelectorAll('tbody tr')].find(tr => tr.querySelector('td')?.firstElementChild?.textContent === nomeUnidade);
      return linha.querySelectorAll('td')[indiceDia + 1];
    }

    it('bloquear dias com reservas avisa e "Bloquear mesmo assim" confirma', async () => {
      createBlockedDates.mockReset()
        .mockRejectedValueOnce({ response: { status: 409, data: { error: 'Há 1 reserva(s) nestes dias. O bloqueio não as cancela.', code: 'BLOCK_HAS_BOOKINGS', reservas: 1 } } })
        .mockResolvedValueOnce({});
      await abreSemana();
      fireEvent.click(celulaDe('Quarto Azul', 0));
      fireEvent.click(await screen.findByRole('button', { name: 'Bloquear datas' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Bloquear' }));
      expect(await screen.findByText('Há 1 reserva(s) nestes dias. O bloqueio não as cancela.')).toBeInTheDocument();
      await accaoQueRecarrega(() => fireEvent.click(screen.getByRole('button', { name: 'Bloquear mesmo assim' })));
      expect(createBlockedDates).toHaveBeenLastCalledWith({ unit_id: 'u1', dates: [seg], reason: null, confirmar: true });
    });

    it('clicar num dia bloqueado deixa desbloquear', async () => {
      deleteBlockedDate.mockReset().mockResolvedValue({});
      carregaServicos({ dados: dadosDaSemana(seg, { blocked_dates: [{ id: 'b1', unit_id: 'u1', date: somaDias(seg, 5), reason: 'Manutenção' }] }) });
      await abreSemana();
      fireEvent.click(within(celulaDe('Quarto Azul', 5)).getByText('Bloq.'));
      const dialogo = within(await screen.findByRole('dialog'));
      expect(dialogo.getByText('Manutenção')).toBeInTheDocument();
      await accaoQueRecarrega(() => fireEvent.click(dialogo.getByRole('button', { name: 'Desbloquear' })));
      expect(deleteBlockedDate).toHaveBeenCalledWith('b1');
    });

    it('dia bloqueado com reservas mostra o cadeado e tambem se desbloqueia', async () => {
      deleteBlockedDate.mockReset().mockResolvedValue({});
      carregaServicos({ dados: dadosDaSemana(seg, { blocked_dates: [{ id: 'b2', unit_id: 'u1', date: somaDias(seg, 1) }] }) });
      await abreSemana();
      fireEvent.click(within(celulaDe('Quarto Azul', 1)).getByRole('button', { name: 'Dia bloqueado' }));
      const dialogo = within(await screen.findByRole('dialog'));
      await accaoQueRecarrega(() => fireEvent.click(dialogo.getByRole('button', { name: 'Desbloquear' })));
      expect(deleteBlockedDate).toHaveBeenCalledWith('b2');
    });

    it('desbloquear que falha mostra o erro', async () => {
      deleteBlockedDate.mockReset().mockRejectedValue({ response: { status: 404, data: { error: 'Bloqueio não encontrado', code: 'NOT_FOUND' } } });
      carregaServicos({ dados: dadosDaSemana(seg, { blocked_dates: [{ id: 'b1', unit_id: 'u1', date: somaDias(seg, 5) }] }) });
      await abreSemana();
      fireEvent.click(within(celulaDe('Quarto Azul', 5)).getByText('Bloq.'));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Desbloquear' }));
      expect(await screen.findByText('Bloqueio não encontrado')).toBeInTheDocument();
    });

    it('as celulas bloqueadas mostram "Bloq."', async () => {
      carregaServicos({ dados: dadosDaSemana(seg, { blocked_dates: [{ id: 'b1', unit_id: 'u1', date: somaDias(seg, 5) }] }) });
      await abreSemana();
      expect(celulas('Quarto Azul')).toEqual(['', 'Alfa', '·', '·', '', 'Bloq.', '']);
    });

    it('o detalhe de uma reserva de parceiro mostra Parceiro: nome', async () => {
      carregaServicos({ dados: dadosDaSemana(seg, { reservations: [reserva({ id: 'p1', unit_id: 'u1', customer_name: 'Logan', source: 'partner', check_in: somaDias(seg, 1), check_out: somaDias(seg, 2) })] }) });
      await abreSemana();
      fireEvent.click(screen.getAllByTitle('Logan · Confirmada')[0]);
      await screen.findByText('Detalhe da reserva');
      expect(screen.getByText('Parceiro: Logan')).toBeInTheDocument();
    });

    it('clicar numa reserva abre o detalhe', async () => {
      await abreSemana();
      expect(screen.queryByText('Detalhe da reserva')).not.toBeInTheDocument();
      fireEvent.click(screen.getAllByTitle('Alfa Silva · Confirmada')[0]);
      const titulo = await screen.findByText('Detalhe da reserva');
      expect(titulo).toBeInTheDocument();
      expect(screen.getByText('Alfa Silva')).toBeInTheDocument();
    });

    it('filtrar por unidade esconde as outras', async () => {
      await abreSemana();
      const sel = seletor('Todas as unidades');
      expect([...sel.options].map(o => o.textContent)).toEqual(['Todas as unidades', 'Quarto Azul', 'Quarto Verde']);

      fireEvent.change(sel, { target: { value: 'u2' } });
      expect(nomesDasUnidades()).toEqual(['Quarto Verde']);

      fireEvent.change(sel, { target: { value: 'u1' } });
      expect(nomesDasUnidades()).toEqual(['Quarto Azul']);

      fireEvent.change(sel, { target: { value: '' } });
      expect(nomesDasUnidades()).toEqual(['Quarto Azul', 'Quarto Verde']);
    });

    it('filtrar por guia deixa só as unidades com reservas desse guia', async () => {
      await abreSemana();
      const sel = seletor('Todos os guias');
      expect([...sel.options].map(o => o.textContent)).toEqual(['Todos os guias', 'Guia Ana', 'Guia Rui']);

      /* guia g1 -> r1 em u1 */
      fireEvent.change(sel, { target: { value: 'g1' } });
      expect(nomesDasUnidades()).toEqual(['Quarto Azul']);
      expect(celulas('Quarto Azul')).toEqual(['', 'Alfa', '·', '·', '', '', '']);

      /* guia g2 -> r2 em u2 (as reservas dessa unidade mantem-se visiveis) */
      fireEvent.change(sel, { target: { value: 'g2' } });
      expect(nomesDasUnidades()).toEqual(['Quarto Verde']);
      expect(celulas('Quarto Verde')).toEqual(['Beta', '', '', '', '', '', 'Gama']);

      fireEvent.change(sel, { target: { value: '' } });
      expect(nomesDasUnidades()).toEqual(['Quarto Azul', 'Quarto Verde']);
    });

    /* Verificacao 2026-12-04: arrastar mandava check_out calculado (um passeio ficava com uma noite)
       e um erro do servidor (sem vagas, quarto ocupado) so ia para a consola */
    function largarEm(nomeUnidade, indiceDia, payload) {
      const linha = [...document.querySelectorAll('tbody tr')].find(tr => tr.querySelector('td')?.firstElementChild?.textContent === nomeUnidade);
      const celula = linha.querySelectorAll('td')[indiceDia + 1];
      fireEvent.drop(celula, { dataTransfer: { getData: () => JSON.stringify(payload) } });
    }

    it('arrastar para outro dia e unidade manda so a data de entrada e a unidade', async () => {
      updateReservation.mockReset().mockResolvedValue({});
      await abreSemana();
      await accaoQueRecarrega(() => largarEm('Quarto Verde', 2, { reservationId: 'r1', duration: 3 }));
      expect(updateReservation).toHaveBeenCalledWith('r1', { check_in: somaDias(seg, 2), unit_id: 'u2' });
    });

    it('arrastar que muda o preco (noites noutra unidade) avisa o novo preco', async () => {
      updateReservation.mockReset().mockResolvedValue({ data: { id: 'r1' }, preco: { anterior: 300, novo: 450, recalculado: true, motivo: null } });
      await abreSemana();
      await accaoQueRecarrega(() => largarEm('Quarto Verde', 2, { reservationId: 'r1', duration: 3 }));
      expect(await screen.findByText('Novo preço: €300.00 → €450.00')).toBeInTheDocument();
    });

    it('arrastar para uma actividade sem o local de recolha diz que a recolha saiu, com o preco novo', async () => {
      updateReservation.mockReset().mockResolvedValue({ data: { id: 'r1' }, preco: { anterior: 60, novo: 50, recalculado: true, motivo: null, pickup_removido: true } });
      await abreSemana();
      await accaoQueRecarrega(() => largarEm('Quarto Verde', 2, { reservationId: 'r1', duration: 0 }));
      const aviso = await screen.findByText(/A recolha saiu da reserva: a nova actividade não tem esse local de recolha\./);
      expect(aviso).toHaveTextContent('Novo preço: €60.00 → €50.00');
    });

    it('arrastar sem lugar mostra o motivo do servidor', async () => {
      updateReservation.mockReset().mockRejectedValue({ response: { status: 409, data: { error: 'Unidade indisponível nas datas seleccionadas', code: 'UNAVAILABLE' } } });
      await abreSemana();
      largarEm('Quarto Verde', 2, { reservationId: 'r1', duration: 3 });
      expect(await screen.findByText('Unidade indisponível nas datas seleccionadas')).toBeInTheDocument();
    });

    it('as vagas do dia vem do servidor e nao contam quem faltou', async () => {
      carregaServicos({ dados: { ...dadosDaSemana(seg), units: [{ ...UNIDADES[0], lugares_dia: 6 }, UNIDADES[1]], reservations: [
        reserva({ id: 'a', unit_id: 'u1', customer_name: 'Alfa Silva', check_in: somaDias(seg, 1), check_out: somaDias(seg, 1), guests: 2 }),
        reserva({ id: 'b', unit_id: 'u1', customer_name: 'Beta Costa', status: 'no_show', check_in: somaDias(seg, 1), check_out: somaDias(seg, 1), guests: 3 }),
      ] } });
      await abreSemana();
      expect(screen.getByText('4/6 vagas')).toBeInTheDocument();
    });

    it('os filtros de unidade e de guia combinam-se', async () => {
      await abreSemana();
      fireEvent.change(seletor('Todos os guias'), { target: { value: 'g1' } });
      fireEvent.change(seletor('Todas as unidades'), { target: { value: 'u2' } });
      expect(nomesDasUnidades()).toEqual([]);
      expect(screen.getByText('Sem unidades activas.')).toBeInTheDocument();
    });

    it('o filtro de unidade também vale na vista de mês', async () => {
      await abrePagina();
      fireEvent.change(seletor('Todas as unidades'), { target: { value: 'u1' } });
      expect(colunasDoMes()).toEqual(['Quarto Azul']);
    });

    it('só mostra o filtro de unidade com mais de uma unidade', async () => {
      carregaServicos({ dados: { ...dadosDaSemana(seg), units: [UNIDADES[0]] } });
      await abrePagina();
      expect(screen.queryByDisplayValue('Todas as unidades')).not.toBeInTheDocument();
      expect(screen.getByDisplayValue('Todos os guias')).toBeInTheDocument();
    });

    it('só mostra o filtro de guia quando ha guias', async () => {
      carregaServicos({ dados: dadosDaSemana(seg), guias: [] });
      await abrePagina();
      expect(screen.queryByDisplayValue('Todos os guias')).not.toBeInTheDocument();
      expect(screen.getByDisplayValue('Todas as unidades')).toBeInTheDocument();
    });

    it('os selects tem etiqueta', async () => {
      await abrePagina();
      expect(etiquetaDe('Por unidade').nextElementSibling).toBe(seletor('Todas as unidades'));
      expect(etiquetaDe('Por guia').nextElementSibling).toBe(seletor('Todos os guias'));
    });

    it('a vista de dia mostra cada unidade com a reserva, o bloqueio ou a disponibilidade', async () => {
      const hoje = hojeDaPagina();
      carregaServicos({
        dados: {
          units: [...UNIDADES, unidade({ id: 'u3', name: 'Quarto Rosa' })],
          reservations: [reserva({ id: 'r1', unit_id: 'u1', customer_name: 'Alfa Silva', guests: 3, total_price: 150, check_in: hoje, check_out: somaDias(hoje, 1) })],
          blocked_dates: [{ id: 'b1', unit_id: 'u2', date: hoje }],
        },
      });
      await abrePagina();
      await accaoQueRecarrega(() => fireEvent.click(screen.getByRole('button', { name: 'Dia' })));
      expect(getCalendar).toHaveBeenLastCalledWith(hoje, hoje);
      expect(cartaoDoDia('Quarto Azul')).toBeTruthy();

      const azul = within(cartaoDoDia('Quarto Azul'));
      expect(azul.getByText('Alfa Silva')).toBeInTheDocument();
      expect(azul.getByText(/Confirmada · 3 pax/)).toBeInTheDocument();
      expect(azul.queryByRole('button', { name: 'Bloquear' })).not.toBeInTheDocument();

      const verde = within(cartaoDoDia('Quarto Verde'));
      expect(verde.getByText('Bloqueado')).toBeInTheDocument();
      expect(verde.getByRole('button', { name: 'Desbloquear' })).toBeInTheDocument();

      const rosa = within(cartaoDoDia('Quarto Rosa'));
      expect(rosa.getByText('Disponível')).toBeInTheDocument();
      expect(rosa.getByRole('button', { name: 'Bloquear' })).toBeInTheDocument();
    });

    it('a vista de dia lista todas as reservas da unidade nesse dia', async () => {
      const hoje = hojeDaPagina();
      carregaServicos({
        dados: {
          units: UNIDADES,
          reservations: [
            reserva({ id: 'r1', unit_id: 'u1', customer_name: 'Alfa Silva', check_in: hoje, check_out: hoje }),
            reserva({ id: 'r2', unit_id: 'u1', customer_name: 'Beta Costa', check_in: hoje, check_out: hoje, status: 'pending' }),
          ],
          blocked_dates: [],
        },
      });
      await abrePagina();
      await accaoQueRecarrega(() => fireEvent.click(screen.getByRole('button', { name: 'Dia' })));
      const azul = within(cartaoDoDia('Quarto Azul'));
      expect(azul.getByText('Alfa Silva')).toBeInTheDocument();
      expect(azul.getByText('Beta Costa')).toBeInTheDocument();
      expect(azul.queryByText('Disponível')).not.toBeInTheDocument();
      expect(azul.queryByRole('button', { name: 'Bloquear' })).not.toBeInTheDocument();
    });

    it('serviços a falhar não rebentam: a vista de mês mostra o vazio', async () => {
      esperaErros = true;
      getCalendar.mockReset().mockRejectedValue(new Error('falha de rede'));
      listStaff.mockReset().mockRejectedValue(new Error('falha de rede'));
      await abrePagina();
      expect(screen.getByText('Sem unidades activas. Crie unidades primeiro.')).toBeInTheDocument();
      expect(screen.queryByDisplayValue('Todas as unidades')).not.toBeInTheDocument();
      expect(screen.queryByDisplayValue('Todos os guias')).not.toBeInTheDocument();
      expect(errSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('viragem de mês e de ano (data simulada)', () => {
    /* So a Date e simulada, para os temporizadores do findBy/waitFor continuarem reais.
       Hora local do meio-dia; restaurada no afterEach (useRealTimers). */
    function fixaHoje(ano, mes, dia) {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(ano, mes - 1, dia, 12, 0, 0));
    }

    it('29 de Dezembro de 2026: a semana atravessa o fim do ano', async () => {
      fixaHoje(2026, 12, 29);
      carregaServicos({ dados: dadosDaSemana('2026-12-28') });
      await abreSemana();

      /* terca 29/12 -> segunda 28/12 a domingo 3/1 */
      expect(getCalendar).toHaveBeenLastCalledWith('2026-12-28', '2027-01-03');
      expect(dias()).toEqual(['28Seg', '29Ter', '30Qua', '31Qui', '1Sex', '2Sáb', '3Dom']);
      expect(screen.getByText('28 Dez - 3 Jan 2027')).toBeInTheDocument();

      const { anterior, seguinte } = botoesNav();
      await accaoQueRecarrega(() => fireEvent.click(seguinte));
      expect(getCalendar).toHaveBeenLastCalledWith('2027-01-04', '2027-01-10');
      expect(dias()).toEqual(['4Seg', '5Ter', '6Qua', '7Qui', '8Sex', '9Sáb', '10Dom']);
      expect(screen.getByText('4 - 10 Jan 2027')).toBeInTheDocument();

      await accaoQueRecarrega(() => fireEvent.click(anterior));
      await accaoQueRecarrega(() => fireEvent.click(anterior));
      expect(getCalendar).toHaveBeenLastCalledWith('2026-12-21', '2026-12-27');
      expect(dias()).toEqual(['21Seg', '22Ter', '23Qua', '24Qui', '25Sex', '26Sáb', '27Dom']);
      expect(screen.getByText('21 - 27 Dez 2026')).toBeInTheDocument();
    });

    it('29 de Dezembro de 2026: uma reserva ocupa as celulas dos dois lados da viragem do ano', async () => {
      fixaHoje(2026, 12, 29);
      carregaServicos({
        dados: {
          units: UNIDADES,
          reservations: [reserva({ id: 'rx', unit_id: 'u1', customer_name: 'Delta Reis', check_in: '2026-12-30', check_out: '2027-01-02' })],
          blocked_dates: [],
        },
      });
      await abreSemana();
      /* ocupa 30/12, 31/12 e 1/1; a saida (2/1) fica livre */
      expect(celulas('Quarto Azul')).toEqual(['', '', 'Delta', '·', '·', '', '']);
    });

    it('1 de Marco de 2026 (domingo): a semana comeca na segunda anterior, em Fevereiro', async () => {
      fixaHoje(2026, 3, 1);
      carregaServicos({ dados: dadosDaSemana('2026-02-23') });
      await abreSemana();

      expect(getCalendar).toHaveBeenLastCalledWith('2026-02-23', '2026-03-01');
      expect(dias()).toEqual(['23Seg', '24Ter', '25Qua', '26Qui', '27Sex', '28Sáb', '1Dom']);
      expect(screen.getByText('23 Fev - 1 Mar 2026')).toBeInTheDocument();

      const { anterior, seguinte } = botoesNav();
      await accaoQueRecarrega(() => fireEvent.click(seguinte));
      expect(getCalendar).toHaveBeenLastCalledWith('2026-03-02', '2026-03-08');
      expect(dias()).toEqual(['2Seg', '3Ter', '4Qua', '5Qui', '6Sex', '7Sáb', '8Dom']);

      await accaoQueRecarrega(() => fireEvent.click(anterior));
      await accaoQueRecarrega(() => fireEvent.click(anterior));
      expect(getCalendar).toHaveBeenLastCalledWith('2026-02-16', '2026-02-22');
      expect(dias()).toEqual(['16Seg', '17Ter', '18Qua', '19Qui', '20Sex', '21Sáb', '22Dom']);
      expect(screen.getByText('16 - 22 Fev 2026')).toBeInTheDocument();
    });

    it('vista de mês em Dezembro: seguinte vai a Janeiro do ano seguinte e anterior volta', async () => {
      fixaHoje(2026, 12, 29);
      carregaServicos({ dados: dadosDaSemana('2026-12-28') });
      await abrePagina();
      expect(screen.getByText('Dezembro 2026')).toBeInTheDocument();
      expect(getCalendar).toHaveBeenLastCalledWith('2026-12-01', '2026-12-31');
      expect(document.querySelectorAll('tbody tr')).toHaveLength(31);

      const { anterior, seguinte } = botoesNav();
      await accaoQueRecarrega(() => fireEvent.click(seguinte));
      expect(screen.getByText('Janeiro 2027')).toBeInTheDocument();
      expect(getCalendar).toHaveBeenLastCalledWith('2027-01-01', '2027-01-31');

      await accaoQueRecarrega(() => fireEvent.click(anterior));
      expect(screen.getByText('Dezembro 2026')).toBeInTheDocument();
      expect(getCalendar).toHaveBeenLastCalledWith('2026-12-01', '2026-12-31');
    });

    it('vista de mês: uma reserva de um só dia aparece só nesse dia', async () => {
      fixaHoje(2026, 3, 10);
      const umDia = reserva({ id: 'r9', unit_id: 'u1', customer_name: 'Delta Pires', check_in: '2026-03-12', check_out: '2026-03-12' });
      carregaServicos({ dados: { units: UNIDADES, reservations: [umDia], blocked_dates: [] } });
      await abrePagina();
      /* uma linha por dia; a coluna 1 e o dia, a 2 e Quarto Azul */
      const linhas = [...document.querySelectorAll('tbody tr')];
      const celulaAzul = (dia) => linhas[dia - 1].querySelectorAll('td')[1].textContent;
      expect(celulaAzul(11)).toBe('');
      expect(celulaAzul(12)).toBe('Delta Pires');
      for (const dia of [13, 14, 20, 31]) expect(celulaAzul(dia)).toBe('');
      expect(screen.getAllByTitle('Delta Pires · confirmed')).toHaveLength(1);
    });

    it('vista de mês: varias reservas da mesma unidade no mesmo dia aparecem todas', async () => {
      fixaHoje(2026, 3, 10);
      const duas = [
        reserva({ id: 'r8', unit_id: 'u1', customer_name: 'Delta Pires', check_in: '2026-03-12', check_out: '2026-03-12' }),
        reserva({ id: 'r9', unit_id: 'u1', customer_name: 'Omega Lopes', check_in: '2026-03-12', check_out: '2026-03-12' }),
      ];
      carregaServicos({ dados: { units: UNIDADES, reservations: duas, blocked_dates: [] } });
      await abrePagina();
      const linhas = [...document.querySelectorAll('tbody tr')];
      expect(linhas[11].querySelectorAll('td')[1].textContent).toBe('Delta PiresOmega Lopes');
      expect(screen.getAllByTitle('Delta Pires · confirmed')).toHaveLength(1);
      expect(screen.getAllByTitle('Omega Lopes · confirmed')).toHaveLength(1);
    });

    it('vista de mês em Marco: anterior vai a Fevereiro com 28 dias', async () => {
      fixaHoje(2026, 3, 1);
      carregaServicos({ dados: dadosDaSemana('2026-02-23') });
      await abrePagina();
      expect(screen.getByText('Marco 2026')).toBeInTheDocument();
      expect(document.querySelectorAll('tbody tr')).toHaveLength(31);

      const { anterior } = botoesNav();
      await accaoQueRecarrega(() => fireEvent.click(anterior));
      expect(screen.getByText('Fevereiro 2026')).toBeInTheDocument();
      expect(getCalendar).toHaveBeenLastCalledWith('2026-02-01', '2026-02-28');
      expect(document.querySelectorAll('tbody tr')).toHaveLength(28);
    });
  });

  describe('criar reserva a partir do calendário', () => {
    const pad = (n) => String(n).padStart(2, '0');
    const agora = new Date();
    const mesAtual = `${agora.getFullYear()}-${pad(agora.getMonth() + 1)}`;
    const DIA15 = `${mesAtual}-15`;
    const DIA16 = `${mesAtual}-16`;

    beforeEach(() => {
      createReservation.mockReset().mockResolvedValue({ id: 'nova' });
      getFleetAvailability.mockReset().mockResolvedValue([]);
      listUnits.mockReset().mockResolvedValue(UNIDADES.map((u) => ({ ...u, status: 'active' })));
      carregaServicos({ dados: { units: UNIDADES, reservations: [], blocked_dates: [] } });
    });

    /* Celula (dia 15, unidade 1) da vista de mes */
    function celulaVazia() {
      return document.querySelectorAll('tbody tr')[14].querySelectorAll('td')[1];
    }
    const campo = (etiqueta, tag = 'input') => screen.getByText(etiqueta, { selector: 'label' }).parentElement.querySelector(tag);

    it('clicar numa celula vazia pergunta o que fazer: criar reserva ou bloquear datas', async () => {
      await abrePagina();
      fireEvent.click(celulaVazia());
      expect(await screen.findByText(/O que quer fazer em Quarto Azul/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Criar reserva' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Bloquear datas' })).toBeInTheDocument();
      expect(createReservation).not.toHaveBeenCalled();
    });

    it('Criar reserva abre o formulário com a unidade e a data preenchidas e grava a reserva', async () => {
      await abrePagina();
      fireEvent.click(celulaVazia());
      fireEvent.click(await screen.findByRole('button', { name: 'Criar reserva' }));
      expect(await screen.findByRole('heading', { name: 'Nova reserva' })).toBeInTheDocument();
      expect(campo('Unidade', 'select')).toHaveValue('u1');
      expect(campo('Check-in')).toHaveValue(DIA15);
      expect(campo('Check-out')).toHaveValue(DIA16);
      /* as unidades do calendario nao trazem preco: a previsao de preco fica escondida em vez de "€NaN" */
      expect(document.body.textContent).not.toContain('NaN');
      expect(screen.queryByText(/noite\(s\)/)).toBeNull();

      fireEvent.change(campo('Cliente'), { target: { value: 'Maria Teste' } });
      fireEvent.change(campo('Email'), { target: { value: 'maria@teste.cv' } });
      const antes = getCalendar.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: 'Nova reserva' }));

      await waitFor(() => expect(createReservation).toHaveBeenCalledTimes(1));
      expect(createReservation).toHaveBeenCalledWith(expect.objectContaining({
        unit_id: 'u1', check_in: DIA15, check_out: DIA16, customer_name: 'Maria Teste', customer_email: 'maria@teste.cv',
      }));
      /* o calendario recarrega e o formulario fecha */
      await waitFor(() => expect(getCalendar.mock.calls.length).toBe(antes + 1));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Nova reserva' })).not.toBeInTheDocument());
    });

    describe('unidades completas no formulário', () => {
      const PASSEIO = {
        ...UNIDADES[0], status: 'active', base_price: 25,
        description: JSON.stringify({ time_slots: [{ time: '10:00', capacity: 8 }, { time: '14:00', capacity: 6 }] }),
      };
      beforeEach(() => {
        useAuthStore.setState({ operator: { operator_type: 'activity' } });
        getPickupsAvailability.mockReset().mockResolvedValue([]);
      });
      afterEach(() => { cleanup(); useAuthStore.setState({ operator: null }); });

      async function abreNova() {
        await abrePagina();
        fireEvent.click(celulaVazia());
        fireEvent.click(await screen.findByRole('button', { name: 'Criar reserva' }));
      }

      it('actividade com horarios: escolhe-se a hora e ela segue no pedido', async () => {
        listUnits.mockResolvedValue([PASSEIO, { ...UNIDADES[1], status: 'inactive' }]);
        await abreNova();
        fireEvent.change(await screen.findByLabelText(/^Horário/), { target: { value: '14:00' } });
        expect(campo('Tour / Actividade', 'select')).toHaveValue('u1');
        expect([...campo('Tour / Actividade', 'select').options].map((o) => o.value)).toEqual(['', 'u1']);
        expect(screen.getByText('€25.00')).toBeInTheDocument();
        fireEvent.change(campo('Cliente'), { target: { value: 'Maria Teste' } });
        fireEvent.change(campo('Email'), { target: { value: 'maria@teste.cv' } });
        fireEvent.click(screen.getByRole('button', { name: 'Nova reserva' }));
        await waitFor(() => expect(createReservation).toHaveBeenCalledTimes(1));
        expect(createReservation).toHaveBeenCalledWith(expect.objectContaining({
          unit_id: 'u1', check_in: DIA15, check_out: DIA15, start_time: '14:00', notes: 'Hora: 14:00',
        }));
        await waitFor(() => expect(screen.queryByRole('heading', { name: 'Nova reserva' })).not.toBeInTheDocument());
      });

      it('enquanto carrega diz-o; se falhar repete, com a unidade e o dia clicados', async () => {
        let falhar;
        listUnits.mockReset().mockImplementationOnce(() => new Promise((_ok, nao) => { falhar = nao; })).mockResolvedValue([PASSEIO]);
        await abreNova();
        expect(await screen.findByRole('status')).toHaveTextContent('A carregar...');
        expect(screen.queryByLabelText(/^Cliente/)).not.toBeInTheDocument();
        falhar(new Error('rede'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar as actividades e unidades para a reserva.');
        const repetir = screen.getByRole('button', { name: 'Tentar novamente' });
        repetir.focus();
        fireEvent.click(repetir);
        expect(document.body).not.toHaveFocus();
        expect(await screen.findByLabelText(/^Horário/)).toBeInTheDocument();
        expect(campo('Tour / Actividade', 'select')).toHaveValue('u1');
        expect(campo('Data do tour')).toHaveValue(DIA15);
      });
    });

    it('actividade com o local de recolha cheio ao gravar: pede a lista outra vez', async () => {
      useAuthStore.setState({ operator: { operator_type: 'activity' } });
      try {
        getPickupsAvailability.mockReset().mockResolvedValue([{
          pickup_point_id: 'p1', name: 'Hotel Morabeza', pickup_time: null, price: 0, remaining: null, price_basis: 'person',
        }]);
        createReservation.mockRejectedValue({ response: { status: 409, data: { error: 'Local cheio', code: 'PICKUP_FULL' } } });
        await abrePagina();
        fireEvent.click(celulaVazia());
        fireEvent.click(await screen.findByRole('button', { name: 'Criar reserva' }));
        fireEvent.change(await screen.findByLabelText('Local de recolha'), { target: { value: 'p1' } });
        fireEvent.change(campo('Cliente'), { target: { value: 'Maria Teste' } });
        fireEvent.change(campo('Email'), { target: { value: 'maria@teste.cv' } });
        fireEvent.click(screen.getByRole('button', { name: 'Nova reserva' }));
        expect(await screen.findByText('Local cheio')).toBeInTheDocument();
        await waitFor(() => expect(getPickupsAvailability).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.queryByText('A carregar os locais de recolha...')).not.toBeInTheDocument());
      } finally {
        cleanup();
        useAuthStore.setState({ operator: null });
      }
    });

    it('um erro ao gravar mostra a mensagem e mantem o formulário aberto sem recarregar', async () => {
      createReservation.mockRejectedValue({ response: { data: { error: 'Unidade indisponível nessas datas' } } });
      await abrePagina();
      fireEvent.click(celulaVazia());
      fireEvent.click(await screen.findByRole('button', { name: 'Criar reserva' }));
      await screen.findByRole('heading', { name: 'Nova reserva' });
      fireEvent.change(campo('Cliente'), { target: { value: 'Maria Teste' } });
      fireEvent.change(campo('Email'), { target: { value: 'maria@teste.cv' } });
      const antes = getCalendar.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: 'Nova reserva' }));
      expect(await screen.findByText('Unidade indisponível nessas datas')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Nova reserva' })).toBeInTheDocument();
      expect(getCalendar.mock.calls.length).toBe(antes);
    });

    it('Cancelar fecha o formulário sem criar nada', async () => {
      await abrePagina();
      fireEvent.click(celulaVazia());
      fireEvent.click(await screen.findByRole('button', { name: 'Criar reserva' }));
      await screen.findByRole('heading', { name: 'Nova reserva' });
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Nova reserva' })).not.toBeInTheDocument());
      expect(createReservation).not.toHaveBeenCalled();
    });

    it('Bloquear datas continua a funcionar a partir da pergunta', async () => {
      await abrePagina();
      fireEvent.click(celulaVazia());
      fireEvent.click(await screen.findByRole('button', { name: 'Bloquear datas' }));
      expect(await screen.findByRole('heading', { name: 'Bloquear datas' })).toBeInTheDocument();
      expect(screen.queryByText(/O que quer fazer em/)).not.toBeInTheDocument();
    });

    it('uma celula com reserva não faz a pergunta', async () => {
      carregaServicos({ dados: { units: UNIDADES, reservations: [reserva({ id: 'r1', check_in: DIA15, check_out: DIA16, customer_name: 'Alfa Silva' })], blocked_dates: [] } });
      await abrePagina();
      fireEvent.click(celulaVazia());
      expect(screen.queryByText(/O que quer fazer em/)).not.toBeInTheDocument();
      expect(createReservation).not.toHaveBeenCalled();
    });

    it('na vista de dia, uma unidade livre tem o botão Nova reserva, que abre o formulário desse dia', async () => {
      const hoje = hojeDaPagina();
      await abrePagina();
      await accaoQueRecarrega(() => fireEvent.click(screen.getByRole('button', { name: 'Dia' })));
      const azul = within(cartaoDoDia('Quarto Azul'));
      fireEvent.click(azul.getByRole('button', { name: 'Nova reserva' }));
      await screen.findByRole('heading', { name: 'Nova reserva' });
      expect(campo('Unidade', 'select')).toHaveValue('u1');
      expect(campo('Check-in')).toHaveValue(hoje);
      expect(campo('Check-out')).toHaveValue(somaDias(hoje, 1));
    });
  });

  /* O calendario segue a lingua do painel: rotulos, meses, dias da semana, montantes e datas. Em pt tudo
     le exactamente como antes (meses com maiuscula, "Marco", "Sáb", montantes e datas gravados). */
  describe('lingua do painel', () => {
    const DADOS = ['Quarto Azul', 'Quarto Verde', 'Alfa Silva', 'Beta Costa', 'Gama Dias', 'Guia Ana', 'Guia Rui', 'Rui Mar'];
    const PREFIXOS = ['calendar', 'reservations', 'common', 'nav', 'errors'];

    function fixaHoje(ano, mes, dia) {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(ano, mes - 1, dia, 12, 0, 0));
    }

    beforeEach(() => {
      /* terca 24 de novembro de 2026: semana de 23 a 29 de novembro */
      fixaHoje(2026, 11, 24);
      createBlockedDates.mockReset().mockResolvedValue({});
      updateReservation.mockReset().mockResolvedValue({});
      getFleetAvailability.mockReset().mockResolvedValue([]);
      createReservation.mockReset().mockResolvedValue({ id: 'nova' });
      changeStatus.mockReset().mockResolvedValue({});
      carregaServicos({
        dados: {
          units: [{ ...UNIDADES[0], lugares_dia: 6 }, UNIDADES[1]],
          reservations: [
            reserva({
              id: 'r1', unit_id: 'u1', customer_name: 'Alfa Silva', check_in: '2026-11-24', check_out: '2026-11-27',
              guests: 3, total_price: 12345, payment_status: 'paid', staff_ids: ['g1'],
            }),
            reserva({
              id: 'r2', unit_id: 'u2', customer_name: 'Beta Costa', status: 'pending', check_in: '2026-11-25', check_out: '2026-11-26',
              source: 'manual', notes: 'Vendedor: Rui Mar (Praia)',
            }),
          ],
          blocked_dates: [{ id: 'b1', unit_id: 'u2', date: '2026-11-24' }],
        },
      });
    });

    afterEach(() => {
      /* desmonta antes de repor a lingua, para nenhum componente receber a mudanca fora de act */
      cleanup();
      useUiStore.setState({ lang: 'pt' });
    });

    /* O espaco de milhares do pt-PT e um espaco duro; o texto do ecra chega normalizado */
    const normaliza = (texto) => texto.replace(/\s/g, ' ');

    function botao(nome) {
      return screen.getByRole('button', { name: nome });
    }

    function semPortugues() {
      expect(portuguesNoEcra(DADOS)).toEqual([]);
      expect(chavesCruas(PREFIXOS)).toEqual([]);
    }

    async function abreVista(rotulo) {
      await abrePagina();
      await accaoQueRecarrega(() => fireEvent.click(botao(rotulo)));
    }

    it('em ingles a vista de mes, a legenda, os filtros e o titulo ficam em ingles', async () => {
      useUiStore.setState({ lang: 'en' });
      await abrePagina();
      expect(screen.getByText('November 2026')).toBeInTheDocument();
      expect(screen.getByText('Manage availability and bookings')).toBeInTheDocument();
      ['Month', 'Week', 'Day'].forEach((n) => expect(botao(n)).toBeInTheDocument());
      ['Confirmed', 'Pending', 'Checked In', 'Checked Out', 'Sold by staff member'].forEach((n) => {
        expect(screen.getByText(n)).toBeInTheDocument();
      });
      expect(screen.getByLabelText('By unit')).toBeInTheDocument();
      expect(screen.getByLabelText('By guide')).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'All units' })).toBeInTheDocument();
      expect(screen.getByRole('option', { name: 'All guides' })).toBeInTheDocument();
      /* cabecalho da coluna do dia e inicial do dia da semana (24/11/2026 e terca: T) */
      expect(document.querySelector('thead th').textContent).toBe('Day');
      expect(document.querySelectorAll('tbody tr')[23].querySelector('td').textContent).toBe('24T');
      expect(screen.getAllByText('Blocked').length).toBeGreaterThan(1);
      /* a dica do vendedor e o estado vem traduzidos */
      expect(screen.getByTitle('Beta Costa · Pending · Sold by Rui Mar')).toBeInTheDocument();
      semPortugues();
    });

    it('em portugues a vista de mes le como sempre: Novembro, legenda, estado gravado na dica', async () => {
      await abrePagina();
      expect(screen.getByText('Novembro 2026')).toBeInTheDocument();
      expect(screen.getByText('Gerir disponibilidade e reservas')).toBeInTheDocument();
      ['Mês', 'Semana', 'Dia'].forEach((n) => expect(botao(n)).toBeInTheDocument());
      ['Confirmada', 'Pendente', 'Check-in', 'Check-out', 'Vendido por colaborador'].forEach((n) => {
        expect(screen.getByText(n)).toBeInTheDocument();
      });
      expect(document.querySelectorAll('tbody tr')[23].querySelector('td').textContent).toBe('24T');
      expect(screen.getByTitle('Beta Costa · pending · Vendido por Rui Mar')).toBeInTheDocument();
      expect(screen.getAllByText('Bloq.').length).toBeGreaterThan(0);
    });

    it('os nomes dos meses seguem a lingua: November, novembro, Dezember', async () => {
      const esperado = { en: 'November 2026', pt: 'Novembro 2026', de: 'November 2026', nl: 'november 2026' };
      for (const [lang, texto] of Object.entries(esperado)) {
        useUiStore.setState({ lang });
        const { unmount } = renderPagina();
        await esperaCarregar();
        expect(screen.getByText(texto)).toBeInTheDocument();
        unmount();
      }
      useUiStore.setState({ lang: 'de' });
      renderPagina();
      await esperaCarregar();
      /* um mes a frente: Dezember */
      await accaoQueRecarrega(() => fireEvent.click(botoesNav().seguinte));
      expect(screen.getByText('Dezember 2026')).toBeInTheDocument();
    });

    it('em portugues Marco continua a escrever-se como hoje', async () => {
      fixaHoje(2026, 3, 10);
      await abrePagina();
      expect(screen.getByText('Marco 2026')).toBeInTheDocument();
    });

    it('em ingles a vista de semana mostra os dias e o intervalo na lingua; em pt como sempre', async () => {
      useUiStore.setState({ lang: 'en' });
      await abreVista('Week');
      expect(dias()).toEqual(['23Mon', '24Tue', '25Wed', '26Thu', '27Fri', '28Sat', '29Sun']);
      expect(screen.getByText('23 - 29 Nov 2026')).toBeInTheDocument();
      expect(document.querySelector('thead th').textContent).toBe('Unit');
      expect(screen.getByText('Blocked', { selector: 'div' })).toBeInTheDocument();
      expect(screen.getByText('3/6 spots')).toBeInTheDocument();
      expect(screen.getAllByTitle('Alfa Silva · Confirmed')).toHaveLength(3);
      semPortugues();
      cleanup();

      useUiStore.setState({ lang: 'pt' });
      await abreVista('Semana');
      expect(dias()).toEqual(['23Seg', '24Ter', '25Qua', '26Qui', '27Sex', '28Sáb', '29Dom']);
      expect(screen.getByText('23 - 29 Nov 2026')).toBeInTheDocument();
      expect(screen.getByText('3/6 vagas')).toBeInTheDocument();
    });

    it('uma semana que atravessa dois meses usa as abreviaturas dos meses da lingua', async () => {
      fixaHoje(2026, 12, 29);
      useUiStore.setState({ lang: 'en' });
      await abreVista('Week');
      expect(screen.getByText('28 Dec - 3 Jan 2027')).toBeInTheDocument();
    });

    it('em ingles o detalhe da reserva mostra montante e datas no formato da lingua e os botoes traduzidos', async () => {
      useUiStore.setState({ lang: 'en' });
      await abreVista('Week');
      fireEvent.click(screen.getAllByTitle('Alfa Silva · Confirmed')[0]);
      const modal = within(screen.getByRole('dialog'));
      expect(modal.getByText('Booking details')).toBeInTheDocument();
      expect(modal.getByText('24/11/2026')).toBeInTheDocument();
      expect(modal.getByText('27/11/2026')).toBeInTheDocument();
      expect(modal.getByText(/€12,345/)).toBeInTheDocument();
      expect(modal.getByText('Paid')).toBeInTheDocument();
      expect(modal.getByText('Guests')).toBeInTheDocument();
      expect(modal.getByText('Unit')).toBeInTheDocument();
      ['Check-in', 'Cancel'].forEach((n) => expect(modal.getByRole('button', { name: n })).toBeInTheDocument());
      /* o X do cabecalho e o botao do rodape */
      expect(modal.getAllByRole('button', { name: 'Close' })).toHaveLength(2);
      semPortugues();

      /* o valor gravado e o de sempre */
      fireEvent.click(modal.getByRole('button', { name: 'Check-in' }));
      await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('r1', 'checked_in'));
      expect(updateReservation).not.toHaveBeenCalled();
    });

    it('Cancelar no detalhe muda o estado pela rota de estado e nao pela edicao', async () => {
      await abreVista('Semana');
      fireEvent.click(screen.getAllByTitle('Alfa Silva · Confirmada')[0]);
      const modal = within(screen.getByRole('dialog'));
      fireEvent.click(modal.getByRole('button', { name: 'Cancelar' }));
      await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('r1', 'cancelled'));
      expect(updateReservation).not.toHaveBeenCalled();
    });

    it('Check-in no detalhe muda o estado pela rota de estado', async () => {
      await abreVista('Semana');
      fireEvent.click(screen.getAllByTitle('Alfa Silva · Confirmada')[0]);
      const modal = within(screen.getByRole('dialog'));
      fireEvent.click(modal.getByRole('button', { name: 'Check-in' }));
      await waitFor(() => expect(changeStatus).toHaveBeenCalledWith('r1', 'checked_in'));
      expect(updateReservation).not.toHaveBeenCalled();
    });

    it('se o servidor recusa a transicao, o detalhe mostra o motivo', async () => {
      changeStatus.mockRejectedValue({ response: { data: { error: 'Transição não permitida', code: 'INVALID_TRANSITION' } } });
      await abreVista('Semana');
      fireEvent.click(screen.getAllByTitle('Alfa Silva · Confirmada')[0]);
      const modal = within(screen.getByRole('dialog'));
      fireEvent.click(modal.getByRole('button', { name: 'Cancelar' }));
      expect(await screen.findByText('Transição não permitida')).toBeInTheDocument();
    });

    it('em portugues o detalhe da reserva le como sempre: datas gravadas e montante pt-PT', async () => {
      await abreVista('Semana');
      fireEvent.click(screen.getAllByTitle('Alfa Silva · Confirmada')[0]);
      const modal = within(screen.getByRole('dialog'));
      expect(modal.getByText('Detalhe da reserva')).toBeInTheDocument();
      expect(modal.getByText('2026-11-24')).toBeInTheDocument();
      expect(modal.getByText('2026-11-27')).toBeInTheDocument();
      expect(modal.getByText(normaliza(`€${Number(12345).toLocaleString('pt-PT')}`), { exact: false })).toBeInTheDocument();
      expect(modal.getByText('Pago')).toBeInTheDocument();
      expect(modal.getAllByRole('button', { name: 'Fechar' })).toHaveLength(2);
    });

    it('em ingles a vista de dia mostra reservas, bloqueios e disponibilidade em ingles', async () => {
      useUiStore.setState({ lang: 'en' });
      await abreVista('Day');
      expect(screen.getAllByText('24 November 2026')).toHaveLength(2);
      const azul = within(screen.getByText('Quarto Azul', { selector: 'p' }).closest('div.bg-white'));
      expect(azul.getByText(/Confirmed · 3 guests · €12,345 · 3 spots left/)).toBeInTheDocument();
      const verde = within(screen.getByText('Quarto Verde', { selector: 'p' }).closest('div.bg-white'));
      expect(verde.getByText('Blocked')).toBeInTheDocument();
      expect(verde.getByRole('button', { name: 'Unblock' })).toBeInTheDocument();
      semPortugues();
    });

    it('em portugues a vista de dia le como sempre', async () => {
      await abreVista('Dia');
      expect(screen.getByText('24 de Novembro de 2026')).toBeInTheDocument();
      expect(screen.getByText('24 Novembro 2026')).toBeInTheDocument();
      expect(screen.getByText(normaliza(`Confirmada · 3 pax · €${Number(12345).toLocaleString('pt-PT')} · 3 vagas restantes`))).toBeInTheDocument();
    });

    it('em ingles o dia livre e o bloqueio ficam em ingles e gravam os mesmos valores', async () => {
      useUiStore.setState({ lang: 'en' });
      await abrePagina();
      /* dia 28, unidade 1 (livre) */
      fireEvent.click(document.querySelectorAll('tbody tr')[27].querySelectorAll('td')[1]);
      const livre = within(screen.getByRole('dialog'));
      expect(livre.getByText('Free day')).toBeInTheDocument();
      expect(livre.getByText('What would you like to do in Quarto Azul on 28/11/2026?')).toBeInTheDocument();
      expect(livre.getByRole('button', { name: 'Create booking' })).toBeInTheDocument();
      semPortugues();

      fireEvent.click(livre.getByRole('button', { name: 'Block dates' }));
      const bloqueio = within(screen.getByRole('dialog'));
      expect(bloqueio.getByRole('heading', { name: 'Block dates' })).toBeInTheDocument();
      expect(bloqueio.getByLabelText('Start date')).toBeInTheDocument();
      expect(bloqueio.getByLabelText('End date')).toBeInTheDocument();
      expect(bloqueio.getByLabelText('Reason (optional)')).toHaveAttribute('placeholder', 'Maintenance, own use...');
      semPortugues();
      fireEvent.click(bloqueio.getByRole('button', { name: 'Block' }));
      await waitFor(() => expect(createBlockedDates).toHaveBeenCalledWith({ unit_id: 'u1', dates: ['2026-11-28'], reason: null }));
    });

    it('em ingles os filtros de unidade e de guia mantem os valores gravados', async () => {
      useUiStore.setState({ lang: 'en' });
      await abrePagina();
      fireEvent.change(screen.getByLabelText('By unit'), { target: { value: 'u2' } });
      expect([...document.querySelectorAll('thead th')].slice(1).map((th) => th.querySelector('div').textContent)).toEqual(['Quarto Verde']);
      /* na semana o filtro de guia tambem esconde unidades: u2 nao tem reservas do guia g1 */
      await accaoQueRecarrega(() => fireEvent.click(botao('Week')));
      fireEvent.change(screen.getByLabelText('By guide'), { target: { value: 'g1' } });
      expect(screen.getByText('No active units.')).toBeInTheDocument();
      semPortugues();
    });
  });

  describe('estilo Mare', () => {
    function fixaHoje(ano, mes, dia) {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(ano, mes - 1, dia, 12, 0, 0));
    }

    it('mostra o sobretitulo da area Operacao', async () => {
      await abrePagina();
      expect(document.querySelector('[data-eyebrow]').textContent).toBe('Operação');
    });

    it('o seletor Mes/Semana/Dia e uma pilula numa pista e marca a vista activa', async () => {
      await abrePagina();
      const mes = screen.getByRole('button', { name: 'Mês' });
      const semana = screen.getByRole('button', { name: 'Semana' });
      const pista = mes.parentElement;
      expect(pista.className).toContain('rounded-full');
      expect(pista.className).toContain('border-mare-card');
      expect(mes).toHaveAttribute('aria-pressed', 'true');
      expect(mes.className).toContain('bg-ocean-900');
      expect(semana).toHaveAttribute('aria-pressed', 'false');
      await accaoQueRecarrega(() => fireEvent.click(semana));
      expect(screen.getByRole('button', { name: 'Semana' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Mês' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('as setas de navegacao sao botoes redondos de 44 px com nome acessivel', async () => {
      await abrePagina();
      const { anterior, seguinte } = botoesNav();
      expect(anterior).toHaveAttribute('aria-label', 'Período anterior');
      expect(seguinte).toHaveAttribute('aria-label', 'Período seguinte');
      [anterior, seguinte].forEach((b) => {
        expect(b.className).toContain('rounded-full');
        expect(b.className).toContain('w-11');
        expect(b.className).toContain('h-11');
      });
    });

    it('a legenda e os filtros estao num cartao Mare', async () => {
      await abrePagina();
      const barra = screen.getByTestId('calendar-toolbar');
      expect(barra.className).toContain('border-mare-card');
      expect(barra.className).toContain('rounded-[18px]');
      expect(within(barra).getByText('Confirmada')).toBeInTheDocument();
      expect(within(barra).getByDisplayValue('Todos os guias')).toBeInTheDocument();
    });

    it('a grelha do mes usa a borda de cartao Mare e o cabecalho Mare', async () => {
      await abrePagina();
      const tabela = document.querySelector('table');
      expect(tabela.parentElement.className).toContain('border-mare-card');
      expect(tabela.parentElement.className).toContain('rounded-[18px]');
      expect(tabela.querySelector('thead tr').className).toContain('bg-mare-head');
      expect(tabela.querySelector('tbody td').className).toContain('border-mare-card');
    });

    it('o dia de hoje no mes tem marca areia e pistas que nao sao so cor (negrito e aria-current)', async () => {
      fixaHoje(2026, 11, 24);
      await abrePagina();
      const hoje = document.querySelectorAll('tbody tr')[23].querySelector('td');
      expect(hoje).toHaveAttribute('aria-current', 'date');
      expect(hoje.className).toContain('bg-sand-50');
      expect(hoje.querySelector('.font-bold').textContent).toBe('24');
      expect(hoje.querySelector('.bg-sand-500')).not.toBeNull();
      expect(document.querySelectorAll('[aria-current="date"]')).toHaveLength(1);
    });

    it('na semana a coluna de hoje tem a mesma marca', async () => {
      fixaHoje(2026, 11, 24);
      await abreSemana();
      const cab = document.querySelector('[aria-current="date"]');
      expect(cab.tagName).toBe('TH');
      expect(cab.className).toContain('bg-sand-50');
      expect(cab.querySelector('.font-bold').textContent).toBe('24');
    });
  });
});
