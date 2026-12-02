import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import MareNoites from '../components/dashboard/MareNoites';
import { curvaOcupacao } from '../pages/dashboard/estadiasLogic';
import useUiStore from '../store/uiStore';
import { formatarData } from '../utils/formatoLingua';

const HOJE = '2026-11-29';
const unidade = (id, extra = {}) => ({ id, status: 'active', is_active: true, ...extra });
const UNIDADES = [unidade('q1'), unidade('q2'), unidade('q3'), unidade('q4', { status: 'inactive' })];
const estadia = (id, unit_id, check_in, check_out) => ({ id, unit_id, status: 'confirmed', guests: 2, check_in, check_out });
const RESERVAS = [estadia('a', 'q1', '2026-11-28', '2026-11-30'), estadia('b', 'q2', '2026-11-29', '2026-12-01')];
const CURVA = curvaOcupacao(RESERVAS, UNIDADES, HOJE);

describe('MareNoites', () => {
  beforeEach(() => useUiStore.setState({ lang: 'pt' }));
  afterEach(cleanup);

  it('mostra o titulo, os tres numeros e o grafico com rotulo', () => {
    const { container } = render(<MareNoites curva={CURVA} />);
    expect(screen.getByText('Maré da ocupação')).toBeInTheDocument();
    expect(screen.getByText(`Pico · ${formatarData(HOJE, { day: 'numeric', month: 'short' }, 'pt').replace(/\.$/, '')}`).previousElementSibling).toHaveTextContent('2');
    expect(screen.getByText('Esta noite').previousElementSibling).toHaveTextContent('2');
    expect(screen.getByText('Livres esta noite').previousElementSibling).toHaveTextContent('1');
    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    const rotulo = svg.getAttribute('aria-label');
    expect(rotulo).toContain('pico de 2');
    expect(rotulo).toContain('de 3 quartos');
  });

  it('a linha do agora fica na noite de hoje (indice 7 de 21)', () => {
    const { container } = render(<MareNoites curva={CURVA} />);
    const linha = [...container.querySelectorAll('span')].find((s) => s.className.split(/\s+/).includes('border-dashed'));
    expect(linha.style.left).toBe(`${(7 / 21) * 100}%`);
  });

  it('sem quartos activos mostra o texto e nao desenha o grafico', () => {
    const { container } = render(<MareNoites curva={{ ...CURVA, capacidade: 0 }} />);
    expect(screen.getByText('Ainda não há quartos activos para mostrar a maré.')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('quartos activos sem reservas na janela mostram o vazio calmo, nao uma linha a zero', () => {
    const curva = curvaOcupacao([], UNIDADES, HOJE);
    const { container } = render(<MareNoites curva={curva} />);
    expect(screen.getByText('Sem quartos ocupados nestas noites.')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('pico nulo mostra o texto de vazio', () => {
    const { container } = render(<MareNoites curva={{ ...CURVA, pico: null }} />);
    expect(screen.getByText('Sem quartos ocupados nestas noites.')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('com erro mostra o erro', () => {
    const { container } = render(<MareNoites curva={CURVA} erro="x" />);
    expect(screen.getByText('x')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('cortada mostra a nota de lista incompleta', () => {
    render(<MareNoites curva={CURVA} cortada />);
    expect(screen.getByText(/Lista possivelmente incompleta: há reservas a mais/)).toBeInTheDocument();
  });

  it('em ingles mostra ingles', () => {
    useUiStore.setState({ lang: 'en' });
    render(<MareNoites curva={CURVA} />);
    expect(screen.getByText('Occupancy tide')).toBeInTheDocument();
    expect(screen.getByText('Free tonight')).toBeInTheDocument();
  });

  it('as etiquetas das datas: de dois em dois no ecra largo, 4 no telemovel', () => {
    render(<MareNoites curva={CURVA} />);
    expect(screen.getByTestId('mare-noites-largo').children).toHaveLength(11);
    expect(screen.getByTestId('mare-noites-telemovel').children).toHaveLength(4);
  });

  it('a fila larga so aparece a partir de lg e a do telemovel abaixo de lg', () => {
    render(<MareNoites curva={CURVA} />);
    const classes = (id) => screen.getByTestId(id).className.split(/\s+/);
    expect(classes('mare-noites-largo')).toEqual(expect.arrayContaining(['hidden', 'lg:block']));
    expect(classes('mare-noites-largo')).not.toContain('md:block');
    expect(classes('mare-noites-telemovel')).toContain('lg:hidden');
    expect(classes('mare-noites-telemovel')).not.toContain('md:hidden');
  });

  it('o eixo usa o dia da semana abreviado (3 letras) em pt', () => {
    const { container } = render(<MareNoites curva={CURVA} />);
    expect(container.textContent).toContain('29 dom');
    expect(container.textContent.toLowerCase()).not.toContain('domingo');
  });
  it('rentacar: titulo, Hoje, Livres hoje e rotulo com viaturas', () => {
    const reservas = [{ id: 'c1', unit_id: 'q1', status: 'confirmed', check_in: '2026-11-28', check_out: '2026-11-30' }];
    const curva = curvaOcupacao(reservas, UNIDADES, HOJE, { regra: 'dia' });
    const { container } = render(<MareNoites curva={curva} tipo="rentacar" />);
    expect(screen.getByText('Maré da frota')).toBeInTheDocument();
    expect(screen.getByText('Hoje').previousElementSibling).toHaveTextContent('1');
    expect(screen.getByText('Livres hoje').previousElementSibling).toHaveTextContent('2');
    expect(container.querySelector('svg[role="img"]').getAttribute('aria-label')).toContain('viaturas');
  });

  it('rentacar em ingles mostra Fleet tide', () => {
    useUiStore.setState({ lang: 'en' });
    const reservas = [{ id: 'c1', unit_id: 'q1', status: 'confirmed', check_in: '2026-11-28', check_out: '2026-11-30' }];
    render(<MareNoites curva={curvaOcupacao(reservas, UNIDADES, HOJE, { regra: 'dia' })} tipo="rentacar" />);
    expect(screen.getByText('Fleet tide')).toBeInTheDocument();
  });
});
