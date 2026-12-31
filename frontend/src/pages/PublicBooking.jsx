import initialLang from '../utils/initialLang';
import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  MapPin, Phone, Star, ChevronLeft, ChevronRight, MessageCircle,
  Menu, X, Globe, Mail, Calendar, Users, Check, ArrowRight, Shield,
  ExternalLink, ChevronDown, ChevronUp, Copy, Send, Award, Share2,
  Car, Utensils, Lock, RotateCcw, CheckCircle, Clock, Filter, Bell,
} from 'lucide-react';
import Logo from '../components/shared/Logo';
import SiteComplianceFooter from '../components/shared/SiteComplianceFooter';
import QRCode from 'qrcode';
import { useIsWidget, useWidgetResize } from '../utils/widgetMode';
import { useBrandColor } from '../utils/brandPalette';
import { textoBeneficioCancelamento } from '../utils/politicaCancelamento';
import AvisoReservasFechadas from '../components/servico/AvisoReservasFechadas';
import { EUR_CVE } from '../utils/cambio';
import { hojeCaboVerde, diaSemanaCaboVerde } from '../utils/hojeCaboVerde';
import { textoDuracao } from '../utils/paginaActividade';
import { erroDoServidor } from '../utils/mensagemErro';
import {
  parseMenuMeta, MENU_CATEGORY_LABELS, MENU_ALLERGEN_LABELS, MENU_DIET_LABELS, ZONE_LABELS,
  fmtMoney, MenuCartPicker, RestaurantReservationSection,
  nomeNoIdioma, pratosDoMenuNoIdioma, unidadeDoPrecoMenu, destaquesPrimeiro, EtiquetaDestaque,
} from '../components/restaurant/RestaurantReservationWidget';

const API     = import.meta.env.VITE_API_URL || 'http://localhost:3001/api/v1';
const FALLBACK_IMGS = [
  'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1200&q=80',
  'https://images.unsplash.com/photo-1519046904884-53103b34b206?w=1200&q=80',
  'https://images.unsplash.com/photo-1506929562872-bb421503ef21?w=1200&q=80',
];
const TYPE_LABELS = {
  hotel:      { pt: 'Hotel',       en: 'Hotel' },
  activity:   { pt: 'Actividade',  en: 'Activity' },
  rentacar:   { pt: 'Rent-a-Car',  en: 'Car rental' },
  restaurant: { pt: 'Restaurante', en: 'Restaurant' },
};
const tipoOperador = (tipo, lang) => TYPE_LABELS[tipo]?.[lang === 'en' ? 'en' : 'pt'] || null;
/* Visitas reais de hoje (page_views): abaixo disto a faixa nao mostra contador */
const MIN_VISITAS_HOJE = 5;
const PRICE_RANGES = [
  { id: 'low',  max: 30,  pt: 'Até €30',   en: 'Up to €30' },
  { id: 'mid',  min: 30, max: 80, pt: '€30 – €80', en: '€30 – €80' },
  { id: 'high', min: 80, pt: '€80+', en: '€80+' },
];
const DURATION_RANGES = [
  { id: 'short', max: 60,  pt: 'Até 1h',  en: 'Up to 1h' },
  { id: 'mid',   min: 60, max: 180, pt: '1h – 3h', en: '1h – 3h' },
  { id: 'long',  min: 180, pt: '3h+', en: '3h+' },
];
function formatUnitType(type) {
  return type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/* ── Secções customizáveis da página pública ──────── */
const DEFAULT_SECTIONS = [
  { key: 'featured',           enabled: true },
  { key: 'services',           enabled: true },
  { key: 'about',              enabled: true },
  { key: 'timeline',           enabled: true },
  { key: 'gallery',            enabled: true },
  { key: 'reviews',            enabled: true },
  { key: 'comparison',         enabled: true },
  { key: 'availability',       enabled: true },
  { key: 'contact',            enabled: true },
  { key: 'faq',                enabled: true },
  { key: 'partners',           enabled: false },
  { key: 'video_testimonials', enabled: false },
  { key: 'google_reviews',     enabled: false },
  { key: 'instagram',          enabled: false },
];

/* ── SEO ─────────────────────────────────────────── */
function injectSeo(op, slug) {
  const locality = op.address || op.islands?.name || 'Cabo Verde';
  const desc = op.description || `Reserve directamente em ${op.name}, ${locality}, Cabo Verde.`;
  document.title = `${op.business_name || op.name} — Reservar · SalDesk`;
  const TYPE_LD = { hotel: 'LodgingBusiness', activity: 'TouristAttraction', rentacar: 'RentAction', restaurant: 'Restaurant' };
  const meta = (n, c, prop = false) => {
    const attr = prop ? 'property' : 'name';
    let el = document.querySelector(`meta[${attr}="${n}"]`);
    if (!el) { el = document.createElement('meta'); el.setAttribute(attr, n); document.head.appendChild(el); }
    el.setAttribute('content', c); el.dataset.seo = '1';
  };
  meta('description', desc);
  meta('og:title', document.title, true);
  meta('og:description', desc, true);
  meta('og:url', window.location.href, true);
  meta('og:type', 'website', true);
  if (op.logo_url) meta('og:image', op.logo_url, true);
  meta('twitter:card', 'summary_large_image');
  const ld = {
    '@context': 'https://schema.org', '@type': TYPE_LD[op.operator_type] || 'LocalBusiness',
    name: op.business_name || op.name, description: desc, url: window.location.href,
    address: { '@type': 'PostalAddress', addressLocality: op.islands?.name || 'Cabo Verde', addressCountry: 'CV' },
    ...(op.phone ? { telephone: op.phone } : {}),
  };
  let ldEl = document.getElementById('sd-jsonld');
  if (!ldEl) { ldEl = document.createElement('script'); ldEl.id = 'sd-jsonld'; ldEl.type = 'application/ld+json'; document.head.appendChild(ldEl); }
  ldEl.textContent = JSON.stringify(ld);
}
function removeSeo() {
  document.querySelectorAll('meta[data-seo]').forEach(el => el.remove());
  document.getElementById('sd-jsonld')?.remove();
  document.title = 'SalDesk — Gestão Turística';
}

/* ── Price formatter ─────────────────────────────── */
function fmtPrice(price, priceUnit, opCurrency, viewCurrency, lang) {
  if (!price) return lang === 'en' ? 'On request' : 'Consultar';
  const unitLabels = {
    night: lang === 'en' ? '/night' : '/noite', day: lang === 'en' ? '/day' : '/dia',
    hour: lang === 'en' ? '/hour' : '/hora', session: lang === 'en' ? '/session' : '/sessão',
    person: lang === 'en' ? '/person' : '/pessoa',
  };
  const suffix = unitLabels[priceUnit] || '';
  if (viewCurrency === 'CVE') {
    const cve = (opCurrency || 'EUR') === 'CVE' ? price : price * EUR_CVE;
    return `${Math.round(cve).toLocaleString('pt-PT')} CVE${suffix}`;
  }
  const eur = (opCurrency || 'EUR') === 'CVE' ? price / EUR_CVE : price;
  return `€${eur < 10 ? eur.toFixed(1) : Math.round(eur)}${suffix}`;
}

/* ── StarRating ──────────────────────────────────── */
function StarRating({ rating, size = 13 }) {
  return (
    <div className="flex gap-0.5">
      {Array.from({ length: 5 }, (_, i) => (
        <Star key={i} size={size} strokeWidth={1.75}
          className={i < Math.round(rating) ? 'text-sand-500 fill-sand-500' : 'text-n-300'} />
      ))}
    </div>
  );
}

/* ── Hero Carousel ───────────────────────────────── */
function HeroCarousel({ images }) {
  const [idx, setIdx] = useState(0);
  const imgs = images?.filter(Boolean).length ? images.filter(Boolean) : FALLBACK_IMGS;

  useEffect(() => {
    if (imgs.length < 2) return;
    const t = setInterval(() => setIdx(i => (i + 1) % imgs.length), 5000);
    return () => clearInterval(t);
  }, [imgs.length]);

  return (
    <div className="relative min-h-[85vh] max-h-[900px] overflow-hidden">
      {imgs.map((src, i) => (
        <div key={i} className="absolute inset-0 transition-opacity duration-1000 bg-cover bg-center"
          style={{ backgroundImage: `url(${src})`, opacity: i === idx ? 1 : 0 }} />
      ))}
      <div className="absolute inset-0 bg-gradient-to-t from-brand-900/75 via-brand-900/20 to-transparent" />
      {imgs.length > 1 && (
        <>
          <button onClick={() => setIdx(i => (i - 1 + imgs.length) % imgs.length)}
            className="absolute left-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 backdrop-blur-sm flex items-center justify-center text-white hover:bg-white/30 transition-colors">
            <ChevronLeft size={20} strokeWidth={1.75} />
          </button>
          <button onClick={() => setIdx(i => (i + 1) % imgs.length)}
            className="absolute right-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 backdrop-blur-sm flex items-center justify-center text-white hover:bg-white/30 transition-colors">
            <ChevronRight size={20} strokeWidth={1.75} />
          </button>
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex gap-2">
            {imgs.map((_, i) => (
              <button key={i} onClick={() => setIdx(i)}
                className={`h-1.5 rounded-full transition-[width,background-color] duration-300 ${i === idx ? 'bg-white w-6' : 'bg-white/45 w-1.5'}`} />
            ))}
          </div>
          <div className="absolute bottom-6 right-4 sm:right-6 bg-black/30 backdrop-blur-sm text-white text-xs font-body font-semibold px-2.5 py-1 rounded-full">
            {idx + 1} / {imgs.length}
          </div>
        </>
      )}
    </div>
  );
}

/* ── ServiceCard ─────────────────────────────────── */
/* Metadados JSON guardados em unit.description (tour/quarto/viatura/mesa); {} quando e texto simples */
function metaDaUnidade(unit) {
  const raw = unit?.description;
  if (typeof raw !== 'string' || !raw.startsWith('{')) return {};
  try {
    const d = JSON.parse(raw);
    return typeof d === 'object' && d !== null ? d : {};
  } catch { return {}; }
}

/* Duracao legivel: duration_minutes da unidade, senao meta.duration (horas, gravado pelo TourForm).
   Menos de 1 hora em minutos ("45 min"); o resto em horas ("2 h", "1,5 h"). null sem duracao. */
function duracaoDaUnidade(unit, lang) {
  const min = Number(unit?.duration_minutes);
  const horasMeta = Number(metaDaUnidade(unit).duration);
  const minutos = min > 0 ? min : (horasMeta > 0 ? horasMeta * 60 : 0);
  if (!minutos) return null;
  if (minutos < 60) return `${Math.round(minutos)} min`;
  return textoDuracao(Math.round((minutos / 60) * 10) / 10, lang);
}

/* "1 avaliação" / "3 avaliações" */
function rotuloAvaliacoes(n, lang) {
  if (lang === 'en') return `${n} ${n === 1 ? 'review' : 'reviews'}`;
  return `${n} ${n === 1 ? 'avaliação' : 'avaliações'}`;
}

/* Data de uma avaliacao por extenso ("30 de novembro de 2026" / "30 November 2026") */
function dataAvaliacao(iso, lang) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(lang === 'en' ? 'en-GB' : 'pt-PT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Atlantic/Cape_Verde' });
}

/* Linguas dos servicos (meta.languages), sem repetir, pela ordem em que aparecem ("PT · FR") */
function linguasDosServicos(units) {
  const vistas = [];
  (units || []).forEach((u) => {
    const ls = metaDaUnidade(u).languages;
    (Array.isArray(ls) ? ls : []).forEach((c) => {
      const codigo = String(c || '').trim().toUpperCase();
      if (codigo && !vistas.includes(codigo)) vistas.push(codigo);
    });
  });
  return vistas;
}

/* unit.description guarda metadados JSON (tour/quarto/viatura/mesa) — extrair o texto legível */
function getUnitDescription(unit, lang) {
  const raw = unit.description;
  if (!raw) return '';
  if (raw.startsWith('{')) {
    try {
      const meta = JSON.parse(raw);
      return (lang === 'en' ? meta.desc_en : meta.desc_pt) || meta.description || '';
    } catch {
      return '';
    }
  }
  return raw;
}

function ServiceCard({ unit, slug, currency, lang, opCurrency, isPopular }) {
  const navigate = useNavigate();
  const price = fmtPrice(unit.base_price, unit.price_unit, opCurrency, currency, lang);
  const description = getUnitDescription(unit, lang);
  const isNew = unit.created_at
    ? (Date.now() - new Date(unit.created_at).getTime()) < 30 * 24 * 60 * 60 * 1000
    : false;
  const duracao = duracaoDaUnidade(unit, lang);
  const goDetails = () => navigate(`/book/${slug}/servico/${unit.id}`);
  return (
    <div onClick={goDetails}
      className="bg-white rounded-xl border border-n-200 shadow-sm overflow-hidden hover:border-n-300 transition-colors duration-200 cursor-pointer">
      <div className="relative">
        {unit.images?.[0] ? (
          <div className="h-44 bg-cover bg-center" style={{ backgroundImage: `url(${unit.images[0]})` }} />
        ) : (
          <div className="h-44 bg-brand-50 flex items-center justify-center">
            <Calendar size={32} strokeWidth={1.25} className="text-brand-300" />
          </div>
        )}
        {(isPopular || isNew) && (
          <div className="absolute top-3 left-3 flex flex-col gap-1.5">
            {isPopular && (
              <span className="flex items-center gap-1 bg-sand-500 text-white text-xs font-body font-bold px-2.5 py-1 rounded-full shadow-sm">
                <Star size={11} strokeWidth={2} className="fill-white" />
                {lang === 'en' ? 'Most Popular' : 'Mais popular'}
              </span>
            )}
            {isNew && (
              <span className="flex items-center gap-1 bg-brand-700 text-white text-xs font-body font-bold px-2.5 py-1 rounded-full shadow-sm">
                {lang === 'en' ? 'New' : 'Novo'}
              </span>
            )}
          </div>
        )}
        <div className="absolute bottom-3 right-3 bg-white rounded-xl px-3 py-1.5 shadow-md">
          <span className="font-display font-bold text-brand-700 text-sm">{price}</span>
        </div>
      </div>
      <div className="p-4">
        {unit.unit_type && (
          <p className="text-[11px] font-body font-bold text-brand-500 uppercase tracking-wide mb-1">
            {formatUnitType(unit.unit_type)}
          </p>
        )}
        <p className="font-display font-bold text-n-900 mb-1 text-sm">{unit.name}</p>
        {description && (
          <p className="text-xs font-body text-n-500 line-clamp-2 mb-3 leading-relaxed">{description}</p>
        )}
        {(unit.capacity || duracao) && (
          <div className="flex items-center gap-3 text-xs text-n-400 mb-3">
            {unit.capacity && (
              <div className="flex items-center gap-1">
                <Users size={12} strokeWidth={1.75} />
                <span>{lang === 'en' ? 'Up to' : 'Até'} {unit.capacity} {lang === 'en' ? 'people' : 'pessoas'}</span>
              </div>
            )}
            {duracao && (
              <div className="flex items-center gap-1">
                <Clock size={12} strokeWidth={1.75} />
                <span>{duracao}</span>
              </div>
            )}
          </div>
        )}
        <div className="flex items-center gap-2 pt-1">
          <button onClick={e => { e.stopPropagation(); goDetails(); }}
            className="flex-1 flex items-center justify-center gap-1.5 border border-n-300 text-n-700 text-xs font-body font-semibold px-3 py-2 rounded-lg hover:border-brand-700 hover:text-brand-700 transition-colors">
            {lang === 'en' ? 'View details' : 'Ver detalhes'}
          </button>
          <button onClick={e => { e.stopPropagation(); goDetails(); }}
            className="flex-1 flex items-center justify-center gap-1.5 bg-sand-500 text-white text-xs font-body font-semibold px-3 py-2 rounded-lg hover:bg-sand-600 transition-colors">
            <ArrowRight size={14} strokeWidth={1.75} />
            {lang === 'en' ? 'Book' : 'Reservar'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Widget embebido (?widget=1) ───────────────────── */
/* Versao curta da pagina publica para o iframe no site do operador: so o nome, a lista de servicos
   com "Reservar" (que abre o fluxo normal, ja em modo widget) e, num restaurante, o formulario de
   reserva de mesa. Sem hero, galeria, avaliacoes, contacto, FAQ, chat nem botoes flutuantes. */
function WidgetCompacto({ op, units, slug, lang, currency, setCur, toggleLang, isRestaurant }) {
  return (
    <div className="bg-white">
      <header className="px-4 sm:px-6 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display font-bold text-xl text-n-900">{op.name}</h1>
          {op.tagline && <p className="text-xs font-body text-n-500 mt-0.5">{op.tagline}</p>}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {!isRestaurant && (
            <div className="flex items-center gap-1 bg-n-100 rounded-full p-1">
              {['EUR', 'CVE'].map(c => (
                <button key={c} type="button" onClick={() => setCur(c)} aria-pressed={currency === c}
                  className={`text-xs font-body font-bold px-3 py-1 rounded-full transition-colors ${currency === c ? 'bg-brand-700 text-white' : 'text-n-500'}`}>{c}</button>
              ))}
            </div>
          )}
          <button type="button" onClick={toggleLang}
            className="text-xs font-body font-bold text-n-600 border border-n-200 rounded-full px-3 py-1.5 hover:border-brand-700 hover:text-brand-700 transition-colors">
            {lang === 'pt' ? 'EN' : 'PT'}
          </button>
        </div>
      </header>

      <div className="px-4 sm:px-6 pb-6">
        {isRestaurant ? (op.booking_open === false ? (
          <AvisoReservasFechadas op={op} lang={lang} />
        ) : (
          <RestaurantReservationSection slug={slug} lang={lang} units={units} opCurrency={op.currency} currency={currency} />
        )) : units.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {units.map(unit => (
              <ServiceCard key={unit.id} unit={unit} slug={slug} currency={currency} lang={lang} opCurrency={op.currency} isPopular={false} />
            ))}
          </div>
        ) : (
          <p className="text-sm font-body text-n-400 text-center py-10">
            {lang === 'en' ? 'No services available at the moment.' : 'De momento não há serviços disponíveis.'}
          </p>
        )}
      </div>

      <div className="text-center py-3 text-[11px] font-body text-n-400 border-t border-n-100">
        {lang === 'en' ? 'Powered by' : 'Tecnologia'}{' '}
        <a href="https://saldesk.cv" target="_blank" rel="noopener noreferrer" className="font-semibold text-n-500 hover:text-brand-600 transition-colors">SalDesk</a>
      </div>
    </div>
  );
}

/* ── Lightbox ─────────────────────────────────────── */
function Lightbox({ images, idx, onClose, onMove }) {
  useEffect(() => {
    const handler = e => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') onMove(-1);
      if (e.key === 'ArrowRight') onMove(1);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose, onMove]);

  return (
    <div className="fixed inset-0 z-[60] bg-black/95 flex items-center justify-center" onClick={onClose}>
      <button onClick={e => { e.stopPropagation(); onMove(-1); }}
        className="absolute left-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white hover:bg-white/20 transition-colors">
        <ChevronLeft size={20} strokeWidth={2} />
      </button>
      <img src={images[idx]} alt={`Foto ${idx + 1}`} className="max-w-[90vw] max-h-[85vh] object-contain rounded-lg"
        onClick={e => e.stopPropagation()} />
      <button onClick={e => { e.stopPropagation(); onMove(1); }}
        className="absolute right-4 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white hover:bg-white/20 transition-colors">
        <ChevronRight size={20} strokeWidth={2} />
      </button>
      <button onClick={onClose}
        className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white hover:bg-white/20 transition-colors">
        <X size={18} strokeWidth={2} />
      </button>
      <span className="absolute bottom-4 left-1/2 -translate-x-1/2 text-white/60 text-sm font-body">
        {idx + 1} / {images.length}
      </span>
    </div>
  );
}

/* ── ChatWidget ───────────────────────────────────── */
function chatFmtTime(d) {
  if (!d) return '';
  return new Date(d).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
}

/* Toque curto quando o operador responde -- mesmo mecanismo usado em
   Messages.jsx (Web Audio, sem ficheiro de audio), destravado pelo
   proprio clique do visitante ao abrir/enviar no widget (o widget publico
   nunca pede permissao de notificacao do browser a um visitante anonimo --
   so isto, discreto, sem popup nenhum). */
let chatAudioCtx = null;
function unlockChatAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!chatAudioCtx) chatAudioCtx = new Ctx();
    if (chatAudioCtx.state === 'suspended') chatAudioCtx.resume().catch(() => {});
  } catch { /* silencioso */ }
}
function playChatPing() {
  try {
    if (!chatAudioCtx) return;
    if (chatAudioCtx.state === 'suspended') chatAudioCtx.resume().catch(() => {});
    const osc  = chatAudioCtx.createOscillator();
    const gain = chatAudioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, chatAudioCtx.currentTime);
    gain.gain.setValueAtTime(0.16, chatAudioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, chatAudioCtx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(chatAudioCtx.destination);
    osc.start();
    osc.stop(chatAudioCtx.currentTime + 0.35);
  } catch { /* silencioso */ }
}

/* Erros do chat publico: o servidor responde em portugues; em ingles usa-se o codigo. */
function textoErroChat(corpo, lang) {
  const en = lang === 'en';
  const porCodigo = {
    INVALID_CODE:      en ? 'Invalid or expired code.' : 'Código inválido ou expirado.',
    TOO_MANY_ATTEMPTS: en ? 'Too many attempts. Try again in 20 minutes.' : 'Demasiadas tentativas. Tente de novo daqui a 20 minutos.',
    CHAT_FORBIDDEN:    en ? 'This conversation is no longer open in this browser. Write again with your email.' : 'A conversa já não está aberta neste navegador. Escreva de novo com o seu email.',
    TOO_LONG:          en ? 'The message is too long.' : 'A mensagem é demasiado longa.',
  };
  if (corpo?.code && porCodigo[corpo.code]) return porCodigo[corpo.code];
  if (!en && corpo?.error) return corpo.error;
  return en ? 'Could not send. Please try again.' : 'Não foi possível enviar. Tente de novo.';
}

const ERRO_REDE_CHAT = {
  pt: 'Não foi possível enviar. Verifique a ligação e tente de novo.',
  en: 'Could not send. Check your connection and try again.',
};

export function ChatWidget({ slug, opName, lang }) {
  const storageKey = `sd-chat-${slug}`;
  const en = lang === 'en';
  const [open, setOpen]         = useState(false);
  /* { customer_id, token, name, email } -- a chave (token) e o que da acesso a conversa */
  const [session, setSession]   = useState(null);
  const [messages, setMessages] = useState([]);
  const [name, setName]         = useState('');
  const [email, setEmail]       = useState('');
  const [text, setText]         = useState('');
  const [sending, setSending]   = useState(false);
  const [unread, setUnread]     = useState(0);
  const [erro, setErro]         = useState('');
  /* email que ja e cliente: a conversa so abre com o codigo enviado para esse email */
  const [aVerificar, setAVerificar] = useState(false);
  const [codigo, setCodigo]     = useState('');

  const listRef      = useRef(null);
  const seenIdsRef    = useRef(new Set());
  const firstLoadRef  = useRef(true);
  const pollRef       = useRef(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      /* sessoes antigas (so com customer_id) ja nao abrem a conversa */
      if (saved?.customer_id && saved?.token) setSession(saved);
      else if (saved) localStorage.removeItem(storageKey);
    } catch { /* localStorage indisponivel -- widget continua a funcionar sem persistencia */ }
  }, [storageKey]);

  function guardarSessao(nova) {
    setSession(nova);
    try { localStorage.setItem(storageKey, JSON.stringify(nova)); } catch { /* sem persistencia */ }
  }

  function esquecerSessao() {
    setSession(null);
    setMessages([]);
    seenIdsRef.current = new Set();
    firstLoadRef.current = true;
    try { localStorage.removeItem(storageKey); } catch { /* sem persistencia */ }
  }

  async function fetchHistory(sess, panelOpen) {
    try {
      const res  = await fetch(`${API}/public/${slug}/chat/history`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_id: sess.customer_id, token: sess.token }),
      });
      const json = await res.json();
      if (res.status === 403) {
        esquecerSessao();
        setErro(textoErroChat({ code: 'CHAT_FORBIDDEN' }, lang));
        return;
      }
      if (!res.ok) return;
      const list = json?.data || [];
      setMessages(list);

      if (firstLoadRef.current) {
        list.forEach(m => seenIdsRef.current.add(m.id));
        firstLoadRef.current = false;
      } else {
        const novas = list.filter(m => m.sender_type !== 'guest' && !seenIdsRef.current.has(m.id));
        list.forEach(m => seenIdsRef.current.add(m.id));
        if (novas.length) {
          playChatPing();
          if (!panelOpen) setUnread(u => u + novas.length);
        }
      }
    } catch { /* poll falhado -- tenta de novo no proximo ciclo */ }
  }

  useEffect(() => {
    if (!session?.customer_id) return;
    fetchHistory(session, open);
    pollRef.current = setInterval(() => fetchHistory(session, open), open ? 5000 : 20000);
    return () => clearInterval(pollRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.customer_id, session?.token, open]);

  useEffect(() => {
    if (open) {
      setUnread(0);
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [open, messages]);

  /* Envia uma mensagem. sess = sessao a usar (a de agora ou a acabada de confirmar). */
  async function enviarMensagem(content, sess) {
    setSending(true);
    setErro('');
    try {
      const res = await fetch(`${API}/public/${slug}/chat/send`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_id: sess?.customer_id || undefined,
          token: sess?.token || undefined,
          name:  sess ? undefined : name,
          email: sess ? undefined : email.trim(),
          content,
          lang, /* idioma da resposta automatica fora de horas e do email com o codigo */
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 403 && sess) {
        esquecerSessao();
        setErro(textoErroChat({ code: 'CHAT_FORBIDDEN' }, lang));
        return;
      }
      if (!res.ok) { setErro(textoErroChat(json, lang)); return; }

      if (json?.data?.verification_required) {
        setAVerificar(true);
        setCodigo('');
        return;
      }

      if (!sess && json?.data?.customer_id && json?.data?.token) {
        guardarSessao({ customer_id: json.data.customer_id, token: json.data.token, name: name.trim() || email.trim(), email: email.trim() });
      }
      if (json?.data?.message) {
        const sentMsg = json.data.message;
        seenIdsRef.current.add(sentMsg.id);
        setMessages(prev => prev.find(m => m.id === sentMsg.id) ? prev : [...prev, sentMsg]);
      }
      /* Resposta automatica fora de horas: aparece logo, sem esperar pelo proximo poll (e sem o ping) */
      const auto = json?.data?.auto_reply;
      if (auto?.id) {
        seenIdsRef.current.add(auto.id);
        setMessages(prev => prev.find(m => m.id === auto.id) ? prev : [...prev, auto]);
      }
      setText('');
    } catch {
      setErro(ERRO_REDE_CHAT[en ? 'en' : 'pt']);
    } finally { setSending(false); }
  }

  async function send(e) {
    e.preventDefault();
    unlockChatAudio();
    const content = text.trim();
    if (!content) return;
    if (!session?.customer_id && !email.trim()) return;
    await enviarMensagem(content, session);
  }

  /* Confirma o codigo; com a conversa aberta, envia a mensagem que ficou pendente. */
  async function confirmarCodigo(e) {
    e.preventDefault();
    if (!codigo.trim()) return;
    setSending(true);
    setErro('');
    let nova = null;
    try {
      const res = await fetch(`${API}/public/${slug}/chat/verify`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), code: codigo.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.data?.token) { setErro(textoErroChat(json, lang)); return; }
      nova = { customer_id: json.data.customer_id, token: json.data.token, name: json.data.name || name.trim() || email.trim(), email: email.trim() };
    } catch {
      setErro(ERRO_REDE_CHAT[en ? 'en' : 'pt']);
      return;
    } finally { setSending(false); }

    setAVerificar(false);
    setCodigo('');
    guardarSessao(nova);
    const pendente = text.trim();
    if (pendente) await enviarMensagem(pendente, nova);
  }

  function usarOutroEmail() {
    setAVerificar(false);
    setCodigo('');
    setErro('');
  }

  const hasSession = !!session?.customer_id;
  const alerta = erro ? <p role="alert" className="text-xs font-body text-error leading-relaxed">{erro}</p> : null;

  return (
    <div className="fixed bottom-20 left-4 z-30">
      {open && (
        <div className="absolute bottom-14 left-0 w-80 h-[26rem] max-h-[70vh] bg-white rounded-2xl shadow-2xl border border-n-200 overflow-hidden flex flex-col">
          <div className="bg-brand-700 px-4 py-3 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2 text-white">
              <MessageCircle size={16} strokeWidth={1.75} />
              <span className="font-body font-semibold text-sm truncate">{opName}</span>
            </div>
          </div>

          {!hasSession && aVerificar ? (
            <form onSubmit={confirmarCodigo} className="p-4 space-y-2 flex-1 overflow-y-auto">
              <div className="bg-n-50 rounded-xl px-3 py-2.5 text-xs font-body text-n-600 leading-relaxed mb-3">
                {en
                  ? <>This email already has a conversation with us. We sent a 6-digit code to <strong>{email.trim()}</strong>. Type it here to continue.</>
                  : <>Este email já tem uma conversa connosco. Enviámos um código de 6 dígitos para <strong>{email.trim()}</strong>. Escreva-o aqui para continuar.</>}
              </div>
              <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codigo}
                onChange={e => setCodigo(e.target.value.replace(/\D/g, ''))}
                aria-label={en ? 'Code' : 'Código'} placeholder={en ? 'Code' : 'Código'}
                className="w-full border border-n-200 rounded-lg px-3 py-2 text-sm font-body tracking-[0.3em] text-center focus:outline-none focus:border-brand-500" />
              {alerta}
              <button type="submit" disabled={sending || codigo.length < 6}
                className="w-full bg-brand-700 text-white text-xs font-body font-semibold py-2 rounded-lg hover:bg-brand-500 transition-colors disabled:opacity-50">
                {en ? 'Confirm' : 'Confirmar'}
              </button>
              <div className="flex items-center justify-between pt-1">
                <button type="button" onClick={usarOutroEmail} className="text-[11px] font-body text-n-500 hover:text-n-700 underline">
                  {en ? 'Use another email' : 'Usar outro email'}
                </button>
                <button type="button" disabled={sending} onClick={() => enviarMensagem(text.trim(), null)} className="text-[11px] font-body text-brand-700 hover:text-brand-500 underline disabled:opacity-50">
                  {en ? 'Send a new code' : 'Enviar novo código'}
                </button>
              </div>
            </form>
          ) : !hasSession ? (
            <form onSubmit={send} className="p-4 space-y-2 flex-1 overflow-y-auto">
              <div className="bg-n-50 rounded-xl px-3 py-2.5 text-xs font-body text-n-600 leading-relaxed mb-3">
                {lang === 'en' ? 'Hello! How can I help you?' : 'Olá! Como posso ajudar?'}
              </div>
              <input type="text" value={name} onChange={e => setName(e.target.value)}
                placeholder={lang === 'en' ? 'Name (optional)' : 'Nome (opcional)'}
                className="w-full border border-n-200 rounded-lg px-3 py-2 text-xs font-body focus:outline-none focus:border-brand-500" />
              <input type="email" required value={email} onChange={e => setEmail(e.target.value)}
                placeholder="Email" className="w-full border border-n-200 rounded-lg px-3 py-2 text-xs font-body focus:outline-none focus:border-brand-500" />
              <textarea rows={3} required value={text} onChange={e => setText(e.target.value)}
                placeholder={lang === 'en' ? 'Write your message...' : 'Escreva a sua mensagem...'}
                className="w-full border border-n-200 rounded-lg px-3 py-2 text-xs font-body resize-none focus:outline-none focus:border-brand-500" />
              {alerta}
              <button type="submit" disabled={sending}
                className="w-full bg-brand-700 text-white text-xs font-body font-semibold py-2 rounded-lg flex items-center justify-center gap-1.5 hover:bg-brand-500 transition-colors disabled:opacity-50">
                <Send size={12} strokeWidth={1.75} />
                {lang === 'en' ? 'Send' : 'Enviar'}
              </button>
            </form>
          ) : (
            <>
              <div ref={listRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-2 bg-n-50">
                {messages.length === 0 ? (
                  <p className="text-xs font-body text-n-400 text-center py-6">
                    {lang === 'en' ? 'No messages yet.' : 'Sem mensagens ainda.'}
                  </p>
                ) : messages.map(m => {
                  const isMe = m.sender_type === 'guest';
                  return (
                    <div key={m.id} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[80%] px-3 py-2 rounded-xl text-xs font-body leading-relaxed whitespace-pre-wrap break-words ${isMe ? 'bg-brand-700 text-white' : 'bg-white text-n-800 border border-n-200'}`}>
                        {m.content}
                        <div className={`text-[10px] mt-1 ${isMe ? 'text-white/60' : 'text-n-400'}`}>{chatFmtTime(m.created_at)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {erro && <div className="px-3 pt-2 bg-white border-t border-n-200">{alerta}</div>}
              <form onSubmit={send} className="p-2.5 border-t border-n-200 flex items-center gap-2 shrink-0 bg-white">
                <input value={text} onChange={e => setText(e.target.value)}
                  placeholder={lang === 'en' ? 'Write a message...' : 'Escreva uma mensagem...'}
                  className="flex-1 h-9 px-3 rounded-lg border border-n-200 text-xs font-body focus:outline-none focus:border-brand-500" />
                <button type="submit" disabled={sending || !text.trim()}
                  className="w-9 h-9 shrink-0 bg-brand-700 text-white rounded-lg flex items-center justify-center hover:bg-brand-500 transition-colors disabled:opacity-40">
                  <Send size={14} strokeWidth={1.75} />
                </button>
              </form>
            </>
          )}
        </div>
      )}
      <button onClick={() => { unlockChatAudio(); setOpen(o => !o); }}
        className="w-12 h-12 rounded-full bg-brand-700 text-white shadow-lg hover:bg-brand-500 transition-colors flex items-center justify-center relative">
        {open ? <X size={20} strokeWidth={2} /> : <MessageCircle size={20} strokeWidth={1.75} />}
        {!open && unread > 0 && (
          <div className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 bg-error text-white rounded-full border-2 border-white flex items-center justify-center text-[10px] font-bold">
            {unread > 9 ? '9+' : unread}
          </div>
        )}
        {!open && unread === 0 && <div className="absolute -top-0.5 -right-0.5 w-3 h-3 bg-green-400 rounded-full border-2 border-white" />}
      </button>
    </div>
  );
}

/* ── Not Found ────────────────────────────────────── */
const NAO_ENCONTRADA = {
  pt: { titulo: 'Página não encontrada', texto: 'Este link de reserva não existe ou o operador ainda não está activo na plataforma.', botao: 'Explorar operadores' },
  en: { titulo: 'Page not found', texto: 'This booking link does not exist or the operator is not active on the platform yet.', botao: 'Browse operators' },
};
function NotFoundPage({ lang }) {
  const TEXTO = NAO_ENCONTRADA[lang] || NAO_ENCONTRADA.pt;
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-n-50 p-6 text-center">
      <Logo size="lg" />
      <div className="mt-8 max-w-sm">
        <h2 className="font-display font-bold text-xl text-n-900 mb-3">{TEXTO.titulo}</h2>
        <p className="text-sm font-body text-n-500 leading-relaxed mb-6">
          {TEXTO.texto}
        </p>
        <a href="https://saldesk.cv/discover/"
          className="inline-flex items-center gap-2 bg-brand-700 text-white font-body font-semibold px-6 py-3 rounded-xl hover:bg-brand-500 transition-colors text-sm">
          {TEXTO.botao}
        </a>
      </div>
    </div>
  );
}

/* ── Skeleton ─────────────────────────────────────── */
function SkeletonPage() {
  return (
    <div className="min-h-screen bg-n-50 animate-pulse">
      <div className="h-14 bg-white border-b border-n-200" />
      <div className="h-[60vh] bg-n-200" />
      <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div className="bg-white rounded-2xl p-6 space-y-4">
          <div className="h-7 bg-n-200 rounded w-48" />
          <div className="h-4 bg-n-100 rounded w-72" />
          <div className="h-4 bg-n-100 rounded w-full" />
          <div className="h-4 bg-n-100 rounded w-3/4" />
        </div>
        <div className="grid grid-cols-2 gap-4">
          {[1, 2].map(i => <div key={i} className="h-52 bg-n-200 rounded-xl" />)}
        </div>
      </div>
    </div>
  );
}

/* ── PartnersSection ─────────────────────────────── */
function PartnersSection({ op, lang }) {
  const partners = Array.isArray(op.page_config?.partners) ? op.page_config.partners : [];
  if (partners.length === 0) return null;
  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16 border-t border-n-100">
      <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-8 text-center">
        {lang === 'en' ? 'Our Partners' : 'Os nossos parceiros'}
      </h2>
      <div className="flex flex-wrap items-center justify-center gap-8">
        {partners.map((p, i) => (
          <a key={i} href={p.url || '#'} target="_blank" rel="noopener noreferrer"
            className="grayscale hover:grayscale-0 transition opacity-70 hover:opacity-100">
            <img src={p.logo_url} alt={p.name || 'Partner'} className="h-12 object-contain" />
          </a>
        ))}
      </div>
    </section>
  );
}

/* ── VideoTestimonialsSection ─────────────────────── */
function VideoTestimonialsSection({ op, lang }) {
  const videos = Array.isArray(op.page_config?.video_testimonials) ? op.page_config.video_testimonials : [];
  if (videos.length === 0) return null;
  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16 border-t border-n-100">
      <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-8 text-center">
        {lang === 'en' ? 'What Our Clients Say' : 'O Que Dizem os Nossos Clientes'}
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {videos.map((v, i) => (
          <div key={i} className="rounded-xl overflow-hidden bg-n-100 aspect-video">
            <video src={v.url} poster={v.thumbnail_url} controls className="w-full h-full object-cover" />
          </div>
        ))}
      </div>
    </section>
  );
}

/* ── GoogleReviewsSection ─────────────────────────── */
function GoogleReviewsSection({ op, lang }) {
  const reviews = Array.isArray(op.page_config?.google_reviews) ? op.page_config.google_reviews : [];
  if (reviews.length === 0) return null;
  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16 border-t border-n-100">
      <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-8 text-center flex items-center justify-center gap-2">
        {lang === 'en' ? 'Google Reviews' : 'Avaliações Google'}
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {reviews.map((r, i) => (
          <div key={i} className="bg-white border border-n-200 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-2">
              {r.author_photo && <img src={r.author_photo} alt={r.author_name} className="w-8 h-8 rounded-full" />}
              <p className="font-display font-bold text-sm text-n-900">{r.author_name}</p>
            </div>
            <p className="text-sm font-body text-n-600 leading-relaxed">{r.text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ── InstagramSection ─────────────────────────────── */
function InstagramSection({ op, lang }) {
  const instagramUrl = op.page_config?.social?.instagram;
  if (!instagramUrl) return null;
  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16 border-t border-n-100 text-center">
      <div className="w-14 h-14 rounded-full bg-brand-700 flex items-center justify-center mx-auto mb-4">
        <Globe size={24} strokeWidth={1.75} className="text-white" />
      </div>
      <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-3">
        {lang === 'en' ? 'Follow Us on Instagram' : 'Segue-nos no Instagram'}
      </h2>
      <p className="text-sm font-body text-n-500 mb-6 max-w-md mx-auto">
        {lang === 'en' ? 'See more photos and updates from our experiences.' : 'Vê mais fotos e novidades das nossas experiências.'}
      </p>
      <a href={instagramUrl} target="_blank" rel="noopener noreferrer"
        className="inline-flex items-center gap-2 bg-brand-700 text-white text-sm font-body font-semibold px-6 py-3 rounded-full hover:bg-brand-500 transition-colors">
        {lang === 'en' ? 'Visit Instagram' : 'Ver Instagram'}
      </a>
    </section>
  );
}

/* ── ExperienceTimelineSection ───────────────────── */
function ExperienceTimelineSection({ op, units, lang }) {
  const unit = units?.[0];
  const duracaoTimeline = duracaoDaUnidade(unit, lang);
  let meta = {};
  if (unit?.description) {
    try {
      const d = JSON.parse(unit.description);
      if (typeof d === 'object' && d !== null) meta = d;
    } catch {}
  }

  const opType = op.operator_type;

  function stepsFor() {
    if (opType === 'rentacar') {
      return [
        { pt: 'Reserva confirmada', en: 'Booking confirmed', descPt: 'Confirmação imediata após a reserva.', descEn: 'Instant confirmation after booking.' },
        { pt: 'Levantamento da viatura', en: 'Vehicle pickup', descPt: meta.meeting_point ? `Recolha em ${meta.meeting_point}.` : 'Recolha no local combinado.', descEn: meta.meeting_point ? `Pickup at ${meta.meeting_point}.` : 'Pickup at the agreed location.' },
        { pt: 'Utilização livre', en: 'Free use', descPt: 'A viatura é sua durante todo o aluguer.', descEn: 'The vehicle is yours for the whole rental period.' },
        { pt: 'Devolução', en: 'Return', descPt: 'Devolução no local e hora combinados.', descEn: 'Return at the agreed location and time.' },
      ];
    }
    if (opType === 'restaurant') {
      return [
        { pt: 'Reserva confirmada', en: 'Booking confirmed', descPt: 'Confirmação imediata após a reserva.', descEn: 'Instant confirmation after booking.' },
        { pt: 'Chegada', en: 'Arrival', descPt: meta.meeting_point ? `Receção em ${meta.meeting_point}.` : 'Receção à chegada.', descEn: meta.meeting_point ? `Welcome at ${meta.meeting_point}.` : 'Welcome upon arrival.' },
        { pt: 'A sua refeição', en: 'Your meal', descPt: 'Desfrute da experiência gastronómica.', descEn: 'Enjoy the dining experience.' },
        { pt: 'Fim da refeição', en: 'End of meal', descPt: 'Esperamos que volte em breve!', descEn: 'We hope to see you again soon!' },
      ];
    }
    return [
      { pt: 'Reserva confirmada', en: 'Booking confirmed', descPt: 'Confirmação imediata após a reserva.', descEn: 'Instant confirmation after booking.' },
      { pt: 'Ponto de encontro', en: 'Meeting point', descPt: meta.meeting_point ? `Encontro em ${meta.meeting_point}${meta.start_time ? ` às ${meta.start_time}` : ''}.` : 'Encontro no local e hora combinados.', descEn: meta.meeting_point ? `Meet at ${meta.meeting_point}${meta.start_time ? ` at ${meta.start_time}` : ''}.` : 'Meet at the agreed location and time.' },
      { pt: 'A experiência', en: 'The experience', descPt: duracaoTimeline ? `Aproximadamente ${duracaoTimeline}.` : 'Os detalhes estão na descrição do serviço.', descEn: duracaoTimeline ? `Approximately ${duracaoTimeline}.` : 'See the service description for details.' },
      { pt: 'Regresso', en: 'Return', descPt: 'Regresso ao ponto de partida.', descEn: 'Return to the starting point.' },
    ];
  }

  const steps = stepsFor();

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
      <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-10 text-center">
        {lang === 'en' ? 'How It Works' : 'Como funciona'}
      </h2>
      <div className="relative">
        <div className="hidden sm:block absolute top-6 left-0 right-0 h-0.5 bg-n-200" />
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-8 sm:gap-4">
          {steps.map((s, i) => (
            <div key={i} className="relative flex flex-col items-center text-center">
              <div className="w-12 h-12 rounded-full bg-brand-700 text-white flex items-center justify-center font-display font-bold text-lg mb-4 relative z-10">
                {i + 1}
              </div>
              <p className="font-display font-bold text-n-900 text-sm mb-1">{lang === 'en' ? s.en : s.pt}</p>
              <p className="text-xs font-body text-n-500 leading-relaxed">{lang === 'en' ? s.descEn : s.descPt}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ── TourComparisonSection ───────────────────────── */
function TourComparisonSection({ units, lang, opCurrency }) {
  const items = (units || []).slice(0, 4);
  if (items.length < 2) return null;

  function parseMeta(u) {
    try {
      const d = JSON.parse(u.description);
      return typeof d === 'object' && d !== null ? d : {};
    } catch { return {}; }
  }

  function fmtPrice(u) {
    const amount = u.base_price || 0;
    if (opCurrency === 'CVE') return `${Math.round(amount).toLocaleString('pt-PT')} CVE`;
    return `€${Number(amount).toFixed(0)}`;
  }

  const rows = [
    { key: 'price',      label: { pt: 'Preço',       en: 'Price' },       get: u => fmtPrice(u) },
    { key: 'duration',   label: { pt: 'Duração',     en: 'Duration' },    get: u => duracaoDaUnidade(u, lang) || '—' },
    { key: 'difficulty', label: { pt: 'Dificuldade', en: 'Difficulty' },  get: u => parseMeta(u).difficulty || '—' },
    { key: 'languages',  label: { pt: 'Idiomas',     en: 'Languages' },   get: u => (parseMeta(u).languages || []).join(', ') || '—' },
    { key: 'type',       label: { pt: 'Tipo',        en: 'Type' },        get: u => {
        const t = parseMeta(u).tour_type;
        if (!t) return '—';
        return t === 'privado' ? (lang === 'en' ? 'Private' : 'Privado') : (lang === 'en' ? 'Group' : 'Grupo');
      } },
  ];

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
      <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-6 text-center">
        {lang === 'en' ? 'Compare Tours' : 'Comparar tours'}
      </h2>
      <div className="overflow-x-auto border border-n-200 rounded-lg">
        <table className="w-full text-sm" style={{ minWidth: items.length * 160 + 140 }}>
          <thead>
            <tr className="bg-n-50 border-b border-n-200">
              <th className="text-left px-4 py-3 text-xs font-body font-bold uppercase tracking-wide text-n-500 sticky left-0 bg-n-50" />
              {items.map(u => (
                <th key={u.id} className="text-left px-4 py-3 text-xs font-body font-bold text-n-900">
                  {u.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-n-100">
            {rows.map(r => (
              <tr key={r.key}>
                <td className="px-4 py-3 text-xs font-body font-bold uppercase tracking-wide text-n-500 sticky left-0 bg-white whitespace-nowrap">
                  {lang === 'en' ? r.label.en : r.label.pt}
                </td>
                {items.map(u => (
                  <td key={u.id} className="px-4 py-3 text-sm font-body text-n-700">
                    {r.get(u)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ── FeaturedSection ─────────────────────────────── */
function FeaturedSection({ units, slug, currency, lang, opType, opCurrency, popularUnitId }) {
  const navigate = useNavigate();

  const featured = units.filter(u => u.featured).length > 0
    ? units.filter(u => u.featured).slice(0, 3)
    : units.slice(0, 3);

  if (featured.length === 0) return null;

  const LABELS = {
    activity:   { pt: 'Tours em Destaque', en: 'Featured Tours' },
    rentacar:   { pt: 'Viaturas em Destaque', en: 'Featured Vehicles' },
    restaurant: { pt: 'Pratos em Destaque', en: 'Featured Dishes' },
    hotel:      { pt: 'Quartos em Destaque', en: 'Featured Rooms' },
  };
  const label = LABELS[opType] || LABELS.activity;

  return (
    <section className="max-w-5xl mx-auto px-4 sm:px-6 pt-10 sm:pt-14 pb-2">
      <div className="flex items-end justify-between mb-6">
        <div>
          <p className="text-xs font-body font-bold text-sand-600 uppercase tracking-widest mb-1">
            {lang === 'en' ? 'Highlights' : 'Destaques'}
          </p>
          <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900">
            {lang === 'en' ? label.en : label.pt}
          </h2>
        </div>
        {units.length > 3 && (
          <button
            onClick={() => document.getElementById('servicos')?.scrollIntoView({ behavior: 'smooth' })}
            className="flex items-center gap-1 text-sm font-body font-semibold text-brand-700 hover:text-brand-500 transition-colors flex-shrink-0"
          >
            {lang === 'en' ? 'View all' : 'Ver todos'}
            <ArrowRight size={14} strokeWidth={1.75} />
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        {featured.map((unit, i) => {
          const price = fmtPrice(unit.base_price, unit.price_unit, opCurrency, currency, lang);
          const desc  = getUnitDescription(unit, lang);
          const duracao = duracaoDaUnidade(unit, lang);
          return (
            <div
              key={unit.id}
              onClick={() => navigate(`/book/${slug}/servico/${unit.id}`)}
              className="group relative bg-white rounded-2xl overflow-hidden shadow-sm border border-n-100 hover:border-n-300 transition-colors duration-200 cursor-pointer"
            >
              <div className="relative h-52 overflow-hidden">
                {unit.images?.[0] ? (
                  <img src={unit.images[0]} alt={unit.name}
                    className="w-full h-full object-cover group-hover:opacity-90 transition-opacity duration-300" />
                ) : (
                  <div className="w-full h-full bg-brand-50 flex items-center justify-center">
                    <Calendar size={36} strokeWidth={1.25} className="text-brand-300" />
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />
                {!!popularUnitId && unit.id === popularUnitId && (
                  <span className="absolute top-3 left-3 flex items-center gap-1 bg-sand-500 text-white text-xs font-body font-bold px-2.5 py-1 rounded-full shadow-sm">
                    <Star size={10} strokeWidth={2} className="fill-white" />
                    {lang === 'en' ? 'Most Popular' : 'Mais popular'}
                  </span>
                )}
                <div className="absolute bottom-3 right-3 bg-white rounded-xl px-3 py-1.5 shadow-md">
                  <span className="font-display font-bold text-brand-700 text-sm">{price}</span>
                </div>
              </div>
              <div className="p-4">
                {unit.unit_type && (
                  <p className="text-[10px] font-body font-bold text-brand-500 uppercase tracking-wide mb-1">
                    {formatUnitType(unit.unit_type)}
                  </p>
                )}
                <p className="font-display font-bold text-n-900 text-sm mb-1">{unit.name}</p>
                {desc && (
                  <p className="text-xs font-body text-n-500 line-clamp-2 leading-relaxed mb-3">{desc}</p>
                )}
                <div className="flex items-center gap-3 text-xs text-n-400 mb-3">
                  {unit.capacity && (
                    <span className="flex items-center gap-1">
                      <Users size={11} strokeWidth={1.75} />
                      {lang === 'en' ? `Up to ${unit.capacity}` : `Até ${unit.capacity}`}
                    </span>
                  )}
                  {duracao && (
                    <span className="flex items-center gap-1">
                      <Clock size={11} strokeWidth={1.75} />
                      {duracao}
                    </span>
                  )}
                </div>
                <button className="w-full flex items-center justify-center gap-1.5 bg-brand-700 text-white text-xs font-body font-semibold px-3 py-2.5 rounded-xl hover:bg-brand-500 transition-colors">
                  <ArrowRight size={13} strokeWidth={1.75} />
                  {lang === 'en' ? 'Book now' : 'Reservar agora'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ── LiveAvailabilitySection ─────────────────────── */
function LiveAvailabilitySection({ slug, units, lang, opType, currency, opCurrency }) {
  const navigate = useNavigate();
  const [date, setDate]       = useState('');
  const [avail, setAvail]     = useState({});
  const [loading, setLoading] = useState(false);
  const [checked, setChecked] = useState(false);

  const today = hojeCaboVerde();

  async function checkAvailability() {
    if (!date || units.length === 0) return;
    /* o campo de data deixa escrever um dia passado: nunca ha vagas no passado */
    if (date < today) {
      const map = {};
      units.forEach(u => { map[u.id] = { id: u.id, disponivel: false, ok: true }; });
      setAvail(map);
      setChecked(true);
      return;
    }
    setLoading(true);
    setChecked(false);
    const results = await Promise.all(
      units.map(u =>
        fetch(`${API}/public/${slug}/availability?unitId=${u.id}&date=${date}`)
          .then(r => r.json())
          .then(j => ({ id: u.id, ...(j.data || {}), ok: true }))
          .catch(() => ({ id: u.id, disponivel: null, ok: false }))
      )
    );
    const map = {};
    results.forEach(r => { map[r.id] = r; });
    setAvail(map);
    setLoading(false);
    setChecked(true);
  }

  const LABELS = {
    activity:   { pt: 'Verificar Disponibilidade de Tours',   en: 'Check Tour Availability' },
    rentacar:   { pt: 'Verificar Disponibilidade de Viaturas', en: 'Check Vehicle Availability' },
    restaurant: { pt: 'Verificar Disponibilidade de Mesas',   en: 'Check Table Availability' },
    hotel:      { pt: 'Verificar Disponibilidade',            en: 'Check Availability' },
  };
  const sectionLabel = LABELS[opType] || LABELS.activity;

  if (units.length === 0) return null;

  const availableCount = checked ? Object.values(avail).filter(v => v.disponivel).length : 0;
  const totalChecked   = checked ? Object.keys(avail).length : 0;

  return (
    <section className="bg-brand-900 text-white">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <p className="text-xs font-body font-bold text-sand-400 uppercase tracking-widest mb-2">
          {lang === 'en' ? 'Live Availability' : 'Disponibilidade em tempo real'}
        </p>
        <h2 className="font-display font-bold text-2xl sm:text-3xl text-white mb-2">
          {lang === 'en' ? sectionLabel.en : sectionLabel.pt}
        </h2>
        <p className="text-sm font-body text-white/55 mb-8 max-w-lg">
          {lang === 'en'
            ? "Choose a date to see what's available instantly."
            : 'Escolha uma data para ver o que está disponível em tempo real.'}
        </p>

        <div className="flex flex-wrap gap-3 items-end mb-8">
          <div>
            <label className="block text-xs font-body font-semibold text-white/60 mb-2">
              {lang === 'en' ? 'Select date' : 'Seleccione a data'}
            </label>
            <input
              type="date" min={today} value={date}
              onChange={e => { setDate(e.target.value); setChecked(false); }}
              className="bg-white/10 border border-white/20 text-white rounded-xl px-4 py-3 font-body text-sm focus:outline-none focus:border-sand-400 focus:ring-1 focus:ring-sand-400 [color-scheme:dark]"
            />
          </div>
          <button
            onClick={checkAvailability}
            disabled={!date || loading}
            className="flex items-center gap-2 bg-sand-500 text-brand-900 font-body font-bold text-sm px-6 py-3 rounded-xl hover:bg-sand-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {loading
              ? <span className="w-4 h-4 border-2 border-brand-900/30 border-t-brand-900 rounded-full animate-spin" />
              : <Check size={16} strokeWidth={2} />}
            {lang === 'en' ? 'Check availability' : 'Verificar disponibilidade'}
          </button>
        </div>

        {checked && (
          <div>
            <p className="text-sm font-body font-semibold text-white/70 mb-4">
              {lang === 'en'
                ? `${availableCount} of ${totalChecked} available on ${date}`
                : `${availableCount} de ${totalChecked} disponíveis em ${date}`}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {units.map(u => {
                const a = avail[u.id];
                const isAvail   = a?.disponivel === true;
                const isUnavail = a?.disponivel === false;
                return (
                  <div key={u.id} className={`rounded-xl p-4 border transition-colors ${
                    isAvail   ? 'bg-white/10 border-white/20 hover:bg-white/15' :
                    isUnavail ? 'bg-white/5 border-white/10 opacity-60' :
                                'bg-white/5 border-white/10'
                  }`}>
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <p className="font-display font-bold text-white text-sm">{u.name}</p>
                      <span className={`flex-shrink-0 flex items-center gap-1 text-xs font-body font-bold px-2.5 py-1 rounded-full ${
                        isAvail   ? 'bg-green-500/20 text-green-400 border border-green-500/30' :
                        isUnavail ? 'bg-red-500/20 text-red-400 border border-red-500/30' :
                                    'bg-white/10 text-white/40'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${isAvail ? 'bg-green-400' : isUnavail ? 'bg-red-400' : 'bg-white/40'}`} />
                        {isAvail   ? (lang === 'en' ? 'Available' : 'Disponível') :
                         isUnavail ? (lang === 'en' ? 'Booked' : 'Ocupado') :
                                     (lang === 'en' ? 'Unknown' : 'Desconhecido')}
                      </span>
                    </div>
                    {a?.total_price > 0 && (
                      <p className="text-xs font-body text-white/50 mb-3">
                        {fmtPrice(a.total_price, u.price_unit, opCurrency, currency, lang)}
                      </p>
                    )}
                    {isAvail && (
                      <button
                        onClick={() => navigate(`/book/${slug}/servico/${u.id}`)}
                        className="w-full flex items-center justify-center gap-1.5 bg-sand-500 text-brand-900 text-xs font-body font-bold px-3 py-2 rounded-lg hover:bg-sand-400 transition-colors"
                      >
                        <ArrowRight size={12} strokeWidth={2} />
                        {lang === 'en' ? 'Book now' : 'Reservar agora'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

/* ── RestaurantMenuSection ───────────────────────────
   Lista só informativa dos pratos/menus de degustação geridos no Menu
   Digital (unit_type 'menu_item'/'tasting_menu') -- nunca um botão de
   reservar por prato, isso não faz sentido (reserva-se uma mesa, não um
   prato). Corrige a regressão introduzida ao tirar as mesas da grelha de
   "produtos": os pratos deixaram de aparecer publicamente também. ── */
function RestaurantMenuSection({ units, lang, opCurrency, currency, slug }) {
  const navigate = useNavigate();
  const today = String(diaSemanaCaboVerde());
  const dishes   = units.filter(u => u.unit_type === 'menu_item' && u.status !== 'inactive');
  const tastings = units.filter(u => u.unit_type === 'tasting_menu' && u.status !== 'inactive');

  if (dishes.length === 0 && tastings.length === 0) return null;

  const byCategory = {};
  dishes.forEach(d => {
    const meta = parseMenuMeta(d);
    const cat = meta.category || 'outros';
    if (!byCategory[cat]) byCategory[cat] = [];
    byCategory[cat].push({ unit: d, meta });
  });
  const categoryOrder = Object.keys(MENU_CATEGORY_LABELS).filter(c => byCategory[c]?.length);
  Object.keys(byCategory).forEach(c => { byCategory[c] = destaquesPrimeiro(byCategory[c]); });

  return (
    <section id="menu" className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
      <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-1">
        {lang === 'en' ? 'Menu' : 'Menu'}
      </p>
      <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-8">
        {lang === 'en' ? 'Our Menu' : 'O Nosso Menu'}
      </h2>

      {categoryOrder.map(cat => (
        <div key={cat} className="mb-10 last:mb-0">
          <h3 className="font-display font-bold text-lg text-n-900 mb-4 pb-2 border-b border-n-100">
            {lang === 'en' ? MENU_CATEGORY_LABELS[cat].en : MENU_CATEGORY_LABELS[cat].pt}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {byCategory[cat].map(({ unit, meta }) => {
              const isToday = !!meta.daily_special?.[today];
              const name = lang === 'en' && meta.name_en ? meta.name_en : unit.name;
              const desc = lang === 'en' && meta.desc_en ? meta.desc_en : meta.desc_pt;
              return (
                <div key={unit.id}
                  className="group rounded-2xl overflow-hidden bg-white border border-n-200 shadow-sm hover:border-n-300 transition-colors duration-200 flex flex-col">
                  <div className="relative h-[180px] bg-n-100 shrink-0">
                    {unit.images?.[0] ? (
                      <img src={unit.images[0]} alt={name} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-n-300">
                        <Utensils size={28} strokeWidth={1.25} />
                      </div>
                    )}
                    {isToday && (
                      <span className="absolute bottom-2.5 right-2.5 bg-white/95 text-brand-700 text-[11px] font-mono font-semibold px-2.5 py-1 rounded-md shadow-sm">
                        {lang === 'en' ? "Today's special" : 'Prato do dia'}
                      </span>
                    )}
                  </div>
                  <div className="p-4 flex-1 flex flex-col">
                    {meta.featured && <EtiquetaDestaque lang={lang} className="self-start mb-1.5" />}
                    <p className="font-display font-bold text-n-900 text-[15px] mb-1.5 tracking-tight">{name}</p>
                    {desc && <p className="text-xs font-body text-n-500 leading-relaxed mb-3 line-clamp-2">{desc}</p>}
                    <div className="flex-1" />
                    {(meta.diets?.length > 0 || meta.allergens?.length > 0) && (
                      <div className="flex flex-wrap gap-1.5 mb-3">
                        {meta.diets?.map(d => (
                          <span key={d} className="text-[10px] font-mono uppercase tracking-wide px-2 py-1 rounded-md bg-[#ECFDF5] text-[#1A7A4A]">
                            {lang === 'en' ? MENU_DIET_LABELS[d]?.en || d : MENU_DIET_LABELS[d]?.pt || d}
                          </span>
                        ))}
                        {meta.allergens?.map(a => (
                          <span key={a} className="text-[10px] font-mono uppercase tracking-wide px-2 py-1 rounded-md bg-[#FEF2F2] text-error">
                            {lang === 'en' ? MENU_ALLERGEN_LABELS[a]?.en || a : MENU_ALLERGEN_LABELS[a]?.pt || a}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono font-bold text-base text-brand-700">
                        {fmtPrice(unit.base_price, unidadeDoPrecoMenu(unit), opCurrency, currency, lang)}
                      </span>
                      <button onClick={() => navigate(`/book/${slug}/servico/${unit.id}`)}
                        className="flex items-center gap-1.5 bg-brand-700 text-white text-xs font-body font-bold px-3.5 py-2 rounded-lg hover:bg-brand-600 transition-colors shrink-0">
                        {lang === 'en' ? 'Reserve' : 'Reservar'}
                        <ArrowRight size={12} strokeWidth={2} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {tastings.length > 0 && (
        <div>
          <h3 className="font-display font-bold text-lg text-n-900 mb-4 pb-2 border-b border-n-100">
            {lang === 'en' ? 'Tasting Menus' : 'Menus de degustação'}
          </h3>
          <div className="space-y-3">
            {tastings.map(t => {
              const meta = parseMenuMeta(t);
              const desc = lang === 'en' && meta.desc_en ? meta.desc_en : meta.desc_pt;
              const items = meta.items || [];
              return (
                <div key={t.id} className="bg-white rounded-xl border border-n-100 p-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="font-display font-bold text-n-900">{nomeNoIdioma(t, meta, lang)}</p>
                    <span className="font-display font-bold text-brand-700">
                      {fmtPrice(t.base_price, unidadeDoPrecoMenu(t), opCurrency, currency, lang)}
                    </span>
                  </div>
                  {desc && <p className="text-xs font-body text-n-500 mt-1">{desc}</p>}
                  {items.length > 0 && (
                    <p className="text-xs font-body text-n-400 mt-1.5">{pratosDoMenuNoIdioma(items, lang)}</p>
                  )}
                  <button onClick={() => navigate(`/book/${slug}/servico/${t.id}`)}
                    className="mt-2 text-xs font-body font-semibold text-brand-700 hover:underline">
                    {lang === 'en' ? 'Reserve →' : 'Reservar →'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

/* ── RestaurantOrderSection ──────────────────────────
   Versão interactiva do menu para quando o cliente já está sentado --
   mesma estrutura de RestaurantMenuSection (categorias, menus de
   degustação) mas com stepper de quantidade por prato e um carrinho que
   envia o pedido para a cozinha. Sem pagamento online -- a conta continua
   a fechar-se presencialmente, tal como já acontece nas reservas. ── */
function RestaurantOrderSection({ slug, table, units, lang, opCurrency, currency }) {
  const dishes   = units.filter(u => u.unit_type === 'menu_item' && u.status !== 'inactive');
  const tastings = units.filter(u => u.unit_type === 'tasting_menu' && u.status !== 'inactive');
  const allItems = [...dishes, ...tastings];
  const unitById = Object.fromEntries(allItems.map(u => [u.id, u]));

  const [cart, setCart]           = useState({});      // { unitId: quantidade }
  const [itemNotes, setItemNotes] = useState({});       // { unitId: texto }
  const [orderNotes, setOrderNotes] = useState('');
  const [state, setState]         = useState('idle');   // idle | submitting | success | error
  const [error, setError]         = useState('');

  if (allItems.length === 0) return null;

  function setQty(unitId, delta) {
    setCart(c => {
      const next = Math.max(0, Math.min(20, (c[unitId] || 0) + delta));
      const copy = { ...c };
      if (next === 0) delete copy[unitId]; else copy[unitId] = next;
      return copy;
    });
  }

  const cartEntries = Object.entries(cart).filter(([, q]) => q > 0);
  const cartCount = cartEntries.reduce((s, [, q]) => s + q, 0);
  const cartTotal = cartEntries.reduce((s, [id, q]) => s + Number(unitById[id]?.base_price || 0) * q, 0);

  async function submitOrder() {
    setState('submitting');
    setError('');
    try {
      const r = await fetch(`${API}/public/${slug}/units/${table.id}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: cartEntries.map(([unit_id, quantity]) => ({ unit_id, quantity, notes: itemNotes[unit_id] || undefined })),
          notes: orderNotes || undefined,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(erroDoServidor(j, lang, lang === 'en' ? 'Could not submit order' : 'Erro ao enviar pedido'));
      setState('success');
    } catch (err) {
      setError(err.message);
      setState('error');
    }
  }

  function novoPedido() {
    setCart({});
    setItemNotes({});
    setOrderNotes('');
    setState('idle');
  }

  if (state === 'success') {
    return (
      <section id="menu" className="max-w-2xl mx-auto px-4 sm:px-6 py-12 sm:py-16 text-center">
        <div className="bg-white rounded-2xl border border-n-200 p-8">
          <div className="w-12 h-12 bg-[#ECFDF5] rounded-full flex items-center justify-center mx-auto mb-4">
            <Check size={22} strokeWidth={2} className="text-[#1A7A4A]" />
          </div>
          <h2 className="font-display font-bold text-xl text-n-900 mb-2">
            {lang === 'en' ? 'Order sent!' : 'Pedido enviado!'}
          </h2>
          <p className="text-sm font-body text-n-500 mb-6">
            {lang === 'en' ? 'The kitchen has been notified.' : 'A cozinha já foi notificada.'}
          </p>
          <button onClick={novoPedido}
            className="inline-flex items-center gap-2 bg-brand-700 text-white font-body font-semibold text-sm px-6 py-3 rounded-xl hover:bg-brand-500 transition-colors">
            {lang === 'en' ? 'Place another order' : 'Fazer novo pedido'}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section id="menu" className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
      <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-1">
        {lang === 'en' ? 'Menu' : 'Menu'}
      </p>
      <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-8">
        {lang === 'en' ? 'Order from your table' : 'Peça a partir da sua mesa'}
      </h2>

      <MenuCartPicker
        units={units} lang={lang} opCurrency={opCurrency} currency={currency}
        cart={cart} setQty={setQty} itemNotes={itemNotes} setItemNotes={setItemNotes}
      />

      {/* Carrinho */}
      <div className="bg-brand-900 text-white rounded-2xl p-5 sm:p-6 sticky bottom-4">
        {cartCount === 0 ? (
          <p className="text-sm font-body text-white/60 text-center">
            {lang === 'en' ? 'Add items above to place an order.' : 'Adicione itens acima para fazer um pedido.'}
          </p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              {cartEntries.map(([id, qty]) => (
                <div key={id} className="flex items-center justify-between text-sm font-body">
                  <span>{qty}x {nomeNoIdioma(unitById[id], parseMenuMeta(unitById[id]), lang)}</span>
                  <span className="text-white/70">{fmtMoney(Number(unitById[id]?.base_price || 0) * qty, opCurrency, currency)}</span>
                </div>
              ))}
            </div>
            <textarea
              value={orderNotes} onChange={e => setOrderNotes(e.target.value)} rows={2} maxLength={500}
              placeholder={lang === 'en' ? 'General notes for the order (optional)' : 'Notas gerais do pedido (opcional)'}
              className="w-full bg-white/10 border border-white/20 text-white placeholder-white/40 rounded-lg px-3 py-2 text-sm font-body focus:outline-none focus:border-sand-400"
            />
            <div className="flex items-center justify-between pt-2 border-t border-white/10">
              <span className="font-display font-bold text-lg">{fmtMoney(cartTotal, opCurrency, currency)}</span>
              <button
                onClick={submitOrder}
                disabled={state === 'submitting'}
                className="flex items-center gap-2 bg-sand-500 text-brand-900 font-body font-bold text-sm px-6 py-3 rounded-xl hover:bg-sand-400 transition-colors disabled:opacity-50"
              >
                {state === 'submitting'
                  ? <span className="w-4 h-4 border-2 border-brand-900/30 border-t-brand-900 rounded-full animate-spin" />
                  : <ArrowRight size={16} strokeWidth={2} />}
                {lang === 'en' ? 'Send order' : 'Enviar pedido'}
              </button>
            </div>
            {error && <p className="text-sm text-red-300">{error}</p>}
          </div>
        )}
      </div>
    </section>
  );
}

/* ── CallWaiterSection ───────────────────────────────
   Substitui o formulário de reserva quando o QR escaneado identifica uma
   mesa real -- o cliente já está sentado, reservar não faz sentido. ── */
function CallWaiterSection({ slug, table, lang }) {
  const meta = parseMenuMeta(table);
  const zoneLabel = meta.zone ? (lang === 'en' ? ZONE_LABELS[meta.zone]?.en : ZONE_LABELS[meta.zone]?.pt) : null;
  const label = meta.number
    ? `${lang === 'en' ? 'Table' : 'Mesa'} ${meta.number}${zoneLabel ? ` — ${zoneLabel}` : ''}`
    : table.name;

  const COOLDOWN_MS = 90_000;
  const storageKey = `sd-call-waiter-${table.id}`;
  const [state, setState] = useState('idle'); // idle | sending | sent | error
  const [cooldownUntil, setCooldownUntil] = useState(() => Number(localStorage.getItem(storageKey)) || 0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [cooldownUntil]);

  const cooling = cooldownUntil > now;

  async function callWaiter() {
    setState('sending');
    try {
      const r = await fetch(`${API}/public/${slug}/units/${table.id}/call-waiter`, { method: 'POST' });
      if (!r.ok) throw new Error();
      const until = Date.now() + COOLDOWN_MS;
      localStorage.setItem(storageKey, String(until));
      setCooldownUntil(until);
      setState('sent');
    } catch {
      setState('error');
    }
  }

  return (
    <section id="servicos" className="bg-brand-900 text-white">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-12 sm:py-16 text-center">
        <p className="text-xs font-body font-bold text-sand-400 uppercase tracking-widest mb-2">
          {lang === 'en' ? 'You are seated' : 'Está sentado'}
        </p>
        <h2 className="font-display font-bold text-2xl sm:text-3xl text-white mb-6">{label}</h2>
        <button
          onClick={callWaiter}
          disabled={state === 'sending' || cooling}
          className="inline-flex items-center gap-2 bg-sand-500 text-brand-900 font-body font-bold text-sm px-8 py-4 rounded-xl hover:bg-sand-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed mx-auto"
        >
          {state === 'sending'
            ? <span className="w-4 h-4 border-2 border-brand-900/30 border-t-brand-900 rounded-full animate-spin" />
            : <Bell size={16} strokeWidth={2} />}
          {cooling
            ? (lang === 'en' ? 'Waiter called' : 'Empregado chamado')
            : (lang === 'en' ? 'Call waiter' : 'Chamar empregado')}
        </button>
        {state === 'error' && (
          <p className="mt-3 text-sm text-red-300">
            {lang === 'en' ? 'Could not reach staff, please flag someone directly.' : 'Não foi possível notificar a equipa, por favor chame directamente.'}
          </p>
        )}
        {cooling && state !== 'error' && (
          <p className="mt-3 text-xs text-white/60">
            {lang === 'en' ? 'The team has been notified.' : 'A equipa foi notificada.'}
          </p>
        )}
      </div>
    </section>
  );
}

/* ── SpecialOfferSection ──────────────────────────── */
function SpecialOfferSection({ lang, goBook, horasCancelamento }) {
  return (
    <section className="bg-sand-50 border-t border-sand-100">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <div className="bg-brand-900 rounded-2xl p-8 sm:p-12 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-8">
          <div className="flex-1">
            <p className="text-xs font-body font-bold text-sand-400 uppercase tracking-widest mb-3">
              {lang === 'en' ? 'Special offer' : 'Oferta especial'}
            </p>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-white mb-3 leading-tight">
              {lang === 'en' ? 'Book directly and save' : 'Reserve directamente e poupe'}
            </h2>
            <p className="font-body text-white/60 text-sm leading-relaxed max-w-md mb-4">
              {lang === 'en'
                ? 'Booking here skips the OTA platforms: no commission on top, and you always get the best price.'
                : 'Ao reservar aqui não passa pelas plataformas OTA, por isso não há comissão pelo meio e tem sempre o melhor preço.'}
            </p>
            <ul className="space-y-2">
              {[
                { pt: 'Sem taxas escondidas',                en: 'No hidden fees' },
                { pt: 'Confirmação imediata',                en: 'Instant confirmation' },
                { pt: 'Contacto directo com o operador',     en: 'Direct contact with the operator' },
              ].map((item, i) => (
                <li key={i} className="flex items-center gap-2 text-sm font-body text-white/70">
                  <Check size={14} strokeWidth={2.5} className="text-sand-400 flex-shrink-0" />
                  {lang === 'en' ? item.en : item.pt}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-3 flex-shrink-0 w-full sm:w-auto">
            <button
              onClick={goBook}
              className="flex items-center justify-center gap-2 bg-sand-500 text-brand-900 font-body font-bold text-sm px-8 py-4 rounded-xl hover:bg-sand-400 transition-colors shadow-lg whitespace-nowrap"
            >
              <Calendar size={16} strokeWidth={1.75} />
              {lang === 'en' ? 'Book now — best price' : 'Reservar agora — melhor preço'}
            </button>
            <p className="text-xs font-body text-white/40 text-center">
              {textoBeneficioCancelamento(horasCancelamento, lang)}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ══════════════════════════════════════════════════
   MAIN COMPONENT
══════════════════════════════════════════════════ */
export default function PublicBooking() {
  const { slug, tableId } = useParams();
  const navigate   = useNavigate();
  const [searchParams] = useSearchParams();
  const isWidget   = useIsWidget(searchParams);
  useWidgetResize(isWidget);

  const [op, setOp]             = useState(null);
  useBrandColor(op?.brand_color); /* cor da marca do operador (tailwind brand-*) */
  const [units, setUnits]       = useState([]);
  const [reviews, setReviews]   = useState([]);
  const [loading, setLoading]   = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [lang, setLang]         = useState(initialLang);
  const [currency, setCur]      = useState('EUR');
  const [lbIdx, setLbIdx]       = useState(null);
  const [navScrolled, setNavScrolled] = useState(false);
  const [mobileMenu, setMobileMenu]   = useState(false);
  const [contactForm, setContactForm] = useState({ name: '', email: '', message: '' });
  const [contactSent, setContactSent] = useState(false);
  const [contactError, setContactError] = useState('');
  const [contactSending, setContactSending] = useState(false);
  /* Numeros reais do servidor: visitas de hoje (page_views) e servico mais reservado (90 dias) */
  const [stats, setStats]       = useState({});
  const [faqOpen, setFaqOpen]   = useState(null);
  const [copied, setCopied]     = useState(false);
  const [qrUrl, setQrUrl]       = useState('');
  const [showQr, setShowQr]     = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priceFilter, setPriceFilter]       = useState('all');
  const [durationFilter, setDurationFilter] = useState('all');
  const [reviewFilter, setReviewFilter]     = useState(null);
  const [reviewsExpanded, setReviewsExpanded] = useState(false);

  /* Load data */
  useEffect(() => {
    Promise.all([
      fetch(`${API}/public/${slug}`).then(r => r.json()),
      fetch(`${API}/public/${slug}/reviews`).then(r => r.json()).catch(() => ({ data: [] })),
    ]).then(([opData, revData]) => {
      if (opData.data?.operator) {
        setOp(opData.data.operator);
        setUnits(opData.data.units || []);
        setStats(opData.data.stats || {});
        setReviews(revData.data || []);
        injectSeo(opData.data.operator, slug);
      } else {
        setNotFound(true);
      }
    }).catch(() => setNotFound(true))
      .finally(() => setLoading(false));

    /* Telemetria para a tab "Estatisticas" do Marketing -- dispara e
       esquece, nunca bloqueia a pagina nem mostra erro ao visitante. */
    const ref = isWidget ? 'widget' : (searchParams.get('ref') || null);
    /* preview=1: o operador a ver a pre-visualizacao do widget (Marketing > Widget) nao conta como visita */
    if (searchParams.get('preview') !== '1') {
      fetch(`${API}/public/${slug}/track-view`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref }),
      }).catch(() => {});
    }

    return removeSeo;
  }, [slug]);

  /* Sticky nav */
  useEffect(() => {
    const handler = () => setNavScrolled(window.scrollY > 60);
    window.addEventListener('scroll', handler, { passive: true });
    return () => window.removeEventListener('scroll', handler);
  }, []);

  function toggleLang() {
    const nl = lang === 'pt' ? 'en' : 'pt';
    setLang(nl); localStorage.setItem('sd-lang', nl);
    document.documentElement.setAttribute('data-lang', nl);
  }

  function scrollTo(id) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setMobileMenu(false);
  }

  function goBook() {
    if (op.operator_type === 'restaurant') { scrollTo('servicos'); return; }
    if (units[0]) navigate(`/book/${slug}/servico/${units[0].id}`);
    else scrollTo('servicos');
  }

  /* So mostra "Mensagem enviada" quando o servidor a aceitou; senao explica e mantem o texto escrito */
  async function sendContact(e) {
    e.preventDefault();
    setContactError('');
    setContactSending(true);
    try {
      const r = await fetch(`${API}/public/${slug}/contact`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(contactForm),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error((lang === 'en' ? j.message_en : j.error) || '');
      }
      setContactSent(true);
    } catch (err) {
      const motivo = err?.message || (lang === 'en' ? 'The message could not be sent.' : 'Não foi possível enviar a mensagem.');
      setContactError(`${motivo} ${lang === 'en' ? 'Please try again or contact the operator directly.' : 'Tente de novo ou contacte o operador directamente.'}`);
    } finally {
      setContactSending(false);
    }
  }

  useEffect(() => {
    QRCode.toDataURL(window.location.href, { width: 200, margin: 1, color: { dark: '#0c4a6e', light: '#ffffff' } })
      .then(url => setQrUrl(url))
      .catch(() => {});
  }, []);

  function copyLink() {
    navigator.clipboard.writeText(window.location.href).then(() => {
      setCopied(true); setTimeout(() => setCopied(false), 2000);
    });
  }

  if (loading)  return <SkeletonPage />;
  if (notFound) return <NotFoundPage lang={lang} />;

  /* Restaurante: mesas sao inventario interno, nunca "produtos" navegaveis --
     substitui a grelha de servicos/disponibilidade ao vivo por um formulario
     de reserva real (data/hora/pessoas/zona), ver RestaurantReservationSection. */
  const isRestaurant = op.operator_type === 'restaurant';

  /* QR por mesa: cliente ja esta sentado, nao faz sentido mostrar o
     formulario de reserva -- mostra "Chamar empregado" em vez disso. Se o
     tableId da rota nao corresponder a uma mesa real activa deste operador
     (link errado, mesa apagada/desactivada, ou aponta a um prato), cai
     silenciosamente no fluxo normal de reserva -- nunca mostra erro nem
     finge sucesso. */
  const table = tableId
    ? units.find(u => u.id === tableId && u.unit_type !== 'menu_item' && u.unit_type !== 'tasting_menu' && u.status !== 'inactive')
    : null;
  const tableMode = isRestaurant && !!table;

  /* Widget embebido: versao curta (o QR de mesa de um restaurante mantem o fluxo completo) */
  if (isWidget && !tableMode) {
    return (
      <WidgetCompacto op={op} units={units} slug={slug} lang={lang} currency={currency} setCur={setCur}
        toggleLang={toggleLang} isRestaurant={isRestaurant} />
    );
  }

  const galleryImgs = [
    ...(op.cover_images?.filter(Boolean) || []),
    ...(op.images?.filter(Boolean) || []),
    ...FALLBACK_IMGS,
  ].slice(0, 8);

  const avgRating = reviews.length
    ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length
    : 0;

  const ratingBreakdown = [5, 4, 3, 2, 1].map(r => ({
    r, count: reviews.filter(rv => Math.round(rv.rating) === r).length,
    pct: reviews.length ? reviews.filter(rv => Math.round(rv.rating) === r).length / reviews.length * 100 : 0,
  }));

  const whatsappUrl = op.whatsapp
    ? `https://wa.me/${op.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(lang === 'en' ? `Hello, I saw your profile on SalDesk and would like to know more about ${op.name}.` : `Olá, vi o vosso perfil no SalDesk e gostaria de saber mais sobre ${op.name}.`)}`
    : null;

  const isTopRated    = avgRating >= 4.5 && reviews.length >= 3;
  const isVerified    = !!op.onboarding_complete;
  const visitasHoje     = Number(stats.views_today) || 0;
  const popularUnitId   = stats.popular_unit_id || null;
  const linguasOperador = linguasDosServicos(units);

  /* ── Filtros de serviços ── */
  const unitCategories = [...new Set(units.map(u => u.unit_type).filter(Boolean))];
  const hasDuration    = units.some(u => u.duration_minutes);

  function unitPriceEur(u) {
    const price = u.base_price || 0;
    return (op.currency || 'EUR') === 'CVE' ? price / EUR_CVE : price;
  }

  const filteredUnits = units.filter(u => {
    if (categoryFilter !== 'all' && u.unit_type !== categoryFilter) return false;
    if (priceFilter !== 'all') {
      const range = PRICE_RANGES.find(r => r.id === priceFilter);
      const eur = unitPriceEur(u);
      if (range.min != null && eur < range.min) return false;
      if (range.max != null && eur >= range.max) return false;
    }
    if (durationFilter !== 'all') {
      const range = DURATION_RANGES.find(r => r.id === durationFilter);
      const mins = u.duration_minutes;
      if (mins == null) return false;
      if (range.min != null && mins < range.min) return false;
      if (range.max != null && mins >= range.max) return false;
    }
    return true;
  });

  /* ── Filtro de avaliações ── */
  const filteredReviews = reviewFilter
    ? reviews.filter(r => Math.round(r.rating) === reviewFilter)
    : reviews;
  const visibleReviews = reviewsExpanded ? filteredReviews : filteredReviews.slice(0, 4);

  const navLinks = [
    { id: 'home',       pt: 'Início',     en: 'Home'     },
    { id: 'servicos',   pt: 'Serviços',   en: 'Services' },
    { id: 'galeria',    pt: 'Galeria',    en: 'Gallery'  },
    { id: 'avaliacoes', pt: 'Avaliações', en: 'Reviews'  },
    { id: 'contacto',   pt: 'Contacto',   en: 'Contact'  },
  ];

  const FAQ_BY_TYPE = {
    hotel: [
      { q: lang === 'en' ? 'What time is check-in and check-out?' : 'Qual o horário de check-in e check-out?', a: lang === 'en' ? 'Check-in from 14:00, check-out until 11:00. Early/late options on request.' : 'Check-in a partir das 14h00, check-out até às 11h00. Opções antecipadas/tardias mediante pedido.' },
      { q: lang === 'en' ? 'Is breakfast included?' : 'O pequeno-almoço está incluído?', a: lang === 'en' ? 'Breakfast inclusion varies by room type. Check the room details when booking.' : 'A inclusão do pequeno-almoço varia consoante o tipo de quarto. Verifique os detalhes ao reservar.' },
    ],
    activity: [
      { q: lang === 'en' ? 'What should I bring?' : 'O que devo trazer?', a: lang === 'en' ? 'Comfortable clothing, sunscreen, water and a camera. Requirements depend on the activity.' : 'Roupa confortável, protector solar, água e câmara. Os requisitos dependem da actividade.' },
      { q: lang === 'en' ? 'Is it suitable for children?' : 'É adequado para crianças?', a: lang === 'en' ? 'Most activities are family-friendly. Check service details or contact us.' : 'A maioria das actividades é adequada para famílias. Consulte os detalhes ou contacte-nos.' },
    ],
    rentacar: [
      { q: lang === 'en' ? 'What documents do I need?' : 'Que documentos preciso?', a: lang === 'en' ? 'Valid driving licence, passport or ID, and a credit/debit card for the deposit.' : 'Carta de condução válida, passaporte ou BI, e cartão de crédito/débito para o depósito.' },
      { q: lang === 'en' ? 'Is insurance included?' : 'O seguro está incluído?', a: lang === 'en' ? 'Basic insurance is included. Full coverage available at extra cost.' : 'O seguro básico está incluído. Cobertura total disponível com custo adicional.' },
    ],
    restaurant: [
      { q: lang === 'en' ? 'Do I need a reservation?' : 'Preciso de reserva?', a: lang === 'en' ? 'Reservations are recommended, especially for dinner and weekends.' : 'As reservas são recomendadas, especialmente para jantar e fins de semana.' },
      { q: lang === 'en' ? 'Do you have vegetarian options?' : 'Tem opções vegetarianas?', a: lang === 'en' ? 'Yes, we have vegetarian and vegan options. Inform us of dietary requirements when booking.' : 'Sim, temos opções vegetarianas e veganas. Informe-nos de requisitos dietéticos ao reservar.' },
    ],
  };
  const FAQ_COMMON = [
    { q: lang === 'en' ? 'How do I book?' : 'Como faço uma reserva?', a: lang === 'en' ? 'Select a service, choose dates, fill in details and choose a payment method. You will receive a confirmation by email.' : 'Seleccione um serviço, escolha as datas, preencha os dados e escolha o método de pagamento. Receberá uma confirmação por email.' },
    { q: lang === 'en' ? 'Can I cancel my booking?' : 'Posso cancelar a minha reserva?', a: lang === 'en' ? 'Contact us via WhatsApp or email to discuss cancellation options.' : 'Contacte-nos via WhatsApp ou email para discutir as opções de cancelamento.' },
    { q: lang === 'en' ? 'What payment methods are accepted?' : 'Quais os métodos de pagamento aceites?', a: lang === 'en' ? 'International cards via PayPal, Cape Verdean cards via SISP Vinti4, and cash or card on arrival.' : 'Cartão internacional via PayPal, cartão cabo-verdiano via SISP Vinti4, e dinheiro ou cartão no local.' },
  ];
  const FAQ_ITEMS = op.custom_faqs?.length
    ? op.custom_faqs.map(f => ({
        q: (lang === 'en' ? f.question_en : f.question_pt) || f.question_pt || f.question_en,
        a: (lang === 'en' ? f.answer_en   : f.answer_pt)   || f.answer_pt   || f.answer_en,
      }))
    : [...(FAQ_BY_TYPE[op.operator_type] || []), ...FAQ_COMMON];

  /* ── Ordem/visibilidade das secções customizável pelo operador ── */
  const pageSections = op.page_config?.sections?.length ? op.page_config.sections : DEFAULT_SECTIONS;
  const enabledSections = pageSections.filter(s => s.enabled);
  const sectionOrderMap = Object.fromEntries(enabledSections.map((s, i) => [s.key, i]));
  const sectionOrder   = key => sectionOrderMap[key] ?? 999;
  const sectionEnabled = key => sectionOrderMap[key] !== undefined;
  const footerSocial = op.page_config?.social || {};

  return (
    /* Sem min-h-screen em modo widget: "100vh" reflecte a altura do
       proprio iframe, que e definida pelo pai a partir do resize
       reportado por useWidgetResize() -- usar min-height:100vh aqui
       criava um loop de realimentacao (a altura reportada crescia
       porque o iframe tinha acabado de crescer). */
    <div className={isWidget ? 'bg-white' : 'min-h-screen bg-white'}>

      {/* ── Navbar ── */}
      {!isWidget && (
      <nav className={`fixed top-0 left-0 right-0 z-40 transition duration-300 ${navScrolled ? 'bg-white shadow-md' : 'bg-transparent'}`}>
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <a href={`/book/${slug}`} className="flex items-center gap-2 flex-shrink-0">
            {op.logo_url ? (
              <img src={op.logo_url} alt={op.name} className={`h-9 w-auto object-contain ${navScrolled ? '' : 'brightness-0 invert'}`} />
            ) : (
              <Logo size="sm" white={!navScrolled} />
            )}
          </a>

          <div className="hidden md:flex items-center gap-6">
            {navLinks.map(l => (
              <button key={l.id} onClick={() => scrollTo(l.id)}
                className={`text-sm font-body font-medium transition-colors ${navScrolled ? 'text-n-600 hover:text-brand-700' : 'text-white/85 hover:text-white'}`}>
                {lang === 'pt' ? l.pt : l.en}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button onClick={toggleLang}
              className={`hidden sm:flex items-center gap-1 text-xs font-body font-bold border rounded-full px-3 py-1.5 transition-colors ${navScrolled ? 'border-n-200 text-n-600 hover:border-brand-700 hover:text-brand-700' : 'border-white/30 text-white/80 hover:border-white hover:text-white'}`}>
              <Globe size={12} strokeWidth={1.75} />
              {lang === 'pt' ? 'EN' : 'PT'}
            </button>
            <button onClick={goBook}
              className="flex items-center gap-1.5 bg-brand-700 text-white text-sm font-body font-semibold px-4 py-2 rounded-full shadow-sm hover:bg-brand-500 transition-colors">
              <Calendar size={14} strokeWidth={1.75} />
              {lang === 'en' ? 'Book Now' : 'Reservar'}
            </button>
            <button onClick={() => setMobileMenu(o => !o)}
              className={`md:hidden w-9 h-9 flex items-center justify-center rounded-full transition-colors ${navScrolled ? 'text-n-700 hover:bg-n-100' : 'text-white hover:bg-white/15'}`}>
              {mobileMenu ? <X size={18} strokeWidth={2} /> : <Menu size={18} strokeWidth={2} />}
            </button>
          </div>
        </div>

        {mobileMenu && (
          <div className="md:hidden bg-white border-t border-n-200 shadow-lg">
            {navLinks.map(l => (
              <button key={l.id} onClick={() => scrollTo(l.id)}
                className="w-full text-left px-5 py-3.5 text-sm font-body font-medium text-n-700 hover:bg-n-50 hover:text-brand-700 border-b border-n-100 last:border-0 transition-colors">
                {lang === 'pt' ? l.pt : l.en}
              </button>
            ))}
            <div className="px-5 py-3 flex gap-2">
              <button onClick={toggleLang} className="flex items-center gap-1.5 text-xs font-body font-bold border border-n-200 rounded-full px-3 py-1.5 text-n-600">
                <Globe size={12} /> {lang === 'pt' ? 'EN' : 'PT'}
              </button>
              <button onClick={() => { setCur(c => c === 'EUR' ? 'CVE' : 'EUR'); setMobileMenu(false); }}
                className="flex items-center gap-1.5 text-xs font-body font-bold border border-n-200 rounded-full px-3 py-1.5 text-n-600">
                {currency === 'EUR' ? 'CVE' : 'EUR'}
              </button>
            </div>
          </div>
        )}
      </nav>
      )}

      {/* ── Hero ── */}
      <section id="home">
        <div className="relative">
          <HeroCarousel images={op.cover_images?.length ? op.cover_images : (op.images || [])} />
          <div className="absolute bottom-0 left-0 right-0 p-6 sm:p-10">
            <div className="max-w-5xl mx-auto">
              <div className="flex flex-wrap gap-2 mb-3">
                {isVerified && (
                  <span className="flex items-center gap-1 bg-white/15 backdrop-blur-sm border border-white/25 text-white text-xs font-body font-bold px-3 py-1 rounded-full">
                    <Shield size={11} strokeWidth={2} />
                    {lang === 'en' ? 'Verified SalDesk' : 'Verificado SalDesk'}
                  </span>
                )}
                {isTopRated && (
                  <span className="flex items-center gap-1 bg-sand-500/90 text-white text-xs font-body font-bold px-3 py-1 rounded-full">
                    <Award size={11} strokeWidth={2} />
                    Top Rated
                  </span>
                )}
                <span className="bg-white/15 backdrop-blur-sm border border-white/25 text-white text-xs font-body font-bold px-3 py-1 rounded-full">
                  {tipoOperador(op.operator_type, lang) || op.operator_type}
                </span>
                {units.length > 0 && (
                  <span className="flex items-center gap-1 bg-white/15 backdrop-blur-sm border border-white/25 text-white text-xs font-body font-bold px-3 py-1 rounded-full">
                    <Check size={11} strokeWidth={2.5} />
                    {units.length} {lang === 'en' ? (units.length === 1 ? 'service' : 'services') : (units.length === 1 ? 'serviço' : 'serviços')}
                  </span>
                )}
                {reviews.length >= 5 && (
                  <span className="flex items-center gap-1 bg-white/15 backdrop-blur-sm border border-white/25 text-white text-xs font-body font-bold px-3 py-1 rounded-full">
                    <Star size={11} strokeWidth={2} className="fill-sand-400 text-sand-400" />
                    {reviews.length} {lang === 'en' ? 'reviews' : 'avaliações'}
                  </span>
                )}
              </div>
              <h1 className="font-display font-extrabold text-white text-3xl sm:text-5xl leading-tight mb-3 drop-shadow-md tracking-tight">
                {op.business_name || op.name}
              </h1>
              {op.tagline && (
                <p className="font-body text-white/85 text-base sm:text-lg mb-4 max-w-xl leading-relaxed drop-shadow">
                  {op.tagline}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-4 mb-5">
                {op.address && (
                  <div className="flex items-center gap-1.5 text-white/80 text-sm font-body">
                    <MapPin size={14} strokeWidth={1.75} />
                    {op.address}
                  </div>
                )}
                {avgRating > 0 && (
                  <div className="flex items-center gap-1.5">
                    <StarRating rating={avgRating} size={14} />
                    <span className="text-white/85 text-sm font-body font-semibold">
                      {avgRating.toFixed(1)} ({rotuloAvaliacoes(reviews.length, lang)})
                    </span>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-3">
                <button onClick={goBook}
                  className="flex items-center gap-2 bg-sand-500 text-white font-body font-bold px-6 py-3 rounded-full hover:bg-sand-600 transition-colors shadow-lg text-sm">
                  <Calendar size={16} strokeWidth={1.75} />
                  {lang === 'en' ? 'Book Now' : 'Reservar agora'}
                </button>
                <button onClick={() => scrollTo('servicos')}
                  className="flex items-center gap-2 bg-white/15 backdrop-blur-sm border border-white/30 text-white font-body font-semibold px-6 py-3 rounded-full hover:bg-white/25 transition-colors text-sm">
                  {lang === 'en' ? 'View Services' : 'Ver serviços'}
                </button>
              </div>
            </div>
          </div>
          <button onClick={() => scrollTo('servicos')}
            aria-label={lang === 'en' ? 'Scroll down' : 'Descer'}
            className="hidden sm:flex flex-col items-center gap-1 absolute bottom-4 right-6 text-white/70 hover:text-white transition-colors">
            <span className="text-xs font-body font-semibold">
              {lang === 'en' ? 'Scroll to explore' : 'Explorar'}
            </span>
            <ChevronDown size={22} strokeWidth={1.75} />
          </button>
        </div>
      </section>

      {/* ── Urgency strip ── */}
      <div className="bg-brand-700 text-white text-center py-2.5 px-4">
        <p className="text-xs font-body font-semibold flex items-center justify-center gap-3 flex-wrap">
          {[
            visitasHoje >= MIN_VISITAS_HOJE && (
              <span key="visitas">
                <span className="text-sand-400 font-bold">{visitasHoje}</span>
                {lang === 'en' ? ' page visits today' : ' visitas a esta página hoje'}
              </span>
            ),
            units.length > 0 && (
              <span key="servicos">
                <span className="text-sand-400 font-bold">{units.length}</span>
                {lang === 'en'
                  ? (units.length === 1 ? ' service available' : ' services available')
                  : (units.length === 1 ? ' serviço disponível' : ' serviços disponíveis')}
              </span>
            ),
            isVerified && op.booking_open !== false && (
              <span key="abertas" className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-green-400 inline-block" />
                {lang === 'en' ? 'Booking open' : 'Reservas abertas'}
              </span>
            ),
          ].filter(Boolean).flatMap((item, i) => (i === 0 ? [item] : [<span key={`sep${i}`} className="opacity-60">·</span>, item]))}
        </p>
      </div>
      {/* Subscricao do operador inactiva: a pagina fica visivel, as reservas online fecham */}
      {op.booking_open === false && (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 mt-4">
          <AvisoReservasFechadas op={op} lang={lang} />
        </div>
      )}

      {/* ── Trust Bar ── */}
      <div className="border-b border-n-100 bg-white">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6">
          <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-4 sm:gap-x-12 text-center">
            <div className="px-2 sm:border-l sm:border-n-200 sm:first:border-0 sm:pl-8 sm:first:pl-0">
              <p className="font-display font-extrabold text-2xl text-brand-700">{units.length}</p>
              <p className="text-xs font-body text-n-500 mt-0.5">
                {lang === 'en' ? (units.length === 1 ? 'service available' : 'services available') : (units.length === 1 ? 'serviço disponível' : 'serviços disponíveis')}
              </p>
            </div>
            <div className="px-2 sm:border-l sm:border-n-200 sm:pl-8">
              <p className="font-display font-extrabold text-2xl text-brand-700">
                {avgRating > 0 ? avgRating.toFixed(1) : (lang === 'en' ? 'New' : 'Novo')}
              </p>
              <p className="text-xs font-body text-n-500 mt-0.5">
                {avgRating > 0
                  ? rotuloAvaliacoes(reviews.length, lang)
                  : (lang === 'en' ? 'on SalDesk' : 'na SalDesk')}
              </p>
            </div>
            <div className="px-2 sm:border-l sm:border-n-200 sm:pl-8">
              <p className="font-display font-extrabold text-2xl text-brand-700">0%</p>
              <p className="text-xs font-body text-n-500 mt-0.5">{lang === 'en' ? 'OTA commission' : 'comissão OTA'}</p>
            </div>
            <div className="px-2 sm:border-l sm:border-n-200 sm:pl-8">
              <p className="font-display font-extrabold text-2xl text-brand-700">24h</p>
              <p className="text-xs font-body text-n-500 mt-0.5">{lang === 'en' ? 'response time' : 'tempo de resposta'}</p>
            </div>
          </div>
        </div>
      </div>

      {/* ── Confiança ── */}
      <section className="bg-n-50 border-t border-n-100">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              { Icon: Shield, pt: 'Reserva Directa', en: 'Direct Booking', subPt: 'Sem comissões de plataformas externas', subEn: 'No fees from external platforms' },
              { Icon: Lock, pt: 'Pagamento Seguro', en: 'Secure Payment', subPt: 'Dados protegidos em todas as transacções', subEn: 'Protected data on every transaction' },
              { Icon: RotateCcw, pt: 'Cancelamento', en: 'Cancellation', subPt: 'Política de cancelamento clara e simples', subEn: 'Clear and simple cancellation policy' },
              op.auto_confirm_bookings === true
                ? { Icon: CheckCircle, pt: 'Confirmação Imediata', en: 'Instant Confirmation', subPt: 'A reserva fica confirmada no momento', subEn: 'Your booking is confirmed right away' }
                : { Icon: CheckCircle, pt: 'Confirmação Rápida', en: 'Fast Confirmation', subPt: 'Resposta rápida a cada pedido de reserva', subEn: 'Fast response to every booking request' },
            ].map(({ Icon, pt, en, subPt, subEn }, i) => (
              <div key={i} className="flex flex-col items-center text-center gap-2">
                <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center mb-1">
                  <Icon size={22} strokeWidth={1.75} className="text-brand-700" />
                </div>
                <p className="font-display font-bold text-n-900 text-sm">{lang === 'en' ? en : pt}</p>
                <p className="text-xs font-body text-n-500 leading-relaxed">{lang === 'en' ? subEn : subPt}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Secções customizáveis (ordem/visibilidade definidas pelo operador) ── */}
      <div style={{ display: 'flex', flexDirection: 'column' }}>

      {/* ── Featured ── */}
      {!isRestaurant && (
      <div style={{ order: sectionOrder('featured') }}>
      <FeaturedSection
        units={units} slug={slug} currency={currency} lang={lang}
        opType={op.operator_type} opCurrency={op.currency} popularUnitId={popularUnitId}
      />
      </div>
      )}

      {/* ── Serviços (restaurante: formulário de reserva real, nunca a grelha de mesas) ── */}
      {isRestaurant ? (
        <div style={{ order: sectionOrder('services') }}>
          {tableMode ? (
            <>
              {op.booking_open === false
                ? <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6"><AvisoReservasFechadas op={op} lang={lang} /></div>
                : <RestaurantOrderSection slug={slug} table={table} units={units} lang={lang} opCurrency={op.currency} currency={currency} />}
              <CallWaiterSection slug={slug} table={table} lang={lang} />
            </>
          ) : (
            <>
              <RestaurantMenuSection units={units} lang={lang} opCurrency={op.currency} currency={currency} slug={slug} />
              {op.booking_open === false ? (
                <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6"><AvisoReservasFechadas op={op} lang={lang} /></div>
              ) : (
                <RestaurantReservationSection
                  slug={slug} lang={lang} units={units} opCurrency={op.currency} currency={currency}
                />
              )}
            </>
          )}
        </div>
      ) : (
      <div className="max-w-5xl mx-auto px-4 sm:px-6" style={{ order: sectionOrder('services') }}>

        {units.length > 0 && (
          <section id="servicos" className="py-12 sm:py-16">
            <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
              <div>
                <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-1">
                  {lang === 'en' ? 'What we offer' : 'O que oferecemos'}
                </p>
                <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900">
                  {lang === 'en' ? 'Our Services' : 'Os nossos serviços'}
                </h2>
              </div>
              <div className="flex items-center gap-1 bg-n-100 rounded-full p-1">
                <button onClick={() => setCur('EUR')}
                  className={`text-xs font-body font-bold px-4 py-1.5 rounded-full transition-colors ${currency === 'EUR' ? 'bg-brand-700 text-white' : 'text-n-500'}`}>EUR</button>
                <button onClick={() => setCur('CVE')}
                  className={`text-xs font-body font-bold px-4 py-1.5 rounded-full transition-colors ${currency === 'CVE' ? 'bg-brand-700 text-white' : 'text-n-500'}`}>CVE</button>
              </div>
            </div>

            {/* Filtros */}
            <div className="flex flex-wrap items-center gap-2 mb-6">
              <span className="flex items-center gap-1.5 text-xs font-body font-bold text-n-400 uppercase tracking-wide mr-1">
                <Filter size={13} strokeWidth={1.75} />
                {lang === 'en' ? 'Filter' : 'Filtrar'}
              </span>
              {unitCategories.length > 1 && (
                <div className="flex items-center gap-1 bg-n-100 rounded-full p-1 flex-wrap">
                  <button onClick={() => setCategoryFilter('all')}
                    className={`text-xs font-body font-semibold px-3 py-1.5 rounded-full transition-colors ${categoryFilter === 'all' ? 'bg-brand-700 text-white' : 'text-n-500'}`}>
                    {lang === 'en' ? 'All' : 'Todas'}
                  </button>
                  {unitCategories.map(c => (
                    <button key={c} onClick={() => setCategoryFilter(c)}
                      className={`text-xs font-body font-semibold px-3 py-1.5 rounded-full transition-colors ${categoryFilter === c ? 'bg-brand-700 text-white' : 'text-n-500'}`}>
                      {formatUnitType(c)}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-1 bg-n-100 rounded-full p-1 flex-wrap">
                <button onClick={() => setPriceFilter('all')}
                  className={`text-xs font-body font-semibold px-3 py-1.5 rounded-full transition-colors ${priceFilter === 'all' ? 'bg-brand-700 text-white' : 'text-n-500'}`}>
                  {lang === 'en' ? 'Any price' : 'Qualquer preço'}
                </button>
                {PRICE_RANGES.map(r => (
                  <button key={r.id} onClick={() => setPriceFilter(r.id)}
                    className={`text-xs font-body font-semibold px-3 py-1.5 rounded-full transition-colors ${priceFilter === r.id ? 'bg-brand-700 text-white' : 'text-n-500'}`}>
                    {lang === 'en' ? r.en : r.pt}
                  </button>
                ))}
              </div>
              {hasDuration && (
                <div className="flex items-center gap-1 bg-n-100 rounded-full p-1 flex-wrap">
                  <button onClick={() => setDurationFilter('all')}
                    className={`text-xs font-body font-semibold px-3 py-1.5 rounded-full transition-colors ${durationFilter === 'all' ? 'bg-brand-700 text-white' : 'text-n-500'}`}>
                    {lang === 'en' ? 'Any duration' : 'Qualquer duração'}
                  </button>
                  {DURATION_RANGES.map(r => (
                    <button key={r.id} onClick={() => setDurationFilter(r.id)}
                      className={`text-xs font-body font-semibold px-3 py-1.5 rounded-full transition-colors ${durationFilter === r.id ? 'bg-brand-700 text-white' : 'text-n-500'}`}>
                      {lang === 'en' ? r.en : r.pt}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {filteredUnits.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
                {filteredUnits.map(unit => (
                  <ServiceCard key={unit.id} unit={unit} slug={slug} currency={currency} lang={lang} opCurrency={op.currency} isPopular={!!popularUnitId && unit.id === popularUnitId} />
                ))}
              </div>
            ) : (
              <div className="text-center py-12 text-n-400 font-body text-sm">
                {lang === 'en' ? 'No services match these filters.' : 'Nenhum serviço corresponde a estes filtros.'}
              </div>
            )}
          </section>
        )}
      </div>
      )}

      {/* ── Sobre Nós ── */}
      <section id="sobre" className="bg-n-50 border-t border-n-100" style={{ order: sectionOrder('about') }}>
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
            {op.logo_url && (
              <div className="rounded-2xl overflow-hidden bg-white flex items-center justify-center p-8 border border-n-200">
                <img src={op.logo_url} alt={op.name} className="max-h-48 object-contain" />
              </div>
            )}
            <div className={op.logo_url ? '' : 'lg:col-span-2'}>
              <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-2">
                {lang === 'en' ? 'About us' : 'Sobre nós'}
              </p>
              <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-4">{op.business_name || op.name}</h2>
              {op.description && (
                <p className="font-body text-n-600 leading-relaxed text-base mb-6">{op.description}</p>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { icon: <MapPin size={18} strokeWidth={1.75} />, label: lang === 'en' ? 'Location' : 'Localização', value: op.address?.split(',')[0] || 'Ilha do Sal' },
                  linguasOperador.length > 0 && { icon: <Globe size={18} strokeWidth={1.75} />, label: lang === 'en' ? 'Languages' : 'Idiomas', value: linguasOperador.join(' · ') },
                  { icon: <Award size={18} strokeWidth={1.75} />, label: lang === 'en' ? 'Type' : 'Tipo', value: tipoOperador(op.operator_type, lang) || (lang === 'en' ? 'Services' : 'Serviços') },
                  { icon: <Star size={18} strokeWidth={1.75} />, label: lang === 'en' ? 'Rating' : 'Avaliação', value: avgRating > 0 ? `${avgRating.toFixed(1)}/5` : (lang === 'en' ? 'New' : 'Novo') },
                ].filter(Boolean).map((item, i) => (
                  <div key={i} className="bg-white border border-n-200 rounded-xl p-3 text-center">
                    <div className="w-8 h-8 rounded-full bg-brand-50 flex items-center justify-center mx-auto mb-2 text-brand-700">
                      {item.icon}
                    </div>
                    <p className="text-xs font-body text-n-400 mb-0.5">{item.label}</p>
                    <p className="text-xs font-body font-bold text-n-800">{item.value}</p>
                  </div>
                ))}
              </div>
              {op.phone && (
                <div className="flex flex-wrap gap-3 mt-5">
                  <a href={`tel:${op.phone}`} className="flex items-center gap-2 border border-n-300 text-n-700 text-sm font-body font-medium px-4 py-2 rounded-full hover:border-brand-700 hover:text-brand-700 transition-colors">
                    <Phone size={14} strokeWidth={1.75} /> {op.phone}
                  </a>
                  {op.email && (
                    <a href={`mailto:${op.email}`} className="flex items-center gap-2 border border-n-300 text-n-700 text-sm font-body font-medium px-4 py-2 rounded-full hover:border-brand-700 hover:text-brand-700 transition-colors">
                      <Mail size={14} strokeWidth={1.75} /> {op.email}
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
      {/* ── Experience Timeline ── */}
      <div style={{ order: sectionOrder('timeline') }}>
        <ExperienceTimelineSection op={op} units={units} lang={lang} />
      </div>
      <div className="max-w-5xl mx-auto px-4 sm:px-6" style={{ order: sectionOrder('gallery') }}>

        {/* ── Galeria ── */}
        {galleryImgs.length > 0 && (
          <section id="galeria" className="py-12 sm:py-16">
            <div className="flex items-end justify-between mb-6 gap-4">
              <div>
                <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-2">
                  {lang === 'en' ? 'Gallery' : 'Galeria'}
                </p>
                <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900">
                  {lang === 'en' ? 'Photo Gallery' : 'Galeria de fotos'}
                </h2>
              </div>
              {galleryImgs.length > 1 && (
                <button onClick={() => setLbIdx(0)}
                  className="flex items-center gap-2 text-sm font-body font-semibold text-brand-700 hover:text-brand-500 transition-colors flex-shrink-0">
                  {lang === 'en' ? `View all ${galleryImgs.length} photos` : `Ver todas (${galleryImgs.length})`}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {galleryImgs.slice(0, 5).map((src, i) => (
                <div key={i}
                  className={`overflow-hidden rounded-xl cursor-pointer group relative ${i === 0 ? 'col-span-2 row-span-2' : ''}`}
                  style={{ height: i === 0 ? 340 : 163 }}
                  onClick={() => setLbIdx(i)}>
                  <img src={src} alt={`Foto ${i + 1}`} className="w-full h-full object-cover" />
                  <div className="absolute inset-0 bg-brand-900/0 group-hover:bg-brand-900/25 transition-colors duration-300" />
                  {i === 4 && galleryImgs.length > 5 && (
                    <div className="absolute inset-0 bg-brand-900/55 flex items-center justify-center">
                      <div className="text-center">
                        <p className="font-display font-extrabold text-white text-2xl">+{galleryImgs.length - 5}</p>
                        <p className="text-white/80 text-xs font-body">{lang === 'en' ? 'photos' : 'fotos'}</p>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6" style={{ order: sectionOrder('reviews') }}>
        {/* ── Avaliações ── */}
        {reviews.length > 0 && (
          <section id="avaliacoes" className="py-12 sm:py-16 border-t border-n-100">
            <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-2">
              {lang === 'en' ? 'Customer reviews' : 'Clientes'}
            </p>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-8">
              {lang === 'en' ? 'What visitors say' : 'O que dizem os clientes'}
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 mb-8">
              <div className="bg-n-50 rounded-2xl p-6 border border-n-200">
                <div className="text-center mb-5">
                  <p className="font-display font-extrabold text-5xl text-n-900">{avgRating.toFixed(1)}</p>
                  <StarRating rating={avgRating} size={18} />
                  <p className="text-sm font-body text-n-400 mt-1">{rotuloAvaliacoes(reviews.length, lang)}</p>
                </div>
                <div className="space-y-2">
                  {ratingBreakdown.map(({ r, count, pct }) => (
                    <button key={r} onClick={() => setReviewFilter(reviewFilter === r ? null : r)}
                      className={`flex items-center gap-2 w-full rounded-lg px-1.5 py-0.5 transition-colors ${reviewFilter === r ? 'bg-brand-100' : 'hover:bg-n-100'}`}>
                      <span className="text-xs font-body font-semibold text-n-600 w-3">{r}</span>
                      <Star size={11} strokeWidth={1.75} className="text-sand-400 fill-sand-400 flex-shrink-0" />
                      <div className="flex-1 bg-n-200 rounded-full h-1.5">
                        <div className="bg-sand-400 h-full rounded-full transition-[width]" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs text-n-400 font-body w-4 text-right">{count}</span>
                    </button>
                  ))}
                </div>
                {reviewFilter && (
                  <button onClick={() => setReviewFilter(null)}
                    className="mt-3 text-xs font-body font-semibold text-brand-700 hover:underline">
                    {lang === 'en' ? 'Clear filter' : 'Limpar filtro'}
                  </button>
                )}
              </div>
              <div className="lg:col-span-2 space-y-4">
                {visibleReviews.length === 0 && (
                  <div className="text-center py-10 text-n-400 font-body text-sm">
                    {lang === 'en' ? 'No reviews with this rating.' : 'Sem avaliações com esta classificação.'}
                  </div>
                )}
                {visibleReviews.map((r, i) => (
                  <div key={i} className="bg-white border border-n-200 rounded-xl p-5 shadow-sm">
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-brand-100 flex items-center justify-center font-display font-bold text-brand-700 text-sm flex-shrink-0">
                          {(r.author_name || 'C').charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="font-body font-semibold text-n-900 text-sm">{r.author_name || (lang === 'en' ? 'Guest' : 'Cliente')}</p>
                            <span className="flex items-center gap-0.5 bg-brand-50 text-brand-700 text-[10px] font-body font-bold px-1.5 py-0.5 rounded-full">
                              <Check size={9} strokeWidth={2.5} />
                              {lang === 'en' ? 'Verified' : 'Verificado'}
                            </span>
                          </div>
                          <p className="text-xs font-body text-n-400">
                            {dataAvaliacao(r.created_at, lang)}
                            {r.unit_name && ` · ${r.unit_name}`}
                          </p>
                        </div>
                      </div>
                      <StarRating rating={r.rating} size={12} />
                    </div>
                    {r.comment && (
                      <p className="text-sm font-body text-n-600 leading-relaxed">{r.comment}</p>
                    )}
                    {r.reply_text && (
                      <div className="mt-3 bg-brand-50 border border-brand-100 rounded-xl px-4 py-3">
                        <p className="text-xs font-body font-bold text-brand-700 mb-1">{op.name}</p>
                        <p className="text-xs font-body text-n-600">{r.reply_text}</p>
                      </div>
                    )}
                  </div>
                ))}
                {!reviewsExpanded && filteredReviews.length > 4 && (
                  <button onClick={() => setReviewsExpanded(true)}
                    className="w-full flex items-center justify-center gap-1.5 border border-n-200 text-n-600 text-sm font-body font-semibold py-2.5 rounded-lg hover:border-brand-700 hover:text-brand-700 transition-colors">
                    {lang === 'en' ? 'Show more' : 'Ver mais'}
                    <ChevronDown size={16} strokeWidth={1.75} />
                  </button>
                )}
                {reviewsExpanded && filteredReviews.length > 4 && (
                  <button onClick={() => setReviewsExpanded(false)}
                    className="w-full flex items-center justify-center gap-1.5 border border-n-200 text-n-600 text-sm font-body font-semibold py-2.5 rounded-lg hover:border-brand-700 hover:text-brand-700 transition-colors">
                    {lang === 'en' ? 'Show less' : 'Ver menos'}
                    <ChevronUp size={16} strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

      </div>

      {/* ── Tour Comparison (compara metadados de tour -- duração/dificuldade/idiomas --
           que uma mesa nunca tem; sem sentido para restaurante) ── */}
      {!isRestaurant && (
      <div style={{ order: sectionOrder('comparison') }}>
        <TourComparisonSection units={units} lang={lang} opCurrency={op.currency} />
      </div>
      )}

      {/* ── Live Availability (restaurante: substituído pelo formulário de reserva acima) ── */}
      {!isRestaurant && (
      <div style={{ order: sectionOrder('availability') }}>
        <LiveAvailabilitySection
          slug={slug} units={units} lang={lang}
          opType={op.operator_type} currency={currency} opCurrency={op.currency}
        />
      </div>
      )}

      <div className="max-w-5xl mx-auto px-4 sm:px-6" style={{ order: sectionOrder('contact') }}>

        {/* ── Localização + Contacto ── */}
        <section id="contacto" className="py-12 sm:py-16">
          <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-2">
            {lang === 'en' ? 'Get in touch' : 'Entre em contacto'}
          </p>
          <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-4">
            {lang === 'en' ? 'Location & Contact' : 'Localização & Contacto'}
          </h2>
          <p className="font-body text-n-500 leading-relaxed mb-6 max-w-xl">
            {lang === 'en' ? 'Have questions? We respond within 24 hours.' : 'Tem dúvidas? Respondemos em 24 horas.'}
          </p>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
            <div>
              {op.address && (
                <>
                  <div className="rounded-2xl overflow-hidden border border-n-200 shadow-sm mb-3">
                    <iframe
                      title="Mapa"
                      width="100%"
                      height="280"
                      style={{ border: 0, display: 'block' }}
                      loading="lazy"
                      referrerPolicy="no-referrer-when-downgrade"
                      src={`https://maps.google.com/maps?q=${encodeURIComponent((op.business_name || op.name) + ' ' + op.address + ' Cabo Verde')}&output=embed&z=15`}
                    />
                  </div>
                  <div className="flex items-center gap-2 mb-6">
                    <MapPin size={14} strokeWidth={1.75} className="text-n-400 flex-shrink-0" />
                    <span className="text-sm font-body text-n-600">{op.address}</span>
                    <a
                      href={`https://www.google.com/maps/search/${encodeURIComponent((op.business_name || op.name) + ' ' + op.address + ' Cabo Verde')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-auto flex items-center gap-1 text-xs font-body font-semibold text-brand-700 hover:text-brand-500 transition-colors flex-shrink-0"
                    >
                      <ExternalLink size={12} strokeWidth={1.75} />
                      {lang === 'en' ? 'Open in Google Maps' : 'Abrir no Google Maps'}
                    </a>
                  </div>
                </>
              )}
              <div className="space-y-3">
                {op.phone && <div className="flex items-center gap-3 text-sm font-body text-n-600"><Phone size={16} strokeWidth={1.75} className="text-brand-400" />{op.phone}</div>}
                {op.email && <div className="flex items-center gap-3 text-sm font-body text-n-600"><Mail size={16} strokeWidth={1.75} className="text-brand-400" />{op.email}</div>}
              </div>
              <div className="flex items-center gap-3 mt-6 flex-wrap">
                {typeof navigator !== 'undefined' && navigator.share && (
                  <button onClick={() => navigator.share({ title: op.business_name || op.name, url: window.location.href })}
                    className="flex items-center gap-1.5 border border-n-300 text-n-600 text-xs font-body font-semibold px-4 py-2 rounded-full hover:border-brand-700 hover:text-brand-700 transition-colors">
                    <Share2 size={12} strokeWidth={1.75} />
                    {lang === 'en' ? 'Share' : 'Partilhar'}
                  </button>
                )}
                <button onClick={copyLink}
                  className="flex items-center gap-1.5 border border-n-300 text-n-600 text-xs font-body font-semibold px-4 py-2 rounded-full hover:border-brand-700 hover:text-brand-700 transition-colors">
                  {copied ? <Check size={12} strokeWidth={2} /> : <Copy size={12} strokeWidth={1.75} />}
                  {copied ? (lang === 'en' ? 'Copied!' : 'Copiado!') : (lang === 'en' ? 'Copy link' : 'Copiar link')}
                </button>
                {whatsappUrl && (
                  <a href={whatsappUrl} target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-1.5 bg-[#25D366] text-white text-xs font-body font-semibold px-4 py-2 rounded-full hover:opacity-90 transition-opacity">
                    <MessageCircle size={12} strokeWidth={1.75} />WhatsApp
                  </a>
                )}
                {qrUrl && (
                  <button onClick={() => setShowQr(o => !o)}
                    className="flex items-center gap-1.5 border border-n-300 text-n-600 text-xs font-body font-semibold px-4 py-2 rounded-full hover:border-brand-700 hover:text-brand-700 transition-colors">
                    <Share2 size={12} strokeWidth={1.75} />QR Code
                  </button>
                )}
              </div>
              {showQr && qrUrl && (
                <div className="mt-4 flex flex-col items-start gap-2">
                  <img src={qrUrl} alt="QR Code" className="w-32 h-32 rounded-xl border border-n-200 shadow-sm" />
                  <p className="text-xs font-body text-n-400">{lang === 'en' ? 'Scan to open this page' : 'Scannear para abrir esta página'}</p>
                  <a href={qrUrl} download={`qr-${slug}.png`}
                    className="text-xs font-body font-semibold text-brand-700 hover:text-brand-500 transition-colors">
                    {lang === 'en' ? 'Download QR Code' : 'Descarregar QR Code'}
                  </a>
                </div>
              )}
            </div>
            <div className="bg-n-50 rounded-2xl p-6 border border-n-200">
              {contactSent ? (
                <div className="text-center py-8">
                  <div className="w-12 h-12 bg-success-light rounded-full flex items-center justify-center mx-auto mb-3">
                    <Check size={22} strokeWidth={2} className="text-success" />
                  </div>
                  <h3 className="font-display font-bold text-n-900 mb-2">{lang === 'en' ? 'Message sent!' : 'Mensagem enviada!'}</h3>
                  <p className="text-sm font-body text-n-500">{lang === 'en' ? "We'll get back to you shortly." : 'Entraremos em contacto brevemente.'}</p>
                </div>
              ) : (
                <form onSubmit={sendContact} className="space-y-3">
                  <div>
                    <label className="text-xs font-body font-semibold text-n-600 mb-1 block">{lang === 'en' ? 'Name' : 'Nome'}</label>
                    <input value={contactForm.name} onChange={e => setContactForm(f => ({ ...f, name: e.target.value }))}
                      className="w-full border border-n-300 rounded-xl px-4 py-3 font-body text-sm focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10 bg-white" />
                  </div>
                  <div>
                    <label className="text-xs font-body font-semibold text-n-600 mb-1 block">Email *</label>
                    <input required type="email" value={contactForm.email} onChange={e => setContactForm(f => ({ ...f, email: e.target.value }))}
                      className="w-full border border-n-300 rounded-xl px-4 py-3 font-body text-sm focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10 bg-white" />
                  </div>
                  <div>
                    <label className="text-xs font-body font-semibold text-n-600 mb-1 block">
                      {lang === 'en' ? 'Message' : 'Mensagem'} *
                    </label>
                    <textarea required rows={4} maxLength={5000} value={contactForm.message} onChange={e => setContactForm(f => ({ ...f, message: e.target.value }))}
                      className="w-full border border-n-300 rounded-xl px-4 py-3 font-body text-sm resize-none focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10 bg-white" />
                  </div>
                  {contactError && (
                    <p role="alert" className="text-xs font-body font-semibold text-red-700 bg-red-50 rounded-lg px-3 py-2">{contactError}</p>
                  )}
                  <button type="submit" disabled={contactSending}
                    className="w-full bg-brand-700 text-white font-body font-semibold py-3 rounded-xl flex items-center justify-center gap-2 hover:bg-brand-500 transition-colors disabled:opacity-60">
                    <Send size={14} strokeWidth={1.75} />
                    {lang === 'en' ? 'Send message' : 'Enviar mensagem'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </section>
      </div>

      <div className="max-w-5xl mx-auto px-4 sm:px-6" style={{ order: sectionOrder('faq') }}>
        {/* ── FAQ ── */}
        <section className="py-12 sm:py-16 border-t border-n-100">
          <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-2">FAQ</p>
          <h2 className="font-display font-bold text-2xl sm:text-3xl text-n-900 mb-6">
            {lang === 'en' ? 'Frequently Asked Questions' : 'Perguntas frequentes'}
          </h2>
          <div className="space-y-3 max-w-2xl">
            {FAQ_ITEMS.map((item, i) => (
              <div key={i} className="border border-n-200 rounded-xl overflow-hidden">
                <button onClick={() => setFaqOpen(faqOpen === i ? null : i)}
                  className="w-full flex items-center justify-between px-5 py-4 text-left hover:bg-n-50 transition-colors">
                  <span className="font-body font-semibold text-n-800 text-sm">{item.q}</span>
                  {faqOpen === i ? <ChevronUp size={16} strokeWidth={2} className="text-n-400 flex-shrink-0" /> : <ChevronDown size={16} strokeWidth={2} className="text-n-400 flex-shrink-0" />}
                </button>
                {faqOpen === i && (
                  <div className="px-5 pb-4 text-sm font-body text-n-500 leading-relaxed border-t border-n-100 pt-3">
                    {item.a}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* ── Partners ── */}
      <div style={{ order: sectionOrder('partners') }}>
        <PartnersSection op={op} lang={lang} />
      </div>
      {/* ── Video Testimonials ── */}
      <div style={{ order: sectionOrder('video_testimonials') }}>
        <VideoTestimonialsSection op={op} lang={lang} />
      </div>
      {/* ── Google Reviews ── */}
      <div style={{ order: sectionOrder('google_reviews') }}>
        <GoogleReviewsSection op={op} lang={lang} />
      </div>
      {/* ── Instagram ── */}
      <div style={{ order: sectionOrder('instagram') }}>
        <InstagramSection op={op} lang={lang} />
      </div>

      </div>
      {/* ── Special Offer (fixo, fora da zona reordenável) ── */}
      <SpecialOfferSection lang={lang} goBook={goBook} horasCancelamento={op.free_cancellation_hours} />

      {/* ── Footer ── */}
      {isWidget ? (
        <div className="text-center py-3 text-[11px] font-body text-n-400 border-t border-n-100">
          {lang === 'en' ? 'Powered by' : 'Tecnologia'}{' '}
          <a href="https://saldesk.cv" target="_blank" rel="noopener noreferrer" className="font-semibold text-n-500 hover:text-brand-600 transition-colors">SalDesk</a>
        </div>
      ) : (
      <footer className="bg-brand-900 text-white/70 mt-16">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 mb-8">
            <div className="sm:col-span-2 lg:col-span-1">
              {op.logo_url ? (
                <img src={op.logo_url} alt={op.name} className="h-8 object-contain mb-3 brightness-0 invert" />
              ) : (
                <Logo size="sm" white />
              )}
              <p className="text-sm font-body leading-relaxed mb-3 text-white/55">
                {op.description ? op.description.slice(0, 120) + (op.description.length > 120 ? '...' : '') : `${op.name} — Ilha do Sal, Cabo Verde`}
              </p>
              {avgRating > 0 && (
                <div className="flex items-center gap-2">
                  <StarRating rating={avgRating} size={12} />
                  <span className="text-xs text-white/50">{avgRating.toFixed(1)} ({reviews.length})</span>
                </div>
              )}
              {isVerified && (
                <div className="flex flex-wrap gap-2 mt-3">
                  <span className="flex items-center gap-1 text-xs font-body text-white/60 border border-white/15 px-2.5 py-1 rounded-full">
                    <Shield size={10} strokeWidth={2} />
                    {lang === 'en' ? 'Verified' : 'Verificado'}
                  </span>
                </div>
              )}
              {(footerSocial.instagram || footerSocial.facebook) && (
                <div className="flex flex-wrap gap-2 mt-3">
                  {footerSocial.instagram && (
                    <a href={footerSocial.instagram} target="_blank" rel="noopener noreferrer"
                      className="flex items-center gap-1 text-xs font-body text-white/50 hover:text-white border border-white/15 px-2.5 py-1 rounded-full transition-colors">
                      Instagram
                      <ExternalLink size={10} strokeWidth={2} />
                    </a>
                  )}
                  {footerSocial.facebook && (
                    <a href={footerSocial.facebook} target="_blank" rel="noopener noreferrer"
                      className="flex items-center gap-1 text-xs font-body text-white/50 hover:text-white border border-white/15 px-2.5 py-1 rounded-full transition-colors">
                      Facebook
                      <ExternalLink size={10} strokeWidth={2} />
                    </a>
                  )}
                </div>
              )}
            </div>
            <div>
              <h4 className="font-display font-bold text-sm text-white mb-3">
                {lang === 'en' ? 'Navigation' : 'Navegação'}
              </h4>
              <ul className="space-y-2">
                {navLinks.map(l => (
                  <li key={l.id}>
                    <button onClick={() => scrollTo(l.id)}
                      className="text-sm font-body text-white/50 hover:text-white transition-colors">
                      {lang === 'pt' ? l.pt : l.en}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="font-display font-bold text-sm text-white mb-3">
                {lang === 'en' ? 'Contact' : 'Contacto'}
              </h4>
              <div className="space-y-2">
                {op.address && <p className="text-sm font-body text-white/50 flex items-start gap-1.5"><MapPin size={13} strokeWidth={1.75} className="flex-shrink-0 mt-0.5" />{op.address}</p>}
                {op.phone   && <p className="text-sm font-body text-white/50 flex items-center gap-1.5"><Phone size={13} strokeWidth={1.75} />{op.phone}</p>}
                {op.email   && <p className="text-sm font-body text-white/50 flex items-center gap-1.5"><Mail size={13} strokeWidth={1.75} />{op.email}</p>}
              </div>
            </div>
            <div>
              <h4 className="font-display font-bold text-sm text-white mb-3">
                {lang === 'en' ? 'Book now' : 'Reservar'}
              </h4>
              <button onClick={goBook}
                className="w-full bg-sand-500 text-white font-body font-semibold text-sm py-3 rounded-xl hover:bg-sand-600 transition-colors flex items-center justify-center gap-2 mb-3">
                <Calendar size={14} strokeWidth={1.75} />
                {lang === 'en' ? 'Reserve a service' : 'Reservar um serviço'}
              </button>
              {whatsappUrl && (
                <a href={whatsappUrl} target="_blank" rel="noopener noreferrer"
                  className="w-full bg-[#25D366]/20 border border-[#25D366]/30 text-[#25D366] font-body font-semibold text-sm py-2.5 rounded-xl hover:bg-[#25D366]/30 transition-colors flex items-center justify-center gap-2">
                  <MessageCircle size={14} strokeWidth={1.75} />
                  WhatsApp
                </a>
              )}
            </div>
          </div>
          <div className="border-t border-white/10 pt-6 mb-6">
            <SiteComplianceFooter op={op} lang={lang} />
          </div>
          <div className="border-t border-white/10 pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs font-body">
            <p className="text-white/40">© 2026 {op.name} · Ilha do Sal, Cabo Verde</p>
            <p className="text-white/35">
              {lang === 'en' ? 'Powered by' : 'Plataforma'}{' '}
              <a href="https://saldesk.cv" className="text-white/55 hover:text-white transition-colors font-semibold">SalDesk</a>
              {' '}&middot;{' '}
              <a href="https://wandr.cv" className="text-white/55 hover:text-white transition-colors font-semibold">Tecnologia by WANDR Travel Technology</a>
            </p>
          </div>
        </div>
      </footer>
      )}

      {/* ── Bottom CTA bar (mobile) ── */}
      {units.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-n-200 px-4 py-3 flex gap-3 z-30 sm:hidden shadow-lg">
          <button onClick={goBook}
            className="flex-1 bg-brand-700 text-white font-body font-semibold py-3 rounded-xl flex items-center justify-center gap-2 hover:bg-brand-500 transition-colors text-sm">
            <Calendar size={16} strokeWidth={1.75} />
            {lang === 'en' ? 'Book Now' : 'Reservar agora'}
          </button>
          {whatsappUrl && (
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer"
              className="bg-[#25D366] text-white font-body font-semibold py-3 px-4 rounded-xl flex items-center justify-center">
              <MessageCircle size={18} strokeWidth={1.75} />
            </a>
          )}
        </div>
      )}

      {/* ── WhatsApp FAB ── */}
      {whatsappUrl && (
        <a href={whatsappUrl} target="_blank" rel="noopener noreferrer"
          className="fixed bottom-20 sm:bottom-6 right-4 z-30 rounded-full bg-[#25D366] flex items-center justify-center shadow-xl hover:bg-[#1EBE5B] transition-colors"
          style={{ width: 52, height: 52 }}>
          <MessageCircle size={22} strokeWidth={1.75} className="text-white relative z-10" />
        </a>
      )}

      {/* ── Chat widget ── */}
      <ChatWidget slug={slug} opName={op.name} lang={lang} />

      {/* ── Lightbox ── */}
      {lbIdx !== null && (
        <Lightbox
          images={galleryImgs}
          idx={lbIdx}
          onClose={() => setLbIdx(null)}
          onMove={d => setLbIdx(i => (i + d + galleryImgs.length) % galleryImgs.length)}
        />
      )}
    </div>
  );
}
