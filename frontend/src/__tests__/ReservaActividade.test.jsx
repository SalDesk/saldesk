/* Coluna de reserva da actividade: calendario (dias sem lugar riscados, mes vazio avanca uma vez),
   horarios (Restam N, Esgotado, um so fica escolhido), preco do servidor (/quote) e a seleccao
   entregue a onReservar. Mais a barra fixa do telemovel e a ligacao a pagina.
   Spec: docs/superpowers/specs/2026-11-21-pagina-servico-completa-design.md */
import { Profiler } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ReservaActividade from '../components/servico/ReservaActividade';
import ServiceDetail from '../pages/ServiceDetail';

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }) => <div data-testid="mapa">{children}</div>,
  TileLayer: () => null,
  Marker: ({ children }) => <div data-testid="marcador">{children}</div>,
  Popup: ({ children }) => <div>{children}</div>,
}));

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };
const API = 'http://api.teste/api/v1';
/* 20 de novembro de 2026 ao meio-dia UTC: em Cabo Verde (UTC-1) o mes corrente e novembro de 2026 */
const AGORA = new Date('2026-11-20T12:00:00Z');

const UNIDADE = {
  id: 'u1', name: 'Passeio de buggy', description: '', unit_type: 'tour', base_price: 45, capacity: 8,
  images: [], pricing_rules: [], created_at: '2020-01-01T00:00:00Z', status: 'active',
};
const OPERADOR = {
  id: 'op1', name: 'Sal Aventura', slug: 'demo', operator_type: 'activity', currency: 'EUR',
  cover_images: [], page_config: {}, islands: { name: 'Sal', slug: 'sal' },
};
const COTACAO = { lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 90 }], total: 90, before: null, error: null };

function resposta(corpo, ok = true) { return Promise.resolve({ ok, json: () => Promise.resolve(corpo) }); }

/* fetch por URL: meses { 'YYYY-MM': { dia: true } }, horarios { dia: [...] }, cotacao(params),
   recolhas(params) -> lista de locais de recolha */
/* falhar: { meses, horarios, cotacao } -- enquanto true, esse pedido falha (500, erro de rede ou
   429); o teste muda a flag para false antes de "Tentar de novo". */
function simularRede({ meses = { '2026-11': { '2026-11-25': true, '2026-11-27': true } }, horarios = {}, cotacao = () => COTACAO,
  recolhas = () => [], unit = UNIDADE, op = OPERADOR, falhar = {} } = {}) {
  global.fetch = vi.fn((url) => {
    const u = String(url);
    const params = u.includes('?') ? new URLSearchParams(u.slice(u.indexOf('?') + 1)) : new URLSearchParams();
    if (u.includes('/availability-month')) {
      if (falhar.meses) return resposta({ error: 'Erro interno' }, false);
      const mes = params.get('month');
      return resposta({ data: { month: mes, days: meses[mes] || {} } });
    }
    if (u.includes('/slot-availability')) {
      if (falhar.horarios) return Promise.reject(new TypeError('Failed to fetch'));
      return resposta({ data: horarios[params.get('date')] || [] });
    }
    if (u.includes('/pickups')) {
      if (falhar.recolhas) return resposta({ error: 'Erro interno' }, false);
      if (falhar.recolhasSemHora?.(params)) return resposta({ error: 'Horário inválido para esta actividade', code: 'INVALID_TIME_SLOT' }, false);
      return Promise.resolve(recolhas(params)).then((data) => resposta({ data }));
    }
    if (u.includes('/quote')) {
      if (falhar.cotacao) return resposta({ error: 'Demasiados pedidos' }, false);
      return resposta({ data: cotacao(params) });
    }
    if (u.includes('/traveler-auth/session')) return resposta({}, false);
    if (u.endsWith('/units/u1/reviews')) return resposta({ data: [] });
    if (u.endsWith('/units/u1')) return resposta({ data: { unit, operator: op, related: [], recent_bookings: 0 } });
    return resposta({ data: [] });
  });
}
const chamadas = (parte) => global.fetch.mock.calls.map(([u]) => String(u)).filter((u) => u.includes(parte));

const comMeta = (meta, extra = {}) => ({ ...UNIDADE, description: JSON.stringify(meta), ...extra });

function montarColuna(props = {}) {
  const unit = props.unit || UNIDADE;
  return render(
    <ReservaActividade api={API} slug="demo" unit={unit} meta={props.meta || {}} lang={props.lang || 'pt'} recusa={props.recusa}
      formatarPreco={props.formatarPreco || ((v) => `€${v}`)} desde={props.desde || { valor: 45, porGrupo: false }} temPrivado={!!props.temPrivado}
      onReservar={props.onReservar || (() => {})}/>
  );
}

function montarPagina() {
  return render(
    <MemoryRouter initialEntries={['/book/demo/servico/u1']} future={FUTURE}>
      <Routes><Route path="/book/:slug/servico/:id" element={<ServiceDetail />} /></Routes>
    </MemoryRouter>
  );
}

const dia = (d) => document.querySelector(`[data-dia="${d}"]`);
const esperarCalendario = () => waitFor(() => expect(dia('2026-11-25') || dia('2026-12-03')).not.toBeNull());
async function esperarDiaLivre(d) {
  await waitFor(() => expect(dia(d)).not.toHaveAttribute('aria-disabled'));
  return dia(d);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(AGORA);
  localStorage.clear();
  localStorage.setItem('sd-lang', 'pt');
  Element.prototype.scrollTo = vi.fn();
  window.scrollTo = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Coluna de reserva da actividade', () => {
  it('calendario_risca_dias_sem_lugar', async () => {
    simularRede();
    montarColuna();
    const livre = await esperarDiaLivre('2026-11-25');
    expect(livre).not.toHaveClass('line-through');
    const riscado = dia('2026-11-26');
    expect(riscado).toHaveAttribute('aria-disabled', 'true');
    expect(riscado).toHaveClass('line-through');
    expect(dia('2026-11-01')).toHaveAttribute('aria-disabled', 'true');
    /* clicar num dia riscado nao escolhe nada */
    fireEvent.click(riscado);
    expect(riscado).toHaveAttribute('aria-pressed', 'false');
    expect(chamadas('/availability-month')[0]).toContain('month=2026-11&pax=2&mode=per_person');
    expect(screen.getByText('Novembro de 2026')).toBeInTheDocument();
  });

  it('mes_inicial_em_hora_de_cabo_verde', async () => {
    /* 1 de dezembro as 00:30 UTC ainda e 30 de novembro em Cabo Verde */
    vi.setSystemTime(new Date('2026-12-01T00:30:00Z'));
    simularRede();
    montarColuna();
    await esperarDiaLivre('2026-11-25');
    expect(chamadas('/availability-month')[0]).toContain('month=2026-11');
  });

  it('mes_vazio_avanca_uma_vez', async () => {
    simularRede({ meses: { '2026-12': { '2026-12-03': true } } });
    montarColuna();
    await esperarDiaLivre('2026-12-03');
    expect(screen.getByText('Dezembro de 2026')).toBeInTheDocument();
    expect(chamadas('/availability-month')).toHaveLength(2);
    cleanup();

    simularRede({ meses: {} });
    montarColuna();
    expect(await screen.findByText('Sem datas disponíveis neste mês')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    const meses = chamadas('/availability-month');
    expect(meses).toHaveLength(2);
    expect(meses[0]).toContain('month=2026-11');
    expect(meses[1]).toContain('month=2026-12');
  });

  it('restam_n_e_esgotado', async () => {
    simularRede({ horarios: { '2026-11-25': [
      { time: '09:00', capacity: 10, remaining: 3, privateAvailable: false },
      { time: '14:00', capacity: 10, remaining: 0, privateAvailable: false },
      { time: '16:00', capacity: 10, remaining: 0, privateAvailable: false, started: true },
      { time: '18:00', capacity: 10, remaining: 10, privateAvailable: true },
    ] } });
    montarColuna({ meta: { time_slots: [{ time: '09:00' }, { time: '14:00' }, { time: '16:00' }, { time: '18:00' }] } });
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    const horarios = await screen.findByTestId('horarios');
    await within(horarios).findByText('Restam 3');
    const h = (t) => horarios.querySelector(`[data-horario="${t}"]`);
    expect(h('09:00')).toBeEnabled();
    expect(within(h('14:00')).getByText('Esgotado')).toBeInTheDocument();
    expect(h('14:00')).toBeDisabled();
    expect(within(h('16:00')).getByText('Esgotado')).toBeInTheDocument();
    expect(h('16:00')).toBeDisabled();
    expect(within(h('18:00')).queryByText(/Restam|Esgotado/)).toBeNull();
    expect(horarios).toHaveAttribute('aria-live', 'polite');
  });

  it('privado_com_saidas_respeita_o_maximo_do_horario', async () => {
    simularRede({ horarios: { '2026-11-25': [
      { time: '09:00', capacity: 1, remaining: 1, privateAvailable: true, privateMax: 1 },
      { time: '14:00', capacity: 2, remaining: 2, privateAvailable: true, privateMax: 2 },
      { time: '18:00', capacity: 1, remaining: 1, privateAvailable: true }, /* sem saidas: sem maximo */
    ] } });
    montarColuna({ temPrivado: true, meta: { time_slots: [{ time: '09:00' }, { time: '14:00' }, { time: '18:00' }], price_private: 300 } });
    fireEvent.click(screen.getByRole('button', { name: 'Privado / grupo' }));
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    const h = (t) => document.querySelector(`[data-horario="${t}"]`);
    await waitFor(() => expect(h('14:00')).toBeEnabled()); /* 2 pessoas */
    expect(h('09:00')).toBeDisabled();
    expect(within(h('09:00')).getByText('Indisponível')).toBeInTheDocument();
    expect(h('18:00')).toBeEnabled();
  });

  it('um_so_horario_fica_escolhido', async () => {
    simularRede({ horarios: { '2026-11-25': [
      { time: '09:00', capacity: 10, remaining: 10, privateAvailable: true },
      { time: '14:00', capacity: 10, remaining: 0, privateAvailable: false },
    ] } });
    montarColuna({ meta: { time_slots: [{ time: '09:00' }, { time: '14:00' }] } });
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    await waitFor(() => expect(document.querySelector('[data-horario="09:00"]')).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(screen.getByRole('button', { name: /Reservar/ })).toBeEnabled());
  });

  it('mudar_pessoas_recarrega_calendario', async () => {
    simularRede();
    montarColuna();
    await esperarDiaLivre('2026-11-25');
    expect(chamadas('/availability-month')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Mais adultos' }));
    await waitFor(() => expect(chamadas('/availability-month')).toHaveLength(2));
    expect(chamadas('/availability-month')[1]).toContain('month=2026-11&pax=3&mode=per_person');
    fireEvent.click(screen.getByRole('button', { name: 'Mais crianças' }));
    await waitFor(() => expect(chamadas('/availability-month')).toHaveLength(3));
    expect(chamadas('/availability-month')[2]).toContain('pax=4');
  });

  it('preco_vem_da_cotacao', async () => {
    simularRede({
      unit: comMeta({ price_child: 20 }),
      cotacao: (p) => (p.get('children') === '1'
        ? { lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 90 }, { type: 'children', description: 'Crianças', quantity: 1, total: 20 }], total: 110, before: null, error: null }
        : COTACAO),
    });
    montarPagina();
    const coluna = await screen.findByTestId('coluna-reserva');
    const preco = within(coluna).getByTestId('preco-reserva');
    expect(preco).toHaveAttribute('aria-live', 'polite');
    expect(await within(preco).findAllByText('€90')).toHaveLength(2); /* linha e total */
    fireEvent.click(within(coluna).getByRole('button', { name: 'Mais crianças' }));
    expect(await within(preco).findByText('€110')).toBeInTheDocument();
    expect(within(preco).getByText('Crianças × 1')).toBeInTheDocument();
    expect(within(preco).getByText('€20')).toBeInTheDocument();
    const cotacoes = chamadas('/quote');
    expect(cotacoes[cotacoes.length - 1]).toContain('/public/demo/units/u1/quote?adults=2&children=1&mode=per_person');
    /* o cabecalho mostra o preco "Desde" por pessoa com o mesmo formatador da pagina */
    expect(within(coluna).getByText('€45')).toBeInTheDocument();
    expect(within(coluna).getByText(/por pessoa/)).toBeInTheDocument();
  });

  it('cotacao_espera_300ms_entre_mudancas', async () => {
    simularRede();
    montarColuna();
    await waitFor(() => expect(chamadas('/quote')).toHaveLength(1));
    const mais = screen.getByRole('button', { name: 'Mais adultos' });
    fireEvent.click(mais);
    fireEvent.click(mais);
    fireEvent.click(mais);
    await waitFor(() => expect(chamadas('/quote')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 350));
    expect(chamadas('/quote')).toHaveLength(2);
    expect(chamadas('/quote')[1]).toContain('adults=5');
  });

  it('erro_da_cotacao_bloqueia_reservar', async () => {
    simularRede({ cotacao: () => ({
      lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 90 }], total: 90, before: null,
      error: { code: 'CAPACITY_EXCEEDED', message_pt: 'Este grupo excede a lotação desta actividade', message_en: "This group exceeds this activity's capacity" },
    }) });
    montarColuna();
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    expect(await screen.findByText('Este grupo excede a lotação desta actividade')).toBeInTheDocument();
    expect(dia('2026-11-25')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Reservar/ })).toBeDisabled();
  });

  it('voucher_invalido_mostra_erro_sem_bloquear', async () => {
    simularRede({ cotacao: (p) => (p.get('voucher')
      ? { ...COTACAO, error: { code: 'INVALID_VOUCHER', message_pt: 'Código expirado', message_en: 'Invalid code' } }
      : COTACAO) });
    const onReservar = vi.fn();
    montarColuna({ onReservar });
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    fireEvent.change(screen.getByPlaceholderText('Código de desconto'), { target: { value: 'velho' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(await screen.findByText('Código expirado')).toBeInTheDocument();
    expect(chamadas('/quote').pop()).toContain('voucher=VELHO');
    const reservar = screen.getByRole('button', { name: /Reservar/ });
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);
    expect(onReservar.mock.calls[0][0].voucher).toBeNull();
  });

  it('reservar_entrega_a_seleccao', async () => {
    const COM_DESCONTO = {
      lines: [{ type: 'tour', description: 'Tour privado', quantity: 3, total: 300 }, { type: 'discount', description: 'Código VERAO', quantity: 1, total: -30 }],
      total: 270, before: 300, error: null,
    };
    simularRede({
      horarios: { '2026-11-25': [
        { time: '09:00', capacity: 10, remaining: 10, privateAvailable: true },
        { time: '14:00', capacity: 10, remaining: 4, privateAvailable: false },
      ] },
      cotacao: (p) => (p.get('voucher') === 'VERAO' && p.get('mode') === 'private' ? COM_DESCONTO : COTACAO),
    });
    const onReservar = vi.fn();
    montarColuna({
      onReservar, temPrivado: true,
      meta: { time_slots: [{ time: '09:00' }, { time: '14:00' }], languages: ['Português', 'English'], price_private: 300 },
    });
    expect(screen.getByRole('heading', { name: /Escolha a opção/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Quem vem\?/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Escolha a data e a hora/ })).toBeInTheDocument();
    const reservar = screen.getByRole('button', { name: /Reservar/ });
    expect(reservar).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Privado / grupo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mais crianças' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'English' } });
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    /* privado: so 09:00 esta livre (14:00 ja tem gente), por isso fica escolhido sozinho */
    await waitFor(() => expect(document.querySelector('[data-horario="09:00"]')).toHaveAttribute('aria-pressed', 'true'));
    expect(within(document.querySelector('[data-horario="14:00"]')).getByText('Indisponível')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Código de desconto'), { target: { value: ' verao ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(await screen.findByText('Código VERAO')).toBeInTheDocument();
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);

    expect(onReservar).toHaveBeenCalledTimes(1);
    expect(onReservar).toHaveBeenCalledWith({
      date: '2026-11-25', time: '09:00', adults: 2, children: 1, mode: 'private', language: 'English', voucher: 'VERAO',
      optionId: null, vehicles: null, guideLanguage: 'English',
      quote: { lines: COM_DESCONTO.lines, total: 270, before: 300 },
    });
  });

  it('sem_os_dois_precos_nao_ha_passo_de_opcao', async () => {
    simularRede();
    montarColuna();
    expect(screen.queryByRole('heading', { name: /Escolha a opção/ })).toBeNull();
    /* o numero do passo e visual (aria-hidden): sem a opcao, os passos sao 1 e 2 */
    expect(screen.getByRole('heading', { name: 'Quem vem?' })).toHaveTextContent(/^1Quem vem\?$/);
    expect(screen.getByRole('heading', { name: 'Escolha a data e a hora' })).toHaveTextContent(/^2Escolha/);
    await esperarCalendario();
  });

  it('setas_movem_entre_os_dias', async () => {
    simularRede();
    montarColuna();
    const d25 = await esperarDiaLivre('2026-11-25');
    expect(d25).toHaveAttribute('tabindex', '0');
    d25.focus();
    fireEvent.keyDown(d25, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(dia('2026-11-26'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(dia('2026-11-30'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(dia('2026-11-23'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(dia('2026-11-22'));
    expect(dia('2026-11-22')).toHaveAttribute('tabindex', '0');
  });

  it('contadores_respeitam_a_lotacao', async () => {
    /* lotacao 3: comeca em 2 adultos e adultos + criancas nunca passam de 3 */
    simularRede();
    montarColuna({ unit: { ...UNIDADE, capacity: 3 } });
    const maisAdultos = screen.getByRole('button', { name: 'Mais adultos' });
    const maisCriancas = screen.getByRole('button', { name: 'Mais crianças' });
    fireEvent.click(maisAdultos);
    expect(maisAdultos).toBeDisabled();
    expect(maisCriancas).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Menos adultos' }));
    fireEvent.click(maisCriancas);
    expect(maisCriancas).toBeDisabled();
    expect(maisAdultos).toBeDisabled();
    await esperarCalendario();
    cleanup();

    /* lotacao 1: comeca em 1 adulto, sem poder juntar ninguem */
    simularRede();
    montarColuna({ unit: { ...UNIDADE, capacity: 1 } });
    expect(screen.getByRole('button', { name: 'Mais adultos' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mais crianças' })).toBeDisabled();
    await waitFor(() => expect(chamadas('/availability-month')[0]).toContain('pax=1'));
    cleanup();

    /* sem lotacao: 2 adultos e os limites fixos de sempre (20 adultos, 10 criancas) */
    simularRede();
    montarColuna({ unit: { ...UNIDADE, capacity: null } });
    const mais = screen.getByRole('button', { name: 'Mais adultos' });
    for (let i = 0; i < 18; i += 1) fireEvent.click(mais);
    expect(mais).toBeDisabled();
    const maisC = screen.getByRole('button', { name: 'Mais crianças' });
    for (let i = 0; i < 10; i += 1) fireEvent.click(maisC);
    expect(maisC).toBeDisabled();
    await esperarCalendario();
  });

  it('sem_preco_nenhum_reserva_por_pessoa_a_combinar', async () => {
    /* base_price 0 (preco em branco no TourForm) e sem preco privado: continua reservavel, como
       hoje, por pessoa e com o preco a combinar com o operador (nunca "Gratis" nem total 0) */
    const SEM_PRECO = { ...UNIDADE, base_price: 0 };
    simularRede({ unit: SEM_PRECO, cotacao: (p) => (p.get('mode') === 'private'
      ? { lines: [], total: 0, before: null, error: { code: 'INVALID_BOOKING_MODE', message_pt: 'Esta actividade não tem reserva privada disponível', message_en: 'x' } }
      : { lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 0 }], total: 0, before: null, error: null }) });
    const onReservar = vi.fn();
    montarColuna({ unit: SEM_PRECO, desde: { valor: null, porGrupo: true }, onReservar });
    expect(screen.getByText('Consultar')).toBeInTheDocument();
    const preco = screen.getByTestId('preco-reserva');
    expect(await within(preco).findByText('Preço a combinar com o operador')).toBeInTheDocument();
    expect(within(preco).queryByText('Grátis')).toBeNull();
    expect(within(preco).queryByText('Total')).toBeNull();
    expect(chamadas('/quote')[0]).toContain('mode=per_person');
    const reservar = screen.getByRole('button', { name: /Reservar/ });
    expect(reservar).toBeDisabled();
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    expect(chamadas('/availability-month')[0]).toContain('mode=per_person');
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);
    expect(onReservar.mock.calls[0][0]).toMatchObject({ date: '2026-11-25', mode: 'per_person', adults: 2, quote: { total: 0 } });
    cleanup();

    simularRede({ unit: SEM_PRECO, cotacao: () => ({ lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 0 }], total: 0, before: null, error: null }) });
    montarColuna({ unit: SEM_PRECO, desde: { valor: null, porGrupo: true }, lang: 'en' });
    expect(await within(screen.getByTestId('preco-reserva')).findByText('Price agreed with the operator')).toBeInTheDocument();
    await esperarCalendario();
  });

  it('em_ingles_rotula_as_linhas_pelo_tipo', async () => {
    simularRede({ cotacao: () => ({
      lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 90 }, { type: 'children', description: 'Crianças', quantity: 1, total: 20 }],
      total: 110, before: null, error: null,
    }) });
    montarColuna({ lang: 'en' });
    const preco = screen.getByTestId('preco-reserva');
    expect(await within(preco).findByText('Adults × 2')).toBeInTheDocument();
    expect(within(preco).getByText('Children × 1')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Who's coming\?/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Book/ })).toBeDisabled();
    await esperarCalendario();
  });
});

describe('Coluna de reserva com opcoes, idioma e ofertas', () => {
  const OPCOES = [
    { id: 'op2h', name_pt: '2 horas', name_en: '2 hours', type: 'per_person', price: 40 },
    { id: 'opgr', name_pt: 'Grupo privado', name_en: 'Private group', type: 'per_group', price: 200 },
    { id: 'opbg', name_pt: 'Buggy 2 lugares', name_en: '2-seat buggy', type: 'per_vehicle', price: 30, seats: 2 },
  ];
  const valorDoContador = (rotulo) => within(screen.getByText(rotulo).parentElement).getByText(/^\d+$/).textContent;

  it('passo_de_opcao_substitui_o_toggle', async () => {
    simularRede();
    montarColuna({ temPrivado: true, meta: { options: OPCOES, price_private: 300 } });
    expect(screen.getByRole('heading', { name: /Escolha a opção/ })).toBeInTheDocument();
    const op2h = screen.getByRole('button', { name: /2 horas/ });
    expect(op2h).toHaveAttribute('aria-pressed', 'true');
    expect(op2h).toHaveTextContent('€40 por pessoa');
    expect(screen.getByRole('button', { name: /Grupo privado/ })).toHaveTextContent('€200 por grupo');
    expect(screen.getByRole('button', { name: /Buggy 2 lugares/ })).toHaveTextContent('€30 por veículo (2 lugares)');
    expect(screen.getByRole('button', { name: /Grupo privado/ })).toHaveAttribute('aria-pressed', 'false');
    /* o toggle por pessoa / privado desaparece */
    expect(screen.queryByRole('button', { name: 'Privado / grupo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Por pessoa' })).toBeNull();
    /* "Desde" e a opcao mais barata, com a sua unidade */
    expect(screen.getByText(/^Desde/)).toHaveTextContent('Desde €30 por veículo (2 lugares)');
    await waitFor(() => expect(chamadas('/quote')).toHaveLength(1));
    expect(chamadas('/quote')[0]).toContain('option=op2h');
    expect(chamadas('/quote')[0]).toContain('mode=per_person');
    await esperarCalendario();
    /* uma opcao por grupo reserva em modo privado (cotacao e calendario) */
    fireEvent.click(screen.getByRole('button', { name: /Grupo privado/ }));
    expect(screen.getByRole('button', { name: /Grupo privado/ })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(chamadas('/quote').pop()).toContain('option=opgr'));
    expect(chamadas('/quote').pop()).toContain('mode=private');
    await waitFor(() => expect(chamadas('/availability-month').pop()).toContain('mode=private'));
  });

  it('opcao_por_veiculo_mostra_veiculos_e_cotacao_leva_tudo', async () => {
    simularRede();
    const onReservar = vi.fn();
    montarColuna({ onReservar, meta: { options: OPCOES, languages: ['PT', 'ES'], language_surcharges: { ES: 20 }, offers: [] } });
    expect(screen.queryByText('Veículos')).toBeNull();
    const mais = screen.getByRole('button', { name: 'Mais adultos' });
    fireEvent.click(mais);
    fireEvent.click(mais);
    fireEvent.click(mais);
    fireEvent.click(screen.getByRole('button', { name: /Buggy 2 lugares/ }));
    /* 5 pessoas em buggies de 2 lugares: pelo menos 3 veiculos */
    expect(screen.getByText('Veículos')).toBeInTheDocument();
    expect(valorDoContador('Veículos')).toBe('3');
    expect(screen.getByRole('button', { name: 'Menos veículos' })).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ES' } });
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    await waitFor(() => expect(chamadas('/quote').pop()).toContain('date=2026-11-25'));
    const q = new URLSearchParams(chamadas('/quote').pop().split('?')[1]);
    expect(q.get('option')).toBe('opbg');
    expect(q.get('vehicles')).toBe('3');
    expect(q.get('glang')).toBe('ES');
    expect(q.get('mode')).toBe('per_person');
    /* o contador nunca passa de uma pessoa por veiculo nem desce do minimo */
    fireEvent.click(screen.getByRole('button', { name: 'Mais veículos' }));
    expect(valorDoContador('Veículos')).toBe('4');
    fireEvent.click(screen.getByRole('button', { name: 'Menos adultos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Menos adultos' }));
    expect(valorDoContador('Veículos')).toBe('3');
    expect(screen.getByRole('button', { name: 'Mais veículos' })).toBeDisabled();
    const reservar = screen.getByRole('button', { name: /Reservar/ });
    await waitFor(() => expect(chamadas('/quote').pop()).toContain('vehicles=3&'));
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);
    expect(onReservar.mock.calls[0][0]).toMatchObject({
      date: '2026-11-25', adults: 3, children: 0, mode: 'per_person', optionId: 'opbg', vehicles: 3, guideLanguage: 'ES', language: 'ES',
    });
  });

  it('idioma_com_suplemento_no_select', async () => {
    simularRede();
    montarColuna({ formatarPreco: (v) => `${v} €`, meta: { languages: ['PT', 'ES'], language_surcharges: { ES: 20 } } });
    const select = screen.getByRole('combobox');
    expect(within(select).getByRole('option', { name: 'Sem preferência' })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'Português' })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'Español (+20 €)' })).toBeInTheDocument();
    await esperarCalendario();
    await waitFor(() => expect(chamadas('/quote')).toHaveLength(1));
    expect(chamadas('/quote')[0]).not.toContain('glang=');
  });

  it('uma_so_lingua_com_suplemento_sem_sem_preferencia', async () => {
    simularRede();
    montarColuna({ meta: { languages: ['ES'], language_surcharges: { ES: 20 } } });
    const select = screen.getByRole('combobox');
    expect(within(select).queryByRole('option', { name: 'Sem preferência' })).toBeNull();
    expect(select).toHaveValue('ES');
    expect(within(select).getByRole('option', { name: 'Español (+€20)' })).toBeInTheDocument();
    await waitFor(() => expect(chamadas('/quote')).toHaveLength(1));
    expect(chamadas('/quote')[0]).toContain('glang=ES');
    await esperarCalendario();
    cleanup();

    /* uma so lingua sem suplemento: sem select, como sempre */
    simularRede();
    montarColuna({ meta: { languages: ['ES'] } });
    expect(screen.queryByRole('combobox')).toBeNull();
    await esperarCalendario();
  });

  it('selo_da_oferta_no_cabecalho', async () => {
    simularRede();
    montarColuna({ meta: { offers: [{ percent: 25, from: '2026-12-01', to: '2026-12-15' }] } });
    expect(screen.getByText('-25% de 1 a 15 dez')).toBeInTheDocument();
    await esperarCalendario();
    cleanup();

    /* uma oferta que acaba hoje (Cabo Verde) ainda aparece */
    simularRede();
    montarColuna({ meta: { offers: [{ percent: 10, from: '2026-11-01', to: '2026-11-20' }] } });
    expect(screen.getByText('-10% de 1 a 20 nov')).toBeInTheDocument();
    await esperarCalendario();
    cleanup();

    /* uma oferta que acabou ontem nao aparece */
    simularRede();
    montarColuna({ meta: { offers: [{ percent: 25, from: '2026-11-01', to: '2026-11-19' }] } });
    expect(screen.queryByText(/-25%/)).toBeNull();
    await esperarCalendario();
    cleanup();

    simularRede();
    montarColuna({ lang: 'en', meta: { offers: [{ percent: 25, from: '2026-12-01', to: '2026-12-15' }] } });
    expect(screen.getByText('-25% from 1 to 15 Dec')).toBeInTheDocument();
    await esperarCalendario();
  });

  it('preco_antes_riscado_e_linhas_novas', async () => {
    const COM_OFERTA = {
      lines: [
        { type: 'option', description: '2 horas', quantity: 2, total: 270 },
        { type: 'language', description: 'Suplemento de idioma (ES)', quantity: 1, total: 20 },
        { type: 'discount', source: 'offer', description: 'Oferta especial (-25%)', quantity: 1, total: -72.5 },
      ],
      total: 217.5, before: 290, error: null,
    };
    simularRede({ cotacao: () => COM_OFERTA });
    montarColuna({ meta: { options: OPCOES } });
    const preco = screen.getByTestId('preco-reserva');
    const total = await within(preco).findByText('€217.5');
    const antes = within(preco).getByText('€290');
    expect(antes).toHaveClass('line-through');
    expect(antes.parentElement).toBe(total.parentElement);
    expect(within(preco).getByText('2 horas × 2')).toBeInTheDocument();
    expect(within(preco).getByText('Suplemento de idioma (Español)')).toBeInTheDocument();
    expect(within(preco).getByText('Oferta especial (-25%)')).toBeInTheDocument();
    await esperarCalendario();
    cleanup();

    simularRede({ cotacao: () => COM_OFERTA });
    montarColuna({ lang: 'en', meta: { options: OPCOES } });
    const precoEn = screen.getByTestId('preco-reserva');
    expect(await within(precoEn).findByText('2 hours × 2')).toBeInTheDocument();
    expect(within(precoEn).getByText('Language surcharge (Spanish)')).toBeInTheDocument();
    expect(within(precoEn).getByText('Special offer (-25%)')).toBeInTheDocument();
    await esperarCalendario();
  });

  it('codigo_ignorado_mostra_aviso', async () => {
    simularRede({ cotacao: (p) => (p.get('voucher')
      ? { lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 90 }, { type: 'discount', source: 'offer', description: 'Oferta especial (-25%)', quantity: 1, total: -22.5 }], total: 67.5, before: 90, error: null, voucher_ignored: true }
      : COTACAO) });
    const onReservar = vi.fn();
    montarColuna({ onReservar });
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    fireEvent.change(screen.getByPlaceholderText('Código de desconto'), { target: { value: 'verao' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(await screen.findByText('Já existe uma oferta melhor; o código não foi aplicado')).toBeInTheDocument();
    const reservar = screen.getByRole('button', { name: /Reservar/ });
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);
    expect(onReservar.mock.calls[0][0].voucher).toBeNull();
  });

  it('codigo_invalido_com_oferta_mostra_a_mensagem_do_codigo_sem_bloquear', async () => {
    simularRede({ cotacao: (p) => (p.get('voucher')
      ? { lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 90 }, { type: 'discount', source: 'offer', description: 'Oferta especial (-25%)', quantity: 1, total: -22.5 }], total: 67.5, before: 90, error: null, voucher_ignored: false, voucher_error: { code: 'INVALID_VOUCHER', message_pt: 'Código inválido', message_en: 'Invalid code' } }
      : COTACAO) });
    const onReservar = vi.fn();
    montarColuna({ onReservar });
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    fireEvent.change(screen.getByPlaceholderText('Código de desconto'), { target: { value: 'xpto' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(await screen.findByText('Código inválido')).toBeInTheDocument();
    expect(screen.queryByText('Já existe uma oferta melhor; o código não foi aplicado')).toBeNull();
    const reservar = screen.getByRole('button', { name: /Reservar/ });
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);
    expect(onReservar.mock.calls[0][0].voucher).toBeNull();
  });
});

describe('Coluna de reserva quando a rede falha', () => {
  const SLOTS = [{ time: '09:00' }, { time: '14:00' }];
  const LIVRES = { '2026-11-25': [
    { time: '09:00', capacity: 10, remaining: 10, privateAvailable: true },
    { time: '14:00', capacity: 10, remaining: 10, privateAvailable: true },
  ] };

  it('falha_dos_horarios_mostra_erro_e_bloqueia_reservar', async () => {
    const falhar = { horarios: true };
    simularRede({ horarios: LIVRES, falhar });
    montarColuna({ meta: { time_slots: SLOTS } });
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    const horarios = await screen.findByTestId('horarios');
    expect(await within(horarios).findByText('Não foi possível carregar os horários')).toBeInTheDocument();
    /* a cotacao chega, mas sem horario a reserva continua bloqueada */
    await within(screen.getByTestId('preco-reserva')).findAllByText('€90');
    expect(screen.getByRole('button', { name: /Reservar/ })).toBeDisabled();
    expect(chamadas('/slot-availability')).toHaveLength(1);

    falhar.horarios = false;
    fireEvent.click(within(horarios).getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(horarios.querySelector('[data-horario="09:00"]')).not.toBeNull());
    expect(chamadas('/slot-availability')).toHaveLength(2);
    expect(within(horarios).queryByText('Não foi possível carregar os horários')).toBeNull();
    /* dois horarios livres: nenhum fica escolhido sozinho, Reservar so depois de escolher */
    expect(screen.getByRole('button', { name: /Reservar/ })).toBeDisabled();
    fireEvent.click(horarios.querySelector('[data-horario="14:00"]'));
    await waitFor(() => expect(screen.getByRole('button', { name: /Reservar/ })).toBeEnabled());
  });

  it('unidade_com_horarios_e_lista_vazia_continua_a_pedir_hora', async () => {
    simularRede({ horarios: {} });
    montarColuna({ meta: { time_slots: SLOTS } });
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    await waitFor(() => expect(chamadas('/slot-availability')).toHaveLength(1));
    await within(screen.getByTestId('preco-reserva')).findAllByText('€90');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('button', { name: /Reservar/ })).toBeDisabled();
  });

  it('falha_da_cotacao_mostra_erro_e_bloqueia_reservar', async () => {
    const falhar = { cotacao: true };
    simularRede({ falhar });
    montarColuna();
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    const preco = screen.getByTestId('preco-reserva');
    expect(await within(preco).findByText('Não foi possível calcular o preço')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reservar/ })).toBeDisabled();

    falhar.cotacao = false;
    fireEvent.click(within(preco).getByRole('button', { name: 'Tentar de novo' }));
    expect(await within(preco).findAllByText('€90')).toHaveLength(2);
    expect(within(preco).queryByText('Não foi possível calcular o preço')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: /Reservar/ })).toBeEnabled());
  });

  it('falha_do_calendario_nao_diz_sem_datas', async () => {
    const falhar = { meses: true };
    simularRede({ falhar, meses: { '2026-11': { '2026-11-25': true } } });
    montarColuna();
    const calendario = screen.getByTestId('calendario');
    expect(await within(calendario).findByText('Não foi possível carregar as datas')).toBeInTheDocument();
    expect(within(calendario).queryByText('Sem datas disponíveis neste mês')).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    /* uma falha nao gasta o avanco automatico para o mes seguinte */
    expect(chamadas('/availability-month')).toHaveLength(1);
    expect(screen.getByText('Novembro de 2026')).toBeInTheDocument();
    expect(dia('2026-11-25')).toHaveAttribute('aria-disabled', 'true');
    expect(dia('2026-11-25')).not.toHaveClass('line-through');

    falhar.meses = false;
    fireEvent.click(within(calendario).getByRole('button', { name: 'Tentar de novo' }));
    await esperarDiaLivre('2026-11-25');
    expect(chamadas('/availability-month')).toHaveLength(2);
    expect(chamadas('/availability-month')[1]).toContain('month=2026-11');
    expect(within(calendario).queryByText('Não foi possível carregar as datas')).toBeNull();
  });

  it('falha_do_calendario_em_ingles', async () => {
    simularRede({ falhar: { meses: true } });
    montarColuna({ lang: 'en' });
    const calendario = screen.getByTestId('calendario');
    expect(await within(calendario).findByText('Could not load dates')).toBeInTheDocument();
    expect(within(calendario).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('mudar_pessoas_rapido_um_so_pedido_do_mes', async () => {
    simularRede();
    montarColuna();
    await esperarDiaLivre('2026-11-25');
    expect(chamadas('/availability-month')).toHaveLength(1);
    const mais = screen.getByRole('button', { name: 'Mais adultos' });
    fireEvent.click(mais);
    fireEvent.click(mais);
    fireEvent.click(mais);
    await waitFor(() => expect(chamadas('/availability-month')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 350));
    expect(chamadas('/availability-month')).toHaveLength(2);
    expect(chamadas('/availability-month')[1]).toContain('pax=5');
  });
});

describe('Pagina de actividade com a coluna de reserva', () => {
  it('barra_do_telemovel_leva_a_coluna', async () => {
    simularRede();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    montarPagina();
    const barra = await screen.findByTestId('barra-reserva-movel');
    expect(barra).toHaveClass('lg:hidden');
    expect(within(barra).getByText('€45')).toBeInTheDocument();
    expect(barra).toHaveTextContent('Desde');
    fireEvent.click(within(barra).getByRole('button', { name: 'Ver disponibilidade' }));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.instances[0]).toBe(document.getElementById('reserva'));
    expect(screen.queryByRole('button', { name: /Reservar Agora/ })).toBeNull();
    delete Element.prototype.scrollIntoView;
  });

  it('reservar_abre_o_modal_com_a_seleccao', async () => {
    simularRede({ unit: comMeta({ languages: ['Português', 'English'] }) });
    montarPagina();
    const coluna = await screen.findByTestId('coluna-reserva');
    fireEvent.click(within(coluna).getByRole('button', { name: 'Mais crianças' }));
    fireEvent.change(within(coluna).getByRole('combobox'), { target: { value: 'English' } });
    fireEvent.click(await esperarDiaLivre('2026-11-27'));
    const reservar = within(coluna).getByRole('button', { name: /Reservar/ });
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);
    /* a seleccao ja esta feita na coluna: o modal abre nos dados do cliente (passo 2) */
    expect(await screen.findByText('Passo 2 de 3')).toBeInTheDocument();
    expect(screen.getByText('Dados de contacto')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('João Silva'), { target: { value: 'Ana Lima' } });
    fireEvent.change(screen.getByPlaceholderText('joao@email.com'), { target: { value: 'ana@exemplo.cv' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    /* a data, as pessoas e o idioma escolhidos na coluna chegam a revisao do modal */
    const modal = (await screen.findByText('Resumo e pagamento')).closest('.fixed');
    expect(within(modal).getByText('2026-11-27')).toBeInTheDocument();
    expect(within(modal).getByText('2 adultos + 1 criança')).toBeInTheDocument();
    expect(within(modal).getByText('English')).toBeInTheDocument();
  });

  it('servicedetail_sem_preco_revisao_a_combinar_e_so_pagamento_no_local', async () => {
    /* Actividade sem preco nenhum: a revisao do modal mostra "a combinar" (nunca total 0) e os
       pagamentos online (PayPal, Vinti4) nao aparecem -- nao ha nada para cobrar */
    simularRede({
      unit: { ...UNIDADE, base_price: 0 },
      cotacao: () => ({ lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 0 }], total: 0, before: null, error: null }),
    });
    montarPagina();
    const coluna = await screen.findByTestId('coluna-reserva');
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    const reservar = within(coluna).getByRole('button', { name: /Reservar/ });
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);
    fireEvent.change(await screen.findByPlaceholderText('João Silva'), { target: { value: 'Ana Lima' } });
    fireEvent.change(screen.getByPlaceholderText('joao@email.com'), { target: { value: 'ana@exemplo.cv' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    const modal = (await screen.findByText('Resumo e pagamento')).closest('.fixed');
    expect(within(modal).getByText('Preço a combinar com o operador')).toBeInTheDocument();
    expect(within(modal).queryByText('Grátis')).toBeNull();
    expect(within(modal).queryByText(/PayPal/)).toBeNull();
    expect(within(modal).queryByText(/Vinti4/)).toBeNull();
    expect(within(modal).getByText('Pagar presencialmente')).toBeInTheDocument();
  });

  /* Centimos: o total e o desconto da oferta percentual aparecem exactos na coluna e no resumo do modal */
  const COM_OFERTA_PAGINA = { lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 290 }, { type: 'discount', source: 'offer', description: 'Oferta especial (-25%)', quantity: 1, total: -72.5 }], total: 217.5, before: 290, error: null };

  async function abrirResumo(cotacao) {
    simularRede({ cotacao: () => cotacao });
    montarPagina();
    const coluna = await screen.findByTestId('coluna-reserva');
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    const reservar = within(coluna).getByRole('button', { name: /Reservar|Book/ });
    await waitFor(() => expect(reservar).toBeEnabled());
    const preco = within(coluna).getByTestId('preco-reserva');
    return { coluna, preco, reservar };
  }
  async function irParaResumo() {
    fireEvent.change(await screen.findByPlaceholderText(/João Silva|John Smith/), { target: { value: 'Ana Lima' } });
    fireEvent.change(screen.getByPlaceholderText(/joao@email.com|john@email.com/), { target: { value: 'ana@exemplo.cv' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar|Continue/ }));
    return (await screen.findByText(/Resumo e pagamento|Review & payment/)).closest('.fixed');
  }

  it('centimos_na_coluna_e_no_resumo_em_pt', async () => {
    const { preco, reservar } = await abrirResumo(COM_OFERTA_PAGINA);
    expect(await within(preco).findByText('€217,50')).toBeInTheDocument();
    expect(within(preco).getByText('-€72,50')).toBeInTheDocument();
    expect(within(preco).getAllByText('€290').length).toBeGreaterThan(0);
    fireEvent.click(reservar);
    const modal = await irParaResumo();
    expect(within(modal).getByText('-€72,50')).toBeInTheDocument();
    expect(within(modal).getByText(/^€217,50 \(≈/)).toBeInTheDocument();
  });

  it('centimos_na_coluna_e_no_resumo_em_en', async () => {
    localStorage.setItem('sd-lang', 'en');
    const { preco, reservar } = await abrirResumo(COM_OFERTA_PAGINA);
    expect(await within(preco).findByText('€217.50')).toBeInTheDocument();
    expect(within(preco).getByText('-€72.50')).toBeInTheDocument();
    fireEvent.click(reservar);
    const modal = await irParaResumo();
    expect(within(modal).getByText('-€72.50')).toBeInTheDocument();
    expect(within(modal).getByText(/^€217\.50 \(≈/)).toBeInTheDocument();
  });

  it('total_inteiro_continua_sem_decimais', async () => {
    const { preco, reservar } = await abrirResumo({ lines: [{ type: 'tour', description: 'Adultos', quantity: 2, total: 290 }], total: 290, before: null, error: null });
    expect(await within(preco).findAllByText('€290')).not.toHaveLength(0);
    fireEvent.click(reservar);
    const modal = await irParaResumo();
    expect(within(modal).getByText(/^€290 \(≈/)).toBeInTheDocument();
  });
});

/* Definicoes, bloco 1 (verificacao de 2026-12-09): a pagina so oferece PayPal e Vinti4 quando o
   operador os configurou (operator.payment_methods vem do servidor) */
describe('metodos de pagamento do operador', () => {
  async function abrirPagamento(op) {
    simularRede({ op });
    montarPagina();
    const coluna = await screen.findByTestId('coluna-reserva');
    fireEvent.click(await esperarDiaLivre('2026-11-25'));
    const reservar = within(coluna).getByRole('button', { name: /Reservar/ });
    await waitFor(() => expect(reservar).toBeEnabled());
    fireEvent.click(reservar);
    fireEvent.change(await screen.findByPlaceholderText('João Silva'), { target: { value: 'Ana Lima' } });
    fireEvent.change(screen.getByPlaceholderText('joao@email.com'), { target: { value: 'ana@exemplo.cv' } });
    fireEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    return (await screen.findByText('Resumo e pagamento')).closest('.fixed');
  }

  it('sem_nada_configurado_so_pagar_no_local', async () => {
    const modal = await abrirPagamento({ ...OPERADOR, payment_methods: { paypal: false, sisp: false } });
    expect(within(modal).queryByText(/PayPal/)).toBeNull();
    expect(within(modal).queryByText(/Vinti4/)).toBeNull();
    expect(within(modal).getByText('Pagar presencialmente')).toBeInTheDocument();
  });

  it('so_paypal_configurado_mostra_paypal_e_nao_vinti4', async () => {
    const modal = await abrirPagamento({ ...OPERADOR, payment_methods: { paypal: true, sisp: false } });
    expect(within(modal).getByText(/PayPal/)).toBeInTheDocument();
    expect(within(modal).queryByText(/Vinti4/)).toBeNull();
  });
});

/* Tarefa 13: o cliente escolhe onde o vao buscar, so na coluna */
describe('Coluna de reserva com locais de recolha', () => {
  const MORABEZA = { pickup_point_id: 'p1', name: 'Hotel Morabeza', address: 'Santa Maria', pickup_time: '08:30', price: 5, quota: null, remaining: null, price_basis: 'person' };
  const PONTAO = { ...MORABEZA, pickup_point_id: 'p2', name: 'Pontão', address: null, pickup_time: '08:45', price: 0 };
  const SLOTS = [{ time: '09:00' }, { time: '14:00' }];
  const livre = (time) => ({ time, capacity: 10, remaining: 10, privateAvailable: true });
  const HORAS = { '2026-11-25': SLOTS.map((s) => livre(s.time)), '2026-11-27': SLOTS.map((s) => livre(s.time)) };
  const FALTA = { code: 'PICKUP_REQUIRED', message_pt: 'Escolha um local de recolha.', message_en: 'Please choose a pickup point.' };
  const INVALIDA = { code: 'INVALID_PICKUP', message_pt: 'Este local de recolha não está disponível nesta actividade.', message_en: 'x' };
  /* Como o servidor: sem local, 90 e PICKUP_REQUIRED (se for obrigatoria); com o p1, mais 10 */
  const cotar = (obrigatoria = true) => (p) => {
    if (p.get('pickup') === 'p1') return { ...COTACAO, lines: [...COTACAO.lines, { type: 'pickup', description: 'Hotel Morabeza', quantity: 2, total: 10 }], total: 100 };
    if (p.get('pickup') === 'p2') return { ...COTACAO, lines: [...COTACAO.lines, { type: 'pickup', description: 'Pontão', quantity: 2, total: 0 }] };
    return { ...COTACAO, error: obrigatoria ? FALTA : null };
  };
  const reservar = () => screen.getByRole('button', { name: /^(Reservar|Book)$/ });
  const opcao = (nome) => screen.findByRole('radio', { name: new RegExp(nome) });
  const pedidosRecolha = () => chamadas('/pickups').map((u) => Object.fromEntries(new URL(u).searchParams));
  const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
  const preco = () => screen.getByTestId('preco-reserva');
  async function escolherDia(d = '2026-11-25') { fireEvent.click(await esperarDiaLivre(d)); }
  async function escolherHora(h) {
    await waitFor(() => expect(document.querySelector(`[data-horario="${h}"]`)).toBeEnabled());
    fireEvent.click(document.querySelector(`[data-horario="${h}"]`));
  }

  it('actividade sem locais: nada de novo no ecra, na cotacao nem na seleccao', async () => {
    simularRede();
    const onReservar = vi.fn();
    montarColuna({ onReservar });
    await escolherDia();
    await waitFor(() => expect(reservar()).toBeEnabled());
    expect(pedidosRecolha()).toHaveLength(1);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText(/recolha|buscar/i)).toBeNull();
    chamadas('/quote').forEach((u) => expect(u).not.toContain('pickup'));
    fireEvent.click(reservar());
    expect(Object.keys(onReservar.mock.calls[0][0]).sort()).toEqual(
      ['adults', 'children', 'date', 'guideLanguage', 'language', 'mode', 'optionId', 'quote', 'time', 'vehicles', 'voucher']);
  });

  it('a lista so e pedida com dia e hora, e cada mudanca pede outra vez', async () => {
    simularRede({ horarios: HORAS, recolhas: () => [MORABEZA, PONTAO], cotacao: cotar() });
    montarColuna({ meta: { time_slots: SLOTS, price_private: 300 }, temPrivado: true });
    await escolherDia();
    await waitFor(() => expect(document.querySelector('[data-horario="09:00"]')).not.toBeNull());
    expect(pedidosRecolha()).toHaveLength(0);
    await escolherHora('09:00');
    expect(await screen.findByRole('group', { name: 'Onde o vamos buscar?' })).toBeInTheDocument();
    expect(pedidosRecolha()).toEqual([{ date: '2026-11-25', time: '09:00', mode: 'per_person', lang: 'pt' }]);
    await escolherHora('14:00');
    await waitFor(() => expect(pedidosRecolha()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Privado / grupo' }));
    await waitFor(() => expect(pedidosRecolha()).toHaveLength(3));
    expect(pedidosRecolha()[2]).toEqual({ date: '2026-11-25', time: '14:00', mode: 'private', lang: 'pt' });
    /* outro dia: a hora sai e nao se pede a lista do dia novo com a hora antiga */
    await escolherDia('2026-11-27');
    await waitFor(() => expect(document.querySelector('[data-horario="09:00"]')).not.toBeNull());
    expect(pedidosRecolha()).toHaveLength(3);
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('com opcoes e em ingles, o pedido leva option e lang', async () => {
    simularRede({ recolhas: () => [MORABEZA, PONTAO], cotacao: cotar() });
    montarColuna({ lang: 'en', meta: { options: [{ id: 'jipe', name_pt: 'Jipe', type: 'per_vehicle', price: 80, seats: 4 }] } });
    await escolherDia();
    expect(await screen.findByRole('group', { name: 'Where should we pick you up?' })).toBeInTheDocument();
    expect(pedidosRecolha()).toEqual([{ date: '2026-11-25', mode: 'per_person', option: 'jipe', lang: 'en' }]);
  });

  it('uma resposta atrasada da hora anterior e ignorada', async () => {
    let largar;
    simularRede({ horarios: HORAS, cotacao: cotar(), recolhas: (p) => (p.get('time') === '09:00'
      ? new Promise((r) => { largar = () => r([{ ...MORABEZA, name: 'Da hora antiga' }, PONTAO]); })
      : [MORABEZA, PONTAO]) });
    montarColuna({ meta: { time_slots: SLOTS } });
    await escolherDia();
    await escolherHora('09:00');
    await waitFor(() => expect(largar).toBeTypeOf('function'));
    await escolherHora('14:00');
    await opcao('Morabeza');
    largar();
    await pausa(20);
    expect(screen.queryByText('Da hora antiga')).toBeNull();
    expect(await opcao('Morabeza')).toBeInTheDocument();
  });

  it('recolha obrigatoria: sem escolha nao reserva nem mostra erro no preco; com escolha vai na cotacao e na seleccao', async () => {
    simularRede({ recolhas: () => [MORABEZA, PONTAO], cotacao: cotar() });
    const onReservar = vi.fn();
    montarColuna({ onReservar });
    await escolherDia();
    const morabeza = await opcao('Morabeza');
    expect(screen.queryByRole('radio', { name: /ponto de encontro/ })).toBeNull();
    await pausa(350);
    expect(within(preco()).getAllByText('€90')).toHaveLength(2);
    expect(within(preco()).queryByRole('alert')).toBeNull();
    expect(morabeza).not.toBeChecked();
    expect(reservar()).toBeDisabled();

    fireEvent.click(morabeza);
    expect(await within(preco()).findByText('Recolha × 2')).toBeInTheDocument();
    expect(within(preco()).getByText('€10')).toBeInTheDocument();
    expect(within(preco()).getByText('€100')).toBeInTheDocument();
    expect(new URL(chamadas('/quote').pop()).searchParams.get('pickup')).toBe('p1');
    expect(morabeza).toBeChecked();
    await waitFor(() => expect(reservar()).toBeEnabled());
    fireEvent.click(reservar());
    expect(onReservar.mock.calls[0][0]).toMatchObject({
      pickupPointId: 'p1', pickup: { name: 'Hotel Morabeza', time: '08:30' }, quote: { total: 100 },
    });
  });

  it('em ingles a linha da recolha tem rotulo em ingles', async () => {
    simularRede({ recolhas: () => [MORABEZA, PONTAO], cotacao: cotar() });
    montarColuna({ lang: 'en' });
    await escolherDia();
    fireEvent.click(await opcao('Morabeza'));
    expect(await within(preco()).findByText('Pickup × 2')).toBeInTheDocument();
  });

  it('com ponto de encontro: nada vem escolhido, e escolhe-lo reserva sem local', async () => {
    simularRede({ recolhas: () => [MORABEZA], cotacao: cotar(false) });
    const onReservar = vi.fn();
    montarColuna({ onReservar, meta: { meeting_point: ' Praia de Santa Maria ' } });
    await escolherDia();
    const ponto = await opcao('Vou ter ao ponto de encontro');
    expect(ponto.closest('label')).toHaveTextContent('Praia de Santa Maria');
    await pausa(350);
    expect(ponto).not.toBeChecked();
    expect(await opcao('Morabeza')).not.toBeChecked();
    expect(reservar()).toBeDisabled();
    fireEvent.click(ponto);
    expect(ponto).toBeChecked();
    await waitFor(() => expect(reservar()).toBeEnabled());
    chamadas('/quote').forEach((u) => expect(u).not.toContain('pickup'));
    fireEvent.click(reservar());
    expect(onReservar.mock.calls[0][0]).toMatchObject({ pickupPointId: null, pickup: null });
  });

  it('o servidor exige recolha: o ponto de encontro que a pagina ainda conhece nao se oferece', async () => {
    simularRede({ recolhas: () => [MORABEZA, PONTAO], cotacao: cotar(true) });
    montarColuna({ meta: { meeting_point: 'Praia' } });
    await escolherDia();
    await opcao('Morabeza');
    await waitFor(() => expect(screen.queryByRole('radio', { name: /ponto de encontro/ })).toBeNull());
    /* e nao volta a aparecer com um local escolhido */
    fireEvent.click(await opcao('Morabeza'));
    await waitFor(() => expect(reservar()).toBeEnabled());
    expect(screen.queryByRole('radio', { name: /ponto de encontro/ })).toBeNull();
  });

  it('uma so escolha possivel fica escolhida', async () => {
    simularRede({ recolhas: () => [{ ...PONTAO, remaining: 0 }, MORABEZA], cotacao: cotar() });
    montarColuna();
    await escolherDia();
    await waitFor(async () => expect(await opcao('Morabeza')).toBeChecked());
    await waitFor(() => expect(reservar()).toBeEnabled());
    expect(within(preco()).getByText('€100')).toBeInTheDocument();
  });

  it('escolha automatica de um local: sai quando passa a haver mais do que uma possivel', async () => {
    simularRede({ cotacao: cotar(), recolhas: (p) => (p.get('date') === '2026-11-25' ? [{ ...PONTAO, remaining: 0 }, MORABEZA] : [PONTAO, MORABEZA]) });
    montarColuna();
    await escolherDia();
    await waitFor(async () => expect(await opcao('Morabeza')).toBeChecked());
    await waitFor(() => expect(within(preco()).getByText('€100')).toBeInTheDocument());
    await escolherDia('2026-11-27');
    await waitFor(async () => expect(await opcao('Pontão')).toBeEnabled());
    expect(await opcao('Morabeza')).not.toBeChecked();
    expect(await opcao('Pontão')).not.toBeChecked();
    expect(screen.queryByText(/já não está disponível/)).toBeNull();
    await waitFor(() => expect(within(preco()).queryByText('Recolha × 2')).toBeNull());
    expect(chamadas('/quote').pop()).not.toContain('pickup');
    expect(reservar()).toBeDisabled();
    /* e volta a ficar feita quando volta a ser a unica */
    await escolherDia();
    await waitFor(async () => expect(await opcao('Morabeza')).toBeChecked());
  });

  it('ponto de encontro escolhido por ser o unico: sai quando um local volta a caber no grupo', async () => {
    simularRede({ recolhas: () => [{ ...MORABEZA, remaining: 1 }], cotacao: cotar(false) });
    montarColuna({ meta: { meeting_point: 'Praia' } });
    await escolherDia();
    const ponto = await opcao('Vou ter ao ponto de encontro');
    await waitFor(() => expect(ponto).toBeChecked());
    await waitFor(() => expect(reservar()).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Menos adultos' }));
    await waitFor(async () => expect(await opcao('Morabeza')).toBeEnabled());
    expect(ponto).not.toBeChecked();
    expect(await opcao('Morabeza')).not.toBeChecked();
    await pausa(350);
    expect(reservar()).toBeDisabled();
  });

  it.each([
    ['feita entre dois locais', '2026-11-27'],
    ['confirmada com um toque quando era a unica', '2026-11-25'],
  ])('escolha do cliente, %s: fica quando ha mais do que uma possivel', async (_, primeiroDia) => {
    simularRede({ cotacao: cotar(), recolhas: (p) => (p.get('date') === '2026-11-25' ? [{ ...PONTAO, remaining: 0 }, MORABEZA] : [PONTAO, MORABEZA]) });
    montarColuna();
    await escolherDia(primeiroDia);
    fireEvent.click(await opcao('Morabeza'));
    await waitFor(() => expect(reservar()).toBeEnabled());
    await escolherDia('2026-11-25');
    await waitFor(async () => expect(await opcao('Pontão')).toBeDisabled());
    await escolherDia('2026-11-27');
    await waitFor(async () => expect(await opcao('Pontão')).toBeEnabled());
    expect(await opcao('Morabeza')).toBeChecked();
    await waitFor(() => expect(reservar()).toBeEnabled());
  });

  it('"Reservar" nunca fica activo com o preco de outra escolha', async () => {
    simularRede({ recolhas: () => [MORABEZA], cotacao: cotar(false) });
    const vistos = [];
    render(
      <Profiler id="coluna" onRender={() => {
        const r = screen.queryByRole('radio', { name: /Morabeza/ });
        if (r?.checked && !reservar().disabled) vistos.push(!!within(preco()).queryByText('€100'));
      }}>
        <ReservaActividade api={API} slug="demo" unit={UNIDADE} meta={{ meeting_point: 'Praia' }} lang="pt"
          formatarPreco={(v) => `€${v}`} desde={{ valor: 45, porGrupo: false }} temPrivado={false} onReservar={() => {}}/>
      </Profiler>
    );
    await escolherDia();
    fireEvent.click(await opcao('Vou ter ao ponto de encontro'));
    await waitFor(() => expect(reservar()).toBeEnabled());
    fireEvent.click(await opcao('Morabeza'));
    await waitFor(() => expect(within(preco()).getByText('€100')).toBeInTheDocument());
    await waitFor(() => expect(reservar()).toBeEnabled());
    expect(vistos.length).toBeGreaterThan(0);
    expect(vistos).not.toContain(false);
  });

  it('o local escolhido que deixa de caber no grupo e dito e bloqueia ate outra escolha', async () => {
    simularRede({ recolhas: () => [{ ...MORABEZA, remaining: 2 }, PONTAO], cotacao: cotar() });
    montarColuna();
    await escolherDia();
    fireEvent.click(await opcao('Morabeza'));
    await waitFor(() => expect(reservar()).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Mais adultos' }));
    expect(await screen.findByText(/«Hotel Morabeza» já não está disponível para esta reserva/)).toHaveAttribute('role', 'alert');
    expect(await opcao('Morabeza')).toBeDisabled();
    await pausa(700);
    /* o preco deixa de contar com ele */
    expect(chamadas('/quote').pop()).not.toContain('pickup');
    expect(within(preco()).queryByText('Recolha × 2')).toBeNull();
    expect(reservar()).toBeDisabled();
    fireEvent.click(await opcao('Pontão'));
    expect(screen.queryByText(/já não está disponível/)).toBeNull();
    await waitFor(() => expect(reservar()).toBeEnabled());
  });

  it('o local escolhido que nao existe na hora nova tambem', async () => {
    simularRede({ horarios: HORAS, cotacao: cotar(), recolhas: (p) => (p.get('time') === '09:00' ? [MORABEZA, PONTAO] : [PONTAO]) });
    montarColuna({ meta: { time_slots: SLOTS } });
    await escolherDia();
    await escolherHora('09:00');
    fireEvent.click(await opcao('Morabeza'));
    await escolherHora('14:00');
    expect(await screen.findByText(/«Hotel Morabeza» já não está disponível/)).toBeInTheDocument();
    /* o unico que sobra nao fica escolhido no lugar dele */
    expect(await opcao('Pontão')).not.toBeChecked();
    expect(reservar()).toBeDisabled();
  });

  it('a actividade deixou de ter locais: "Sem recolha" e a escolha que falta', async () => {
    let locais = [MORABEZA, PONTAO];
    simularRede({ horarios: HORAS, recolhas: () => locais, cotacao: cotar(false) });
    montarColuna({ meta: { time_slots: SLOTS } });
    await escolherDia();
    await escolherHora('09:00');
    fireEvent.click(await opcao('Morabeza'));
    locais = [];
    await escolherHora('14:00');
    const sem = await opcao('Sem recolha');
    expect(reservar()).toBeDisabled();
    fireEvent.click(sem);
    await waitFor(() => expect(reservar()).toBeEnabled());
  });

  it('a cotacao recusa o local (INVALID_PICKUP): pede a lista outra vez e bloqueia', async () => {
    let locais = [MORABEZA, PONTAO];
    simularRede({ recolhas: () => locais, cotacao: (p) => {
      if (p.get('pickup') !== 'p1') return cotar()(p);
      locais = [PONTAO];
      return { ...COTACAO, error: INVALIDA };
    } });
    montarColuna();
    await escolherDia();
    fireEvent.click(await opcao('Morabeza'));
    expect(await screen.findByText(/«Hotel Morabeza» já não está disponível/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('radio', { name: /Morabeza/ })).toBeNull());
    expect(pedidosRecolha()).toHaveLength(2);
    expect(within(preco()).queryByRole('alert')).toBeNull();
    expect(reservar()).toBeDisabled();
    await pausa(700);
    expect(pedidosRecolha()).toHaveLength(2);
  });

  const SEM_SABER = {
    pt: 'Não foi possível verificar se esta actividade tem recolha. Pode reservar sem recolha ou tentar de novo.',
    en: 'We could not check whether this activity offers pickup. You can book without pickup or try again.',
  };
  it('lista que falha e cotacao sem exigir recolha: avisa e deixa reservar sem recolha', async () => {
    const falhar = { recolhas: true };
    const onReservar = vi.fn();
    simularRede({ falhar, cotacao: cotar(false) });
    montarColuna({ onReservar });
    await escolherDia();
    expect(await screen.findByText(SEM_SABER.pt)).toBeInTheDocument();
    await waitFor(() => expect(reservar()).toBeEnabled());
    fireEvent.click(reservar());
    expect(onReservar.mock.calls[0][0]).not.toHaveProperty('pickupPointId');
    falhar.recolhas = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(screen.queryByText(/recolha/)).toBeNull());
    await waitFor(() => expect(reservar()).toBeEnabled());
  });

  it('o mesmo aviso em ingles', async () => {
    simularRede({ falhar: { recolhas: true }, cotacao: cotar(false) });
    montarColuna({ lang: 'en' });
    await escolherDia();
    expect(await screen.findByText(SEM_SABER.en)).toBeInTheDocument();
  });

  it('lista que falha com a cotacao a exigir recolha: nao diz que se pode reservar, e bloqueia', async () => {
    const falhar = { recolhas: true };
    simularRede({ falhar, cotacao: cotar(), recolhas: () => [MORABEZA, PONTAO] });
    montarColuna();
    await escolherDia();
    expect(await screen.findByText('Não foi possível carregar os locais de recolha')).toBeInTheDocument();
    await pausa(350);
    expect(screen.queryByText(SEM_SABER.pt)).toBeNull();
    expect(reservar()).toBeDisabled();
    falhar.recolhas = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await opcao('Morabeza')).toBeInTheDocument();
  });

  it('lista que falha com um local ja escolhido: continua bloqueada', async () => {
    const falhar = { recolhas: false };
    simularRede({ falhar, cotacao: cotar(false), recolhas: () => [MORABEZA, PONTAO] });
    montarColuna({ meta: { meeting_point: 'Praia' } });
    await escolherDia();
    fireEvent.click(await opcao('Morabeza'));
    await waitFor(() => expect(reservar()).toBeEnabled());
    falhar.recolhas = true;
    await escolherDia('2026-11-27');
    expect(await screen.findByText('Não foi possível carregar os locais de recolha')).toBeInTheDocument();
    await pausa(350);
    expect(reservar()).toBeDisabled();
  });

  it('a hora escolhida ja nao existe: diz qual, e pede outra vez os dias e as horas', async () => {
    const horarios = { ...HORAS };
    simularRede({ horarios, falhar: { recolhasSemHora: (p) => p.get('time') === '09:00' }, recolhas: () => [MORABEZA, PONTAO], cotacao: cotar() });
    montarColuna({ meta: { time_slots: SLOTS } });
    await escolherDia();
    await waitFor(() => expect(document.querySelector('[data-horario="09:00"]')).toBeEnabled());
    horarios['2026-11-25'] = [livre('14:00'), livre('16:00')];
    await escolherHora('09:00');
    expect(await screen.findByText('A hora das 09:00 já não está disponível. Escolha outra hora ou outro dia.')).toHaveAttribute('role', 'alert');
    await waitFor(() => expect(document.querySelector('[data-horario="16:00"]')).toBeEnabled());
    expect(document.querySelector('[data-horario="09:00"]')).toBeNull();
    expect(chamadas('/availability-month')).toHaveLength(2);
    expect(screen.queryByText(/Não foi possível/)).toBeNull();
    expect(reservar()).toBeDisabled();
    await escolherHora('14:00');
    expect(await opcao('Morabeza')).toBeInTheDocument();
    expect(screen.queryByText(/já não está disponível/)).toBeNull();
  });

  it('a hora recusada continua na lista e e a unica: nao se escolhe sozinha outra vez, nem ha pedidos sem fim', async () => {
    simularRede({ horarios: { '2026-11-25': [livre('09:00')] }, falhar: { recolhasSemHora: () => true }, cotacao: cotar(false) });
    montarColuna({ meta: { time_slots: [{ time: '09:00' }] }, lang: 'en' });
    await escolherDia();
    expect(await screen.findByText('The 09:00 time is no longer available. Choose another time or another day.')).toBeInTheDocument();
    await pausa(700);
    expect(pedidosRecolha()).toHaveLength(1);
    expect(chamadas('/slot-availability')).toHaveLength(2);
    expect(reservar()).toBeDisabled();
  });

  it('recolha depois da hora da saida: a lista diz que e na vespera, com o dia', async () => {
    simularRede({ horarios: { '2026-11-25': [livre('05:00')] }, recolhas: () => [{ ...MORABEZA, pickup_time: '23:00' }, { ...PONTAO, pickup_time: '04:30' }], cotacao: cotar() });
    montarColuna({ meta: { time_slots: [{ time: '05:00' }] } });
    await escolherDia();
    expect((await opcao('Morabeza')).closest('label')).toHaveTextContent('Recolha às 23:00 na véspera (24 de novembro) · +€5 por pessoa');
    expect((await opcao('Pontão')).closest('label')).toHaveTextContent('Recolha às 04:30 · Grátis');
    cleanup();
    montarColuna({ meta: { time_slots: [{ time: '05:00' }] }, lang: 'en' });
    await escolherDia();
    expect((await opcao('Morabeza')).closest('label')).toHaveTextContent('Pickup at 23:00 the day before (24 November) · +€5 per person');
  });

  it('lista vazia com a cotacao a exigir recolha: conta como falha, nunca um bloqueio mudo', async () => {
    let locais = [];
    simularRede({ recolhas: () => locais, cotacao: cotar() });
    montarColuna();
    await escolherDia();
    expect(await screen.findByText('Não foi possível carregar os locais de recolha')).toBeInTheDocument();
    expect(reservar()).toBeDisabled();
    locais = [MORABEZA, PONTAO];
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await opcao('Morabeza')).toBeInTheDocument();
  });

  it('lista vazia e cotacao desactualizada: "Tentar de novo" pede tambem a cotacao', async () => {
    let obrigatoria = true;
    simularRede({ recolhas: () => [], cotacao: (p) => cotar(obrigatoria)(p) });
    montarColuna();
    await escolherDia();
    const falha = 'Não foi possível carregar os locais de recolha';
    expect(await screen.findByText(falha)).toBeInTheDocument();
    const antes = chamadas('/quote').length;
    obrigatoria = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(pedidosRecolha()).toHaveLength(2));
    await pausa(100);
    /* a lista ja chegou e a cotacao ainda nao: continua a carregar, sem repetir a falha */
    expect(screen.queryByText(falha)).toBeNull();
    expect(screen.getByText('A carregar os locais de recolha…')).toBeInTheDocument();
    await waitFor(() => expect(reservar()).toBeEnabled());
    expect(chamadas('/quote')).toHaveLength(antes + 1);
    expect(screen.queryByText(/locais de recolha/)).toBeNull();
  });

  it('preco a combinar com recolha paga: mostra a linha da recolha e nenhum total', async () => {
    simularRede({ recolhas: () => [MORABEZA, PONTAO], cotacao: (p) => {
      const c = cotar()(p);
      return { ...c, lines: c.lines.map((l) => (l.type === 'tour' ? { ...l, total: 0 } : l)), total: c.total - 90 };
    } });
    montarColuna({ unit: { ...UNIDADE, base_price: 0 }, desde: { valor: null } });
    await escolherDia();
    fireEvent.click(await opcao('Morabeza'));
    expect(await within(preco()).findByText('Recolha × 2')).toBeInTheDocument();
    expect(within(preco()).getByText('€10')).toBeInTheDocument();
    expect(within(preco()).getByText('Preço a combinar com o operador')).toBeInTheDocument();
    expect(within(preco()).queryByText('Total')).toBeNull();
  });
});
