/* Pagina publica, problemas medios (verificacao de 2026-12-08), do lado do ecra:
   cambio 110.265 (nao 110), formulario de contacto que so diz "enviada" quando o servidor aceitou,
   widget de disponibilidade sem dias passados, mesa de restaurante com o motivo da recusa e pagina
   de pagamento nao concluido com os textos certos. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import PublicBooking from '../pages/PublicBooking';
import BookingCancel from '../pages/BookingCancel';
import { RestaurantReservationSection } from '../components/restaurant/RestaurantReservationWidget';
import { hojeCaboVerde } from '../utils/hojeCaboVerde';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

function operador(extra = {}) {
  return {
    id: 'op1', name: 'Sal Aventura', slug: 'demo', operator_type: 'activity', business_name: 'Sal Aventura', tagline: 'Passeios',
    description: 'Descricao', email: 'ola@demo.cv', phone: '+238999', currency: 'EUR', cover_images: [], page_config: {},
    onboarding_complete: true, booking_open: true, ...extra,
  };
}
const PASSEIO = { id: 'u1', name: 'Passeio de buggy', description: 'x', unit_type: 'tour', base_price: 100, capacity: 8, images: [], pricing_rules: [], created_at: '2020-01-01T00:00:00Z' };

const resposta = (corpo, ok = true, status = ok ? 200 : 400) => Promise.resolve({ ok, status, json: () => Promise.resolve(corpo) });

function simularRede({ op = operador(), units = [PASSEIO], contacto = () => resposta({ message: 'ok' }) } = {}) {
  global.fetch = vi.fn((url, opts) => {
    const u = String(url);
    if (u.endsWith('/public/demo')) return resposta({ data: { operator: op, units } });
    if (u.endsWith('/public/demo/contact')) return contacto(opts);
    return resposta({ data: [] });
  });
}

function montar() {
  return render(
    <MemoryRouter initialEntries={['/book/demo']} future={FUTURE}>
      <Routes><Route path="/book/:slug" element={<PublicBooking />} /></Routes>
    </MemoryRouter>
  );
}

function dia(offset) {
  const d = new Date(`${hojeCaboVerde()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('sd-lang', 'pt');
  Element.prototype.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('cambio do escudo', () => {
  it('100 EUR em escudos usa 110,265 (11 027 CVE), nao 110', async () => {
    simularRede();
    montar();
    await screen.findAllByText('Passeio de buggy');
    fireEvent.click(screen.getAllByRole('button', { name: 'CVE' })[0]);
    expect((await screen.findAllByText(/11\s027 CVE/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/11\s000 CVE/)).toBeNull();
  });
});

describe('formulario de contacto', () => {
  async function enviar() {
    const seccao = await waitFor(() => { const s = document.querySelector('section#contacto'); if (!s) throw new Error('sem contacto'); return s; });
    fireEvent.change(seccao.querySelector('input[type="email"]'), { target: { value: 'ana@exemplo.cv' } });
    fireEvent.change(seccao.querySelector('textarea'), { target: { value: 'Têm lugar para 4?' } });
    fireEvent.submit(seccao.querySelector('form'));
    return seccao;
  }

  it('recusado pelo servidor: mostra o motivo, nao diz "enviada" e guarda o texto escrito', async () => {
    simularRede({ contacto: () => resposta({ error: 'Email inválido', code: 'INVALID_EMAIL' }, false) });
    montar();
    const seccao = await enviar();
    expect(await within(seccao).findByRole('alert')).toHaveTextContent('Email inválido Tente de novo ou contacte o operador directamente.');
    expect(within(seccao).queryByText('Mensagem enviada!')).toBeNull();
    expect(seccao.querySelector('textarea').value).toBe('Têm lugar para 4?');
  });

  it('sem rede: tambem explica, sem fingir sucesso', async () => {
    simularRede({ contacto: () => Promise.reject(new TypeError('Failed to fetch')) });
    montar();
    const seccao = await enviar();
    expect(await within(seccao).findByRole('alert')).toHaveTextContent('Tente de novo ou contacte o operador directamente.');
    expect(within(seccao).queryByText('Mensagem enviada!')).toBeNull();
  });

  it('aceite pelo servidor: "Mensagem enviada!"', async () => {
    simularRede();
    montar();
    const seccao = await enviar();
    expect(await within(seccao).findByText('Mensagem enviada!')).toBeInTheDocument();
  });
});

describe('disponibilidade em tempo real', () => {
  it('um dia passado escrito no campo nunca aparece disponivel e nem pergunta ao servidor', async () => {
    simularRede();
    montar();
    const titulo = await screen.findByText('Disponibilidade em Tempo Real');
    const seccao = titulo.closest('section');
    fireEvent.change(seccao.querySelector('input[type="date"]'), { target: { value: dia(-2) } });
    fireEvent.click(within(seccao).getByRole('button', { name: /Verificar disponibilidade/ }));
    expect(await within(seccao).findByText(`0 de 1 disponíveis em ${dia(-2)}`)).toBeInTheDocument();
    expect(global.fetch.mock.calls.filter(([u]) => String(u).includes('/availability?'))).toHaveLength(0);
  });
});

describe('mesa de restaurante', () => {
  const MESA = { id: 'm1', name: 'Mesa 1', unit_type: 'table', status: 'active', capacity: 4 };
  function montarMesa(rede) {
    global.fetch = vi.fn(rede);
    return render(<RestaurantReservationSection slug="demo" lang="pt" units={[MESA]} opCurrency="EUR" currency="EUR" />);
  }
  function escolher(data, hora) {
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: data } });
    const horas = document.querySelector('select');
    fireEvent.change(horas, { target: { value: hora || horas.querySelectorAll('option')[1]?.value } });
    fireEvent.click(screen.getByRole('button', { name: /Verificar|Ver mesas|Procurar/ }));
  }

  it('recusa do servidor (hora ja passada) mostra o motivo e nao "sem mesas"', async () => {
    montarMesa((url) => (String(url).includes('/restaurant-availability')
      ? resposta({ error: 'Esta hora já passou. Escolha outra hora.', code: 'TIME_IN_PAST' }, false)
      : resposta({ data: [] })));
    escolher(dia(0));
    expect(await screen.findByText('Esta hora já passou. Escolha outra hora.')).toBeInTheDocument();
  });

  it('dia passado escrito no campo: avisa sem perguntar ao servidor', async () => {
    montarMesa(() => resposta({ data: { tables: [] } }));
    escolher(dia(-1));
    expect(await screen.findByText('A data escolhida já passou.')).toBeInTheDocument();
    expect(global.fetch.mock.calls.filter(([u]) => String(u).includes('/restaurant-availability'))).toHaveLength(0);
  });
});

describe('pagamento nao concluido', () => {
  const montarCancel = (qs) => render(<MemoryRouter initialEntries={[`/book/cancel${qs}`]} future={FUTURE}><BookingCancel /></MemoryRouter>);

  it('erro=valor: diz que recebeu menos do que o total, nunca "cancelado"', () => {
    montarCancel('?res=r1&erro=valor');
    expect(screen.getByRole('heading', { name: 'Pagamento incompleto' })).toBeInTheDocument();
    expect(screen.getByText(/Recebemos um pagamento inferior ao total da reserva/)).toBeInTheDocument();
    expect(screen.queryByText(/foi cancelado ou não pôde/)).toBeNull();
  });

  it('erro=processamento: nao diz "nao houve cobranca" e pede para nao pagar de novo', () => {
    montarCancel('?res=r1&erro=processamento');
    expect(screen.getByRole('heading', { name: 'Estado do pagamento por confirmar' })).toBeInTheDocument();
    expect(screen.getByText(/Se o cartão foi debitado, não pague de novo/)).toBeInTheDocument();
    expect(screen.queryByText(/Não houve qualquer cobrança/)).toBeNull();
  });

  it('em ingles', () => {
    localStorage.setItem('sd-lang', 'en');
    montarCancel('?res=r1&erro=processamento');
    expect(screen.getByRole('heading', { name: 'Payment status unknown' })).toBeInTheDocument();
  });
});
