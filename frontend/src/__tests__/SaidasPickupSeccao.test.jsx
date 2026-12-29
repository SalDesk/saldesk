/* Saidas e locais de recolha na ficha da actividade. Os testes passam pela pagina Units inteira e so a rede
   e simulada (services/api): o que se verifica sao os pedidos que saem e o que o operador ve. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Units from '../pages/Units';
import api from '../services/api';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }) => <div>{children}</div>,
  TileLayer: () => null,
  Marker: () => null,
  useMapEvents: () => null,
}));
vi.mock('leaflet', () => ({ default: { divIcon: () => ({}) }, divIcon: () => ({}) }));

const HORARIOS = [{ time: '09:00', capacity: 9 }];
const META = { tour_type: 'grupo', languages: ['PT'], time_slots: HORARIOS };
function actividade({ meta, ...over } = {}) {
  return {
    id: 'u1', name: 'Volta à ilha', unit_type: 'Tour', status: 'active', base_price: 40, capacity: 12, images: [],
    category_id: 'c1', lat: 16.7, lng: -22.9, conect_status: 'draft', ota_product_ids: {}, uses_departures: false, pickup_mode: 'shared',
    description: JSON.stringify({ ...META, ...meta }), ...over,
  };
}
const PONTOS = [
  { id: 'p1', name_pt: 'Hotel Riu', name_en: null, address: 'Santa Maria', active: true },
  { id: 'p2', name_pt: 'Hotel Morabeza', name_en: null, address: null, active: true },
  { id: 'p3', name_pt: 'Porto antigo', name_en: null, address: null, active: false },
];
const linha = (over) => ({
  pickup_point_id: 'p1', name_pt: 'Hotel Riu', name_en: null, address: 'Santa Maria', point_active: true,
  minutes_before: 30, price: 5.5, quota: null, active: true, sort: 0, ...over,
});

/* Servidor simulado: cada teste muda so o que lhe interessa */
let servidor;
let pedidos;
const falha = (status, code, error) => Object.assign(new Error('falha'), { response: { status, data: { code, error } } });
const semRede = () => Object.assign(new Error('Network Error'), { isAxiosError: true });

function ligarServidor() {
  const responder = (method) => async (url, body) => {
    pedidos.push({ method, url, body });
    const chave = `${method} ${url}`;
    if (chave === 'get /units') return { data: { data: [servidor.unit, ...servidor.outras] } };
    if (chave === 'get /units/u1/pickups') return { data: { data: await servidor.lista() } };
    if (chave === 'get /pickup-points') return { data: { data: servidor.pontos } };
    if (chave === 'put /units/u1') {
      servidor.unit = { ...servidor.unit, ...body };
      if (servidor.falhaDepoisDeGravar) throw servidor.falhaDepoisDeGravar;
      return { data: { data: servidor.unit, warnings: servidor.avisos } };
    }
    if (chave === 'put /units/u1/pickups') return { data: { data: await servidor.gravarLista(body), warnings: servidor.avisosDaLista } };
    if (chave === 'post /pickup-points') return { data: { data: await servidor.criarPonto(body) } };
    if (chave === 'post /units') return { data: { data: { id: 'u9', status: 'active', images: [], ...body } } };
    if (chave === 'put /pickup-points/p1') return { data: { data: await servidor.mudarPonto(body) } };
    if (chave === 'delete /pickup-points/p1') return { data: { data: await servidor.apagarPonto() } };
    if (url.startsWith('/partner-offers/')) return { data: { data: null } };
    throw new Error(`pedido inesperado: ${chave}`);
  };
  for (const m of ['get', 'put', 'post', 'delete']) api[m].mockReset().mockImplementation(responder(m));
}

const escritas = () => pedidos.filter((p) => p.method !== 'get');
const corpoDaUnidade = (n = 0) => pedidos.filter((p) => p.method === 'put' && p.url === '/units/u1')[n]?.body;
const listasGravadas = () => pedidos.filter((p) => p.method === 'put' && p.url === '/units/u1/pickups').map((p) => p.body);
const botao = (nome) => screen.getByRole('button', { name: nome });
const campo = (nome) => screen.getByLabelText(nome);
const escrever = (nome, valor) => fireEvent.change(campo(nome), { target: { value: valor } });
const cabecalho = () => screen.getByRole('button', { name: /^Saídas e locais de recolha/ });
const interruptor = () => screen.getByRole('switch', { name: 'Gerir saídas por data' });
const guardar = () => fireEvent.click(botao('Guardar alterações'));
const janelaFechou = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

async function abrirFicha(unit = actividade()) {
  servidor.unit = unit;
  render(<Units />);
  fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
}
/* Abre a ficha e a seccao, e espera pela lista de locais */
async function abrirSeccao(unit) {
  await abrirFicha(unit);
  fireEvent.click(cabecalho());
  await screen.findByRole('button', { name: 'Adicionar local' });
}
function adicionarExistente(id) {
  fireEvent.click(botao('Adicionar local'));
  escrever('Local existente', id);
  fireEvent.click(botao('Adicionar'));
}

beforeEach(() => {
  useUiStore.setState({ lang: 'pt' });
  useAuthStore.setState({ operator: { operator_type: 'activity', slug: 'op' } });
  pedidos = [];
  servidor = {
    unit: null, outras: [], avisos: [], avisosDaLista: [], falhaDepoisDeGravar: null,
    lista: async () => [], gravarLista: async (l) => l, pontos: PONTOS,
    mudarPonto: async (b) => ({ ...PONTOS[0], ...b }), apagarPonto: async () => ({ deactivated: true }),
    criarPonto: async (b) => ({ id: 'p9', name_en: null, address: null, active: true, ...b }),
  };
  ligarServidor();
});
afterEach(() => { cleanup(); useAuthStore.setState({ operator: null }); });

describe('secção fechada e actividade por criar', () => {
  it('ao criar mostra só a frase a pedir para guardar primeiro, e o POST não leva os campos novos', async () => {
    servidor.unit = actividade();
    render(<Units />);
    fireEvent.click(await screen.findByRole('button', { name: 'Novo tour' }));
    expect(screen.getByText('Guarde a actividade primeiro para gerir as saídas e os locais de recolha.')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Ex: Mergulho ao Amanhecer'), { target: { value: 'Passeio' } });
    fireEvent.change(screen.getByPlaceholderText('Ex: 12'), { target: { value: '8' } });
    fireEvent.click(botao('Criar tour'));
    await janelaFechou();
    expect(escritas().map((p) => p.url)).toEqual(['/units']);
    expect(escritas()[0].body).not.toHaveProperty('uses_departures');
    expect(escritas()[0].body).not.toHaveProperty('pickup_mode');
  });

  it.each([[true, 'Saídas ligadas'], [false, 'Saídas desligadas']])('fechada por omissão; o cabeçalho diz o estado (%s)', async (uses_departures, texto) => {
    await abrirFicha(actividade({ uses_departures }));
    expect(cabecalho()).toHaveAttribute('aria-expanded', 'false');
    expect(cabecalho()).toHaveTextContent(texto);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('sem mexer na secção o corpo é o de sempre e não há nenhum pedido de recolha', async () => {
    await abrirFicha();
    guardar();
    await janelaFechou();
    expect(Object.keys(corpoDaUnidade())).toEqual([
      'name', 'description', 'unit_type', 'base_price', 'price_unit', 'capacity', 'status', 'images', 'ota_product_ids', 'lat', 'lng',
    ]);
    expect(pedidos.filter((p) => /pickup/.test(p.url))).toEqual([]);
  });

  it('abrir a secção sem mudar nada também não muda o que se grava', async () => {
    servidor.lista = async () => [linha()];
    await abrirSeccao();
    guardar();
    await janelaFechou();
    expect(corpoDaUnidade()).not.toHaveProperty('uses_departures');
    expect(corpoDaUnidade()).not.toHaveProperty('pickup_mode');
    expect(listasGravadas()).toEqual([]);
  });
});

describe('interruptor das saídas', () => {
  it('sem horários não liga, e diz porquê', async () => {
    await abrirSeccao(actividade({ meta: { time_slots: [] } }));
    expect(interruptor()).toBeDisabled();
    expect(interruptor()).toHaveAccessibleDescription(/Para ligar, adicione pelo menos um horário/);
    interruptor().click();
    expect(interruptor()).toHaveAttribute('aria-checked', 'false');
  });

  it('lê os horários que estão a ser escritos: liga assim que há hora e lugares', async () => {
    await abrirSeccao(actividade({ meta: { time_slots: [] } }));
    fireEvent.click(botao('Adicionar horário'));
    escrever('Hora do horário 1', '09:00');
    expect(interruptor()).toBeDisabled();
    escrever('Lugares do horário 1', '2.5');
    expect(interruptor()).toBeDisabled();
    escrever('Lugares do horário 1', '9');
    expect(interruptor()).toBeEnabled();
    fireEvent.click(interruptor());
    guardar();
    await janelaFechou();
    expect(corpoDaUnidade().uses_departures).toBe(true);
    expect(corpoDaUnidade()).not.toHaveProperty('pickup_mode');
  });

  it('ligada e sem horários: não guarda, a secção abre com o erro, e pode sempre desligar', async () => {
    await abrirFicha(actividade({ uses_departures: true }));
    fireEvent.click(botao('Remover horário 1'));
    guardar();
    expect(cabecalho()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/^As saídas precisam de pelo menos um horário/)).toBeInTheDocument();
    expect(escritas()).toEqual([]);
    fireEvent.click(interruptor());
    expect(interruptor()).toHaveAttribute('aria-checked', 'false');
    guardar();
    await janelaFechou();
    expect(corpoDaUnidade().uses_departures).toBe(false);
  });
});

describe('locais de recolha', () => {
  it('adicionar um local existente mostra a linha; grava-se a actividade e depois a lista', async () => {
    await abrirSeccao();
    adicionarExistente('p1');
    expect(screen.getByText('Hotel Riu')).toBeInTheDocument();
    escrever('Preço por pessoa (€): Hotel Riu', '7,5');
    guardar();
    await janelaFechou();
    expect(escritas().map((p) => p.url)).toEqual(['/units/u1', '/units/u1/pickups']);
    expect(listasGravadas()).toEqual([[{ pickup_point_id: 'p1', minutes_before: 0, price: 7.5, quota: null, active: true }]]);
  });

  it('não oferece os locais inactivos nem os que já estão na lista', async () => {
    servidor.lista = async () => [linha()];
    await abrirSeccao();
    fireEvent.click(botao('Adicionar local'));
    expect([...campo('Local existente').options].map((o) => o.value)).toEqual(['', 'p2']);
  });

  it('tirar da actividade e apagar da conta têm textos à vista diferentes', async () => {
    servidor.lista = async () => [linha()];
    await abrirSeccao();
    expect(botao('Retirar Hotel Riu desta actividade')).toHaveTextContent(/^Retirar$/);
    expect(botao('Apagar da conta: Hotel Riu')).toHaveTextContent(/^Apagar da conta$/);
  });

  it('retirar um local grava a lista sem ele e não apaga o local', async () => {
    servidor.lista = async () => [linha({ active: false }), linha({ pickup_point_id: 'p2', name_pt: 'Hotel Morabeza', price: 0, sort: 1 })];
    await abrirSeccao();
    fireEvent.click(botao('Retirar Hotel Morabeza desta actividade'));
    guardar();
    await janelaFechou();
    expect(listasGravadas()).toEqual([[{ pickup_point_id: 'p1', minutes_before: 30, price: 5.5, quota: null, active: false }]]);
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('um local inactivo diz que está inactivo', async () => {
    servidor.lista = async () => [linha({ point_active: false })];
    await abrirSeccao();
    expect(screen.getByText('Inactivo: os clientes não vêem este local.')).toBeInTheDocument();
  });

  it('se a lista não carregar, o resto guarda-se e a lista não é tocada; tentar outra vez funciona', async () => {
    servidor.lista = async () => { throw semRede(); };
    await abrirFicha();
    fireEvent.click(cabecalho());
    expect(await screen.findByText(/^Não foi possível carregar os locais de recolha/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Adicionar local' })).not.toBeInTheDocument();
    servidor.lista = async () => [linha()];
    fireEvent.click(botao('Tentar novamente'));
    expect(await screen.findByText('Hotel Riu')).toBeInTheDocument();
    cleanup();

    servidor.lista = async () => { throw semRede(); };
    await abrirFicha();
    fireEvent.click(cabecalho());
    await screen.findByText(/^Não foi possível carregar os locais de recolha/);
    fireEvent.click(interruptor());
    guardar();
    await janelaFechou();
    expect(corpoDaUnidade().uses_departures).toBe(true);
    expect(listasGravadas()).toEqual([]);
  });
});

describe('local novo', () => {
  async function abrirNovo() {
    await abrirSeccao();
    fireEvent.click(botao('Adicionar local'));
    fireEvent.click(botao('Criar local novo'));
  }

  it('Enter cria o local e junta-o à lista, sem guardar a actividade', async () => {
    await abrirNovo();
    escrever('Nome (PT)', '  Hotel Budha ');
    escrever('Morada (opcional)', 'Rua 1');
    /* fireEvent devolve false quando houve preventDefault: o formulario da actividade nao e enviado */
    expect(fireEvent.keyDown(campo('Nome (PT)'), { key: 'Enter' })).toBe(false);
    expect(await screen.findByText('Hotel Budha')).toBeInTheDocument();
    expect(escritas()).toEqual([{ method: 'post', url: '/pickup-points', body: { name_pt: 'Hotel Budha', name_en: null, address: 'Rua 1' } }]);
    guardar();
    await janelaFechou();
    expect(listasGravadas()[0].map((l) => l.pickup_point_id)).toEqual(['p9']);
  });

  it('sem nome não há pedido; um erro do servidor aparece e o que foi escrito fica', async () => {
    await abrirNovo();
    fireEvent.click(botao('Criar e adicionar'));
    expect(campo('Nome (PT)')).toHaveAccessibleDescription('Escreva o nome do local.');
    expect(escritas()).toEqual([]);
    servidor.criarPonto = async () => { throw falha(400, 'NAME_TOO_LONG', 'O nome tem no máximo 120 caracteres'); };
    escrever('Nome (PT)', 'Hotel');
    fireEvent.click(botao('Criar e adicionar'));
    expect(await screen.findByText('O nome tem no máximo 120 caracteres')).toBeInTheDocument();
    expect(campo('Nome (PT)')).toHaveValue('Hotel');
  });

  it('um local escrito e ainda por criar não se perde ao guardar a actividade', async () => {
    await abrirNovo();
    escrever('Nome (PT)', 'Hotel');
    guardar();
    expect(screen.getByText('Adicione este local ou cancele, antes de guardar a actividade.')).toBeInTheDocument();
    expect(escritas()).toEqual([]);
  });

  it('todos os botões da secção são type="button"', async () => {
    await abrirNovo();
    const seccao = cabecalho().parentElement;
    fireEvent.click(botao('Opções avançadas'));
    const tipos = within(seccao).getAllByRole('button').map((b) => b.getAttribute('type'));
    expect(tipos.length).toBeGreaterThan(3);
    expect(new Set(tipos)).toEqual(new Set(['button']));
  });
});

describe('mudar e apagar um local', () => {
  const usadoEm = (...units) => [{ ...PONTOS[0], units }, ...PONTOS.slice(1)];
  const ESTA = { id: 'u1', name: 'Volta à ilha' };
  async function abrirComLocal() {
    servidor.lista = async () => [linha()];
    await abrirSeccao();
  }
  const mudar = () => fireEvent.click(botao('Mudar nome ou morada: Hotel Riu'));
  const apagar = () => fireEvent.click(botao('Apagar da conta: Hotel Riu'));
  const pergunta = () => screen.getByRole('group', { name: 'Quer apagar Hotel Riu da sua conta?' });

  it('muda o nome em português e inglês e a morada, logo na conta e sem gravar a actividade', async () => {
    servidor.pontos = [{ ...PONTOS[0], name_en: 'Riu Hotel' }, PONTOS[1]];
    await abrirComLocal();
    mudar();
    expect(campo('Nome (PT)')).toHaveFocus();
    expect(campo('Nome (EN, opcional)')).toHaveValue('Riu Hotel');
    expect(campo('Morada (opcional)')).toHaveValue('Santa Maria');
    expect(screen.getByText('A mudança fica guardada na sua conta e vale para todas as actividades que usam este local.')).toBeInTheDocument();
    escrever('Nome (PT)', ' Riu Palace ');
    escrever('Nome (EN, opcional)', '');
    fireEvent.click(botao('Guardar local'));
    expect(await screen.findByText('Riu Palace')).toBeInTheDocument();
    expect(escritas()).toEqual([{ method: 'put', url: '/pickup-points/p1', body: { name_pt: 'Riu Palace', name_en: null, address: 'Santa Maria' } }]);
    await waitFor(() => expect(botao('Mudar nome ou morada: Riu Palace')).toHaveFocus());
    /* o preco e os minutos nao mudaram: ao guardar a actividade a lista nao segue */
    guardar();
    await janelaFechou();
    expect(listasGravadas()).toEqual([]);
  });

  it('sem nome não envia; com um erro fica o que foi escrito', async () => {
    await abrirComLocal();
    mudar();
    escrever('Nome (PT)', '  ');
    fireEvent.click(botao('Guardar local'));
    expect(campo('Nome (PT)')).toHaveAccessibleDescription('Escreva o nome do local.');
    expect(escritas()).toEqual([]);
    servidor.mudarPonto = async () => { throw falha(400, 'NAME_TOO_LONG', 'O nome tem no máximo 120 caracteres'); };
    escrever('Nome (PT)', 'Hotel');
    fireEvent.click(botao('Guardar local'));
    expect(await screen.findByText('O nome tem no máximo 120 caracteres')).toHaveAttribute('role', 'alert');
    expect(campo('Nome (PT)')).toHaveValue('Hotel');
  });

  it('uma mudança escrita e por guardar não se perde ao guardar a actividade; sem mudança não impede', async () => {
    await abrirComLocal();
    mudar();
    escrever('Nome (PT)', 'Outro');
    guardar();
    expect(campo('Nome (PT)')).toHaveAccessibleDescription('Guarde este local ou cancele, antes de guardar a actividade.');
    expect(escritas()).toEqual([]);
    escrever('Nome (PT)', 'Hotel Riu');
    guardar();
    await janelaFechou();
    expect(escritas().map((p) => p.url)).toEqual(['/units/u1']);
  });

  it.each([
    ['outras actividades', usadoEm(ESTA, { id: 'u2', name: 'Mergulho' }, { id: 'u3', name: 'Pesca' }), 'Também deixa de ser oferecido nestas actividades: Mergulho, Pesca.'],
    ['só esta', usadoEm(ESTA), 'Só esta actividade usa este local.'],
    ['lista vazia', usadoEm(), 'Deixa de ser oferecido em todas as actividades que o usam.'],
    ['sem lista', PONTOS, 'Deixa de ser oferecido em todas as actividades que o usam.'],
  ])('antes de apagar pergunta e diz onde é usado (%s); cancelar não apaga', async (_, pontos, frase) => {
    servidor.pontos = pontos;
    await abrirComLocal();
    apagar();
    expect(pergunta()).toHaveTextContent(`${frase} As reservas já feitas mantêm a recolha.`);
    fireEvent.click(within(pergunta()).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('group', { name: /^Quer apagar/ })).not.toBeInTheDocument();
    await waitFor(() => expect(botao('Apagar da conta: Hotel Riu')).toHaveFocus());
    expect(escritas()).toEqual([]);
  });

  it('confirmar apaga na conta, tira a linha, não o volta a oferecer, e a lista grava-se sem ele', async () => {
    await abrirComLocal();
    apagar();
    fireEvent.click(within(pergunta()).getByRole('button', { name: 'Apagar da conta' }));
    await waitFor(() => expect(screen.queryByText('Hotel Riu')).not.toBeInTheDocument());
    expect(escritas().map((p) => [p.method, p.url])).toEqual([['delete', '/pickup-points/p1']]);
    await waitFor(() => expect(botao('Adicionar local')).toHaveFocus());
    fireEvent.click(botao('Adicionar local'));
    expect([...campo('Local existente').options].map((o) => o.value)).toEqual(['', 'p2']);
    guardar();
    await janelaFechou();
    expect(listasGravadas()).toEqual([[]]);
  });

  it('um erro ao apagar aparece e o local fica; se já não existir, sai da lista', async () => {
    servidor.apagarPonto = async () => { throw falha(500, 'INTERNAL_ERROR', 'Erro interno do servidor'); };
    await abrirComLocal();
    apagar();
    const confirmar = () => fireEvent.click(within(pergunta()).getByRole('button', { name: 'Apagar da conta' }));
    confirmar();
    expect(await screen.findByText('Erro interno do servidor')).toHaveAttribute('role', 'alert');
    expect(screen.getByText('Hotel Riu')).toBeInTheDocument();
    servidor.apagarPonto = async () => { throw falha(404, 'NOT_FOUND', 'Local de recolha não encontrado'); };
    confirmar();
    await waitFor(() => expect(screen.queryByText('Hotel Riu')).not.toBeInTheDocument());
  });
});

describe('o que a página pública faz com os locais', () => {
  const OBRIGATORIA = 'A actividade não tem ponto de encontro: o cliente tem de escolher um destes locais para reservar.';
  it('sem ponto de encontro diz que a escolha é obrigatória, e deixa de o dizer quando se escreve um', async () => {
    servidor.lista = async () => [linha()];
    await abrirSeccao();
    expect(screen.getByText(OBRIGATORIA)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Ponto de encontro' }), { target: { value: 'Pontão' } });
    expect(screen.queryByText(OBRIGATORIA)).not.toBeInTheDocument();
  });

  it('sem locais à vista dos clientes não o diz', async () => {
    servidor.lista = async () => [linha({ active: false })];
    await abrirSeccao();
    expect(screen.queryByText(OBRIGATORIA)).not.toBeInTheDocument();
  });

  it('a caixa "Inclui recolha no hotel" diz que os locais de recolha têm prioridade', async () => {
    const TEXTO = 'Se a actividade tiver locais de recolha, a página pública mostra esses locais e o preço em vez deste texto.';
    await abrirFicha();
    const caixa = screen.getByRole('checkbox', { name: 'Inclui recolha no hotel' });
    expect(screen.queryByText(TEXTO)).not.toBeInTheDocument();
    fireEvent.click(caixa);
    expect(caixa).toHaveAccessibleDescription(TEXTO);
  });
});

describe('preço: por pessoa ou por viatura', () => {
  const opcao = (type, extra) => ({ id: type, name_pt: type, type, price: 30, ...extra });
  it.each([
    ['só preço por pessoa', {}, {}, 'Preço por pessoa (€)'],
    ['marcada como privada, mas só com preço por pessoa', {}, { tour_type: 'privado' }, 'Preço por pessoa (€)'],
    ['só preço privado', { base_price: 0 }, { price_private: 120 }, 'Preço por viatura (€)'],
    ['por pessoa e escalões privados', {}, { price_tiers: [{ pax_min: 1, pax_max: 4, price: 100 }] }, 'Preço por pessoa ou por viatura (€)'],
    ['opções por grupo e por veículo mandam na tabela', {}, { price_child: 10, options: [opcao('per_group'), opcao('per_vehicle', { seats: 4 })] }, 'Preço por viatura (€)'],
    ['opção por pessoa manda no preço privado', {}, { price_private: 120, options: [opcao('per_person')] }, 'Preço por pessoa (€)'],
    ['opções dos dois tipos', {}, { options: [opcao('per_person'), opcao('per_vehicle', { seats: 4 })] }, 'Preço por pessoa ou por viatura (€)'],
  ])('%s', async (_, unit, meta, rotulo) => {
    servidor.lista = async () => [linha()];
    await abrirSeccao(actividade({ ...unit, meta }));
    expect(campo(`${rotulo}: Hotel Riu`)).toHaveValue('5.5');
  });
});

describe('opções avançadas e validação', () => {
  it('fechadas por omissão; a quota só aparece no modo de número próprio', async () => {
    servidor.lista = async () => [linha()];
    await abrirSeccao(actividade({ uses_departures: true }));
    expect(botao('Opções avançadas')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(botao('Opções avançadas'));
    expect(campo('Minutos antes da saída: Hotel Riu')).toHaveValue('30');
    expect(screen.queryByLabelText('Lugares neste local: Hotel Riu')).not.toBeInTheDocument();
    escrever('Lugares em cada local', 'quota');
    escrever('Lugares neste local: Hotel Riu', '4');
    guardar();
    await janelaFechou();
    expect(corpoDaUnidade().pickup_mode).toBe('quota');
    expect(corpoDaUnidade()).not.toHaveProperty('uses_departures');
    expect(listasGravadas()).toEqual([[{ pickup_point_id: 'p1', minutes_before: 30, price: 5.5, quota: 4, active: true }]]);
  });

  it('abertas quando o modo gravado é a quota', async () => {
    servidor.lista = async () => [linha({ quota: 3 })];
    await abrirSeccao(actividade({ pickup_mode: 'quota' }));
    expect(botao('Opções avançadas')).toHaveAttribute('aria-expanded', 'true');
    expect(campo('Lugares neste local: Hotel Riu')).toHaveValue('3');
  });

  it.each([
    ['Minutos antes da saída: Hotel Riu', ['721', '-1', '1.5', '', 'abc'], '720', 'Indique um número inteiro entre 0 e 720.'],
    ['Preço por pessoa (€): Hotel Riu', ['-1', '5.123', '1.234,50', 'abc'], '5,25', 'Indique zero ou mais, com 2 casas decimais no máximo.'],
    ['Lugares neste local: Hotel Riu', ['0', '1.5', '-2', 'abc'], '', 'Indique um número inteiro maior que zero, ou deixe em branco.'],
  ])('%s: recusa o que o servidor recusa, junto ao campo', async (nome, maus, bom, mensagem) => {
    servidor.lista = async () => [linha({ quota: 3 })];
    await abrirSeccao(actividade({ pickup_mode: 'quota' }));
    for (const mau of maus) {
      escrever(nome, mau);
      guardar();
      expect(campo(nome)).toHaveAccessibleDescription(expect.stringContaining(mensagem));
    }
    expect(escritas()).toEqual([]);
    escrever(nome, bom);
    guardar();
    await janelaFechou();
    expect(listasGravadas()).toHaveLength(1);
  });

  it('um erro lá dentro abre a secção e as opções avançadas ao guardar', async () => {
    servidor.lista = async () => [linha()];
    await abrirSeccao();
    fireEvent.click(botao('Opções avançadas'));
    escrever('Minutos antes da saída: Hotel Riu', '900');
    fireEvent.click(botao('Opções avançadas'));
    fireEvent.click(cabecalho());
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    guardar();
    expect(campo('Minutos antes da saída: Hotel Riu')).toBeInvalid();
    expect(screen.getByText('Corrija os campos assinalados em Saídas e locais de recolha.')).toBeInTheDocument();
    expect(escritas()).toEqual([]);
  });
});

describe('depois de guardar', () => {
  it('actividade guardada e lista falhada: a janela fica, nada se perde, e guardar outra vez acaba', async () => {
    await abrirSeccao();
    fireEvent.click(interruptor());
    adicionarExistente('p1');
    escrever('Preço por pessoa (€): Hotel Riu', '6');
    servidor.gravarLista = async () => { throw falha(400, 'INVALID_PICKUP', 'Este local já não existe.'); };
    guardar();
    expect(await screen.findByText(/^A actividade ficou guardada, mas houve um erro ao guardar os locais de recolha\..*Este local já não existe\.$/)).toBeInTheDocument();
    expect(campo('Preço por pessoa (€): Hotel Riu')).toHaveValue('6');
    /* a unidade ja esta ligada no servidor: desligar agora tem de seguir no pedido */
    fireEvent.click(interruptor());
    servidor.gravarLista = async (l) => l;
    guardar();
    await janelaFechou();
    expect(corpoDaUnidade(0).uses_departures).toBe(true);
    expect(corpoDaUnidade(1).uses_departures).toBe(false);
    expect(listasGravadas()).toHaveLength(2);
    expect(listasGravadas()[1]).toEqual(listasGravadas()[0]);
  });

  it('se a actividade não se guardar, a lista não é enviada', async () => {
    await abrirSeccao();
    adicionarExistente('p1');
    api.put.mockRejectedValueOnce(falha(400, 'INVALID_VALUE', 'Valor inválido'));
    guardar();
    expect(await screen.findByText('Valor inválido')).toBeInTheDocument();
    expect(listasGravadas()).toEqual([]);
  });

  it('com avisos a janela fica com uma linha por saída e motivo, sem ids nem números inventados', async () => {
    servidor.avisos = [
      { reservation_id: 'r-secreto-1', date: '2027-01-12', start_time: '09:00', code: 'DEPARTURE_FULL' },
      { hold_id: 'h-secreto-2', date: '2027-01-12', start_time: '09:00', code: 'DEPARTURE_FULL' },
      { date: '2027-01-12', start_time: '09:00', code: 'CAPACITY_BELOW_BOOKED' },
      { reservation_id: 'r3', date: '2027-01-13', start_time: '09:00', code: 'DEPARTURE_CLOSED' },
      { reservation_id: 'r4', date: '2027-01-14', start_time: null, code: 'INVALID_TIME_SLOT' },
      { reservation_id: 'r5', date: '2027-01-15', start_time: '09:00', code: 'CODIGO_NOVO' },
    ];
    await abrirFicha();
    fireEvent.change(screen.getByDisplayValue('Volta à ilha'), { target: { value: 'Volta ao Sal' } });
    guardar();
    const janela = await screen.findByRole('dialog');
    await within(janela).findByText('A actividade ficou guardada. Reveja estas saídas:');
    const linhas = within(janela).getAllByRole('listitem').map((l) => l.textContent);
    expect(linhas).toHaveLength(5);
    expect(linhas[0]).toMatch(/^12\/01\/2027 às 09:00: .*Aumente os lugares/);
    expect(linhas[1]).toMatch(/^12\/01\/2027 às 09:00: .*manteve os lugares/);
    expect(linhas[2]).toMatch(/^13\/01\/2027 às 09:00: .*Reabra a saída/);
    expect(linhas[3]).toMatch(/^14\/01\/2027, sem hora: /);
    expect(linhas[4]).toMatch(/^15\/01\/2027 às 09:00: /);
    expect(janela).not.toHaveTextContent(/secreto|CODIGO_NOVO|null/);
    expect(botao('Editar')).toBeInTheDocument();
    expect(screen.getAllByText(/Volta ao Sal/).length).toBeGreaterThan(1); // titulo da janela e cartao da lista
    expect(within(janela).queryByRole('button', { name: 'Guardar alterações' })).not.toBeInTheDocument();
    fireEvent.click(within(janela).getByText('Fechar'));
    await janelaFechou();
    fireEvent.click(botao('Editar'));
    expect(screen.queryByText('A actividade ficou guardada. Reveja estas saídas:')).not.toBeInTheDocument();
  });

  it('avisos e lista falhada ao mesmo tempo: vêem-se os dois e o formulário fica', async () => {
    servidor.avisos = [{ reservation_id: 'r1', date: '2027-01-12', start_time: '09:00', code: 'DEPARTURE_FULL' }];
    servidor.gravarLista = async () => { throw semRede(); };
    await abrirSeccao();
    adicionarExistente('p1');
    guardar();
    expect(await screen.findByText(/erro ao guardar os locais de recolha/)).toBeInTheDocument();
    expect(screen.getAllByText(/^12\/01\/2027 às 09:00/)).toHaveLength(1);
    expect(botao('Guardar alterações')).toBeInTheDocument();
  });
});

describe('erro depois de o servidor gravar', () => {
  const erroNoFim = () => falha(500, 'INTERNAL_ERROR', 'Falhou no fim');
  async function guardarComErro() {
    servidor.falhaDepoisDeGravar = erroNoFim();
    guardar();
    await screen.findByText('Falhou no fim');
    servidor.falhaDepoisDeGravar = null;
  }

  it('interruptor: ligar, erro, desligar e guardar envia o desligar', async () => {
    await abrirSeccao();
    fireEvent.click(interruptor());
    await guardarComErro();
    fireEvent.click(interruptor());
    guardar();
    await janelaFechou();
    expect(corpoDaUnidade(1).uses_departures).toBe(false);
    expect(corpoDaUnidade(1)).not.toHaveProperty('pickup_mode');
    expect(servidor.unit.uses_departures).toBe(false);
  });

  it('modo dos lugares: mudar, erro, repor e guardar envia o modo reposto', async () => {
    await abrirSeccao();
    fireEvent.click(botao('Opções avançadas'));
    escrever('Lugares em cada local', 'quota');
    await guardarComErro();
    escrever('Lugares em cada local', 'shared');
    guardar();
    await janelaFechou();
    expect(corpoDaUnidade(1).pickup_mode).toBe('shared');
    expect(corpoDaUnidade(1)).not.toHaveProperty('uses_departures');
  });

  it('lista: adicionar, falha de rede, retirar e guardar envia a lista sem o local', async () => {
    await abrirSeccao();
    adicionarExistente('p1');
    servidor.gravarLista = async () => { throw semRede(); };
    guardar();
    await screen.findByText(/erro ao guardar os locais de recolha/);
    servidor.gravarLista = async (l) => l;
    fireEvent.click(botao('Retirar Hotel Riu desta actividade'));
    guardar();
    await janelaFechou();
    expect(listasGravadas()).toHaveLength(2);
    expect(listasGravadas()[1]).toEqual([]);
  });

  it('fechar a janela depois do erro volta a ler as actividades: a ficha reabre com o que está gravado', async () => {
    await abrirSeccao();
    fireEvent.click(interruptor());
    await guardarComErro();
    fireEvent.click(botao('Cancelar'));
    await janelaFechou();
    await waitFor(() => expect(pedidos.filter((p) => p.url === '/units')).toHaveLength(2));
    await act(async () => {});
    fireEvent.click(botao('Editar'));
    expect(cabecalho()).toHaveTextContent('Saídas ligadas');
  });

  it('o erro de uma actividade não aparece na janela de outra', async () => {
    servidor.outras = [actividade({ id: 'u2', name: 'Mergulho' })];
    let rejeitar;
    servidor.unit = actividade();
    render(<Units />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Editar' }))[0]);
    api.put.mockImplementationOnce(() => new Promise((_, falhou) => { rejeitar = falhou; }));
    guardar();
    fireEvent.click(botao('Cancelar'));
    await janelaFechou();
    fireEvent.click(screen.getAllByRole('button', { name: 'Editar' })[1]);
    await act(async () => { rejeitar(erroNoFim()); });
    expect(screen.getByDisplayValue('Mergulho')).toBeInTheDocument();
    expect(screen.queryByText('Falhou no fim')).not.toBeInTheDocument();
  });
});

describe('avisos dos dois pedidos', () => {
  const aviso = (code, date) => ({ date, start_time: '09:00', code });

  it('os da lista substituem os da ligação feita antes; os da capacidade ficam', async () => {
    servidor.avisos = [aviso('CAPACITY_BELOW_BOOKED', '2027-01-12'), { reservation_id: 'r1', ...aviso('PICKUP_FULL', '2027-01-13') }];
    servidor.avisosDaLista = [{ reservation_id: 'r2', ...aviso('DEPARTURE_FULL', '2027-01-14') }];
    await abrirSeccao();
    adicionarExistente('p1');
    guardar();
    await screen.findByText('A actividade ficou guardada. Reveja estas saídas:');
    expect(screen.getAllByRole('listitem').map((l) => l.textContent.slice(0, 10))).toEqual(['12/01/2027', '14/01/2027']);
  });

  it('se a nova quota resolveu tudo, a janela fecha', async () => {
    servidor.avisos = [{ reservation_id: 'r1', ...aviso('PICKUP_FULL', '2027-01-13') }];
    servidor.lista = async () => [linha({ quota: 1 })];
    await abrirSeccao(actividade({ uses_departures: true, pickup_mode: 'quota' }));
    escrever('Lugares neste local: Hotel Riu', '4');
    guardar();
    await janelaFechou();
    expect(escritas()).toHaveLength(2);
  });

  it('a nota diz que os lugares das reservas de fora não ficam à venda', async () => {
    servidor.avisos = [{ reservation_id: 'r1', ...aviso('DEPARTURE_FULL', '2027-01-13') }];
    await abrirFicha();
    guardar();
    expect(await screen.findByText('As reservas que não entraram continuam válidas e os seus lugares não ficam à venda, mas falta resolver o motivo indicado.')).toBeInTheDocument();
  });

  it('os dois pedidos esperam até 60 segundos; os outros ficam com o limite geral', async () => {
    await abrirSeccao();
    adicionarExistente('p1');
    guardar();
    await janelaFechou();
    expect(api.put.mock.calls.map(([url, , opcoes]) => [url, opcoes])).toEqual([
      ['/units/u1', { timeout: 60_000 }], ['/units/u1/pickups', { timeout: 60_000 }],
    ]);
    expect(api.get.mock.calls.every(([, opcoes]) => opcoes?.timeout === undefined)).toBe(true);
  });
});

describe('teclado e leitores de ecrã', () => {
  it.each(['Preço por pessoa (€): Hotel Riu', 'Minutos antes da saída: Hotel Riu', 'Lugares neste local: Hotel Riu'])('Enter em "%s" não envia o formulário', async (nome) => {
    servidor.lista = async () => [linha({ quota: 3 })];
    await abrirSeccao(actividade({ pickup_mode: 'quota' }));
    expect(fireEvent.keyDown(campo(nome), { key: 'Enter' })).toBe(false);
    expect(fireEvent.keyDown(campo(nome), { key: '5' })).toBe(true);
  });

  it('não se pode cancelar enquanto o local está a ser criado', async () => {
    let criar;
    servidor.criarPonto = () => new Promise((ok) => { criar = () => ok({ id: 'p9', name_pt: 'Hotel Budha', name_en: null, address: null, active: true }); });
    await abrirSeccao();
    fireEvent.click(botao('Adicionar local'));
    fireEvent.click(botao('Criar local novo'));
    escrever('Nome (PT)', 'Hotel Budha');
    const cancelar = within(cabecalho().parentElement).getByRole('button', { name: 'Cancelar' });
    expect(cancelar).toBeEnabled();
    fireEvent.click(botao('Criar e adicionar'));
    expect(cancelar).toBeDisabled();
    await act(async () => { criar(); });
    expect(screen.getByText('Hotel Budha')).toBeInTheDocument();
  });

  it('o foco vai para "Adicionar local" depois de retirar um local e depois de cancelar', async () => {
    servidor.lista = async () => [linha()];
    await abrirSeccao();
    fireEvent.click(botao('Retirar Hotel Riu desta actividade'));
    expect(botao('Adicionar local')).toHaveFocus();
    fireEvent.click(botao('Adicionar local'));
    expect(campo('Local existente')).toHaveFocus();
    fireEvent.click(within(cabecalho().parentElement).getByRole('button', { name: 'Cancelar' }));
    expect(botao('Adicionar local')).toHaveFocus();
  });

  it('retirar um local com a escolha aberta leva o foco para essa escolha', async () => {
    servidor.lista = async () => [linha()];
    await abrirSeccao();
    fireEvent.click(botao('Adicionar local'));
    botao('Retirar Hotel Riu desta actividade').focus();
    fireEvent.click(botao('Retirar Hotel Riu desta actividade'));
    expect(campo('Local existente')).toHaveFocus();
  });

  it('os erros dos horários e do local por adicionar estão ligados aos seus campos', async () => {
    await abrirSeccao(actividade({ uses_departures: true }));
    fireEvent.click(botao('Remover horário 1'));
    expect(interruptor()).toHaveAccessibleDescription(/As saídas precisam de pelo menos um horário/);
    fireEvent.click(botao('Adicionar local'));
    escrever('Local existente', 'p1');
    guardar();
    const pendente = 'Adicione este local ou cancele, antes de guardar a actividade.';
    expect(campo('Local existente')).toHaveAccessibleDescription(pendente);
    fireEvent.click(botao('Criar local novo'));
    escrever('Nome (PT)', 'Hotel');
    expect(campo('Nome (PT)')).toHaveAccessibleDescription(pendente);
    expect(escritas()).toEqual([]);
  });
});

describe('outras línguas', () => {
  it('em inglês não fica nada em português nem chaves cruas', async () => {
    useUiStore.setState({ lang: 'en' });
    servidor.lista = async () => [linha({ point_active: false, quota: 0 })];
    servidor.unit = actividade({ name: 'Island tour', pickup_mode: 'quota', meta: { price_private: 120, time_slots: [] } });
    render(<Units />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: /^Departures and pickup points/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add pickup point' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create new pickup point' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create and add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const seccao = screen.getByRole('button', { name: /^Departures and pickup points/ }).parentElement;
    expect(within(seccao).getByRole('switch', { name: 'Manage departures by date' })).toBeDisabled();
    expect(portuguesNoEcra([], seccao)).toEqual([]);
    expect(chavesCruas(['units', 'common'], seccao)).toEqual([]);
  });

  it('em inglês mudar e apagar um local também não', async () => {
    useUiStore.setState({ lang: 'en' });
    servidor.lista = async () => [linha()];
    servidor.unit = actividade({ name: 'Island tour', meta: { pickup_included: true } });
    render(<Units />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: /^Departures and pickup points/ }));
    const seccao = screen.getByRole('button', { name: /^Departures and pickup points/ }).parentElement;
    const limpo = () => {
      expect(portuguesNoEcra([], seccao)).toEqual([]);
      expect(chavesCruas(['units', 'common', 'unitForm'])).toEqual([]);
    };
    fireEvent.click(await screen.findByRole('button', { name: 'Change name or address: Hotel Riu' }));
    limpo();
    fireEvent.click(within(seccao).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete from account: Hotel Riu' }));
    limpo();
  });
});
