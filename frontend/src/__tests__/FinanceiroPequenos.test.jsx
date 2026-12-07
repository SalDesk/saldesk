/* Pequenos do Financeiro (verificacao 2026-12-07): categorias e textos com acentos em pt, "Crie"
   (nao "Cria"), datas da Previsao legiveis (nao MM-DD) e totais das Despesas na moeda escolhida. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import PrevisaoTab from '../pages/financial/PrevisaoTab';
import DespesasTab from '../pages/financial/DespesasTab';
import { rotuloCategoriaDespesa, rotuloCategoriaReceita, fmtDate } from '../pages/financial/shared';
import { getT } from '../i18n';
import * as exp from '../services/expensesService';
import { MES, cve, norm } from './helpers/financeFixtures';

vi.mock('../services/expensesService', () => ({
  listExpenses: vi.fn(), addExpenseLocal: vi.fn(), updateExpenseLocal: vi.fn(), deleteExpenseLocal: vi.fn(),
}));
vi.mock('recharts', async () => (await import('./helpers/rechartsMock')).makeRechartsMock());

let spyErr;
beforeEach(() => { spyErr = vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => {
  const erros = spyErr.mock.calls.map(c => String(c[0]).slice(0, 200));
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  expect(erros).toEqual([]);
});

const t = getT('pt');

describe('textos em pt', () => {
  it('categorias gravadas sem acento mostram-se com acento', () => {
    expect(rotuloCategoriaDespesa('Salarios', t, 'pt')).toBe('Salários');
    expect(rotuloCategoriaDespesa('Manutencao', t, 'pt')).toBe('Manutenção');
    expect(rotuloCategoriaDespesa('Comissoes vendedores', t, 'pt')).toBe('Comissões vendedores');
    expect(rotuloCategoriaReceita('Venda ao balcao', t, 'pt')).toBe('Venda ao balcão');
    /* categoria que o mapa nao conhece: tal e qual */
    expect(rotuloCategoriaDespesa('Lavandaria', t, 'pt')).toBe('Lavandaria');
  });

  it('margem, previsao e comissoes', () => {
    expect(t('financial.overview.netMargin', { pct: '' })).toBe('Margem líquida');
    expect(t('financial.forecast.confirmedRevenue')).toBe('Receita confirmada (próximo período)');
    expect(t('financial.commissions.emptyHint')).toMatch(/^Crie colaboradores/);
  });
});

describe('Previsao', () => {
  it('semanas com datas legiveis', () => {
    render(<PrevisaoTab currency="EUR" loading={false} forecast={{
      confirmed_future_revenue: 100, same_period_last_year: 0, historical_avg: 0,
      weeks: [{ week_label: '12-07 a 12-13', week_start: '2026-12-07', week_end: '2026-12-13', num_reservas: 1, receita: 100 }],
    }} />);
    expect(screen.getByText(`${fmtDate('2026-12-07')} – ${fmtDate('2026-12-13')}`)).toBeInTheDocument();
    expect(screen.queryByText('12-07 a 12-13')).toBeNull();
  });
});

describe('Despesas em CVE', () => {
  it('total do periodo e por categoria na moeda escolhida', async () => {
    exp.listExpenses.mockResolvedValue([{ id: 'e1', category: 'Renda', amount: 300, currency: 'EUR', date: `${MES}-01` }]);
    render(<DespesasTab currency="CVE" staff={[]} />);
    await waitFor(() => expect(norm(document.body.textContent)).toContain(cve(300)));
    expect(norm(screen.getByText(/^Total/).textContent)).toContain(cve(300));
  });
});
