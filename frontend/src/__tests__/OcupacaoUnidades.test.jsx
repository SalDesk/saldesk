import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import OcupacaoUnidades from '../components/dashboard/OcupacaoUnidades';
import { mapaUnidades } from '../pages/dashboard/estadiasLogic';
import useUiStore from '../store/uiStore';

const HOJE = '2026-11-29';
const DIAS = Array.from({ length: 14 }, (_, i) => new Date(Date.UTC(2026, 10, 29 + i)).toISOString().slice(0, 10));

const UNIDADES = [
  { id: 'q1', name: 'Quarto 1', status: 'active' },
  { id: 'q2', name: 'Quarto 2', status: 'active' },
  { id: 'q3', name: 'Quarto 3', status: 'active' },
  { id: 'q4', name: 'Quarto 4', status: 'inactive' },
];
const RESERVAS = [
  { id: 'r1', unit_id: 'q1', check_in: '2026-11-28', check_out: '2026-11-30', status: 'confirmed' },
  { id: 'r2', unit_id: 'q2', check_in: '2026-11-29', check_out: '2026-12-01', status: 'confirmed' },
];
const MAPA = mapaUnidades(RESERVAS, UNIDADES, DIAS, HOJE);

const tokens = (el) => el.className.split(/\s+/);

beforeEach(() => useUiStore.setState({ lang: 'pt' }));

describe('OcupacaoUnidades (mapa dos quartos)', () => {
  it('e uma tabela com legenda, uma linha de total e uma por quarto', () => {
    render(<OcupacaoUnidades mapa={MAPA} dias={DIAS} />);
    const tabela = screen.getByRole('table', { name: 'Quartos ocupados por noite nos próximos 14 dias' });
    const corpo = tabela.querySelector('tbody');
    expect(within(corpo).getAllByRole('row')).toHaveLength(4);
    expect(within(tabela).getAllByRole('columnheader')).toHaveLength(15);
    expect(tabela.parentElement.className).toContain('overflow-x-auto');
    expect(tokens(tabela)).toContain('min-w-[760px]');
  });

  it('o total do dia 29 mostra 67% e cada quarto tem ocupado ou livre', () => {
    render(<OcupacaoUnidades mapa={MAPA} dias={DIAS} />);
    const total = screen.getByRole('row', { name: /Ocupação/ });
    expect(within(total).getAllByText('67%').length).toBeGreaterThan(0);
    const q1 = screen.getByRole('row', { name: /Quarto 1/ });
    const celulas = within(q1).getAllByTitle(/Ocupado|Livre/);
    expect(celulas[0].getAttribute('title')).toBe('Ocupado');
    expect(tokens(celulas[0])).toContain('bg-ocean-700');
    expect(celulas[1].getAttribute('title')).toBe('Livre');
    expect(tokens(celulas[1])).toContain('bg-ocean-50');
  });

  it('o cabecalho do dia le-se com o dia da semana por extenso e o fim de semana e mais escuro', () => {
    render(<OcupacaoUnidades mapa={MAPA} dias={DIAS} />);
    const cab = screen.getAllByRole('columnheader').slice(1);
    expect(cab[0]).toHaveAccessibleName('domingo, 29');
    expect(tokens(cab[0])).toContain('text-n-900');
    expect(tokens(cab[1])).toContain('text-n-500');
  });

  it('tem legenda Livre e Ocupado', () => {
    render(<OcupacaoUnidades mapa={MAPA} dias={DIAS} />);
    const legenda = screen.getByTestId('unidades-legenda');
    expect(legenda).toHaveTextContent('Livre');
    expect(legenda).toHaveTextContent('Ocupado');
  });

  it('sem quartos activos diz-o', () => {
    render(<OcupacaoUnidades mapa={{ linhas: [], total: [] }} dias={DIAS} />);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText('Ainda não há quartos activos.')).toBeInTheDocument();
  });

  it('compacto mostra sete barras com a percentagem total', () => {
    render(<OcupacaoUnidades compacto mapa={MAPA} dias={DIAS.slice(0, 7)} />);
    expect(screen.getByRole('heading', { name: 'Próximos 7 dias' })).toBeInTheDocument();
    const barras = screen.getAllByRole('img');
    expect(barras).toHaveLength(7);
    expect(barras[0].getAttribute('aria-label')).toMatch(/67%$/);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('cortada mostra a nota e nenhuma percentagem', () => {
    render(<OcupacaoUnidades mapa={MAPA} dias={DIAS} cortada />);
    expect(screen.getByText(/Lista possivelmente incompleta/)).toBeInTheDocument();
    expect(screen.getByRole('table').textContent).not.toMatch(/%/);
  });

  it('erro mostra o texto do erro', () => {
    render(<OcupacaoUnidades mapa={{ linhas: [], total: [] }} dias={DIAS} erro="Falhou" />);
    expect(screen.getByText('Falhou')).toBeInTheDocument();
    expect(screen.queryByText('Ainda não há quartos activos.')).toBeNull();
  });

  it('em ingles o titulo sai em ingles', () => {
    useUiStore.setState({ lang: 'en' });
    render(<OcupacaoUnidades mapa={MAPA} dias={DIAS} />);
    expect(screen.getByRole('heading', { name: 'Rooms over the next 14 days' })).toBeInTheDocument();
  });

  it('as etiquetas dos dias usam o dia da semana abreviado (3 letras) em pt', () => {
    const { container } = render(<OcupacaoUnidades compacto mapa={MAPA} dias={DIAS.slice(0, 7)} />);
    const texto = container.textContent;
    expect(texto).toContain('dom');
    expect(texto.toLowerCase()).not.toContain('domingo');
  });
  it('rentacar: titulo das viaturas e celula Na rua', () => {
    const unidades = [{ id: 'v1', name: 'Fiat Panda', status: 'active' }];
    const reservas = [{ id: 'c1', unit_id: 'v1', check_in: '2026-11-29', check_out: '2026-11-30', status: 'confirmed' }];
    const mapa = mapaUnidades(reservas, unidades, DIAS, HOJE, 'dia');
    render(<OcupacaoUnidades mapa={mapa} dias={DIAS} tipo="rentacar" />);
    expect(screen.getByRole('heading', { name: 'Viaturas nos próximos 14 dias' })).toBeInTheDocument();
    const linha = screen.getByRole('row', { name: /Fiat Panda/ });
    expect(within(linha).getAllByTitle('Na rua').length).toBeGreaterThan(0);
  });

  it('rentacar em ingles mostra Vehicles over the next 14 days', () => {
    useUiStore.setState({ lang: 'en' });
    render(<OcupacaoUnidades mapa={{ linhas: [], total: [] }} dias={DIAS} tipo="rentacar" />);
    expect(screen.getByRole('heading', { name: 'Vehicles over the next 14 days' })).toBeInTheDocument();
  });
});
