import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useParams, useNavigate, Route, Routes, NavLink } from 'react-router-dom';
import {
  Briefcase, Euro, LogOut, CheckCircle, PlayCircle, Clock, MapPin, User, ChevronRight, ChevronLeft, Car, AlertTriangle,
  Calendar, CalendarCheck, MessageCircle, Camera, Upload, Phone, Lock, Mail, Sun, FileText, Award, Plus, X,
} from 'lucide-react';
import api from '../services/api';
import {
  getMyProfile, updateMyProfile, getAvailability, setAvailability,
  listLeave, createLeave, getLeaveBalance, listDocuments, listCertifications,
} from '../services/staffService';
import ExpiryBadge from '../components/shared/ExpiryBadge';
import StaffChat from '../components/shared/StaffChat';
import { forgotPassword } from '../services/authService';
import { getMonthGrid } from '../utils/calendar';
import useAuthStore from '../store/authStore';
import { useToast } from '../store/toastStore';
import Button from '../components/ui/Button';
import LoadingSpinner from '../components/shared/LoadingSpinner';
import Logo from '../components/shared/Logo';
import WhatsAppSend from '../components/messaging/WhatsAppSend';
import { useT } from '../i18n';
import { mensagemErro } from '../utils/mensagemErro';
import { formatarData, useLingua } from '../utils/formatoLingua';
import { lerFotoPerfil } from '../utils/fotoPerfil';
import { textoDiasAusencia } from '../utils/diasFerias';
import LanguageToggle from '../components/shared/LanguageToggle';
import { rotuloCargo, rotuloDia, rotuloMes, rotuloTipoFerias, rotuloEstadoFerias, TIPOS_FERIAS, tryParseNotes } from './staff/shared';

/* O portal fica fora da moldura do painel: tem a sua propria troca de lingua no cabecalho */
const STATUS_CFG = {
  pending:     { rotulo: 'staffPortal.status.pending',    cls: 'bg-sand-100 text-sand-600' },
  confirmed:   { rotulo: 'staffPortal.status.confirmed',  cls: 'bg-ocean-50 text-ocean-700' },
  in_progress: { rotulo: 'staffPortal.status.inProgress', cls: 'bg-turquoise-100 text-turquoise-700' },
  completed:   { rotulo: 'staffPortal.status.completed',  cls: 'bg-n-100 text-n-500' },
  cancelled:   { rotulo: 'staffPortal.status.cancelled',  cls: 'bg-red-50 text-error' },
};
const TOUR_ICON_BG = ['bg-turquoise-100 text-turquoise-700', 'bg-sand-100 text-sand-600', 'bg-ocean-100 text-ocean-700'];
/* Cabecalho do calendario, de domingo a sabado (valores de staff.days) */
const DIAS_CALENDARIO = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sab'];
/* Data local do dispositivo, nao UTC -- ver nota em BeachSeller.jsx */
const TODAY = new Date().toLocaleDateString('en-CA');

function formatDate(d, lang) {
  if (!d) return '—';
  return formatarData(new Date(d + 'T00:00:00Z'), { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }, lang);
}

function StatusBadge({ status }) {
  const t = useT();
  const sc = STATUS_CFG[status] || STATUS_CFG.pending;
  return <span className={`text-xs font-mono px-2 py-1 rounded-lg ${sc.cls}`}>{t(sc.rotulo)}</span>;
}

function getWeekRange() {
  const now = new Date();
  const day = now.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = new Date(now); monday.setDate(now.getDate() + mondayOffset);
  const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
  /* Data local do dispositivo, nao UTC -- ver nota junto de TODAY. */
  return { monday: monday.toLocaleDateString('en-CA'), sunday: sunday.toLocaleDateString('en-CA') };
}

/* ─── Vista: Lista de trabalhos ─── */
function JobsList({ jobs, loading }) {
  const navigate = useNavigate();
  const t = useT();
  const lang = useLingua();

  if (loading) return <div className="flex justify-center py-16"><LoadingSpinner size={28}/></div>;

  const upcoming  = jobs.filter(j => ['pending','confirmed','in_progress'].includes(j.status))
    .sort((a, b) => (a.reservations?.check_in || '').localeCompare(b.reservations?.check_in || ''));
  const history   = jobs.filter(j => ['completed','cancelled'].includes(j.status)).slice(0,10);
  const nextJob   = upcoming[0] || null;

  const { monday, sunday } = getWeekRange();
  const weeklyCount = jobs.filter(j => {
    const d = j.reservations?.check_in;
    return d && d >= monday && d <= sunday;
  }).length;

  return (
    <div className="px-4 py-4 space-y-6">
      {/* Proximo trabalho */}
      <div>
        <p className="text-xs font-mono font-bold uppercase tracking-wide text-n-500 mb-2">{t('staffPortal.jobs.next')}</p>
        {nextJob ? (
          <button onClick={() => navigate(`/staff/jobs/${nextJob.id}`)}
            className="w-full bg-gradient-to-br from-ocean-700 to-turquoise-600 rounded-2xl p-4 flex items-center justify-between text-left active:scale-[0.99] transition-all">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                <MapPin size={18} strokeWidth={1.75} className="text-white" />
              </div>
              <div>
                <p className="font-display font-bold text-base text-white">{nextJob.reservations?.units?.name || '—'}</p>
                <p className="text-xs font-body text-white/80 mt-0.5">
                  {nextJob.reservations?.customer_name} · {formatDate(nextJob.reservations?.check_in, lang)}
                </p>
              </div>
            </div>
            <ChevronRight size={18} strokeWidth={1.75} className="text-white/70 shrink-0" />
          </button>
        ) : (
          <div className="bg-white rounded-2xl border border-n-200 p-5 text-center text-n-400">
            <Briefcase size={24} strokeWidth={1.25} className="mx-auto mb-2" />
            <p className="text-sm font-body">{t('staffPortal.jobs.noneScheduled')}</p>
          </div>
        )}
        <p className="text-xs font-body text-n-400 mt-2 text-center">{t('staffPortal.jobs.thisWeek', { n: weeklyCount })}</p>
      </div>

      <div>
        <p className="text-xs font-mono font-bold uppercase tracking-wide text-n-500 mb-3">{t('staffPortal.jobs.upcoming')}</p>
        {upcoming.length === 0 ? (
          <div className="text-center py-8 text-n-400"><Briefcase size={28} strokeWidth={1.25} className="mx-auto mb-2"/><p className="text-sm font-body">{t('staffPortal.jobs.nonePending')}</p></div>
        ) : upcoming.map((j, i) => (
          <button key={j.id} onClick={() => navigate(`/staff/jobs/${j.id}`)}
            className="w-full bg-white rounded-3xl border border-n-200 shadow-sm px-4 py-4 mb-3 flex items-center gap-3 text-left hover:border-turquoise-300 transition-colors">
            <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${TOUR_ICON_BG[i % TOUR_ICON_BG.length]}`}>
              <MapPin size={18} strokeWidth={1.75} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-display font-bold text-sm text-n-900 truncate">{j.reservations?.units?.name}</p>
              <p className="text-xs font-body text-n-500 mt-0.5 truncate">{j.reservations?.customer_name} · {formatDate(j.reservations?.check_in, lang)}</p>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <StatusBadge status={j.status} />
              <ChevronRight size={16} strokeWidth={1.75} className="text-n-300"/>
            </div>
          </button>
        ))}
      </div>

      {history.length > 0 && (
        <div>
          <p className="text-xs font-mono font-bold uppercase tracking-wide text-n-500 mb-3">{t('staffPortal.jobs.recent')}</p>
          {history.map(j => (
            <div key={j.id} className="bg-white rounded-2xl border border-n-100 px-4 py-3 mb-2 flex items-center justify-between opacity-70">
              <div>
                <p className="text-sm font-body font-semibold text-n-700">{j.reservations?.units?.name}</p>
                <p className="text-xs font-body text-n-400">{formatDate(j.reservations?.check_in, lang)}</p>
              </div>
              <StatusBadge status={j.status} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* Notas do gestor: as tarefas criadas no quadro vem em JSON (titulo, descricao, prazo, lista); o resto e texto */
function NotasGestor({ notas }) {
  const t = useT();
  const lang = useLingua();
  const tarefa = tryParseNotes(notas);
  const ehTarefa = tarefa && typeof tarefa === 'object' && !Array.isArray(tarefa);
  const lista = ehTarefa && Array.isArray(tarefa.checklist) ? tarefa.checklist.filter(Boolean) : [];
  return (
    <div className="bg-n-50 rounded-xl px-3 py-2">
      <p className="text-xs font-mono font-bold uppercase tracking-wide text-n-500 mb-1">{t('staffPortal.job.managerNotes')}</p>
      {!ehTarefa ? <p className="text-sm font-body text-n-700 break-words">{notas}</p> : (
        <div className="space-y-1 text-sm font-body text-n-700 break-words">
          {tarefa.title && <p className="font-semibold">{tarefa.title}</p>}
          {tarefa.desc && <p>{tarefa.desc}</p>}
          {tarefa.due && <p className="text-xs text-n-500">{t('staffPortal.job.due')}: {formatDate(String(tarefa.due).slice(0, 10), lang)}</p>}
          {lista.length > 0 && <ul className="list-disc pl-5">{lista.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

/* ─── Vista: Detalhe de trabalho ─── */
function JobDetail({ staffId, onMudou }) {
  const t = useT();
  const toast = useToast();
  const lang = useLingua();
  const { jobId } = useParams();
  const navigate  = useNavigate();
  const [job, setJob]       = useState(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing]   = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [reportText, setReportText] = useState('');
  const [reporting, setReporting]   = useState(false);
  const [reportDone, setReportDone] = useState(false);

  useEffect(() => {
    api.get(`/staff/${staffId}/jobs`).then(r => {
      const found = (r.data.data || []).find(j => j.id === jobId);
      setJob(found || null);
    }).catch(err => toast.error(mensagemErro(err, t, t('staffPortal.jobs.errorLoad'))))
      .finally(() => setLoading(false));
  }, [staffId, jobId]);

  async function updateStatus(action, notes = '') {
    setActing(true);
    try {
      await api.put(`/assignments/${jobId}/${action}`, { notes_staff: notes });
      onMudou?.();
      navigate('/staff/jobs');
    } catch (err) {
      toast.error(mensagemErro(err, t, t('staffPortal.job.errorUpdate')));
    } finally { setActing(false); }
  }

  async function handleReportIssue() {
    if (!reportText.trim()) return;
    setReporting(true);
    try {
      await api.put(`/assignments/${jobId}/notes`, { notes_staff: reportText });
      setReportDone(true);
      setShowReport(false);
      setReportText('');
    } catch (err) {
      toast.error(mensagemErro(err, t, t('staffPortal.job.errorReport')));
    } finally { setReporting(false); }
  }

  if (loading) return <div className="flex justify-center py-16"><LoadingSpinner size={28}/></div>;
  if (!job) return <div className="p-4 text-center text-n-400">{t('staffPortal.job.notFound')}</div>;

  const r = job.reservations;

  return (
    <div className="px-4 py-4">
      <button onClick={() => navigate('/staff/jobs')} className="text-xs font-body font-semibold text-ocean-700 mb-4 flex items-center gap-1">
        <ChevronLeft size={14} strokeWidth={2}/> {t('staffPortal.job.back')}
      </button>

      <div className="bg-white rounded-3xl border border-n-200 shadow-sm p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display font-bold text-base text-n-900">{r?.units?.name}</h2>
          <StatusBadge status={job.status} />
        </div>

        <div className="space-y-3 py-3 border-y border-n-100">
          <InfoRow icon={User}    label={t('staffPortal.job.customer')} value={r?.customer_name} />
          <InfoRow icon={Clock}   label={t('staffPortal.job.checkIn')}  value={formatDate(r?.check_in, lang)} />
          <InfoRow icon={Clock}   label={t('staffPortal.job.checkOut')} value={formatDate(r?.check_out, lang)} />
          {job.fleet?.name && <InfoRow icon={Car} label={t('staffPortal.job.vehicle')} value={job.fleet.name} />}
          {job.earnings_amount > 0 && <InfoRow icon={Euro} label={t('staffPortal.job.earnings')} value={`€${Number(job.earnings_amount).toFixed(2)}`} />}
        </div>

        <WhatsAppSend reservationId={job.reservation_id} status={r?.status} />

        {job.notes_manager && <NotasGestor notas={job.notes_manager} />}

        <div className="space-y-2 pt-2">
          {job.status === 'pending' && (
            <button onClick={() => updateStatus('confirm')} disabled={acting}
              className="w-full h-12 bg-turquoise-600 hover:bg-turquoise-700 text-white rounded-2xl font-display font-bold text-sm flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-50">
              <CheckCircle size={17} strokeWidth={1.75} />
              {acting ? t('staffPortal.job.confirming') : t('staffPortal.job.confirm')}
            </button>
          )}
          {job.status === 'confirmed' && (
            <button onClick={() => updateStatus('start')} disabled={acting}
              className="w-full h-12 bg-turquoise-600 hover:bg-turquoise-700 text-white rounded-2xl font-display font-bold text-sm flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-50">
              <PlayCircle size={17} strokeWidth={1.75} />
              {acting ? t('staffPortal.job.starting') : t('staffPortal.job.start')}
            </button>
          )}
          {job.status === 'in_progress' && (
            <button onClick={() => updateStatus('complete')} disabled={acting}
              className="w-full h-12 bg-sand-500 hover:bg-sand-600 text-ocean-900 rounded-2xl font-display font-bold text-sm flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-50">
              {acting ? t('staffPortal.job.completing') : t('staffPortal.job.markCompleted')}
            </button>
          )}
        </div>

        {job.fleet?.name && (
          <div className="pt-2 border-t border-n-100">
            {reportDone && (
              <p className="text-xs font-body text-turquoise-700 mb-2">{t('staffPortal.job.reported')}</p>
            )}
            {!showReport ? (
              <button onClick={() => setShowReport(true)}
                className="w-full text-sm font-body font-semibold text-error flex items-center justify-center gap-1.5 py-2">
                <AlertTriangle size={14} strokeWidth={1.75} />
                {t('staffPortal.job.report')}
              </button>
            ) : (
              <div className="space-y-2">
                <textarea
                  value={reportText} onChange={e => setReportText(e.target.value)}
                  rows={3} placeholder={t('staffPortal.job.reportPlaceholder')}
                  className="w-full px-3 py-2 rounded-xl border border-n-300 text-sm font-body bg-n-100 focus:outline-none focus:ring-2 focus:ring-turquoise-300 focus:border-turquoise-600 focus:bg-white resize-none"
                />
                <div className="flex gap-2">
                  <Button variant="secondary" className="flex-1" onClick={() => { setShowReport(false); setReportText(''); }}>
                    {t('staffPortal.job.cancel')}
                  </Button>
                  <Button className="flex-1" loading={reporting} disabled={!reportText.trim()} onClick={handleReportIssue}>
                    {t('staffPortal.job.send')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function InfoRow({ icon: Icon, label, value }) {
  return (
    <div className="flex items-center gap-3">
      <Icon size={15} strokeWidth={1.75} className="text-n-400 shrink-0"/>
      <span className="text-xs font-body text-n-500 w-20">{label}</span>
      <span className="text-sm font-body font-semibold text-n-800">{value || '—'}</span>
    </div>
  );
}

/* ─── Vista: Calendario ─── */
function StaffCalendar({ jobs, loading }) {
  const navigate = useNavigate();
  const t = useT();
  const [viewMonth, setViewMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  const jobsByDate = useMemo(() => {
    const map = {};
    (jobs || []).forEach(j => {
      const d = j.reservations?.check_in;
      if (!d) return;
      if (!map[d]) map[d] = [];
      map[d].push(j);
    });
    return map;
  }, [jobs]);

  function dayStyle(d) {
    const dayJobs = jobsByDate[d] || [];
    const isToday = d === TODAY;
    if (dayJobs.length === 0) {
      return isToday
        ? 'bg-ocean-50 border-2 border-ocean-300 text-ocean-700'
        : 'text-n-700';
    }
    const statuses = dayJobs.map(j => j.status);
    if (statuses.includes('in_progress')) return 'bg-turquoise-500 text-white';
    if (statuses.includes('confirmed'))   return 'bg-ocean-700 text-white';
    if (statuses.includes('pending'))     return 'bg-sand-100 border border-sand-400 text-sand-700';
    return 'bg-n-200 text-n-600';
  }

  if (loading) return <div className="flex justify-center py-16"><LoadingSpinner size={28}/></div>;

  return (
    <div className="px-4 py-4 space-y-4">
      {/* Navegacao de mes */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setViewMonth(v => {
            const m = v.month === 0 ? 11 : v.month - 1;
            const y = v.month === 0 ? v.year - 1 : v.year;
            return { year: y, month: m };
          })}
          className="w-9 h-9 rounded-full flex items-center justify-center text-n-500 hover:bg-n-100 active:scale-95 transition-all"
          aria-label={t('staffPortal.calendar.prev')}
        >
          <ChevronLeft size={18} strokeWidth={2}/>
        </button>
        <p className="font-display font-bold text-base text-n-900">
          {rotuloMes(viewMonth.month, t)} {viewMonth.year}
        </p>
        <button
          type="button"
          onClick={() => setViewMonth(v => {
            const m = v.month === 11 ? 0 : v.month + 1;
            const y = v.month === 11 ? v.year + 1 : v.year;
            return { year: y, month: m };
          })}
          className="w-9 h-9 rounded-full flex items-center justify-center text-n-500 hover:bg-n-100 active:scale-95 transition-all"
          aria-label={t('staffPortal.calendar.next')}
        >
          <ChevronRight size={18} strokeWidth={2}/>
        </button>
      </div>

      {/* Cabecalho dos dias */}
      <div className="grid grid-cols-7 gap-1">
        {DIAS_CALENDARIO.map(d => (
          <div key={d} className="text-center text-[10px] font-mono uppercase tracking-wide text-n-400 py-1">{rotuloDia(d, t)}</div>
        ))}
      </div>

      {/* Grelha */}
      <div className="space-y-1">
        {getMonthGrid(viewMonth.year, viewMonth.month).map((week, wi) => (
          <div key={wi} className="grid grid-cols-7 gap-1">
            {week.map((d, di) => {
              if (!d) return <div key={di}/>;
              const dayJobs = jobsByDate[d] || [];
              const hasJob  = dayJobs.length > 0;
              const dayNum  = Number(d.slice(8, 10));
              return (
                <button
                  key={d}
                  type="button"
                  disabled={!hasJob}
                  onClick={() => hasJob && navigate(`/staff/jobs/${dayJobs[0].id}`)}
                  className={`aspect-square rounded-xl flex flex-col items-center justify-center text-sm font-body font-semibold transition-all ${
                    hasJob ? 'active:scale-95' : 'cursor-default'
                  } ${dayStyle(d)}`}
                >
                  {dayNum}
                  {hasJob && <span className="w-1 h-1 rounded-full bg-current opacity-60 mt-0.5"/>}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {/* Legenda */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs font-body text-n-500">
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded-lg bg-ocean-700 shrink-0"/>{t('staffPortal.status.confirmed')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded-lg bg-turquoise-500 shrink-0"/>{t('staffPortal.status.inProgress')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded-lg bg-sand-100 border border-sand-400 shrink-0"/>{t('staffPortal.status.pending')}
        </span>
      </div>
    </div>
  );
}

/* ─── Vista: Disponibilidade ─── */
function StaffAvailability({ staffId }) {
  const t = useT();
  const toast = useToast();
  const [viewMonth, setViewMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [gravados, setGravados] = useState({}); /* dia -> o que esta no servidor */
  const [avail,  setAvail]  = useState({});     /* dia -> alteracoes por guardar */
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getAvailability(staffId, { from: TODAY })
      .then(d => setGravados(Object.fromEntries((d || []).map(x => [x.date, x]))))
      .catch(err => toast.error(mensagemErro(err, t, t('staffPortal.availability.errorLoad'))));
  }, [staffId]);

  const gravado = (d) => gravados[d]?.is_available ?? true;

  function toggle(dateStr) {
    setAvail(prev => {
      const novo = !(prev[dateStr] ?? gravado(dateStr));
      const { [dateStr]: _antes, ...resto } = prev;
      return novo === gravado(dateStr) ? resto : { ...resto, [dateStr]: novo };
    });
  }

  async function handleSave() {
    const dates = Object.entries(avail).map(([date, is_available]) => ({ date, is_available }));
    if (dates.length === 0) return;
    setSaving(true);
    try {
      await setAvailability(staffId, { dates });
      toast.success(t('staffPortal.availability.updated'));
      setGravados(prev => ({ ...prev, ...Object.fromEntries(dates.map(d => [d.date, d])) }));
      setAvail({});
    } catch (err) {
      toast.error(mensagemErro(err, t, t('staffPortal.availability.errorUpdate')));
    } finally {
      setSaving(false);
    }
  }

  const hasChanges = Object.keys(avail).length > 0;

  return (
    <div className="px-4 py-4 space-y-4">
      <p className="text-sm font-body text-n-500">
        {t('staffPortal.availability.intro')}
      </p>

      <div className="bg-white rounded-2xl border border-n-200 p-4">
        <div className="flex items-center justify-between mb-4">
          <button
            type="button"
            onClick={() => setViewMonth(v => {
              const m = v.month === 0 ? 11 : v.month - 1;
              const y = v.month === 0 ? v.year - 1 : v.year;
              return { year: y, month: m };
            })}
            className="w-9 h-9 rounded-full flex items-center justify-center text-n-500 hover:bg-n-100 active:scale-95 transition-all"
            aria-label={t('staffPortal.calendar.prev')}
          >
            <ChevronLeft size={18} strokeWidth={2} />
          </button>
          <p className="font-display font-bold text-base text-n-900">
            {rotuloMes(viewMonth.month, t)} {viewMonth.year}
          </p>
          <button
            type="button"
            onClick={() => setViewMonth(v => {
              const m = v.month === 11 ? 0 : v.month + 1;
              const y = v.month === 11 ? v.year + 1 : v.year;
              return { year: y, month: m };
            })}
            className="w-9 h-9 rounded-full flex items-center justify-center text-n-500 hover:bg-n-100 active:scale-95 transition-all"
            aria-label={t('staffPortal.calendar.next')}
          >
            <ChevronRight size={18} strokeWidth={2} />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1 mb-2">
          {DIAS_CALENDARIO.map(d => (
            <div key={d} className="text-center text-[10px] font-mono uppercase tracking-wide text-n-400 py-1">{rotuloDia(d, t)}</div>
          ))}
        </div>

        <div className="space-y-1">
          {getMonthGrid(viewMonth.year, viewMonth.month).map((week, wi) => (
            <div key={wi} className="grid grid-cols-7 gap-1">
              {week.map((d, di) => {
                if (!d) return <div key={di} />;
                const isPast = d < TODAY;
                const isT    = d === TODAY;
                const isAvailable = avail[d] ?? gravado(d);
                const ausente = !!gravados[d]?.on_leave;
                const dayNum = Number(d.slice(8, 10));
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={isPast || ausente}
                    aria-pressed={!isAvailable}
                    title={ausente ? t('staffPortal.availability.onLeave') : undefined}
                    onClick={() => toggle(d)}
                    className={`aspect-square rounded-xl flex items-center justify-center text-sm font-body font-semibold transition-all active:scale-95 ${
                      isPast
                        ? 'text-n-300 cursor-not-allowed'
                        : ausente
                        ? 'text-n-600 bg-n-200 cursor-not-allowed'
                        : isAvailable
                        ? `text-turquoise-700 bg-turquoise-50 ${isT ? 'border-2 border-turquoise-400' : ''}`
                        : 'text-error bg-red-50'
                    }`}
                  >
                    {dayNum}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-4 text-xs font-body text-n-500">
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-md bg-turquoise-50 border border-turquoise-200" />{t('staffPortal.availability.available')}</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-md bg-red-50 border border-red-200" />{t('staffPortal.availability.unavailable')}</span>
        {Object.values(gravados).some(g => g.on_leave) && (
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-md bg-n-200" />{t('staffPortal.availability.onLeave')}</span>
        )}
      </div>

      <button
        onClick={handleSave}
        disabled={!hasChanges || saving}
        className="w-full h-12 bg-sand-500 hover:bg-sand-600 text-ocean-900 rounded-2xl font-display font-bold text-sm flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-50">
        {saving ? t('staffPortal.availability.saving') : t('staffPortal.availability.save')}
      </button>
    </div>
  );
}

/* ─── Vista: Perfil ─── */
const LEAVE_STATUS_CLS = {
  pending: 'bg-sand-100 text-sand-600', approved: 'bg-ocean-50 text-ocean-700', rejected: 'bg-red-50 text-error',
};

/* ── As minhas ferias ── */
function MyLeaveSection({ staffId }) {
  const t = useT();
  const toast = useToast();
  const [leave, setLeave] = useState([]);
  const [balance, setBalance] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ type: 'vacation', start_date: '', end_date: '', notes: '' });

  useEffect(() => {
    if (!staffId) return;
    Promise.all([listLeave(staffId), getLeaveBalance(staffId, new Date().getFullYear())])
      .then(([l, b]) => { setLeave(l); setBalance(b); })
      .catch(err => toast.error(mensagemErro(err, t, t('staffPortal.leave.errorLoad'))))
      .finally(() => setLoading(false));
  }, [staffId]);

  async function submitLeave(e) {
    e.preventDefault();
    if (!form.start_date || !form.end_date) return;
    setSaving(true);
    try {
      await createLeave(staffId, form);
      toast.success(t('staffPortal.leave.sent'));
      setShowForm(false);
      setForm({ type: 'vacation', start_date: '', end_date: '', notes: '' });
      const [l, b] = await Promise.all([listLeave(staffId), getLeaveBalance(staffId, new Date().getFullYear())]);
      setLeave(l); setBalance(b);
    } catch (err) {
      toast.error(mensagemErro(err, t, t('staffPortal.leave.errorRequest')));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return null;

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-mono uppercase tracking-wider text-n-400">{t('staffPortal.leave.mine')}</p>
        <button onClick={() => setShowForm(s => !s)} className="text-xs font-body font-semibold text-turquoise-600 flex items-center gap-1">
          {showForm ? <X size={13} strokeWidth={2}/> : <Plus size={13} strokeWidth={2}/>}
          {showForm ? t('staffPortal.leave.cancel') : t('staffPortal.leave.request')}
        </button>
      </div>

      {balance && (
        <div className="bg-white rounded-2xl border border-n-200 p-4 mb-2 flex justify-between text-center">
          <div><p className="font-display font-bold text-lg text-n-900">{balance.entitled_days ?? balance.suggested_days ?? '—'}</p><p className="text-[10px] font-body text-n-400 uppercase">{t('staffPortal.leave.entitlement')}</p></div>
          <div><p className="font-display font-bold text-lg text-n-900">{balance.used_days}</p><p className="text-[10px] font-body text-n-400 uppercase">{t('staffPortal.leave.used')}</p></div>
          <div><p className="font-display font-bold text-lg text-turquoise-600">{balance.remaining_days ?? '—'}</p><p className="text-[10px] font-body text-n-400 uppercase">{t('staffPortal.leave.remaining')}</p></div>
        </div>
      )}
      {balance && <p className="text-xs font-body text-n-500 mb-2">{t('hr.workdaysNote')}</p>}

      {showForm && (
        <form onSubmit={submitLeave} className="bg-white rounded-2xl border border-n-200 p-4 mb-2 space-y-3">
          <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}
            className="w-full h-10 px-3 rounded-xl border border-n-300 text-sm font-body bg-n-100">
            {TIPOS_FERIAS.map(v => <option key={v} value={v}>{rotuloTipoFerias(v, t)}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input type="date" required value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))}
              className="h-10 px-3 rounded-xl border border-n-300 text-sm font-body bg-n-100" />
            <input type="date" required min={form.start_date} value={form.end_date} onChange={e => setForm(f => ({ ...f, end_date: e.target.value }))}
              className="h-10 px-3 rounded-xl border border-n-300 text-sm font-body bg-n-100" />
          </div>
          <button type="submit" disabled={saving} className="w-full h-10 bg-turquoise-500 text-white rounded-xl font-body font-semibold text-sm disabled:opacity-50">
            {saving ? t('staffPortal.leave.sending') : t('staffPortal.leave.send')}
          </button>
        </form>
      )}

      {!!leave.length && (
        <div className="bg-white rounded-2xl border border-n-200 divide-y divide-n-100">
          {leave.map(l => (
            <div key={l.id} className="flex items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-body font-semibold text-n-800 truncate">{rotuloTipoFerias(l.type, t)}</p>
                <p className="text-xs font-body text-n-400">{l.start_date} → {l.end_date} ({textoDiasAusencia(l, t)})</p>
              </div>
              <span className={`text-[10px] font-body font-bold uppercase px-2 py-1 rounded-full shrink-0 ${LEAVE_STATUS_CLS[l.status]}`}>
                {rotuloEstadoFerias(l.status, t)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Os meus documentos / certificacoes (so leitura) ── */
function MyDocumentsSection({ staffId }) {
  const t = useT();
  const [docs, setDocs] = useState([]);
  useEffect(() => { if (staffId) listDocuments(staffId).then(setDocs).catch(() => {}); }, [staffId]);
  if (!docs.length) return null;
  return (
    <div>
      <p className="text-xs font-mono uppercase tracking-wider text-n-400 mb-2">{t('staffPortal.myDocuments')}</p>
      <div className="bg-white rounded-2xl border border-n-200 divide-y divide-n-100">
        {docs.map(d => (
          <a key={d.id} href={d.file_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 px-4 py-3">
            <FileText size={15} strokeWidth={1.75} className="text-turquoise-600 shrink-0" />
            <span className="text-sm font-body text-n-800 flex-1 truncate">{d.name}</span>
            <ExpiryBadge date={d.expiry_date} />
          </a>
        ))}
      </div>
    </div>
  );
}

function MyCertificationsSection({ staffId }) {
  const t = useT();
  const [certs, setCerts] = useState([]);
  useEffect(() => { if (staffId) listCertifications(staffId).then(setCerts).catch(() => {}); }, [staffId]);
  if (!certs.length) return null;
  return (
    <div>
      <p className="text-xs font-mono uppercase tracking-wider text-n-400 mb-2">{t('staffPortal.myCertifications')}</p>
      <div className="bg-white rounded-2xl border border-n-200 divide-y divide-n-100">
        {certs.map(c => (
          <div key={c.id} className="flex items-center gap-3 px-4 py-3">
            <Award size={15} strokeWidth={1.75} className="text-sand-600 shrink-0" />
            <span className="text-sm font-body text-n-800 flex-1 truncate">{c.name}{c.issuer && ` · ${c.issuer}`}</span>
            <ExpiryBadge date={c.expiry_date} />
          </div>
        ))}
      </div>
    </div>
  );
}

function StaffProfile() {
  const t = useT();
  const lang = useLingua();
  const { user } = useAuthStore();
  const toast = useToast();

  const staffName  = user?.user_metadata?.name || user?.email || t('staffPortal.fallbackName');
  const staffEmail = user?.email;

  const [loading,      setLoading]      = useState(true);
  const [saving,       setSaving]       = useState(false);
  const [sendingReset, setSendingReset] = useState(false);

  const [profile,      setProfile]      = useState(null);
  const [phone,        setPhone]        = useState('');
  const [whatsapp,     setWhatsapp]     = useState('');
  const [photoPreview, setPhotoPreview] = useState(null);
  const fileRef = useRef(null);

  useEffect(() => {
    getMyProfile()
      .then(data => {
        setProfile(data);
        setPhone(data?.phone || '');
        setWhatsapp(data?.whatsapp || '');
        setPhotoPreview(data?.photo_url || null);
      })
      .catch(() => toast.error(t('staffPortal.profile.errorLoad')))
      .finally(() => setLoading(false));
  }, []);

  function handleFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    lerFotoPerfil(file).then(setPhotoPreview).catch(() => toast.error(t('errors.code.INVALID_PHOTO')));
  }

  async function handleSave() {
    setSaving(true);
    try {
      await updateMyProfile({ phone, whatsapp, photo_url: photoPreview });
      toast.success(t('staffPortal.profile.updated'));
    } catch (err) {
      toast.error(mensagemErro(err, t, t('staffPortal.profile.errorUpdate')));
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword() {
    if (!staffEmail) return;
    setSendingReset(true);
    try {
      await forgotPassword(staffEmail);
      toast.success(t('staffPortal.profile.resetSent'));
    } catch {
      toast.success(t('staffPortal.profile.resetSent'));
    } finally {
      setSendingReset(false);
    }
  }

  return (
    <div className="pb-6">
      {loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner size={28}/></div>
      ) : (
        <>
          {/* Foto de perfil */}
          <div className="flex flex-col items-center pt-6 pb-2">
            <div className="relative">
              <div className="w-24 h-24 rounded-full bg-ocean-100 flex items-center justify-center overflow-hidden border-4 border-ocean-200 shadow-md">
                {photoPreview
                  ? <img src={photoPreview} alt={staffName} className="w-full h-full object-cover" />
                  : <Camera size={28} strokeWidth={1.5} className="text-ocean-400" />}
              </div>
              <button type="button" onClick={() => fileRef.current?.click()} aria-label={t('staffPortal.profile.uploadPhoto')}
                className="absolute -bottom-1 -right-1 w-8 h-8 bg-sand-500 text-ocean-900 rounded-full flex items-center justify-center shadow-md hover:bg-sand-600 active:scale-95 transition-all">
                <Upload size={14} strokeWidth={2} />
              </button>
              <input ref={fileRef} type="file" accept="image/*" onChange={handleFile} className="hidden" />
            </div>
          </div>

          <div className="px-4 pt-5 space-y-6">
            {/* Editable fields */}
            <div className="space-y-4">
              <div>
                <label className="flex items-center gap-1.5 text-sm font-body font-semibold text-n-700 mb-2">
                  <Phone size={14} strokeWidth={1.75} />{t('staffPortal.profile.phone')}
                </label>
                <input
                  type="tel" value={phone} onChange={e => setPhone(e.target.value)}
                  placeholder="+238 900 0000"
                  className="w-full h-11 px-4 rounded-xl border border-n-300 text-sm font-body bg-n-100 focus:outline-none focus:ring-2 focus:ring-turquoise-300 focus:border-turquoise-500 focus:bg-white transition-colors"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-sm font-body font-semibold text-n-700 mb-2">
                  <MessageCircle size={14} strokeWidth={1.75} />WhatsApp
                </label>
                <input
                  type="tel" value={whatsapp} onChange={e => setWhatsapp(e.target.value)}
                  placeholder="+238 900 0000"
                  className="w-full h-11 px-4 rounded-xl border border-n-300 text-sm font-body bg-n-100 focus:outline-none focus:ring-2 focus:ring-turquoise-300 focus:border-turquoise-500 focus:bg-white transition-colors"
                />
              </div>
            </div>

            {/* Read-only info */}
            <div>
              <p className="text-xs font-mono uppercase tracking-wider text-n-400 mb-2">{t('staffPortal.profile.setByOperator')}</p>
              <div className="bg-white rounded-2xl border border-n-200 divide-y divide-n-100">
                <ReadOnlyRow icon={User} label={t('staffPortal.profile.name')} value={staffName} />
                {profile?.role && <ReadOnlyRow icon={Briefcase} label={t('staffPortal.profile.role')} value={rotuloCargo(profile.role, t, lang)} />}
                {staffEmail && <ReadOnlyRow icon={Mail} label={t('staffPortal.profile.email')} value={staffEmail} />}
              </div>
            </div>

            {profile?.id && <MyLeaveSection staffId={profile.id} />}
            {profile?.id && <MyDocumentsSection staffId={profile.id} />}
            {profile?.id && <MyCertificationsSection staffId={profile.id} />}

            {/* Change password */}
            <button
              onClick={handleChangePassword}
              disabled={sendingReset}
              className="w-full h-12 bg-white border border-n-300 text-n-700 rounded-2xl font-body font-semibold text-sm flex items-center justify-center gap-2 active:scale-[0.99] transition-all hover:border-turquoise-300 disabled:opacity-50">
              <Lock size={16} strokeWidth={1.75} />
              {sendingReset ? t('staffPortal.profile.sending') : t('staffPortal.profile.changePassword')}
            </button>

            {/* Save */}
            <button
              onClick={handleSave}
              disabled={saving}
              className="w-full h-12 bg-sand-500 hover:bg-sand-600 text-ocean-900 rounded-2xl font-display font-bold text-sm flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-50">
              {saving ? t('staffPortal.profile.saving') : t('staffPortal.profile.saveChanges')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ReadOnlyRow({ icon: Icon, label, value }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Icon size={15} strokeWidth={1.75} className="text-n-400 shrink-0" />
      <span className="text-sm font-body text-n-500 flex-1">{label}</span>
      <span className="text-sm font-body font-semibold text-n-800">{value}</span>
    </div>
  );
}

/* ─── Portal Principal ─── */
export default function StaffPortal() {
  const t = useT();
  const lang = useLingua();
  const { user, logout } = useAuthStore();
  const navigate  = useNavigate();
  const staffId   = user?.user_metadata?.staff_id;
  const staffRole = user?.user_metadata?.staff_role;
  const staffName = user?.user_metadata?.name || t('staffPortal.fallbackName');

  const [jobs, setJobs]           = useState([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsErro, setJobsErro]       = useState(false);

  const carregarTrabalhos = useCallback(() => {
    if (!staffId) return;
    setJobsLoading(true);
    setJobsErro(false);
    api.get(`/staff/${staffId}/jobs`)
      .then(r => setJobs(r.data.data || []))
      .catch(() => setJobsErro(true))
      .finally(() => setJobsLoading(false));
  }, [staffId]);

  useEffect(() => { carregarTrabalhos(); }, [carregarTrabalhos]);

  const listaTrabalhos = jobsErro ? (
    <div role="alert" className="px-4 py-16 text-center">
      <p className="text-sm font-body text-n-700 mb-3">{t('staffPortal.jobs.errorLoad')}</p>
      <Button size="sm" variant="secondary" className="min-h-11" onClick={carregarTrabalhos}>{t('staffPortal.jobs.retry')}</Button>
    </div>
  ) : <JobsList jobs={jobs} loading={jobsLoading} />;

  if (!staffId) {
    navigate('/login');
    return null;
  }

  const navClass = ({ isActive }) =>
    `flex-1 flex flex-col items-center gap-1 py-2.5 text-xs font-body font-semibold transition-colors ${isActive ? 'text-turquoise-700' : 'text-n-400'}`;

  function handleLogout() { logout(); navigate('/login'); }

  return (
    <div className="min-h-screen bg-n-50 flex flex-col max-w-md mx-auto">
      {/* Header */}
      <header className="bg-gradient-to-br from-ocean-900 to-ocean-700 px-5 pt-6 pb-5 rounded-b-3xl shadow-lg">
        <div className="flex items-center justify-between mb-5">
          <Logo white size="sm" />
          <div className="flex items-center gap-2">
          <LanguageToggle variant="white" />
          <button onClick={handleLogout} aria-label={t('staffPortal.logout')} title={t('staffPortal.logout')}
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition-all">
            <LogOut size={18} strokeWidth={1.75} className="text-ocean-200" />
          </button>
          </div>
        </div>

        <div className="flex items-center gap-2 mb-1">
          <Sun size={20} strokeWidth={1.75} className="text-sand-400" />
          <p className="font-display font-bold text-2xl text-white">{t('staffPortal.hello', { name: staffName })}</p>
        </div>
        {staffRole && (
          <span className="text-[10px] font-mono uppercase tracking-wide text-sand-400">{rotuloCargo(staffRole, t, lang)}</span>
        )}
      </header>

      {/* Conteudo */}
      <div className="flex-1 overflow-y-auto pb-20">
        <Routes>
          <Route index element={listaTrabalhos}/>
          <Route path="jobs"        element={listaTrabalhos}/>
          <Route path="jobs/:jobId" element={<JobDetail staffId={staffId} onMudou={carregarTrabalhos}/>}/>
          <Route path="calendario"       element={<StaffCalendar jobs={jobs} loading={jobsLoading}/>}/>
          <Route path="disponibilidade"  element={<StaffAvailability staffId={staffId}/>}/>
          <Route path="chat"             element={<StaffChat staffId={staffId}/>}/>
          <Route path="perfil"           element={<StaffProfile/>}/>
        </Routes>
      </div>

      {/* Bottom nav */}
      <nav className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md bg-white border-t border-n-200 flex z-50">
        <NavLink to="/staff/jobs"           className={navClass}><Briefcase size={20} strokeWidth={1.75}/><span>{t('staffPortal.nav.jobs')}</span></NavLink>
        <NavLink to="/staff/calendario"     className={navClass}><Calendar size={20} strokeWidth={1.75}/><span>{t('staffPortal.nav.calendar')}</span></NavLink>
        <NavLink to="/staff/disponibilidade" className={navClass}><CalendarCheck size={20} strokeWidth={1.75}/><span>{t('staffPortal.nav.availability')}</span></NavLink>
        <NavLink to="/staff/chat"           className={navClass}><MessageCircle size={20} strokeWidth={1.75}/><span>{t('staffPortal.nav.chat')}</span></NavLink>
        <NavLink to="/staff/perfil"         className={navClass}><User size={20} strokeWidth={1.75}/><span>{t('staffPortal.nav.profile')}</span></NavLink>
      </nav>
    </div>
  );
}
