import { useState, useEffect } from 'react';
import {
  TrendingDown,
  Edit2,
  AlertTriangle,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  PieChart,
  Pie,
  Cell,
  Tooltip as ChartTooltip,
  ResponsiveContainer,
} from 'recharts';
import { listExpenses, addExpenseLocal, updateExpenseLocal, deleteExpenseLocal } from '../../services/expensesService';
import Button from '../../components/ui/Button';
import Badge from '../../components/ui/Badge';
import Table from '../../components/ui/Table';
import Toggle from '../../components/ui/Toggle';
import EmptyState from '../../components/ui/EmptyState';
import Modal from '../../components/ui/Modal';
import Input, { Textarea, Select } from '../../components/ui/Input';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import { IconBtn, EDIT_HOVER, DELETE_HOVER } from '../../components/shared/IconBtn';
import DicaGrafico from '../../components/financial/DicaGrafico';
import { EXPENSE_CATEGORIES, CAT_COLORS, CARTAO, NUM, CartaoFin, rotuloCategoriaDespesa, fmtDate, fmtMoney, emEur, AvisoErro } from './shared';
import { mensagemErro } from '../../utils/mensagemErro';
import { rotuloCargo } from '../staff/shared';
import { useLingua } from '../../utils/formatoLingua';
import { useT } from '../../i18n';

/* ─────────────────── DESPESAS ─────────────────── */

function ExpenseModal({ expense, staff, onSave, onClose }) {
  const t = useT();
  const lang = useLingua();
  const isNew = !expense || expense._new;
  const base  = isNew ? null : expense;
  const [form, setForm] = useState({
    /* despesa nova sem categoria escolhida: antes vinha "Salarios" e muitas ficavam mal classificadas */
    category:     base?.category     || '',
    amount:       base?.amount       || '',
    currency:     base?.currency     || 'EUR',
    date:         base?.date         || new Date().toISOString().slice(0, 10),
    staff_id:     base?.staff_id     || '',
    is_recurring: base?.is_recurring || false,
    notes:        base?.notes        || '',
    receipt_url:  base?.receipt_url  || '',
  });
  const [aGravar, setAGravar] = useState(false);
  const [erro, setErro] = useState('');
  const set = f => e => setForm(p => ({ ...p, [f]: e.target.value }));
  async function handleSubmit(e) {
    e.preventDefault();
    if (aGravar) return;
    setAGravar(true);
    setErro('');
    try {
      await onSave({ ...base, ...form, amount: Number(form.amount), id: base?.id || Date.now().toString() });
    } catch (err) {
      setErro(mensagemErro(err, t, t('financial.errors.save')));
      setAGravar(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={isNew ? t('financial.expenses.recordTitle') : t('financial.expenses.editTitle')} size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Select label={t('financial.form.category')} aria-label={t('financial.form.category')} value={form.category} onChange={set('category')} required>
            <option value="" disabled>{t('financial.form.chooseCategory')}</option>
            {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{rotuloCategoriaDespesa(c, t, lang)}</option>)}
          </Select>
          <Select label={t('financial.form.currency')} aria-label={t('financial.form.currency')} value={form.currency} onChange={set('currency')}>
            <option value="EUR">EUR (€)</option>
            <option value="CVE">CVE</option>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('financial.form.amount')} aria-label={t('financial.form.amount')} type="number" min="0" step="0.01" value={form.amount} onChange={set('amount')} required placeholder="0.00" />
          <Input label={t('financial.form.date')} aria-label={t('financial.form.date')} type="date" value={form.date} onChange={set('date')} required />
        </div>
        {['Salarios', 'Comissoes vendedores'].includes(form.category) && staff.length > 0 && (
          <Select label={t('financial.columns.staff')} aria-label={t('financial.columns.staff')} value={form.staff_id} onChange={set('staff_id')}>
            <option value="">{t('financial.expenses.noStaff')}</option>
            {staff.map(s => <option key={s.id} value={s.id}>{s.name} ({rotuloCargo(s.role, t, lang)})</option>)}
          </Select>
        )}
        <Toggle checked={form.is_recurring} onChange={v => setForm(p => ({ ...p, is_recurring: v }))} label={t('financial.expenses.recurringToggle')} />
        <Textarea label={t('financial.form.notes')} aria-label={t('financial.form.notes')} value={form.notes} onChange={set('notes')} rows={2} />
        <Input label={t('financial.form.receiptUrl')} aria-label={t('financial.form.receiptUrl')} value={form.receipt_url} onChange={set('receipt_url')} placeholder="https://..." />
        {erro && <p role="alert" className="text-sm font-body text-[var(--error)]">{erro}</p>}
        <div className="flex gap-3 pt-1">
          <Button type="button" variant="secondary" onClick={onClose} className="flex-1">{t('common.cancel')}</Button>
          <Button type="submit" className="flex-1" loading={aGravar} disabled={aGravar}>{isNew ? t('financial.form.record') : t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function DespesasTab({ currency, staff }) {
  const lang = useLingua();
  const t = useT();
  const rotulo = (cat) => rotuloCategoriaDespesa(cat, t, lang);
  const [expenses,    setExpenses]    = useState([]);
  const [loading,     setLoading]     = useState(true);
  const [modal,       setModal]       = useState(null);
  const [filterCat,   setFilterCat]   = useState('');
  const [filterMonth, setFilterMonth] = useState(() => {
    const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}`;
  });

  const [erro, setErro] = useState(null);

  function carregar() {
    setLoading(true);
    setErro(null);
    listExpenses()
      .then(d => setExpenses(d || []))
      .catch(err => setErro({ err, tentar: carregar, chave: 'financial.errors.loadTab' }))
      .finally(() => setLoading(false));
  }

  useEffect(() => { carregar(); }, []);

  async function handleSave(exp) {
    if (exp.id && expenses.find(e => e.id === exp.id)) {
      const updated = await updateExpenseLocal(exp.id, exp);
      setExpenses(prev => prev.map(e => e.id === exp.id ? updated : e));
    } else {
      const added = await addExpenseLocal(exp);
      setExpenses(prev => [...prev, added]);
    }
    setModal(null);
  }

  async function handleDelete(id) {
    if (!window.confirm(t('financial.expenses.confirmDelete'))) return;
    setErro(null);
    try {
      await deleteExpenseLocal(id);
      setExpenses(prev => prev.filter(e => e.id !== id));
    } catch (err) {
      setErro({ err, chave: 'financial.errors.save' });
    }
  }

  const periodExp = expenses.filter(e => {
    const d = e.date || '';
    const monthMatch = !filterMonth || d.startsWith(filterMonth);
    const catMatch   = !filterCat   || e.category === filterCat;
    return monthMatch && catMatch;
  });

  const totalPeriod = periodExp.reduce((s, e) => s + emEur(e.amount, e.currency), 0);

  /* Category summary: cat e o valor gravado, name o rotulo na lingua do painel */
  const byCat = EXPENSE_CATEGORIES.map(cat => ({
    cat,
    name: rotulo(cat),
    total: periodExp.filter(e => e.category === cat).reduce((s, e) => s + emEur(e.amount, e.currency), 0),
  })).filter(c => c.total > 0).sort((a, b) => b.total - a.total);

  /* Recurring alerts */
  const recurring = expenses.filter(e => e.is_recurring);
  const thisMonth = filterMonth;
  const missingRecurring = recurring.filter(r => !expenses.some(e => e.category === r.category && !e.is_recurring && (e.date || '').startsWith(thisMonth)));

  /* Chart data */
  const chartData = byCat.slice(0, 8).map(({ name, total }) => ({ name, total }));

  const CustomTooltip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    return (
      <DicaGrafico>
        <p className="font-semibold text-n-800 flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: payload[0].payload.fill }} />
          {payload[0].name}
        </p>
        <p className={`${NUM} text-ocean-900`}>{fmtMoney(payload[0].value, currency)}</p>
      </DicaGrafico>
    );
  };

  const columns = [
    { key: 'data', label: t('financial.columns.date'), render: e => <span className={`text-xs ${NUM} text-n-600 whitespace-nowrap`}>{fmtDate(e.date)}</span> },
    { key: 'categoria', label: t('financial.columns.category'), render: e => <span className="font-body font-semibold text-n-800">{rotulo(e.category)}</span> },
    { key: 'colaborador', label: t('financial.columns.staff'), render: e => <span className="text-xs font-body text-n-600">{e.staff_id ? (staff.find(s => s.id === e.staff_id)?.name || '—') : '—'}</span> },
    { key: 'valor', label: t('financial.columns.value'), render: e => <span className={`${NUM} font-bold text-[var(--error)] whitespace-nowrap`}>- {fmtMoney(emEur(e.amount, e.currency), currency)}</span> },
    { key: 'recorrente', label: t('financial.columns.recurring'), render: e => (e.is_recurring ? <Badge variant="info">{t('financial.columns.recurring')}</Badge> : '—') },
    { key: 'notas', label: t('financial.columns.notes'), render: e => <span className="block max-w-[150px] truncate text-xs font-body text-n-600">{e.notes || '—'}</span> },
    {
      key: 'acoes', label: '',
      render: e => (
        <div className="flex gap-0.5">
          <IconBtn icon={Edit2} label={t('financial.expenses.editAria', { category: rotulo(e.category) })} onClick={() => setModal(e)} hover={EDIT_HOVER} />
          <IconBtn icon={Trash2} label={t('financial.expenses.deleteAria', { category: rotulo(e.category) })} onClick={() => handleDelete(e.id)} hover={DELETE_HOVER} />
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {erro && <AvisoErro mensagem={erro.chave === 'financial.errors.save' ? mensagemErro(erro.err, t, t(erro.chave)) : t(erro.chave)} onRetry={erro.tentar} />}
      {/* Alerts */}
      {missingRecurring.length > 0 && (
        <div className="flex items-start gap-3 px-4 py-3 bg-[var(--warning-light)] border border-[var(--warning)] rounded-[14px]">
          <AlertTriangle size={15} strokeWidth={1.75} className="text-[var(--warning)] shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-body font-semibold text-[var(--warning)]">{t('financial.expenses.missingRecurring')}</p>
            <p className="text-xs font-body text-[var(--warning)] mt-0.5 break-words">{missingRecurring.slice(0, 3).map(r => rotulo(r.category)).join(' · ')}</p>
          </div>
        </div>
      )}

      {/* Filters + Add */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-44 max-w-full">
          <Input type="month" aria-label={t('financial.form.month')} value={filterMonth} onChange={e => setFilterMonth(e.target.value)} />
        </div>
        <div className="w-56 max-w-full">
          <Select aria-label={t('financial.form.category')} value={filterCat} onChange={e => setFilterCat(e.target.value)}>
            <option value="">{t('financial.form.allCategories')}</option>
            {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{rotulo(c)}</option>)}
          </Select>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <span className={`text-xs ${NUM} text-n-600`}>{t('financial.form.total')} <span className={`${NUM} font-bold text-n-800`}>{fmtMoney(totalPeriod, currency)}</span></span>
          <Button icon={Plus} size="sm" className="min-h-11 md:min-h-0" onClick={() => setModal({ _new: true })}>{t('financial.expenses.recordTitle')}</Button>
        </div>
      </div>

      {/* Summary cards */}
      {byCat.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {byCat.slice(0, 4).map((c, i) => (
            <div key={c.cat} className={CARTAO}>
              <div className="flex items-center gap-2 mb-1">
                <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: CAT_COLORS[i] }} />
                <p className="text-[13px] font-body font-semibold text-n-600 truncate">{c.name}</p>
              </div>
              <p className={`${NUM} font-bold text-lg text-ocean-900 break-words`}>{fmtMoney(c.total, currency)}</p>
            </div>
          ))}
        </div>
      )}

      {/* Chart */}
      {chartData.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <CartaoFin titulo={t('financial.expenses.byCategory')}>
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={chartData} dataKey="total" nameKey="name" cx="50%" cy="50%" outerRadius={80} label={({ name, percent }) => `${name.slice(0, 8)} ${(percent * 100).toFixed(0)}%`} labelLine={false}>
                  {chartData.map((_, i) => <Cell key={i} fill={CAT_COLORS[i % CAT_COLORS.length]} />)}
                </Pie>
                <ChartTooltip content={<CustomTooltip />} />
              </PieChart>
            </ResponsiveContainer>
          </CartaoFin>
          <CartaoFin titulo={t('financial.expenses.details')}>
            <div className="space-y-2 mt-2">
              {byCat.map((c, i) => (
                <div key={c.cat} className="flex items-center gap-3">
                  <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: CAT_COLORS[i % CAT_COLORS.length] }} />
                  <span className="text-xs font-body text-n-700 flex-1 min-w-0 truncate">{c.name}</span>
                  <span className={`text-xs ${NUM} font-semibold text-n-800`}>{fmtMoney(c.total, currency)}</span>
                  <span className={`text-xs ${NUM} text-n-600 w-12 text-right`}>{totalPeriod > 0 ? ((c.total / totalPeriod) * 100).toFixed(1) : 0}%</span>
                </div>
              ))}
            </div>
          </CartaoFin>
        </div>
      )}

      {/* List */}
      {loading ? <div className="flex justify-center py-12"><LoadingSpinner size={32} /></div> :
       periodExp.length === 0 ? (
        <div className={CARTAO}><EmptyState icon={TrendingDown} title={t('financial.expenses.empty')} /></div>
      ) : (
        <div className={CARTAO}>
          <Table columns={columns} rows={[...periodExp].sort((a, b) => (b.date || '').localeCompare(a.date || ''))} compact />
        </div>
      )}

      {modal && <ExpenseModal expense={modal} staff={staff} onSave={handleSave} onClose={() => setModal(null)} />}
    </div>
  );
}

export default DespesasTab;
