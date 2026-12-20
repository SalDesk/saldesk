import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Fleet from '../pages/Fleet';
import FleetSelector from '../components/fleet/FleetSelector';
import useUiStore from '../store/uiStore';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';
import {
  listFleet, createFleet, updateFleet, deleteFleet, getFleetAvailability,
} from '../services/fleetService';
import { listUnits } from '../services/unitsService';
import { uploadImage } from '../services/uploadService';
import { hojeCaboVerde } from '../utils/hojeCaboVerde';

/* Sem rede: todos os servicos usados pela pagina e pelo seletor sao simulados */
vi.mock('../services/fleetService', () => ({
  listFleet: vi.fn(),
  createFleet: vi.fn(),
  updateFleet: vi.fn(),
  deleteFleet: vi.fn(),
  getFleetAvailability: vi.fn(),
}));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn() }));
/* A foto vai para o armazenamento: a validacao e a verdadeira, o envio e simulado */
vi.mock('../services/uploadService', async (orig) => ({ ...(await orig()), uploadImage: vi.fn() }));

/* ---- Dados ---- */

/* Datas de manutencao afastadas no passado e no futuro: o resultado nao depende do dia em que o teste corre */
const KIA = () => ({
  id: 'f1', name: 'Kia Sportage', plate: 'SL-12-AB', type: 'vehicle', status: 'available', capacity: 4,
  unit_id: 'u1', units: { name: 'Tour Vulcao' }, images: ['https://img.exemplo.cv/kia.png'],
  description: 'Bom estado', notes: 'nota interna',
  last_maintenance_at: '2025-01-10T00:00:00.000Z', next_maintenance_at: '2099-06-01T00:00:00.000Z',
});
const PRANCHA = () => ({
  id: 'f2', name: 'Prancha Kite 12m', type: 'equipment', status: 'in_use', capacity: null,
  next_maintenance_at: '2000-03-15T00:00:00.000Z',
});
const COLETE = () => ({ id: 'f3', name: 'Colete Salva-vidas', type: 'gear', status: 'maintenance', capacity: 0, images: [] });
const QUAD = () => ({ id: 'f4', name: 'Quad Velho', plate: '', type: 'vehicle', status: 'retired', capacity: 2, images: [] });
const BARCO = () => ({ id: 'f5', name: 'Barco Misterio', type: 'boat', status: 'weird', capacity: 6 });
const FROTA = () => [KIA(), PRANCHA(), COLETE(), QUAD(), BARCO()];

const UNIDADES = [
  { id: 'u1', name: 'Tour Vulcao' },
  { id: 'u2', name: 'Tour Sal' },
];

function erroApi(mensagem) {
  return Object.assign(new Error('falha'), { response: { data: { error: mensagem } } });
}

function adiado() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/* Os servicos rejeitam formas de argumentos que a pagina nunca envia */
function carregaServicos({ frota = FROTA(), unidades = UNIDADES } = {}) {
  listFleet.mockReset().mockImplementation(async (...args) => {
    if (args.length) throw new Error('listFleet: argumentos inesperados');
    return frota;
  });
  listUnits.mockReset().mockImplementation(async (...args) => {
    if (args.length) throw new Error('listUnits: argumentos inesperados');
    return unidades;
  });
  createFleet.mockReset().mockImplementation(async (dados) => {
    if (!dados || typeof dados !== 'object' || typeof dados.name !== 'string') throw new Error('createFleet: argumentos inesperados');
    return { id: 'fNovo', ...dados };
  });
  updateFleet.mockReset().mockImplementation(async (id, dados) => {
    if (typeof id !== 'string' || !dados || typeof dados !== 'object') throw new Error('updateFleet: argumentos inesperados');
    return { ...frota.find((i) => i.id === id), ...dados, id };
  });
  deleteFleet.mockReset().mockImplementation(async (id) => {
    if (typeof id !== 'string') throw new Error('deleteFleet: argumentos inesperados');
  });
  getFleetAvailability.mockReset().mockImplementation(async (unitId, data) => {
    if (typeof unitId !== 'string' || typeof data !== 'string') throw new Error('getFleetAvailability: argumentos inesperados');
    return [];
  });
  uploadImage.mockReset().mockImplementation(async (ficheiro, ...resto) => {
    if (!(ficheiro instanceof File) || resto.length) throw new Error('uploadImage: argumentos inesperados');
    return { url: `https://cdn.exemplo.cv/${ficheiro.name}`, thumbnail_url: `https://cdn.exemplo.cv/t-${ficheiro.name}` };
  });
}

/* ---- Consultas ---- */

function dialogo() {
  return screen.getByRole('dialog');
}

/* Cartao de um item: o maior bloco que contem o nome e so o seu proprio botao Editar */
function cartao(nome) {
  let el = screen.getByText(nome);
  while (el && within(el).queryAllByRole('button', { name: 'Editar' }).length !== 1) el = el.parentElement;
  if (!el) throw new Error(`Cartão não encontrado: ${nome}`);
  while (el.parentElement && within(el.parentElement).queryAllByRole('button', { name: 'Editar' }).length === 1) el = el.parentElement;
  return el;
}

function abrirEditar(nome) {
  fireEvent.click(within(cartao(nome)).getByRole('button', { name: 'Editar' }));
}

function abrirEliminar(nome) {
  fireEvent.click(within(cartao(nome)).getByRole('button', { name: 'Eliminar' }));
}

/* O campo que esta por baixo de uma etiqueta do desenho do sistema (partilham o mesmo bloco) */
function campo(texto) {
  const etiqueta = within(dialogo()).getByText(texto, { selector: 'label' });
  return etiqueta.parentElement.querySelector('input, select, textarea');
}

function temEtiquetaPorCima(textos) {
  for (const texto of textos) {
    const etiqueta = within(dialogo()).getByText(texto, { selector: 'label' });
    expect(etiqueta.nextElementSibling).toBe(campo(texto));
  }
}

function botaoDoDialogo(nome) {
  return within(dialogo()).getByRole('button', { name: nome });
}

function nomesNaGrelha() {
  return screen.getAllByText(/^(Kia Sportage|Prancha Kite 12m|Colete Salva-vidas|Quad Velho|Barco Misterio|Novo Item)$/).map((e) => e.textContent);
}

describe('Frota', () => {
  let errSpy;
  let warnSpy;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    carregaServicos();
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    /* nenhum erro ou aviso no consolo */
    const erros = errSpy.mock.calls.length;
    const avisos = warnSpy.mock.calls.length;
    errSpy.mockRestore();
    warnSpy.mockRestore();
    expect(erros).toBe(0);
    expect(avisos).toBe(0);
  });

  async function renderPagina(opcoes = {}) {
    carregaServicos(opcoes);
    const r = render(<Fleet />);
    await waitFor(() => expect(listFleet).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector('.animate-spin')).toBeNull());
    return r;
  }

  describe('página e lista', () => {
    it('título, subtítulo "N disponível(is) de M" e botão de criar', async () => {
      await renderPagina();
      expect(screen.getByRole('heading', { level: 1, name: 'Frota e equipamento' })).toBeInTheDocument();
      expect(screen.getByText('1 disponível(is) de 5')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Novo item' })).toBeInTheDocument();
    });

    it('o subtítulo conta só os itens disponíveis', async () => {
      await renderPagina({ frota: [KIA(), { ...KIA(), id: 'f9', name: 'Outro Kia' }, PRANCHA()] });
      expect(screen.getByText('2 disponível(is) de 3')).toBeInTheDocument();
    });

    it('carrega frota e tours sem argumentos', async () => {
      await renderPagina();
      expect(listFleet).toHaveBeenCalledTimes(1);
      expect(listFleet).toHaveBeenCalledWith();
      expect(listUnits).toHaveBeenCalledTimes(1);
      expect(listUnits).toHaveBeenCalledWith();
    });

    it('lista todos os itens pela ordem do servidor', async () => {
      await renderPagina();
      expect(nomesNaGrelha()).toEqual(['Kia Sportage', 'Prancha Kite 12m', 'Colete Salva-vidas', 'Quad Velho', 'Barco Misterio']);
    });

    it('cartão completo: matricula, estado, lugares, tour associado, foto e manutenção futura', async () => {
      await renderPagina();
      const c = cartao('Kia Sportage');
      expect(within(c).getByText('SL-12-AB')).toBeInTheDocument();
      expect(within(c).getByText('Disponível')).toBeInTheDocument();
      expect(within(c).getByText('4 lugares')).toBeInTheDocument();
      expect(within(c).getByText('Tour Vulcao')).toBeInTheDocument();
      expect(within(c).getByRole('img', { name: 'Kia Sportage' })).toHaveAttribute('src', 'https://img.exemplo.cv/kia.png');
      expect(c.textContent).toContain('Manutenção: 2099-06-01');
      expect(c.textContent).not.toContain('atrasada');
    });

    it('manutenção atrasada fica assinalada com a data (sem a hora)', async () => {
      await renderPagina();
      const c = cartao('Prancha Kite 12m');
      expect(c.textContent).toContain('Manutenção atrasada: 2000-03-15');
      expect(c.textContent).not.toContain('(atrasada)');
    });

    it('manutenção marcada para hoje (Cabo Verde) ainda não está atrasada; ontem já está', async () => {
      const hoje = hojeCaboVerde();
      const ontem = new Date(Date.parse(`${hoje}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
      await renderPagina({ frota: [
        { ...KIA(), id: 'h1', name: 'Hoje Kia', next_maintenance_at: `${hoje}T00:00:00.000Z` },
        { ...KIA(), id: 'h2', name: 'Ontem Kia', next_maintenance_at: ontem },
      ] });
      const h = cartao('Hoje Kia');
      expect(h.textContent).toContain(`Manutenção: ${hoje}`);
      expect(h.textContent).not.toContain('atrasada');
      expect(cartao('Ontem Kia').textContent).toContain(`Manutenção atrasada: ${ontem}`);
    });

    it('sem data de manutenção, matricula, lugares, tour ou foto nada disso aparece', async () => {
      await renderPagina();
      const c = cartao('Colete Salva-vidas');
      expect(c.textContent).not.toContain('Manutenção:');
      expect(c.textContent).not.toContain('lugares');
      expect(within(c).queryByRole('img')).not.toBeInTheDocument();
      expect(c.textContent).not.toContain('Tour');
      const q = cartao('Quad Velho');
      expect(q.textContent).toContain('2 lugares');
      expect(q.textContent).not.toMatch(/SL-/);
    });

    it('rótulo do estado de cada item', async () => {
      await renderPagina();
      expect(within(cartao('Prancha Kite 12m')).getByText('Em uso')).toBeInTheDocument();
      expect(within(cartao('Colete Salva-vidas')).getByText('Manutenção')).toBeInTheDocument();
      expect(within(cartao('Quad Velho')).getByText('Retirado')).toBeInTheDocument();
    });

    it('tipo e estado desconhecidos não rebentam (estado sem rótulo)', async () => {
      await renderPagina();
      const c = cartao('Barco Misterio');
      expect(c.textContent).toContain('6 lugares');
      expect(within(c).getByRole('button', { name: 'Editar' })).toBeInTheDocument();
    });

    it('sem itens mostra o estado vazio e o subtítulo a zero', async () => {
      await renderPagina({ frota: [] });
      expect(screen.getByText('Sem itens de frota registados')).toBeInTheDocument();
      expect(screen.getByText('0 disponível(is) de 0')).toBeInTheDocument();
    });

    it('enquanto carrega mostra o indicador, sem vazio nem cartões; depois a lista', async () => {
      const espera = adiado();
      listFleet.mockReset().mockReturnValue(espera.promise);
      listUnits.mockReset().mockResolvedValue(UNIDADES);
      render(<Fleet />);
      expect(document.querySelector('.animate-spin')).not.toBeNull();
      expect(screen.queryByText('Sem itens de frota registados')).not.toBeInTheDocument();
      espera.resolve([KIA()]);
      expect(await screen.findByText('Kia Sportage')).toBeInTheDocument();
      expect(document.querySelector('.animate-spin')).toBeNull();
    });

    it('lista de tours nula não rebenta (o formulário fica sem tours)', async () => {
      await renderPagina({ unidades: null });
      fireEvent.click(screen.getByRole('button', { name: 'Novo item' }));
      expect([...campo('Tour associado').options].map((o) => o.value)).toEqual(['']);
    });

    it('frota a falhar mostra o erro com "Tentar de novo" (sem o vazio) e tentar de novo carrega', async () => {
      carregaServicos();
      listFleet.mockReset().mockRejectedValueOnce(new Error('rede')).mockResolvedValue([KIA()]);
      render(<Fleet />);
      const alerta = await screen.findByRole('alert');
      expect(alerta.textContent).toContain('Não foi possível carregar a frota.');
      expect(screen.getByRole('heading', { level: 1, name: 'Frota e equipamento' })).toBeInTheDocument();
      expect(screen.queryByText('Sem itens de frota registados')).not.toBeInTheDocument();
      expect(document.querySelector('.animate-spin')).toBeNull();
      fireEvent.click(within(alerta).getByRole('button', { name: 'Tentar de novo' }));
      expect(await screen.findByText('Kia Sportage')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(listFleet).toHaveBeenCalledTimes(2);
      expect(listUnits).toHaveBeenCalledTimes(2);
    });

    it('só os tours a falhar: a frota aparece e o formulário fica sem tours', async () => {
      carregaServicos();
      listUnits.mockReset().mockRejectedValue(new Error('rede'));
      render(<Fleet />);
      expect(await screen.findByText('Kia Sportage')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Novo item' }));
      expect([...campo('Tour associado').options].map((o) => o.value)).toEqual(['']);
    });
  });

  describe('criar item', () => {
    async function abrirCriar(opcoes) {
      await renderPagina(opcoes);
      fireEvent.click(screen.getByRole('button', { name: 'Novo item' }));
      return dialogo();
    }

    it('abre o formulário com os valores por omissao e sem o campo Estado', async () => {
      const d = await abrirCriar();
      expect(within(d).getByRole('heading', { name: 'Novo item' })).toBeInTheDocument();
      expect(campo('Nome')).toHaveValue('');
      expect(campo('Nome')).toHaveAttribute('placeholder', 'Ex: Kia Sportage, Prancha Kite 12m');
      expect(campo('Matrícula')).toHaveValue('');
      expect(campo('Matrícula')).toHaveAttribute('placeholder', 'SL-00-AA');
      expect(campo('Tipo')).toHaveValue('vehicle');
      expect([...campo('Tipo').options].map((o) => [o.value, o.textContent])).toEqual([
        ['vehicle', 'Viatura'], ['equipment', 'Equipamento'], ['gear', 'Material'],
      ]);
      expect(within(d).queryByText('Estado', { selector: 'label' })).not.toBeInTheDocument();
      expect(within(d).queryByText('O estado muda-se à mão: as reservas não o mudam.')).not.toBeInTheDocument();
      expect(campo('Capacidade (lugares)')).toHaveValue('2');
      expect([...campo('Capacidade (lugares)').options].map((o) => [o.value, o.textContent])).toEqual([
        ['2', '2 lugares'], ['4', '4 lugares'], ['6', '6 lugares'], ['8', '8 lugares'], ['10', '10 lugares'], ['12', '12 lugares'],
      ]);
      expect(campo('Tour associado')).toHaveValue('');
      expect([...campo('Tour associado').options].map((o) => [o.value, o.textContent])).toEqual([
        ['', 'Nenhum (genérico)'], ['u1', 'Tour Vulcao'], ['u2', 'Tour Sal'],
      ]);
      expect(campo('Descrição').tagName).toBe('TEXTAREA');
      expect(campo('Última manutenção')).toHaveAttribute('type', 'date');
      expect(campo('Próxima manutenção')).toHaveAttribute('type', 'date');
      expect(within(d).getByText('Foto da viatura')).toBeInTheDocument();
      expect(d.querySelector('input[type="file"]')).toHaveAttribute('accept', 'image/*');
      expect(botaoDoDialogo('Cancelar')).toBeInTheDocument();
      expect(botaoDoDialogo('Criar item')).toHaveAttribute('type', 'submit');
    });

    it('cada campo traz a etiqueta logo por cima', async () => {
      await abrirCriar();
      temEtiquetaPorCima(['Nome', 'Matrícula', 'Tipo', 'Capacidade (lugares)', 'Tour associado', 'Descrição', 'Última manutenção', 'Próxima manutenção']);
    });

    it('só o nome preenchido envia o objeto de hoje com todas as chaves', async () => {
      await abrirCriar();
      fireEvent.change(campo('Nome'), { target: { value: 'Novo Item' } });
      fireEvent.click(botaoDoDialogo('Criar item'));
      await waitFor(() => expect(createFleet).toHaveBeenCalledTimes(1));
      expect(createFleet.mock.calls[0]).toStrictEqual([{
        name: 'Novo Item', plate: '', type: 'vehicle', description: '', notes: '', status: 'available',
        last_maintenance_at: '', next_maintenance_at: '', capacity: 2, unit_id: null, photo: '', images: [],
      }]);
      expect(updateFleet).not.toHaveBeenCalled();
    });

    it('formulário completo envia todos os campos, com a capacidade como número', async () => {
      await abrirCriar();
      fireEvent.change(campo('Nome'), { target: { value: 'Novo Item' } });
      fireEvent.change(campo('Matrícula'), { target: { value: 'SL-99-ZZ' } });
      fireEvent.change(campo('Tipo'), { target: { value: 'equipment' } });
      fireEvent.change(campo('Capacidade (lugares)'), { target: { value: '8' } });
      fireEvent.change(campo('Tour associado'), { target: { value: 'u2' } });
      fireEvent.change(campo('Descrição'), { target: { value: 'Equipamento novo' } });
      fireEvent.change(campo('Última manutenção'), { target: { value: '2026-03-01' } });
      fireEvent.change(campo('Próxima manutenção'), { target: { value: '2026-09-01' } });
      fireEvent.click(botaoDoDialogo('Criar item'));
      await waitFor(() => expect(createFleet).toHaveBeenCalledTimes(1));
      expect(createFleet.mock.calls[0]).toStrictEqual([{
        name: 'Novo Item', plate: 'SL-99-ZZ', type: 'equipment', description: 'Equipamento novo', notes: '',
        status: 'available', last_maintenance_at: '2026-03-01', next_maintenance_at: '2026-09-01',
        capacity: 8, unit_id: 'u2', photo: '', images: [],
      }]);
      expect(typeof createFleet.mock.calls[0][0].capacity).toBe('number');
    });

    it('o nome e obrigatório: vazio o navegador impede o envio, preenchido envia', async () => {
      await abrirCriar();
      expect(campo('Nome')).toBeRequired();
      fireEvent.click(botaoDoDialogo('Criar item'));
      expect(createFleet).not.toHaveBeenCalled();
      fireEvent.change(campo('Nome'), { target: { value: 'Jimny 2' } });
      fireEvent.click(botaoDoDialogo('Criar item'));
      await waitFor(() => expect(createFleet).toHaveBeenCalledTimes(1));
      expect(createFleet.mock.calls[0][0].name).toBe('Jimny 2');
    });

    it('foto: o ficheiro vai para o armazenamento, o link aparece na pre-visualizacao e segue em photo e images', async () => {
      const d = await abrirCriar();
      const entrada = d.querySelector('input[type="file"]');
      expect(within(d).queryByRole('img', { name: 'Viatura' })).not.toBeInTheDocument();
      /* sem ficheiro nada muda */
      fireEvent.change(entrada, { target: { files: [] } });
      expect(within(d).queryByRole('img', { name: 'Viatura' })).not.toBeInTheDocument();
      expect(uploadImage).not.toHaveBeenCalled();
      const ficheiro = new File(['x'], 'foto.png', { type: 'image/png' });
      fireEvent.change(entrada, { target: { files: [ficheiro] } });
      const img = await within(d).findByRole('img', { name: 'Viatura' });
      expect(img.getAttribute('src')).toBe('https://cdn.exemplo.cv/foto.png');
      expect(uploadImage).toHaveBeenCalledTimes(1);
      expect(uploadImage).toHaveBeenCalledWith(ficheiro);
      fireEvent.change(campo('Nome'), { target: { value: 'Novo Item' } });
      fireEvent.click(botaoDoDialogo('Criar item'));
      await waitFor(() => expect(createFleet).toHaveBeenCalledTimes(1));
      const dados = createFleet.mock.calls[0][0];
      expect(dados.photo).toBe('https://cdn.exemplo.cv/foto.png');
      expect(dados.images).toEqual(['https://cdn.exemplo.cv/foto.png']);
      /* nada de base64 */
      expect(JSON.stringify(dados)).not.toContain('data:image');
    });

    it('foto: enquanto envia mostra o aviso e bloqueia o campo e o botão de gravar', async () => {
      const d = await abrirCriar();
      const espera = adiado();
      uploadImage.mockReset().mockReturnValue(espera.promise);
      const entrada = d.querySelector('input[type="file"]');
      fireEvent.change(entrada, { target: { files: [new File(['x'], 'foto.webp', { type: 'image/webp' })] } });
      expect(await within(d).findByText('A enviar a foto...')).toBeInTheDocument();
      expect(entrada).toBeDisabled();
      expect(botaoDoDialogo('Criar item')).toBeDisabled();
      espera.resolve({ url: 'https://cdn.exemplo.cv/foto.webp' });
      await waitFor(() => expect(within(d).queryByText('A enviar a foto...')).not.toBeInTheDocument());
      expect(entrada).not.toBeDisabled();
      expect(botaoDoDialogo('Criar item')).not.toBeDisabled();
      expect(within(d).getByRole('img', { name: 'Viatura' })).toHaveAttribute('src', 'https://cdn.exemplo.cv/foto.webp');
    });

    it('foto: o envio a falhar mostra o erro (do servidor ou o de omissao) e não muda a foto', async () => {
      const d = await abrirCriar();
      const entrada = d.querySelector('input[type="file"]');
      uploadImage.mockReset().mockRejectedValueOnce(erroApi('Armazenamento cheio')).mockRejectedValueOnce(new Error('rede'));
      fireEvent.change(entrada, { target: { files: [new File(['x'], 'foto.png', { type: 'image/png' })] } });
      expect((await within(d).findByRole('alert')).textContent).toBe('Armazenamento cheio');
      expect(within(d).queryByRole('img', { name: 'Viatura' })).not.toBeInTheDocument();
      fireEvent.change(entrada, { target: { files: [new File(['x'], 'outra.png', { type: 'image/png' })] } });
      await waitFor(() => expect(within(d).getByRole('alert').textContent).toBe('Não foi possível enviar a foto.'));
      expect(within(d).queryByRole('img', { name: 'Viatura' })).not.toBeInTheDocument();
      expect(botaoDoDialogo('Criar item')).not.toBeDisabled();
    });

    it('foto: tipo ou tamanho inválido mostra o aviso e não envia nada', async () => {
      const d = await abrirCriar();
      const entrada = d.querySelector('input[type="file"]');
      fireEvent.change(entrada, { target: { files: [new File(['x'], 'foto.gif', { type: 'image/gif' })] } });
      expect((await within(d).findByRole('alert')).textContent).toContain('foto.gif');
      const grande = new File(['x'], 'grande.jpg', { type: 'image/jpeg' });
      Object.defineProperty(grande, 'size', { value: 5 * 1024 * 1024 + 1 });
      fireEvent.change(entrada, { target: { files: [grande] } });
      await waitFor(() => expect(within(d).getByRole('alert').textContent).toContain('grande.jpg'));
      expect(uploadImage).not.toHaveBeenCalled();
      expect(within(d).queryByRole('img', { name: 'Viatura' })).not.toBeInTheDocument();
      /* um ficheiro valido limpa o aviso */
      fireEvent.change(entrada, { target: { files: [new File(['x'], 'boa.jpg', { type: 'image/jpeg' })] } });
      await within(d).findByRole('img', { name: 'Viatura' });
      expect(within(d).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('sucesso: fecha o modal, o item novo fica no topo e o subtítulo actualiza', async () => {
      await abrirCriar();
      fireEvent.change(campo('Nome'), { target: { value: 'Novo Item' } });
      fireEvent.click(botaoDoDialogo('Criar item'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(nomesNaGrelha()).toEqual(['Novo Item', 'Kia Sportage', 'Prancha Kite 12m', 'Colete Salva-vidas', 'Quad Velho', 'Barco Misterio']);
      expect(screen.getByText('2 disponível(is) de 6')).toBeInTheDocument();
    });

    it('enquanto grava o botão fica bloqueado e depois fecha', async () => {
      await abrirCriar();
      const espera = adiado();
      createFleet.mockReset().mockReturnValue(espera.promise);
      fireEvent.change(campo('Nome'), { target: { value: 'Novo Item' } });
      fireEvent.click(botaoDoDialogo('Criar item'));
      await waitFor(() => expect(botaoDoDialogo('Criar item')).toBeDisabled());
      espera.resolve({ id: 'fNovo', name: 'Novo Item', status: 'available', type: 'vehicle' });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('erro do servidor mostra a mensagem, mantem o modal e os dados', async () => {
      await abrirCriar();
      createFleet.mockReset().mockRejectedValue(erroApi('Matricula repetida'));
      fireEvent.change(campo('Nome'), { target: { value: 'Novo Item' } });
      fireEvent.click(botaoDoDialogo('Criar item'));
      expect(await screen.findByText('Matricula repetida')).toBeInTheDocument();
      expect(campo('Nome')).toHaveValue('Novo Item');
      expect(botaoDoDialogo('Criar item')).not.toBeDisabled();
    });

    it('erro sem mensagem usa "Erro ao guardar" e reabrir limpa o erro', async () => {
      await abrirCriar();
      createFleet.mockReset().mockRejectedValue(new Error('rede'));
      fireEvent.change(campo('Nome'), { target: { value: 'Jimny 2' } });
      fireEvent.click(botaoDoDialogo('Criar item'));
      expect(await screen.findByText('Erro ao guardar')).toBeInTheDocument();
      fireEvent.click(botaoDoDialogo('Cancelar'));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Novo item' }));
      expect(screen.queryByText('Erro ao guardar')).not.toBeInTheDocument();
    });

    it('Cancelar, o X e Escape fecham sem chamar serviços de escrita', async () => {
      await abrirCriar();
      fireEvent.click(botaoDoDialogo('Cancelar'));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Novo item' }));
      fireEvent.click(botaoDoDialogo('Fechar'));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Novo item' }));
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(createFleet).not.toHaveBeenCalled();
      expect(updateFleet).not.toHaveBeenCalled();
    });
  });

  describe('editar item', () => {
    it('abre com os dados do item, com Estado e datas sem a hora', async () => {
      await renderPagina();
      abrirEditar('Kia Sportage');
      const d = dialogo();
      expect(within(d).getByRole('heading', { name: 'Editar: Kia Sportage' })).toBeInTheDocument();
      expect(campo('Nome')).toHaveValue('Kia Sportage');
      expect(campo('Matrícula')).toHaveValue('SL-12-AB');
      expect(campo('Tipo')).toHaveValue('vehicle');
      expect(campo('Estado')).toHaveValue('available');
      expect([...campo('Estado').options].map((o) => [o.value, o.textContent])).toEqual([
        ['available', 'Disponível'], ['in_use', 'Em uso'], ['maintenance', 'Manutenção'], ['retired', 'Retirado'],
      ]);
      expect(within(d).getByText('O estado muda-se à mão: as reservas não o mudam.')).toBeInTheDocument();
      expect(campo('Capacidade (lugares)')).toHaveValue('4');
      expect([...campo('Capacidade (lugares)').options].map((o) => o.value)).toEqual(['2', '4', '6', '8', '10', '12']);
      expect(campo('Tour associado')).toHaveValue('u1');
      expect(campo('Descrição')).toHaveValue('Bom estado');
      expect(campo('Última manutenção')).toHaveValue('2025-01-10');
      expect(campo('Próxima manutenção')).toHaveValue('2099-06-01');
      expect(within(d).getByRole('img', { name: 'Viatura' })).toHaveAttribute('src', 'https://img.exemplo.cv/kia.png');
      expect(botaoDoDialogo('Guardar')).toHaveAttribute('type', 'submit');
    });

    it('cada campo traz a etiqueta logo por cima', async () => {
      await renderPagina();
      abrirEditar('Kia Sportage');
      temEtiquetaPorCima(['Nome', 'Matrícula', 'Tipo', 'Estado', 'Capacidade (lugares)', 'Tour associado', 'Descrição', 'Última manutenção', 'Próxima manutenção']);
    });

    it('sem alterar nada, guarda o mesmo objeto (com notas, estado e imagens) e substitui o cartão na mesma posição', async () => {
      await renderPagina();
      abrirEditar('Kia Sportage');
      fireEvent.click(botaoDoDialogo('Guardar'));
      await waitFor(() => expect(updateFleet).toHaveBeenCalledTimes(1));
      expect(updateFleet.mock.calls[0]).toStrictEqual(['f1', {
        name: 'Kia Sportage', plate: 'SL-12-AB', type: 'vehicle', description: 'Bom estado', notes: 'nota interna',
        status: 'available', last_maintenance_at: '2025-01-10', next_maintenance_at: '2099-06-01',
        capacity: 4, unit_id: 'u1', photo: 'https://img.exemplo.cv/kia.png', images: ['https://img.exemplo.cv/kia.png'],
      }]);
      expect(createFleet).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(nomesNaGrelha()).toEqual(['Kia Sportage', 'Prancha Kite 12m', 'Colete Salva-vidas', 'Quad Velho', 'Barco Misterio']);
    });

    it('alterar campos envia os novos valores e actualiza o cartão e o subtítulo', async () => {
      await renderPagina();
      abrirEditar('Kia Sportage');
      fireEvent.change(campo('Nome'), { target: { value: 'Kia Novo' } });
      fireEvent.change(campo('Matrícula'), { target: { value: 'SL-00-ZZ' } });
      fireEvent.change(campo('Tipo'), { target: { value: 'gear' } });
      fireEvent.change(campo('Estado'), { target: { value: 'in_use' } });
      fireEvent.change(campo('Capacidade (lugares)'), { target: { value: '10' } });
      fireEvent.change(campo('Tour associado'), { target: { value: '' } });
      fireEvent.change(campo('Descrição'), { target: { value: 'Outra descrição' } });
      fireEvent.change(campo('Última manutenção'), { target: { value: '2026-01-02' } });
      fireEvent.change(campo('Próxima manutenção'), { target: { value: '2026-12-31' } });
      fireEvent.click(botaoDoDialogo('Guardar'));
      await waitFor(() => expect(updateFleet).toHaveBeenCalledTimes(1));
      expect(updateFleet.mock.calls[0]).toStrictEqual(['f1', {
        name: 'Kia Novo', plate: 'SL-00-ZZ', type: 'gear', description: 'Outra descrição', notes: 'nota interna',
        status: 'in_use', last_maintenance_at: '2026-01-02', next_maintenance_at: '2026-12-31',
        capacity: 10, unit_id: null, photo: 'https://img.exemplo.cv/kia.png', images: ['https://img.exemplo.cv/kia.png'],
      }]);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(within(cartao('Kia Novo')).getByText('Em uso')).toBeInTheDocument();
      expect(screen.queryByText('Kia Sportage')).not.toBeInTheDocument();
      expect(screen.getByText('0 disponível(is) de 5')).toBeInTheDocument();
    });

    it('item sem foto, datas, tour nem capacidade: valores por omissao e images vazio', async () => {
      await renderPagina();
      abrirEditar('Prancha Kite 12m');
      expect(campo('Matrícula')).toHaveValue('');
      expect(campo('Capacidade (lugares)')).toHaveValue('2');
      expect(campo('Tour associado')).toHaveValue('');
      expect(campo('Última manutenção')).toHaveValue('');
      expect(campo('Próxima manutenção')).toHaveValue('2000-03-15');
      expect(within(dialogo()).queryByRole('img', { name: 'Viatura' })).not.toBeInTheDocument();
      fireEvent.click(botaoDoDialogo('Guardar'));
      await waitFor(() => expect(updateFleet).toHaveBeenCalledTimes(1));
      expect(updateFleet.mock.calls[0]).toStrictEqual(['f2', {
        name: 'Prancha Kite 12m', plate: '', type: 'equipment', description: '', notes: '', status: 'in_use',
        last_maintenance_at: '', next_maintenance_at: '2000-03-15', capacity: 2, unit_id: null, photo: '', images: [],
      }]);
    });

    it('com varias imagens guardadas, só a primeira segue em images (como hoje)', async () => {
      await renderPagina({ frota: [{ ...KIA(), images: ['a.png', 'b.png'] }] });
      abrirEditar('Kia Sportage');
      fireEvent.click(botaoDoDialogo('Guardar'));
      await waitFor(() => expect(updateFleet).toHaveBeenCalledTimes(1));
      expect(updateFleet.mock.calls[0][1].images).toEqual(['a.png']);
      expect(updateFleet.mock.calls[0][1].photo).toBe('a.png');
    });

    it('capacidade gravada fora da lista aparece como opção (por ordem) e grava-se igual', async () => {
      await renderPagina({ frota: [{ ...KIA(), capacity: 7 }, { ...KIA(), id: 'f8', name: 'Kia Grande', capacity: 20 }] });
      abrirEditar('Kia Sportage');
      expect(campo('Capacidade (lugares)')).toHaveValue('7');
      expect([...campo('Capacidade (lugares)').options].map((o) => [o.value, o.textContent])).toEqual([
        ['2', '2 lugares'], ['4', '4 lugares'], ['6', '6 lugares'], ['7', '7 lugares'], ['8', '8 lugares'], ['10', '10 lugares'], ['12', '12 lugares'],
      ]);
      fireEvent.click(botaoDoDialogo('Guardar'));
      await waitFor(() => expect(updateFleet).toHaveBeenCalledTimes(1));
      expect(updateFleet.mock.calls[0][1].capacity).toBe(7);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      abrirEditar('Kia Grande');
      expect(campo('Capacidade (lugares)')).toHaveValue('20');
      expect([...campo('Capacidade (lugares)').options].map((o) => o.value)).toEqual(['2', '4', '6', '8', '10', '12', '20']);
    });

    it('trocar a foto envia o ficheiro e substitui a primeira imagem pelo link', async () => {
      await renderPagina();
      abrirEditar('Kia Sportage');
      const d = dialogo();
      const ficheiro = new File(['x'], 'nova.png', { type: 'image/png' });
      fireEvent.change(d.querySelector('input[type="file"]'), { target: { files: [ficheiro] } });
      await waitFor(() => expect(within(d).getByRole('img', { name: 'Viatura' }).getAttribute('src')).toBe('https://cdn.exemplo.cv/nova.png'));
      expect(uploadImage).toHaveBeenCalledWith(ficheiro);
      fireEvent.click(botaoDoDialogo('Guardar'));
      await waitFor(() => expect(updateFleet).toHaveBeenCalledTimes(1));
      expect(updateFleet.mock.calls[0][1].images).toEqual(['https://cdn.exemplo.cv/nova.png']);
      expect(updateFleet.mock.calls[0][1].photo).toBe('https://cdn.exemplo.cv/nova.png');
    });

    it('a troca de foto a falhar mantém a foto antiga e o Guardar grava-a', async () => {
      await renderPagina();
      abrirEditar('Kia Sportage');
      const d = dialogo();
      uploadImage.mockReset().mockRejectedValue(new Error('rede'));
      fireEvent.change(d.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'nova.png', { type: 'image/png' })] } });
      expect((await within(d).findByRole('alert')).textContent).toBe('Não foi possível enviar a foto.');
      expect(within(d).getByRole('img', { name: 'Viatura' })).toHaveAttribute('src', 'https://img.exemplo.cv/kia.png');
      fireEvent.click(botaoDoDialogo('Guardar'));
      await waitFor(() => expect(updateFleet).toHaveBeenCalledTimes(1));
      expect(updateFleet.mock.calls[0][1].images).toEqual(['https://img.exemplo.cv/kia.png']);
    });

    it('erro do servidor mostra a mensagem e mantem o modal; sem mensagem usa "Erro ao guardar"', async () => {
      await renderPagina();
      abrirEditar('Kia Sportage');
      updateFleet.mockReset().mockRejectedValue(erroApi('Sem permissão'));
      fireEvent.click(botaoDoDialogo('Guardar'));
      expect(await screen.findByText('Sem permissão')).toBeInTheDocument();
      updateFleet.mockReset().mockRejectedValue(new Error('rede'));
      fireEvent.click(botaoDoDialogo('Guardar'));
      expect(await screen.findByText('Erro ao guardar')).toBeInTheDocument();
      expect(screen.queryByText('Sem permissão')).not.toBeInTheDocument();
      expect(dialogo()).toBeInTheDocument();
    });

    it('Cancelar fecha sem guardar', async () => {
      await renderPagina();
      abrirEditar('Kia Sportage');
      fireEvent.click(botaoDoDialogo('Cancelar'));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(updateFleet).not.toHaveBeenCalled();
    });
  });

  describe('eliminar item', () => {
    it('pede confirmação com o nome do item; Cancelar não chama o serviço', async () => {
      await renderPagina();
      abrirEliminar('Quad Velho');
      const d = dialogo();
      expect(within(d).getByRole('heading', { name: 'Confirmar' })).toBeInTheDocument();
      expect(d.textContent).toContain('Eliminar "Quad Velho"?');
      fireEvent.click(botaoDoDialogo('Cancelar'));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(deleteFleet).not.toHaveBeenCalled();
      expect(screen.getByText('Quad Velho')).toBeInTheDocument();
    });

    it('Eliminar chama deleteFleet com o id, tira o item da lista e fecha', async () => {
      await renderPagina();
      abrirEliminar('Kia Sportage');
      fireEvent.click(botaoDoDialogo('Eliminar'));
      await waitFor(() => expect(screen.queryByText('Kia Sportage')).not.toBeInTheDocument());
      expect(deleteFleet).toHaveBeenCalledTimes(1);
      expect(deleteFleet).toHaveBeenCalledWith('f1');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByText('0 disponível(is) de 4')).toBeInTheDocument();
    });

    it('eliminar a falhar mantém o modal aberto com o motivo e o item fica; sem motivo usa a mensagem de omissao', async () => {
      await renderPagina();
      deleteFleet.mockReset()
        .mockRejectedValueOnce(erroApi('Viatura com reservas'))
        .mockRejectedValueOnce(new Error('rede'))
        .mockResolvedValueOnce(undefined);
      abrirEliminar('Kia Sportage');
      fireEvent.click(botaoDoDialogo('Eliminar'));
      expect((await within(dialogo()).findByRole('alert')).textContent).toBe('Viatura com reservas');
      expect(within(cartao('Kia Sportage')).getByText('SL-12-AB')).toBeInTheDocument();
      fireEvent.click(botaoDoDialogo('Eliminar'));
      await waitFor(() => expect(within(dialogo()).getByRole('alert').textContent).toBe('Não foi possível eliminar.'));
      expect(deleteFleet).toHaveBeenCalledTimes(2);
      /* fechar e voltar a abrir limpa o erro */
      fireEvent.click(botaoDoDialogo('Cancelar'));
      abrirEliminar('Kia Sportage');
      expect(within(dialogo()).queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(botaoDoDialogo('Eliminar'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.queryByText('Kia Sportage')).not.toBeInTheDocument();
      expect(deleteFleet).toHaveBeenLastCalledWith('f1');
    });

    it('enquanto elimina o botão fica bloqueado', async () => {
      await renderPagina();
      const espera = adiado();
      deleteFleet.mockReset().mockReturnValue(espera.promise);
      abrirEliminar('Quad Velho');
      fireEvent.click(botaoDoDialogo('Eliminar'));
      await waitFor(() => expect(botaoDoDialogo('Eliminar')).toBeDisabled());
      espera.resolve();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.queryByText('Quad Velho')).not.toBeInTheDocument();
    });

    it('eliminar o último item mostra o vazio', async () => {
      await renderPagina({ frota: [QUAD()] });
      abrirEliminar('Quad Velho');
      fireEvent.click(botaoDoDialogo('Eliminar'));
      expect(await screen.findByText('Sem itens de frota registados')).toBeInTheDocument();
    });

    it('o X e Escape fecham a confirmação sem eliminar', async () => {
      await renderPagina();
      abrirEliminar('Quad Velho');
      fireEvent.click(botaoDoDialogo('Fechar'));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      abrirEliminar('Quad Velho');
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(deleteFleet).not.toHaveBeenCalled();
    });
  });
});

describe('FleetSelector', () => {
  let errSpy;
  let warnSpy;

  const BUGGYS = () => [
    { id: 'v1', name: 'Buggy 1', capacity: 4, available: true },
    { id: 'v2', name: 'Buggy 2', capacity: 2, available: false },
    { id: 'v3', name: 'Buggy 3', capacity: 6, available: true },
  ];

  beforeEach(() => {
    getFleetAvailability.mockReset().mockImplementation(async (unitId, data) => {
      if (typeof unitId !== 'string' || typeof data !== 'string') throw new Error('getFleetAvailability: argumentos inesperados');
      return BUGGYS();
    });
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    const erros = errSpy.mock.calls.length;
    const avisos = warnSpy.mock.calls.length;
    errSpy.mockRestore();
    warnSpy.mockRestore();
    expect(erros).toBe(0);
    expect(avisos).toBe(0);
  });

  function props(over) {
    return { unitId: 't1', date: '2099-01-15', value: null, onChange: vi.fn(), onLoad: vi.fn(), ...over };
  }

  async function renderSeletor(over) {
    const p = props(over);
    const r = render(<FleetSelector {...p} />);
    await waitFor(() => expect(p.onLoad).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('A verificar as viaturas livres...')).not.toBeInTheDocument());
    return { ...r, p };
  }

  it('sem tour ou sem data não pede nada, não mostra nada e avisa com lista vazia', async () => {
    const a = props({ unitId: undefined });
    const { container, rerender } = render(<FleetSelector {...a} />);
    expect(container).toBeEmptyDOMElement();
    expect(a.onLoad).toHaveBeenCalledTimes(1);
    expect(a.onLoad).toHaveBeenCalledWith([]);
    rerender(<FleetSelector {...props({ unitId: 't1', date: '' })} />);
    expect(container).toBeEmptyDOMElement();
    expect(getFleetAvailability).not.toHaveBeenCalled();
  });

  it('funciona sem onLoad', async () => {
    const { container } = render(<FleetSelector unitId="" date="" onChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('pede a disponibilidade do tour nessa data, mostra o aviso enquanto espera e depois a lista', async () => {
    const espera = adiado();
    getFleetAvailability.mockReset().mockReturnValue(espera.promise);
    const p = props();
    render(<FleetSelector {...p} />);
    expect(screen.getByText('A verificar as viaturas livres...')).toBeInTheDocument();
    expect(getFleetAvailability).toHaveBeenCalledTimes(1);
    expect(getFleetAvailability).toHaveBeenCalledWith('t1', '2099-01-15');
    espera.resolve(BUGGYS());
    expect(await screen.findByText('Escolha a viatura')).toBeInTheDocument();
    expect(screen.queryByText('A verificar as viaturas livres...')).not.toBeInTheDocument();
  });

  it('mostra cada buggy com nome, lugares e Livre/Ocupado, e avisa onLoad com os dados', async () => {
    const { p } = await renderSeletor();
    expect(screen.getByText('Escolha a viatura')).toBeInTheDocument();
    const b1 = screen.getByRole('button', { name: /Buggy 1/ });
    expect(within(b1).getByText('4 lugares')).toBeInTheDocument();
    expect(within(b1).getByText('Livre')).toBeInTheDocument();
    const b2 = screen.getByRole('button', { name: /Buggy 2/ });
    expect(within(b2).getByText('2 lugares')).toBeInTheDocument();
    expect(within(b2).getByText('Ocupado')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(3);
    expect(p.onLoad).toHaveBeenCalledTimes(1);
    expect(p.onLoad).toHaveBeenCalledWith(BUGGYS());
  });

  it('os botões são do tipo button (não submetem formularios) e o ocupado esta desactivado', async () => {
    await renderSeletor();
    for (const b of screen.getAllByRole('button')) expect(b).toHaveAttribute('type', 'button');
    expect(screen.getByRole('button', { name: /Buggy 1/ })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /Buggy 2/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Buggy 3/ })).not.toBeDisabled();
  });

  it('escolher um buggy livre chama onChange com o id', async () => {
    const { p } = await renderSeletor();
    fireEvent.click(screen.getByRole('button', { name: /Buggy 3/ }));
    expect(p.onChange).toHaveBeenCalledTimes(1);
    expect(p.onChange).toHaveBeenCalledWith('v3');
  });

  it('o buggy ocupado não chama onChange', async () => {
    const { p } = await renderSeletor();
    fireEvent.click(screen.getByRole('button', { name: /Buggy 2/ }));
    expect(p.onChange).not.toHaveBeenCalled();
  });

  it('escolher o já escolhido volta a chamar onChange (o pai decide)', async () => {
    const { p } = await renderSeletor({ value: 'v1' });
    fireEvent.click(screen.getByRole('button', { name: /Buggy 1/ }));
    expect(p.onChange).toHaveBeenCalledWith('v1');
  });

  it('sem buggys não mostra nada e avisa com lista vazia', async () => {
    getFleetAvailability.mockReset().mockResolvedValue([]);
    const p = props();
    const { container } = render(<FleetSelector {...p} />);
    await waitFor(() => expect(p.onLoad).toHaveBeenCalledWith([]));
    expect(container).toBeEmptyDOMElement();
  });

  it('resposta nula trata-se como lista vazia', async () => {
    getFleetAvailability.mockReset().mockResolvedValue(null);
    const p = props();
    const { container } = render(<FleetSelector {...p} />);
    await waitFor(() => expect(p.onLoad).toHaveBeenCalledWith([]));
    expect(container).toBeEmptyDOMElement();
  });

  it('serviço a falhar e silencioso: não mostra nada e avisa com lista vazia', async () => {
    getFleetAvailability.mockReset().mockRejectedValue(new Error('rede'));
    const p = props();
    const { container } = render(<FleetSelector {...p} />);
    await waitFor(() => expect(p.onLoad).toHaveBeenCalledWith([]));
    await waitFor(() => expect(screen.queryByText('A verificar as viaturas livres...')).not.toBeInTheDocument());
    expect(container).toBeEmptyDOMElement();
  });

  it('muda de tour ou de data: volta a pedir; sem data limpa a lista', async () => {
    const { rerender, p } = await renderSeletor();
    expect(screen.getByRole('button', { name: /Buggy 1/ })).toBeInTheDocument();
    rerender(<FleetSelector {...p} date="2099-02-20" />);
    await waitFor(() => expect(getFleetAvailability).toHaveBeenCalledTimes(2));
    expect(getFleetAvailability).toHaveBeenLastCalledWith('t1', '2099-02-20');
    await waitFor(() => expect(p.onLoad).toHaveBeenCalledTimes(2));
    rerender(<FleetSelector {...p} date="2099-02-20" unitId="t2" />);
    await waitFor(() => expect(getFleetAvailability).toHaveBeenCalledTimes(3));
    expect(getFleetAvailability).toHaveBeenLastCalledWith('t2', '2099-02-20');
    await waitFor(() => expect(p.onLoad).toHaveBeenCalledTimes(3));
    rerender(<FleetSelector {...p} date="" unitId="t2" />);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Buggy 1/ })).not.toBeInTheDocument());
    expect(getFleetAvailability).toHaveBeenCalledTimes(3);
    expect(p.onLoad).toHaveBeenLastCalledWith([]);
  });

  it('mudar só value ou onChange não volta a pedir a disponibilidade', async () => {
    const { rerender, p } = await renderSeletor();
    rerender(<FleetSelector {...p} value="v1" onChange={vi.fn()} />);
    expect(getFleetAvailability).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Buggy 1/ })).toBeInTheDocument();
  });

  it('a classe recebida vai para o bloco da lista e para o aviso de espera', async () => {
    const espera = adiado();
    getFleetAvailability.mockReset().mockReturnValue(espera.promise);
    const p = props({ className: 'mt-3' });
    const { container } = render(<FleetSelector {...p} />);
    expect(container.firstChild.className).toContain('mt-3');
    espera.resolve(BUGGYS());
    await screen.findByText('Escolha a viatura');
    expect(container.firstChild.className).toContain('mt-3');
  });
});

/* Novos com o desenho do sistema (nao fazem parte da rede de seguranca anterior a migracao) */
describe('Frota (desenho do sistema)', () => {
  let errSpy;
  let warnSpy;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    carregaServicos();
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    const erros = errSpy.mock.calls.length;
    const avisos = warnSpy.mock.calls.length;
    errSpy.mockRestore();
    warnSpy.mockRestore();
    expect(erros).toBe(0);
    expect(avisos).toBe(0);
  });

  it('o seletor marca com aria-pressed o buggy escolhido', async () => {
    getFleetAvailability.mockReset().mockResolvedValue([
      { id: 'v1', name: 'Buggy 1', capacity: 4, available: true },
      { id: 'v2', name: 'Buggy 2', capacity: 2, available: false },
    ]);
    const onLoad = vi.fn();
    render(<FleetSelector unitId="t1" date="2099-01-15" value="v1" onChange={() => {}} onLoad={onLoad} />);
    await waitFor(() => expect(onLoad).toHaveBeenCalled());
    expect(await screen.findByRole('button', { name: /Buggy 1/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Buggy 2/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('a etiqueta da foto aponta para o campo de ficheiro', async () => {
    render(<Fleet />);
    await waitFor(() => expect(document.querySelector('.animate-spin')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Novo item' }));
    const etiqueta = within(dialogo()).getByText('Foto da viatura');
    expect(etiqueta.control).toBe(dialogo().querySelector('input[type="file"]'));
  });

  it('o estado de cada item tem um aspecto próprio (verde, azul, ambar, neutro)', async () => {
    render(<Fleet />);
    await waitFor(() => expect(document.querySelector('.animate-spin')).toBeNull());
    const classe = (nome, rotulo) => within(cartao(nome)).getByText(rotulo).className;
    expect(classe('Kia Sportage', 'Disponível')).toContain('--success');
    expect(classe('Prancha Kite 12m', 'Em uso')).toContain('ocean');
    expect(classe('Colete Salva-vidas', 'Manutenção')).toContain('--warning');
    /* text-n-500 so existe na variante no_show (default, checked_out e delivered usam n-600) */
    expect(classe('Quad Velho', 'Retirado')).toContain('text-n-500');
    expect(classe('Quad Velho', 'Retirado')).not.toContain('text-n-600');
  });
  it('FleetSelector: fora da app a base e a de sempre (turquoise, rounded-2xl) e o aspecto novo vem só em variantes app:', async () => {
    getFleetAvailability.mockReset().mockResolvedValue([
      { id: 'v1', name: 'Buggy 1', capacity: 4, available: true },
      { id: 'v2', name: 'Buggy 2', capacity: 2, available: false },
    ]);
    const espera = adiado();
    getFleetAvailability.mockReturnValueOnce(espera.promise);
    const onLoad = vi.fn();
    render(<FleetSelector unitId="t1" date="2099-01-15" value={null} onChange={() => {}} onLoad={onLoad} />);
    /* aviso de espera */
    const aviso = screen.getByText('A verificar as viaturas livres...');
    const roda = aviso.querySelector('span');
    expect(roda.className).toContain('border-t-turquoise-500');
    expect(roda.className).toContain('app:border-t-ocean-700');
    espera.resolve([
      { id: 'v1', name: 'Buggy 1', capacity: 4, available: true },
      { id: 'v2', name: 'Buggy 2', capacity: 2, available: false },
    ]);
    const titulo = await screen.findByText('Escolha a viatura');
    expect(titulo.className).toContain('font-mono');
    expect(titulo.className).toContain('uppercase');
    expect(titulo.className).toContain('app:normal-case');
    const livre = screen.getByRole('button', { name: /Buggy 1/ });
    expect(livre.className).toContain('rounded-2xl');
    expect(livre.className).toContain('border-2');
    expect(livre.className).toContain('app:rounded-[14px]');
    expect(livre.className).toContain('app:border');
    const caixa = livre.querySelector('svg').parentElement;
    expect(caixa.className).toContain('bg-turquoise-50');
    expect(caixa.className).toContain('app:bg-ocean-50');
    expect(livre.querySelector('svg').getAttribute('class')).toContain('text-turquoise-600');
    expect(livre.querySelector('svg').getAttribute('class')).toContain('app:text-ocean-700');
    const pilula = within(livre).getByText('Livre');
    expect(pilula.className).toContain('bg-turquoise-50');
    expect(pilula.className).toContain('rounded-lg');
    expect(pilula.className).toContain('app:bg-[var(--success-light)]');
    expect(pilula.className).toContain('app:rounded-full');
    /* cada texto aparece uma so vez (nao ha dois elementos, um por visibilidade) */
    expect(screen.getAllByText('Livre')).toHaveLength(1);
    expect(screen.getAllByText('Ocupado')).toHaveLength(1);
    /* sem classes do aspecto novo fora de uma variante app: */
    for (const el of [livre, caixa, pilula, titulo]) {
      const soltas = el.className.split(/\s+/).filter((c) => c && !c.startsWith('app:'));
      expect(soltas.join(' ')).not.toMatch(/rounded-md|rounded-sm|ring-ocean-700|tabular-nums/);
    }
  });
});

/* ───────────────────────── Painel em ingles ───────────────────────── */

describe('Frota em inglês', () => {
  const DADOS = ['Kia Sportage', 'Prancha Kite 12m', 'Colete Salva-vidas', 'Quad Velho', 'Barco Misterio', 'Tour Vulcao', 'Tour Sal', 'SL-12-AB', 'Buggy'];

  beforeEach(() => {
    useUiStore.setState({ lang: 'en' });
    carregaServicos();
  });
  afterEach(() => {
    cleanup();
    useUiStore.setState({ lang: 'pt' });
  });

  async function abreEmIngles(opcoes = {}) {
    carregaServicos(opcoes);
    render(<Fleet />);
    await waitFor(() => expect(listFleet).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector('.animate-spin')).toBeNull());
  }

  /* Escolhe a opcao pelo rotulo que se ve (ingles); o valor enviado e o gravado */
  function escolhe(select, rotulo) {
    const opcao = [...select.options].find((o) => o.textContent === rotulo);
    expect(opcao).toBeTruthy();
    fireEvent.change(select, { target: { value: opcao.value } });
  }

  function cartaoEn(nome) {
    let el = screen.getByText(nome);
    while (el && within(el).queryAllByRole('button', { name: 'Edit' }).length !== 1) el = el.parentElement;
    while (el.parentElement && within(el.parentElement).queryAllByRole('button', { name: 'Edit' }).length === 1) el = el.parentElement;
    return el;
  }

  it('lista_em_ingles_sem_portugues_e_estados_traduzidos', async () => {
    await abreEmIngles();
    expect(screen.getByRole('heading', { level: 1, name: 'Fleet and equipment' })).toBeInTheDocument();
    expect(screen.getByText('1 available of 5')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New item' })).toBeInTheDocument();
    const kia = cartaoEn('Kia Sportage');
    expect(within(kia).getByText('Available')).toBeInTheDocument();
    expect(within(kia).getByText('4 seats')).toBeInTheDocument();
    expect(kia.textContent).toContain('Maintenance: 2099-06-01');
    expect(cartaoEn('Prancha Kite 12m').textContent).toContain('Maintenance overdue: 2000-03-15');
    expect(cartaoEn('Prancha Kite 12m').textContent).not.toContain('(overdue)');
    expect(within(cartaoEn('Prancha Kite 12m')).getByText('In use')).toBeInTheDocument();
    expect(within(cartaoEn('Colete Salva-vidas')).getByText('Maintenance')).toBeInTheDocument();
    expect(within(cartaoEn('Quad Velho')).getByText('Retired')).toBeInTheDocument();
    expect(within(kia).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
    expect(chavesCruas(['fleet'])).toEqual([]);
  });

  it('erro_ao_carregar_em_ingles', async () => {
    carregaServicos();
    listFleet.mockReset().mockRejectedValue(new Error('rede'));
    render(<Fleet />);
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toContain('Could not load the fleet.');
    expect(within(alerta).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
  });

  it('vazio_em_ingles', async () => {
    await abreEmIngles({ frota: [] });
    expect(screen.getByText('No fleet items yet')).toBeInTheDocument();
    expect(screen.getByText('0 available of 0')).toBeInTheDocument();
  });

  it('criar_em_ingles_escolhe_pelo_rotulo_e_grava_o_valor_de_sempre', async () => {
    await abreEmIngles();
    fireEvent.click(screen.getByRole('button', { name: 'New item' }));
    const d = dialogo();
    expect(within(d).getByRole('heading', { name: 'New item' })).toBeInTheDocument();
    expect(campo('Name')).toHaveAttribute('placeholder', 'E.g. Kia Sportage, 12m kite board');
    expect([...campo('Type').options].map((o) => [o.value, o.textContent])).toEqual([
      ['vehicle', 'Vehicle'], ['equipment', 'Equipment'], ['gear', 'Gear'],
    ]);
    expect([...campo('Capacity (seats)').options].map((o) => o.textContent)).toEqual(
      ['2 seats', '4 seats', '6 seats', '8 seats', '10 seats', '12 seats'],
    );
    expect(campo('Linked tour').options[0].textContent).toBe('None (generic)');
    ['Plate', 'Description', 'Last maintenance', 'Next maintenance'].forEach((e) => expect(campo(e)).toBeTruthy());
    expect(within(d).getByText('Vehicle photo')).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS, d)).toEqual([]);
    expect(chavesCruas(['fleet'], d)).toEqual([]);
    fireEvent.change(campo('Name'), { target: { value: 'Novo Item' } });
    escolhe(campo('Type'), 'Gear');
    fireEvent.click(within(d).getByRole('button', { name: 'Create item' }));
    await waitFor(() => expect(createFleet).toHaveBeenCalledTimes(1));
    expect(createFleet.mock.calls[0][0]).toMatchObject({ name: 'Novo Item', type: 'gear', status: 'available' });
  });

  it('editar_em_ingles_grava_o_estado_de_sempre', async () => {
    await abreEmIngles();
    fireEvent.click(within(cartaoEn('Kia Sportage')).getByRole('button', { name: 'Edit' }));
    const d = dialogo();
    expect(within(d).getByRole('heading', { name: 'Edit: Kia Sportage' })).toBeInTheDocument();
    expect([...campo('Status').options].map((o) => [o.value, o.textContent])).toEqual([
      ['available', 'Available'], ['in_use', 'In use'], ['maintenance', 'Maintenance'], ['retired', 'Retired'],
    ]);
    expect(within(d).getByText('The status is changed by hand: bookings do not change it.')).toBeInTheDocument();
    escolhe(campo('Status'), 'Maintenance');
    fireEvent.click(within(d).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateFleet).toHaveBeenCalledTimes(1));
    expect(updateFleet.mock.calls[0][1].status).toBe('maintenance');
  });

  it('erro_sem_mensagem_e_eliminar_em_ingles', async () => {
    await abreEmIngles();
    createFleet.mockReset().mockRejectedValue(new Error('rede'));
    fireEvent.click(screen.getByRole('button', { name: 'New item' }));
    fireEvent.change(campo('Name'), { target: { value: 'Jimny 2' } });
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Create item' }));
    expect(await screen.findByText('Could not save')).toBeInTheDocument();
    fireEvent.click(within(dialogo()).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(cartaoEn('Quad Velho')).getByRole('button', { name: 'Delete' }));
    const d = dialogo();
    expect(within(d).getByRole('heading', { name: 'Confirm' })).toBeInTheDocument();
    expect(d.textContent).toContain('Delete "Quad Velho"?');
    fireEvent.click(within(d).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteFleet).toHaveBeenCalledWith('f4'));
  });

  it('o_seletor_de_buggys_em_ingles', async () => {
    const espera = adiado();
    getFleetAvailability.mockReset().mockReturnValue(espera.promise);
    render(<FleetSelector unitId="t1" date="2099-01-15" value={null} onChange={vi.fn()} />);
    expect(screen.getByText('Checking which vehicles are free...')).toBeInTheDocument();
    espera.resolve([
      { id: 'v1', name: 'Buggy 1', capacity: 4, available: true },
      { id: 'v2', name: 'Buggy 2', capacity: 2, available: false },
    ]);
    expect(await screen.findByText('Choose the vehicle')).toBeInTheDocument();
    const b1 = screen.getByRole('button', { name: /Buggy 1/ });
    expect(within(b1).getByText('4 seats')).toBeInTheDocument();
    expect(within(b1).getByText('Available')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: /Buggy 2/ })).getByText('Taken')).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
  });
});

/* ───────────────────────── Estilo Mare ───────────────────────── */

describe('Frota (estilo Mare)', () => {
  let errSpy;
  let warnSpy;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    carregaServicos();
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    const erros = errSpy.mock.calls.length;
    const avisos = warnSpy.mock.calls.length;
    errSpy.mockRestore();
    warnSpy.mockRestore();
    expect(erros).toBe(0);
    expect(avisos).toBe(0);
  });

  async function renderPagina() {
    render(<Fleet />);
    await waitFor(() => expect(listFleet).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector('.animate-spin')).toBeNull());
  }

  /* O quadro de um numero: o cartao (article) com essa etiqueta */
  function quadro(etiqueta) {
    return screen.getByText(etiqueta).closest('article');
  }

  it('o cabeçalho traz o eyebrow Operação', async () => {
    await renderPagina();
    expect(document.querySelector('[data-eyebrow]')).toHaveTextContent('Operação');
  });

  it('os números da frota são quadros MareStat com os totais da lista', async () => {
    await renderPagina();
    expect(within(quadro('Itens na frota')).getByText('5')).toBeInTheDocument();
    expect(within(quadro('Prontos a usar')).getByText('1')).toBeInTheDocument();
    expect(within(quadro('Em manutenção')).getByText('1')).toBeInTheDocument();
  });

  it('sem itens não aparecem quadros', async () => {
    carregaServicos({ frota: [] });
    render(<Fleet />);
    await screen.findByText('Sem itens de frota registados');
    expect(screen.queryByText('Itens na frota')).not.toBeInTheDocument();
  });

  it('cada item é um cartão Mare e a matrícula, a manutenção e o estado seguem o estilo', async () => {
    await renderPagina();
    const c = cartao('Kia Sportage');
    expect(c.className).toContain('rounded-[18px]');
    expect(c.className).toContain('border-mare-card');
    const matricula = within(c).getByText('SL-12-AB');
    expect(matricula.className).toContain('font-mono');
    expect(matricula.className).toContain('tabular-nums');
    expect(within(c).getByText(/Manutenção: 2099-06-01/).className).toContain('font-mono');
    /* Badge do sistema (com o ponto da app) */
    const etiqueta = within(c).getByText('Disponível');
    expect(etiqueta.className).toContain('app:rounded-full');
    expect(etiqueta.querySelector('span[aria-hidden="true"]')).not.toBeNull();
  });

  it('a manutenção atrasada mantém o aviso vermelho dentro de uma caixa interior', async () => {
    await renderPagina();
    const aviso = within(cartao('Prancha Kite 12m')).getByText(/Manutenção atrasada: 2000-03-15/);
    expect(aviso.className).toContain('rounded-[14px]');
    expect(aviso.className).toContain('text-[var(--error)]');
  });

  it('editar e eliminar têm 44 px no telemovel', async () => {
    await renderPagina();
    const c = cartao('Kia Sportage');
    for (const nome of ['Editar', 'Eliminar']) {
      expect(within(c).getByRole('button', { name: nome }).className).toContain('min-h-11');
    }
  });
});

/* O seletor tambem aparece no portal do vendedor de praia, fora de data-ui="app": ai as classes ficam como eram */
describe('FleetSelector (estilo Mare)', () => {
  const BUGGYS = () => [
    { id: 'v1', name: 'Buggy 1', capacity: 4, available: true },
    { id: 'v2', name: 'Buggy 2', capacity: 2, available: false },
    { id: 'v3', name: 'Buggy 3', capacity: 6, available: true },
  ];

  /* Fichas sem o prefixo app: de cada elemento, pela ordem do documento (vazias saltadas) */
  function fichasFora(raiz) {
    return [...raiz.querySelectorAll('*')]
      .map((e) => (e.getAttribute('class') || '').split(/\s+/).filter((c) => c && !c.startsWith('app:')).join(' '))
      .filter(Boolean);
  }

  const BASE = 'w-full flex items-center justify-between px-4 py-3 rounded-2xl border-2 transition-all';
  const CAIXA = 'w-10 h-10 rounded-xl flex items-center justify-center';

  beforeEach(() => {
    getFleetAvailability.mockReset().mockResolvedValue(BUGGYS());
  });

  afterEach(() => cleanup());

  it('fora da app as fichas sem app: são exactamente as de sempre (a esperar e com a lista)', async () => {
    const espera = adiado();
    getFleetAvailability.mockReset().mockReturnValue(espera.promise);
    const { container } = render(<FleetSelector unitId="t1" date="2099-01-15" value="v1" onChange={() => {}} />);
    expect(fichasFora(container)).toEqual([
      'flex items-center gap-2 text-xs font-body text-n-400 py-2',
      'w-4 h-4 border-2 border-n-200 border-t-turquoise-500 rounded-full animate-spin shrink-0',
    ]);
    espera.resolve(BUGGYS());
    await screen.findByText('Escolha a viatura');
    expect(fichasFora(container)).toEqual([
      'space-y-2',
      'text-xs font-mono uppercase tracking-wider text-n-500',
      `${BASE} border-ocean-700 bg-ocean-50`,
      'flex items-center gap-3',
      `${CAIXA} bg-turquoise-50`,
      'lucide lucide-car text-turquoise-600',
      'text-left',
      'font-body font-semibold text-n-900',
      'text-xs font-body text-n-400',
      'text-xs font-mono px-2 py-1 rounded-lg bg-turquoise-50 text-turquoise-700',
      `${BASE} border-n-100 bg-n-50 opacity-50 cursor-not-allowed`,
      'flex items-center gap-3',
      `${CAIXA} bg-n-100`,
      'lucide lucide-car text-n-400',
      'text-left',
      'font-body font-semibold text-n-900',
      'text-xs font-body text-n-400',
      'text-xs font-mono px-2 py-1 rounded-lg bg-n-100 text-n-400',
      `${BASE} border-n-200 bg-white hover:border-ocean-300`,
      'flex items-center gap-3',
      `${CAIXA} bg-turquoise-50`,
      'lucide lucide-car text-turquoise-600',
      'text-left',
      'font-body font-semibold text-n-900',
      'text-xs font-body text-n-400',
      'text-xs font-mono px-2 py-1 rounded-lg bg-turquoise-50 text-turquoise-700',
    ]);
  });

  it('dentro da app os botões levam o desenho Mare, todo atras de app:', async () => {
    const { container } = render(<FleetSelector unitId="t1" date="2099-01-15" value="v1" onChange={() => {}} />);
    await screen.findByText('Escolha a viatura');
    const [escolhido, ocupado, livre] = container.querySelectorAll('button');
    expect(escolhido.className).toContain('app:rounded-[14px]');
    expect(escolhido.className).toContain('app:min-h-11');
    expect(ocupado.className).toContain('app:border-mare-card');
    expect(ocupado.className).toContain('app:bg-mare-head');
    expect(livre.className).toContain('app:border-mare-card');
    expect(livre.className).toContain('app:hover:border-ocean-300');
    expect(escolhido.className).not.toContain('app:rounded-md');
  });
});
