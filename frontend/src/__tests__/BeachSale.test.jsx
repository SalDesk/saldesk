import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BeachSale from '../pages/BeachSale';
import { listUnits } from '../services/unitsService';
import { createReservation } from '../services/reservationsService';
import { getPickupsAvailability } from '../services/pickupsService';
import { getMyProfile } from '../services/staffService';
import { comissaoDe } from '../utils/comissoes';
import useUiStore from '../store/uiStore';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

/* Sem rede: servicos simulados. O seletor de buggys e testado a parte. */
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));
vi.mock('../services/reservationsService', () => ({ createReservation: vi.fn() }));
vi.mock('../services/pickupsService', () => ({ getPickupsAvailability: vi.fn(() => new Promise(() => {})) }));
vi.mock('../services/staffService', () => ({ getMyProfile: vi.fn().mockResolvedValue({ commission_pct: 12 }) }));
vi.mock('../components/fleet/FleetSelector', () => ({ default: () => null }));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

/* O TourForm grava os horarios como objetos { time, capacity }; descricoes antigas
   podem ter texto simples. A pagina tem de aceitar as duas formas. */
function tour(meta) {
  return {
    id: 't1',
    name: 'Buggy Tour',
    base_price: 40,
    capacity: 8,
    is_active: true,
    description: JSON.stringify(meta),
    images: [],
  };
}

const escreverEmail = () => fireEvent.change(document.querySelector('input[type="email"]'), { target: { value: 'ana@exemplo.cv' } });

async function abrirPassoDois(unidade) {
  listUnits.mockResolvedValue([unidade]);
  render(
    <MemoryRouter future={FUTURE}>
      <BeachSale />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /Buggy Tour/ }));
  return screen.findByText('Horário');
}

describe('BeachSale: horários do tour', () => {
  let errSpy;
  let warnSpy;

  beforeEach(() => {
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    const erros = errSpy.mock.calls.length;
    const avisos = warnSpy.mock.calls.length;
    errSpy.mockRestore();
    warnSpy.mockRestore();
    cleanup();
    expect(erros).toBe(0);
    expect(avisos).toBe(0);
  });

  it('mostra os horários por omissao quando o tour não tem hora definida', async () => {
    await abrirPassoDois(tour({}));
    for (const hora of ['09:00', '11:00', '14:00', '16:00']) {
      expect(screen.getByRole('button', { name: hora })).toBeTruthy();
    }
  });

  it('sem hora de início usa os horários configurados (time_slots) em vez dos por omissao', async () => {
    await abrirPassoDois(tour({ time_slots: [{ time: '10:00', capacity: 6 }, { time: '15:30', capacity: 4 }] }));
    for (const hora of ['10:00', '15:30']) {
      expect(screen.getByRole('button', { name: hora })).toBeTruthy();
    }
    for (const hora of ['09:00', '11:00', '14:00', '16:00']) {
      expect(screen.queryByRole('button', { name: hora })).toBeNull();
    }
  });

  it('time_slots sem nenhuma hora válida volta aos horários por omissao', async () => {
    await abrirPassoDois(tour({ time_slots: [{ capacity: 3 }, null, ''] }));
    for (const hora of ['09:00', '11:00', '14:00', '16:00']) {
      expect(screen.getByRole('button', { name: hora })).toBeTruthy();
    }
  });

  /* Com horarios configurados, o servidor so aceita essas horas (INVALID_TIME_SLOT para outra):
     a hora de inicio solta so se mostra se for tambem um dos horarios */
  it('com horários em texto simples mostra só esses horários, não a hora de início solta', async () => {
    await abrirPassoDois(tour({ start_time: '08:30', time_slots: ['10:00', '15:00'] }));
    for (const hora of ['10:00', '15:00']) {
      expect(screen.getByRole('button', { name: hora })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: '08:30' })).toBeNull();
    expect(screen.queryByRole('button', { name: '09:00' })).toBeNull();
  });

  it('não rebenta com horários em objeto { time, capacity } e mostra a hora de cada um', async () => {
    await abrirPassoDois(
      tour({
        start_time: '08:30',
        time_slots: [{ time: '10:00', capacity: 6 }, { time: '15:00', capacity: 4 }],
      }),
    );
    for (const hora of ['10:00', '15:00']) {
      expect(screen.getByRole('button', { name: hora })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: '08:30' })).toBeNull();
  });

  it('ignora horários sem hora e não repete a hora de início quando ela e um dos horários', async () => {
    await abrirPassoDois(
      tour({
        start_time: '08:30',
        time_slots: [{ time: '08:30', capacity: 6 }, { capacity: 3 }, null, '', { time: '10:00', capacity: 2 }],
      }),
    );
    expect(screen.getAllByRole('button', { name: '08:30' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy();
  });

  it('sem horários configurados mostra a hora de início do tour', async () => {
    await abrirPassoDois(tour({ start_time: '08:30' }));
    expect(screen.getByRole('button', { name: '08:30' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '09:00' })).toBeNull();
  });

  it('selecionar um horário em objeto marca-o como escolhido', async () => {
    await abrirPassoDois(
      tour({ start_time: '08:30', time_slots: [{ time: '10:00', capacity: 6 }] }),
    );
    const botao = screen.getByRole('button', { name: '10:00' });
    expect(botao.className).not.toContain('bg-turquoise-500');
    fireEvent.click(botao);
    expect(screen.getByRole('button', { name: '10:00' }).className).toContain('bg-turquoise-500');
  });
});

describe('BeachSale: opções da actividade', () => {
  let errSpy;
  let warnSpy;

  const OPCOES = [
    { id: 'o2', name_pt: 'Grupo privado', name_en: 'Private group', type: 'per_group', price: 200 },
    { id: 'o1', name_pt: 'Por pessoa', name_en: 'Per person', type: 'per_person', price: 50, price_child: 30 },
    { id: 'o3', name_pt: 'Buggy 2h', name_en: 'Buggy 2h', type: 'per_vehicle', price: 90, seats: 2 },
  ];

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    createReservation.mockReset().mockResolvedValue({ id: 'r1' });
    getPickupsAvailability.mockReset().mockResolvedValue([]);
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    const erros = errSpy.mock.calls.length;
    const avisos = warnSpy.mock.calls.length;
    errSpy.mockRestore();
    warnSpy.mockRestore();
    cleanup();
    expect(erros).toBe(0);
    expect(avisos).toBe(0);
  });

  /* Botoes - e + do contador com esta etiqueta */
  function contador(etiqueta) {
    const [menos, mais] = within(screen.getByText(etiqueta).parentElement).getAllByRole('button');
    return { menos, mais, valor: () => Number(within(screen.getByText(etiqueta).parentElement).getByText(/^\d+$/).textContent) };
  }

  async function confirmar() {
    fireEvent.click(screen.getByRole('button', { name: '09:00' }));
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    fireEvent.change(await screen.findByPlaceholderText('Nome e apelido do cliente'), { target: { value: 'Ana Lima' } });
    escreverEmail();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ }));
    await waitFor(() => expect(createReservation).toHaveBeenCalledTimes(1));
    return createReservation.mock.calls[0][0];
  }

  it('sem email diz que falta o email e não envia (o servidor recusava com "Campos obrigatórios em falta")', async () => {
    listUnits.mockResolvedValue([tour()]);
    render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Buggy Tour/ }));
    fireEvent.click(await screen.findByRole('button', { name: '09:00' }));
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    fireEvent.change(await screen.findByPlaceholderText('Nome e apelido do cliente'), { target: { value: 'Ana Lima' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ }));
    expect(await screen.findByText('Email do cliente obrigatório.')).toBeInTheDocument();
    expect(createReservation).not.toHaveBeenCalled();
  });

  it('a lista mostra "desde" com o preço da opção mais barata', async () => {
    listUnits.mockResolvedValue([tour({ options: OPCOES })]);
    render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
    const cartao = await screen.findByRole('button', { name: /Buggy Tour/ });
    expect(within(cartao).getByText('desde')).toBeTruthy();
    expect(within(cartao).getByText('€50')).toBeTruthy();
    expect(within(cartao).getByText('por pessoa')).toBeTruthy();
    expect(within(cartao).queryByText('€40')).toBeNull();
  });

  it('mostra as opções do tour escolhido, comeca na mais barata e envia option_id', async () => {
    await abrirPassoDois(tour({ options: OPCOES, time_slots: [{ time: '09:00', capacity: 8 }] }));
    for (const nome of ['Grupo privado', 'Por pessoa', 'Buggy 2h']) {
      expect(screen.getByRole('button', { name: new RegExp(nome) })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: /Por pessoa/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Veículos')).toBeNull();
    fireEvent.click(contador('Adultos').mais);
    expect(screen.getAllByText('€100').length).toBeGreaterThan(0);
    const corpo = await confirmar();
    expect(corpo).toMatchObject({ unit_id: 't1', guests: 2, option_id: 'o1' });
    expect(corpo).not.toHaveProperty('total_amount');
    expect(corpo).not.toHaveProperty('vehicles');
  });

  it('opção por veiculo: contador de veiculos com o mínimo pelas pessoas e preço pelos veiculos', async () => {
    await abrirPassoDois(tour({ options: OPCOES, time_slots: [{ time: '09:00', capacity: 8 }] }));
    fireEvent.click(screen.getByRole('button', { name: /Buggy 2h/ }));
    for (let i = 0; i < 4; i += 1) fireEvent.click(contador('Adultos').mais);
    expect(contador('Veículos').valor()).toBe(3);
    expect(contador('Veículos').menos.disabled).toBe(true);
    expect(screen.getAllByText('€270').length).toBeGreaterThan(0);
    fireEvent.click(contador('Veículos').mais);
    expect(contador('Veículos').valor()).toBe(4);
    expect(screen.getAllByText('€360').length).toBeGreaterThan(0);
    const corpo = await confirmar();
    expect(corpo).toMatchObject({ unit_id: 't1', guests: 5, option_id: 'o3', vehicles: 4 });
    expect(corpo).not.toHaveProperty('total_amount');
  });

  it('as crianças contam como pessoas (sem preço de criança neste ecrã)', async () => {
    await abrirPassoDois(tour({ options: OPCOES, time_slots: [{ time: '09:00', capacity: 8 }] }));
    fireEvent.click(contador('Crianças').mais);
    expect(screen.getAllByText('€100').length).toBeGreaterThan(0);
  });

  it('tour sem opções continua igual: preço por pessoa e sem option_id', async () => {
    listUnits.mockResolvedValue([tour({ time_slots: [{ time: '09:00', capacity: 8 }] })]);
    render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
    const cartao = await screen.findByRole('button', { name: /Buggy Tour/ });
    expect(within(cartao).getByText('€40')).toBeTruthy();
    expect(within(cartao).getByText('/pessoa')).toBeTruthy();
    fireEvent.click(cartao);
    await screen.findByText('Horário');
    expect(screen.queryByText('Opção')).toBeNull();
    const corpo = await confirmar();
    expect(corpo).toMatchObject({ unit_id: 't1', guests: 1 });
    expect(corpo).not.toHaveProperty('total_amount');
    expect(corpo).not.toHaveProperty('option_id');
    expect(corpo).not.toHaveProperty('vehicles');
  });

  /* Sem start_time o servidor recusa a venda de um tour com horarios (INVALID_TIME_SLOT) */
  it('tour com horários envia a hora escolhida como start_time', async () => {
    await abrirPassoDois(tour({ time_slots: [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: 8 }] }));
    const corpo = await confirmar();
    expect(corpo.start_time).toBe('09:00');
  });

  it('tour sem horários não envia start_time (a hora fica só nas notas)', async () => {
    await abrirPassoDois(tour({}));
    const corpo = await confirmar();
    expect(corpo).not.toHaveProperty('start_time');
    expect(corpo.notes_internal).toContain('Hora: 09:00');
  });
});

describe('BeachSale: lingua do painel', () => {
  let errSpy;
  let warnSpy;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    createReservation.mockReset().mockResolvedValue({ id: 'r1' });
    getPickupsAvailability.mockReset().mockResolvedValue([]);
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    errSpy.mockRestore();
    warnSpy.mockRestore();
    cleanup();
    useUiStore.setState({ lang: 'pt' });
  });

  const GRANDE = { ...tour({ time_slots: [{ time: '09:00', capacity: 8 }] }), base_price: 1234 };

  async function venderAteAoFim({ continuar, nome, placeholder, confirmar }) {
    listUnits.mockResolvedValue([GRANDE]);
    render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Buggy Tour/ }));
    fireEvent.click(await screen.findByRole('button', { name: '09:00' }));
    fireEvent.click(screen.getByRole('button', { name: continuar }));
    fireEvent.change(await screen.findByPlaceholderText(placeholder), { target: { value: nome } });
    escreverEmail();
    fireEvent.click(screen.getByRole('button', { name: confirmar }));
    await waitFor(() => expect(createReservation).toHaveBeenCalledTimes(1));
    return createReservation.mock.calls[0][0];
  }

  it('o botao de lingua do cabecalho passa os passos para ingles e para portugues', async () => {
    listUnits.mockResolvedValue([GRANDE]);
    render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Buggy Tour/ }));
    expect(await screen.findByText('Passo 2 de 3 — Data e grupo')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'en' }));
    expect(screen.getByText('Step 2 of 3 — Date and group')).toBeTruthy();
    expect(screen.getByText('Group size')).toBeTruthy();
    expect(screen.getAllByText('€1,234').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'pt' }));
    expect(screen.getByText('Passo 2 de 3 — Data e grupo')).toBeTruthy();
    expect(screen.getAllByText('€1234').length).toBeGreaterThan(0);
  });

  it('em ingles os tres passos e o fim nao tem portugues nem chaves cruas', async () => {
    useUiStore.setState({ lang: 'en' });
    listUnits.mockResolvedValue([GRANDE]);
    render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
    await screen.findByText('Select the tour');
    expect(portuguesNoEcra(['Buggy Tour'])).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: /Buggy Tour/ }));
    await screen.findByText('Group size');
    expect(portuguesNoEcra(['Buggy Tour'])).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '09:00' }));
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    fireEvent.change(await screen.findByPlaceholderText('Customer first and last name'), { target: { value: 'Ana Lima' } });
    expect(portuguesNoEcra(['Buggy Tour', 'Ana Lima'])).toEqual([]);
    escreverEmail();
    fireEvent.click(screen.getByRole('button', { name: /Confirm booking/ }));
    /* o titulo do ecra final e o aviso partilham agora o mesmo texto: procura o titulo */
    expect((await screen.findAllByText('Booking confirmed')).some(e => e.tagName === 'P' && e.className.includes('text-2xl'))).toBe(true);
    expect(portuguesNoEcra(['Buggy Tour', 'Ana Lima'])).toEqual([]);
    expect(chavesCruas(['beachSeller', 'staff', 'opcoesActividade'])).toEqual([]);
  });

  it('a confirmacao por WhatsApp ao cliente fica em portugues com o painel em ingles', async () => {
    const texto = (a) => decodeURIComponent(a.getAttribute('href').split('?text=')[1]);
    async function ate(nomeLink, lang, tel) {
      useUiStore.setState({ lang });
      listUnits.mockResolvedValue([GRANDE]);
      render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
      fireEvent.click(await screen.findByRole('button', { name: /Buggy Tour/ }));
      fireEvent.click(await screen.findByRole('button', { name: '09:00' }));
      fireEvent.click(screen.getByRole('button', { name: lang === 'pt' ? /Continuar/ : /Continue/ }));
      fireEvent.change(await screen.findByPlaceholderText(lang === 'pt' ? 'Nome e apelido do cliente' : 'Customer first and last name'), { target: { value: 'Ana Lima' } });
      fireEvent.change(screen.getAllByPlaceholderText('+238 900 0000')[0], { target: { value: tel } });
      escreverEmail();
      fireEvent.click(screen.getByRole('button', { name: lang === 'pt' ? /Confirmar reserva/ : /Confirm booking/ }));
      return texto(await screen.findByRole('link', { name: nomeLink }));
    }
    const emPt = await ate(/WhatsApp/, 'pt', '+238 911 1111');
    cleanup();
    const emEn = await ate(/WhatsApp/, 'en', '+238 911 1111');
    expect(emPt).toMatch(/^Olá Ana Lima! A sua reserva para Buggy Tour no dia (Dom|Seg|Ter|Qua|Qui|Sex|Sab) \d+ (Jan|Fev|Mar|Abr|Mai|Jun|Jul|Ago|Set|Out|Nov|Dez) às 09:00 está confirmada\. Até breve!$/);
    expect(emEn).toBe(emPt);
  });

  it('uma venda feita em ingles envia o mesmo corpo que em portugues', async () => {
    const pt = await venderAteAoFim({ continuar: /Continuar/, nome: 'Ana Lima', placeholder: 'Nome e apelido do cliente', confirmar: /Confirmar reserva/ });
    cleanup();
    createReservation.mockClear();
    useUiStore.setState({ lang: 'en' });
    const en = await venderAteAoFim({ continuar: /Continue/, nome: 'Ana Lima', placeholder: 'Customer first and last name', confirmar: /Confirm booking/ });
    expect(en).toEqual(pt);
    expect(en).toMatchObject({ unit_id: 't1', payment_method: 'cash' });
    expect(en).not.toHaveProperty('total_amount');
  });
});

describe('BeachSale: local de recolha e total do servidor', () => {
  const HORARIOS = { time_slots: [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: 8 }] };
  const local = (over) => ({
    pickup_point_id: 'p1', name: 'Hotel Morabeza', address: null, minutes_before: 30, pickup_time: '08:30',
    price: 5, quota: null, remaining: null, price_basis: 'person', ...over,
  });
  const GRAVADA = { id: 'r1', total_price: 51.5, pickup_name: 'Hotel Morabeza', pickup_time: '08:30:00' };
  const AVISO = 'O local escolhido já não está disponível para esta reserva. Escolha outro local ou «Sem recolha».';

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    createReservation.mockReset().mockResolvedValue(GRAVADA);
    getPickupsAvailability.mockReset().mockResolvedValue([local()]);
  });
  afterEach(() => {
    cleanup();
    getPickupsAvailability.mockReset().mockImplementation(() => new Promise(() => {}));
  });

  const hora = (h) => fireEvent.click(screen.getByRole('button', { name: h }));
  const maisAdultos = () => fireEvent.click(within(screen.getByText('Adultos').parentElement).getAllByRole('button')[1]);
  const escolher = (id) => fireEvent.change(screen.getByLabelText('Local de recolha'), { target: { value: id } });
  const continuar = () => fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
  const confirmar = () => fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ }));
  async function preencherCliente() {
    fireEvent.change(await screen.findByPlaceholderText('Nome e apelido do cliente'), { target: { value: 'Ana Lima' } });
    escreverEmail();
    fireEvent.change(screen.getByPlaceholderText('+238 900 0000'), { target: { value: '+238 911 1111' } });
  }
  async function ateAoCliente() {
    await abrirPassoDois(tour(HORARIOS));
    hora('09:00');
    await screen.findByLabelText('Local de recolha');
    escolher('p1');
    continuar();
    await preencherCliente();
  }

  it('a lista aparece depois da hora e o total estimado inclui a recolha, numa linha propria', async () => {
    await abrirPassoDois(tour(HORARIOS));
    expect(getPickupsAvailability).not.toHaveBeenCalled();
    hora('09:00');
    expect(await screen.findByLabelText('Local de recolha')).toHaveValue('');
    expect(getPickupsAvailability).toHaveBeenCalledWith('t1', expect.objectContaining({ time: '09:00', lang: 'pt' }));
    expect(screen.getByText('Total estimado').parentElement).toHaveTextContent('€40');
    maisAdultos();
    escolher('p1');
    expect(screen.getByText('Total estimado').parentElement).toHaveTextContent('€90');
    expect(screen.getByText('Local de recolha: €10')).toBeInTheDocument();
    expect(screen.getByText('Comissão estimada')).toBeInTheDocument();
  });

  it('tour sem horarios pede os locais so com o dia', async () => {
    await abrirPassoDois(tour({}));
    await screen.findByLabelText('Local de recolha');
    expect(getPickupsAvailability).toHaveBeenCalledTimes(1);
    expect(getPickupsAvailability.mock.calls[0][1].time).toBeUndefined();
  });

  it('sem locais nao mostra nada e nao envia pickup_point_id', async () => {
    getPickupsAvailability.mockResolvedValue([]);
    await abrirPassoDois(tour(HORARIOS));
    hora('09:00');
    await waitFor(() => expect(getPickupsAvailability).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText(/recolha/i)).not.toBeInTheDocument());
    continuar();
    await preencherCliente();
    confirmar();
    await screen.findByText('Total cobrado');
    expect(createReservation.mock.calls[0][0]).not.toHaveProperty('pickup_point_id');
  });

  it('envia o local sem total; o fim mostra o total, a comissao e a recolha da resposta', async () => {
    await ateAoCliente();
    expect(screen.getByText('Total estimado: €45')).toBeInTheDocument();
    expect(screen.getByText('Comissão estimada nesta reserva')).toBeInTheDocument();
    expect(screen.getByText('Hotel')).toBeInTheDocument();
    confirmar();
    const linha = await screen.findByText('Total cobrado');
    const corpo = createReservation.mock.calls[0][0];
    expect(corpo).toMatchObject({ unit_id: 't1', start_time: '09:00', pickup_point_id: 'p1' });
    expect(corpo).not.toHaveProperty('total_amount');
    expect(linha.parentElement).toHaveTextContent('€51.50'); // o do servidor, nao os 45 da estimativa
    expect(screen.getByText('12% de €51.50')).toBeInTheDocument();
    expect(screen.getByText('Ganhaste nesta reserva').parentElement).toHaveTextContent('€6.18'); // 12% de 51,50
    expect(screen.getByText('Local de recolha').parentElement).toHaveTextContent('Hotel Morabeza · 08:30');
    const mensagem = decodeURIComponent(screen.getByRole('link', { name: /WhatsApp/ }).getAttribute('href'));
    expect(mensagem).toContain('está confirmada. Local de recolha: Hotel Morabeza, às 08:30. Até breve!');
  });

  it('o local deixa de chegar para o grupo: avisa e nao deixa continuar', async () => {
    getPickupsAvailability.mockResolvedValue([local({ quota: 1, remaining: 1 })]);
    await abrirPassoDois(tour(HORARIOS));
    hora('09:00');
    await screen.findByLabelText('Local de recolha');
    escolher('p1');
    maisAdultos();
    expect(screen.getByRole('alert')).toHaveTextContent(AVISO);
    continuar();
    expect(screen.queryByPlaceholderText('Nome e apelido do cliente')).not.toBeInTheDocument();
    escolher('');
    continuar();
    expect(await screen.findByPlaceholderText('Nome e apelido do cliente')).toBeInTheDocument();
  });

  it('a lista falha: diz, repete, e a venda segue sem recolha', async () => {
    getPickupsAvailability.mockRejectedValueOnce(new Error('rede'));
    await abrirPassoDois(tour(HORARIOS));
    hora('09:00');
    expect(await screen.findByText(/Não foi possível carregar os locais de recolha/)).toBeInTheDocument();
    continuar();
    await preencherCliente();
    confirmar();
    await screen.findByText('Total cobrado');
    expect(createReservation.mock.calls[0][0]).not.toHaveProperty('pickup_point_id');
    cleanup();
    getPickupsAvailability.mockRejectedValueOnce(new Error('rede'));
    await abrirPassoDois(tour(HORARIOS));
    hora('09:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByLabelText('Local de recolha')).toBeInTheDocument();
  });

  it('PICKUP_FULL ao confirmar: mensagem, lista nova no proprio passo e nada do que se escreveu se perde', async () => {
    await ateAoCliente();
    createReservation.mockRejectedValueOnce({
      response: { status: 409, data: { error: 'Este local de recolha já não tem lugares suficientes.', code: 'PICKUP_FULL' } },
    });
    getPickupsAvailability.mockResolvedValue([local({ quota: 1, remaining: 0 }), local({ pickup_point_id: 'p2', name: 'Hotel Belorizonte' })]);
    confirmar();
    expect(await screen.findByText('Este local de recolha já não tem lugares suficientes.')).toBeInTheDocument();
    expect(await screen.findByText(AVISO)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Nome e apelido do cliente')).toHaveValue('Ana Lima');
    confirmar();
    expect(createReservation).toHaveBeenCalledTimes(1);
    escolher('p2');
    confirmar();
    await screen.findByText('Total cobrado');
    expect(createReservation.mock.calls[1][0].pickup_point_id).toBe('p2');
  });

  /* Leva a venda ao passo 3 sem esperar pela lista; devolve os pedidos, para responder a mao */
  async function continuarAntesDaLista() {
    const pedidos = [];
    getPickupsAvailability.mockImplementation(() => new Promise((ok, falha) => { pedidos.push({ ok, falha }); }));
    await abrirPassoDois(tour(HORARIOS));
    hora('09:00');
    expect(screen.getByRole('status')).toHaveTextContent('A carregar os locais de recolha...');
    continuar();
    await preencherCliente();
    return pedidos;
  }

  it('confirmar com a lista ainda a caminho espera por ela', async () => {
    const pedidos = await continuarAntesDaLista();
    confirmar();
    expect(createReservation).not.toHaveBeenCalled();
    pedidos[0].ok([]);
    await waitFor(() => expect(screen.queryByText(/A carregar os locais/)).not.toBeInTheDocument());
    confirmar();
    await screen.findByText('Total cobrado');
  });

  it('a saida fechou entretanto: diz isso e fica tudo o que se escreveu', async () => {
    await ateAoCliente();
    createReservation.mockRejectedValueOnce({ response: { status: 409, data: { error: 'Esta saída está fechada.', code: 'DEPARTURE_CLOSED' } } });
    confirmar();
    expect(await screen.findByText('Esta saída está fechada.')).toHaveAttribute('role', 'alert');
    expect(screen.getByPlaceholderText('Nome e apelido do cliente')).toHaveValue('Ana Lima');
    expect(screen.getByPlaceholderText('+238 900 0000')).toHaveValue('+238 911 1111');
    fireEvent.click(screen.getAllByRole('button')[0]); // voltar ao passo 2: a hora e o local continuam escolhidos
    expect(screen.getByRole('button', { name: '09:00' }).className).toContain('bg-turquoise-500');
    expect(screen.getByLabelText('Local de recolha')).toHaveValue('p1');
  });

  it('recolha na vespera: a lista, o resumo, o fim e a mensagem ao cliente dizem o dia', async () => {
    getPickupsAvailability.mockResolvedValue([local({ pickup_time: '23:00', address: 'Santa Maria' })]);
    createReservation.mockResolvedValue({ ...GRAVADA, pickup_time: '23:00:00', start_time: '05:00:00' });
    await abrirPassoDois(tour({ time_slots: [{ time: '05:00', capacity: 8 }] }));
    hora('05:00');
    const NA_VESPERA = /23:00 na véspera \(\d+ de [a-zç]+\)/;
    expect(await screen.findByRole('option', { name: /^Hotel Morabeza · Santa Maria · 23:00 na véspera \(\d+ de [a-zç]+\) · €5\.00 por pessoa$/ })).toBeInTheDocument();
    escolher('p1');
    continuar();
    await preencherCliente();
    expect(screen.getByText(/^Local de recolha:/)).toHaveTextContent(NA_VESPERA);
    confirmar();
    await screen.findByText('Total cobrado');
    expect(screen.getByText('Local de recolha').parentElement).toHaveTextContent(NA_VESPERA);
    const mensagem = decodeURIComponent(screen.getByRole('link', { name: /WhatsApp/ }).getAttribute('href'));
    expect(mensagem).toMatch(/Local de recolha: Hotel Morabeza, às 23:00 na véspera \(\d+ de [a-zç]+\)\. Até breve!$/);
  });

  describe('tour so com preco privado', () => {
    const privado = (meta) => ({ ...tour({ ...HORARIOS, ...meta }), base_price: 0 });
    const total = () => screen.getByText('Total estimado').parentElement;
    const ESCALOES = [{ pax_min: 1, pax_max: 1, price: 120 }, { pax_min: 2, pax_max: 2, price: 200 }];

    it('o cartao, o resumo e o total sao do grupo; a recolha segue a base do servidor', async () => {
      getPickupsAvailability.mockResolvedValue([local({ price: 20, price_basis: 'vehicle' })]);
      listUnits.mockResolvedValue([privado({ price_private: 150 })]);
      render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
      const cartao = await screen.findByRole('button', { name: /Buggy Tour/ });
      expect(cartao).toHaveTextContent(/€150por grupo$/);
      expect(cartao).not.toHaveTextContent('€0');
      fireEvent.click(cartao);
      expect(await screen.findByText('€150 por grupo')).toBeInTheDocument();
      maisAdultos();
      expect(total()).toHaveTextContent('€1502 pax · por grupo');
      hora('09:00');
      await screen.findByLabelText('Local de recolha');
      escolher('p1');
      expect(total()).toHaveTextContent('€170');
    });

    it('com escaloes: "desde" no cartao, o preco do escalao no total, e sem preco para o grupo diz isso', async () => {
      await abrirPassoDois(privado({ price_tiers: ESCALOES }));
      expect(screen.getByText('desde €120 por grupo')).toBeInTheDocument();
      expect(total()).toHaveTextContent('€120');
      maisAdultos();
      expect(total()).toHaveTextContent('€200');
      maisAdultos();
      expect(screen.getByText('Sem preço para este grupo.')).toBeInTheDocument();
      expect(screen.queryByText(/€0/)).toBeNull();
      hora('09:00');
      continuar();
      expect(screen.queryByPlaceholderText('Nome e apelido do cliente')).toBeNull();
    });
  });

  it('a lista chega depois de sair do passo 2: o campo aparece no passo 3', async () => {
    const pedidos = await continuarAntesDaLista();
    pedidos[0].ok([local()]);
    expect(await screen.findByLabelText('Local de recolha')).toHaveValue('');
    escolher('p1');
    confirmar();
    await screen.findByText('Total cobrado');
    expect(createReservation.mock.calls[0][0].pickup_point_id).toBe('p1');
  });

  it('a lista falha depois de sair do passo 2: o erro aparece no passo 3', async () => {
    const pedidos = await continuarAntesDaLista();
    pedidos[0].falha(new Error('rede'));
    expect(await screen.findByText(/Não foi possível carregar os locais de recolha/)).toBeInTheDocument();
  });

  it('a lista chega vazia depois de sair do passo 2: nao fica nada no passo 3', async () => {
    const pedidos = await continuarAntesDaLista();
    pedidos[0].ok([]);
    await waitFor(() => expect(screen.queryByText(/recolha/i)).not.toBeInTheDocument());
  });

  it('uma venda nova do mesmo tour espera pela lista nova', async () => {
    await ateAoCliente();
    confirmar();
    await screen.findByText('Total cobrado');
    getPickupsAvailability.mockImplementation(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: 'Nova reserva' }));
    fireEvent.click(await screen.findByRole('button', { name: /Buggy Tour/ }));
    hora('09:00');
    expect(screen.queryByRole('option', { name: /Hotel Morabeza/ })).not.toBeInTheDocument();
    expect(screen.getByText('A carregar os locais de recolha...')).toBeInTheDocument();
  });

  it('confirmar com o local recusado: o foco vai para o campo e a recusa e anunciada', async () => {
    await ateAoCliente();
    createReservation.mockRejectedValueOnce({ response: { status: 400, data: { error: 'Local recusado', code: 'INVALID_PICKUP' } } });
    confirmar();
    expect(await screen.findByText('Local recusado')).toHaveAttribute('role', 'alert');
    expect(screen.getByLabelText('Local de recolha')).toHaveFocus();
  });

  it('primeira confirmacao bloqueada no passo 3: o campo aparece e recebe o foco', async () => {
    await ateAoCliente();
    getPickupsAvailability.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'en' })); // outra lingua pede a lista outra vez
    await waitFor(() => expect(screen.queryByText(/Hotel Morabeza/)).not.toBeInTheDocument());
    expect(screen.queryByLabelText('Pickup point')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Confirm booking/ }));
    expect(createReservation).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Pickup point')).toHaveFocus();
  });

  it('outro tour: a hora fica se ele a tiver, senao tem de se escolher de novo', async () => {
    const outro = { ...tour({ time_slots: [{ time: '14:00', capacity: 4 }, { time: '16:30', capacity: 4 }] }), id: 't9', name: 'Passeio de barco' };
    listUnits.mockResolvedValue([tour(HORARIOS), outro]);
    render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
    const marcada = (h) => screen.getByRole('button', { name: h }).className.includes('bg-turquoise-500');
    fireEvent.click(await screen.findByRole('button', { name: /Buggy Tour/ }));
    hora('14:00');
    fireEvent.click(screen.getByRole('button', { name: 'Mudar' }));
    fireEvent.click(screen.getByRole('button', { name: /Passeio de barco/ }));
    expect(marcada('14:00')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Mudar' }));
    fireEvent.click(screen.getByRole('button', { name: /Buggy Tour/ }));
    hora('09:00');
    fireEvent.click(screen.getByRole('button', { name: 'Mudar' }));
    fireEvent.click(screen.getByRole('button', { name: /Passeio de barco/ }));
    continuar();
    expect(screen.getByRole('alert')).toHaveTextContent('Selecciona um horário.');
  });

  describe('comissao do vendedor', () => {
    const COMISSAO = /comissão|Ganhaste|%/i;
    async function vender() {
      getPickupsAvailability.mockResolvedValue([]);
      await abrirPassoDois(tour(HORARIOS));
      hora('09:00');
      const vistos = [screen.queryAllByText(COMISSAO).length];
      continuar();
      await preencherCliente();
      vistos.push(screen.queryAllByText(COMISSAO).length);
      confirmar();
      await screen.findByText('Total cobrado');
      vistos.push(screen.queryAllByText(COMISSAO).length);
      return vistos;
    }

    it('sem percentagem (null) ou com 0 nao mostra comissao em nenhum passo', async () => {
      getMyProfile.mockResolvedValueOnce({ commission_pct: null });
      expect(await vender()).toEqual([0, 0, 0]);
      cleanup();
      getMyProfile.mockResolvedValueOnce({ commission_pct: 0 });
      expect(await vender()).toEqual([0, 0, 0]);
    });

    it('perfil que falha ou ainda nao chegou: nao inventa percentagem', async () => {
      getMyProfile.mockRejectedValueOnce(new Error('rede'));
      expect(await vender()).toEqual([0, 0, 0]);
      cleanup();
      getMyProfile.mockImplementationOnce(() => new Promise(() => {}));
      expect(await vender()).toEqual([0, 0, 0]);
    });

    it('com percentagem mostra a comissao com os centimos', async () => {
      createReservation.mockResolvedValue({ id: 'r1', total_price: 40 });
      expect((await vender()).every((n) => n > 0)).toBe(true);
      expect(screen.getByText('€4.80')).toBeInTheDocument();
    });

    it('arredonda como o servidor: Math.round(total * pct) / 100', () => {
      expect(comissaoDe(51.5, 12)).toBe(6.18);
      expect(comissaoDe(40.1, 12.5)).toBe(5.01);
      expect(comissaoDe(33.33, 7.5)).toBe(2.5);
    });
  });

  it('em ingles o campo da recolha nao tem portugues nem chaves cruas', async () => {
    useUiStore.setState({ lang: 'en' });
    listUnits.mockResolvedValue([tour(HORARIOS)]);
    render(<MemoryRouter future={FUTURE}><BeachSale /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Buggy Tour/ }));
    fireEvent.click(await screen.findByRole('button', { name: '09:00' }));
    fireEvent.change(await screen.findByLabelText('Pickup point'), { target: { value: 'p1' } });
    expect(portuguesNoEcra(['Buggy Tour', 'Hotel Morabeza'])).toEqual([]);
    expect(chavesCruas(['pickupPlace', 'beachSeller'])).toEqual([]);
  });
});
