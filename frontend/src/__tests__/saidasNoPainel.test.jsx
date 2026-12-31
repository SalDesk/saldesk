/* Lugares das saidas gravadas no painel (Hoje, Resumo) e no Calendario: a linha gravada decide os lugares
   dessa hora, uma saida fechada ou cancelada tem 0 livres, e sem resposta nao se mostra lotacao. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ActivityDashboard from '../pages/dashboard/ActivityDashboard';
import Calendar from '../pages/Calendar';
import DayAgenda from '../components/dashboard/DayAgenda';
import { eventosAtividades, indexarSaidas } from '../pages/dashboard/agendaLogic';
import { lugaresDoDia, ocupacaoDias } from '../pages/dashboard/mareLogic';
import { ocupacaoActividades } from '../pages/dashboard/resumoLogic';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import api from '../services/api';
import { listStoredDepartures } from '../services/departuresService';
import { getCalendar } from '../services/calendarService';
import { listUnits } from '../services/unitsService';
import { listReservations } from '../services/reservationsService';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), patch: vi.fn() } }));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));
vi.mock('../services/reservationsService', () => ({ listReservations: vi.fn(), createReservation: vi.fn(), changeStatus: vi.fn() }));
vi.mock('../services/assignmentService', () => ({ listAssignments: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/staffService', () => ({ listStaff: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/calendarService', () => ({
  getCalendar: vi.fn(), createBlockedDates: vi.fn(), deleteBlockedDate: vi.fn(), updateReservation: vi.fn(),
}));
vi.mock('../services/weatherService', async (original) => ({ ...(await original()), getWeatherForecast: vi.fn().mockResolvedValue([]) }));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const SLOTS = [{ time: '09:00', capacity: 8 }, { time: '14:00', capacity: 6 }];
const MERGULHO = { id: 'a', name: 'Mergulho', status: 'active', capacity: 20, uses_departures: true, description: JSON.stringify({ time_slots: SLOTS }) };
const BARCO = { id: 'b', name: 'Barco', status: 'active', capacity: 10, description: null };
const DIA = '2026-11-25';
const linha = (o) => ({ unit_id: 'a', date: DIA, start_time: '09:00', capacity: 8, status: 'open', ...o });
const res = (o) => ({ id: Math.random().toString(36), unit_id: 'a', status: 'confirmed', check_in: DIA, check_out: DIA, start_time: '09:00:00', guests: 2, customer_name: 'Ana', ...o });
const diaLocal = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
const HOJE = diaLocal(0);

beforeEach(() => { useUiStore.setState({ lang: 'pt' }); api.get.mockReset(); });
afterEach(() => { cleanup(); useAuthStore.setState({ operator: null }); });

describe('lugaresDoDia', () => {
  const dia = (linhas, reservas = [], tour = MERGULHO) => lugaresDoDia(tour, reservas, { saidas: indexarSaidas(linhas), data: DIA });

  it('sem linha gravada valem os lugares do horario; a linha gravada decide os dessa hora', () => {
    expect(dia([])).toMatchObject({ capacidade: 14, livres: 14, fechada: false });
    expect(dia([linha({ capacity: 3 })], [res()])).toMatchObject({ capacidade: 9, livres: 7, fechada: false });
    expect(dia([linha({ date: '2026-11-26', capacity: 3 }), linha({ unit_id: 'x', capacity: 1 })])).toMatchObject({ capacidade: 14 });
  });

  it.each(['closed', 'cancelled'])('uma saida %s nao tem lugares livres, mesmo com pessoas a menos do que os lugares', (status) => {
    expect(dia([linha({ status })], [res()])).toEqual({ capacidade: 8, livres: 6, fechada: false, horasFechadas: ['09:00'] });
  });

  it('com todas fechadas o dia fica fechado, com 0 livres', () => {
    expect(dia([linha({ status: 'closed' }), linha({ start_time: '14:00', status: 'cancelled' })]))
      .toEqual({ capacidade: 0, livres: 0, fechada: true, horasFechadas: ['09:00', '14:00'] });
  });

  it('mais pessoas do que lugares numa hora nao tiram lugares as outras', () => {
    expect(dia([linha({ capacity: 2 })], [res({ guests: 5 })]).livres).toBe(6);
  });

  it('sem resposta do servidor nao ha lotacao; sem saidas ligadas nada muda', () => {
    expect(dia(null)).toEqual({ capacidade: null, livres: null, fechada: false, horasFechadas: [] });
    expect(dia(null, [res({ unit_id: 'b' })], BARCO)).toMatchObject({ capacidade: 10, livres: 8, fechada: false });
  });
});

describe('agenda, mapa e resumo', () => {
  it('eventosAtividades usa a linha da saida; fechada fica a 0 e diz o estado; sem resposta, null', () => {
    const ev = (linhas) => eventosAtividades({ reservas: [res()], tours: [MERGULHO], saidas: indexarSaidas(linhas) })[0];
    expect(ev([linha({ capacity: 3 })])).toMatchObject({ capacidade: 3 });
    expect(ev([])).toMatchObject({ capacidade: 8 });
    expect(ev([linha({ status: 'closed' })])).toMatchObject({ capacidade: 0, estadoSaida: 'closed' });
    expect(ev(null).capacidade).toBeNull();
  });

  it('a agenda do dia diz que a saida esta fechada em vez dos lugares do horario', () => {
    const eventos = eventosAtividades({ reservas: [res()], tours: [MERGULHO], saidas: indexarSaidas([linha({ status: 'closed' })]) });
    render(<DayAgenda eventos={eventos} agoraMin={0} onAbrir={() => {}} vazio={null} />);
    expect(screen.getByText('2 · Fechada')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('ocupacaoDias conta com as saidas de cada dia', () => {
    const [m] = ocupacaoDias([res({ guests: 9 })], [MERGULHO], [DIA, '2026-11-26'], indexarSaidas([
      linha({ capacity: 12 }), linha({ date: '2026-11-26', status: 'closed' }), linha({ date: '2026-11-26', start_time: '14:00', status: 'closed' }),
    ]));
    expect(m.celulas[0]).toMatchObject({ pessoas: 9, capacidade: 18, pct: 50 });
    expect(m.celulas[1]).toMatchObject({ pessoas: 0, pct: null, fechada: true });
  });

  it('ocupacaoActividades soma os lugares de cada dia; sem resposta a actividade fica de fora', () => {
    const reservas = [res({ guests: 7 }), res({ unit_id: 'b', guests: 5 })];
    const saidas = indexarSaidas([linha({ start_time: '14:00', status: 'closed' }), linha({ capacity: 10, date: '2026-11-26' })]);
    // Mergulho: 8 + (10 + 6); Barco: 10 + 10
    expect(ocupacaoActividades(reservas, [MERGULHO, BARCO], DIA, '2026-11-26', saidas)).toBe(Math.round((12 / 44) * 100));
    expect(ocupacaoActividades(reservas, [MERGULHO, BARCO], DIA, DIA, null)).toBe(50);
    expect(ocupacaoActividades(reservas, [MERGULHO], DIA, DIA, null)).toBeNull();
  });

  it('o servico parte intervalos longos em pedidos de 62 dias no maximo', async () => {
    api.get.mockImplementation(async (_url, { params }) => ({ data: { data: [params.from] } }));
    expect(await listStoredDepartures('2026-01-01', '2026-03-10')).toEqual(['2026-01-01', '2026-03-04']);
    expect(api.get.mock.calls.map(([url, { params }]) => [url, params])).toEqual([
      ['/departures', { from: '2026-01-01', to: '2026-03-03' }], ['/departures', { from: '2026-03-04', to: '2026-03-10' }],
    ]);
  });
});

describe('painel Hoje', () => {
  function abrir({ tours = [MERGULHO], hoje = [], linhas = [] } = {}) {
    listUnits.mockReset().mockResolvedValue(tours);
    listReservations.mockReset().mockImplementation(async (p) => (p.stay_from === HOJE ? hoje : []));
    if (linhas instanceof Error) api.get.mockRejectedValue(linhas);
    else api.get.mockResolvedValue({ data: { data: linhas } });
    render(<MemoryRouter future={FUTURE}><ActivityDashboard /></MemoryRouter>);
  }
  const mapa = async (nome) => within(await screen.findByRole('row', { name: new RegExp(nome) })).getAllByRole('cell');

  it('pede as saidas dos 14 dias uma vez, e so se houver actividades com saidas', async () => {
    abrir();
    await mapa('Mergulho');
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    expect(api.get).toHaveBeenCalledWith('/departures', { params: { from: HOJE, to: diaLocal(13) } });
    cleanup();
    api.get.mockReset();
    abrir({ tours: [BARCO] });
    await mapa('Barco');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('o mapa usa a saida mudada e marca o dia fechado', async () => {
    abrir({
      hoje: [res({ check_in: HOJE, guests: 9 })],
      linhas: [
        linha({ date: HOJE, capacity: 12 }),
        linha({ date: diaLocal(1), status: 'closed' }), linha({ date: diaLocal(1), start_time: '14:00', status: 'closed' }),
        linha({ date: diaLocal(2), status: 'closed' }),
      ],
    });
    await waitFor(async () => expect((await mapa('Mergulho'))[0]).toHaveTextContent('50%'));
    const celulas = await mapa('Mergulho');
    expect(within(celulas[1]).getByRole('img', { name: 'Todas as saídas fechadas' })).toBeInTheDocument();
    expect(within(celulas[2]).getByTitle('0 de 6 lugares · Saídas fechadas: 09:00')).toBeInTheDocument();
    expect(screen.getByTestId('ocupacao-legenda')).toHaveTextContent('Todas as saídas fechadas');
    expect(screen.getByTestId('ocupacao-legenda')).not.toHaveTextContent('Sem lotação definida');
  });

  it('no telemovel, o dia com todas as saidas fechadas nao parece um dia livre', async () => {
    abrir({ linhas: [linha({ date: diaLocal(1), status: 'closed' }), linha({ date: diaLocal(1), start_time: '14:00', status: 'closed' })] });
    expect(await screen.findAllByRole('img', { name: /: Todas as saídas fechadas$/ })).toHaveLength(1);
  });

  it('a agenda diz que a saida esta fechada, e um dia com lugares a mais nao fica "quase cheio"', async () => {
    abrir({ hoje: [res({ check_in: HOJE, guests: 9 })], linhas: [linha({ date: HOJE, status: 'closed' }), linha({ date: HOJE, start_time: '14:00', status: 'closed' })] });
    expect(await screen.findByText('Fechada')).toBeInTheDocument();
    expect(screen.queryByText(/quase cheia/)).toBeNull();
  });

  it('"quase cheio" conta com os lugares das saidas desse dia', async () => {
    abrir({ hoje: [res({ check_in: HOJE, guests: 5 })], linhas: [linha({ date: HOJE, capacity: 6 }), linha({ date: HOJE, start_time: '14:00', status: 'closed' })] });
    expect(await screen.findByText('Mergulho 5/6')).toBeInTheDocument();
  });

  it('se o pedido falha, essas actividades ficam sem lotacao e diz-se porque; as outras nao mudam', async () => {
    abrir({ tours: [MERGULHO, BARCO], hoje: [res({ check_in: HOJE, guests: 9 }), res({ check_in: HOJE, unit_id: 'b', guests: 5 })], linhas: new Error('rede') });
    expect(await screen.findAllByText('Não foi possível ler os lugares das saídas.')).not.toHaveLength(0);
    expect((await mapa('Mergulho'))[0]).toHaveTextContent(/^9$/);
    expect((await mapa('Barco'))[0]).toHaveTextContent('50%');
  });

  it('em ingles nao fica portugues nem chaves cruas', async () => {
    useUiStore.setState({ lang: 'en' });
    abrir({ hoje: [res({ check_in: HOJE })], linhas: [linha({ date: HOJE, status: 'cancelled' }), linha({ date: HOJE, start_time: '14:00', status: 'closed' })] });
    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
    expect(portuguesNoEcra(['Mergulho', 'Ana'])).toEqual([]);
    expect(chavesCruas(['units', 'dashboard'])).toEqual([]);
  });
});

describe('Calendario', () => {
  const unidade = (o) => ({ id: 'a', name: 'Mergulho', unit_type: 'tour', lugares_dia: 14, uses_departures: true, time_slots: SLOTS, ...o });
  async function abrir(vista, { units = [unidade()], reservations = [], linhas = [] } = {}) {
    useAuthStore.setState({ operator: { operator_type: 'activity' } });
    getCalendar.mockReset().mockResolvedValue({ units, reservations, blocked_dates: [] });
    if (linhas instanceof Error) api.get.mockRejectedValue(linhas);
    else api.get.mockResolvedValue({ data: { data: linhas } });
    render(<MemoryRouter future={FUTURE}><Calendar /></MemoryRouter>);
    await waitFor(() => expect(getCalendar).toHaveBeenCalled());
    await screen.findAllByText('Mergulho');
    fireEvent.click(screen.getByRole('button', { name: vista }));
    await waitFor(() => expect(getCalendar).toHaveBeenCalledTimes(2));
    await screen.findAllByText('Mergulho');
  }
  const hoje = new Date().toISOString().slice(0, 10); // a data com que a pagina abre
  const FECHADAS = [linha({ date: hoje, status: 'closed' }), linha({ date: hoje, start_time: '14:00', status: 'closed' })];

  it('semana: os lugares sao os da saida, e um dia fechado diz que esta fechado', async () => {
    await abrir('Semana', { reservations: [res({ check_in: hoje, check_out: hoje })], linhas: [linha({ date: hoje, capacity: 4 })] });
    expect(await screen.findByText('8/10 vagas')).toBeInTheDocument();
    expect(screen.getAllByText('14/14')).toHaveLength(6);
    cleanup();
    await abrir('Semana', { linhas: FECHADAS });
    expect(await screen.findByText('Fechada')).toHaveAttribute('title', 'Todas as saídas fechadas');
    expect(screen.getAllByText('14/14')).toHaveLength(6);
  });

  it('dia: com todas as saidas fechadas nao diz "Disponível"; com uma fechada diz qual', async () => {
    await abrir('Dia', { linhas: FECHADAS });
    expect(await screen.findByText('Todas as saídas fechadas')).toBeInTheDocument();
    expect(screen.queryByText('Disponível')).toBeNull();
    cleanup();
    await abrir('Dia', { reservations: [res({ check_in: hoje, check_out: hoje, start_time: '14:00' })], linhas: FECHADAS.slice(0, 1) });
    expect(await screen.findByText('Saídas fechadas: 09:00')).toBeInTheDocument();
    expect(screen.getByText(/· 4 vagas restantes/)).toBeInTheDocument();
  });

  it('se o pedido falha nao mostra lugares dessas actividades, e diz porque', async () => {
    await abrir('Semana', { units: [unidade(), { id: 'b', name: 'Barco', unit_type: 'tour', lugares_dia: 10 }], linhas: new Error('rede') });
    expect(await screen.findByText('Não foi possível ler os lugares das saídas.')).toBeInTheDocument();
    expect(screen.queryByText('14/14')).toBeNull();
    expect(screen.getAllByText('10/10')).toHaveLength(7);
  });

  it('na vista de mes, que nao mostra lugares, e sem actividades com saidas nao pede nada', async () => {
    useAuthStore.setState({ operator: { operator_type: 'activity' } });
    getCalendar.mockReset().mockResolvedValue({ units: [unidade()], reservations: [], blocked_dates: [] });
    render(<MemoryRouter future={FUTURE}><Calendar /></MemoryRouter>);
    await screen.findAllByText('Mergulho');
    expect(api.get).not.toHaveBeenCalled();
    cleanup();
    await abrir('Semana', { units: [unidade({ uses_departures: false })] });
    expect(screen.getAllByText('14/14')).toHaveLength(7);
    expect(api.get).not.toHaveBeenCalled();
  });
});
