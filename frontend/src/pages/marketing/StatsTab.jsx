import { Eye, MousePointerClick, TrendingUp, BarChart2, ExternalLink } from 'lucide-react';
import MareStat from '../../components/shared/MareStat';
import { useT } from '../../i18n';
import { CopyBtn, valorDoTile, CARTAO, CAIXA, TITULO, NUM } from './shared';

/* Origens com nome de marca (iguais em todas as linguas); as outras vem de marketingPage.stats.sources e
   uma origem desconhecida mostra-se tal e qual */
const SRC_MARCA = { booking_com: 'Booking', airbnb: 'Airbnb', viator: 'Viator', getyourguide: 'GYG' };
const SRC_TRADUZIDAS = { direct: 'direct', public: 'public', manual: 'manual', admin: 'admin', partner: 'partner', conect: 'conect', social: 'social' };

function rotuloOrigemMarketing(src, t) {
  if (SRC_MARCA[src]) return SRC_MARCA[src];
  if (SRC_TRADUZIDAS[src]) return t(`marketingPage.stats.sources.${SRC_TRADUZIDAS[src]}`);
  return src;
}

/* ── StatsTab ── */
/* O cartao dos posts do mes saiu com o planeador (escondido: so guardava no browser, nunca publicava) */
export default function StatsTab({ stats, statsLoading, erro, bookingLink }) {
  const t = useT();

  const sources = stats?.sources
    ? Object.entries(stats.sources).sort((a, b) => b[1] - a[1])
    : null;
  const maxSource = sources ? Math.max(...sources.map(([, v]) => v), 1) : 1;

  return (
    <div className="space-y-5">
      {erro && <p role="alert" className="text-sm font-body text-[var(--error)]">{t('marketingPage.stats.loadError')}</p>}

      {/* KPIs */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-4">
        <MareStat icon={Eye}               label={t('marketingPage.stats.visits')}     value={valorDoTile(stats ? (stats.profile_views ?? 0) : null, statsLoading)}   hint={t('marketingPage.stats.last30')} />
        <MareStat icon={MousePointerClick} label={t('marketingPage.stats.clicks')}     value={valorDoTile(stats ? (stats.clicks ?? 0) : null, statsLoading)}          hint={t('marketingPage.stats.last30')} />
        <MareStat icon={TrendingUp}        label={t('marketingPage.stats.bookings')}   value={valorDoTile(stats ? (stats.bookings_direct ?? 0) : null, statsLoading)} hint={t('marketingPage.stats.last30')} />
        <MareStat icon={BarChart2}         label={t('marketingPage.stats.conversion')} value={valorDoTile(stats ? `${stats.conversion_rate ?? 0}%` : null, statsLoading)} hint={t('marketingPage.stats.clicksToBookings')} />
      </div>

      <div className="grid grid-cols-1 gap-4">
        {/* Origin */}
        <section className={CARTAO}>
          <h2 className={`${TITULO} mb-4`}>{t('marketingPage.stats.origin')}</h2>
          {sources?.length ? (
            <div className="space-y-2.5">
              {sources.map(([src, count]) => (
                <div key={src} className="flex items-center gap-3">
                  <span className="text-xs font-mono text-n-600 w-20 shrink-0 break-words">{rotuloOrigemMarketing(src, t)}</span>
                  <div className="flex-1 h-2 bg-n-100 rounded-full overflow-hidden">
                    <div className="h-full bg-ocean-500 rounded-full transition-all" style={{ width: `${(count / maxSource) * 100}%` }} />
                  </div>
                  <span className={`${NUM} text-xs font-semibold text-n-700 w-8 text-right shrink-0`}>{count}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs font-body text-n-600">
              {t('marketingPage.stats.noSources')}
            </p>
          )}
        </section>
      </div>

      {/* Booking link */}
      {bookingLink && (
        <section className={CARTAO}>
          <h2 className={`${TITULO} mb-3`}>{t('marketingPage.stats.bookingLink')}</h2>
          <div className="flex items-center gap-3 flex-wrap">
            <div className={`${CAIXA} flex-1`}>
              <p className="text-xs font-mono text-n-700 break-all">{bookingLink}</p>
            </div>
            <CopyBtn text={bookingLink} />
            <a href={bookingLink} target="_blank" rel="noreferrer"
              className="flex items-center gap-1.5 text-sm px-3 py-2 min-h-11 md:min-h-0 rounded-sm bg-n-100 text-n-700 font-body hover:bg-n-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500">
              <ExternalLink size={14} strokeWidth={1.75} />{t('marketingPage.stats.open')}
            </a>
          </div>
        </section>
      )}
    </div>
  );
}
