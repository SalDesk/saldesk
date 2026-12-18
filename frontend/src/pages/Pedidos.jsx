import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Eye, ChevronRight, Ban, RefreshCw } from 'lucide-react';
import { listOrders, changeOrderStatus } from '../services/ordersService';
import { listUnits } from '../services/unitsService';
import { parseTourMeta } from '../components/units/UnitForm';
import PageHeader from '../components/layout/PageHeader';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import Badge from '../components/ui/Badge';
import FilterChips from '../components/ui/FilterChips';
import Table from '../components/ui/Table';
import EmptyState from '../components/ui/EmptyState';
import { Select } from '../components/ui/Input';
import LoadingSpinner from '../components/shared/LoadingSpinner';
import { useT } from '../i18n';
import { useLingua, localeDe } from '../utils/formatoLingua';
import { eurosDuasCasas } from '../utils/formatoEuros';
import { IconBtn, EDIT_HOVER, DELETE_HOVER } from '../components/shared/IconBtn';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { mensagemErro } from '../utils/mensagemErro';

/* Estados gravados do pedido; o rotulo vem de orders.status */
const STATUS_FILTERS = ['', 'received', 'preparing', 'ready', 'delivered', 'cancelled'];
const STATUS_NEXT = { received: 'preparing', preparing: 'ready', ready: 'delivered' };
const CANCELABLE  = ['received', 'preparing', 'ready'];

const AUTO_REFRESH_MS = 15_000;

function tableLabel(order, t) {
  const unit = order.units;
  if (!unit) return '—';
  const meta = parseTourMeta(unit.description);
  return meta.number ? t('orders.table', { n: meta.number }) : unit.name;
}

/* Rotulo de um estado gravado; um estado que nao conhecemos mostra-se tal e qual */
function rotuloEstado(estado, t) {
  return estado && STATUS_FILTERS.includes(estado) ? t(`orders.status.${estado}`) : estado;
}

function fmtTime(iso, lang) {
  return new Date(iso).toLocaleTimeString(localeDe(lang), { hour: '2-digit', minute: '2-digit' });
}

/* Pre-pedido: dia e hora da reserva (DD/MM HH:MM), lidos tal e qual da reserva, sem fuso */
function quandoReserva(order) {
  const r = order.reservations;
  if (!r?.check_in) return '';
  const [, mm, dd] = String(r.check_in).split('-');
  const hora = r.start_time ? ` ${String(r.start_time).slice(0, 5)}` : '';
  return `${dd}/${mm}${hora}`;
}

/* Erros que querem dizer "a lista esta desactualizada" */
const CODIGOS_RECARREGAR = ['ORDER_CHANGED', 'INVALID_TRANSITION', 'RESERVATION_CANCELLED', 'NOT_FOUND'];

function itemsSummary(order) {
  return (order.order_items || []).map(i => `${i.quantity}x ${i.unit_name}`).join(', ');
}

function OrderDetailModal({ order, onClose }) {
  const t = useT();
  const lang = useLingua();
  return (
    <Modal open={!!order} onClose={onClose} title={order ? t('orders.orderTitle', { table: tableLabel(order, t) }) : ''} size="sm" footer={null}>
      {order && (
        <div className="space-y-3">
          <div className="space-y-2">
            {(order.order_items || []).map(item => (
              <div key={item.id} className="flex items-start justify-between gap-3 pb-2 border-b border-n-100 last:border-0">
                <div className="min-w-0">
                  <p className="text-sm font-body font-semibold text-n-900">{item.quantity}x {item.unit_name}</p>
                  {item.notes && <p className="text-xs font-body text-n-500 mt-0.5">{item.notes}</p>}
                </div>
                <span className="text-sm font-mono tabular-nums font-bold text-ocean-700 shrink-0">
                  {eurosDuasCasas(Number(item.unit_price) * item.quantity, lang)}
                </span>
              </div>
            ))}
          </div>
          {order.notes && (
            <div className="bg-mare-head border border-mare-card rounded-[14px] px-3 py-2">
              <p className="text-xs font-body font-bold text-n-500 uppercase tracking-wide mb-1">{t('orders.orderNotes')}</p>
              <p className="text-sm font-body text-n-700">{order.notes}</p>
            </div>
          )}
          <div className="flex items-center justify-between pt-2 border-t border-n-200">
            <span className="text-sm font-body font-semibold text-n-700">{t('orders.total')}</span>
            <span className="font-mono tabular-nums font-bold text-lg text-ocean-700">{eurosDuasCasas(order.total_price, lang)}</span>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function Pedidos() {
  const t = useT();
  const lang = useLingua();
  const [orders,       setOrders]       = useState([]);
  const [units,        setUnits]        = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [unitFilter,   setUnitFilter]   = useState('');
  const [detailOrder,  setDetailOrder]  = useState(null);
  const [actionLoading,setActionLoading]= useState(null);
  const [erroCarregar, setErroCarregar] = useState(false);
  const [erroAccao,    setErroAccao]    = useState('');
  const [aCancelar,    setACancelar]    = useState(null);
  /* So a resposta do pedido mais recente conta: uma resposta antiga (de outro filtro) e ignorada */
  const ultimoPedido = useRef(0);

  const carregar = useCallback(async () => {
    const meu = ++ultimoPedido.current;
    try {
      const filtros = {};
      if (statusFilter) filtros.status = statusFilter;
      else filtros.recentes = '1';
      if (unitFilter)   filtros.unit_id = unitFilter;
      const data = await listOrders(filtros);
      if (meu !== ultimoPedido.current) return;
      setOrders(data || []);
      setErroCarregar(false);
    } catch {
      if (meu === ultimoPedido.current) setErroCarregar(true);
    } finally {
      if (meu === ultimoPedido.current) setLoading(false);
    }
  }, [statusFilter, unitFilter]);

  useEffect(() => {
    listUnits().then(uns => {
      setUnits((uns || []).filter(u => u.unit_type !== 'menu_item' && u.unit_type !== 'tasting_menu'));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    carregar();
    const id = setInterval(carregar, AUTO_REFRESH_MS);
    return () => clearInterval(id);
  }, [carregar]);

  async function mudarEstado(order, estado) {
    setActionLoading(order.id);
    setErroAccao('');
    try {
      const updated = await changeOrderStatus(order.id, estado);
      setOrders(prev => prev.map(o => (o.id === updated.id ? updated : o)));
    } catch (err) {
      setErroAccao(mensagemErro(err, t, t('orders.actionError')));
      // Outro colega mudou o pedido entretanto: a lista passa a mostrar o estado verdadeiro
      if (CODIGOS_RECARREGAR.includes(err?.response?.data?.code)) carregar();
    } finally {
      setActionLoading(null);
    }
  }

  function handleAdvance(order) {
    const next = STATUS_NEXT[order.status];
    if (next) mudarEstado(order, next);
  }

  function confirmarCancelar() {
    const order = aCancelar;
    setACancelar(null);
    if (order) mudarEstado(order, 'cancelled');
  }

  const filtered = useMemo(() => orders, [orders]);

  // Colunas da tabela; as acoes por linha mantem avancar, cancelar e ver detalhes
  const columns = [
    {
      key: 'ref',
      label: t('orders.columns.ref'),
      render: (order) => <span className="text-xs font-mono tabular-nums text-n-500">{order.id?.slice(0, 8)}</span>,
    },
    {
      key: 'mesa',
      label: t('orders.columns.table'),
      render: (order) => <p className="font-mono tabular-nums font-semibold text-sm text-n-900 whitespace-nowrap">{tableLabel(order, t)}</p>,
    },
    {
      key: 'itens',
      label: t('orders.columns.items'),
      render: (order) => <p className="text-xs font-body text-n-600 truncate max-w-[280px]">{itemsSummary(order)}</p>,
    },
    {
      key: 'total',
      label: t('orders.columns.total'),
      align: 'right',
      render: (order) => (
        <span className="font-mono tabular-nums font-bold text-sm text-ocean-700">{eurosDuasCasas(order.total_price, lang)}</span>
      ),
    },
    {
      key: 'estado',
      label: t('orders.columns.status'),
      render: (order) => <Badge variant={order.status}>{rotuloEstado(order.status, t)}</Badge>,
    },
    {
      key: 'hora',
      label: t('orders.columns.time'),
      render: (order) => (order.source === 'reservation' && quandoReserva(order)
        ? <span className="text-xs font-body font-semibold text-ocean-700 whitespace-nowrap">{t('orders.preOrder', { when: quandoReserva(order) })}</span>
        : <span className="text-xs font-mono tabular-nums text-n-500">{fmtTime(order.created_at, lang)}</span>),
    },
    {
      key: 'acoes',
      label: '',
      render: (order) => {
        const isLoading = actionLoading === order.id;
        const canNext   = !!STATUS_NEXT[order.status];
        const canCancel = CANCELABLE.includes(order.status);
        return (
          <div className="flex items-center gap-1 justify-end">
            {canNext && (
              <button
                onClick={() => handleAdvance(order)}
                disabled={isLoading}
                className="flex items-center justify-center gap-1 px-3 min-h-11 md:min-h-9 rounded-full bg-ocean-700 text-white text-xs font-body font-medium hover:bg-ocean-500 transition-colors disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500"
              >
                {t(`orders.advance.${order.status}`)}
                <ChevronRight size={11} strokeWidth={2} />
              </button>
            )}
            {canCancel && (
              <IconBtn icon={Ban} label={t('orders.cancel')} hover={DELETE_HOVER} disabled={isLoading} onClick={() => setACancelar(order)} />
            )}
            <IconBtn icon={Eye} label={t('orders.viewDetails')} hover={EDIT_HOVER} onClick={() => setDetailOrder(order)} />
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <PageHeader
        eyebrow={t('nav.sections.operacao')}
        title={t('orders.title')}
        subtitle={t('orders.subtitle', { n: filtered.length })}
        actions={
          <Button variant="secondary" icon={RefreshCw} onClick={carregar}>
            {t('orders.refresh')}
          </Button>
        }
      />

      <div className="flex flex-wrap gap-2 mb-6 items-center">
        <FilterChips
          options={STATUS_FILTERS.map(s => ({ value: s, label: s ? rotuloEstado(s, t) : t('orders.recent') }))}
          value={statusFilter}
          onChange={setStatusFilter}
        />
        <div className="w-44">
          <Select value={unitFilter} onChange={e => setUnitFilter(e.target.value)}>
            <option value="">{t('orders.allTables')}</option>
            {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </div>
      </div>

      {erroAccao && (
        <p role="alert" className="mb-4 text-sm font-body px-4 py-3 rounded-[14px] bg-[var(--error-light)] text-[var(--error)]">{erroAccao}</p>
      )}

      {erroCarregar && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 text-sm font-body px-4 py-3 rounded-[14px] bg-[var(--error-light)] text-[var(--error)]">
          <span>{t('orders.loadError')}</span>
          <Button variant="secondary" size="sm" onClick={carregar}>{t('orders.retry')}</Button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-20"><LoadingSpinner size={32} /></div>
      ) : filtered.length === 0 ? (erroCarregar ? null : (
        <div className="rounded-[18px] border border-mare-card bg-white">
          <EmptyState title={t('orders.empty')} />
        </div>
      )) : (
        <div className="rounded-[18px] border border-mare-card bg-white overflow-hidden">
          <Table columns={columns} rows={filtered} compact />
        </div>
      )}

      <OrderDetailModal order={detailOrder} onClose={() => setDetailOrder(null)} />

      {aCancelar && (
        <ConfirmDialog
          mensagem={t('orders.confirmCancel', { table: tableLabel(aCancelar, t) })}
          labelConfirmar={t('orders.confirmCancelButton')}
          onConfirmar={confirmarCancelar}
          onCancelar={() => setACancelar(null)}
        />
      )}
    </div>
  );
}
