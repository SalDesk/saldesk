import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import Units from '../pages/Units';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import {
  listUnits, createUnit, updateUnit, deleteUnit, toggleUnitStatus, updateConectStatus,
} from '../services/unitsService';
import { getQrCode } from '../services/marketingService';
import { portuguesNoEcra, chavesCruas } from './helpers/portuguesNoEcra';

/* Sem rede: todos os servicos usados pela pagina sao simulados */
vi.mock('../services/unitsService', () => {
  const updateUnit = vi.fn();
  return {
    listUnits: vi.fn(),
    createUnit: vi.fn(),
    updateUnit,
    /* a pagina grava por aqui: a mesma chamada, sem avisos */
    updateUnitComAvisos: async (...args) => ({ unit: await updateUnit(...args), warnings: [] }),
    deleteUnit: vi.fn(),
    toggleUnitStatus: vi.fn(),
    updateConectStatus: vi.fn(),
  };
});
vi.mock('../services/marketingService', () => ({
  getQrCode: vi.fn(),
}));

/* O formulario real e grande e tem testes proprios; aqui um substituto expoe as props
   que a pagina lhe passa. parseTourMeta e a copia fiel da funcao real. */
vi.mock('../components/units/UnitForm', () => ({
  default: ({ unit, operatorType, onSave, onCancel, loading, error }) => (
    <div data-testid="unit-form-stub" data-operator-type={operatorType} data-unit-id={unit ? unit.id : ''} data-loading={String(!!loading)}>
      <span data-testid="unit-form-error">{error}</span>
      <button type="button" onClick={() => onSave({ name: 'Dados do formulário', base_price: 12 })}>stub-guardar</button>
      <button type="button" onClick={onCancel}>stub-cancelar</button>
    </div>
  ),
  parseTourMeta: (description) => {
    if (!description?.startsWith('{')) return {};
    try { return JSON.parse(description); } catch { return {}; }
  },
}));

/* Fixtures por tipo de operador */
function tour(over) {
  return {
    id: 't1', name: 'Tour Pedra de Lume', unit_type: 'Tour', status: 'active',
    base_price: 45, capacity: 12, category_id: 'c1', lat: 16.7, lng: -22.9, images: [],
    conect_status: 'draft',
    description: JSON.stringify({
      name_en: 'Salt Crater Tour', tour_type: 'grupo', difficulty: 'Facil', duration: '3',
      start_time: '09:00', min_age: 6, meeting_point: 'Hotel Riu', languages: ['PT', 'EN'],
      price_child: 25, price_private: 120,
    }),
    ...over,
  };
}
function quarto(over) {
  return {
    id: 'h1', name: 'Quarto Mar', unit_type: 'room', status: 'active', base_price: 80,
    price_unit: 'night', capacity: 2, category_id: 'c1', lat: 16.7, lng: -22.9, images: [],
    conect_status: 'draft', description: 'Quarto com vista para o mar', pricing_rules: [],
    ...over,
  };
}
function viatura(over) {
  return {
    id: 'v1', name: 'Suzuki Jimny', unit_type: 'car', status: 'active', base_price: 50,
    price_unit: 'day', capacity: 4, category_id: 'c1', lat: 16.7, lng: -22.9, images: [],
    conect_status: 'draft', description: '{"plate":"AA-00-AA"}', pricing_rules: [],
    ...over,
  };
}
function mesa(over) {
  return {
    id: 'm1', name: 'Mesa 3', unit_type: 'table', status: 'active', base_price: 0,
    capacity: 4, images: [], conect_status: 'draft', description: '{"number":3}',
    pricing_rules: [],
    ...over,
  };
}

const TIPOS = {
  activity:   { titulo: 'Tours & actividades', novo: 'Novo tour', unidade: () => tour(), nome: 'Tour Pedra de Lume' },
  hotel:      { titulo: 'Quartos & alojamentos', novo: 'Nova unidade', unidade: () => quarto(), nome: 'Quarto Mar' },
  rentacar:   { titulo: 'Frota', novo: 'Nova viatura', unidade: () => viatura(), nome: 'Suzuki Jimny' },
  restaurant: { titulo: 'Mesas', novo: 'Nova mesa', unidade: () => mesa(), nome: 'Mesa 3' },
};

function defineOperador(tipo) {
  useAuthStore.setState({ operator: tipo ? { operator_type: tipo, slug: 'op-teste' } : null });
}

function carregaServicos({ units = [] } = {}) {
  listUnits.mockReset().mockResolvedValue(units);
  /* Os servicos de escrita rejeitam formas de argumentos que a pagina nunca envia */
  createUnit.mockReset().mockImplementation(async (dados) => {
    if (!dados || typeof dados !== 'object') throw new Error('createUnit: argumentos inesperados');
    return { id: 'novo1', status: 'active', unit_type: 'Tour', base_price: 12, capacity: 1, images: [], ...dados };
  });
  updateUnit.mockReset().mockImplementation(async (id, dados) => {
    if (typeof id !== 'string' || !dados || typeof dados !== 'object') throw new Error('updateUnit: argumentos inesperados');
    const base = units.find((u) => u.id === id);
    return { ...base, ...dados };
  });
  deleteUnit.mockReset().mockImplementation(async (id) => {
    if (typeof id !== 'string') throw new Error('deleteUnit: argumentos inesperados');
  });
  toggleUnitStatus.mockReset().mockImplementation(async (id, status) => {
    if (typeof id !== 'string' || !['active', 'inactive'].includes(status)) throw new Error('toggleUnitStatus: argumentos inesperados');
    return { ...units.find((u) => u.id === id), status };
  });
  updateConectStatus.mockReset().mockImplementation(async (id, estado) => {
    if (typeof id !== 'string' || !['draft', 'pending_review'].includes(estado)) throw new Error('updateConectStatus: argumentos inesperados');
    return { ...units.find((u) => u.id === id), conect_status: estado };
  });
  getQrCode.mockReset().mockImplementation(async (params) => {
    if (!params || typeof params.unitId !== 'string') throw new Error('getQrCode: argumentos inesperados');
    return new Blob(['qr'], { type: 'image/png' });
  });
}

/* Cartao de uma unidade: o menor bloco que contem o nome e o seu proprio botao Editar */
function cartao(nome, editar = 'Editar') {
  let el = screen.getByText(nome);
  while (el && within(el).queryAllByRole('button', { name: editar }).length !== 1) el = el.parentElement;
  if (!el) throw new Error(`Cartão não encontrado: ${nome}`);
  return el;
}

function dialogo() {
  return screen.getByRole('dialog');
}

describe('Unidades (página e lista)', () => {
  let errSpy;
  let warnSpy;
  let esperaErros;
  let urlOriginal;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    defineOperador('activity');
    carregaServicos();
    esperaErros = false;
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    urlOriginal = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = vi.fn(() => 'blob:qr-teste');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    URL.createObjectURL = urlOriginal.create;
    URL.revokeObjectURL = urlOriginal.revoke;
    /* nenhum erro ou aviso no consolo, salvo nos casos em que o servico falha de proposito */
    const erros = errSpy.mock.calls.length;
    const avisos = warnSpy.mock.calls.length;
    errSpy.mockRestore();
    warnSpy.mockRestore();
    if (!esperaErros) expect(erros).toBe(0);
    expect(avisos).toBe(0);
  });

  async function renderPagina(units, tipo = 'activity') {
    defineOperador(tipo);
    carregaServicos({ units });
    const r = render(<Units />);
    await waitFor(() => expect(listUnits).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Total') !== null || screen.queryByText('Sem resultados') !== null).toBe(true));
    return r;
  }

  describe('por tipo de operador', () => {
    for (const [tipo, cfg] of Object.entries(TIPOS)) {
      it(`${tipo}: título, subtítulo, botão de criar e a unidade listada`, async () => {
        await renderPagina([cfg.unidade()], tipo);
        expect(screen.getByRole('heading', { level: 1, name: cfg.titulo })).toBeInTheDocument();
        expect(screen.getByText(/1 .*\(.*\)/)).toBeInTheDocument();
        expect(screen.getAllByRole('button', { name: cfg.novo }).length).toBeGreaterThan(0);
        expect(screen.getByText(cfg.nome)).toBeInTheDocument();
      });
    }

    it('subtitulos com a contagem de cada tipo', async () => {
      await renderPagina([tour(), tour({ id: 't2', name: 'Outro Tour' })], 'activity');
      expect(screen.getByText('2 tour(s) disponível(is)')).toBeInTheDocument();
      cleanup();
      await renderPagina([quarto()], 'hotel');
      expect(screen.getByText('1 unidade(s) registada(s)')).toBeInTheDocument();
      cleanup();
      await renderPagina([viatura()], 'rentacar');
      expect(screen.getByText('1 viatura(s) registada(s)')).toBeInTheDocument();
      cleanup();
      await renderPagina([mesa()], 'restaurant');
      expect(screen.getByText('1 mesa(s) registada(s)')).toBeInTheDocument();
    });

    it('operador sem tipo usa os rotulos de hotel e não rebenta', async () => {
      defineOperador(null);
      carregaServicos({ units: [quarto()] });
      render(<Units />);
      expect(await screen.findByText('Quarto Mar')).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Quartos & alojamentos' })).toBeInTheDocument();
    });

    it('restaurante esconde pratos e menus de degustação (só lista mesas)', async () => {
      await renderPagina([
        mesa(),
        mesa({ id: 'p1', name: 'Prato do dia', unit_type: 'menu_item' }),
        mesa({ id: 'p2', name: 'Menu Chef', unit_type: 'tasting_menu' }),
      ], 'restaurant');
      expect(screen.getByText('Mesa 3')).toBeInTheDocument();
      expect(screen.queryByText('Prato do dia')).not.toBeInTheDocument();
      expect(screen.queryByText('Menu Chef')).not.toBeInTheDocument();
      expect(screen.getByText('1 mesa(s) registada(s)')).toBeInTheDocument();
    });

    it('os outros tipos não filtram por unit_type', async () => {
      await renderPagina([quarto({ id: 'x1', name: 'Item de menu', unit_type: 'menu_item' })], 'hotel');
      expect(screen.getByText('Item de menu')).toBeInTheDocument();
    });
  });

  describe('cartões e preços formatados', () => {
    it('tour com crianças grátis (price_child 0) mostra €0 criança, nunca um "0" solto', async () => {
      await renderPagina([tour({ description: JSON.stringify({ tour_type: 'grupo', price_child: 0 }) })]);
      const c = cartao('Tour Pedra de Lume');
      expect(c.textContent).toContain('€0 criança');
      expect(c.textContent).not.toMatch(/€45\/adulto0/);
    });

    it('tour com preço base: €45/adulto, criança e privado, metadados e etiquetas', async () => {
      await renderPagina([tour()]);
      const c = cartao('Tour Pedra de Lume');
      expect(c.textContent).toContain('€45/adulto');
      expect(c.textContent).toContain('€25 criança');
      expect(c.textContent).toContain('€120 privado');
      expect(within(c).getByText('Salt Crater Tour')).toBeInTheDocument();
      expect(within(c).getByText('Tour')).toBeInTheDocument();
      expect(within(c).getByText('Grupo')).toBeInTheDocument();
      expect(within(c).getByText('Fácil')).toBeInTheDocument();
      expect(within(c).getByText('3h')).toBeInTheDocument();
      expect(within(c).getByText('Max 12 pax')).toBeInTheDocument();
      expect(within(c).getByText('09:00')).toBeInTheDocument();
      expect(within(c).getByText('6 anos')).toBeInTheDocument();
      expect(within(c).getByText('Hotel Riu')).toBeInTheDocument();
      expect(within(c).getByText('PT')).toBeInTheDocument();
      expect(within(c).getByText('EN')).toBeInTheDocument();
    });

    it('tour sem preço base mostra "A partir de" com o escalao mais baixo', async () => {
      await renderPagina([tour({
        base_price: 0,
        description: JSON.stringify({ price_tiers: [{ pax_min: 1, pax_max: 2, price: 60 }, { pax_min: 3, pax_max: 6, price: 40 }] }),
      })]);
      expect(cartao('Tour Pedra de Lume').textContent).toContain('A partir de €40');
    });

    it('tour sem escaloes usa o preço privado como "A partir de"', async () => {
      await renderPagina([tour({ base_price: 0, description: JSON.stringify({ price_private: 150 }) })]);
      expect(cartao('Tour Pedra de Lume').textContent).toContain('A partir de €150');
    });

    it('tour sem nenhum preço mostra "Sem preço definido"', async () => {
      await renderPagina([tour({ base_price: 0, description: null })]);
      expect(cartao('Tour Pedra de Lume').textContent).toContain('Sem preço definido');
    });

    it('quarto: preço por noite, capacidade, descrição em texto e regras de preço activas (max. 2)', async () => {
      await renderPagina([quarto({
        pricing_rules: [
          { id: 'r1', name: 'Epoca alta', active: true },
          { id: 'r2', name: 'Fim de semana', active: true },
          { id: 'r3', name: 'Terceira regra', active: true },
          { id: 'r4', name: 'Regra desligada', active: false },
        ],
      })], 'hotel');
      const c = cartao('Quarto Mar');
      expect(c.textContent).toContain('€80.00/noite');
      expect(c.textContent).toContain('Cap. 2');
      expect(within(c).getByText('room')).toBeInTheDocument();
      expect(within(c).getByText('Quarto com vista para o mar')).toBeInTheDocument();
      expect(within(c).getByText('Epoca alta')).toBeInTheDocument();
      expect(within(c).getByText('Fim de semana')).toBeInTheDocument();
      expect(within(c).queryByText('Terceira regra')).not.toBeInTheDocument();
      expect(within(c).queryByText('Regra desligada')).not.toBeInTheDocument();
    });

    it('descrição em JSON não aparece como texto', async () => {
      await renderPagina([viatura()], 'rentacar');
      expect(screen.queryByText('{"plate":"AA-00-AA"}')).not.toBeInTheDocument();
    });

    it('viatura: preço por dia; mesa: preço sem unidade de preço', async () => {
      await renderPagina([viatura()], 'rentacar');
      expect(cartao('Suzuki Jimny').textContent).toContain('€50.00/dia');
      cleanup();
      await renderPagina([mesa()], 'restaurant');
      const c = cartao('Mesa 3');
      expect(c.textContent).toContain('€0.00');
      expect(c.textContent).toContain('Cap. 4');
    });

    it('unidades de hora, sessão e pessoa usam o sufixo certo', async () => {
      await renderPagina([
        quarto({ id: 'a', name: 'Por hora', price_unit: 'hour' }),
        quarto({ id: 'b', name: 'Por sessão', price_unit: 'session' }),
        quarto({ id: 'c', name: 'Por pessoa', price_unit: 'person' }),
      ], 'hotel');
      expect(cartao('Por hora').textContent).toContain('€80.00/hora');
      expect(cartao('Por sessão').textContent).toContain('€80.00/sessão');
      expect(cartao('Por pessoa').textContent).toContain('€80.00/pessoa');
    });

    it('a primeira imagem da unidade aparece como miniatura', async () => {
      await renderPagina([quarto({ images: ['https://exemplo.test/a.jpg', 'https://exemplo.test/b.jpg'] })], 'hotel');
      const img = screen.getByAltText('Quarto Mar');
      expect(img).toHaveAttribute('src', 'https://exemplo.test/a.jpg');
    });

    it('imagem do tour também aparece, com o nome como texto alternativo', async () => {
      await renderPagina([tour({ images: ['https://exemplo.test/t.jpg'] })]);
      expect(screen.getByAltText('Tour Pedra de Lume')).toHaveAttribute('src', 'https://exemplo.test/t.jpg');
    });
  });

  describe('estado activo/inactivo e contadores', () => {
    it('etiquetas de estado: tours "Activo"/"Inactivo", outros tipos "Activa"/"Inactiva"', async () => {
      await renderPagina([tour(), tour({ id: 't2', name: 'Tour Parado', status: 'inactive' })]);
      expect(within(cartao('Tour Pedra de Lume')).getByText('Activo')).toBeInTheDocument();
      expect(within(cartao('Tour Parado')).getByText('Inactivo')).toBeInTheDocument();
      cleanup();
      await renderPagina([quarto(), quarto({ id: 'h2', name: 'Quarto Parado', status: 'inactive' })], 'hotel');
      expect(within(cartao('Quarto Mar')).getByText('Activa')).toBeInTheDocument();
      expect(within(cartao('Quarto Parado')).getByText('Inactiva')).toBeInTheDocument();
    });

    it('barra de totais: Total, Activos e Inactivos só quando existem inactivos', async () => {
      await renderPagina([tour(), tour({ id: 't2', name: 'Tour Parado', status: 'inactive' })]);
      const total = screen.getByText('Total');
      expect(total.nextElementSibling).toHaveTextContent('2');
      expect(screen.getByText('Activos').nextElementSibling).toHaveTextContent('1');
      expect(screen.getByText('Inactivos').nextElementSibling).toHaveTextContent('1');
      cleanup();
      await renderPagina([tour()]);
      expect(screen.getByText('Activos').nextElementSibling).toHaveTextContent('1');
      expect(screen.queryByText('Inactivos')).not.toBeInTheDocument();
    });

    it('desactivar chama toggleUnitStatus(id, "inactive") e o cartão passa a inactivo', async () => {
      await renderPagina([tour()]);
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Desactivar' }));
      await waitFor(() => expect(toggleUnitStatus).toHaveBeenCalledWith('t1', 'inactive'));
      expect(await within(cartao('Tour Pedra de Lume')).findByText('Inactivo')).toBeInTheDocument();
      expect(screen.getByText('Inactivos').nextElementSibling).toHaveTextContent('1');
      expect(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Activar' })).toBeInTheDocument();
    });

    it('activar uma unidade inactiva chama toggleUnitStatus(id, "active")', async () => {
      await renderPagina([quarto({ status: 'inactive' })], 'hotel');
      fireEvent.click(within(cartao('Quarto Mar')).getByRole('button', { name: 'Activar' }));
      await waitFor(() => expect(toggleUnitStatus).toHaveBeenCalledWith('h1', 'active'));
      expect(await within(cartao('Quarto Mar')).findByText('Activa')).toBeInTheDocument();
      expect(within(cartao('Quarto Mar')).getByRole('button', { name: 'Desactivar' })).toBeInTheDocument();
    });

    it('se o serviço de estado falha o cartão fica como estava e a página diz porquê', async () => {
      await renderPagina([tour()]);
      toggleUnitStatus.mockReset().mockRejectedValue({ response: { data: { error: 'Sem permissão' } } });
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Desactivar' }));
      await waitFor(() => expect(toggleUnitStatus).toHaveBeenCalled());
      expect(await screen.findByRole('alert')).toHaveTextContent('Sem permissão');
      expect(within(cartao('Tour Pedra de Lume')).getByText('Activo')).toBeInTheDocument();
      /* a accao seguinte que corre bem limpa o aviso */
      toggleUnitStatus.mockReset().mockResolvedValue(tour({ status: 'inactive' }));
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Desactivar' }));
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });
  });

  describe('lembrete de categoria/coordenadas', () => {
    it('mostra o lembrete (singular) para unidades activas sem categoria ou coordenadas', async () => {
      await renderPagina([tour({ category_id: null })]);
      expect(screen.getByText(/unidade está.*sem categoria e\/ou coordenadas/)).toBeInTheDocument();
    });

    it('plural, e as unidades inactivas não contam', async () => {
      await renderPagina([
        tour({ lat: null }),
        tour({ id: 't2', name: 'Tour B', lng: null }),
        tour({ id: 't3', name: 'Tour C', category_id: null, status: 'inactive' }),
      ]);
      expect(screen.getByText(/unidades estão.*sem categoria e\/ou coordenadas/)).toBeInTheDocument();
      expect(screen.getByText('2', { selector: 'span.font-semibold' })).toBeInTheDocument();
    });

    it('não aparece quando tudo esta completo nem para restaurantes', async () => {
      await renderPagina([tour()]);
      expect(screen.queryByText(/sem categoria e\/ou coordenadas/)).not.toBeInTheDocument();
      cleanup();
      await renderPagina([mesa({ category_id: null, lat: null })], 'restaurant');
      expect(screen.queryByText(/sem categoria e\/ou coordenadas/)).not.toBeInTheDocument();
    });
  });

  describe('SalDesk Conect', () => {
    it('rascunho: "Submeter ao Conect" chama updateConectStatus(id, "pending_review") e passa a Em revisão', async () => {
      await renderPagina([tour()]);
      const c = cartao('Tour Pedra de Lume');
      expect(within(c).getByText('Não submetido')).toBeInTheDocument();
      fireEvent.click(within(c).getByRole('button', { name: 'Submeter ao Conect' }));
      await waitFor(() => expect(updateConectStatus).toHaveBeenCalledWith('t1', 'pending_review'));
      expect(await within(cartao('Tour Pedra de Lume')).findByText('Em revisão')).toBeInTheDocument();
      /* em revisao nao ha nenhuma acao */
      expect(within(cartao('Tour Pedra de Lume')).queryByRole('button', { name: /Conect/ })).not.toBeInTheDocument();
    });

    it('publicado: "Retirar do Conect" chama updateConectStatus(id, "draft")', async () => {
      await renderPagina([quarto({ conect_status: 'published' })], 'hotel');
      const c = cartao('Quarto Mar');
      expect(within(c).getByText('Publicado no Conect')).toBeInTheDocument();
      fireEvent.click(within(c).getByRole('button', { name: 'Retirar do Conect' }));
      await waitFor(() => expect(updateConectStatus).toHaveBeenCalledWith('h1', 'draft'));
      expect(await within(cartao('Quarto Mar')).findByText('Não submetido')).toBeInTheDocument();
    });

    it('pausado também pode ser retirado; em revisão não tem ação', async () => {
      await renderPagina([
        viatura({ conect_status: 'paused' }),
        viatura({ id: 'v2', name: 'Kia Picanto', conect_status: 'pending_review' }),
      ], 'rentacar');
      expect(within(cartao('Suzuki Jimny')).getByText('Pausado')).toBeInTheDocument();
      fireEvent.click(within(cartao('Suzuki Jimny')).getByRole('button', { name: 'Retirar do Conect' }));
      await waitFor(() => expect(updateConectStatus).toHaveBeenCalledWith('v1', 'draft'));
      expect(within(cartao('Kia Picanto')).queryByRole('button', { name: /Conect/ })).not.toBeInTheDocument();
    });

    it('unidade sem conect_status conta como rascunho', async () => {
      await renderPagina([mesa({ conect_status: undefined })], 'restaurant');
      expect(within(cartao('Mesa 3')).getByText('Não submetido')).toBeInTheDocument();
    });

    it('se o serviço falha mostra o erro e o estado fica como estava', async () => {
      await renderPagina([tour()]);
      updateConectStatus.mockReset().mockRejectedValue(new Error('falhou'));
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Submeter ao Conect' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Ocorreu um erro. Tente novamente.');
      expect(within(cartao('Tour Pedra de Lume')).getByText('Não submetido')).toBeInTheDocument();
    });
  });

  describe('editar e guardar', () => {
    it('Editar abre o modal com o formulário do tipo certo e a unidade (tour)', async () => {
      await renderPagina([tour()]);
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Editar' }));
      const d = dialogo();
      expect(within(d).getByRole('heading', { name: 'Editar tour: Tour Pedra de Lume' })).toBeInTheDocument();
      const form = within(d).getByTestId('unit-form-stub');
      expect(form).toHaveAttribute('data-operator-type', 'activity');
      expect(form).toHaveAttribute('data-unit-id', 't1');
    });

    for (const tipo of ['hotel', 'rentacar', 'restaurant']) {
      it(`Editar (${tipo}) abre "Editar: nome" com operatorType ${tipo}`, async () => {
        const u = TIPOS[tipo].unidade();
        await renderPagina([u], tipo);
        fireEvent.click(within(cartao(u.name)).getByRole('button', { name: 'Editar' }));
        const d = dialogo();
        expect(within(d).getByRole('heading', { name: `Editar: ${u.name}` })).toBeInTheDocument();
        const form = within(d).getByTestId('unit-form-stub');
        expect(form).toHaveAttribute('data-operator-type', tipo);
        expect(form).toHaveAttribute('data-unit-id', u.id);
      });
    }

    it('guardar chama updateUnit(id, dados), fecha o modal e actualiza o cartão', async () => {
      await renderPagina([tour()]);
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Editar' }));
      fireEvent.click(screen.getByRole('button', { name: 'stub-guardar' }));
      await waitFor(() => expect(updateUnit).toHaveBeenCalledWith('t1', { name: 'Dados do formulário', base_price: 12 }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByText('Dados do formulário')).toBeInTheDocument();
      expect(screen.queryByText('Tour Pedra de Lume')).not.toBeInTheDocument();
    });

    it('erro do servidor aparece no formulário; sem resposta usa a mensagem generica; novo pedido limpa o erro', async () => {
      await renderPagina([tour()]);
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Editar' }));
      updateUnit.mockReset().mockRejectedValueOnce({ response: { data: { error: 'Nome repetido' } } });
      fireEvent.click(screen.getByRole('button', { name: 'stub-guardar' }));
      expect(await screen.findByText('Nome repetido')).toBeInTheDocument();
      expect(dialogo()).toBeInTheDocument();
      updateUnit.mockRejectedValueOnce(new Error('rede'));
      fireEvent.click(screen.getByRole('button', { name: 'stub-guardar' }));
      expect(await screen.findByText('Ocorreu um erro. Tente novamente.')).toBeInTheDocument();
    });

    it('cancelar fecha o modal sem chamar o serviço', async () => {
      await renderPagina([tour()]);
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Editar' }));
      fireEvent.click(screen.getByRole('button', { name: 'stub-cancelar' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(updateUnit).not.toHaveBeenCalled();
    });

    it('Fechar (X) do modal também fecha', async () => {
      await renderPagina([tour()]);
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Editar' }));
      fireEvent.click(within(dialogo()).getByRole('button', { name: 'Fechar' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  describe('criar', () => {
    for (const [tipo, cfg] of Object.entries(TIPOS)) {
      it(`${cfg.novo} (${tipo}) abre o modal com o formulário de ${tipo} e sem unidade`, async () => {
        await renderPagina([cfg.unidade()], tipo);
        fireEvent.click(screen.getAllByRole('button', { name: cfg.novo })[0]);
        const d = dialogo();
        expect(within(d).getByRole('heading', { name: cfg.novo })).toBeInTheDocument();
        const form = within(d).getByTestId('unit-form-stub');
        expect(form).toHaveAttribute('data-operator-type', tipo);
        expect(form).toHaveAttribute('data-unit-id', '');
      });
    }

    it('guardar chama createUnit(dados) e a nova unidade fica no topo da lista', async () => {
      await renderPagina([tour()]);
      fireEvent.click(screen.getAllByRole('button', { name: 'Novo tour' })[0]);
      fireEvent.click(screen.getByRole('button', { name: 'stub-guardar' }));
      await waitFor(() => expect(createUnit).toHaveBeenCalledWith({ name: 'Dados do formulário', base_price: 12 }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const nomes = screen.getAllByText(/Dados do formulário|Tour Pedra de Lume/).map((n) => n.textContent);
      expect(nomes).toEqual(['Dados do formulário', 'Tour Pedra de Lume']);
      expect(screen.getByText('2 tour(s) disponível(is)')).toBeInTheDocument();
    });

    it('createUnit a falhar mostra o erro no formulário', async () => {
      await renderPagina([tour()]);
      createUnit.mockReset().mockRejectedValue({ response: { data: { error: 'Plano sem espaco' } } });
      fireEvent.click(screen.getAllByRole('button', { name: 'Novo tour' })[0]);
      fireEvent.click(screen.getByRole('button', { name: 'stub-guardar' }));
      expect(await screen.findByText('Plano sem espaco')).toBeInTheDocument();
      expect(dialogo()).toBeInTheDocument();
    });

    it('reabrir o formulário limpa o erro anterior', async () => {
      await renderPagina([tour()]);
      createUnit.mockReset().mockRejectedValue({ response: { data: { error: 'Erro antigo' } } });
      fireEvent.click(screen.getAllByRole('button', { name: 'Novo tour' })[0]);
      fireEvent.click(screen.getByRole('button', { name: 'stub-guardar' }));
      await screen.findByText('Erro antigo');
      fireEvent.click(screen.getByRole('button', { name: 'stub-cancelar' }));
      fireEvent.click(screen.getAllByRole('button', { name: 'Novo tour' })[0]);
      expect(screen.queryByText('Erro antigo')).not.toBeInTheDocument();
    });
  });

  describe('eliminar', () => {
    it('pede confirmação com a mensagem do tipo e só apaga ao confirmar', async () => {
      await renderPagina([tour()]);
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Eliminar' }));
      const d = dialogo();
      expect(within(d).getByRole('heading', { name: 'Confirmar' })).toBeInTheDocument();
      expect(within(d).getByText('Eliminar o tour "Tour Pedra de Lume"? Esta acção não pode ser desfeita. Se tiver reservas, desactive-o em vez de o eliminar.')).toBeInTheDocument();
      expect(deleteUnit).not.toHaveBeenCalled();
      fireEvent.click(within(d).getByRole('button', { name: 'Eliminar' }));
      await waitFor(() => expect(deleteUnit).toHaveBeenCalledWith('t1'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.queryByText('Tour Pedra de Lume')).not.toBeInTheDocument();
      expect(screen.getByText('Sem resultados')).toBeInTheDocument();
    });

    it('Cancelar fecha a confirmação sem apagar', async () => {
      await renderPagina([tour()]);
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Eliminar' }));
      fireEvent.click(within(dialogo()).getByRole('button', { name: 'Cancelar' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(deleteUnit).not.toHaveBeenCalled();
      expect(screen.getByText('Tour Pedra de Lume')).toBeInTheDocument();
    });

    it('mensagens de cada tipo', async () => {
      const casos = [
        ['hotel', 'Quarto Mar', 'Eliminar a unidade "Quarto Mar"? Esta acção não pode ser desfeita. Se tiver reservas, desactive-a em vez de a eliminar.'],
        ['rentacar', 'Suzuki Jimny', 'Eliminar a viatura "Suzuki Jimny"? Esta acção não pode ser desfeita. Se tiver reservas, desactive-a em vez de a eliminar.'],
        ['restaurant', 'Mesa 3', 'Eliminar a mesa "Mesa 3"? Esta acção não pode ser desfeita. Se tiver reservas, desactive-a em vez de a eliminar.'],
      ];
      for (const [tipo, nome, msg] of casos) {
        await renderPagina([TIPOS[tipo].unidade()], tipo);
        fireEvent.click(within(cartao(nome)).getByRole('button', { name: 'Eliminar' }));
        expect(within(dialogo()).getByText(msg)).toBeInTheDocument();
        cleanup();
      }
    });

    it('se deleteUnit falha, a confirmação fica aberta com a razão e a unidade continua na lista', async () => {
      await renderPagina([tour()]);
      deleteUnit.mockReset().mockRejectedValue({ response: { data: { error: 'Este serviço tem reservas', code: 'UNIT_IN_USE' } } });
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Eliminar' }));
      fireEvent.click(within(dialogo()).getByRole('button', { name: 'Eliminar' }));
      expect(await within(dialogo()).findByRole('alert')).toHaveTextContent('Este serviço tem reservas');
      fireEvent.click(within(dialogo()).getByRole('button', { name: 'Cancelar' }));
      expect(screen.getByText('Tour Pedra de Lume')).toBeInTheDocument();
      /* abrir outra vez nao mostra o erro antigo */
      fireEvent.click(within(cartao('Tour Pedra de Lume')).getByRole('button', { name: 'Eliminar' }));
      expect(within(dialogo()).queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('QR das mesas', () => {
    it('só os restaurantes tem o botão "Ver QR"', async () => {
      await renderPagina([mesa()], 'restaurant');
      expect(within(cartao('Mesa 3')).getByRole('button', { name: 'Ver QR' })).toBeInTheDocument();
      for (const tipo of ['activity', 'hotel', 'rentacar']) {
        cleanup();
        const u = TIPOS[tipo].unidade();
        await renderPagina([u], tipo);
        expect(screen.queryByRole('button', { name: 'Ver QR' })).not.toBeInTheDocument();
      }
    });

    it('abre o modal com o link da mesa, pede o QR da unidade e mostra a imagem', async () => {
      await renderPagina([mesa()], 'restaurant');
      fireEvent.click(within(cartao('Mesa 3')).getByRole('button', { name: 'Ver QR' }));
      const d = dialogo();
      expect(within(d).getByRole('heading', { name: 'QR — Mesa 3' })).toBeInTheDocument();
      expect(within(d).getByText(`${window.location.origin}/book/op-teste/mesa/m1`)).toBeInTheDocument();
      await waitFor(() => expect(getQrCode).toHaveBeenCalledWith({ unitId: 'm1' }));
      expect(await within(d).findByAltText('QR code')).toHaveAttribute('src', 'blob:qr-teste');
    });

    it('Descarregar QR Code descarrega qrcode-mesa-<número>.png', async () => {
      const cliques = [];
      const original = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function click() { cliques.push({ href: this.href, download: this.download }); };
      try {
        await renderPagina([mesa()], 'restaurant');
        fireEvent.click(within(cartao('Mesa 3')).getByRole('button', { name: 'Ver QR' }));
        await within(dialogo()).findByAltText('QR code');
        fireEvent.click(within(dialogo()).getByRole('button', { name: 'Descarregar QR Code' }));
        expect(cliques).toEqual([{ href: 'blob:qr-teste', download: 'qrcode-mesa-3.png' }]);
      } finally {
        HTMLAnchorElement.prototype.click = original;
      }
    });

    it('sem número na descrição o ficheiro usa o id da mesa', async () => {
      const cliques = [];
      const original = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function click() { cliques.push(this.download); };
      try {
        await renderPagina([mesa({ description: null })], 'restaurant');
        fireEvent.click(within(cartao('Mesa 3')).getByRole('button', { name: 'Ver QR' }));
        await within(dialogo()).findByAltText('QR code');
        fireEvent.click(within(dialogo()).getByRole('button', { name: 'Descarregar QR Code' }));
        expect(cliques).toEqual(['qrcode-mesa-m1.png']);
      } finally {
        HTMLAnchorElement.prototype.click = original;
      }
    });

    it('o botão de copiar o link escreve o URL na area de transferência', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      await renderPagina([mesa()], 'restaurant');
      fireEvent.click(within(cartao('Mesa 3')).getByRole('button', { name: 'Ver QR' }));
      const d = dialogo();
      await within(d).findByAltText('QR code');
      /* o botao de copiar e o unico sem texto nem etiqueta dentro do modal */
      const copiar = within(d).getAllByRole('button').find((b) => !b.textContent.trim() && b.getAttribute('aria-label') !== 'Fechar');
      fireEvent.click(copiar);
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/book/op-teste/mesa/m1`));
    });

    it('se o QR falha o modal abre na mesma, sem imagem', async () => {
      await renderPagina([mesa()], 'restaurant');
      getQrCode.mockReset().mockRejectedValue(new Error('sem QR'));
      fireEvent.click(within(cartao('Mesa 3')).getByRole('button', { name: 'Ver QR' }));
      await waitFor(() => expect(getQrCode).toHaveBeenCalled());
      expect(within(dialogo()).queryByAltText('QR code')).not.toBeInTheDocument();
      expect(within(dialogo()).getByRole('button', { name: 'Descarregar QR Code' })).toBeInTheDocument();
    });

    it('Fechar fecha o modal do QR', async () => {
      await renderPagina([mesa()], 'restaurant');
      fireEvent.click(within(cartao('Mesa 3')).getByRole('button', { name: 'Ver QR' }));
      /* espera pela imagem: fechar antes de o pedido terminar actualizaria estado fora do teste */
      await within(dialogo()).findByAltText('QR code');
      fireEvent.click(within(dialogo()).getByRole('button', { name: 'Fechar' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  describe('lista vazia e serviços a falhar', () => {
    it('sem tours mostra o vazio de tours e a ação de criar do cabeçalho abre o formulário', async () => {
      await renderPagina([], 'activity');
      expect(screen.getByText('Sem resultados')).toBeInTheDocument();
      expect(screen.getByText('Crie o seu primeiro tour')).toBeInTheDocument();
      expect(screen.queryByText('Total')).not.toBeInTheDocument();
      /* o primeiro botao com este nome e o do cabecalho da pagina */
      fireEvent.click(screen.getAllByRole('button', { name: 'Novo tour' })[0]);
      expect(within(dialogo()).getByTestId('unit-form-stub')).toHaveAttribute('data-operator-type', 'activity');
    });

    for (const tipo of ['hotel', 'rentacar', 'restaurant']) {
      it(`sem unidades (${tipo}) mostra "Crie a sua primeira unidade"`, async () => {
        await renderPagina([], tipo);
        expect(screen.getByText('Sem resultados')).toBeInTheDocument();
        expect(screen.getByText('Crie a sua primeira unidade')).toBeInTheDocument();
        fireEvent.click(screen.getAllByRole('button', { name: TIPOS[tipo].novo })[0]);
        expect(within(dialogo()).getByTestId('unit-form-stub')).toHaveAttribute('data-operator-type', tipo);
      });
    }

    it('listUnits a falhar mostra o erro e "Tentar novamente", nunca o vazio', async () => {
      defineOperador('activity');
      carregaServicos();
      listUnits.mockReset().mockRejectedValue(new Error('sem rede'));
      render(<Units />);
      expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar os serviços.');
      expect(screen.queryByText('Sem resultados')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Tours & actividades' })).toBeInTheDocument();
      listUnits.mockResolvedValue([tour()]);
      fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
      expect(await screen.findByText('Tour Pedra de Lume')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('enquanto carrega não mostra a lista nem o vazio', async () => {
      defineOperador('activity');
      carregaServicos();
      let resolver;
      listUnits.mockReset().mockReturnValue(new Promise((r) => { resolver = r; }));
      render(<Units />);
      expect(screen.queryByText('Sem resultados')).not.toBeInTheDocument();
      resolver([tour()]);
      expect(await screen.findByText('Tour Pedra de Lume')).toBeInTheDocument();
    });
  });

  describe('nomes acessiveis das ações', () => {
    it('cada botão só com ícone tem nome acessível (tour, unidade e mesa)', async () => {
      await renderPagina([tour()], 'activity');
      const t = cartao('Tour Pedra de Lume');
      for (const nome of ['Desactivar', 'Editar', 'Eliminar']) {
        expect(within(t).getByRole('button', { name: nome })).toBeInTheDocument();
      }
      cleanup();
      await renderPagina([mesa()], 'restaurant');
      const m = cartao('Mesa 3');
      for (const nome of ['Ver QR', 'Desactivar', 'Editar', 'Eliminar']) {
        expect(within(m).getByRole('button', { name: nome })).toBeInTheDocument();
      }
    });

    it('todos os botões da página tem nome acessível', async () => {
      await renderPagina([tour(), tour({ id: 't2', name: 'Tour B', status: 'inactive', conect_status: 'published' })]);
      for (const b of screen.getAllByRole('button')) {
        expect((b.textContent || '').trim() || b.getAttribute('aria-label')).toBeTruthy();
      }
    });
  });
});

/* Acrescentado com a migracao para o design system: botoes de criar no vazio, nomes acessiveis
   e variantes dos Badge. Os testes acima ficam como foram escritos antes de migrar. */
describe('Unidades: pecas do design system', () => {
  let errSpy;
  let warnSpy;
  let urlOriginal;

  beforeEach(() => {
    useUiStore.setState({ lang: 'pt' });
    defineOperador('activity');
    carregaServicos();
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    urlOriginal = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = vi.fn(() => 'blob:qr-teste');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    URL.createObjectURL = urlOriginal.create;
    URL.revokeObjectURL = urlOriginal.revoke;
    const erros = errSpy.mock.calls.length;
    const avisos = warnSpy.mock.calls.length;
    errSpy.mockRestore();
    warnSpy.mockRestore();
    expect(erros).toBe(0);
    expect(avisos).toBe(0);
  });

  async function renderPagina(units, tipo = 'activity') {
    defineOperador(tipo);
    carregaServicos({ units });
    render(<Units />);
    await waitFor(() => expect(listUnits).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Total') !== null || screen.queryByText('Sem resultados') !== null).toBe(true));
  }

  for (const [tipo, cfg] of Object.entries(TIPOS)) {
    it(`vazio (${tipo}): o botão de criar do vazio abre o formulário de ${tipo}`, async () => {
      await renderPagina([], tipo);
      const botoes = screen.getAllByRole('button', { name: cfg.novo });
      /* cabecalho + vazio */
      expect(botoes).toHaveLength(2);
      fireEvent.click(botoes[1]);
      const form = within(dialogo()).getByTestId('unit-form-stub');
      expect(form).toHaveAttribute('data-operator-type', tipo);
      expect(form).toHaveAttribute('data-unit-id', '');
      expect(within(dialogo()).getByRole('heading', { name: cfg.novo })).toBeInTheDocument();
    });
  }

  it('vazio: abrir pelo botão do vazio limpa o erro anterior, como o do cabeçalho', async () => {
    await renderPagina([], 'activity');
    createUnit.mockReset().mockRejectedValue({ response: { data: { error: 'Erro antigo' } } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Novo tour' })[1]);
    fireEvent.click(screen.getByRole('button', { name: 'stub-guardar' }));
    await screen.findByText('Erro antigo');
    fireEvent.click(screen.getByRole('button', { name: 'stub-cancelar' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Novo tour' })[1]);
    expect(screen.queryByText('Erro antigo')).not.toBeInTheDocument();
  });

  it('UnitList sem onCreate não mostra botão no vazio; com onCreate chama-o e usa createLabel', async () => {
    const { default: UnitList } = await import('../components/units/UnitList');
    const base = { units: [], onEdit: vi.fn(), onDelete: vi.fn(), onToggle: vi.fn(), onSubmitConect: vi.fn() };
    const { rerender } = render(<UnitList {...base} operatorType="hotel" />);
    expect(screen.getByText('Sem resultados')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    const onCreate = vi.fn();
    rerender(<UnitList {...base} operatorType="hotel" onCreate={onCreate} createLabel="Nova viatura" />);
    fireEvent.click(screen.getByRole('button', { name: 'Nova viatura' }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    /* sem createLabel usa o rotulo por omissao do tipo */
    rerender(<UnitList {...base} operatorType="activity" onCreate={onCreate} />);
    expect(screen.getByRole('button', { name: 'Novo tour' })).toBeInTheDocument();
    rerender(<UnitList {...base} operatorType="hotel" onCreate={onCreate} />);
    expect(screen.getByRole('button', { name: 'Nova unidade' })).toBeInTheDocument();
  });

  it('UnitList sem onToggle nem onSubmitConect não rebenta ao clicar em desactivar', async () => {
    const { default: UnitList } = await import('../components/units/UnitList');
    render(<UnitList units={[quarto()]} operatorType="hotel" onEdit={vi.fn()} onDelete={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    /* sem onSubmitConect a linha do Conect nem aparece */
    expect(screen.queryByText('Não submetido')).not.toBeInTheDocument();
  });

  it('o botão de copiar o link do QR tem nome acessível traduzido', async () => {
    await renderPagina([mesa()], 'restaurant');
    fireEvent.click(within(cartao('Mesa 3')).getByRole('button', { name: 'Ver QR' }));
    const d = dialogo();
    await within(d).findByAltText('QR code');
    expect(within(d).getByRole('button', { name: 'Copiar link' })).toBeInTheDocument();
    for (const b of within(d).getAllByRole('button')) {
      expect((b.textContent || '').trim() || b.getAttribute('aria-label')).toBeTruthy();
    }
  });

  it('o nome acessível do botão de copiar segue o idioma', async () => {
    useUiStore.setState({ lang: 'en' });
    await renderPagina([mesa()], 'restaurant');
    fireEvent.click(within(cartao('Mesa 3', 'Edit')).getByRole('button', { name: 'View QR' }));
    const d = dialogo();
    await within(d).findByAltText('QR code');
    expect(within(d).getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
  });

  it('copiar o link mostra a confirmação e volta ao ícone de copiar', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await renderPagina([mesa()], 'restaurant');
    fireEvent.click(within(cartao('Mesa 3')).getByRole('button', { name: 'Ver QR' }));
    const d = dialogo();
    await within(d).findByAltText('QR code');
    const antes = within(d).getByRole('button', { name: 'Copiar link' }).innerHTML;
    fireEvent.click(within(d).getByRole('button', { name: 'Copiar link' }));
    await waitFor(() => expect(within(d).getByRole('button', { name: 'Copiar link' }).innerHTML).not.toBe(antes));
    await waitFor(() => expect(within(d).getByRole('button', { name: 'Copiar link' }).innerHTML).toBe(antes), { timeout: 3000 });
  });

  it('a dificuldade usa as variantes do Badge: Fácil sucesso, Moderado aviso, Difícil erro', async () => {
    const mk = (id, nome, difficulty) => tour({ id, name: nome, description: JSON.stringify({ difficulty }) });
    await renderPagina([mk('a', 'Tour A', 'Facil'), mk('b', 'Tour B', 'Moderado'), mk('c', 'Tour C', 'Dificil'), mk('d', 'Tour D', 'Extremo')]);
    expect(within(cartao('Tour A')).getByText('Fácil').className).toContain('--success');
    expect(within(cartao('Tour B')).getByText('Moderado').className).toContain('--warning');
    expect(within(cartao('Tour C')).getByText('Difícil').className).toContain('--error');
    /* dificuldade desconhecida: variante neutra, texto mantido */
    expect(within(cartao('Tour D')).getByText('Extremo').className).toContain('bg-n-100');
  });

  it('o estado do Conect e uma etiqueta (não um botão) e a ação e um botão do sistema', async () => {
    await renderPagina([tour(), tour({ id: 't2', name: 'Tour B', conect_status: 'published' })]);
    const c = cartao('Tour Pedra de Lume');
    expect(within(c).queryByRole('button', { name: 'Não submetido' })).not.toBeInTheDocument();
    expect(within(c).getByText('Não submetido').className).toContain('bg-n-100');
    expect(within(cartao('Tour B')).getByText('Publicado no Conect').className).toContain('--success');
    expect(within(c).getByRole('button', { name: 'Submeter ao Conect' }).className).toContain('h-8');
  });

  it('as unidades inactivas ficam esbatidas e as activas não', async () => {
    await renderPagina([quarto(), quarto({ id: 'h2', name: 'Quarto Parado', status: 'inactive' })], 'hotel');
    const classes = (nome) => {
      let el = cartao(nome);
      while (el && !el.className.includes('border-mare-card')) el = el.parentElement;
      return el.className;
    };
    expect(classes('Quarto Mar')).not.toContain('opacity-70');
    expect(classes('Quarto Parado')).toContain('opacity-70');
  });

  describe('estilo Maré', () => {
    it('o cabeçalho traz o eyebrow Operação', async () => {
      await renderPagina([tour()]);
      expect(document.querySelector('[data-eyebrow]')).toHaveTextContent('Operação');
    });

    it('os contadores são pílulas Maré com os mesmos números', async () => {
      await renderPagina([tour(), tour({ id: 't2', name: 'Tour Parado', status: 'inactive' })]);
      for (const [rotulo, n] of [['Total', '2'], ['Activos', '1'], ['Inactivos', '1']]) {
        const pilula = screen.getByText(rotulo).parentElement;
        expect(pilula.className).toContain('rounded-full');
        expect(pilula.className).toContain('border-mare-card');
        expect(pilula).toHaveTextContent(n);
      }
    });

    it('o lembrete de categoria usa a caixa interior Maré', async () => {
      await renderPagina([tour({ category_id: null })]);
      const aviso = screen.getByText(/sem categoria e\/ou coordenadas/).parentElement;
      expect(aviso.className).toContain('rounded-[14px]');
    });

    it.each(['activity', 'hotel'])('%s: o cartão da unidade usa as classes Maré', async (tipo) => {
      await renderPagina([TIPOS[tipo].unidade()], tipo);
      let el = cartao(TIPOS[tipo].nome);
      while (el && !el.className.includes('border-mare-card')) el = el.parentElement;
      expect(el).not.toBeNull();
      expect(el.className).toContain('rounded-[18px]');
      expect(el.className).toContain('bg-white');
    });

    it('o preço está em fonte mono com algarismos tabulares', async () => {
      await renderPagina([tour()]);
      const preco = within(cartao('Tour Pedra de Lume')).getByText(/€45/);
      expect(preco.className).toContain('font-mono');
      expect(preco.className).toContain('tabular-nums');
      cleanup();
      await renderPagina([quarto()], 'hotel');
      expect(within(cartao('Quarto Mar')).getByText('€80.00/noite').className).toContain('font-mono');
    });

    it('as etiquetas de estado são Badge (com o ponto da app)', async () => {
      await renderPagina([tour()]);
      const etiqueta = within(cartao('Tour Pedra de Lume')).getByText('Activo');
      expect(etiqueta.className).toContain('app:rounded-full');
      expect(etiqueta.querySelector('span[aria-hidden="true"]')).not.toBeNull();
    });

    it('os botões só de ícone têm 44 px no telemovel', async () => {
      await renderPagina([tour()]);
      const c = cartao('Tour Pedra de Lume');
      for (const nome of ['Desactivar', 'Editar', 'Eliminar']) {
        expect(within(c).getByRole('button', { name: nome }).className).toContain('min-h-11');
      }
    });
  });
});


/* Pagina de unidades em ingles: textos, rotulos dos valores gravados e formato do dinheiro. Em pt tudo igual. */
describe('Unidades em inglês', () => {
  /* nomes e textos que o operador escreveu: ficam como estao */
  const DADOS = ['Tour Pedra de Lume', 'Salt Crater Tour', 'Hotel Riu', 'Quarto Mar', 'Quarto com vista para o mar', 'Suzuki Jimny', 'Mesa 3', 'Quarto Parado'];

  beforeEach(() => {
    useUiStore.setState({ lang: 'en' });
    URL.createObjectURL = vi.fn(() => 'blob:qr-teste');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    cleanup();
    useUiStore.setState({ lang: 'pt' });
  });

  async function renderPagina(units, tipo) {
    defineOperador(tipo);
    carregaServicos({ units });
    render(<Units />);
    await waitFor(() => expect(listUnits).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('Total')).toBeInTheDocument());
  }

  const EN = {
    activity:   { titulo: 'Tours & Activities', novo: 'New Tour', subtitulo: '1 tour(s) available' },
    hotel:      { titulo: 'Rooms & Accommodation', novo: 'New Unit', subtitulo: '1 unit(s) registered' },
    rentacar:   { titulo: 'Fleet', novo: 'New Vehicle', subtitulo: '1 vehicle(s) registered' },
    restaurant: { titulo: 'Tables', novo: 'New Table', subtitulo: '1 table(s) registered' },
  };

  for (const [tipo, cfg] of Object.entries(EN)) {
    it(`${tipo}: título, subtítulo, botão, totais e botões do cartão em inglês, sem português`, async () => {
      await renderPagina([TIPOS[tipo].unidade()], tipo);
      expect(screen.getByRole('heading', { level: 1, name: cfg.titulo })).toBeInTheDocument();
      expect(screen.getByText(cfg.subtitulo)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: cfg.novo })).toBeInTheDocument();
      expect(screen.getAllByText('Active').length).toBeGreaterThanOrEqual(1);
      const c = cartao(TIPOS[tipo].nome, 'Edit');
      expect(within(c).getByRole('button', { name: 'Deactivate' })).toBeInTheDocument();
      expect(within(c).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
      expect(within(c).getByText('Not submitted')).toBeInTheDocument();
      expect(within(c).getByRole('button', { name: 'Submit to Conect' })).toBeInTheDocument();
      expect(portuguesNoEcra(DADOS)).toEqual([]);
      expect(chavesCruas(['units', 'unitForm', 'common'])).toEqual([]);
    });
  }

  it('o cartão do tour mostra dificuldade, tipo, limites, idade e preços em inglês', async () => {
    await renderPagina([tour()], 'activity');
    const c = cartao('Tour Pedra de Lume', 'Edit');
    expect(within(c).getByText('Easy')).toBeInTheDocument();
    expect(within(c).getByText('Group')).toBeInTheDocument();
    expect(within(c).getByText('Max 12 guests')).toBeInTheDocument();
    expect(within(c).getByText('6 years')).toBeInTheDocument();
    expect(within(c).getByText('Active')).toBeInTheDocument();
    expect(within(c).getByText('/adult')).toBeInTheDocument();
    expect(c.textContent).toContain('€25 child · €120 private');
  });

  it('o tour só com escalões mostra "From" e o vazio mostra o preço por definir', async () => {
    await renderPagina([
      tour({ id: 'a', name: 'Tour Escalões', base_price: 0, description: JSON.stringify({ price_tiers: [{ price: 80 }, { price: 140 }] }) }),
      tour({ id: 'b', name: 'Tour Sem Preço', base_price: 0, description: '{}' }),
    ], 'activity');
    expect(within(cartao('Tour Escalões', 'Edit')).getByText('From')).toBeInTheDocument();
    expect(cartao('Tour Escalões', 'Edit').textContent).toContain('€80');
    expect(within(cartao('Tour Sem Preço', 'Edit')).getByText('No price set')).toBeInTheDocument();
  });

  it('o preço do cartão usa o separador do inglês; em pt fica como sempre', async () => {
    await renderPagina([quarto({ base_price: 1234.5 })], 'hotel');
    expect(screen.getByText('€1,234.50/night')).toBeInTheDocument();
    expect(screen.getByText('Capacity 2')).toBeInTheDocument();
    cleanup();
    useUiStore.setState({ lang: 'pt' });
    await renderPagina([quarto({ base_price: 1234.5 })], 'hotel');
    await waitFor(() => expect(screen.getByText('€1234.50/noite')).toBeInTheDocument());
    expect(screen.getByText('Cap. 2')).toBeInTheDocument();
  });

  it('em alemão e neerlandês o preço usa os seus separadores', async () => {
    useUiStore.setState({ lang: 'de' });
    defineOperador('hotel');
    carregaServicos({ units: [quarto({ base_price: 1234.5 })] });
    render(<Units />);
    expect(await screen.findByText('€1.234,50/Nacht')).toBeInTheDocument();
    expect(screen.getByText('Gesamt')).toBeInTheDocument();
  });

  it('a categoria de uma unidade traduz o valor gravado e o que é desconhecido fica como está', async () => {
    await renderPagina([
      quarto({ id: 'h1', name: 'Quarto Mar', unit_type: 'Suite' }),
      quarto({ id: 'h2', name: 'Quarto Parado', unit_type: 'Apartamento' }),
      quarto({ id: 'h3', name: 'Quarto Livre', unit_type: 'Cabana do operador' }),
    ], 'hotel');
    expect(within(cartao('Quarto Mar', 'Edit')).getByText('Suite')).toBeInTheDocument();
    expect(within(cartao('Quarto Parado', 'Edit')).getByText('Apartment')).toBeInTheDocument();
    expect(within(cartao('Quarto Livre', 'Edit')).getByText('Cabana do operador')).toBeInTheDocument();
  });

  it('o tipo Outro (gravado pelos formulários) lê-se Other em inglês e Outro em pt', async () => {
    await renderPagina([quarto({ unit_type: 'Outro' }), tour({ unit_type: 'Outro' })], 'hotel');
    expect(within(cartao('Quarto Mar', 'Edit')).getByText('Other')).toBeInTheDocument();
    cleanup();
    await renderPagina([tour({ unit_type: 'Outro' })], 'activity');
    expect(within(cartao('Tour Pedra de Lume', 'Edit')).getByText('Other')).toBeInTheDocument();
    cleanup();
    useUiStore.setState({ lang: 'pt' });
    await renderPagina([tour({ unit_type: 'Outro' })], 'activity');
    expect(within(cartao('Tour Pedra de Lume')).getByText('Outro')).toBeInTheDocument();
  });

  it('as mesas mostram a zona gravada em inglês (Terraco passa a Terrace)', async () => {
    await renderPagina([
      mesa({ id: 'm1', name: 'Mesa 3', unit_type: 'Terraco' }),
      mesa({ id: 'm2', name: 'Mesa 4', unit_type: 'Esplanada' }),
    ], 'restaurant');
    expect(within(cartao('Mesa 3', 'Edit')).getByText('Terrace')).toBeInTheDocument();
    expect(within(cartao('Mesa 4', 'Edit')).getByText('Outdoor seating')).toBeInTheDocument();
  });

  it('o aviso de dados em falta, o modal do QR e a confirmação de eliminar em inglês', async () => {
    await renderPagina([tour({ category_id: null })], 'activity');
    expect(screen.getByText(/unit is missing a category and\/or coordinates/)).toBeInTheDocument();
    fireEvent.click(within(cartao('Tour Pedra de Lume', 'Edit')).getByRole('button', { name: 'Delete' }));
    expect(within(dialogo()).getByText('Delete the tour "Tour Pedra de Lume"? This cannot be undone. If it has bookings, deactivate it instead of deleting it.')).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
  });

  it('o modal do QR em inglês descarrega o código', async () => {
    await renderPagina([mesa()], 'restaurant');
    fireEvent.click(within(cartao('Mesa 3', 'Edit')).getByRole('button', { name: 'View QR' }));
    const d = dialogo();
    await within(d).findByAltText('QR code');
    expect(within(d).getByRole('button', { name: 'Download QR code' })).toBeInTheDocument();
    expect(portuguesNoEcra(DADOS)).toEqual([]);
  });

  it('em pt o cartão do tour e o aviso continuam como sempre', async () => {
    useUiStore.setState({ lang: 'pt' });
    await renderPagina([tour({ category_id: null })], 'activity');
    const c = cartao('Tour Pedra de Lume');
    ['Fácil', 'Grupo', 'Max 12 pax', '6 anos', 'Activo', '/adulto'].forEach((texto) => {
      expect(within(c).getByText(texto)).toBeInTheDocument();
    });
    expect(c.textContent).toContain('€25 criança · €120 privado');
    expect(screen.getByText(/unidade está sem categoria e\/ou coordenadas/)).toBeInTheDocument();
  });
});
