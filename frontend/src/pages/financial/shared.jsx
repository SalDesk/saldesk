import { RefreshCw } from 'lucide-react';
import Button from '../../components/ui/Button';
import { formatarData, formatarNumero } from '../../utils/formatoLingua';
import { useT } from '../../i18n';
import { EUR_CVE } from '../../utils/cambio';

/* ── constants ── */
/* Taxa fixa do escudo (a mesma dos pagamentos e recibos no servidor, utils/cambio.js). O Financeiro
   conta em euros: o botao CVE so muda a forma de mostrar. */
export { EUR_CVE };

/* Despesas e receitas manuais guardam a moeda em que foram lancadas: converter para euros antes de
   somar ou mostrar (e o botao CVE volta a mostrar o valor original). */
export function emEur(valor, moeda) {
  const n = Number(valor) || 0;
  return moeda === 'CVE' ? n / EUR_CVE : n;
}
export const TOUR_COSTS_KEY = 'saldesk_tour_costs_v1';


/* Valores gravados ou comparados: 'Todos' e o valor do filtro "todos" das transaccoes; os metodos, os
   estados e os canais vem do servidor. Nunca mudam com a lingua: o rotulo mostrado vem das funcoes rotulo*. */
export const PAYMENT_METHODS = ['Todos', 'paypal', 'sisp', 'cash', 'transfer'];
export const PAYMENT_STATUS  = ['Todos', 'paid', 'pending', 'partial', 'refunded'];
/* Variante do Badge de cada estado de pagamento (o rotulo vem de rotuloEstadoPagamento) */
export const PS_VARIANT = { paid: 'confirmed', pending: 'pending', partial: 'info', refunded: 'default' };

/* Classes do estilo Mare partilhadas pelas paginas do Financeiro: cartao de pagina, caixa interior e titulo de cartao */
export const CARTAO = 'bg-white rounded-[18px] border border-mare-card p-[22px] min-w-0';
export const CAIXA = 'bg-mare-head rounded-[14px] border border-mare-card';
export const TITULO = 'font-display text-lg font-semibold text-ocean-900';
/* Valores numericos (dinheiro, datas, contagens): mono com algarismos alinhados */
export const NUM = 'font-mono tabular-nums';

/* Nomes de marcas: iguais em todas as linguas */
const MARCAS_PAGAMENTO = { paypal: 'PayPal', sisp: 'SISP' };
const MARCAS_CANAL = { booking_com: 'Booking', airbnb: 'Airbnb', viator: 'Viator', getyourguide: 'GYG' };
const METODOS_TRADUZIDOS = ['cash', 'transfer'];
const ESTADOS_PAGAMENTO = ['paid', 'pending', 'partial', 'refunded'];

/* Rotulos de metodo, estado e canal de pagamento; um valor desconhecido mostra-se tal e qual (ou o traco) */
export function rotuloMetodo(metodo, t) {
  if (MARCAS_PAGAMENTO[metodo]) return MARCAS_PAGAMENTO[metodo];
  if (METODOS_TRADUZIDOS.includes(metodo)) return t(`financial.paymentMethods.${metodo}`);
  return metodo || '—';
}
export function rotuloEstadoPagamento(estado, t) {
  return ESTADOS_PAGAMENTO.includes(estado) ? t(`financial.paymentStatus.${estado}`) : (estado || '—');
}
export function rotuloCanal(canal, t) {
  if (canal === 'direct' || canal === 'public') return t('financial.sources.direct');
  if (canal === 'manual') return t('financial.sources.manual');
  if (canal === 'table_orders') return t('financial.sources.tableOrders');
  return MARCAS_CANAL[canal] || canal || '—';
}

/* Custos por tour guardados no localStorage (TOUR_COSTS_KEY) com estes ids; o rotulo vem de
   financial.costs.fields.<key> */
export const COST_FIELDS = ['guide', 'transport', 'tickets', 'meals', 'other'].map(key => ({ key }));

/* Categorias gravadas em cada despesa e receita manual (e comparadas no codigo): o valor nunca muda com a
   lingua (alguns foram gravados sem acento). O rotulo vem sempre de financial.expenseCategories /
   financial.revenueCategories, tambem em pt (com os acentos). INPS e IUR sao nomes oficiais e
   ficam iguais em todas as linguas. Uma categoria que o mapa nao conhece mostra-se tal e qual. */
export const CATEGORIA_DESPESA_CHAVE = {
  'Salarios': 'salaries', 'Comissoes vendedores': 'sellerCommissions', 'Seguro viatura': 'vehicleInsurance',
  'Manutencao': 'maintenance', 'Combustivel': 'fuel', 'Renda': 'rent', 'Electricidade': 'electricity',
  'Internet': 'internet', 'Equipamento': 'equipment', 'Marketing': 'marketing', 'Subscricao SalDesk': 'saldeskSubscription',
  'INPS': 'inps', 'IUR': 'iur', 'Parceiros': 'partners', 'Outro': 'other',
};
export const CATEGORIA_RECEITA_CHAVE = {
  'Venda ao balcao': 'counterSale', 'Comissao de parceiro': 'partnerCommission', 'Merchandising': 'merchandising',
  'Aluguer de equipamento': 'equipmentRental', 'Patrocinio': 'sponsorship', 'Evento privado': 'privateEvent', 'Outro': 'other',
};
export const EXPENSE_CATEGORIES = Object.keys(CATEGORIA_DESPESA_CHAVE);
export const MANUAL_REVENUE_CATEGORIES = Object.keys(CATEGORIA_RECEITA_CHAVE);

function rotuloGuardado(valor, mapa, prefixo, t, lang) {
  if (!valor || !Object.prototype.hasOwnProperty.call(mapa, valor)) return valor;
  return t(`${prefixo}.${mapa[valor]}`);
}
export const rotuloCategoriaDespesa = (valor, t, lang) => rotuloGuardado(valor, CATEGORIA_DESPESA_CHAVE, 'financial.expenseCategories', t, lang);
export const rotuloCategoriaReceita = (valor, t, lang) => rotuloGuardado(valor, CATEGORIA_RECEITA_CHAVE, 'financial.revenueCategories', t, lang);

export const CAT_COLORS = [
  'var(--ocean-700)','var(--ocean-500)','var(--ocean-400)','var(--ocean-300)','var(--ocean-200)',
  'var(--sand-500)','var(--sand-300)','var(--success)','var(--error)','var(--sand-600)',
  'var(--warning)','var(--n700)','var(--n500)','var(--n400)',
];

/* ── date helpers ── */
export function mesAtual() {
  const n = new Date(), y = n.getFullYear(), m = String(n.getMonth() + 1).padStart(2, '0');
  return { inicio: `${y}-${m}-01`, fim: `${y}-${m}-${new Date(y, n.getMonth() + 1, 0).getDate()}` };
}
export function mesAnterior() {
  const n = new Date(), mo = n.getMonth() === 0 ? 11 : n.getMonth() - 1;
  const y  = n.getMonth() === 0 ? n.getFullYear() - 1 : n.getFullYear();
  const ms = String(mo + 1).padStart(2, '0');
  return { inicio: `${y}-${ms}-01`, fim: `${y}-${ms}-${new Date(y, mo + 1, 0).getDate()}` };
}
export function esteAno() {
  const y = new Date().getFullYear();
  return { inicio: `${y}-01-01`, fim: `${y}-12-31` };
}
export function ultimos30() {
  const fim = new Date(); const inicio = new Date(); inicio.setDate(inicio.getDate() - 29);
  const fmt = d => d.toISOString().slice(0, 10);
  return { inicio: fmt(inicio), fim: fmt(fim) };
}

export function fmtDate(d) {
  if (!d) return '—';
  return formatarData(d, { day: '2-digit', month: 'short' });
}
export function fmtMoney(v, currency) {
  const n = Number(v || 0);
  if (currency === 'CVE') return `${formatarNumero(Math.round(n * EUR_CVE))} CVE`;
  return `€${formatarNumero(Math.round(n))}`;
}

/* Como fmtMoney, mas um valor em falta (null, undefined, texto, NaN) mostra o traco */
export function fmtMoneyOuTraco(v, currency) {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? fmtMoney(n, currency) : '—';
}

/* Formatos dos graficos: recebem valores JA na moeda escolhida (o grafico converte os dados antes). */
export function fmtEixo(v, currency) {
  const n = Math.round(Number(v || 0));
  const curto = n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`;
  return currency === 'CVE' ? `${curto} CVE` : `€${curto}`;
}
export function fmtDica(v, currency) {
  const n = Math.round(Number(v || 0));
  return currency === 'CVE' ? `${formatarNumero(n)} CVE` : `€${formatarNumero(n)}`;
}

export function loadCosts() {
  try { return JSON.parse(localStorage.getItem(TOUR_COSTS_KEY) || '{}'); } catch { return {}; }
}
export function saveCosts(c) { localStorage.setItem(TOUR_COSTS_KEY, JSON.stringify(c)); }
export function unitTotalCost(c) {
  if (!c) return 0;
  return COST_FIELDS.reduce((s, f) => s + Number(c[f.key] || 0), 0);
}

/* Cartao do Financeiro: titulo Sora e, opcionalmente, algo ao lado dele (data, botao) */
export function CartaoFin({ titulo, lado, className = '', children }) {
  return (
    <section className={`${CARTAO} ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className={TITULO}>{titulo}</h3>
        {lado}
      </div>
      {children}
    </section>
  );
}

/* Canais que nao sao OTA (a mesma lista do servidor, financeiroHelpers.CANAIS_DIRECTOS) */
export const CANAIS_DIRECTOS = ['direct', 'public', 'manual', 'admin'];

/* Despesas e salarios pagos dentro do periodo, em euros: a mesma conta do Resultado e da margem
   liquida da Visao Geral. Os salarios sao por mes (AAAA-MM), comparados como texto. */
export function custosDoPeriodo(despesas, pagamentos, periodo) {
  const totalDespesas = (despesas || [])
    .filter(e => e.date && e.date >= periodo.inicio && e.date <= periodo.fim)
    .reduce((s, e) => s + emEur(e.amount, e.currency), 0);
  const inicioYM = periodo.inicio.slice(0, 7);
  const fimYM = periodo.fim.slice(0, 7);
  const totalSalarios = (pagamentos || [])
    .filter(p => {
      const ym = `${p.year}-${String(p.month).padStart(2, '0')}`;
      return ym >= inicioYM && ym <= fimYM;
    })
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  return { totalDespesas, totalSalarios };
}

/* Aviso de erro do Financeiro (role=alert), com "Tentar de novo" quando ha onRetry */
export function AvisoErro({ mensagem, onRetry, className = '' }) {
  const t = useT();
  return (
    <div role="alert" className={`flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--error)] bg-[var(--error-light)] px-4 py-3 ${className}`}>
      <p className="text-sm font-body text-[var(--error)] min-w-0">{mensagem}</p>
      {onRetry && (
        <Button type="button" variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>{t('financial.errors.retry')}</Button>
      )}
    </div>
  );
}
