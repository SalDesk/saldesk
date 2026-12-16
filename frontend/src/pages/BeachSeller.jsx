import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus, Euro, Clock, Check, Calendar, Sun,
  TrendingUp, LogOut, BarChart2, MapPin, User,
  ChevronLeft, ChevronRight, Trophy, MessageCircle,
  ClipboardCheck, X,
} from 'lucide-react';
import { listReservations } from '../services/reservationsService';
import {
  listSellerCommissions, getSellerCommissionPct,
} from '../services/sellerService';
import { comissaoConta, somaComissoes } from '../utils/comissoes';
import { getMyProfile } from '../services/staffService';
import useAuthStore from '../store/authStore';
import Logo from '../components/shared/Logo';
import StaffChat from '../components/shared/StaffChat';
import { buildWhatsAppLink } from '../utils/whatsapp';
import LanguageToggle from '../components/shared/LanguageToggle';
import { useT, getT } from '../i18n';
import { useLingua, formatarData } from '../utils/formatoLingua';
import { rotuloMes } from '../utils/rotuloMes';
import { rotuloDiaMes } from '../utils/formatoVendedor';
import { eurosInteiros } from './reservations/shared';

/* ── helpers ── */
/* Data local do dispositivo, nao UTC -- Cabo Verde e UTC-1, por isso
   toISOString() mostrava sempre o dia seguinte entre as 23h e a meia-noite
   locais, escondendo as reservas de "hoje" nessa janela. */
const TODAY = new Date().toLocaleDateString('en-CA');
const TOUR_ICON_BG = ['bg-turquoise-100 text-turquoise-700', 'bg-sand-100 text-sand-600', 'bg-ocean-100 text-ocean-700'];

/* Dia e mes curtos na lingua do painel (AAAA-MM-DD le-se como data local) */
function fmtDate(d, lang) {
  if (!d) return '—';
  return formatarData(d, { day: '2-digit', month: 'short' }, lang);
}

/* Data AAAA-MM-DD do passeio: em pt aparece gravada, como sempre; nas outras linguas na lingua do painel */
function fmtPasseio(d, lang) {
  return lang === 'pt' ? d : formatarData(d, {}, lang);
}

/* Data LOCAL (nao UTC) em que a venda foi feita, a partir de created_at.
   "Hoje"/"Meta Pessoal" tem de reflectir quando o vendedor VENDEU, nao a
   data do passeio (check_in) -- um vendedor de praia vende constantemente
   tours para dias futuros, por isso filtrar por check_in escondia quase
   todas as vendas reais do dia. As comissoes (seller_commissions) ja
   sempre usaram created_at; esta funcao alinha as reservas com o mesmo
   criterio. */
function saleDateLocal(createdAt) {
  if (!createdAt) return null;
  return new Date(createdAt).toLocaleDateString('en-CA');
}

function buildShiftSummaryText({ sellerName, date, reservations, commission, t, lang }) {
  const fmtMoney = (v) => eurosInteiros(v, lang);
  const lines = [
    t('beachSeller.shift.summaryTitle', { name: sellerName }),
    `${rotuloDiaMes(date, t)}`,
    '',
    t('beachSeller.shift.salesLine', { n: reservations.length }),
    t('beachSeller.shift.totalLine', { amount: fmtMoney(reservations.reduce((s, r) => s + Number(r.total_price || 0), 0)) }),
    t('beachSeller.shift.commissionLine', { amount: fmtMoney(commission) }),
    '',
  ];
  if (reservations.length > 0) {
    lines.push(t('beachSeller.shift.detail'));
    reservations.forEach(r => {
      lines.push(`- ${r.customer_name} · ${fmtMoney(r.total_price)}`);
    });
  }
  return lines.join('\n');
}

/* O rotulo vem de beachSeller.status.<estado> */
const STATUS_CFG = {
  pending:     { cls: 'bg-sand-100 text-sand-600'         },
  confirmed:   { cls: 'bg-ocean-50 text-ocean-700'        },
  checked_in:  { cls: 'bg-turquoise-100 text-turquoise-700' },
  checked_out: { cls: 'bg-n-100 text-n-500'               },
  cancelled:   { cls: 'bg-red-50 text-error'              },
};

/* ─────────────────────── Main ─────────────────────── */
export default function BeachSeller() {
  const t = useT();
  const lang = useLingua();
  const fmtMoney = (v) => eurosInteiros(v, lang);
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();

  const sellerId   = user?.user_metadata?.staff_id || user?.id || 'unknown';
  const sellerName = user?.user_metadata?.name || user?.email?.split('@')[0] || t('beachSeller.fallbackName');

  const [profile, setProfile] = useState(null);
  /* commission_pct real vem do proprio perfil (GET /staff/me) -- o
     mecanismo antigo (getSellerCommissionPct/localStorage) nunca era
     preenchido em lado nenhum do codigo, por isso mostrava sempre o
     valor por omissao (10%) em vez da percentagem real configurada
     pelo operador. Fica so como ultimo recurso se o perfil falhar. */
  const commPct = profile?.commission_pct ?? getSellerCommissionPct(sellerId, 10);

  useEffect(() => {
    getMyProfile().then(setProfile).catch(() => {});
  }, []);

  const [activeTab,    setActiveTab]    = useState('hoje');
  const [reservations, setReservations] = useState([]);
  const [commissions,  setCommissions]  = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [viewMonth,    setViewMonth]    = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [reservMode,     setReservMode]     = useState('hoje'); // 'hoje' | 'mes'
  const [reservViewMonth, setReservViewMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [showShiftSummary, setShowShiftSummary] = useState(false);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      listReservations({ seller_id: sellerId }).catch(() => []),
      listSellerCommissions(sellerId).catch(() => []),
    ]).then(([res, comms]) => {
      setReservations(res || []);
      setCommissions(comms || []);
    }).finally(() => setLoading(false));
  }, [sellerId]);

  /* Commission stats — mes actual fixo, usado no card do cabecalho */
  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const totalCurrentMonth = useMemo(() =>
    somaComissoes(commissions.filter(c => c.created_at?.startsWith(currentMonthKey))),
    [commissions, currentMonthKey],
  );

  /* Commission stats — mes navegavel, usado na aba "Minhas Comissoes" */
  const monthKey = `${viewMonth.year}-${String(viewMonth.month + 1).padStart(2, '0')}`;
  const isCurrentMonth = viewMonth.year === now.getFullYear() && viewMonth.month === now.getMonth();

  const monthComms = useMemo(() =>
    commissions.filter(c => c.created_at?.startsWith(monthKey)),
    [commissions, monthKey],
  );

  const totalMonth   = somaComissoes(monthComms);
  const totalPaid    = monthComms.filter(c => c.status === 'paid').reduce((s, c) => s + c.amount, 0);
  const totalPending = monthComms.filter(c => c.status === 'pending').reduce((s, c) => s + c.amount, 0);

  /* Reservas de hoje — fixo, usado no card do cabecalho independentemente do modo da aba.
     Filtra por quando a venda foi feita (created_at), nao pela data do
     passeio (check_in) -- ver nota junto de saleDateLocal(). */
  const todayReservations = useMemo(() =>
    reservations.filter(r => saleDateLocal(r.created_at) === TODAY),
    [reservations],
  );
  const totalToday = todayReservations.reduce((s, r) => s + Number(r.total_price || 0), 0);

  /* Reservas filtradas conforme o modo seleccionado na aba "Hoje" (hoje vs mes navegavel) */
  const reservMonthKey = `${reservViewMonth.year}-${String(reservViewMonth.month + 1).padStart(2, '0')}`;
  const isReservCurrentMonth = reservViewMonth.year === now.getFullYear() && reservViewMonth.month === now.getMonth();
  const reservationsFiltered = useMemo(() => {
    if (reservMode === 'hoje') return reservations.filter(r => saleDateLocal(r.created_at) === TODAY);
    return reservations.filter(r => saleDateLocal(r.created_at)?.startsWith(reservMonthKey));
  }, [reservations, reservMode, reservMonthKey]);

  /* Meta pessoal — recordes historicos por dia de VENDA (reservations ja vem filtrado por vendedor) */
  const dailyStats = useMemo(() => {
    const byDay = {};
    reservations.forEach(r => {
      const day = saleDateLocal(r.created_at);
      if (!byDay[day]) byDay[day] = { count: 0, total: 0 };
      byDay[day].count += 1;
      byDay[day].total += Number(r.total_price || 0);
    });
    return byDay;
  }, [reservations]);

  const recordDay = useMemo(() => {
    let best = { day: null, count: 0, total: 0 };
    Object.entries(dailyStats).forEach(([day, stats]) => {
      if (stats.total > best.total) best = { day, ...stats };
    });
    return best;
  }, [dailyStats]);

  const recordCountDay = useMemo(() => {
    let best = { day: null, count: 0, total: 0 };
    Object.entries(dailyStats).forEach(([day, stats]) => {
      if (stats.count > best.count) best = { day, ...stats };
    });
    return best;
  }, [dailyStats]);

  const todayStats = dailyStats[TODAY] || { count: 0, total: 0 };

  /* Fim de turno — comissao gerada hoje */
  const todayCommission = useMemo(() =>
    somaComissoes(commissions.filter(c => c.created_at?.startsWith(TODAY))),
    [commissions],
  );

  const isBeatingRecordValue = recordDay.total > 0 && todayStats.total >= recordDay.total;
  const isBeatingRecordCount = recordCountDay.count > 0 && todayStats.count >= recordCountDay.count;

  function getMotivationMessage() {
    if (todayStats.count === 0) {
      return recordCountDay.count > 0
        ? t('beachSeller.goal.record', { n: recordCountDay.count })
        : t('beachSeller.goal.first');
    }
    if (isBeatingRecordValue && isBeatingRecordCount) {
      return t('beachSeller.goal.newRecord');
    }
    const remaining = Math.max(0, recordCountDay.count - todayStats.count);
    if (remaining > 0 && remaining <= 2) {
      return t('beachSeller.goal.remaining', { n: remaining });
    }
    return t('beachSeller.goal.keepGoing');
  }


  function handleLogout() { logout(); navigate('/login'); }

  return (
    <div className="min-h-screen bg-n-50 flex flex-col">
      {/* Header — fundo a toda a largura, conteudo centrado numa coluna legivel */}
      <header className="bg-gradient-to-br from-ocean-900 to-ocean-700 shadow-lg rounded-b-3xl md:rounded-none">
        <div className="max-w-6xl mx-auto px-5 md:px-8 lg:px-12 pt-6 pb-6 md:pb-8">
          <div className="flex items-center justify-between mb-5">
            <Logo white size="sm" />
            <div className="flex items-center gap-1">
              <LanguageToggle variant="white" />
              <button onClick={() => navigate('/vendedor/perfil')}
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition-all">
                <User size={18} strokeWidth={1.75} className="text-ocean-200" />
              </button>
              <button onClick={handleLogout}
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition-all">
                <LogOut size={18} strokeWidth={1.75} className="text-ocean-200" />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-2">
              <Sun size={20} strokeWidth={1.75} className="text-sand-400" />
              <p className="font-display font-bold text-2xl text-white">{t('beachSeller.hello', { name: sellerName })}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setShowShiftSummary(true)}
                className="flex items-center gap-2 px-3 py-2 bg-white/10 rounded-xl text-white text-xs font-body font-semibold hover:bg-white/20 transition-colors"
              >
                <ClipboardCheck size={15} strokeWidth={1.75} />
                {t('beachSeller.shiftEnd')}
              </button>
              <button
                onClick={() => navigate('/vendedor/nova-reserva')}
                className="hidden md:flex items-center gap-2 px-4 py-2 bg-sand-500 text-ocean-900 rounded-xl text-xs font-body font-bold hover:bg-sand-600 transition-colors"
              >
                <Plus size={15} strokeWidth={2.5} />
                {t('beachSeller.newBooking')}
              </button>
            </div>
          </div>
          <p className="text-ocean-300 text-sm font-body">{t('beachSeller.readyForNext')}</p>

          {/* Stats cards */}
          <div className="grid grid-cols-2 gap-3 mt-5 max-w-xl">
            <div className="bg-sand-500 rounded-3xl p-4">
              <TrendingUp size={20} strokeWidth={1.75} className="text-ocean-900 mb-2" />
              <p className="font-display font-bold text-3xl text-ocean-900 leading-none">{fmtMoney(totalToday)}</p>
              <p className="text-ocean-900/70 text-xs font-body font-semibold mt-1.5">
                {t('beachSeller.todayBookings', { n: todayReservations.length })}
              </p>
            </div>
            <div className="bg-gradient-to-br from-turquoise-600 to-turquoise-400 rounded-3xl p-4">
              <Euro size={20} strokeWidth={1.75} className="text-white mb-2" />
              <p className="font-display font-bold text-3xl text-white leading-none">{fmtMoney(totalCurrentMonth)}</p>
              <p className="text-white/80 text-xs font-body font-semibold mt-1.5">{t('beachSeller.commissionMonth')}</p>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto w-full px-4 md:px-8 lg:px-12">
        {/* Meta pessoal */}
        {recordCountDay.day ? (
          <div className="mt-3 bg-gradient-to-r from-turquoise-500 to-turquoise-700 rounded-2xl p-4 text-white">
            <div className="flex items-center gap-2 mb-2">
              <Trophy size={18} strokeWidth={1.75} />
              <p className="font-display font-bold text-sm">{t('beachSeller.goal.title')}</p>
            </div>
            <p className="text-sm font-body opacity-90">{getMotivationMessage()}</p>
            <div className="flex items-center gap-4 mt-3 pt-3 border-t border-white/20">
              <div>
                <p className="text-[10px] font-mono uppercase tracking-wide opacity-70">{t('beachSeller.goal.recordSales')}</p>
                <p className="font-display font-bold text-lg">{recordCountDay.count}</p>
              </div>
              <div>
                <p className="text-[10px] font-mono uppercase tracking-wide opacity-70">{t('beachSeller.goal.recordValue')}</p>
                <p className="font-display font-bold text-lg">{fmtMoney(recordDay.total)}</p>
              </div>
              <div>
                <p className="text-[10px] font-mono uppercase tracking-wide opacity-70">{t('beachSeller.goal.today')}</p>
                <p className="font-display font-bold text-lg">{todayStats.count} · {fmtMoney(todayStats.total)}</p>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-3 bg-gradient-to-r from-turquoise-500 to-turquoise-700 rounded-2xl p-4 text-white flex items-center gap-3">
            <Trophy size={20} strokeWidth={1.75} className="shrink-0" />
            <p className="text-sm font-body font-semibold">{t('beachSeller.goal.noSales')}</p>
          </div>
        )}

        {/* Tabs */}
        <div className="flex mt-5 gap-1 bg-n-100 rounded-2xl p-1 max-w-lg">
          {[
            { key: 'hoje',      label: t('beachSeller.tabs.today')       },
            { key: 'comissoes', label: t('beachSeller.tabs.commissions') },
            { key: 'chat',      label: t('beachSeller.tabs.chat')        },
          ].map(t => (
            <button key={t.key} onClick={() => setActiveTab(t.key)}
              className={`flex-1 py-3 rounded-xl text-sm font-body font-semibold transition-colors ${
                activeTab === t.key ? 'bg-white text-ocean-700 shadow-sm' : 'text-n-500'
              }`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 md:px-8 lg:px-12 py-4 space-y-3 pb-28 md:pb-10">
        {loading ? (
          <div className="flex justify-center py-16">
            <div className="w-8 h-8 border-3 border-ocean-200 border-t-ocean-700 rounded-full animate-spin" />
          </div>
        ) : activeTab === 'hoje' ? (
          <>
            {/* Selector de modo */}
            <div className="flex items-center gap-2 mb-3">
              <button
                onClick={() => setReservMode('hoje')}
                className={`px-3 py-1.5 rounded-lg text-xs font-body font-semibold transition-colors ${
                  reservMode === 'hoje' ? 'bg-ocean-700 text-white' : 'bg-n-100 text-n-500'
                }`}
              >
                {t('beachSeller.mode.today')}
              </button>
              <button
                onClick={() => setReservMode('mes')}
                className={`px-3 py-1.5 rounded-lg text-xs font-body font-semibold transition-colors ${
                  reservMode === 'mes' ? 'bg-ocean-700 text-white' : 'bg-n-100 text-n-500'
                }`}
              >
                {t('beachSeller.mode.byMonth')}
              </button>
            </div>

            {/* Navegacao de mes */}
            {reservMode === 'mes' && (
              <div className="flex items-center justify-between px-1 mb-3">
                <button
                  type="button"
                  onClick={() => setReservViewMonth(v => {
                    const m = v.month === 0 ? 11 : v.month - 1;
                    const y = v.month === 0 ? v.year - 1 : v.year;
                    return { year: y, month: m };
                  })}
                  className="w-9 h-9 rounded-full flex items-center justify-center text-n-500 hover:bg-n-100 active:scale-95 transition-all"
                  aria-label={t('beachSeller.prevMonth')}
                >
                  <ChevronLeft size={18} strokeWidth={2} />
                </button>
                <p className="font-display font-bold text-base text-n-900">
                  {rotuloMes(reservViewMonth.month, t)} {reservViewMonth.year}
                </p>
                <button
                  type="button"
                  disabled={isReservCurrentMonth}
                  onClick={() => setReservViewMonth(v => {
                    const m = v.month === 11 ? 0 : v.month + 1;
                    const y = v.month === 11 ? v.year + 1 : v.year;
                    return { year: y, month: m };
                  })}
                  className={`w-9 h-9 rounded-full flex items-center justify-center transition-all ${
                    isReservCurrentMonth ? 'text-n-300 opacity-30 cursor-not-allowed' : 'text-n-500 hover:bg-n-100 active:scale-95'
                  }`}
                  aria-label={t('beachSeller.nextMonth')}
                >
                  <ChevronRight size={18} strokeWidth={2} />
                </button>
              </div>
            )}

            {reservationsFiltered.length === 0 ? (
              <div className="text-center py-16 text-n-400">
                <Calendar size={40} strokeWidth={1} className="mx-auto mb-3 text-n-300" />
                <p className="font-body font-semibold text-n-600">
                  {reservMode === 'hoje'
                    ? t('beachSeller.list.noneToday')
                    : t('beachSeller.list.noneMonth', { month: rotuloMes(reservViewMonth.month, t) })}
                </p>
                <p className="text-sm font-body text-n-400 mt-1">
                  {t('beachSeller.list.noneHint')}
                </p>
              </div>
            ) : (
              <>
                <p className="text-xs font-mono uppercase tracking-wider text-n-500 mb-2">
                  {reservMode === 'hoje'
                    ? t('beachSeller.list.countToday', { n: reservationsFiltered.length })
                    : t('beachSeller.list.countMonth', { n: reservationsFiltered.length, month: rotuloMes(reservViewMonth.month, t) })}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {reservationsFiltered.map((r, i) => {
                const estado = Object.prototype.hasOwnProperty.call(STATUS_CFG, r.status) ? r.status : 'pending';
                const sc  = STATUS_CFG[estado];
                const val = Number(r.total_price || 0);
                const com = val * (commPct / 100);
                const iconBg = TOUR_ICON_BG[i % TOUR_ICON_BG.length];
                return (
                  <div key={r.id} className="bg-white rounded-3xl border border-n-200 shadow-sm px-4 py-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${iconBg}`}>
                        <MapPin size={18} strokeWidth={1.75} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-display font-bold text-base text-n-900 truncate">
                          {r.customers?.first_name || r.customer_name || '—'}
                        </p>
                        <p className="text-sm font-body text-n-500 mt-0.5 truncate">
                          {r.units?.name || r.unit_name || '—'} · {t('beachSeller.list.pax', { n: r.guests || 1 })}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <span className={`text-xs font-mono px-2 py-1 rounded-lg ${sc.cls}`}>
                          {t(`beachSeller.status.${estado}`)}
                        </span>
                        {r.customer_phone && (
                          <a
                            href={buildWhatsAppLink(r.customer_phone, getT('pt')('beachSeller.list.whatsappGreeting', { name: r.customer_name }) /* mensagem ao cliente: sempre em portugues */)}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="w-8 h-8 rounded-full bg-[#25D366]/10 flex items-center justify-center text-[#25D366] hover:bg-[#25D366]/20 transition-colors"
                            aria-label={t('beachSeller.list.contactWhatsapp')}
                          >
                            <MessageCircle size={16} strokeWidth={1.75} />
                          </a>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-3 border-t border-n-100">
                      <div className="flex items-center gap-1 text-n-500">
                        <Clock size={13} strokeWidth={1.75} />
                        <span className="text-sm font-body">{t('beachSeller.list.tourDate', { date: fmtPasseio(r.check_in, lang) })}</span>
                      </div>
                      <div className="text-right">
                        <p className="font-display font-bold text-lg text-ocean-700">{fmtMoney(val)}</p>
                        {estado !== 'cancelled' && <p className="text-xs font-body text-turquoise-700">{t('beachSeller.list.commission', { amount: fmtMoney(com) })}</p>}
                      </div>
                    </div>
                  </div>
                );
                })}
                </div>
              </>
            )}
          </>
        ) : activeTab === 'comissoes' ? (
          /* Tab comissoes */
          <div className="space-y-4">
            {/* Navegacao de mes */}
            <div className="flex items-center justify-between px-1">
              <button
                type="button"
                onClick={() => setViewMonth(v => {
                  const m = v.month === 0 ? 11 : v.month - 1;
                  const y = v.month === 0 ? v.year - 1 : v.year;
                  return { year: y, month: m };
                })}
                className="w-9 h-9 rounded-full flex items-center justify-center text-n-500 hover:bg-n-100 active:scale-95 transition-all"
                aria-label={t('beachSeller.prevMonth')}
              >
                <ChevronLeft size={18} strokeWidth={2} />
              </button>
              <p className="font-display font-bold text-base text-n-900">
                {rotuloMes(viewMonth.month, t)} {viewMonth.year}
              </p>
              <button
                type="button"
                disabled={isCurrentMonth}
                onClick={() => setViewMonth(v => {
                  const m = v.month === 11 ? 0 : v.month + 1;
                  const y = v.month === 11 ? v.year + 1 : v.year;
                  return { year: y, month: m };
                })}
                className={`w-9 h-9 rounded-full flex items-center justify-center transition-all ${
                  isCurrentMonth ? 'text-n-300 opacity-30 cursor-not-allowed' : 'text-n-500 hover:bg-n-100 active:scale-95'
                }`}
                aria-label={t('beachSeller.nextMonth')}
              >
                <ChevronRight size={18} strokeWidth={2} />
              </button>
            </div>

            {/* Stats cards */}
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: t('beachSeller.comm.total'),   value: fmtMoney(totalMonth),   color: 'text-n-900',         bg: 'bg-white'         },
                { label: t('beachSeller.comm.paid'),    value: fmtMoney(totalPaid),    color: 'text-turquoise-700',  bg: 'bg-turquoise-50' },
                { label: t('beachSeller.comm.pending'), value: fmtMoney(totalPending), color: 'text-yellow-700',     bg: 'bg-yellow-50'     },
              ].map(m => (
                <div key={m.label} className={`${m.bg} rounded-2xl border border-n-200 px-3 py-3 text-center`}>
                  <p className={`font-display font-bold text-lg ${m.color}`}>{m.value}</p>
                  <p className="text-[10px] font-mono text-n-400 mt-0.5">{m.label}</p>
                </div>
              ))}
            </div>

            {/* Commission list */}
            {monthComms.length === 0 ? (
              <div className="text-center py-12 text-n-400">
                <BarChart2 size={36} strokeWidth={1} className="mx-auto mb-3 text-n-300" />
                <p className="font-body">{t('beachSeller.comm.none')}</p>
                <p className="text-sm text-n-400 mt-1">{t('beachSeller.comm.noneHint')}</p>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-mono uppercase tracking-wider text-n-500">
                  {t('beachSeller.comm.history', { month: rotuloMes(viewMonth.month, t) })}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                {[...monthComms].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(c => (
                  <div key={c.id} className="bg-white rounded-2xl border border-n-200 px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="font-body font-semibold text-n-800 truncate">{c.tour_name}</p>
                        <p className="text-xs font-mono text-n-400 mt-0.5">
                          {fmtDate(c.created_at?.slice(0, 10), lang)}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className={`font-display font-bold text-lg ${comissaoConta(c) ? 'text-turquoise-700' : 'text-n-400 line-through'}`}>{fmtMoney(c.amount)}</p>
                        <p className="text-[10px] font-body text-n-400">{t('beachSeller.comm.pctOf', { pct: c.percentage, amount: fmtMoney(c.reservations?.total_price) })}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between mt-2 pt-2 border-t border-n-100">
                      <span className={`text-xs font-mono px-2 py-0.5 rounded-lg flex items-center gap-1 ${c.status === 'paid' ? 'bg-turquoise-50 text-turquoise-700' : comissaoConta(c) ? 'bg-yellow-50 text-yellow-700' : 'bg-n-100 text-n-600'}`}>
                        {c.status === 'paid' && <Check size={11} strokeWidth={2} />}
                        {c.status === 'paid' ? t('beachSeller.comm.paid') : comissaoConta(c) ? t('beachSeller.comm.pending') : t('beachSeller.status.cancelled')}
                      </span>
                      {c.status === 'pending' && (
                        <span className="text-xs font-body text-n-400">
                          {t('beachSeller.comm.awaiting')}
                        </span>
                      )}
                      {c.status === 'paid' && c.paid_at && (
                        <span className="text-xs font-mono text-n-400">{fmtDate(c.paid_at.slice(0, 10), lang)}</span>
                      )}
                    </div>
                  </div>
                ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Tab chat — mesmo componente partilhado com o portal geral de staff */
          <div className="bg-white rounded-3xl border border-n-200 shadow-sm overflow-hidden">
            <StaffChat staffId={sellerId} height="70vh" />
          </div>
        )}
      </main>

      {/* Floating CTA — so mobile, o botao equivalente ja vive no cabecalho em desktop */}
      <div className="md:hidden fixed bottom-0 inset-x-0 z-20 px-4 pb-5 pt-6 bg-gradient-to-t from-n-50 via-n-50/90 to-transparent">
        <button
          onClick={() => navigate('/vendedor/nova-reserva')}
          className="w-full h-16 bg-sand-500 text-ocean-900 rounded-full font-display font-bold text-lg flex items-center justify-center gap-2 shadow-2xl shadow-sand-500/30 active:scale-95 transition-all hover:bg-sand-600">
          <Plus size={24} strokeWidth={2.5} />
          {t('beachSeller.newBooking')}
        </button>
      </div>

      {/* Fim de Turno — bottom sheet */}
      {showShiftSummary && (
        <>
          <div
            className="fixed inset-0 bg-ocean-900/50 z-40"
            onClick={() => setShowShiftSummary(false)}
          />
          <div className="fixed z-50 bg-white shadow-xl max-h-[85vh] overflow-y-auto w-full
            bottom-0 inset-x-0 rounded-t-3xl
            md:bottom-auto md:inset-x-auto md:top-1/2 md:left-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:w-full md:max-w-lg md:rounded-3xl">
            <div className="flex justify-center pt-3 pb-1 md:hidden">
              <span className="w-10 h-1.5 rounded-full bg-n-300" />
            </div>
            <div className="px-5 py-4 space-y-4">
              <div className="flex items-center justify-between">
                <p className="font-display font-bold text-lg text-n-900">{t('beachSeller.shiftEnd')}</p>
                <button onClick={() => setShowShiftSummary(false)} className="text-n-400">
                  <X size={20} strokeWidth={1.75} />
                </button>
              </div>

              <div className="bg-gradient-to-br from-ocean-700 to-turquoise-600 rounded-2xl p-5 text-white">
                <p className="text-sm opacity-80">{rotuloDiaMes(TODAY, t)}</p>
                <div className="flex items-center gap-6 mt-3">
                  <div>
                    <p className="font-display font-bold text-3xl">{todayReservations.length}</p>
                    <p className="text-xs opacity-80">{t('beachSeller.shift.sales')}</p>
                  </div>
                  <div>
                    <p className="font-display font-bold text-3xl">{fmtMoney(totalToday)}</p>
                    <p className="text-xs opacity-80">{t('beachSeller.shift.totalSold')}</p>
                  </div>
                  <div>
                    <p className="font-display font-bold text-3xl">{fmtMoney(todayCommission)}</p>
                    <p className="text-xs opacity-80">{t('beachSeller.shift.commission')}</p>
                  </div>
                </div>
              </div>

              {todayReservations.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-mono uppercase tracking-wider text-n-500">{t('beachSeller.shift.todaySales')}</p>
                  {todayReservations.map(r => (
                    <div key={r.id} className="flex items-center justify-between bg-n-50 rounded-xl px-3 py-2.5">
                      <span className="text-sm font-body text-n-800">{r.customer_name}</span>
                      <span className="font-display font-bold text-sm text-ocean-700">{fmtMoney(r.total_price)}</span>
                    </div>
                  ))}
                </div>
              )}

              <a
                href={`https://wa.me/?text=${encodeURIComponent(
                  buildShiftSummaryText({
                    sellerName,
                    date: TODAY,
                    reservations: todayReservations,
                    commission: todayCommission,
                    t,
                    lang,
                  })
                )}`}
                target="_blank"
                rel="noreferrer"
                className="w-full h-14 bg-[#25D366] text-white rounded-2xl font-display font-bold flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
              >
                <MessageCircle size={18} strokeWidth={1.75} />
                {t('beachSeller.shift.share')}
              </a>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
