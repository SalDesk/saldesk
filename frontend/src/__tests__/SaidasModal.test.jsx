/* Janela das saidas de uma actividade por data. Os testes passam pela pagina Units inteira e so a rede e
   simulada (services/api): o que se verifica sao os pedidos que saem e o que o operador ve. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Units from '../pages/Units';
import AvisosSaidas from '../components/units/AvisosSaidas';
import api from '../services/api';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import { getT } from '../i18n';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

vi.mock('../services/api', () => ({
  default: { get: vi.fn(), put: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

/* 00:30 UTC de terca-feira, dia 5: em Cabo Verde ainda e segunda-feira, dia 4 */
const AGORA = new Date('2027-01-05T00:30:00Z');
const HOJE = '2027-01-04';

const actividade = (over) => ({
  id: 'u1', name: 'Volta à ilha', unit_type: 'Tour', status: 'active', base_price: 40, capacity: 12, images: [],
  category_id: 'c1', lat: 16.7, lng: -22.9, conect_status: 'draft', ota_product_ids: {}, uses_departures: true,
  pickup_mode: 'shared', description: JSON.stringify({ time_slots: [{ time: '09:00', capacity: 10 }] }), ...over,
});
const saida = (over) => ({
  date: HOJE, start_time: '09:00', departure_id: 'd1', capacity: 10, status: 'open', capacity_custom: false,
  pickup_mode: 'shared', booked: 7, held: 0, private: false, blocked: false, ...over,
});

/* Servidor simulado: cada teste muda so o que lhe interessa */
let servidor;
let leituras; // params de cada GET /departures
let mudancas; // [corpo, configuracao] de cada PATCH /departures
const falha = (status, code, error) => Object.assign(new Error('falha'), { response: { status, data: { code, error } } });
const semRede = () => Object.assign(new Error('Network Error'), { isAxiosError: true });
function adiada() {
  const p = {};
  p.promessa = new Promise((resolve, reject) => { Object.assign(p, { resolve, reject }); });
  return p;
}
const noIntervalo = ({ from, to }) => servidor.saidas.filter((s) => s.date >= from && s.date <= to);

const botao = (nome) => screen.getByRole('button', { name: nome });
const linhaDe = (hora, dia = /4 de janeiro/) => {
  const lista = within(screen.getByRole('region', { name: dia })).getAllByRole('listitem');
  return lista.find((l) => l.textContent.startsWith(hora));
};
const noLinha = (accao, linha = linhaDe('09:00')) => within(linha).getByRole('button', { name: accao });
const campo = () => screen.getByRole('textbox', { name: /^Lugares nesta saída/ });
const fecharLugares = () => expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

async function abrirSaidas(...saidas) {
  if (saidas.length) servidor.saidas = saidas;
  render(<Units />);
  fireEvent.click(await screen.findByRole('button', { name: 'Saídas' }));
  await waitFor(() => expect(screen.queryByText('A carregar...')).not.toBeInTheDocument());
}
function alterarPara(valor) {
  fireEvent.click(noLinha(/^Alterar lugares/));
  fireEvent.change(campo(), { target: { value: valor } });
  fireEvent.click(botao('Guardar'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AGORA);
  useUiStore.setState({ lang: 'pt' });
  useAuthStore.setState({ operator: { operator_type: 'activity', slug: 'op' } });
  leituras = [];
  mudancas = [];
  servidor = {
    unidades: [actividade()],
    saidas: [saida()],
    ler: async (params) => noIntervalo(params),
    mudar: async ({ unit_id, ...campos }) => {
      const i = servidor.saidas.findIndex((s) => s.date === campos.date && s.start_time === campos.start_time);
      servidor.saidas[i] = { ...servidor.saidas[i], ...campos };
      return { data: servidor.saidas[i], warnings: [] };
    },
  };
  for (const m of Object.keys(api)) api[m].mockReset().mockRejectedValue(new Error(`pedido inesperado: ${m}`));
  api.get.mockImplementation(async (url, config) => {
    if (url === '/units') return { data: { data: servidor.unidades } };
    if (url !== '/departures') throw new Error(`pedido inesperado: ${url}`);
    leituras.push(config.params);
    return { data: { data: await servidor.ler(config.params) } };
  });
  api.patch.mockImplementation(async (url, corpo, config) => {
    expect(url).toBe('/departures');
    mudancas.push([corpo, config]);
    return { data: await servidor.mudar(corpo) };
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); useAuthStore.setState({ operator: null }); });

describe('abrir a janela', () => {
  it('o botão só existe nas actividades com as saídas ligadas', async () => {
    servidor.unidades = [actividade(), actividade({ id: 'u2', name: 'Mergulho', uses_departures: false })];
    render(<Units />);
    await screen.findByText('Mergulho');
    expect(screen.getAllByRole('button', { name: 'Saídas' })).toHaveLength(1);
    fireEvent.click(botao('Saídas'));
    expect(await screen.findByRole('dialog', { name: 'Saídas: Volta à ilha' })).toBeInTheDocument();
  });

  it('pede 14 dias a contar de hoje em Cabo Verde e agrupa por dia, sem os dias que não têm saídas', async () => {
    await abrirSaidas(saida(), saida({ start_time: '14:00' }), saida({ date: '2027-01-06' }));
    expect(leituras).toEqual([{ unit_id: 'u1', from: HOJE, to: '2027-01-17' }]);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'segunda-feira, 4 de janeiro', 'quarta-feira, 6 de janeiro',
    ]);
    expect(within(screen.getByRole('region', { name: /4 de janeiro/ })).getAllByRole('listitem')).toHaveLength(2);
    expect(linhaDe('14:00')).toHaveTextContent('7 de 10 lugares');
  });

  it('sem nenhuma saída no intervalo diz isso numa frase', async () => {
    servidor.saidas = [];
    await abrirSaidas();
    expect(screen.getByText('Esta actividade não tem saídas nestas datas.')).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    /* enquanto le as datas seguintes ainda nao se sabe se ha saidas */
    servidor.ler = () => new Promise(() => {});
    fireEvent.click(botao('Semana seguinte'));
    expect(screen.queryByText('Esta actividade não tem saídas nestas datas.')).not.toBeInTheDocument();
  });

  it('o foco entra na janela e volta ao botão ao fechar', async () => {
    servidor.unidades = [actividade()];
    render(<Units />);
    const abrir = await screen.findByRole('button', { name: 'Saídas' });
    abrir.focus();
    fireEvent.click(abrir);
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement);
    await screen.findByText('7 de 10 lugares');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(abrir).toHaveFocus();
  });
});

describe('o que cada linha diz', () => {
  it('conta as reservas e os lugares à espera da GetYourGuide, e diz quantos são estes', async () => {
    await abrirSaidas(saida({ booked: 5, held: 2 }), saida({ start_time: '14:00', booked: 0, held: 1, capacity: 1 }), saida({ start_time: '16:00' }));
    expect(linhaDe('09:00')).toHaveTextContent('7 de 10 lugares');
    expect(linhaDe('09:00')).toHaveTextContent('Inclui 2 pessoas à espera da confirmação da GetYourGuide.');
    expect(within(linhaDe('14:00')).getByText('1 de 1 lugar')).toBeInTheDocument();
    expect(linhaDe('14:00')).toHaveTextContent('Inclui 1 pessoa à espera da confirmação da GetYourGuide.');
    expect(linhaDe('16:00')).not.toHaveTextContent('GetYourGuide');
  });

  it('mostra mais pessoas do que lugares, a reserva privada e o dia bloqueado', async () => {
    await abrirSaidas(saida({ booked: 12, private: true, blocked: true }), saida({ date: '2027-01-05' }));
    expect(linhaDe('09:00')).toHaveTextContent('12 de 10 lugares');
    expect(linhaDe('09:00')).toHaveTextContent('Uma reserva privada ocupa a saída toda.');
    expect(screen.getByRole('region', { name: /4 de janeiro/ })).toHaveTextContent('Este dia está bloqueado no calendário.');
    const outro = screen.getByRole('region', { name: /5 de janeiro/ });
    expect(outro).not.toHaveTextContent('privada');
    expect(outro).not.toHaveTextContent('bloqueado');
  });

  it('o estado vem escrito, e uma saída cancelada não tem acções', async () => {
    await abrirSaidas(saida(), saida({ start_time: '14:00', status: 'closed' }), saida({ start_time: '16:00', status: 'cancelled' }));
    expect(within(linhaDe('09:00')).getByText('Aberta')).toBeInTheDocument();
    expect(within(linhaDe('14:00')).getByText('Fechada')).toBeInTheDocument();
    expect(within(linhaDe('16:00')).getByText('Cancelada')).toBeInTheDocument();
    expect(within(linhaDe('16:00')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('o nome de cada botão diz a data e a hora', async () => {
    await abrirSaidas();
    expect(botao('Alterar lugares: segunda-feira, 4 de janeiro, 09:00')).toBeInTheDocument();
    expect(botao('Fechar saída: segunda-feira, 4 de janeiro, 09:00')).toBeInTheDocument();
  });
});

describe('mudar de semana', () => {
  it('anda 7 dias de cada vez e nunca passa para trás de hoje', async () => {
    await abrirSaidas();
    expect(botao('Semana anterior')).toBeDisabled();
    fireEvent.click(botao('Semana seguinte'));
    await waitFor(() => expect(leituras).toHaveLength(2));
    expect(leituras[1]).toEqual({ unit_id: 'u1', from: '2027-01-11', to: '2027-01-24' });
    expect(screen.getByText('11 de janeiro de 2027 a 24 de janeiro de 2027')).toBeInTheDocument();
    expect(botao('Semana anterior')).toBeEnabled();
    fireEvent.click(botao('Semana anterior'));
    await waitFor(() => expect(leituras).toHaveLength(3));
    expect(leituras[2].from).toBe(HOJE);
    expect(botao('Semana anterior')).toBeDisabled();
  });

  it('mantém o que está no ecrã enquanto carrega e ignora a resposta que chega tarde', async () => {
    await abrirSaidas();
    const segunda = adiada();
    const terceira = adiada();
    servidor.ler = ({ from }) => (from === '2027-01-11' ? segunda : terceira).promessa;
    fireEvent.click(botao('Semana seguinte'));
    expect(screen.getByText('7 de 10 lugares')).toBeInTheDocument();
    expect(screen.getByText('A carregar...')).toBeInTheDocument();
    fireEvent.click(botao('Semana seguinte'));
    await act(async () => terceira.resolve([saida({ date: '2027-01-20', booked: 3 })]));
    expect(screen.getByText('3 de 10 lugares')).toBeInTheDocument();
    await act(async () => segunda.resolve([saida({ date: '2027-01-12', booked: 1 })]));
    expect(screen.getByText('3 de 10 lugares')).toBeInTheDocument();
    expect(screen.queryByText('1 de 10 lugares')).not.toBeInTheDocument();
  });

  it('uma falha tardia de outra semana também não conta', async () => {
    await abrirSaidas();
    const segunda = adiada();
    servidor.ler = async (p) => (p.from === '2027-01-11' ? segunda.promessa : noIntervalo(p));
    fireEvent.click(botao('Semana seguinte'));
    fireEvent.click(botao('Semana anterior'));
    await waitFor(() => expect(screen.queryByText('A carregar...')).not.toBeInTheDocument());
    await act(async () => segunda.reject(semRede()));
    expect(screen.getByText('7 de 10 lugares')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('se não carregar, diz isso e deixa tentar outra vez', async () => {
    servidor.ler = async () => { throw semRede(); };
    await abrirSaidas();
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar as saídas destas datas.');
    servidor.ler = async (p) => noIntervalo(p);
    fireEvent.click(botao('Tentar novamente'));
    expect(await screen.findByText('7 de 10 lugares')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('uma leitura pedida antes de fechar uma saída não a mostra outra vez aberta', async () => {
    await abrirSaidas(saida({ date: '2027-01-12' }));
    const antiga = [...servidor.saidas];
    const leitura = adiada();
    servidor.ler = () => leitura.promessa;
    fireEvent.click(botao('Semana seguinte'));
    fireEvent.click(botao(/^Fechar saída/));
    expect(await screen.findByText('Fechada')).toBeInTheDocument();
    await act(async () => leitura.resolve(antiga));
    expect(screen.queryByText('A carregar...')).not.toBeInTheDocument();
    expect(screen.getByText('Fechada')).toBeInTheDocument();
  });
});

describe('alterar lugares', () => {
  it('abre com os lugares actuais, envia só o número novo e mostra a linha que o servidor devolve', async () => {
    servidor.mudar = async (corpo) => ({ data: saida({ capacity: corpo.capacity, booked: 8 }), warnings: [] });
    await abrirSaidas();
    fireEvent.click(noLinha(/^Alterar lugares/));
    expect(campo()).toHaveValue('10');
    expect(campo()).toHaveFocus();
    fireEvent.change(campo(), { target: { value: '15' } });
    fireEvent.click(botao('Guardar'));
    expect(await screen.findByText('8 de 15 lugares')).toBeInTheDocument();
    expect(mudancas).toEqual([[
      { unit_id: 'u1', date: HOJE, start_time: '09:00', capacity: 15 }, { timeout: 60_000 },
    ]]);
    fecharLugares();
    expect(noLinha(/^Alterar lugares/)).toHaveFocus();
  });

  it('sem mudar o número não envia nada', async () => {
    await abrirSaidas();
    alterarPara('10');
    fecharLugares();
    expect(mudancas).toEqual([]);
  });

  it.each(['', '0', '2.5', '-3', 'dez', '2147483648'])('não envia "%s" e diz porquê junto ao campo', async (valor) => {
    await abrirSaidas();
    alterarPara(valor);
    expect(campo()).toHaveAccessibleDescription('Indique um número inteiro maior que zero.');
    expect(campo()).toBeInvalid();
    expect(campo()).toHaveFocus();
    expect(mudancas).toEqual([]);
  });

  it('recusa por haver mais pessoas: diz quantas são agora, e não quantas eram ao abrir', async () => {
    servidor.mudar = async () => {
      servidor.saidas = [saida({ booked: 8, held: 1 })];
      throw falha(409, 'CAPACITY_BELOW_BOOKED', 'A capacidade não pode ficar abaixo dos lugares já reservados.');
    };
    await abrirSaidas();
    alterarPara('5');
    await waitFor(() => expect(campo()).toHaveAccessibleDescription('Já há 9 pessoas nesta saída.'));
    expect(leituras[1]).toEqual({ unit_id: 'u1', from: HOJE, to: HOJE });
    expect(linhaDe('09:00')).toHaveTextContent('9 de 10 lugares');
    expect(campo()).toHaveValue('5');
  });

  it('se não der para ler a linha outra vez, fica o texto do servidor, sem um número que pode estar errado', async () => {
    await abrirSaidas();
    servidor.ler = async () => { throw semRede(); };
    servidor.mudar = async () => { throw falha(409, 'CAPACITY_BELOW_BOOKED', 'A capacidade não pode ficar abaixo dos lugares já reservados.'); };
    alterarPara('5');
    await waitFor(() => expect(campo()).toHaveAccessibleDescription('A capacidade não pode ficar abaixo dos lugares já reservados.'));
    expect(linhaDe('09:00')).toHaveTextContent('7 de 10 lugares');
  });

  it('cancelar não envia nada e devolve o foco', async () => {
    await abrirSaidas();
    fireEvent.click(noLinha(/^Alterar lugares/));
    fireEvent.change(campo(), { target: { value: '3' } });
    fireEvent.click(botao('Cancelar'));
    fecharLugares();
    expect(mudancas).toEqual([]);
    expect(noLinha(/^Alterar lugares/)).toHaveFocus();
    fireEvent.click(noLinha(/^Alterar lugares/));
    expect(campo()).toHaveValue('10');
  });

  /* Sem resposta, o servidor pode ter gravado o 20 na mesma */
  it('depois de um pedido sem resposta, voltar ao número de antes também se envia', async () => {
    await abrirSaidas();
    const gravar = servidor.mudar;
    servidor.mudar = async (corpo) => { await gravar(corpo); throw semRede(); };
    servidor.ler = async () => { throw semRede(); };
    alterarPara('20');
    await waitFor(() => expect(campo()).toBeInvalid());
    expect(linhaDe('09:00')).toHaveTextContent('7 de 10 lugares');
    servidor.mudar = gravar;
    fireEvent.change(campo(), { target: { value: '10' } });
    fireEvent.click(botao('Guardar'));
    await waitFor(() => expect(mudancas.map(([c]) => c.capacity)).toEqual([20, 10]));
    await waitFor(fecharLugares);
    expect(linhaDe('09:00')).toHaveTextContent('7 de 10 lugares');
  });

  /* Um 500 depois de gravar os lugares quer dizer que falta ligar reservas: repetir acaba o trabalho */
  it('depois de um erro do servidor mostra o que ficou gravado, e guardar outra vez repete o pedido', async () => {
    await abrirSaidas();
    const gravar = servidor.mudar;
    servidor.mudar = async (corpo) => { await gravar(corpo); throw falha(500, 'INTERNAL_ERROR', 'Erro interno do servidor'); };
    alterarPara('20');
    expect(await screen.findByText('7 de 20 lugares')).toBeInTheDocument();
    expect(campo()).toHaveAccessibleDescription('Erro interno do servidor');
    servidor.mudar = gravar;
    fireEvent.click(botao('Guardar'));
    await waitFor(fecharLugares);
    expect(mudancas.map(([c]) => c.capacity)).toEqual([20, 20]);
  });
});

describe('fechar e reabrir', () => {
  it('fechar envia só o estado, avisa que as reservas ficam, e a linha passa a ter Reabrir', async () => {
    await abrirSaidas();
    expect(noLinha(/^Fechar saída/)).toHaveAccessibleDescription('Fechar não cancela as reservas que já existem.');
    fireEvent.click(noLinha(/^Fechar saída/));
    expect(await screen.findByText('Fechada')).toBeInTheDocument();
    expect(mudancas[0]).toEqual([{ unit_id: 'u1', date: HOJE, start_time: '09:00', status: 'closed' }, { timeout: 60_000 }]);
    expect(screen.queryByText(/não cancela as reservas/)).not.toBeInTheDocument();
    fireEvent.click(noLinha(/^Reabrir/));
    expect(await screen.findByText('Aberta')).toBeInTheDocument();
    expect(mudancas[1][0]).toEqual({ unit_id: 'u1', date: HOJE, start_time: '09:00', status: 'open' });
  });

  it('dois cliques seguidos fazem um pedido, e só essa linha fica à espera', async () => {
    const resposta = adiada();
    servidor.mudar = () => resposta.promessa;
    await abrirSaidas(saida(), saida({ start_time: '14:00' }));
    const fechar = noLinha(/^Fechar saída/);
    act(() => { fechar.click(); fechar.click(); });
    expect(mudancas).toHaveLength(1);
    within(linhaDe('09:00')).getAllByRole('button').forEach((b) => expect(b).toBeDisabled());
    within(linhaDe('14:00')).getAllByRole('button').forEach((b) => expect(b).toBeEnabled());
    await act(async () => resposta.resolve({ data: saida({ status: 'closed' }), warnings: [] }));
    expect(linhaDe('09:00')).toHaveTextContent('Fechada');
    expect(linhaDe('14:00')).toHaveTextContent('Aberta');
  });

  it('um erro fica na sua linha e sai com a tentativa seguinte', async () => {
    const gravar = servidor.mudar;
    servidor.mudar = async () => { throw falha(500, 'INTERNAL_ERROR', 'Erro interno do servidor'); };
    await abrirSaidas(saida(), saida({ start_time: '14:00' }));
    fireEvent.click(noLinha(/^Fechar saída/));
    expect(await within(linhaDe('09:00')).findByRole('alert')).toHaveTextContent('Erro interno do servidor');
    expect(linhaDe('09:00')).toHaveTextContent('Aberta');
    expect(within(linhaDe('14:00')).queryByRole('alert')).not.toBeInTheDocument();
    servidor.mudar = gravar;
    fireEvent.click(noLinha(/^Fechar saída/));
    expect(await screen.findByText('Fechada')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('se a saída foi cancelada entretanto, a linha passa a dizê-lo', async () => {
    servidor.mudar = async () => {
      servidor.saidas = [saida({ status: 'cancelled' })];
      throw falha(409, 'DEPARTURE_CLOSED', 'Esta saída está fechada.');
    };
    await abrirSaidas();
    fireEvent.click(noLinha(/^Alterar lugares/));
    fireEvent.change(campo(), { target: { value: '20' } });
    fireEvent.click(botao('Guardar'));
    expect(await screen.findByText('Cancelada')).toBeInTheDocument();
    expect(within(linhaDe('09:00')).getByRole('alert')).toHaveTextContent('Esta saída está fechada.');
    fecharLugares();
  });
});

describe('avisos das reservas que ficaram de fora', () => {
  const aviso = { reservation_id: 'r-secreto', date: HOJE, start_time: '09:00', code: 'DEPARTURE_FULL' };

  it('aparecem na linha da saída, com um título e um texto próprios desta janela', async () => {
    servidor.mudar = async () => ({ data: saida({ booked: 14, capacity: 12 }), warnings: [aviso] });
    await abrirSaidas(saida({ booked: 14 }), saida({ start_time: '14:00' }));
    alterarPara('12');
    const caixa = await within(linhaDe('09:00')).findByRole('alert');
    expect(caixa).toHaveTextContent('A alteração ficou guardada. Reveja esta saída:');
    expect(caixa).toHaveTextContent('04/01/2027 às 09:00: nem todas as reservas couberam. Aumente os lugares desta saída.');
    expect(caixa).not.toHaveTextContent(/A actividade ficou guardada|botão Saídas|secreto/);
    expect(within(linhaDe('14:00')).queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each(['pt', 'en', 'de', 'nl'])('na ficha da actividade o texto diz em que botão se aumentam os lugares (%s)', (lang) => {
    useUiStore.setState({ lang });
    render(<AvisosSaidas avisos={[aviso]} />);
    expect(screen.getByRole('listitem')).toHaveTextContent(getT(lang)('units.departures.byDate.button'));
  });
});

describe('outras línguas', () => {
  it('em inglês não fica nada em português nem chaves cruas, e as datas seguem a língua', async () => {
    useUiStore.setState({ lang: 'en' });
    servidor.unidades = [actividade({ name: 'Island tour' })];
    servidor.saidas = [
      saida({ held: 2, private: true, blocked: true }), saida({ start_time: '14:00', status: 'closed', held: 1 }),
      saida({ start_time: '16:00', status: 'cancelled' }),
    ];
    servidor.mudar = async () => ({ data: servidor.saidas[1], warnings: [{ ...{ hold_id: 'h1', date: HOJE, start_time: '14:00' }, code: 'DEPARTURE_FULL' }] });
    render(<Units />);
    fireEvent.click(await screen.findByRole('button', { name: 'Departures' }));
    expect(await screen.findByRole('heading', { name: 'Monday 4 January' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Reopen/ }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getAllByRole('button', { name: /^Change places/ })[0]);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const janela = screen.getByRole('dialog');
    expect(portuguesNoEcra([], janela)).toEqual([]);
    expect(chavesCruas(['units', 'common', 'errors'], janela)).toEqual([]);
  });
});
