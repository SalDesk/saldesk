import { useState, useEffect, useMemo } from 'react';
import { Star, MessageCircle, Send, Pencil } from 'lucide-react';
import api from '../services/api';
import PageHeader from '../components/layout/PageHeader';
import MareStat from '../components/shared/MareStat';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import Input, { Select, Textarea } from '../components/ui/Input';
import LoadingSpinner from '../components/shared/LoadingSpinner';
import FilterChips from '../components/ui/FilterChips';
import EmptyState from '../components/ui/EmptyState';
import { useT } from '../i18n';
import { formatarData } from '../utils/formatoLingua';
import { formatarNota } from '../utils/formatoNota';
import { mensagemErro } from '../utils/mensagemErro';


const PAGE_SIZE = 10;
const MAX_RESPOSTA = 1000;

/* Nome do cliente: a ficha do cliente ou, sem ficha, o nome escrito na reserva */
function nomeCliente(review) {
  return review.customers?.name || review.reservations?.customer_name || '';
}

/* Sem resposta = publica, com comentario e ainda sem resposta: a contagem e o filtro usam a mesma regra */
function semResposta(review) {
  return !review.reply_text && review.is_public && !!review.comment;
}

/* ── helpers ── */
function StarRow({ rating, max = 5, size = 14 }) {
  return (
    <div className="flex gap-0.5">
      {Array.from({ length: max }, (_, i) => (
        <Star key={i} size={size} strokeWidth={1.75}
          className={i < rating ? 'text-sand-500 fill-sand-500' : 'text-n-200 fill-n-200'} />
      ))}
    </div>
  );
}

function fmtDate(d) {
  if (!d) return '';
  return formatarData(new Date(d), { day: '2-digit', month: 'short', year: 'numeric' });
}

/* ── Star breakdown bar ── */
function StarBreakdown({ distribution, total }) {
  const dist = [5, 4, 3, 2, 1].map(r => {
    const found = (distribution || []).find(d => Number(d.rating) === r);
    return { rating: r, count: found ? Number(found.count) : 0 };
  });

  return (
    <div className="space-y-2">
      {dist.map(({ rating, count }) => {
        const pct = total > 0 ? Math.round((count / total) * 100) : 0;
        return (
          <div key={rating} className="flex items-center gap-2">
            <div className="flex items-center gap-0.5 shrink-0 w-20">
              {Array.from({ length: 5 }, (_, i) => (
                <Star key={i} size={10} strokeWidth={1.75}
                  className={i < rating ? 'text-sand-500 fill-sand-500' : 'text-n-200 fill-n-200'} />
              ))}
            </div>
            <div className="flex-1 h-2 bg-n-100 rounded-full overflow-hidden">
              <div className="h-full bg-sand-500 rounded-full transition-[width]"
                style={{ width: `${pct}%` }} />
            </div>
            <span className="text-xs font-mono tabular-nums text-n-500 w-8 text-right">{count}</span>
          </div>
        );
      })}
    </div>
  );
}

/* ── Review card ── */
function ReviewCard({ review, onReply }) {
  const t = useT();
  const unitName = review.reservations?.units?.name || review.units?.name;
  const customer = nomeCliente(review);
  const country  = review.customers?.country_code;

  return (
    <div className="bg-white rounded-[18px] border border-mare-card p-[22px] min-w-0">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          {/* Header row */}
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <StarRow rating={review.rating} />
            <span className="text-xs font-mono tabular-nums text-n-500">{fmtDate(review.created_at)}</span>
            {review.is_public
              ? <Badge variant="confirmed">{t('reviewsPage.badgePublic')}</Badge>
              : <Badge variant="default">{t('reviewsPage.badgePrivate')}</Badge>}
            {unitName && (
              <span className="text-xs font-body text-ocean-700 bg-ocean-50 px-2 py-0.5 rounded">
                {unitName}
              </span>
            )}
          </div>

          {/* Comment */}
          {review.comment ? (
            <p className="text-sm font-body text-n-800 leading-relaxed mb-2 break-words">{review.comment}</p>
          ) : (
            <p className="text-sm font-body text-n-500 italic mb-2">{t('reviewsPage.noComment')}</p>
          )}

          {/* Customer */}
          <p className="text-xs font-body text-n-500">
            {customer || t('reviewsPage.anonymous')}
            {country && ` · ${country}`}
          </p>

          {/* Existing reply */}
          {review.reply_text && (
            <div className="mt-3 bg-mare-head border border-mare-card rounded-[14px] px-3.5 py-3">
              <p className="text-xs font-body font-bold text-ocean-700 mb-1">{t('reviewsPage.operatorReply')}</p>
              <p className="text-sm font-body text-n-700 leading-relaxed break-words">{review.reply_text}</p>
              {review.replied_at && (
                <p className="text-xs font-mono tabular-nums text-n-500 mt-1">{fmtDate(review.replied_at)}</p>
              )}
            </div>
          )}
        </div>

        {/* Reply button (ou corrigir a resposta ja publicada) */}
        {!review.reply_text && review.is_public && (
          <Button variant="ghost" size="sm" icon={MessageCircle}
            onClick={() => onReply(review)}
            className="shrink-0 min-h-11 md:min-h-0">
            {t('reviewsPage.reply')}
          </Button>
        )}
        {review.reply_text && (
          <Button variant="ghost" size="sm" icon={Pencil}
            onClick={() => onReply(review)}
            className="shrink-0 min-h-11 md:min-h-0">
            {t('reviewsPage.editReply')}
          </Button>
        )}
      </div>
    </div>
  );
}

/* ── Main ── */
export default function Reviews() {
  const t = useT();
  const [reviews,    setReviews]    = useState([]);
  const [stats,      setStats]      = useState(null);
  const [units,      setUnits]      = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [erroCarregar, setErroCarregar] = useState(null);
  const [page,       setPage]       = useState(1);

  /* filters */
  const [filterStar,    setFilterStar]    = useState(0);    /* 0 = todas */
  const [filterUnit,    setFilterUnit]    = useState('');
  const [filterReply,   setFilterReply]   = useState('all'); /* all | pending | replied */
  const [filterSort,    setFilterSort]    = useState('recent');
  const [search,        setSearch]        = useState('');

  /* reply modal */
  const [replyModal,  setReplyModal]  = useState(null);
  const [replyText,   setReplyText]   = useState('');
  const [replying,    setReplying]    = useState(false);
  const [replyErro,   setReplyErro]   = useState(null);

  function carregar() {
    setLoading(true);
    setErroCarregar(null);
    return Promise.all([
      api.get('/reviews').then(r => r.data.data || []),
      api.get('/reviews/stats').then(r => r.data.data),
      api.get('/units').then(r => r.data.data || []).catch(() => []),
    ])
      .then(([r, s, u]) => { setReviews(r); setStats(s); setUnits(u); })
      .catch(() => setErroCarregar(true))
      .finally(() => setLoading(false));
  }

  useEffect(() => { carregar(); }, []);

  function abrirResposta(review) {
    setReplyText(review.reply_text || '');
    setReplyErro(null);
    setReplyModal(review);
  }

  async function handleReply(e) {
    e.preventDefault();
    if (!replyText.trim()) return;
    setReplying(true);
    setReplyErro(null);
    try {
      const { data } = await api.put(`/reviews/${replyModal.id}/reply`, { reply_text: replyText.trim() });
      /* junta ao cartao que ja existe: cliente e servico ficam mesmo que a resposta venha sem eles */
      setReviews(prev => prev.map(r => r.id === replyModal.id ? { ...r, ...data.data } : r));
      setReplyModal(null);
      setReplyText('');
    } catch (err) {
      setReplyErro(mensagemErro(err, t));
    } finally { setReplying(false); }
  }

  /* filtering + sorting */
  const filtered = useMemo(() => {
    let list = [...reviews];

    if (filterStar > 0)          list = list.filter(r => r.rating === filterStar);
    if (filterUnit)               list = list.filter(r => (r.reservations?.units?.id || r.unit_id) === filterUnit);
    if (filterReply === 'pending') list = list.filter(semResposta);
    if (filterReply === 'replied') list = list.filter(r => !!r.reply_text);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(r =>
        (r.comment || '').toLowerCase().includes(q) ||
        nomeCliente(r).toLowerCase().includes(q)
      );
    }

    switch (filterSort) {
      case 'recent':   list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)); break;
      case 'oldest':   list.sort((a, b) => new Date(a.created_at) - new Date(b.created_at)); break;
      case 'best':     list.sort((a, b) => b.rating - a.rating); break;
      case 'worst':    list.sort((a, b) => a.rating - b.rating); break;
    }

    return list;
  }, [reviews, filterStar, filterUnit, filterReply, filterSort, search]);

  const paginated    = filtered.slice(0, page * PAGE_SIZE);
  const hasMore      = filtered.length > page * PAGE_SIZE;
  const pendingReply = reviews.filter(semResposta).length;

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size={32} /></div>;

  if (erroCarregar) {
    return (
      <div>
        <PageHeader title={t('reviewsPage.title')} eyebrow={t('nav.sections.clientes')} />
        <div role="alert" className="bg-white border border-mare-card rounded-[18px] p-[22px] flex flex-wrap items-center gap-3">
          <p className="text-sm font-body text-[var(--error)] flex-1 min-w-0">{t('reviewsPage.loadError')}</p>
          <Button variant="secondary" size="sm" className="min-h-11 md:min-h-0" onClick={carregar}>{t('reviewsPage.retry')}</Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={t('reviewsPage.title')}
        subtitle={t('reviewsPage.subtitle', { total: reviews.length, pending: pendingReply })}
        eyebrow={t('nav.sections.clientes')}
      />

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          {/* Average */}
          <div className="bg-white rounded-[18px] border border-mare-card p-[22px] min-w-0">
            <div className="flex items-center gap-5">
              <div className="text-center shrink-0">
                <p className="font-mono tabular-nums font-bold text-4xl text-ocean-900 leading-none">
                  {formatarNota(stats.average || 0)}
                </p>
                <StarRow rating={Math.round(stats.average || 0)} size={16} />
                <p className="text-xs font-body text-n-500 mt-1">{t('reviewsPage.totalReviews', { count: stats.total })}</p>
              </div>
              <div className="flex-1 min-w-0">
                <StarBreakdown distribution={stats.distribution} total={stats.total} />
              </div>
            </div>
          </div>

          {/* Quick stats */}
          <div className="bg-white rounded-[18px] border border-mare-card p-[22px] min-w-0">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-body text-n-600">{t('reviewsPage.answered')}</span>
                <span className="font-mono tabular-nums font-bold text-n-900">
                  {reviews.filter(r => r.reply_text).length}
                  <span className="text-xs font-body text-n-500 ml-1">/ {reviews.length}</span>
                </span>
              </div>
              <div className="h-1.5 bg-n-100 rounded-full overflow-hidden">
                <div className="h-full bg-ocean-700 rounded-full"
                  style={{ width: reviews.length ? `${(reviews.filter(r => r.reply_text).length / reviews.length) * 100}%` : '0%' }} />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm font-body text-n-600">{t('reviewsPage.public')}</span>
                <span className="font-mono tabular-nums font-bold text-n-900">
                  {reviews.filter(r => r.is_public).length}
                </span>
              </div>
            </div>
          </div>

          {/* Pending */}
          {pendingReply > 0 ? (
            <MareStat
              label={t('reviewsPage.filterPending')}
              value={pendingReply}
              tone="aviso"
              icon={Star}
              hint={
                <button
                  type="button"
                  onClick={() => { setFilterReply('pending'); setPage(1); }}
                  className="inline-flex items-center min-h-11 md:min-h-0 text-xs font-body font-semibold text-ocean-700 hover:underline rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500">
                  {t('reviewsPage.seeNow')}
                </button>
              }
            />
          ) : (
            <div className="bg-white rounded-[18px] border border-mare-card p-[22px] min-w-0">
              <div className="flex flex-col items-center justify-center h-full py-2 text-center gap-2">
                <Star size={28} strokeWidth={1.25} className="text-sand-500 fill-sand-500" />
                <p className="text-sm font-body text-n-600">{t('reviewsPage.allAnswered')}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-2 items-center mb-4">
        {/* Search */}
        <div className="w-36">
          <Input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder={t('reviewsPage.searchPlaceholder')} />
        </div>

        {/* Star filter */}
        <FilterChips
          options={[0, 5, 4, 3, 2, 1].map(s => ({ value: s, label: s === 0 ? t('reviewsPage.all') : (
            <span className="inline-flex items-center gap-1">
              <span aria-hidden="true">{s}</span>
              <Star size={12} strokeWidth={1.75} className="text-sand-500 fill-sand-500" aria-hidden="true" />
              <span className="sr-only">{s === 1 ? t('review.star1') : t('review.starN', { n: s })}</span>
            </span>
          ) }))}
          value={filterStar}
          onChange={s => { setFilterStar(s); setPage(1); }}
        />

        {/* Unit filter */}
        {units.length > 0 && (
          <div className="w-40">
            <Select value={filterUnit} onChange={e => { setFilterUnit(e.target.value); setPage(1); }}>
              <option value="">{t('reviewsPage.allServices')}</option>
              {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </div>
        )}

        {/* Reply filter */}
        <div className="w-32">
          <Select value={filterReply} onChange={e => { setFilterReply(e.target.value); setPage(1); }}>
            <option value="all">{t('reviewsPage.all')}</option>
            <option value="pending">{t('reviewsPage.filterPending')}</option>
            <option value="replied">{t('reviewsPage.filterReplied')}</option>
          </Select>
        </div>

        {/* Sort */}
        <div className="w-32">
          <Select value={filterSort} onChange={e => setFilterSort(e.target.value)}>
            <option value="recent">{t('reviewsPage.sort.recent')}</option>
            <option value="oldest">{t('reviewsPage.sort.oldest')}</option>
            <option value="best">{t('reviewsPage.sort.best')}</option>
            <option value="worst">{t('reviewsPage.sort.worst')}</option>
          </Select>
        </div>

        <span className="text-xs font-body text-n-500 ml-auto">{t('reviewsPage.results', { count: filtered.length })}</span>
      </div>

      {/* List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-mare-card rounded-[18px]">
          <EmptyState
            icon={Star}
            title={t('reviewsPage.empty')}
            action={(filterStar > 0 || filterUnit || filterReply !== 'all' || search) && (
              <Button variant="ghost" size="sm" className="min-h-11 md:min-h-0"
                onClick={() => { setFilterStar(0); setFilterUnit(''); setFilterReply('all'); setSearch(''); setPage(1); }}>
                {t('reviewsPage.clearFilters')}
              </Button>
            )}
          />
        </div>
      ) : (
        <div className="space-y-3">
          {paginated.map(r => (
            <ReviewCard key={r.id} review={r} onReply={abrirResposta} />
          ))}
          {hasMore && (
            <div className="flex justify-center pt-2">
              <Button variant="secondary" onClick={() => setPage(p => p + 1)}>
                {t('reviewsPage.loadMore', { count: filtered.length - paginated.length })}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Reply modal */}
      <Modal open={!!replyModal} onClose={() => setReplyModal(null)} title={replyModal?.reply_text ? t('reviewsPage.editReply') : t('reviewsPage.replyTitle')} size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReplyModal(null)}>{t('common.cancel')}</Button>
            <Button form="reply-form" type="submit" loading={replying} icon={Send}>{t('reviewsPage.publishReply')}</Button>
          </>
        }>
        <div className="space-y-4">
          {/* Original review */}
          <div className="bg-mare-head border border-mare-card rounded-[14px] p-3.5 space-y-1.5">
            <div className="flex items-center gap-2">
              <StarRow rating={replyModal?.rating || 5} size={13} />
              <span className="text-xs font-mono tabular-nums text-n-500">{fmtDate(replyModal?.created_at)}</span>
            </div>
            <p className="text-sm font-body text-n-700">{replyModal?.comment}</p>
            {replyModal?.reservations?.units?.name && (
              <p className="text-xs font-body text-ocean-700">{replyModal.reservations.units.name}</p>
            )}
          </div>
          <form id="reply-form" onSubmit={handleReply}>
            <Textarea
              label={t('reviewsPage.yourReply')}
              value={replyText}
              onChange={e => setReplyText(e.target.value)}
              required rows={4} maxLength={MAX_RESPOSTA}
              placeholder={t('reviewsPage.replyPlaceholder')} />
            {replyErro && <p role="alert" className="mt-2 text-sm font-body text-[var(--error)]">{replyErro}</p>}
          </form>
        </div>
      </Modal>
    </div>
  );
}
