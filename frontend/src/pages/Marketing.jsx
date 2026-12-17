import { useState, useEffect, useCallback } from 'react';
import { getBookingLink, getMarketingStats, getWidgetCode, getReferrals } from '../services/marketingService';
import { listUnits } from '../services/unitsService';
import useAuthStore from '../store/authStore';
import { useT } from '../i18n';
import PageHeader from '../components/layout/PageHeader';
import Tabs from '../components/ui/Tabs';
import AvisoReservasFechadas from '../components/shared/AvisoReservasFechadas';
import { loadPosts, savePosts } from './marketing/shared';
import QrCodeTab from './marketing/QrCodeTab';
import WidgetTab from './marketing/WidgetTab';
import ReferralsTab from './marketing/ReferralsTab';
import StatsTab from './marketing/StatsTab';
import SocialPlanner from './marketing/SocialPlanner';
import PostModal from './marketing/PostModal';

/* "Planeador" escondido por agora (2026-08-21) -- so guarda posts em
   localStorage, nunca publica nada nem persiste no servidor; publicar a
   serio exige integracao OAuth com cada rede social, fora do ambito de um
   fix rapido. Codigo mantido, so a entrada de navegacao removida --
   reactivar quando houver essa integracao real. */
const MKTG_TABS = ['qrcode', 'widget', 'referrals', 'stats'];

/* ─────────────────────── Main ─────────────────────── */
export default function Marketing() {
  const t = useT();
  const { operator } = useAuthStore();
  const slug = operator?.slug;

  const [activeTab,   setActiveTab]   = useState('qrcode');
  const [bookingLink, setBookingLink] = useState('');
  const [widgetCode,  setWidgetCode]  = useState('');
  const [units,       setUnits]       = useState([]);
  const [stats,       setStats]       = useState(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsErro,   setStatsErro]   = useState(false);
  const [referrals,   setReferrals]   = useState(null);
  const [referralsLoading, setReferralsLoading] = useState(true);
  const [posts,       setPosts]       = useState(loadPosts);
  const [postModal,   setPostModal]   = useState(null);

  useEffect(() => {
    getBookingLink()
      .then(d => setBookingLink(d?.url || d || ''))
      .catch(() => setBookingLink(slug ? `${window.location.origin}/book/${slug}` : ''));

    getWidgetCode()
      .then(d => setWidgetCode(d?.html || d || ''))
      .catch(() => {});

    getMarketingStats()
      .then(setStats)
      /* sem dados, um aviso: zeros fariam crer que nao houve visitas */
      .catch(() => setStatsErro(true))
      .finally(() => setStatsLoading(false));

    /* QR por mesa: so nos restaurantes (as outras unidades nao tem pagina de mesa) */
    if (operator?.operator_type === 'restaurant') {
      listUnits()
        .then(d => setUnits((d || []).filter(u => u.unit_type !== 'menu_item' && u.unit_type !== 'tasting_menu')))
        .catch(() => {});
    }

    getReferrals()
      .then(setReferrals)
      .catch(() => setReferrals({ referral_link: slug ? `https://saldesk.cv/operadores.html?ref=${slug}` : '', referred: [], total: 0, convertidos: 0 }))
      .finally(() => setReferralsLoading(false));
  }, []);

  const savePersist = useCallback(next => {
    setPosts(next);
    savePosts(typeof next === 'function' ? next([]) : next);
  }, []);

  function handleSavePost(p) {
    setPosts(prev => {
      const next = prev.find(x => x.id === p.id) ? prev.map(x => x.id === p.id ? p : x) : [...prev, p];
      savePosts(next);
      return next;
    });
    setPostModal(null);
  }
  function handleAddPost(scheduledAt) {
    setPostModal({ _new: true, scheduled_at: scheduledAt ? `${scheduledAt}T09:00` : '' });
  }

  return (
    <div>
      <PageHeader eyebrow={t('nav.sections.crescimento')} title={t('marketingPage.title')} subtitle={t('marketingPage.subtitle')} />

      <AvisoReservasFechadas className="mb-6" />

      {/* Tabs */}
      <div className="mb-6">
        <Tabs tabs={MKTG_TABS.map(id => ({ id, label: t(`marketingPage.tabs.${id}`) }))} value={activeTab} onChange={setActiveTab} />
      </div>

      {activeTab === 'planeador' && (
        <SocialPlanner
          posts={posts}
          onAdd={handleAddPost}
          onEdit={p => setPostModal(p)}
          onDelete={id => { setPosts(prev => { const n = prev.filter(p => p.id !== id); savePosts(n); return n; }); }}
          onMarkPublished={id => { setPosts(prev => { const n = prev.map(p => p.id === id ? { ...p, status: 'publicado' } : p); savePosts(n); return n; }); }}
        />
      )}

      {activeTab === 'qrcode' && <QrCodeTab slug={slug} units={units} bookingLink={bookingLink} />}

      {activeTab === 'widget' && <WidgetTab widgetCode={widgetCode} slug={slug} />}

      {activeTab === 'referrals' && <ReferralsTab referrals={referrals} loading={referralsLoading} />}

      {activeTab === 'stats' && (
        <StatsTab stats={stats} statsLoading={statsLoading} erro={statsErro} bookingLink={bookingLink} />
      )}

      {postModal && (
        <PostModal
          post={postModal}
          onSave={handleSavePost}
          onClose={() => setPostModal(null)}
          operatorName={operator?.name}
        />
      )}
    </div>
  );
}
