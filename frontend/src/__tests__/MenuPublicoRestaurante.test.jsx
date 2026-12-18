/* Menu publico do restaurante (verificacao do Menu digital, 2026-12-18):
   - um prato nao e "por pessoa" (o menu de degustacao e);
   - o menu de degustacao tem nome e pratos em ingles para o cliente ingles (senao, o portugues);
   - os pratos em destaque vem primeiro na categoria, com a etiqueta Destaque/Featured;
   - as notas do pedido na mesa tem o limite que o servidor ja aplica (500 e 200). */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import PublicBooking from '../pages/PublicBooking';

const FUTURE = { v7_startTransition: true, v7_relativeSplatPath: true };

const OP = {
  id: 'op1', name: 'Sabor do Sal', slug: 'demo', operator_type: 'restaurant', business_name: 'Sabor do Sal', tagline: 'Peixe',
  description: 'Restaurante', email: 'ola@demo.cv', phone: '+238999', currency: 'EUR', cover_images: [], page_config: {},
  onboarding_complete: true, booking_open: true,
};
const base = { pricing_rules: [], images: [], capacity: 1, status: 'active', created_at: '2020-01-01T00:00:00Z' };
const MESA = { ...base, id: 'mesa1', name: 'Mesa 1', unit_type: 'table', base_price: 0, capacity: 4, description: JSON.stringify({ number: 1 }) };
const SOPA = { ...base, id: 'sopa', name: 'Sopa de peixe', unit_type: 'menu_item', base_price: 12, description: JSON.stringify({ category: 'pratos_principais' }) };
const ATUM = {
  ...base, id: 'atum', name: 'Atum grelhado', unit_type: 'menu_item', base_price: 18,
  description: JSON.stringify({ category: 'pratos_principais', featured: true, name_en: 'Grilled tuna' }),
};
const DEGUST = {
  ...base, id: 'degust', name: 'Menu do Chef', unit_type: 'tasting_menu', base_price: 45,
  description: JSON.stringify({ name_en: 'Chef menu', desc_pt: 'Cinco pratos', items: [{ name_pt: 'Entrada', name_en: 'Starter' }, { name_pt: 'Cachupa' }] }),
};
const UNITS = [MESA, SOPA, ATUM, DEGUST];

const resposta = (corpo) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(corpo) });

function montar(caminho = '/book/demo') {
  global.fetch = vi.fn((url) => {
    const u = String(url);
    if (u.endsWith('/public/demo')) return resposta({ data: { operator: OP, units: UNITS } });
    return resposta({ data: [] });
  });
  return render(
    <MemoryRouter initialEntries={[caminho]} future={FUTURE}>
      <Routes>
        <Route path="/book/:slug" element={<PublicBooking />} />
        <Route path="/book/:slug/mesa/:tableId" element={<PublicBooking />} />
      </Routes>
    </MemoryRouter>
  );
}

async function seccaoMenu(nomePrato) {
  const prato = await screen.findByText(nomePrato);
  return prato.closest('section#menu');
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

describe('menu publico do restaurante', () => {
  it('um prato mostra o preco sem "/pessoa"; o menu de degustacao continua por pessoa', async () => {
    montar();
    const menu = await seccaoMenu('Sopa de peixe');
    expect(within(menu).getByText('€12')).toBeInTheDocument();
    expect(within(menu).getByText('€18')).toBeInTheDocument();
    expect(within(menu).getByText('€45/pessoa')).toBeInTheDocument();
    expect(within(menu).queryByText('€12/pessoa')).toBeNull();
  });

  it('os pratos em destaque vem primeiro na categoria e tem a etiqueta Destaque', async () => {
    montar();
    const menu = await seccaoMenu('Sopa de peixe');
    const nomes = within(menu).getAllByText(/Sopa de peixe|Atum grelhado/).map((e) => e.textContent);
    expect(nomes).toEqual(['Atum grelhado', 'Sopa de peixe']);
    expect(within(menu).getAllByText('Destaque')).toHaveLength(1);
  });

  it('em ingles o menu de degustacao usa o nome e os pratos em ingles, com o portugues quando falta', async () => {
    localStorage.setItem('sd-lang', 'en');
    montar();
    const menu = await seccaoMenu('Chef menu');
    expect(within(menu).queryByText('Menu do Chef')).toBeNull();
    expect(within(menu).getByText('Starter · Cachupa')).toBeInTheDocument();
    expect(within(menu).getByText('Featured')).toBeInTheDocument();
    expect(within(menu).getByText('€45/person')).toBeInTheDocument();
  });
});

describe('pedido a partir da mesa', () => {
  it('sem "/pessoa" nos pratos, destaque primeiro e limites nas notas', async () => {
    montar('/book/demo/mesa/mesa1');
    const menu = await seccaoMenu('Sopa de peixe');
    expect(within(menu).getByText('€12')).toBeInTheDocument();
    expect(within(menu).getByText('€45/pessoa')).toBeInTheDocument();
    const nomes = within(menu).getAllByText(/^(Sopa de peixe|Atum grelhado)$/).map((e) => e.textContent);
    expect(nomes[0]).toBe('Atum grelhado');

    const cartaoSopa = within(menu).getByText('Sopa de peixe').closest('div.flex.gap-3');
    fireEvent.click(within(cartaoSopa).getByRole('button', { name: '+' }));
    expect(within(menu).getByPlaceholderText('Nota (opcional, ex: sem cebola)')).toHaveAttribute('maxLength', '200');
    expect(within(menu).getByPlaceholderText('Notas gerais do pedido (opcional)')).toHaveAttribute('maxLength', '500');
  });

  it('em ingles o menu de degustacao tem o nome em ingles na mesa', async () => {
    localStorage.setItem('sd-lang', 'en');
    montar('/book/demo/mesa/mesa1');
    const menu = await seccaoMenu('Chef menu');
    expect(within(menu).getByText('Starter · Cachupa')).toBeInTheDocument();
  });
});
