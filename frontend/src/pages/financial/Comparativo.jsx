import { ArrowUpRight, ArrowDownRight, Minus } from 'lucide-react';
import Table from '../../components/ui/Table';
import { NUM, fmtMoney } from './shared';
import { useLingua } from '../../utils/formatoLingua';
import { useT } from '../../i18n';

function Comparativo({ resumo, currency }) {
  useLingua();
  const t = useT();
  if (!resumo?.variacao || !resumo?.atual || !resumo?.anterior) return null;
  const { atual, anterior, variacao } = resumo;
  /* receita: diferenca em dinheiro (a variacao.receita do servidor e uma percentagem) e, com receita
     anterior, a percentagem entre parenteses */
  const difReceita = Number(atual.receita || 0) - Number(anterior.receita || 0);
  const pctReceita = Number(anterior.receita) > 0 ? Math.round((difReceita / Number(anterior.receita)) * 100) : null;
  const rows = [
    { id: 'receita',  label: t('financial.comparison.revenue'),   atual: atual.receita,       ant: anterior.receita,       fmt: 'euro', delta: difReceita, pct: pctReceita },
    { id: 'reservas', label: t('financial.comparison.bookings'),  atual: atual.num_reservas,  ant: anterior.num_reservas,  fmt: 'num',  delta: variacao.num_reservas },
    { id: 'ocupacao', label: t('financial.comparison.occupancy'), atual: atual.taxa_ocupacao, ant: anterior.taxa_ocupacao, fmt: 'pct',  delta: variacao.taxa_ocupacao },
  ];
  function textoDelta(r) {
    const sinal = r.delta > 0 ? '+' : r.delta < 0 ? '-' : '';
    if (r.fmt === 'pct') return `${r.delta > 0 ? '+' : ''}${Number(r.delta).toFixed(1)} p.p.`;
    if (r.fmt === 'euro') {
      const pct = r.pct != null ? ` (${r.pct > 0 ? '+' : ''}${r.pct}%)` : '';
      return `${sinal}${fmtMoney(Math.abs(r.delta), currency)}${pct}`;
    }
    return `${r.delta > 0 ? '+' : ''}${r.delta}`;
  }
  function fmt(v, f) {
    if (f === 'euro') return fmtMoney(v, currency);
    if (f === 'pct')  return `${Number(v || 0).toFixed(1)}%`;
    return String(v ?? 0);
  }
  const columns = [
    { key: 'label', label: t('financial.comparison.metric'), render: r => <span className="font-body font-semibold text-n-800">{r.label}</span> },
    { key: 'atual', label: t('financial.comparison.current'), align: 'right', render: r => <span className={`${NUM} font-semibold text-ocean-900`}>{fmt(r.atual, r.fmt)}</span> },
    { key: 'ant', label: t('financial.comparison.previous'), align: 'right', render: r => <span className={`${NUM} text-n-600`}>{fmt(r.ant, r.fmt)}</span> },
    {
      key: 'delta', label: t('financial.comparison.change'), align: 'right',
      render: r => {
        const up = r.delta > 0, neutral = r.delta === 0 || r.delta == null;
        const Icon = neutral ? Minus : up ? ArrowUpRight : ArrowDownRight;
        const color = neutral ? 'text-n-600' : up ? 'text-[var(--success)]' : 'text-[var(--error)]';
        return (
          <span className={`flex items-center justify-end gap-1 text-xs ${NUM} ${color}`}>
            <Icon size={12} strokeWidth={2} />
            {neutral ? '—' : textoDelta(r)}
          </span>
        );
      },
    },
  ];
  return <Table columns={columns} rows={rows} />;
}

export default Comparativo;
