import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ChannelChart from '../components/financial/ChannelChart';
import { rotuloCanal } from '../pages/financial/shared';
import useUiStore from '../store/uiStore';
import { getT } from '../i18n';

/* Pedidos a mesa no grafico "Por canal" do Financeiro (decisao do dono, 2026-12-18): o servidor manda
   uma entrada { source: 'table_orders', num_reservas: 0, num_pedidos, receita }. A fatia mede-se pelos
   pedidos e a dica diz "N pedido(s)" (nunca "0 reserva(s)").
   O recharts e simulado: o Pie escreve "nome=valor" de cada fatia e a dica desenha-se para a ultima. */
vi.mock('recharts', async () => {
  const React = await import('react');
  const filhos = (children) => React.Children.toArray(children).filter((c) => c && typeof c.type !== 'string');
  const caixa = ({ children }) => React.createElement('div', null, filhos(children));
  const Pie = ({ data, dataKey, nameKey }) => React.createElement('ul', null,
    data.map((d) => React.createElement('li', { key: d[nameKey] }, `${d[nameKey]}=${d[dataKey]}`)));
  const PieChart = ({ children }) => {
    const lista = filhos(children);
    const dados = lista.find((c) => c.type === Pie)?.props.data || [];
    return React.createElement('div', null, lista.map((c) => (c.type === Tooltip
      ? React.cloneElement(c.props.content, { key: 'dica', active: true, payload: [{ payload: dados[dados.length - 1] }] })
      : c)));
  };
  function Tooltip() { return null; }
  const nada = () => null;
  return { ResponsiveContainer: caixa, PieChart, Pie, Cell: nada, Legend: nada, Tooltip };
});

afterEach(() => {
  cleanup();
  useUiStore.setState({ lang: 'pt' });
});

const DADOS = [
  { source: 'public', num_reservas: 3, receita: 300 },
  { source: 'table_orders', num_reservas: 0, num_pedidos: 4, receita: 120 },
];

describe('pedidos a mesa no grafico por canal', () => {
  it('a_fatia_dos_pedidos_mede_se_pelos_pedidos_e_tem_rotulo_traduzido', () => {
    render(<ChannelChart data={DADOS} />);
    expect(screen.getByText('Pedidos à mesa=4')).toBeInTheDocument();
    expect(screen.getByText('Directa=3')).toBeInTheDocument();
    expect(screen.getByText('4 pedido(s)')).toBeInTheDocument();
    expect(screen.queryByText('0 reserva(s)')).toBeNull();
  });

  it('em_ingles', () => {
    useUiStore.setState({ lang: 'en' });
    render(<ChannelChart data={DADOS} />);
    expect(screen.getByText('Table orders=4')).toBeInTheDocument();
    expect(screen.getByText('4 order(s)')).toBeInTheDocument();
  });

  it('o_rotulo_partilhado_do_financeiro_conhece_os_pedidos_a_mesa', () => {
    expect(rotuloCanal('table_orders', getT('de'))).toBe('Bestellungen am Tisch');
    expect(rotuloCanal('table_orders', getT('nl'))).toBe('Bestellingen aan tafel');
  });
});
