/* Ficha de um servico na pagina publica (/book/:slug/servico/:id): carrega o servico, mostra o
   "nao encontrado", muda o titulo do separador e aplica a cor da marca do operador.
   O modo widget tem o seu ficheiro (ServiceDetailWidget.test.jsx): fica guardado no modulo. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ServiceDetail from '../pages/ServiceDetail';
import { TONS } from '../utils/brandPalette';

/* O mapa (react-leaflet) nao corre em jsdom: fica uma caixa simples. Como o Leaflet, so le o centro
   quando o mapa nasce (mudar o centro depois nao o mexe). */
vi.mock('react-leaflet', async () => {
  const { useState } = await import('react');
  function MapContainer({ center, children }) {
    const [inicial] = useState(center);
    return <div data-testid="mapa" data-centro={inicial ? inicial.join(',') : ''}>{children}</div>;
  }
  return {
  MapContainer,
  TileLayer: () => null,
  Marker: ({ children }) => <div data-testid="marcador">{children}</div>,
  Popup: ({ children }) => <div>{children}</div>,
  };
});

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const raiz = () => document.documentElement;

const UNIDADE = {
  id: 'u1', name: 'Passeio de buggy', description: 'Descubra a ilha de buggy.', unit_type: 'tour', base_price: 45, capacity: 8,
  images: [], pricing_rules: [], created_at: '2020-01-01T00:00:00Z', status: 'active',
};
function operador(extra = {}) {
  return {
    id: 'op1', name: 'Sal Aventura', slug: 'demo', operator_type: 'activity', business_name: 'Sal Aventura', currency: 'EUR',
    /* PayPal e Vinti4 configurados: so assim a pagina os oferece (o servidor manda payment_methods) */
    cover_images: [], page_config: {}, payment_methods: { paypal: true, sisp: true }, ...extra,
  };
}

function resposta(corpo, ok = true) { return Promise.resolve({ ok, json: () => Promise.resolve(corpo) }); }

/* Rede falsa: a ficha, as avaliacoes e a sessao de viajante (sem sessao). */
function simularRede({ op = operador(), unit = UNIDADE, ficha } = {}) {
  global.fetch = vi.fn((url) => {
    const u = String(url);
    if (u.includes('/traveler-auth/session')) return resposta({}, false);
    if (u.endsWith('/units/u1/reviews')) return resposta({ data: [] });
    if (u.endsWith('/units/u1')) return resposta(ficha ?? { data: { unit, operator: op, related: [], recent_bookings: 0 } });
    return resposta({ data: [] });
  });
}

function montar() {
  return render(
    <MemoryRouter initialEntries={['/book/demo/servico/u1']} future={FUTURE}>
      <Routes><Route path="/book/:slug/servico/:id" element={<ServiceDetail />} /></Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('sd-lang', 'pt');
  Element.prototype.scrollTo = vi.fn();
  window.scrollTo = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  TONS.forEach((t) => raiz().style.removeProperty(`--brand-${t}-rgb`));
  vi.restoreAllMocks();
});

describe('ServiceDetail: ponto de encontro', () => {
  const comMeta = (meta, extra = {}) => ({ ...UNIDADE, description: JSON.stringify({ desc_pt: 'Passeio', ...meta }), ...extra });

  it('mostra_ponto_de_encontro_com_link_do_mapa', async () => {
    simularRede({ unit: comMeta({ meeting_point: 'Marina' }, { lat: 16.6, lng: -22.9 }) });
    montar();
    expect(await screen.findByRole('heading', { name: 'Ponto de encontro' })).toBeInTheDocument();
    expect(screen.getByText('Marina', { selector: 'p' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Abrir no Google Maps/ });
    expect(link).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=16.6,-22.9');
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.getByTestId('marcador')).toBeInTheDocument();
    /* a pagina de actividade nao tem a seccao generica (morada do operador sobre uma foto) */
    expect(screen.queryByText('Localização')).toBeNull();
  });

  it('so_texto_sem_link', async () => {
    simularRede({ unit: comMeta({ meeting_point: 'Hotel Riu' }) });
    montar();
    expect(await screen.findByRole('heading', { name: 'Ponto de encontro' })).toBeInTheDocument();
    expect(screen.getByText('Hotel Riu', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Abrir no Google Maps/ })).toBeNull();
    expect(screen.queryByTestId('mapa')).toBeNull();
    expect(screen.queryByText('Localização')).toBeNull();
  });

  it('so_coordenadas_sem_texto', async () => {
    simularRede({ unit: comMeta({}, { lat: 16.6, lng: -22.9 }) });
    montar();
    expect(await screen.findByRole('heading', { name: 'Ponto de encontro' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Abrir no Google Maps/ })).toBeInTheDocument();
  });

  it('sem_nada_nao_mostra_seccao', async () => {
    simularRede({ unit: comMeta({}) });
    montar();
    expect(await screen.findByText('Passeio de buggy', { selector: 'h1' })).toBeInTheDocument();
    expect(screen.queryByText('Ponto de encontro')).toBeNull();
  });

  it('paragens_a_zero_nao_ganham_mapa', async () => {
    simularRede({ unit: comMeta({ stops: [{ name: 'Murdeira', lat: 0, lng: 0 }, { name: 'Espargos', lat: 0, lng: 0 }] }) });
    montar();
    expect(await screen.findByText('Murdeira')).toBeInTheDocument();
    expect(screen.queryByTestId('mapa')).toBeNull();
  });

  it('so_paragens_em_cabo_verde_no_mapa', async () => {
    simularRede({ unit: comMeta({ stops: [{ name: 'Murdeira', lat: 0, lng: 0 }, { name: 'Shark Bay', lat: 16.6, lng: -22.9 }] }) });
    montar();
    expect((await screen.findAllByText('Shark Bay')).length).toBeGreaterThan(0);
    expect(screen.getByTestId('mapa')).toBeInTheDocument();
    expect(screen.getAllByTestId('marcador')).toHaveLength(1);
  });

  it('em_ingles', async () => {
    localStorage.setItem('sd-lang', 'en');
    simularRede({ unit: comMeta({ meeting_point: 'Marina' }, { lat: 16.6, lng: -22.9 }) });
    montar();
    expect(await screen.findByRole('heading', { name: 'Meeting point' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open in Google Maps/ })).toBeInTheDocument();
  });
});

describe('ServiceDetail: carregamento', () => {
  it('injecta_e_remove_jsonld', async () => {
    simularRede();
    const { unmount } = montar();
    await waitFor(() => expect(document.getElementById('sd-jsonld')).not.toBeNull());
    const j = JSON.parse(document.getElementById('sd-jsonld').textContent);
    expect(j).toMatchObject({ '@type': 'Product', name: 'Passeio de buggy', offers: { price: 45, priceCurrency: 'EUR' } });
    expect(j.url).toMatch(/\/book\/demo\/servico\/u1$/);
    expect(j).not.toHaveProperty('aggregateRating');
    unmount();
    expect(document.getElementById('sd-jsonld')).toBeNull();
  });

  it('jsonld_so_usa_a_classificacao_propria_da_experiencia', async () => {
    simularRede();
    const base = global.fetch;
    /* avaliacoes de fallback do operador: ha lista, mas a experiencia nao tem classificacao propria */
    global.fetch = vi.fn((url) => String(url).endsWith('/units/u1/reviews')
      ? resposta({ data: [{ id: 'r1', rating: 5, comment: 'Otimo', created_at: '2026-11-01', author_name: 'Ana' }], scope: 'operator', unit_rating: null })
      : base(url));
    const { unmount } = montar();
    await waitFor(() => expect(document.getElementById('sd-jsonld')).not.toBeNull());
    expect(JSON.parse(document.getElementById('sd-jsonld').textContent)).not.toHaveProperty('aggregateRating');
    unmount();
    global.fetch = vi.fn((url) => String(url).endsWith('/units/u1/reviews')
      ? resposta({ data: [], scope: 'unit', unit_rating: { avg: 4.6, count: 25 } })
      : base(url));
    montar();
    await waitFor(() => expect(document.getElementById('sd-jsonld')).not.toBeNull());
    expect(JSON.parse(document.getElementById('sd-jsonld').textContent).aggregateRating).toEqual({ '@type': 'AggregateRating', ratingValue: 4.6, reviewCount: 25 });
  });

  it('servico_inexistente_nao_deixa_jsonld', async () => {
    simularRede({ ficha: { data: null } });
    montar();
    expect(await screen.findByText('Serviço não encontrado')).toBeInTheDocument();
    expect(document.getElementById('sd-jsonld')).toBeNull();
  });

  it('pede o servico e as avaliacoes certos e mostra o nome do servico', async () => {
    simularRede();
    montar();
    expect((await screen.findAllByText('Passeio de buggy')).length).toBeGreaterThan(0);
    const urls = global.fetch.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.endsWith('/public/demo/units/u1'))).toBe(true);
    expect(urls.some((u) => u.endsWith('/public/demo/units/u1/reviews'))).toBe(true);
  });

  it('o titulo do separador e "servico — operador · SalDesk"', async () => {
    simularRede();
    montar();
    await waitFor(() => expect(document.title).toBe('Passeio de buggy — Sal Aventura · SalDesk'));
  });

  it('um servico que nao existe mostra "Serviço não encontrado"', async () => {
    simularRede({ ficha: { data: {} } });
    montar();
    expect(await screen.findByText('Serviço não encontrado')).toBeInTheDocument();
  });

  it('se o pedido falhar tambem mostra "Serviço não encontrado" (sem rebentar)', async () => {
    global.fetch = vi.fn((url) => String(url).includes('/traveler-auth/session') ? resposta({}, false) : Promise.reject(new Error('sem rede')));
    montar();
    expect(await screen.findByText('Serviço não encontrado')).toBeInTheDocument();
  });

  it('na versao inglesa o "nao encontrado" fica em ingles', async () => {
    localStorage.setItem('sd-lang', 'en');
    simularRede({ ficha: { data: {} } });
    montar();
    expect(await screen.findByText('Service not found')).toBeInTheDocument();
  });

  it('fora do modo widget a ficha tem barra de navegacao e rodape', async () => {
    simularRede();
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(document.querySelector('nav')).not.toBeNull();
    expect(document.querySelector('footer')).not.toBeNull();
  });
});

describe('ServiceDetail: cor da marca', () => {
  it('aplica a cor do operador e remove-a ao sair da pagina', async () => {
    simularRede({ op: operador({ brand_color: '#c2410c' }) });
    const { unmount } = montar();
    await waitFor(() => expect(raiz().style.getPropertyValue('--brand-700-rgb')).toBe('194 65 12'));
    unmount();
    expect(raiz().style.getPropertyValue('--brand-700-rgb')).toBe('');
  });

  it('sem cor definida nao mexe nas variaveis', async () => {
    simularRede({ op: operador({ brand_color: null }) });
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(raiz().style.getPropertyValue('--brand-700-rgb')).toBe('');
  });
});

describe('ServiceDetail: passar para um servico relacionado', () => {
  it('recomeca_a_pagina_com_os_dados_e_o_mapa_do_novo_servico', async () => {
    const meta = (mp) => JSON.stringify({ desc_pt: 'Passeio', meeting_point: mp });
    const u1 = { ...UNIDADE, description: meta('Marina'), lat: 16.6, lng: -22.9 };
    const u2 = { ...UNIDADE, id: 'u2', name: 'Mergulho na Baia', description: meta('Cais'), lat: 16.75, lng: -22.95, base_price: 60 };
    let soltarU2;
    global.fetch = vi.fn((url) => {
      const u = String(url);
      if (u.includes('/traveler-auth/session')) return resposta({}, false);
      if (u.endsWith('/reviews')) return resposta({ data: [] });
      if (u.endsWith('/units/u1')) {
        return resposta({ data: { unit: u1, operator: operador(), related: [{ id: 'u2', name: 'Mergulho na Baia', images: [], base_price: 60 }], recent_bookings: 0 } });
      }
      if (u.endsWith('/units/u2')) {
        return new Promise((ok) => { soltarU2 = () => ok({ ok: true, json: () => Promise.resolve({ data: { unit: u2, operator: operador(), related: [], recent_bookings: 0 } }) }); });
      }
      return resposta({ data: [] });
    });
    montar();
    expect((await screen.findByTestId('mapa')).dataset.centro).toBe('16.6,-22.9');
    fireEvent.click(screen.getByText('Mergulho na Baia'));
    /* enquanto o novo carrega, nao ficam no ar dados do servico antigo com o endereco do novo */
    await waitFor(() => expect(soltarU2).toBeTypeOf('function'));
    expect(document.getElementById('sd-jsonld')).toBeNull();
    soltarU2();
    expect(await screen.findByText('Mergulho na Baia', { selector: 'h1' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll('#sd-jsonld')).toHaveLength(1));
    const j = JSON.parse(document.getElementById('sd-jsonld').textContent);
    expect(j.name).toBe('Mergulho na Baia');
    expect(j.url).toMatch(/\/servico\/u2$/);
    expect(screen.getByTestId('mapa').dataset.centro).toBe('16.75,-22.95');
  });
});

/* "Reservar" na coluna de reserva da actividade segue para o checkout de sempre, mas ja nos dados
   do cliente: a data, a hora, as pessoas, o modo e o voucher vem da coluna, e o total da revisao e
   o do servidor (/quote). Os pagamentos online usam o total da reserva gravada. */
describe('ServiceDetail: reservar a partir da coluna', () => {
  /* 20 de novembro de 2026 ao meio-dia UTC: o calendario abre em novembro de 2026 */
  const AGORA = new Date('2026-11-20T12:00:00Z');
  const COTACAO = { lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 90 }], total: 90, before: null, error: null };
  const RESERVA = { id: 'res-1234567890', status: 'pending', total_price: 90 };
  const comMeta = (meta, extra = {}) => ({ ...UNIDADE, description: JSON.stringify({ desc_pt: 'Passeio', ...meta }), ...extra });

  /* Rede da pagina, da coluna (meses, horarios, cotacao) e do checkout (reserva, SISP, PayPal) */
  function redeDaReserva({ unit = UNIDADE, op = operador(), cotacao = () => COTACAO, horarios = [], reserva = RESERVA, recolhas = () => [] } = {}) {
    global.fetch = vi.fn((url) => {
      const u = String(url);
      const params = u.includes('?') ? new URLSearchParams(u.slice(u.indexOf('?') + 1)) : new URLSearchParams();
      if (u.includes('/traveler-auth/session')) return resposta({}, false);
      if (u.includes('/availability-month')) return resposta({ data: { month: params.get('month'), days: { '2026-11-27': true } } });
      if (u.includes('/slot-availability')) return resposta({ data: horarios });
      if (u.includes('/pickups')) return resposta({ data: recolhas(params) });
      if (u.includes('/quote')) return resposta({ data: cotacao(params) });
      if (u.endsWith('/public/demo/reservations')) return resposta({ data: reserva });
      if (u.includes('/payments/sisp/init')) return resposta({ data: { postUrl: 'https://sisp.teste/pagar', fields: { campo: '1' } } });
      if (u.includes('/payments/paypal/client-id')) return resposta({ data: { client_id: 'cliente-teste' } });
      if (u.includes('/payments/paypal/create-intent')) return resposta({ data: { order_id: 'ordem-1' } });
      if (u.endsWith('/units/u1/reviews')) return resposta({ data: [] });
      if (u.endsWith('/units/u1')) return resposta({ data: { unit, operator: op, related: [], recent_bookings: 0 } });
      return resposta({ data: [] });
    });
  }
  const pedidos = (parte) => global.fetch.mock.calls.filter(([u]) => String(u).includes(parte));
  const corpoDe = (parte) => JSON.parse(pedidos(parte).pop()[1].body);

  /* Escolhe o dia 27 na coluna (com mais uma crianca e um voucher, se pedidos) e carrega em Reservar */
  async function reservarNaColuna({ criancas = 0, voucher, esperar } = {}) {
    const coluna = await screen.findByTestId('coluna-reserva');
    for (let i = 0; i < criancas; i += 1) fireEvent.click(within(coluna).getByRole('button', { name: 'Mais crianças' }));
    await waitFor(() => expect(coluna.querySelector('[data-dia="2026-11-27"]')).not.toHaveAttribute('aria-disabled'));
    fireEvent.click(coluna.querySelector('[data-dia="2026-11-27"]'));
    if (voucher) {
      fireEvent.change(within(coluna).getByPlaceholderText('Código de desconto'), { target: { value: voucher } });
      fireEvent.click(within(coluna).getByRole('button', { name: 'Aplicar' }));
    }
    if (esperar) expect(await within(coluna).findByText(esperar)).toBeInTheDocument();
    const reservar = within(coluna).getByRole('button', { name: /Reservar|Book|Reserve/ });
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);
  }

  /* Passo 2 (dados do cliente) e passagem a revisao e pagamento */
  async function preencherDadosESeguir() {
    fireEvent.change(await screen.findByPlaceholderText('João Silva'), { target: { value: 'Ana Lima' } });
    fireEvent.change(screen.getByPlaceholderText('joao@email.com'), { target: { value: 'ana@exemplo.cv' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(await screen.findByText('Resumo e pagamento')).toBeInTheDocument();
  }
  const modal = () => document.querySelector('.fixed.inset-0.z-50');
  const aceitarPolitica = () => fireEvent.click(screen.getByLabelText('Li e aceito a política de cancelamento acima.'));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AGORA);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete window.paypal;
  });

  it('reservar_abre_nos_dados_do_cliente', async () => {
    redeDaReserva({ unit: comMeta({ languages: ['Português', 'English'] }) });
    montar();
    const coluna = await screen.findByTestId('coluna-reserva');
    fireEvent.change(within(coluna).getByRole('combobox'), { target: { value: 'English' } });
    await reservarNaColuna({ criancas: 1 });
    expect(await screen.findByText('Passo 2 de 3')).toBeInTheDocument();
    expect(screen.getByText('Dados de contacto')).toBeInTheDocument();
    /* o passo 1 (data, horario e grupo) nao aparece: isso ja foi escolhido na coluna */
    expect(screen.queryByText('Data, horário e grupo')).toBeNull();
    expect(screen.queryByDisplayValue('2026-11-27')).toBeNull();
    /* "Anterior" no passo 2 fecha o modal e volta a coluna */
    fireEvent.click(screen.getByRole('button', { name: /Anterior/ }));
    expect(screen.queryByText('Passo 2 de 3')).toBeNull();
    expect(screen.queryByText('Dados de contacto')).toBeNull();
    /* reservar outra vez volta a abrir nos dados do cliente, com a seleccao na revisao */
    fireEvent.click(within(coluna).getByRole('button', { name: /Reservar/ }));
    expect(await screen.findByText('Passo 2 de 3')).toBeInTheDocument();
    await preencherDadosESeguir();
    expect(within(modal()).getByText('2026-11-27')).toBeInTheDocument();
    expect(within(modal()).getByText('2 adultos + 1 criança')).toBeInTheDocument();
    expect(within(modal()).getByText('English')).toBeInTheDocument();
  });

  it('voucher_da_coluna_vai_na_reserva', async () => {
    const COM_DESCONTO = {
      lines: [
        { type: 'tour', description: 'Adultos', quantity: 2, total: 90 },
        { type: 'children', description: 'Crianças', quantity: 1, total: 20 },
        { type: 'discount', source: 'voucher', description: 'Código VERAO', quantity: 1, total: -11 },
      ],
      total: 99, before: 110, error: null,
    };
    redeDaReserva({
      unit: comMeta({ time_slots: [{ time: '09:00' }] }),
      horarios: [{ time: '09:00', capacity: 10, remaining: 10, privateAvailable: true }],
      cotacao: (p) => (p.get('voucher') === 'VERAO' ? COM_DESCONTO : { ...COTACAO, total: 110 }),
      reserva: { ...RESERVA, total_price: 99 },
    });
    montar();
    await reservarNaColuna({ criancas: 1, voucher: ' verao ', esperar: 'Código VERAO' });
    expect(await screen.findByText('Passo 2 de 3')).toBeInTheDocument();
    await preencherDadosESeguir();
    /* a revisao mostra as linhas e o total da cotacao do servidor (com CVE, exigencia SISP) */
    expect(within(modal()).getByText('Código VERAO')).toBeInTheDocument();
    expect(within(modal()).getByText('-€11')).toBeInTheDocument();
    expect(within(modal()).getByText('Crianças × 1')).toBeInTheDocument();
    expect(within(modal()).getByText(/^€99 \(≈ /)).toBeInTheDocument();
    expect(within(modal()).getByText('09:00')).toBeInTheDocument();
    /* o voucher ja foi aplicado na coluna: o modal nao tem o seu campo */
    expect(screen.queryByText('Código de desconto (opcional)')).toBeNull();
    aceitarPolitica();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ }));
    expect(await screen.findByText('Tour reservado!')).toBeInTheDocument();
    const corpo = corpoDe('/public/demo/reservations');
    expect(corpo).toMatchObject({
      unit_id: 'u1', check_in: '2026-11-27', check_out: '2026-11-27', adults: 2, children: 1, guests: 3,
      tour_time: '09:00', voucher_code: 'VERAO', payment_method: 'cash', customer_name: 'Ana Lima', customer_email: 'ana@exemplo.cv',
    });
    expect(corpo).not.toHaveProperty('booking_mode');
  });

  it('opcao_veiculos_e_idioma_vao_na_reserva_e_codigo_vencido_pela_oferta_nao', async () => {
    const OPCOES = [
      { id: 'op2h', name_pt: '2 horas', type: 'per_person', price: 40 },
      { id: 'opbg', name_pt: 'Buggy 2 lugares', type: 'per_vehicle', price: 30, seats: 2 },
    ];
    const COM_OFERTA = {
      lines: [
        { type: 'vehicles', description: 'Buggy 2 lugares', quantity: 1, total: 30 },
        { type: 'language', description: 'Suplemento de idioma (ES)', quantity: 1, total: 20 },
        { type: 'discount', source: 'offer', description: 'Oferta especial (-25%)', quantity: 1, total: -12.5 },
      ],
      total: 37.5, before: 50, error: null, voucher_ignored: true,
    };
    redeDaReserva({
      unit: comMeta({ options: OPCOES, languages: ['PT', 'ES'], language_surcharges: { ES: 20 }, offers: [{ percent: 25, from: '2026-11-01', to: '2026-11-30' }] }, { base_price: 30 }),
      cotacao: (p) => (p.get('option') === 'opbg' && p.get('glang') === 'ES' && p.get('date') ? COM_OFERTA : COTACAO),
      reserva: { ...RESERVA, total_price: 37.5 },
    });
    montar();
    const coluna = await screen.findByTestId('coluna-reserva');
    fireEvent.click(within(coluna).getByRole('button', { name: /Buggy 2 lugares/ }));
    fireEvent.change(within(coluna).getByRole('combobox'), { target: { value: 'ES' } });
    await reservarNaColuna({ voucher: 'verao', esperar: 'Já existe uma oferta melhor; o código não foi aplicado' });
    await preencherDadosESeguir();
    expect(within(modal()).getByText('Buggy 2 lugares × 1')).toBeInTheDocument();
    expect(within(modal()).getByText('Suplemento de idioma (Español)')).toBeInTheDocument();
    expect(within(modal()).getByText('Oferta especial (-25%)')).toBeInTheDocument();
    aceitarPolitica();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ }));
    expect(await screen.findByText('Tour reservado!')).toBeInTheDocument();
    const corpo = corpoDe('/public/demo/reservations');
    expect(corpo).toMatchObject({ option_id: 'opbg', vehicles: 1, guide_language: 'ES', adults: 2, children: 0, guests: 2 });
    expect(corpo).not.toHaveProperty('voucher_code');
    expect(corpo).not.toHaveProperty('booking_mode');
  });

  it('barra_do_telemovel_mostra_a_opcao_mais_barata', async () => {
    /* base_price antigo (45) diferente da opcao mais barata (30): as opcoes substituem a tabela */
    redeDaReserva({ unit: comMeta({ options: [
      { id: 'op2h', name_pt: '2 horas', type: 'per_person', price: 40 },
      { id: 'opbg', name_pt: 'Buggy 2 lugares', type: 'per_vehicle', price: 30, seats: 2 },
    ] }, { base_price: 45 }) });
    montar();
    const barra = await screen.findByTestId('barra-reserva-movel');
    expect(barra).toHaveTextContent('Desde');
    expect(within(barra).getByText('€30')).toBeInTheDocument();
    expect(within(barra).queryByText('€45')).toBeNull();
    const coluna = await screen.findByTestId('coluna-reserva');
    expect(within(coluna).getByText(/^Desde/)).toHaveTextContent('Desde €30 por veículo (2 lugares)');
  });

  it('voucher_recusado_nao_vai_na_reserva', async () => {
    redeDaReserva({
      unit: comMeta({ price_private: 300 }),
      cotacao: (p) => (p.get('voucher')
        ? { ...COTACAO, error: { code: 'INVALID_VOUCHER', message_pt: 'Código expirado', message_en: 'Invalid code' } }
        : p.get('mode') === 'private'
          ? { lines: [{ type: 'tour', description: 'Tour privado', quantity: 2, total: 300 }], total: 300, before: null, error: null }
          : COTACAO),
    });
    montar();
    const coluna = await screen.findByTestId('coluna-reserva');
    fireEvent.click(within(coluna).getByRole('button', { name: 'Privado / grupo' }));
    await reservarNaColuna({ voucher: 'velho', esperar: 'Código expirado' });
    await preencherDadosESeguir();
    aceitarPolitica();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ }));
    expect(await screen.findByText('Tour reservado!')).toBeInTheDocument();
    const corpo = corpoDe('/public/demo/reservations');
    expect(corpo).not.toHaveProperty('voucher_code');
    expect(corpo).toMatchObject({ booking_mode: 'private', adults: 2, children: 0, guests: 2 });
    expect(corpo).not.toHaveProperty('tour_time');
  });

  it('sisp_e_paypal_usam_o_total_da_reserva', async () => {
    /* o servidor gravou 80 (a pagina mostrou 90): o pagamento segue o total da reserva gravada */
    const submeter = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    redeDaReserva({ reserva: { ...RESERVA, total_price: 80 } });
    montar();
    await reservarNaColuna();
    await preencherDadosESeguir();
    fireEvent.click(screen.getByText('Cartão cabo-verdiano (Vinti4)'));
    aceitarPolitica();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ }));
    await waitFor(() => expect(pedidos('/payments/sisp/init')).toHaveLength(1));
    /* 80 EUR em escudos ao cambio da pagina (110.265) */
    expect(corpoDe('/payments/sisp/init')).toEqual({ reservation_id: 'res-1234567890', amount: Math.round(80 * 110.265) });
    await waitFor(() => expect(submeter).toHaveBeenCalledTimes(1));

    cleanup();
    let configuracao = null;
    window.paypal = { Buttons: vi.fn((cfg) => { configuracao = cfg; return { render: vi.fn() }; }) };
    redeDaReserva({ reserva: { ...RESERVA, total_price: 80 } });
    montar();
    await reservarNaColuna();
    await preencherDadosESeguir();
    fireEvent.click(screen.getByText('Cartão internacional (PayPal)'));
    await waitFor(() => expect(pedidos('/public/demo/reservations')).toHaveLength(1));
    aceitarPolitica();
    await waitFor(() => expect(configuracao).not.toBeNull());
    await configuracao.createOrder();
    expect(corpoDe('/payments/paypal/create-intent')).toEqual({ reservation_id: 'res-1234567890', amount: 80, currency: 'EUR' });
  });

  it('mostra o aviso dos 30 minutos ao escolher PayPal', async () => {
    redeDaReserva();
    montar();
    await reservarNaColuna();
    await preencherDadosESeguir();
    expect(screen.queryByText('Guardamos o seu lugar durante 30 minutos enquanto paga.')).toBeNull();
    fireEvent.click(screen.getByText('Cartão internacional (PayPal)'));
    expect(screen.getByText('Guardamos o seu lugar durante 30 minutos enquanto paga.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cartão cabo-verdiano (Vinti4)'));
    expect(screen.getByText('Guardamos o seu lugar durante 30 minutos enquanto paga.')).toBeInTheDocument();
  });

  it('não mostra o aviso para pagar no local', async () => {
    redeDaReserva();
    montar();
    await reservarNaColuna();
    await preencherDadosESeguir();
    expect(screen.queryByText(/Guardamos o seu lugar/)).toBeNull();
    fireEvent.click(screen.getByText('Pagar presencialmente'));
    expect(screen.queryByText(/Guardamos o seu lugar/)).toBeNull();
  });

  it('voltar do passo 3 e regressar cria nova reserva PayPal', async () => {
    redeDaReserva();
    montar();
    await reservarNaColuna();
    await preencherDadosESeguir();
    fireEvent.click(screen.getByText('Cartão internacional (PayPal)'));
    await waitFor(() => expect(pedidos('/public/demo/reservations')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /Anterior/ }));
    expect(await screen.findByText('Passo 2 de 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(await screen.findByText('Resumo e pagamento')).toBeInTheDocument();
    await waitFor(() => expect(pedidos('/public/demo/reservations')).toHaveLength(2));
  });

  /* Troca a resposta de um endpoint pela dada (ok false = erro HTTP); o resto segue a rede da reserva */
  function sobrepor(parte, corpo, ok = false) {
    const base = global.fetch;
    global.fetch = vi.fn((u, o) => (String(u).includes(parte) ? resposta(corpo, ok) : base(u, o)));
  }
  const HOLD = { error: 'Este lugar já não está disponível. Não foi feita nenhuma cobrança.', error_en: 'This place is no longer available. You have not been charged.', code: 'HOLD_EXPIRED' };

  /* Vai ate ao passo 3 com PayPal escolhido e a politica aceite; devolve a configuracao dos botoes */
  async function chegarAoPayPal(en = false) {
    let configuracao = null;
    window.paypal = { Buttons: vi.fn((cfg) => { configuracao = cfg; return { render: vi.fn() }; }) };
    montar();
    await reservarNaColuna();
    if (en) {
      fireEvent.change(await screen.findByPlaceholderText('John Smith'), { target: { value: 'Ana Lima' } });
      fireEvent.change(screen.getByPlaceholderText('joao@email.com'), { target: { value: 'ana@exemplo.cv' } });
      fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
      expect(await screen.findByText('Review & payment')).toBeInTheDocument();
      fireEvent.click(screen.getByText('International card (PayPal)'));
      fireEvent.click(screen.getByLabelText('I have read and accept the cancellation policy above.'));
    } else {
      await preencherDadosESeguir();
      fireEvent.click(screen.getByText('Cartão internacional (PayPal)'));
      aceitarPolitica();
    }
    await waitFor(() => expect(configuracao).not.toBeNull());
    return configuracao;
  }

  it('PayPal: a mensagem do servidor fica no ecra e o onError do SDK nao a substitui', async () => {
    redeDaReserva();
    sobrepor('/payments/paypal/create-intent', HOLD);
    const cfg = await chegarAoPayPal();
    const erro = await cfg.createOrder().catch((e) => e);
    expect(await screen.findByText(HOLD.error)).toBeInTheDocument();
    cfg.onError(erro);
    expect(screen.getByText(HOLD.error)).toBeInTheDocument();
    expect(screen.queryByText('Erro no PayPal. Tente novamente.')).toBeNull();
  });

  it('PayPal: em ingles mostra o error_en do servidor', async () => {
    localStorage.setItem('sd-lang', 'en');
    redeDaReserva();
    sobrepor('/payments/paypal/create-intent', HOLD);
    const cfg = await chegarAoPayPal(true);
    const erro = await cfg.createOrder().catch((e) => e);
    cfg.onError(erro);
    expect(await screen.findByText(HOLD.error_en)).toBeInTheDocument();
    expect(screen.queryByText('PayPal error. Please try again.')).toBeNull();
  });

  it('PayPal: confirmar com PAID_AFTER_EXPIRY mostra a mensagem do servidor', async () => {
    redeDaReserva();
    sobrepor('/payments/paypal/confirm', { error: 'Pagamento recebido mas o lugar já foi ocupado.', error_en: 'Payment received but the place was taken.', code: 'PAID_AFTER_EXPIRY' });
    const cfg = await chegarAoPayPal();
    await cfg.onApprove({ orderID: 'ordem-1' });
    expect(await screen.findByText('Pagamento recebido mas o lugar já foi ocupado.')).toBeInTheDocument();
  });

  it('SISP: em ingles o 409 mostra o error_en', async () => {
    localStorage.setItem('sd-lang', 'en');
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
    redeDaReserva();
    sobrepor('/payments/sisp/init', HOLD);
    montar();
    await reservarNaColuna();
    fireEvent.change(await screen.findByPlaceholderText('John Smith'), { target: { value: 'Ana Lima' } });
    fireEvent.change(screen.getByPlaceholderText('joao@email.com'), { target: { value: 'ana@exemplo.cv' } });
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    expect(await screen.findByText('Review & payment')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cape Verdean card (Vinti4)'));
    fireEvent.click(screen.getByLabelText('I have read and accept the cancellation policy above.'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm booking/ }));
    expect(await screen.findByText(HOLD.error_en)).toBeInTheDocument();
  });

  it('voltar com a reserva PayPal ainda a caminho descarta o resultado e cria nova reserva', async () => {
    redeDaReserva();
    const base = global.fetch;
    let largar;
    let primeira = true;
    global.fetch = vi.fn((u, o) => {
      if (String(u).endsWith('/public/demo/reservations') && primeira) {
        primeira = false;
        return new Promise((res) => { largar = () => res({ ok: true, json: () => Promise.resolve({ data: RESERVA }) }); });
      }
      return base(u, o);
    });
    montar();
    await reservarNaColuna();
    await preencherDadosESeguir();
    fireEvent.click(screen.getByText('Cartão internacional (PayPal)'));
    await waitFor(() => expect(pedidos('/public/demo/reservations')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: /Anterior/ }));
    expect(await screen.findByText('Passo 2 de 3')).toBeInTheDocument();
    largar();
    await new Promise((r) => setTimeout(r, 20));
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(await screen.findByText('Resumo e pagamento')).toBeInTheDocument();
    await waitFor(() => expect(pedidos('/public/demo/reservations')).toHaveLength(2));
  });

  it('hotel: voucher aplicado no passo do pagamento com PayPal volta a publicar a reserva com o voucher', async () => {
    redeDaReserva({ op: operador({ operator_type: 'hotel' }) });
    const base = global.fetch;
    global.fetch = vi.fn((u, o) => {
      const s = String(u);
      if (s.includes('/public/demo/availability?')) return resposta({ data: { disponivel: true } });
      if (s.includes('/vouchers/validate')) return resposta({ data: { valid: true, discount: 9 } });
      return base(u, o);
    });
    montar();
    await screen.findByText('Passeio de buggy', { selector: 'h1' });
    fireEvent.click(screen.getAllByRole('button', { name: /Reservar agora/ })[0]);
    expect(await screen.findByText('Passo 1 de 3')).toBeInTheDocument();
    const [entrada, saida] = modal().querySelectorAll('input[type="date"]');
    fireEvent.change(entrada, { target: { value: '2026-11-27' } });
    fireEvent.change(saida, { target: { value: '2026-11-29' } });
    expect(await within(modal()).findByText('Disponível', {}, { timeout: 3000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    await preencherDadosESeguir();
    fireEvent.click(screen.getByText('Cartão internacional (PayPal)'));
    await waitFor(() => expect(pedidos('/public/demo/reservations')).toHaveLength(1));
    expect(corpoDe('/public/demo/reservations')).not.toHaveProperty('voucher_code');

    /* O lugar ja esta retido com o total antigo: o voucher obriga a publicar de novo */
    fireEvent.change(screen.getByPlaceholderText('Ex: VERAO2025'), { target: { value: 'VERAO' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(await screen.findByText('Desconto aplicado: -€9.00')).toBeInTheDocument();
    await waitFor(() => expect(pedidos('/public/demo/reservations')).toHaveLength(2));
    expect(corpoDe('/public/demo/reservations')).toMatchObject({ voucher_code: 'VERAO', payment_method: 'paypal' });
  });

  /* Hotel: abre o modal, escolhe 27 a 29 e espera a disponibilidade */
  async function abrirHotelComDatas(cotacao) {
    redeDaReserva({ op: operador({ operator_type: 'hotel' }), cotacao });
    const base = global.fetch;
    global.fetch = vi.fn((u, o) => {
      if (String(u).includes('/public/demo/availability?')) return resposta({ data: { disponivel: true } });
      return base(u, o);
    });
    montar();
    await screen.findByText('Passeio de buggy', { selector: 'h1' });
    fireEvent.click(screen.getAllByRole('button', { name: /Reservar agora/ })[0]);
    expect(await screen.findByText('Passo 1 de 3')).toBeInTheDocument();
    const [entrada, saida] = modal().querySelectorAll('input[type="date"]');
    fireEvent.change(entrada, { target: { value: '2026-11-27' } });
    fireEvent.change(saida, { target: { value: '2026-11-29' } });
    expect(await within(modal()).findByText('Disponível', {}, { timeout: 3000 })).toBeInTheDocument();
  }

  it('hotel: o total do resumo vem da cotacao do servidor (regras de preco e desconto), nao de noites x preco base', async () => {
    /* preco base 45 x 2 noites daria 90; o servidor cobra 260 com as regras de preco */
    await abrirHotelComDatas(() => ({ lines: [{ type: 'nights', description: 'Noites', quantity: 2, total: 260 }], total: 260, before: null, dias: 2, error: null }));
    const pedido = String(pedidos('/quote-stay').pop()[0]);
    expect(pedido).toContain('/public/demo/units/u1/quote-stay?');
    expect(pedido).toContain('check_in=2026-11-27');
    expect(pedido).toContain('check_out=2026-11-29');
    const continuar = screen.getByRole('button', { name: /Continuar/ });
    await waitFor(() => expect(continuar).toBeEnabled());
    fireEvent.click(continuar);
    await preencherDadosESeguir();
    const resumo = modal();
    expect(within(resumo).getByText(/260/)).toBeInTheDocument();
    expect(within(resumo).queryByText(/€\s?90[.,]00/)).toBeNull();
  });

  it('hotel: estadia recusada pelo servidor mostra o motivo e nao deixa continuar', async () => {
    await abrirHotelComDatas(() => ({
      lines: [], total: 0, before: null, dias: 0,
      error: { code: 'STAY_TOO_LONG', message_pt: 'Uma reserva online tem no máximo 30 noites. Para mais tempo, contacte o operador.', message_en: 'x' },
    }));
    expect(await within(modal()).findByText(/no máximo 30 noites/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continuar/ })).toBeDisabled();
  });

  it('reservas fechadas (subscricao inactiva): a actividade mostra o aviso com o contacto e nao tem botao de reservar', async () => {
    redeDaReserva({ op: operador({ booking_open: false, email: 'geral@salaventura.cv', phone: '+238 999 0000' }) });
    montar();
    await screen.findByText('Passeio de buggy', { selector: 'h1' });
    const avisos = await screen.findAllByTestId('reservas-fechadas');
    expect(avisos.length).toBeGreaterThan(0);
    expect(screen.getAllByText('Reservas online temporariamente indisponíveis.').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'geral@salaventura.cv' })).toHaveAttribute('href', 'mailto:geral@salaventura.cv');
    const coluna = screen.queryByTestId('coluna-reserva');
    if (coluna) expect(within(coluna).queryByRole('button', { name: /^Reservar/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Reservar agora/ })).toBeNull();
  });

  it('reservas fechadas (subscricao inactiva): o hotel nao abre o modal de reserva', async () => {
    redeDaReserva({ op: operador({ operator_type: 'hotel', booking_open: false }) });
    montar();
    await screen.findByText('Passeio de buggy', { selector: 'h1' });
    expect((await screen.findAllByTestId('reservas-fechadas')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Reservar agora/ })).toBeNull();
    expect(screen.queryByText(/Passo \d de 3/)).toBeNull();
  });

  it('rent-a-car: a carta de conducao, o pais emissor e a idade chegam ao operador nas notas da reserva', async () => {
    redeDaReserva({ op: operador({ operator_type: 'rentacar' }), unit: { ...UNIDADE, name: 'Suzuki Jimny', unit_type: 'SUV' } });
    montar();
    await screen.findByText('Suzuki Jimny', { selector: 'h1' });
    fireEvent.click(screen.getAllByRole('button', { name: /Reservar agora/ })[0]);
    expect(await screen.findByText('Passo 1 de 3')).toBeInTheDocument();
    const [levantamento, devolucao] = modal().querySelectorAll('input[type="date"]');
    fireEvent.change(levantamento, { target: { value: '2026-11-27' } });
    fireEvent.change(devolucao, { target: { value: '2026-11-29' } });
    const local = modal().querySelector('select');
    fireEvent.change(local, { target: { value: local.querySelectorAll('option')[1].value } });
    const continuar = screen.getByRole('button', { name: /Continuar/ });
    await waitFor(() => expect(continuar).toBeEnabled());
    fireEvent.click(continuar);
    fireEvent.change(await screen.findByPlaceholderText('João Silva'), { target: { value: 'Ana Lima' } });
    fireEvent.change(screen.getByPlaceholderText('joao@email.com'), { target: { value: 'ana@exemplo.cv' } });
    fireEvent.change(screen.getByPlaceholderText('PT-123456'), { target: { value: ' AB-998877 ' } });
    fireEvent.change(screen.getAllByPlaceholderText('Portugal')[1], { target: { value: 'Cabo Verde' } });
    fireEvent.change(screen.getByPlaceholderText('28'), { target: { value: '34' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(await screen.findByText('Passo 3 de 3')).toBeInTheDocument();
    aceitarPolitica();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ }));
    await waitFor(() => expect(pedidos('/public/demo/reservations')).toHaveLength(1));
    const { notes } = corpoDe('/public/demo/reservations');
    expect(notes).toContain('Carta de condução: AB-998877 (Cabo Verde)');
    expect(notes).toContain('Idade do condutor: 34');
  });

  it('hotel: os hospedes nao passam da lotacao do quarto', async () => {
    redeDaReserva({ op: operador({ operator_type: 'hotel' }), unit: { ...UNIDADE, capacity: 2 } });
    montar();
    await screen.findByText('Passeio de buggy', { selector: 'h1' });
    fireEvent.click(screen.getAllByRole('button', { name: /Reservar agora/ })[0]);
    expect(await screen.findByText('Passo 1 de 3')).toBeInTheDocument();
    expect(within(modal()).getByText('Adultos (1-2)')).toBeInTheDocument();
    expect(within(modal()).getByText('Crianças (0-0)')).toBeInTheDocument();
  });

  it('hotel sem lotacao definida mantem 10 adultos e 5 criancas', async () => {
    redeDaReserva({ op: operador({ operator_type: 'hotel' }), unit: { ...UNIDADE, capacity: null } });
    montar();
    await screen.findByText('Passeio de buggy', { selector: 'h1' });
    fireEvent.click(screen.getAllByRole('button', { name: /Reservar agora/ })[0]);
    expect(await screen.findByText('Passo 1 de 3')).toBeInTheDocument();
    expect(within(modal()).getByText('Adultos (1-10)')).toBeInTheDocument();
    expect(within(modal()).getByText('Crianças (0-5)')).toBeInTheDocument();
  });

  /* Tarefa 13: local de recolha escolhido na coluna */
  describe('local de recolha', () => {
    const MORABEZA = { pickup_point_id: 'p1', name: 'Hotel Morabeza', address: null, pickup_time: '08:30', price: 5, quota: 4, remaining: 4, price_basis: 'person' };
    const PONTAO = { ...MORABEZA, pickup_point_id: 'p2', name: 'Pontão', pickup_time: '08:45', price: 0, quota: null, remaining: null };
    const COM_RECOLHA = { ...COTACAO, lines: [...COTACAO.lines, { type: 'pickup', description: 'Hotel Morabeza', quantity: 2, total: 10 }], total: 100 };
    const GRAVADA = { ...RESERVA, total_price: 100, pickup_point_id: 'p1', pickup_name: 'Hotel Morabeza', pickup_time: '08:25:00', pickup_total: 10 };
    const cotacao = (p) => (p.get('pickup') === 'p1' ? COM_RECOLHA : { ...COTACAO, error: p.get('pickup') ? null : { code: 'PICKUP_REQUIRED', message_pt: 'x', message_en: 'x' } });
    const HORARIO = [{ time: '09:00', capacity: 10, remaining: 10, privateAvailable: true }];
    const rede = (extra = {}) => redeDaReserva({
      unit: comMeta({ time_slots: [{ time: '09:00' }] }), horarios: HORARIO, recolhas: () => [MORABEZA, PONTAO], cotacao, reserva: GRAVADA, ...extra,
    });
    /* POST recusado com este codigo enquanto `ligado` */
    function recusar(corpo) {
      const base = global.fetch;
      const estado = { ligado: true };
      global.fetch = vi.fn((u, o) => (estado.ligado && String(u).endsWith('/public/demo/reservations') ? resposta(corpo, false) : base(u, o)));
      return estado;
    }
    const coluna = () => screen.getByTestId('coluna-reserva');
    const opcao = (nome) => within(coluna()).findByRole('radio', { name: new RegExp(nome) });
    async function escolherEReservar(nome = 'Morabeza') {
      const c = await screen.findByTestId('coluna-reserva');
      await waitFor(() => expect(c.querySelector('[data-dia="2026-11-27"]')).not.toHaveAttribute('aria-disabled'));
      fireEvent.click(c.querySelector('[data-dia="2026-11-27"]'));
      fireEvent.click(await opcao(nome));
      await carregarEmReservar();
    }
    async function carregarEmReservar() {
      const b = within(coluna()).getByRole('button', { name: /^(Reservar|Book)$/ });
      await waitFor(() => expect(b).toBeEnabled());
      fireEvent.click(b);
    }
    const confirmar = () => { aceitarPolitica(); fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ })); };

    it('revisao com local, hora e linha; o POST leva pickup_point_id; o fim mostra o que a resposta diz', async () => {
      rede();
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      expect(within(modal()).getByText('Local de recolha')).toBeInTheDocument();
      expect(within(modal()).getByText('Hotel Morabeza, às 08:30')).toBeInTheDocument();
      expect(within(modal()).getByText('Recolha × 2')).toBeInTheDocument();
      expect(within(modal()).getByText('€10')).toBeInTheDocument();
      expect(within(modal()).getByText(/^€100 \(≈ /)).toBeInTheDocument();
      confirmar();
      expect(await screen.findByText('Tour reservado!')).toBeInTheDocument();
      expect(corpoDe('/public/demo/reservations')).toMatchObject({ pickup_point_id: 'p1', tour_time: '09:00' });
      /* a hora e a da resposta (08:25), nao a da coluna */
      expect(within(modal()).getByText('Hotel Morabeza, às 08:25')).toBeInTheDocument();
    });

    it('sem locais, o corpo da reserva e a revisao ficam como antes', async () => {
      rede({ recolhas: () => [], cotacao: () => COTACAO, reserva: RESERVA });
      montar();
      await reservarNaColuna();
      await preencherDadosESeguir();
      expect(within(modal()).queryByText(/recolha|Ponto de encontro/i)).toBeNull();
      confirmar();
      expect(await screen.findByText('Tour reservado!')).toBeInTheDocument();
      expect(Object.keys(corpoDe('/public/demo/reservations')).sort()).toEqual(['adults', 'check_in', 'check_out', 'children', 'customer_country',
        'customer_email', 'customer_name', 'customer_phone', 'guests', 'notes', 'payment_method', 'tour_time', 'unit_id']);
      expect(within(modal()).queryByText(/recolha/i)).toBeNull();
    });

    it('ponto de encontro: aparece na revisao e o corpo vai sem pickup_point_id', async () => {
      rede({ unit: comMeta({ time_slots: [{ time: '09:00' }], meeting_point: 'Praia de Santa Maria' }), cotacao: () => COTACAO, reserva: RESERVA });
      montar();
      await escolherEReservar('Vou ter ao ponto de encontro');
      await preencherDadosESeguir();
      expect(within(modal()).getByText('Praia de Santa Maria')).toBeInTheDocument();
      confirmar();
      expect(await screen.findByText('Tour reservado!')).toBeInTheDocument();
      expect(corpoDe('/public/demo/reservations')).not.toHaveProperty('pickup_point_id');
    });

    it.each([
      ['PICKUP_FULL', 'Este local de recolha já não tem lugares suficientes.'],
      ['INVALID_PICKUP', 'Este local de recolha não está disponível nesta actividade.'],
    ])('%s: diz porque, volta a coluna com a lista pedida outra vez e guarda os dados', async (code, error) => {
      let locais = [MORABEZA, PONTAO];
      rede({ recolhas: () => locais });
      const recusa = recusar({ error, code });
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      locais = code === 'PICKUP_FULL' ? [{ ...MORABEZA, remaining: 0 }, PONTAO] : [PONTAO];
      confirmar();
      expect(await screen.findByText(error)).toHaveAttribute('role', 'alert');
      expect(screen.queryByRole('button', { name: /Confirmar reserva/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Anterior/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Escolher o local de recolha' }));
      expect(modal()).toBeNull();
      expect(document.activeElement).toHaveAttribute('id', 'reserva-recolha');
      expect(await within(coluna()).findByText(/«Hotel Morabeza» já não está disponível/)).toBeInTheDocument();
      expect(pedidos('/pickups')).toHaveLength(2);
      expect(within(coluna()).getByRole('button', { name: 'Reservar' })).toBeDisabled();
      recusa.ligado = false;
      fireEvent.click(await opcao('Pontão'));
      await carregarEmReservar();
      expect(await screen.findByDisplayValue('Ana Lima')).toBeInTheDocument();
      expect(screen.getByDisplayValue('ana@exemplo.cv')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
      await screen.findByText('Resumo e pagamento');
      confirmar();
      expect(await screen.findByText('Tour reservado!')).toBeInTheDocument();
      expect(corpoDe('/public/demo/reservations')).toMatchObject({ pickup_point_id: 'p2', customer_name: 'Ana Lima' });
    });

    it('PICKUP_REQUIRED depois de escolher o ponto de encontro: essa opcao sai e pede um local', async () => {
      rede({ unit: comMeta({ time_slots: [{ time: '09:00' }], meeting_point: 'Praia de Santa Maria' }), cotacao: (p) => (p.get('pickup') === 'p1' ? COM_RECOLHA : COTACAO) });
      recusar({ error: 'Escolha um local de recolha.', code: 'PICKUP_REQUIRED' });
      montar();
      await escolherEReservar('Vou ter ao ponto de encontro');
      await preencherDadosESeguir();
      confirmar();
      fireEvent.click(await screen.findByRole('button', { name: 'Escolher o local de recolha' }));
      expect(await opcao('Morabeza')).not.toBeChecked();
      expect(within(coluna()).queryByRole('radio', { name: /ponto de encontro/ })).toBeNull();
      expect(within(coluna()).getByRole('button', { name: 'Reservar' })).toBeDisabled();
    });

    it('recolha na vespera: a revisao e o fim dizem o dia', async () => {
      rede({
        unit: comMeta({ time_slots: [{ time: '05:00' }] }), horarios: [{ ...HORARIO[0], time: '05:00' }],
        recolhas: () => [{ ...MORABEZA, pickup_time: '23:00' }, PONTAO], reserva: { ...GRAVADA, start_time: '05:00:00', pickup_time: '23:00:00' },
      });
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      const texto = 'Hotel Morabeza, às 23:00 na véspera (26 de novembro)';
      expect(within(modal()).getByText(texto)).toBeInTheDocument();
      confirmar();
      expect(await screen.findByText('Tour reservado!')).toBeInTheDocument();
      expect(within(modal()).getByText(texto)).toBeInTheDocument();
    });

    describe('"Recolha no hotel incluida" da ficha antiga', () => {
      const INCLUIDA = /recolha no hotel (está )?incluída|^Incluída no hotel$/i;
      const META = { time_slots: [{ time: '09:00' }], pickup_included: true, meeting_point: 'Praia de Santa Maria' };
      it('nao aparece quando a actividade tem locais de recolha; fica o ponto de encontro', async () => {
        rede({ unit: { ...comMeta(META), has_pickups: true } });
        montar();
        await screen.findByTestId('coluna-reserva');
        expect(screen.queryAllByText(INCLUIDA)).toEqual([]);
        expect(screen.getAllByText('Praia de Santa Maria').length).toBeGreaterThan(0);
      });

      it('aparece quando nao os tem', async () => {
        rede({ unit: { ...comMeta(META), has_pickups: false }, recolhas: () => [], cotacao: () => COTACAO });
        montar();
        await screen.findByTestId('coluna-reserva');
        expect(screen.getAllByText(INCLUIDA).length).toBeGreaterThan(0);
      });

      it('sem o campo do servidor sai assim que a coluna souber que ha locais', async () => {
        rede({ unit: comMeta(META) });
        montar();
        await screen.findByTestId('coluna-reserva');
        await waitFor(() => expect(screen.queryAllByText(INCLUIDA)).toEqual([]));
      });
    });

    it.each(['DEPARTURE_FULL', 'DEPARTURE_CLOSED', 'UNAVAILABLE', 'INVALID_TIME_SLOT'])('%s: volta a data e hora, pedidas outra vez, com os dados guardados', async (code) => {
      let horarios = HORARIO;
      rede({ unit: comMeta({ time_slots: [{ time: '09:00' }, { time: '14:00' }] }) });
      const base = global.fetch;
      global.fetch = vi.fn((u, o) => (String(u).includes('/slot-availability') ? resposta({ data: horarios }) : base(u, o)));
      recusar({ error: 'Esta saída já não serve.', code });
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      horarios = [{ ...HORARIO[0], remaining: 0 }, { ...HORARIO[0], time: '14:00' }, { ...HORARIO[0], time: '16:00' }];
      confirmar();
      expect(await screen.findByText('Esta saída já não serve.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Escolher outra data ou hora' }));
      expect(modal()).toBeNull();
      expect(document.activeElement).toHaveAttribute('id', 'reserva-data');
      await waitFor(() => expect(coluna().querySelector('[data-horario="09:00"]')).toBeDisabled());
      expect(pedidos('/availability-month')).toHaveLength(2);
      expect(within(coluna()).getByRole('button', { name: 'Reservar' })).toBeDisabled();
      fireEvent.click(coluna().querySelector('[data-horario="14:00"]'));
      await opcao('Morabeza');
      await carregarEmReservar();
      expect(await screen.findByDisplayValue('Ana Lima')).toBeInTheDocument();
    });

    it('UNAVAILABLE numa actividade sem horarios: o botao nao fala em hora', async () => {
      rede({ unit: comMeta({}), horarios: [] });
      recusar({ error: 'Esta data já não está disponível.', code: 'UNAVAILABLE' });
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      confirmar();
      fireEvent.click(await screen.findByRole('button', { name: 'Escolher outra data' }));
      expect(modal()).toBeNull();
      expect(document.activeElement).toHaveAttribute('id', 'reserva-data');
    });

    const consentimento = () => screen.getByLabelText(/Aceito receber mensagens sobre esta reserva por WhatsApp/);
    const fecharNoX = () => fireEvent.click(modal().querySelector('.lucide-x').closest('button'));

    it('"Anterior" guarda os dados, mas o consentimento do WhatsApp tem de ser dado outra vez', async () => {
      rede();
      montar();
      await escolherEReservar();
      fireEvent.change(await screen.findByPlaceholderText('João Silva'), { target: { value: 'Ana Lima' } });
      fireEvent.change(screen.getByPlaceholderText('joao@email.com'), { target: { value: 'ana@exemplo.cv' } });
      fireEvent.click(consentimento());
      expect(consentimento()).toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: /Anterior/ }));
      expect(modal()).toBeNull();
      await carregarEmReservar();
      expect(await screen.findByDisplayValue('Ana Lima')).toBeInTheDocument();
      expect(consentimento()).not.toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
      await screen.findByText('Resumo e pagamento');
      confirmar();
      await screen.findByText('Tour reservado!');
      /* o servidor so grava consentimento quando o campo vai a true */
      expect(corpoDe('/public/demo/reservations')).toMatchObject({ customer_name: 'Ana Lima' });
      expect(corpoDe('/public/demo/reservations').whatsapp_opt_in).not.toBe(true);
    });

    it.each(['nos dados', 'na revisao', 'depois de uma recusa'])('fechar no X %s apaga os dados do cliente', async (quando) => {
      rede();
      if (quando === 'depois de uma recusa') recusar({ error: 'Já não tem lugares.', code: 'PICKUP_FULL' });
      montar();
      await escolherEReservar();
      if (quando === 'nos dados') {
        fireEvent.change(await screen.findByPlaceholderText('João Silva'), { target: { value: 'Ana Lima' } });
      } else {
        await preencherDadosESeguir();
      }
      if (quando === 'depois de uma recusa') { confirmar(); await screen.findByText('Já não tem lugares.'); }
      fecharNoX();
      expect(modal()).toBeNull();
      await carregarEmReservar();
      expect(await screen.findByPlaceholderText('João Silva')).toHaveValue('');
      expect(screen.getByPlaceholderText('joao@email.com')).toHaveValue('');
    });

    it('PayPal: a recusa tambem da o caminho de volta, sem botoes de pagamento presos a preparar', async () => {
      rede();
      recusar({ error: 'Este local de recolha já não tem lugares suficientes.', code: 'PICKUP_FULL' });
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      fireEvent.click(screen.getByText('Cartão internacional (PayPal)'));
      expect(await screen.findByText('Este local de recolha já não tem lugares suficientes.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Escolher o local de recolha' })).toBeEnabled();
      aceitarPolitica();
      expect(screen.queryByText('A preparar pagamento...')).toBeNull();
      /* mudar de metodo e voltar nao envia outra vez a reserva recusada */
      fireEvent.click(screen.getByText('Pagar presencialmente'));
      fireEvent.click(screen.getByText('Cartão internacional (PayPal)'));
      await new Promise((r) => setTimeout(r, 30));
      expect(pedidos('/public/demo/reservations')).toHaveLength(1);
    });

    it('outra recusa qualquer fica como antes', async () => {
      rede();
      recusar({ error: 'Email inválido', code: 'INVALID_EMAIL' });
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      confirmar();
      expect(await screen.findByText('Email inválido')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Confirmar reserva/ })).toBeEnabled();
      expect(screen.getByRole('button', { name: /Anterior/ })).toBeInTheDocument();
      expect(pedidos('/pickups')).toHaveLength(1);
    });

    it('depois de uma reserva feita, os dados do cliente nao ficam guardados', async () => {
      rede();
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      confirmar();
      await screen.findByText('Tour reservado!');
      fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
      await carregarEmReservar();
      expect(await screen.findByPlaceholderText('João Silva')).toHaveValue('');
    });

    it('Vinti4 cobra o total da reserva gravada, com a recolha', async () => {
      vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
      rede();
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      fireEvent.click(screen.getByText('Cartão cabo-verdiano (Vinti4)'));
      confirmar();
      await waitFor(() => expect(pedidos('/payments/sisp/init')).toHaveLength(1));
      expect(corpoDe('/payments/sisp/init').amount).toBe(Math.round(100 * 110.265));
    });

    it('preco a combinar com recolha paga: a linha ve-se, o total fica por combinar e so se paga no local', async () => {
      const semPreco = (p) => ({ lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 0 }, ...(p.get('pickup') === 'p1' ? [COM_RECOLHA.lines[1]] : [])], total: p.get('pickup') === 'p1' ? 10 : 0, before: null, error: null });
      rede({ unit: comMeta({ time_slots: [{ time: '09:00' }] }, { base_price: 0 }), cotacao: semPreco });
      montar();
      await escolherEReservar();
      await preencherDadosESeguir();
      expect(within(modal()).getByText('Recolha × 2')).toBeInTheDocument();
      expect(within(modal()).getByText('Preço a combinar com o operador')).toBeInTheDocument();
      expect(within(modal()).queryByText(/PayPal|Vinti4/)).toBeNull();
    });
  });

  it('coluna_fixa_sem_barra_de_scroll_propria', async () => {
    /* Ecra lg com 760 px: a coluna (1000 px) rola com a pagina e fica presa com topo negativo */
    const matchMediaAntes = window.matchMedia;
    const alturaAntes = window.innerHeight;
    window.matchMedia = vi.fn((q) => ({ matches: q === '(min-width: 1024px)', media: q, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    window.innerHeight = 760;
    const alturaAntesDoProto = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 1000 });
    try {
      redeDaReserva();
      montar();
      const coluna = await screen.findByTestId('coluna-reserva');
      const colante = coluna.firstElementChild;
      expect(colante.className).toContain('lg:sticky');
      expect(colante.className).not.toMatch(/overflow-y-auto|max-h-|overscroll-contain/);
      await waitFor(() => expect(colante.style.top).toBe('-256px'));
    } finally {
      window.matchMedia = matchMediaAntes;
      window.innerHeight = alturaAntes;
      if (alturaAntesDoProto) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', alturaAntesDoProto);
      else delete HTMLElement.prototype.offsetHeight;
    }
  });

  it('reservar_da_barra_de_cima_vai_a_coluna', async () => {
    redeDaReserva();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    montar();
    await screen.findByTestId('coluna-reserva');
    fireEvent.click(within(document.querySelector('nav')).getByRole('button', { name: /Reservar/ }));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.instances[0]).toBe(document.getElementById('reserva'));
    expect(screen.queryByText(/Passo \d de 3/)).toBeNull();
    delete Element.prototype.scrollIntoView;
  });

  it('sem_seleccao_modal_antigo_igual', async () => {
    /* um tipo de operador sem pagina propria cai na ficha de sempre e no modal de actividade sem
       seleccao: passo 1 com data e grupo, total calculado na pagina e campo de voucher no fim */
    redeDaReserva({ op: operador({ operator_type: 'outro' }) });
    montar();
    await screen.findByText('Passeio de buggy', { selector: 'h1' });
    expect(screen.queryByTestId('coluna-reserva')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /Reservar agora/ })[0]);
    expect(await screen.findByText('Passo 1 de 3')).toBeInTheDocument();
    expect(screen.getByText('Data, horário e grupo')).toBeInTheDocument();
    fireEvent.change(modal().querySelector('input[type="date"]'), { target: { value: '2026-11-27' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(await screen.findByText('Passo 2 de 3')).toBeInTheDocument();
    /* aqui "Anterior" volta ao passo 1 (nao fecha) */
    fireEvent.click(screen.getByRole('button', { name: /Anterior/ }));
    expect(await screen.findByText('Passo 1 de 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    await preencherDadosESeguir();
    expect(within(modal()).getByText(/^€90 \(≈ /)).toBeInTheDocument();
    expect(screen.getByText('Código de desconto (opcional)')).toBeInTheDocument();
    aceitarPolitica();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar reserva/ }));
    expect(await screen.findByText('Tour reservado!')).toBeInTheDocument();
    const corpo = corpoDe('/public/demo/reservations');
    expect(corpo).toMatchObject({ unit_id: 'u1', check_in: '2026-11-27', check_out: '2026-11-27', guests: 2, payment_method: 'cash' });
    expect(corpo).not.toHaveProperty('adults');
    expect(corpo).not.toHaveProperty('children');
    expect(corpo).not.toHaveProperty('voucher_code');
    expect(corpo).not.toHaveProperty('booking_mode');
    expect(pedidos('/quote')).toHaveLength(0);
  });
});
