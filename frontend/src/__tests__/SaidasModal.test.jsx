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

  it('uma reserva privada que ainda só está à espera di-lo', async () => {
    await abrirSaidas(saida({ booked: 0, held: 4, private: true }));
    expect(linhaDe('09:00')).toHaveTextContent('Uma reserva privada, ainda à espera de confirmação, ocupa a saída toda.');
    expect(linhaDe('09:00')).not.toHaveTextContent('Uma reserva privada ocupa');
  });

  it('junto de Fechar saída diz o que acontece às reservas e a quem espera pela GetYourGuide', async () => {
    const RESERVAS = 'Fechar não cancela as reservas que já existem.';
    await abrirSaidas(
      saida({ booked: 5, held: 2 }), saida({ start_time: '14:00', booked: 0, held: 1 }), saida({ start_time: '16:00', booked: 0 }),
    );
    const descricao = (hora) => noLinha(/^Fechar saída/, linhaDe(hora));
    expect(descricao('09:00')).toHaveAccessibleDescription(
      `${RESERVAS} Fechar só impede novas reservas: a GetYourGuide ainda pode confirmar as 2 pessoas que estão à espera, enquanto durar o prazo desses lugares.`,
    );
    expect(descricao('14:00')).toHaveAccessibleDescription(
      'Fechar só impede novas reservas: a GetYourGuide ainda pode confirmar a pessoa que está à espera, enquanto durar o prazo desse lugar.',
    );
    expect(linhaDe('14:00')).not.toHaveTextContent(RESERVAS);
    expect(descricao('16:00')).not.toHaveAccessibleDescription();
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

  it('a recusa é anunciada mesmo quando se guarda com Enter e o foco não sai do campo', async () => {
    servidor.mudar = async () => { throw falha(409, 'CAPACITY_BELOW_BOOKED', 'A capacidade não pode ficar abaixo dos lugares já reservados.'); };
    await abrirSaidas();
    fireEvent.click(noLinha(/^Alterar lugares/));
    fireEvent.change(campo(), { target: { value: '5' } });
    fireEvent.submit(campo().closest('form'));
    expect(await within(linhaDe('09:00')).findByRole('alert')).toHaveTextContent('Já há 7 pessoas nesta saída.');
    expect(campo()).toHaveFocus();
    expect(campo()).toHaveAccessibleDescription('Já há 7 pessoas nesta saída.');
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
    expect(within(linhaDe('09:00')).getByRole('alert')).toHaveTextContent('Esta saída foi cancelada entretanto.');
    expect(linhaDe('09:00')).not.toHaveTextContent('fechada');
    fecharLugares();
    expect(linhaDe('09:00')).toHaveFocus();
  });
});

/* Sem resposta ou com um 5xx o servidor pode ter gravado na mesma. gravou: se a mudanca ficou feita. */
describe('pedido que falha sem se saber se gravou', () => {
  const ABERTA_POR_LIGAR = 'A saída está aberta, mas pode haver reservas que ainda não estão ligadas a ela.';
  const LUGARES_POR_LIGAR = 'Os lugares ficaram guardados, mas pode haver reservas que ainda não estão ligadas a esta saída.';
  const POR_SABER = 'Não se sabe se a alteração ficou guardada. O que está nesta linha pode estar desactualizado.';
  let gravar;
  function perderResposta({ gravou, erro = semRede() }) {
    gravar = servidor.mudar;
    servidor.mudar = async (corpo) => { if (gravou) await gravar(corpo); throw erro; };
  }
  const semLeitura = () => { servidor.ler = async () => { throw semRede(); }; };
  const aviso = () => within(linhaDe('09:00')).findByRole('alert');
  /* Clica como o operador: com o foco no botao */
  function carregarEm(nome) {
    const b = noLinha(nome);
    b.focus();
    fireEvent.click(b);
  }

  it.each([['sem resposta', semRede()], ['com um 500', falha(500, 'INTERNAL_ERROR', 'Erro interno do servidor')]])('fechar, gravado, %s: fica feito e sem erro, e o foco não vai para Reabrir', async (_, erro) => {
    perderResposta({ gravou: true, erro });
    await abrirSaidas();
    carregarEm(/^Fechar saída/);
    expect(await screen.findByText('Fechada')).toBeInTheDocument();
    await waitFor(() => expect(linhaDe('09:00')).toHaveFocus());
    expect(noLinha(/^Reabrir/)).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('fechar, não gravado: o erro, e o botão continua a fechar', async () => {
    perderResposta({ gravou: false });
    await abrirSaidas();
    carregarEm(/^Fechar saída/);
    expect(await aviso()).toHaveTextContent(getT('pt')('errors.network'));
    expect(linhaDe('09:00')).toHaveTextContent('Aberta');
    expect(noLinha(/^Fechar saída/)).toHaveFocus();
  });

  it('reabrir, gravado: diz o que pode faltar, e o botão repete o pedido e traz os avisos', async () => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ status: 'closed' }));
    carregarEm(/^Reabrir/);
    expect(await aviso()).toHaveTextContent(ABERTA_POR_LIGAR);
    expect(linhaDe('09:00')).toHaveTextContent('Aberta');
    const ligar = noLinha(/^Ligar as reservas/);
    await waitFor(() => expect(ligar).toHaveFocus());

    servidor.mudar = async (corpo) => ({ ...(await gravar(corpo)), warnings: [{ reservation_id: 'r1', date: HOJE, start_time: '09:00', code: 'DEPARTURE_FULL' }] });
    fireEvent.click(ligar);
    expect(await screen.findByText('A alteração ficou guardada. Reveja esta saída:')).toBeInTheDocument();
    expect(mudancas.map(([c]) => c.status)).toEqual(['open', 'open']);
    expect(screen.queryByText(ABERTA_POR_LIGAR)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ligar as reservas/ })).not.toBeInTheDocument();
    expect(linhaDe('09:00')).toHaveFocus();
  });

  it('reabrir, gravado: se repetir também falhar, a mensagem continua', async () => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ status: 'closed' }));
    carregarEm(/^Reabrir/);
    await aviso();
    carregarEm(/^Ligar as reservas/);
    await waitFor(() => expect(mudancas).toHaveLength(2));
    await waitFor(() => expect(noLinha(/^Ligar as reservas/)).toBeEnabled());
    expect(await aviso()).toHaveTextContent(ABERTA_POR_LIGAR);
  });

  it('a mensagem de reservas por ligar não se perde ao abrir e cancelar os lugares', async () => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ status: 'closed' }));
    carregarEm(/^Reabrir/);
    await aviso();
    fireEvent.click(noLinha(/^Alterar lugares/));
    fireEvent.click(botao('Cancelar'));
    expect(screen.getByText(ABERTA_POR_LIGAR)).toBeInTheDocument();
  });

  it('repetir com uma recusa clara: o erro, a mensagem continua, e o foco não vai para Fechar saída', async () => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ status: 'closed' }));
    carregarEm(/^Reabrir/);
    await aviso();
    servidor.mudar = async () => { throw falha(403, 'OPERATOR_ONLY', 'Apenas operadores podem gerir saídas'); };
    carregarEm(/^Ligar as reservas/);
    expect(await screen.findByText('Apenas operadores podem gerir saídas')).toBeInTheDocument();
    expect(screen.getByText(ABERTA_POR_LIGAR)).toBeInTheDocument();
    await waitFor(() => expect(noLinha(/^Ligar as reservas/)).toHaveFocus());
  });

  it.each([[true], [false]])('com reservas por ligar, um fecho que não ficou gravado não apaga a mensagem (linha lida logo: %s)', async (leLogo) => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ status: 'closed' }));
    carregarEm(/^Reabrir/);
    await aviso();
    servidor.mudar = async () => { throw semRede(); };
    const ler = servidor.ler;
    if (!leLogo) semLeitura();
    carregarEm(/^Fechar saída/);
    if (!leLogo) {
      const outra = await screen.findByRole('button', { name: /^Ler outra vez/ });
      servidor.ler = ler;
      fireEvent.click(outra);
    }
    expect(await screen.findByText(getT('pt')('errors.network'))).toBeInTheDocument();
    expect(screen.getByText(ABERTA_POR_LIGAR)).toBeInTheDocument();
    expect(noLinha(/^Fechar saída/)).toBeEnabled();
  });

  it('reabrir uma saída sem ninguém, gravado: não há reservas por ligar, fica feito', async () => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ status: 'closed', booked: 0 }));
    carregarEm(/^Reabrir/);
    expect(await screen.findByText('Aberta')).toBeInTheDocument();
    await waitFor(() => expect(linhaDe('09:00')).toHaveFocus());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reabrir, não gravado: o erro, e o botão continua a reabrir', async () => {
    perderResposta({ gravou: false });
    await abrirSaidas(saida({ status: 'closed' }));
    carregarEm(/^Reabrir/);
    expect(await aviso()).toHaveTextContent(getT('pt')('errors.network'));
    expect(noLinha(/^Reabrir/)).toHaveFocus();
  });

  it.each([
    ['fechar', 'open', /^Fechar saída/, false, 'Aberta', /^Fechar saída/],
    ['fechar', 'open', /^Fechar saída/, true, 'Fechada', /^Reabrir/],
    ['reabrir', 'closed', /^Reabrir/, false, 'Fechada', /^Reabrir/],
    ['reabrir', 'closed', /^Reabrir/, true, 'Aberta', /^Ligar as reservas/],
  ])('%s (%s) sem conseguir ler a linha: diz que não se sabe e só deixa ler outra vez', async (_, status, accao, gravou, estadoFinal, botaoFinal) => {
    perderResposta({ gravou });
    await abrirSaidas(saida({ status }));
    const ler = servidor.ler;
    semLeitura();
    carregarEm(accao);
    expect(await aviso()).toHaveTextContent(POR_SABER);
    expect(within(linhaDe('09:00')).getAllByRole('button')).toEqual([noLinha(/^Ler outra vez/)]);
    await waitFor(() => expect(noLinha(/^Ler outra vez/)).toHaveFocus());

    fireEvent.click(noLinha(/^Ler outra vez/));
    await waitFor(() => expect(noLinha(/^Ler outra vez/)).toBeEnabled());
    expect(await aviso()).toHaveTextContent(POR_SABER);

    servidor.ler = ler;
    fireEvent.click(noLinha(/^Ler outra vez/));
    expect(await within(linhaDe('09:00')).findByRole('button', { name: botaoFinal })).toBeEnabled();
    expect(within(linhaDe('09:00')).getByText(estadoFinal)).toBeInTheDocument();
    expect(screen.queryByText(POR_SABER)).not.toBeInTheDocument();
    expect(mudancas).toHaveLength(1);
  });

  it('se a saída foi cancelada entretanto, diz isso em vez do erro do pedido', async () => {
    servidor.mudar = async () => { servidor.saidas = [saida({ status: 'cancelled' })]; throw semRede(); };
    await abrirSaidas();
    carregarEm(/^Fechar saída/);
    expect(await aviso()).toHaveTextContent('Esta saída foi cancelada entretanto.');
    await waitFor(() => expect(linhaDe('09:00')).toHaveFocus());
  });

  it('lugares, gravados: não parece uma recusa, e pode-se ligar as reservas que faltem', async () => {
    perderResposta({ gravou: true, erro: falha(500, 'INTERNAL_ERROR', 'Erro interno do servidor') });
    await abrirSaidas();
    alterarPara('20');
    expect(await aviso()).toHaveTextContent(LUGARES_POR_LIGAR);
    expect(linhaDe('09:00')).toHaveTextContent('7 de 20 lugares');
    expect(linhaDe('09:00')).not.toHaveTextContent('Erro interno');
    fecharLugares();
    await waitFor(() => expect(noLinha(/^Ligar as reservas/)).toHaveFocus());
    servidor.mudar = gravar;
    fireEvent.click(noLinha(/^Ligar as reservas/));
    await waitFor(() => expect(screen.queryByText(LUGARES_POR_LIGAR)).not.toBeInTheDocument());
    expect(mudancas.map(([c]) => c.capacity)).toEqual([20, 20]);
  });

  /* Entre a mensagem e o clique outra pessoa pode ter mudado a saida: repetir o pedido antigo desfazia isso */
  it.each([
    ['fechada', { status: 'closed' }, 'Fechada', '7 de 10 lugares'],
    ['cancelada', { status: 'cancelled' }, 'Esta saída foi cancelada entretanto.', '7 de 10 lugares'],
    ['sem ninguém', { booked: 0 }, 'Aberta', '0 de 10 lugares'],
  ])('reabrir por ligar, e a saída entretanto ficou %s: não envia, tira a mensagem e mostra a linha actual', async (_, mudou, texto, lugares) => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ status: 'closed' }));
    carregarEm(/^Reabrir/);
    await aviso();
    servidor.saidas = [saida(mudou)];
    servidor.mudar = gravar;
    carregarEm(/^Ligar as reservas/);
    await waitFor(() => expect(screen.queryByText(ABERTA_POR_LIGAR)).not.toBeInTheDocument());
    expect(linhaDe('09:00')).toHaveTextContent(texto);
    expect(linhaDe('09:00')).toHaveTextContent(lugares);
    expect(mudancas).toHaveLength(1);
    expect(linhaDe('09:00')).toHaveFocus();
  });

  it('lugares por ligar, e outra pessoa mudou os lugares: não volta a pôr os antigos', async () => {
    perderResposta({ gravou: true });
    await abrirSaidas();
    alterarPara('20');
    await aviso();
    servidor.saidas = [saida({ capacity: 15 })];
    servidor.mudar = gravar;
    carregarEm(/^Ligar as reservas/);
    expect(await screen.findByText('7 de 15 lugares')).toBeInTheDocument();
    expect(screen.queryByText(LUGARES_POR_LIGAR)).not.toBeInTheDocument();
    expect(mudancas).toHaveLength(1);
  });

  it('uma leitura das datas que já mostra outros lugares tira a mensagem', async () => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ date: '2027-01-12' }));
    const linha = () => linhaDe('09:00', /12 de janeiro/);
    fireEvent.click(noLinha(/^Alterar lugares/, linha()));
    fireEvent.change(campo(), { target: { value: '20' } });
    fireEvent.click(botao('Guardar'));
    expect(await screen.findByText(LUGARES_POR_LIGAR)).toBeInTheDocument();
    servidor.saidas = [saida({ date: '2027-01-12', capacity: 15 })];
    fireEvent.click(botao('Semana seguinte'));
    await waitFor(() => expect(linha()).toHaveTextContent('7 de 15 lugares'));
    expect(screen.queryByText(LUGARES_POR_LIGAR)).not.toBeInTheDocument();
  });

  it('se não conseguir ler a saída antes de ligar, não envia, diz isso e deixa repetir', async () => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ status: 'closed' }));
    carregarEm(/^Reabrir/);
    await aviso();
    const ler = servidor.ler;
    semLeitura();
    servidor.mudar = gravar;
    carregarEm(/^Ligar as reservas/);
    expect(await screen.findByText('Não foi possível ler esta saída outra vez. As reservas não foram ligadas.')).toBeInTheDocument();
    expect(mudancas).toHaveLength(1);
    servidor.ler = ler;
    fireEvent.click(noLinha(/^Ligar as reservas/));
    await waitFor(() => expect(screen.queryByText(ABERTA_POR_LIGAR)).not.toBeInTheDocument());
    expect(mudancas).toHaveLength(2);
  });

  it('lugares de uma saída fechada, gravados: não há nada a ligar, fica feito', async () => {
    perderResposta({ gravou: true });
    await abrirSaidas(saida({ status: 'closed' }));
    alterarPara('20');
    expect(await screen.findByText('7 de 20 lugares')).toBeInTheDocument();
    await waitFor(fecharLugares);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('lugares, sem conseguir ler a linha: depois de ler, o que não ficou gravado volta ao campo', async () => {
    perderResposta({ gravou: false });
    await abrirSaidas();
    const ler = servidor.ler;
    semLeitura();
    alterarPara('20');
    expect(await aviso()).toHaveTextContent(POR_SABER);
    fecharLugares();
    servidor.ler = ler;
    fireEvent.click(noLinha(/^Ler outra vez/));
    await waitFor(() => expect(campo()).toHaveValue('20'));
    expect(campo()).toHaveAccessibleDescription(getT('pt')('errors.network'));
    expect(linhaDe('09:00')).toHaveTextContent('7 de 10 lugares');
  });
});

describe('fechar a janela enquanto uma linha grava', () => {
  const PORQUE = 'Há uma alteração a ser guardada. Pode fechar a janela quando terminar.';

  it.each([
    ['X', () => fireEvent.click(botao('Fechar'))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['clique fora', () => fireEvent.click(screen.getByRole('dialog').parentElement)],
  ])('%s: a janela fica aberta e diz porquê; depois já fecha', async (_, tentarFechar) => {
    const resposta = adiada();
    servidor.mudar = () => resposta.promessa;
    await abrirSaidas();
    fireEvent.click(noLinha(/^Fechar saída/));
    expect(screen.queryByText(PORQUE)).not.toBeInTheDocument();
    tentarFechar();
    expect(screen.getByRole('alert')).toHaveTextContent(PORQUE);
    await act(async () => resposta.resolve({ data: saida({ status: 'closed' }), warnings: [] }));
    expect(screen.getByText('Fechada')).toBeInTheDocument();
    expect(screen.queryByText(PORQUE)).not.toBeInTheDocument();
    tentarFechar();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a explicação não volta a aparecer sozinha na gravação seguinte', async () => {
    const respostas = [adiada(), adiada()];
    servidor.mudar = () => respostas[mudancas.length - 1].promessa;
    await abrirSaidas();
    fireEvent.click(noLinha(/^Fechar saída/));
    fireEvent.keyDown(document, { key: 'Escape' });
    await act(async () => respostas[0].resolve({ data: saida({ status: 'closed' }), warnings: [] }));
    fireEvent.click(noLinha(/^Reabrir/));
    expect(mudancas).toHaveLength(2);
    expect(screen.queryByText(PORQUE)).not.toBeInTheDocument();
  });

  it('a carregar as datas, ou a ler uma linha outra vez, a janela fecha', async () => {
    await abrirSaidas();
    servidor.mudar = async () => { throw semRede(); };
    servidor.ler = async () => { throw semRede(); };
    fireEvent.click(noLinha(/^Fechar saída/));
    const ler = await screen.findByRole('button', { name: /^Ler outra vez/ });
    await waitFor(() => expect(ler).toBeEnabled());
    servidor.ler = () => new Promise(() => {});
    fireEvent.click(ler);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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
    servidor.mudar = async () => { throw semRede(); };
    servidor.ler = async () => { throw semRede(); };
    fireEvent.click(screen.getByRole('button', { name: /^Reopen/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(portuguesNoEcra([], janela)).toEqual([]);
    await screen.findByRole('button', { name: /^Read again/ });
    expect(portuguesNoEcra([], janela)).toEqual([]);
    expect(chavesCruas(['units', 'common', 'errors'], janela)).toEqual([]);
  });
});
