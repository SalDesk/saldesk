/* Pagina publica, problemas pequenos (verificacao de 2026-12-08), do lado do ecra:
   contador de visitas e "Mais Popular" so com dados reais, sem "Sem cartao de credito",
   plurais, data das avaliacoes, tipo de operador em ingles, duracao e "/pessoa" nos cartoes,
   idiomas tirados dos servicos e erros do servidor na lingua do turista. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import PublicBooking from '../pages/PublicBooking';
import { erroDoServidor } from '../utils/mensagemErro';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

function operador(extra = {}) {
  return {
    id: 'op1', name: 'Sal Aventura', slug: 'demo', operator_type: 'activity', business_name: 'Sal Aventura', tagline: 'Passeios',
    description: 'Descricao', email: 'ola@demo.cv', phone: '+238999', currency: 'EUR', cover_images: [], page_config: {},
    onboarding_complete: true, booking_open: true, ...extra,
  };
}
const unidade = (id, nome, extra = {}) => ({
  id, name: nome, description: 'Texto', unit_type: 'tour', base_price: 50, capacity: 8, images: [],
  pricing_rules: [], created_at: '2020-01-01T00:00:00Z', ...extra,
});
const resposta = (corpo) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(corpo) });

function simularRede({ op = operador(), units = [unidade('u1', 'Passeio de buggy')], stats, reviews = [] } = {}) {
  global.fetch = vi.fn((url) => {
    const u = String(url);
    if (u.endsWith('/public/demo')) return resposta({ data: { operator: op, units, ...(stats ? { stats } : {}) } });
    if (u.endsWith('/public/demo/reviews')) return resposta({ data: reviews });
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

describe('contador de visitas', () => {
  it('sem numero real do servidor nao mostra contador nenhum', async () => {
    simularRede();
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(document.body.textContent).not.toMatch(/viram esta página|visitas a esta página/);
  });

  it('com poucas visitas reais (menos de 5) continua escondido', async () => {
    simularRede({ stats: { views_today: 3 } });
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(document.body.textContent).not.toMatch(/visitas a esta página/);
  });

  it('com visitas reais mostra o numero que o servidor contou', async () => {
    simularRede({ stats: { views_today: 12 } });
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(document.body.textContent).toMatch(/12 visitas a esta página hoje/);
    expect(document.body.textContent).not.toMatch(/pessoas viram/);
  });
});

describe('"Mais Popular"', () => {
  const duas = [unidade('u1', 'Passeio A'), unidade('u2', 'Passeio B')];

  it('sem servico mais reservado nao aparece em lado nenhum', async () => {
    simularRede({ units: duas });
    montar();
    await screen.findAllByText('Passeio A');
    expect(screen.queryAllByText('Mais Popular')).toHaveLength(0);
  });

  it('aparece so no servico que o servidor indica como mais reservado', async () => {
    simularRede({ units: duas, stats: { popular_unit_id: 'u2' } });
    montar();
    await screen.findAllByText('Passeio A');
    const selos = screen.getAllByText('Mais Popular');
    expect(selos.length).toBeGreaterThan(0);
    selos.forEach((s) => {
      const cartao = s.closest('[class*="cursor-pointer"]');
      expect(cartao.textContent).toContain('Passeio B');
      expect(cartao.textContent).not.toContain('Passeio A');
    });
  });
});

describe('textos da pagina', () => {
  it('nao promete "Sem cartão de crédito" ao turista', async () => {
    simularRede();
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(document.body.textContent).not.toMatch(/Sem cartão de crédito/);
  });

  it('1 avaliacao no singular e a data por extenso, nao AAAA-MM-DD', async () => {
    simularRede({ reviews: [{ id: 'r1', rating: 5, comment: 'Excelente', author_name: 'Ana', created_at: '2026-11-30T10:00:00Z' }] });
    montar();
    await screen.findAllByText('Passeio de buggy');
    await screen.findByText('Excelente');
    const texto = document.body.textContent;
    expect(texto).not.toMatch(/\b1 avaliações/);
    expect(texto).toMatch(/\b1 avaliação\b/);
    expect(texto).not.toContain('2026-11-30');
    expect(texto).toMatch(/30 de novembro de 2026/);
  });

  it('com 1 servico o contador diz "serviço disponível" no singular', async () => {
    simularRede({ stats: { views_today: 9 } });
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(document.body.textContent).not.toMatch(/\b1 serviços/);
  });

  it('em ingles o tipo de operador aparece traduzido (Activity)', async () => {
    localStorage.setItem('sd-lang', 'en');
    simularRede();
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(screen.getAllByText('Activity').length).toBeGreaterThan(0);
    expect(screen.queryByText('Actividade')).toBeNull();
  });

  it('em ingles o autor sem nome aparece como "Guest"', async () => {
    localStorage.setItem('sd-lang', 'en');
    simularRede({ reviews: [{ id: 'r1', rating: 4, comment: 'Nice', author_name: null, created_at: '2026-11-30T10:00:00Z' }] });
    montar();
    await screen.findByText('Nice');
    expect(screen.getByText('Guest')).toBeTruthy();
  });
});

describe('cartoes dos servicos', () => {
  it('mostra a duracao guardada nos dados do passeio (duration em horas) e "/pessoa"', async () => {
    simularRede({ units: [unidade('u1', 'Passeio de buggy', { description: JSON.stringify({ desc_pt: 'Texto', duration: 2 }), price_unit: 'person' })] });
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(screen.getAllByText('2 h').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/€50\/pessoa/).length).toBeGreaterThan(0);
    expect(document.body.textContent).toMatch(/Aproximadamente 2 h\./);
  });

  it('duration_minutes curto aparece em minutos', async () => {
    simularRede({ units: [unidade('u1', 'Passeio de buggy', { duration_minutes: 45 })] });
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(screen.getAllByText('45 min').length).toBeGreaterThan(0);
  });
});

describe('idiomas do operador', () => {
  it('vem das linguas dos servicos, nao "PT · EN" fixo', async () => {
    simularRede({ units: [unidade('u1', 'Passeio de buggy', { description: JSON.stringify({ desc_pt: 'Texto', languages: ['PT', 'FR'] }) })] });
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(screen.getByText('PT · FR')).toBeTruthy();
    expect(screen.queryByText('PT · EN')).toBeNull();
  });

  it('sem linguas nos servicos nao inventa idiomas', async () => {
    simularRede();
    montar();
    await screen.findAllByText('Passeio de buggy');
    expect(screen.queryByText('PT · EN')).toBeNull();
  });
});

describe('erroDoServidor', () => {
  it('em portugues usa o texto do servidor', () => {
    expect(erroDoServidor({ error: 'Código expirado', code: 'INVALID_VOUCHER' }, 'pt', 'x')).toBe('Código expirado');
  });
  it('em ingles prefere message_en', () => {
    expect(erroDoServidor({ error: 'Sem vagas', message_en: 'No availability', code: 'UNAVAILABLE' }, 'en', 'x')).toBe('No availability');
  });
  it('em ingles sem message_en traduz pelo codigo, nunca mostra o portugues', () => {
    const msg = erroDoServidor({ error: 'A data escolhida já passou.', code: 'DATE_IN_PAST' }, 'en', 'fallback');
    expect(msg).toBe('The selected date is in the past.');
  });
  it('em ingles sem codigo conhecido usa o texto de recurso', () => {
    expect(erroDoServidor({ error: 'Erro qualquer' }, 'en', 'Could not submit')).toBe('Could not submit');
  });
  it('sem corpo usa o texto de recurso', () => {
    expect(erroDoServidor(null, 'pt', 'Erro ao submeter')).toBe('Erro ao submeter');
  });
});
