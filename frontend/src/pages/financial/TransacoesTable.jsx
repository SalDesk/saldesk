import { useState } from 'react';
import { Receipt, Banknote } from 'lucide-react';
import Table from '../../components/ui/Table';
import Badge from '../../components/ui/Badge';
import Input, { Select } from '../../components/ui/Input';
import EmptyState from '../../components/ui/EmptyState';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import Modal from '../../components/ui/Modal';
import RegistarPagamento, { podeReceberPagamento } from '../../components/reservations/RegistarPagamento';
import { PAYMENT_METHODS, PAYMENT_STATUS, PS_VARIANT, NUM, rotuloMetodo, rotuloEstadoPagamento, rotuloCanal, fmtDate, fmtMoney } from './shared';
import { useLingua } from '../../utils/formatoLingua';
import { useT } from '../../i18n';

function TransacoesTable({ transacoes, currency, loading, onPagamentoRegistado }) {
  useLingua();
  const t = useT();
  const [filterMethod, setFilterMethod] = useState('Todos');
  const [filterStatus, setFilterStatus] = useState('Todos');
  const [search, setSearch] = useState('');
  /* reserva cujo pagamento se esta a registar (dinheiro ou transferencia) */
  const [aPagar, setAPagar] = useState(null);
  const rows = (transacoes || []).filter(tx => {
    if (filterMethod !== 'Todos' && tx.payment_method !== filterMethod) return false;
    if (filterStatus !== 'Todos' && tx.payment_status !== filterStatus) return false;
    if (search) {
      const q = search.toLowerCase();
      const name = (tx.customer_name || '').toLowerCase();
      if (!name.includes(q) && !(tx.units?.name || '').toLowerCase().includes(q)) return false;
    }
    return true;
  });
  const columns = [
    { key: 'data', label: t('financial.columns.date'), render: tx => <span className={`text-xs ${NUM} text-n-600 whitespace-nowrap`}>{fmtDate(tx.check_in)}</span> },
    { key: 'cliente', label: t('financial.columns.customer'), render: tx => <span className="font-body text-n-800 whitespace-nowrap">{tx.customer_name || '—'}</span> },
    { key: 'servico', label: t('financial.columns.service'), render: tx => <span className="block max-w-[140px] truncate font-body text-n-700">{tx.units?.name || '—'}</span> },
    { key: 'canal', label: t('financial.columns.channel'), render: tx => <span className="text-xs font-body text-n-600">{rotuloCanal(tx.source, t)}</span> },
    { key: 'metodo', label: t('financial.columns.method'), render: tx => <span className="text-xs font-body text-n-600">{rotuloMetodo(tx.payment_method, t)}</span> },
    { key: 'montante', label: t('financial.columns.amount'), render: tx => <span className={`${NUM} font-semibold text-ocean-900 whitespace-nowrap`}>{fmtMoney(tx.total_price, currency)}</span> },
    { key: 'estado', label: t('financial.columns.status'), render: tx => <Badge variant={PS_VARIANT[tx.payment_status] || 'default'}>{rotuloEstadoPagamento(tx.payment_status, t)}</Badge> },
    {
      key: 'pagar', label: '', render: tx => podeReceberPagamento(tx) ? (
        <button type="button" onClick={() => setAPagar(tx)}
          aria-label={`${t('reservations.manualPayment.open')}: ${tx.customer_name || ''}`.trim()}
          title={t('reservations.manualPayment.open')}
          className="inline-flex items-center justify-center min-h-9 min-w-9 rounded-full text-ocean-700 hover:bg-ocean-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500">
          <Banknote size={16} strokeWidth={1.75} />
        </button>
      ) : null,
    },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center">
        <div className="w-full sm:w-48">
          <Input aria-label={t('financial.transactions.searchAria')} value={search} onChange={e => setSearch(e.target.value)} placeholder={t('financial.transactions.searchPlaceholder')} />
        </div>
        <div className="w-full sm:w-44">
          <Select aria-label={t('financial.transactions.methodAria')} value={filterMethod} onChange={e => setFilterMethod(e.target.value)}>
            {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m === 'Todos' ? t('financial.transactions.allMethods') : rotuloMetodo(m, t)}</option>)}
          </Select>
        </div>
        <div className="w-full sm:w-44">
          <Select aria-label={t('financial.transactions.statusAria')} value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
            {PAYMENT_STATUS.map(s => <option key={s} value={s}>{s === 'Todos' ? t('financial.transactions.allStatuses') : rotuloEstadoPagamento(s, t)}</option>)}
          </Select>
        </div>
        <span className="text-xs font-body text-n-600 tabular-nums sm:ml-1">{t('financial.transactions.count', { n: rows.length })}</span>
      </div>
      {loading ? <div className="flex justify-center py-8"><LoadingSpinner size={24} /></div> :
       rows.length === 0 ? (
        <EmptyState icon={Receipt} title={t('financial.transactions.empty')} />
      ) : (
        <Table columns={columns} rows={rows.slice(0, 50)} compact />
      )}
      <Modal open={!!aPagar} onClose={() => setAPagar(null)} title={t('reservations.manualPayment.title')} size="sm">
        {aPagar && (
          <div className="space-y-2">
            <p className="text-sm font-body text-n-700">{aPagar.customer_name || '—'} · {aPagar.units?.name || '—'}</p>
            <RegistarPagamento
              key={aPagar.id}
              reserva={aPagar}
              aberto
              onCancelar={() => setAPagar(null)}
              onRegistado={() => { setAPagar(null); if (onPagamentoRegistado) onPagamentoRegistado(); }}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}

export default TransacoesTable;
