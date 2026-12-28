import { escalaoDoGrupo } from '../utils/precosUnidade';
import initialLang from '../utils/initialLang';
import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  MapPin, Phone, Star, ChevronLeft, ChevronRight, MessageCircle,
  Menu, X, Globe, Calendar, Users, Check, ArrowRight, Shield,
  ExternalLink, Copy, Share2,
  Heart, Compass, Car, Utensils, Clock, AlertCircle, RotateCcw,
  CreditCard, Building, Camera, ThumbsUp,
  ShoppingBag, User,
} from 'lucide-react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import Logo from '../components/shared/Logo';
/* Logos oficiais fornecidos pela SISP (Pacote de desenvolvimento 4.6,
   "g. Logo das marcas aceites") -- exigido pelo checklist de validacao de
   site da SISP ("logos das marcas aceites visiveis"). Nunca modificados/
   recortados, mostrados tal como fornecidos. */
import visaLogo from '../assets/payment-logos/visa.png';
import mastercardLogo from '../assets/payment-logos/mastercard.png';
import amexLogo from '../assets/payment-logos/amex.jpg';
import vinti4Logo from '../assets/payment-logos/vinti4.png';
import { useIsWidget, useWidgetResize, alvoDoPagamento } from '../utils/widgetMode';
import { useBrandColor } from '../utils/brandPalette';
import {
  MENU_CATEGORY_LABELS, MENU_ALLERGEN_LABELS, MENU_DIET_LABELS, RestaurantReservationSection,
} from '../components/restaurant/RestaurantReservationWidget';
import SiteComplianceFooter from '../components/shared/SiteComplianceFooter';
import { textoPoliticaCancelamento } from '../utils/politicaCancelamento';
import { jsonLdExperiencia } from '../utils/dadosEstruturados';
import { dentroDeCaboVerde } from '../utils/coordenadas';
import { textoAdultos, textoCriancas } from '../utils/pessoas';
import useTopoColante from '../hooks/useTopoColante';
import { seccoesActividade, factosActividade, comodidadeNaLingua, nomeLingua } from '../utils/paginaActividade';
import { opcoesValidas, opcaoMaisBarata } from '../utils/opcoesActividade';
import GaleriaActividade, { Lightbox } from '../components/servico/GaleriaActividade';
import CabecalhoActividade from '../components/servico/CabecalhoActividade';
import FactosActividade from '../components/servico/FactosActividade';
import MenuSeccoes from '../components/servico/MenuSeccoes';
import { useCotacaoEstadia, totalDaCotacao, valorAntesDoDesconto } from '../components/servico/cotacaoEstadia';
import AvisoCotacaoEstadia from '../components/servico/AvisoCotacaoEstadia';
import { EUR_CVE } from '../utils/cambio';
import { erroDoServidor } from '../utils/mensagemErro';
import AvisoReservasFechadas from '../components/servico/AvisoReservasFechadas';
import SeccoesActividade from '../components/servico/SeccoesActividade';
import ReservaActividade, { textoDaLinha } from '../components/servico/ReservaActividade';
import { oQueEscolherDeNovo } from '../hooks/useRecolhaReserva';
import BarraReservaMovel, { irParaReserva } from '../components/servico/BarraReservaMovel';
import { diaSemanaCaboVerde } from '../utils/hojeCaboVerde';

/* Icone numerado para as paragens do itinerario -- SVG inline (nunca
   bitmap), substitui o icone PNG por defeito do Leaflet (que nem sequer
   resolve bem com bundlers Vite). */
/* Ponto de encontro de uma actividade: texto (meta.meeting_point) e coordenadas (units.lat/lng) */
function pontoEncontroDe(unit, meta) {
  const texto = typeof meta?.meeting_point === 'string' ? meta.meeting_point.trim() : '';
  const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
  const la = num(unit?.lat);
  const ln = num(unit?.lng);
  return { texto, la, ln, temPonto: dentroDeCaboVerde(la, ln) };
}

/* Marcador do ponto de encontro (gota, cor da marca SalDesk) */
const pontoEncontroIcon = L.divIcon({
  className: '',
  html: '<div style="background:#0D5470;width:24px;height:24px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35)"></div>',
  iconSize: [24, 24],
  /* quadrado rodado 45 graus: a ponta fica a 12 + 12*raiz(2) = 29 px do topo */
  iconAnchor: [12, 29],
});

function stopDivIcon(n) {
  return L.divIcon({
    className: '',
    html: `<div style="background:#0D5470;color:#fff;width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-family:sans-serif;font-weight:700;font-size:12px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35)">${n}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

const REVIEWS_VOTED_KEY = 'sd-reviews-voted';
function hasVotedReview(id) {
  try { return JSON.parse(localStorage.getItem(REVIEWS_VOTED_KEY) || '[]').includes(id); } catch { return false; }
}
function markReviewVoted(id) {
  try {
    const voted = JSON.parse(localStorage.getItem(REVIEWS_VOTED_KEY) || '[]');
    if (!voted.includes(id)) localStorage.setItem(REVIEWS_VOTED_KEY, JSON.stringify([...voted, id]));
  } catch {}
}

const API     = import.meta.env.VITE_API_URL || 'http://localhost:3001/api/v1';
/* Cambio fixo confirmado no backend (sispService.js's CVE_PER_EUR): utils/cambio.js */

const FALLBACK_IMGS = [
  'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1200&q=80',
  'https://images.unsplash.com/photo-1519046904884-53103b34b206?w=1200&q=80',
  'https://images.unsplash.com/photo-1506929562872-bb421503ef21?w=1200&q=80',
  'https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?w=800&q=75',
];

/* Aeroporto so entra na lista se a ilha do operador tiver um -- Santo Antao
   e Brava nao tem aeroporto comercial (ver database/053_islands_expand.sql). */
function buildLocs(lang, airportCode) {
  const base = lang === 'en'
    ? ['Hotel / Accommodation', 'Company office', 'Other address']
    : ['Hotel / Alojamento', 'Escritório da empresa', 'Outro endereço'];
  if (!airportCode) return base;
  const airport = lang === 'en' ? `Airport (${airportCode})` : `Aeroporto (${airportCode})`;
  return [airport, ...base];
}
const CAR_EXTRAS = [
  { k:'insurance',    pt:'Seguro adicional',  en:'Additional insurance' },
  { k:'gps',          pt:'GPS incluído',       en:'GPS navigation' },
  { k:'baby_seat',    pt:'Cadeira de bebé',    en:'Baby / child seat' },
  { k:'extra_driver', pt:'Condutor adicional', en:'Additional driver' },
];

/* ── helpers ─────────────────────────────────────── */
const TODAY = () => new Date().toISOString().split('T')[0];
function nts(a, b) { return a && b && b > a ? Math.round((new Date(b) - new Date(a)) / 864e5) : 0; }
function dys(a, b) { return a && b && b > a ? Math.max(1, Math.ceil((new Date(b) - new Date(a)) / 864e5)) : 0; }

/* Descricao curta (so actividades, campo short_pt/short_en do TourForm) --
   opcional; sem ela a ficha fica exactamente como antes. */
function getUnitShortDescription(unit, lang) {
  const raw = unit?.description;
  if (!raw || !raw.startsWith('{')) return '';
  try {
    const meta = JSON.parse(raw);
    return ((lang === 'en' ? meta.short_en : meta.short_pt) || '').trim();
  } catch {
    return '';
  }
}

/* unit.description guarda metadados JSON (tour/quarto/viatura/mesa) — extrair o texto legível */
function getUnitDescription(unit, lang) {
  const raw = unit?.description;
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

/* Mesmos metadados JSON, devolvidos em bruto -- usado para comodidades,
   o que esta incluido e informacao importante, tudo configurado pelo
   operador no UnitForm. Nunca inventa conteudo: secoes ficam escondidas
   quando o operador nao configurou nada, em vez de mostrar um generico. */
function getUnitMeta(unit) {
  const raw = unit?.description;
  if (!raw?.startsWith('{')) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

/* Meta da pagina completa de actividade. Dois dados que a ficha antiga ja mostrava entram nas
   seccoes novas em vez de se perderem: a descricao em texto simples (fichas sem JSON) ou no campo
   generico `description` conta como descricao em portugues, e as comodidades escolhidas no
   TourForm (Equipamento incluido, Seguro, Transporte...) juntam-se ao "Incluido", em ingles
   na pagina EN (comodidadeNaLingua; as escritas pelo operador ficam como estao). */
function metaDaActividade(unit, meta, lang) {
  const raw = typeof unit?.description === 'string' ? unit.description.trim() : '';
  const generica = typeof meta.description === 'string' ? meta.description.trim() : '';
  const legado = raw && !raw.startsWith('{') ? raw : generica;
  const temDesc = [meta.desc_pt, meta.desc_en].some((d) => typeof d === 'string' && d.trim());
  let m = legado && !temDesc ? { ...meta, desc_pt: legado } : meta;
  const comodidades = Array.isArray(meta.amenities)
    ? meta.amenities.filter((a) => typeof a === 'string' && a.trim()).map((a) => comodidadeNaLingua(a, lang))
    : [];
  if (comodidades.length) {
    const itens = Array.isArray(m.included_items) ? m.included_items : [];
    const ja = new Set(itens.map((it) => String(typeof it === 'string' ? it : it?.label || '').trim().toLowerCase()));
    m = { ...m, included_items: [...itens, ...comodidades.filter((a) => !ja.has(a.trim().toLowerCase()))] };
  }
  return m;
}

/* Preco de tour privado/em grupo -- por escaloes de numero de pessoas
   (price_tiers) ou valor fixo unico (price_private). Espelha exactamente
   calcularPrecoPrivado() do backend (bookingHelpers.js) para o preview do
   cliente nunca divergir do que e realmente cobrado na submissao. */
function calcPrivatePrice(unitMeta, numPessoas) {
  const tier = escalaoDoGrupo(unitMeta.price_tiers, numPessoas);
  if (tier) return Number(tier.price) || 0;
  return Number(unitMeta.price_private) || 0;
}
function temPrecoPrivado(unitMeta) {
  return !!unitMeta.price_private || (Array.isArray(unitMeta.price_tiers) && unitMeta.price_tiers.length > 0);
}
/* "A partir de EUR X" -- usado quando o tour nao tem preco por pessoa
   (base_price), so privado/escaloes. Mesma prioridade do backend: o
   escalao mais barato tem prioridade sobre o preco privado fixo. */
function startingFromPrice(unitMeta) {
  const tiers = Array.isArray(unitMeta.price_tiers) ? unitMeta.price_tiers : [];
  const tierMin = tiers.length ? Math.min(...tiers.map(t => Number(t.price) || 0)) : null;
  return tierMin || (Number(unitMeta.price_private) || null);
}

function fmtPrice(price, priceUnit, opCurrency, viewCurrency, lang) {
  if (!price) return lang === 'en' ? 'On request' : 'Consultar';
  const labels = { night:lang==='en'?'/night':'/noite', day:lang==='en'?'/day':'/dia', hour:lang==='en'?'/hour':'/hora', session:lang==='en'?'/session':'/sessão', person:lang==='en'?'/person':'/pessoa' };
  const suffix = labels[priceUnit] || '';
  if (viewCurrency === 'CVE') {
    const cve = (opCurrency||'EUR') === 'CVE' ? price : price * EUR_CVE;
    return `${Math.round(cve).toLocaleString('pt-PT')} CVE${suffix}`;
  }
  const eur = (opCurrency||'EUR') === 'CVE' ? price / EUR_CVE : price;
  return `€${eur < 10 ? eur.toFixed(1) : Math.round(eur)}${suffix}`;
}

/* Valor exacto para a coluna de reserva e o resumo do modal: em EUR mostra os centimos
   quando existem (217,50 em PT, 217.50 em EN) e inteiros caso contrario; em CVE mantem
   inteiros (a SISP exige). So afecta a apresentacao, nao o valor enviado nem cobrado. */
function fmtExato(price, opCurrency, viewCurrency, lang) {
  if (!price || viewCurrency === 'CVE') return fmtPrice(price, null, opCurrency, viewCurrency, lang);
  const eur = (opCurrency||'EUR') === 'CVE' ? price / EUR_CVE : price;
  const centimos = Math.round(eur * 100);
  if (centimos % 100 === 0) return `€${centimos / 100}`;
  const texto = (centimos / 100).toFixed(2);
  return `€${lang === 'en' ? texto : texto.replace('.', ',')}`;
}

/* No ecra de pagamento (step 3 dos modais de reserva) o total tem de
   aparecer sempre tambem em CVE, independentemente do toggle EUR/CVE da
   pagina -- exigido pelo checklist de validacao de site da SISP ("preco
   expresso tambem em CVE"), nao so quando o visitante escolhe ver em CVE. */
function fmtTotalBoth(price, opCurrency, lang, exacto = false) {
  const principal = exacto ? fmtExato(price, opCurrency, 'EUR', lang) : fmtPrice(price, null, opCurrency, 'EUR', lang);
  if (!price) return principal;
  const cve = (opCurrency || 'EUR') === 'CVE' ? price : price * EUR_CVE;
  return `${principal} (≈ ${Math.round(cve).toLocaleString('pt-PT')} CVE)`;
}

function fmtRaw(price, opCurrency, viewCurrency) {
  if (!price) return 0;
  if (viewCurrency === 'CVE') return Math.round((opCurrency||'EUR') === 'CVE' ? price : price * EUR_CVE);
  return Math.round((opCurrency||'EUR') === 'CVE' ? price / EUR_CVE : price);
}

/* ── StarRating ──────────────────────────────────── */
function StarRating({ rating, size = 13 }) {
  return (
    <div className="flex gap-0.5">
      {Array.from({ length: 5 }, (_, i) => (
        <Star key={i} size={size} strokeWidth={1.75}
          className={i < Math.round(rating) ? 'text-sand-500 fill-sand-500' : 'text-n-200'} />
      ))}
    </div>
  );
}

/* Lightbox (visor de fotos) vive em components/servico/GaleriaActividade.jsx, partilhado com a
   galeria da pagina de actividade. */

/* ── Modal shell ─────────────────────────────────── */
const IN  = 'w-full border border-n-300 rounded-xl px-4 py-2.5 font-body text-sm focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/10 bg-white transition disabled:bg-n-50 disabled:text-n-500 disabled:cursor-not-allowed';
const LB  = 'block text-xs font-body font-semibold text-n-600 mb-1.5';
const SH  = 'font-display font-semibold text-n-900 text-sm mb-4';
const SEL = IN + ' appearance-none cursor-pointer';

function Cnt({ label, val, set, min=0, max=20 }) {
  return (
    <div>
      <label className={LB}>{label}</label>
      <div className="flex items-center gap-3">
        <button type="button" onClick={()=>set(Math.max(min,val-1))} className="w-9 h-9 rounded-full border border-n-300 flex items-center justify-center text-n-500 hover:border-brand-700 hover:text-brand-700 transition-colors select-none text-xl font-light leading-none">−</button>
        <span className="flex-1 text-center font-display font-bold text-n-900 text-lg tabular-nums">{val}</span>
        <button type="button" onClick={()=>set(Math.min(max,val+1))} className="w-9 h-9 rounded-full border border-n-300 flex items-center justify-center text-n-500 hover:border-brand-700 hover:text-brand-700 transition-colors select-none text-xl font-light leading-none">+</button>
      </div>
    </div>
  );
}

function GF({ d, set, lang, children, emailLocked }) {
  const u = k => e => set(p=>({...p,[k]:e.target.value}));
  return (
    <div className="space-y-3">
      <div><label className={LB}>{lang==='en'?'Full name':'Nome completo'} *</label><input className={IN} value={d.name||''} onChange={u('name')} required placeholder={lang==='en'?'John Smith':'João Silva'}/></div>
      <div>
        <label className={LB}>Email *</label>
        <input className={IN} type="email" value={d.email||''} onChange={u('email')} required disabled={emailLocked} placeholder="joao@email.com"/>
        {emailLocked && <p className="text-xs font-body text-n-400 mt-1">{lang==='en'?'Linked to your account':'Ligado à sua conta'}</p>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className={LB}>{lang==='en'?'Phone / WhatsApp':'Telefone / WhatsApp'}</label><input className={IN} type="tel" value={d.phone||''} onChange={u('phone')} placeholder="+351 9XX XXX XXX"/></div>
        <div><label className={LB}>{lang==='en'?'Country':'País de origem'}</label><input className={IN} value={d.country||''} onChange={u('country')} placeholder="Portugal"/></div>
      </div>
      {children}
    </div>
  );
}

function ST({ lines }) {
  return (
    <div className="bg-brand-50 border border-brand-100 rounded-xl p-4 space-y-2.5">
      {lines.map((l,i)=>(
        <div key={i} className="flex items-start justify-between gap-3">
          <span className="text-xs font-body text-n-500 leading-relaxed flex-shrink-0">{l.label}</span>
          <span className={`text-xs font-body text-right ${l.hi?'text-brand-700 text-sm font-bold':'text-n-800 font-semibold'}`}>{l.value}</span>
        </div>
      ))}
    </div>
  );
}

/* soNoLocal -- sem nada a cobrar (total 0), so o pagamento no local: PayPal e Vinti4 nunca
   cobram 0. metodos -- op.payment_methods do servidor: PayPal e Vinti4 so aparecem quando o
   operador os configurou em Definicoes > Pagamentos (antes apareciam sempre e a reserva falhava
   depois de prender o lugar). Pagar no local aparece sempre. */
function PO({ lang, v, set, soNoLocal = false, metodos }) {
  const todas = [
    { k:'paypal', l:lang==='en'?'International card (PayPal)':'Cartão internacional (PayPal)', logos:[visaLogo, mastercardLogo, amexLogo] },
    { k:'sisp',   l:lang==='en'?'Cape Verdean card (Vinti4)':'Cartão cabo-verdiano (Vinti4)',  logos:[vinti4Logo, mastercardLogo] },
    { k:'cash',   l:lang==='en'?'Pay on arrival':'Pagar presencialmente', s:lang==='en'?'Cash or card on site':'Dinheiro ou cartão no local' },
  ];
  const options = todas.filter(o => o.k === 'cash' || (!soNoLocal && !!metodos?.[o.k]));
  return (
    <div className="space-y-2.5">
      {options.map(o=>(
        <button key={o.k} type="button" onClick={()=>set(o.k)}
          className={`w-full text-left p-3.5 rounded-xl border-2 transition-colors ${v===o.k?'border-brand-700 bg-brand-50':'border-n-200 hover:border-n-300'}`}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className={`text-sm font-body font-semibold ${v===o.k?'text-brand-700':'text-n-800'}`}>{o.l}</p>
              {o.logos ? (
                <div className="flex items-center gap-2.5 mt-1.5">
                  {o.logos.map((src,i)=><img key={i} src={src} alt="" className="h-5 w-auto object-contain" />)}
                </div>
              ) : (
                <p className="text-xs font-body text-n-400 mt-0.5">{o.s}</p>
              )}
            </div>
            <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${v===o.k?'border-brand-700 bg-brand-700':'border-n-300'}`}>
              {v===o.k&&<div className="w-2 h-2 bg-white rounded-full"/>}
            </div>
          </div>
        </button>
      ))}
      {!soNoLocal&&(v==='paypal'||v==='sisp')&&<p className="text-xs font-body text-n-500">{lang==='en'?'We hold your place for 30 minutes while you pay.':'Guardamos o seu lugar durante 30 minutos enquanto paga.'}</p>}
    </div>
  );
}

/* Checkbox de aceitacao da politica de cancelamento antes de pagar --
   exigido pelo checklist de validacao de site da SISP. Mostra sempre o
   texto real (ou o aviso honesto de "ainda nao definida"), nunca so um
   link solto -- o cliente ve o texto exacto antes de aceitar. */
function CancelPolicyCheck({ op, lang, checked, onChange }) {
  const text = textoPoliticaCancelamento(op, lang)
    || (lang==='en'?'This operator has not yet defined a cancellation policy. Contact them directly before booking.':'Este operador ainda não definiu uma política de cancelamento. Contacte-o directamente antes de reservar.');
  return (
    <div className="space-y-2">
      <div className="max-h-28 overflow-y-auto text-xs font-body text-n-600 bg-n-50 border border-n-200 rounded-lg p-3 whitespace-pre-wrap">{text}</div>
      <label className="flex items-start gap-2 text-xs font-body text-n-700 cursor-pointer">
        <input type="checkbox" className="mt-0.5" checked={checked} onChange={e=>onChange(e.target.checked)} />
        <span>{lang==='en'?'I have read and accept the cancellation policy above.':'Li e aceito a política de cancelamento acima.'}</span>
      </label>
    </div>
  );
}

/* Recolha na reserva de uma actividade: revisao, ecra final e regresso a coluna */
const TEXTOS_RECOLHA = {
  pt: {
    local: 'Local de recolha',
    ponto: 'Ponto de encontro',
    comHora: (nome, hora) => (hora ? `${nome}, às ${hora}` : nome),
    escolherRecolha: 'Escolher o local de recolha',
    escolherData: 'Escolher outra data',
    escolherDataHora: 'Escolher outra data ou hora',
  },
  en: {
    local: 'Pickup point',
    ponto: 'Meeting point',
    comHora: (nome, hora) => (hora ? `${nome}, at ${hora}` : nome),
    escolherRecolha: 'Choose a pickup point',
    escolherData: 'Choose another date',
    escolherDataHora: 'Choose another date or time',
  },
};
const textosRecolha = (lang) => TEXTOS_RECOLHA[lang === 'en' ? 'en' : 'pt'];

/* recolha (opcional): { name, time } do local de recolha com que a reserva ficou gravada */
export function BS({ resId, lang, type, confirmed, recolha, onClose }) {
  const T = { hotel:{pt:'Quarto reservado!',en:'Room booked!'}, activity:{pt:'Tour reservado!',en:'Tour booked!'}, rentacar:{pt:'Viatura reservada!',en:'Vehicle reserved!'}, restaurant:{pt:'Mesa reservada!',en:'Table reserved!'} };
  const m = T[type]||T.activity;
  return (
    <div className="text-center py-8 px-4">
      <div className="w-16 h-16 rounded-full bg-green-50 flex items-center justify-center mx-auto mb-4">
        <Check size={28} strokeWidth={2.5} className="text-green-600"/>
      </div>
      <h3 className="font-display font-bold text-xl text-n-900 mb-3">{lang==='en'?m.en:m.pt}</h3>
      <p className="text-sm font-body text-n-500 leading-relaxed mb-6 max-w-xs mx-auto">
        {confirmed
          ? (lang==='en'?'Your booking is confirmed. You will receive an email with the details shortly.':'A sua reserva está confirmada. Receberá um email com os detalhes em breve.')
          : (lang==='en'?'You will receive a confirmation email shortly. The operator will confirm within 24h.':'Receberá um email de confirmação em breve. O operador confirmará a sua reserva em 24h.')}
      </p>
      {resId&&<div className="bg-n-50 border border-n-200 rounded-xl px-4 py-3 inline-block mb-6"><p className="text-xs text-n-400 font-body mb-1">{lang==='en'?'Booking reference':'Referência da reserva'}</p><p className="font-mono font-bold text-n-800 text-sm tracking-widest">{resId.slice(0,8).toUpperCase()}</p></div>}
      {recolha&&<div className="mb-6"><p className="text-xs text-n-500 font-body mb-1">{textosRecolha(lang).local}</p><p className="font-body font-semibold text-n-800 text-sm break-words">{textosRecolha(lang).comHora(recolha.name,recolha.time)}</p></div>}
      <button onClick={onClose} className="border-2 border-n-200 text-n-700 font-body font-semibold py-3 px-8 rounded-xl hover:border-brand-700 hover:text-brand-700 transition-colors">{lang==='en'?'Close':'Fechar'}</button>
    </div>
  );
}

function MS({ icon, title, step, lang, onClose, children, onPrev, onNext, nextLabel, nextDis, sub, err, ok, hideNext, hidePrev }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-brand-900/60 backdrop-blur-sm p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-[480px] rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden">
        {!ok&&(
          <div className="flex-shrink-0 px-5 pt-5 pb-4 border-b border-n-100">
            <div className="flex items-start justify-between mb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-brand-50 flex items-center justify-center text-brand-700 flex-shrink-0">{icon}</div>
                <div>
                  <p className="font-display font-bold text-n-900 text-sm leading-snug">{title}</p>
                  <p className="text-xs font-body text-n-400 mt-0.5">{lang==='en'?`Step ${step} of 3`:`Passo ${step} de 3`}</p>
                </div>
              </div>
              <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-full text-n-400 hover:text-n-700 hover:bg-n-100 transition-colors flex-shrink-0"><X size={16} strokeWidth={2.5}/></button>
            </div>
            <div className="flex gap-1.5">{[1,2,3].map(s=><div key={s} className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${s<=step?'bg-brand-700':'bg-n-200'}`}/>)}</div>
          </div>
        )}
        <div className="flex-1 overflow-y-auto">{children}</div>
        {!ok&&(
          <div className="flex-shrink-0 px-5 py-4 border-t border-n-100">
            {err&&<p role="alert" className="text-xs text-red-600 font-body text-center mb-3 bg-red-50 rounded-lg px-3 py-2">{err}</p>}
            <div className="flex gap-3">
              {step>1&&!hidePrev&&<button type="button" onClick={onPrev} className="flex-1 border-2 border-n-200 text-n-700 font-body font-semibold py-3 rounded-xl text-sm flex items-center justify-center gap-1.5 hover:border-brand-700 hover:text-brand-700 transition-colors"><ChevronLeft size={15} strokeWidth={2.5}/>{lang==='en'?'Back':'Anterior'}</button>}
              {!hideNext&&<button type="button" onClick={onNext} disabled={nextDis||sub}
                className={`font-body font-semibold py-3 rounded-xl text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed bg-brand-700 text-white hover:bg-brand-500 ${step===1?'w-full':'flex-[2]'}`}>
                {sub?<><div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin"/>{lang==='en'?'Please wait...':'A aguardar...'}</>:<>{nextLabel}<ArrowRight size={15} strokeWidth={2.5}/></>}
              </button>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

async function postReservation(slug, payload, lingua) {
  const r = await fetch(`${API}/public/${slug}/reservations`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
  const j = await r.json();
  if (!r.ok) {
    const erro = new Error(erroDoServidor(j,lingua,lingua==='en'?'Could not submit the booking':'Erro ao submeter reserva'));
    erro.code = j.code;
    throw erro;
  }
  return j.data || { id: 'ok' };
}

/* Lugares restantes em cada horario configurado da actividade, para uma
   data -- so devolve algo se a unidade tiver time_slots definido
   (TourForm's TimeSlotsEditor); caso contrario devolve [] e o modal cai no
   fluxo antigo (sem horario, reserva por dia inteiro). */
async function getSlotAvailability(slug, unitId, date) {
  const r = await fetch(`${API}/public/${slug}/units/${unitId}/slot-availability?date=${date}`);
  const j = await r.json();
  if (!r.ok) return [];
  return j.data || [];
}

/* Verifica um codigo de voucher e devolve o desconto (sem o aplicar ainda —
   isso so acontece quando a reserva e criada com voucher_code). */
async function validarVoucherCode(slug, code, unitId, amount, lang) {
  const r = await fetch(`${API}/public/${slug}/vouchers/validate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, unit_id: unitId, amount }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(erroDoServidor(j, lang, lang === 'en' ? 'Could not check the code' : 'Erro ao validar código'));
  return j.data;
}

/* Campo de codigo de desconto reutilizado nos 3 modais com pagamento online. */
function VoucherField({ slug, unitId, amount, lang, onApplied }) {
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState(null);

  async function apply() {
    if (!code.trim()) return;
    setChecking(true); setResult(null);
    try {
      const r = await validarVoucherCode(slug, code.trim(), unitId, amount, lang);
      if (r.valid) {
        setResult({ ok: true, discount: r.discount });
        onApplied(code.trim(), r.discount);
      } else {
        setResult({ ok: false, error: (lang === 'en' ? r.error_en : r.error) || (lang === 'en' ? 'Invalid code' : 'Código inválido') });
        onApplied(null, 0);
      }
    } catch (e) {
      setResult({ ok: false, error: e.message });
      onApplied(null, 0);
    } finally {
      setChecking(false);
    }
  }

  function clear() {
    setCode(''); setResult(null); onApplied(null, 0);
  }

  return (
    <div>
      <label className={LB}>{lang === 'en' ? 'Discount code (optional)' : 'Código de desconto (opcional)'}</label>
      <div className="flex gap-2">
        <input className={IN + ' uppercase font-mono'} value={code}
          onChange={e => { setCode(e.target.value); if (result) setResult(null); }}
          placeholder="Ex: VERAO2025" disabled={result?.ok} />
        {result?.ok
          ? <button type="button" onClick={clear} className="px-4 rounded-xl border-2 border-n-200 text-n-600 text-xs font-body font-semibold hover:border-red-300 hover:text-red-600 transition-colors">{lang === 'en' ? 'Remove' : 'Remover'}</button>
          : <button type="button" onClick={apply} disabled={checking || !code.trim()} className="px-4 rounded-xl bg-brand-700 text-white text-xs font-body font-semibold disabled:opacity-40 hover:bg-brand-500 transition-colors">{checking ? '...' : (lang === 'en' ? 'Apply' : 'Aplicar')}</button>}
      </div>
      {result?.ok && <p className="text-xs font-body font-semibold text-green-700 mt-1.5">{lang === 'en' ? `Discount applied: -€${result.discount.toFixed(2)}` : `Desconto aplicado: -€${result.discount.toFixed(2)}`}</p>}
      {result && !result.ok && <p className="text-xs font-body text-red-600 mt-1.5">{result.error}</p>}
    </div>
  );
}

/* SISP so aceita escudos (CVE) — converter o total (na moeda do operador) antes de enviar. */
function toCVE(amount, opCurrency) {
  return Math.round((opCurrency || 'EUR') === 'CVE' ? amount : amount * EUR_CVE);
}

/* Pede os campos do formulario a Vinti4 e redirecciona o browser do cliente
   para la — o pagamento acontece fora do nosso site (fluxo de redirect). */
async function iniciarPagamentoSisp(slug, reservationId, amountCve, lang) {
  const r = await fetch(`${API}/public/${slug}/payments/sisp/init`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reservation_id: reservationId, amount: amountCve }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error((lang === 'en' && j.error_en) ? j.error_en : (j.error || 'Erro ao iniciar pagamento SISP'));

  const { postUrl, fields } = j.data;
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = postUrl;
  form.target = alvoDoPagamento(); /* '_top' num widget: o banco nao abre dentro de um iframe */
  Object.entries(fields).forEach(([k, v]) => {
    const input = document.createElement('input');
    input.type = 'hidden'; input.name = k; input.value = v;
    form.appendChild(input);
  });
  document.body.appendChild(form);
  form.submit();
}

/* PayPal cobra em EUR/USD/etc — nunca em CVE. Converter o total (na moeda do operador). */
function toEUR(amount, opCurrency) {
  return (opCurrency || 'EUR') === 'CVE' ? amount / EUR_CVE : amount;
}

/* Botao PayPal — carrega o SDK deles dinamicamente com o client-id publico do
   operador, e faz o ciclo createOrder (no nosso backend) -> aprovacao no PayPal
   -> confirm/captura (no nosso backend) sem sair da pagina. */
function PayPalButton({ slug, reservationId, amount, lang, onSuccess, onError }) {
  const containerRef = useRef(null);
  const [clientId, setClientId] = useState(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [sdkFailed, setSdkFailed] = useState(false);

  useEffect(() => {
    fetch(`${API}/public/${slug}/payments/paypal/client-id`)
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(j => setClientId(j.data?.client_id))
      .catch(() => setNotConfigured(true));
  }, [slug]);

  useEffect(() => {
    if (!clientId || !reservationId || !containerRef.current) return;
    let cancelled = false;

    function render() {
      if (cancelled || !window.paypal || !containerRef.current) return;
      containerRef.current.innerHTML = '';
      window.paypal.Buttons({
        style: { layout: 'vertical', color: 'gold', shape: 'rect', label: 'pay' },
        createOrder: async () => {
          const r = await fetch(`${API}/public/${slug}/payments/paypal/create-intent`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reservation_id: reservationId, amount, currency: 'EUR' }),
          });
          const j = await r.json();
          if (!r.ok) {
            const msg = (lang === 'en' && j.error_en) ? j.error_en : (j.error || (lang === 'en' ? 'Error creating the payment' : 'Erro ao criar pagamento'));
            onError(msg);
            const erro = new Error(msg);
            erro.jaMostrado = true; /* o onError do SDK nao deve trocar esta mensagem pela generica */
            throw erro;
          }
          return j.data.order_id;
        },
        onApprove: async (data) => {
          const r = await fetch(`${API}/public/${slug}/payments/paypal/confirm`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ order_id: data.orderID, reservation_id: reservationId }),
          });
          const j = await r.json();
          if (!r.ok) { onError((lang === 'en' && j.error_en) ? j.error_en : (j.error || (lang === 'en' ? 'Error confirming the payment' : 'Erro ao confirmar pagamento'))); return; }
          onSuccess();
        },
        onError: (err) => { if (err?.jaMostrado) return; onError(lang === 'en' ? 'PayPal error. Please try again.' : 'Erro no PayPal. Tente novamente.'); },
      }).render(containerRef.current);
    }

    function fail() {
      if (!cancelled) setSdkFailed(true);
    }

    if (window.paypal) { render(); return () => { cancelled = true; }; }

    let script = document.getElementById('paypal-sdk');
    if (!script) {
      script = document.createElement('script');
      script.id = 'paypal-sdk';
      script.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=EUR`;
      document.body.appendChild(script);
    }
    script.addEventListener('load', render);
    script.addEventListener('error', fail);
    const timeout = setTimeout(() => { if (!window.paypal) fail(); }, 8000);
    return () => {
      cancelled = true;
      script.removeEventListener('load', render);
      script.removeEventListener('error', fail);
      clearTimeout(timeout);
    };
  }, [clientId, reservationId, amount]);

  if (notConfigured || sdkFailed) {
    return (
      <p className="text-xs font-body text-red-600 bg-red-50 rounded-lg px-3 py-2">
        {lang === 'en' ? 'PayPal is not available for this operator right now.' : 'O PayPal não está disponível para este operador de momento.'}
      </p>
    );
  }
  if (!clientId || !reservationId) {
    return (
      <div className="flex items-center justify-center gap-2 py-4 text-n-400 text-xs font-body">
        <div className="w-3.5 h-3.5 rounded-full border-2 border-n-300 border-t-brand-700 animate-spin" />
        {lang === 'en' ? 'Preparing payment...' : 'A preparar pagamento...'}
      </div>
    );
  }
  return <div ref={containerRef} />;
}

/* Linha do desconto (codigo) no resumo de uma estadia, tal como a cotacao do servidor a devolve */
function linhasDescontoEstadia(cotacao, op, lang) {
  if (!cotacao || cotacao.error) return [];
  return (cotacao.lines||[]).filter(l=>l.type==='discount').map(l=>({
    label: lang==='en'?'Discount':'Desconto',
    value: `- ${fmtPrice(Math.abs(Number(l.total)||0),null,op.currency||'EUR','EUR',lang)}`,
  }));
}

/* ── HotelModal ───────────────────────────────────── */
/* Lotacao de um quarto para o modal de reserva; sem capacidade definida, 15 (10 adultos + 5 criancas) */
function lotacaoQuarto(unit) { const c=Number(unit?.capacity); return c>0?c:15; }

function HotelModal({ unit, op, slug, lang, onClose, refCode, traveler }) {
  const [step,ss]=useState(1); const [ci,sci]=useState(''); const [co,sco]=useState(''); const [adults,sa]=useState(()=>Math.min(2,lotacaoQuarto(unit))); const [kids,sk]=useState(0);
  const [info,si]=useState(()=>({name:traveler?.name||'',email:traveler?.email||'',phone:traveler?.phone||'',country:traveler?.country||'',notes:''})); const [pay,sp]=useState('cash'); const [sub,ssub]=useState(false); const [resId,sr]=useState(null); const [resOk,sro]=useState(false); const [pendingRes,spr]=useState(null); const [err,se]=useState(''); const [avail,sav]=useState(null); const [chk,sc]=useState(false); const [policyOk,setPolicyOk]=useState(false);
  const [voucherCode,svc]=useState(null);
  const nights=nts(ci,co);
  /* Lotacao do quarto (capacity): adultos + criancas nunca passam dela (o servidor recusa acima disso) */
  const maxAdultos=Math.min(10,lotacaoQuarto(unit)); const maxCriancas=Math.max(0,Math.min(5,lotacaoQuarto(unit)-adults));
  useEffect(()=>{ if(kids>maxCriancas) sk(maxCriancas); },[maxCriancas]);
  /* Total do servidor (regras de preco e codigo de desconto), o mesmo que a reserva cobra */
  const cot=useCotacaoEstadia({api:API,slug,unitId:unit.id,checkIn:ci,checkOut:co,voucher:voucherCode});
  const totalCot=totalDaCotacao(cot.cotacao); const antesDesconto=valorAntesDoDesconto(cot.cotacao);
  const total=totalCot>0?fmtPrice(totalCot,null,op.currency||'EUR','EUR',lang):null;
  const cotPronta=!cot.aCarregar&&!cot.falhou&&!!cot.cotacao&&!cot.cotacao.error;
  useEffect(()=>{ if (!ci||!co||co<=ci){sav(null);return;} const t=setTimeout(async()=>{ sc(true); try{sav((await(await fetch(`${API}/public/${slug}/availability?unitId=${unit.id}&checkIn=${ci}&checkOut=${co}`)).json()).data);}catch{sav(null);}finally{sc(false);} },700); return()=>clearTimeout(t); },[ci,co]);
  function buildPayload(){ const notes=[`${textoAdultos(adults,lang)}, ${textoCriancas(kids,lang)}`,info.notes].filter(Boolean).join('. '); return {unit_id:unit.id,customer_name:info.name,customer_email:info.email,customer_phone:info.phone||null,customer_country:info.country||null,check_in:ci,check_out:co,guests:adults+kids,notes,voucher_code:voucherCode||undefined,ref_code:refCode||undefined,payment_method:pay}; }
  const postGen=useRef(0);
  useEffect(()=>{ if(step<3){ postGen.current++; if(pendingRes) spr(null); ssub(false); } },[step]);
  /* Voucher mudado ja com a reserva PayPal publicada (ou a caminho): essa reserva tem o total antigo.
     Larga-se como ao voltar atras e publica-se de novo com o voucher (o servidor substitui o lugar retido). */
  const voucherEnviado=buildPayload().voucher_code; const [repost,srp]=useState(0);
  useEffect(()=>{ if(pendingRes||(pay==='paypal'&&sub)){ postGen.current++; spr(null); ssub(false); srp(n=>n+1); } },[voucherEnviado]);
  useEffect(()=>{ if(step===3&&pay==='paypal'&&!pendingRes&&!sub){ const g=postGen.current; ssub(true); postReservation(slug,buildPayload(),lang).then(r=>{ if(g===postGen.current) spr(r); }).catch(e=>{ if(g===postGen.current) se(e.message); }).finally(()=>{ if(g===postGen.current) ssub(false); }); } },[step,pay,repost]);
  function valid(){ if(step===1){if(!ci||!co){se(lang==='en'?'Select both dates':'Seleccione ambas as datas');return false;} if(co<=ci){se(lang==='en'?'Check-out must be after check-in':'Check-out deve ser posterior ao check-in');return false;} if(!avail?.disponivel){se(lang==='en'?'Room unavailable for these dates':'Quarto indisponível nestas datas');return false;}} if(step===2&&(!info.name||!info.email)){se(lang==='en'?'Name and email required':'Nome e email obrigatórios');return false;} se('');return true; }
  async function submit(){
    ssub(true);se('');
    try{
      const newRes = await postReservation(slug,buildPayload(),lang);
      if (pay==='sisp' && Number(newRes.total_price) > 0) {
        await iniciarPagamentoSisp(slug, newRes.id, toCVE(newRes.total_price, op.currency), lang);
        return;
      }
      sro(newRes.status==='confirmed'); sr(newRes.id);
    }catch(e){se(e.message);}finally{ssub(false);}
  }
  function next(){ if(!valid())return; step<3?ss(s=>s+1):submit(); }
  const sumL=[{label:lang==='en'?'Room':'Quarto',value:unit.name},{label:'Check-in',value:ci},{label:'Check-out',value:co},{label:lang==='en'?'Nights':'Noites',value:`${nights}`},{label:lang==='en'?'Guests':'Hóspedes',value:`${textoAdultos(adults,lang)}${kids>0?` + ${textoCriancas(kids,lang)}`:''}`},...linhasDescontoEstadia(cot.cotacao,op,lang),...(total?[{label:'Total',value:fmtTotalBoth(totalCot,op.currency,lang,true),hi:true}]:[])];
  const icon=<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M2 22V10a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12"/><path d="M2 22h20"/><path d="M7 22v-4h10v4"/><rect x="7" y="10" width="4" height="4" rx="1"/><rect x="13" y="10" width="4" height="4" rx="1"/></svg>;
  return (
    <MS icon={icon} title={lang==='en'?'Book room':'Reservar quarto'} step={step} lang={lang} onClose={onClose} onPrev={()=>ss(s=>s-1)} onNext={next} nextLabel={step<3?(lang==='en'?'Continue':'Continuar'):(lang==='en'?'Confirm booking':'Confirmar reserva')} nextDis={(step===1&&(!avail?.disponivel||chk||!cotPronta))||(step===3&&(!policyOk||!cotPronta))} sub={sub} err={err} ok={!!resId} hideNext={step===3&&pay==='paypal'}>
      {resId?<div className="p-5"><BS resId={resId} lang={lang} type="hotel" confirmed={resOk} onClose={onClose}/></div>
      :step===1?<div className="p-5 space-y-4"><p className={SH}>{lang==='en'?'Select dates & guests':'Seleccione datas e hóspedes'}</p>
        <div className="grid grid-cols-2 gap-3"><div><label className={LB}>Check-in *</label><input type="date" className={IN} min={TODAY()} value={ci} onChange={e=>sci(e.target.value)}/></div><div><label className={LB}>Check-out *</label><input type="date" className={IN} min={ci||TODAY()} value={co} onChange={e=>sco(e.target.value)}/></div></div>
        {nights>0&&<div className="flex justify-between items-center bg-brand-50 border border-brand-100 rounded-xl px-4 py-2.5"><span className="text-sm font-body font-semibold text-brand-700">{nights} {lang==='en'?(nights===1?'night':'nights'):(nights===1?'noite':'noites')}</span>{total&&<span className="font-display font-bold text-brand-700 text-sm">{total}</span>}</div>}
        <AvisoCotacaoEstadia cot={cot} lang={lang}/>
        {(chk||avail)&&<div className={`rounded-xl px-4 py-3 flex items-center gap-2 text-sm font-body font-semibold ${chk?'bg-n-50 text-n-400':avail?.disponivel?'bg-green-50 text-green-700':'bg-red-50 text-red-700'}`}>{chk?<><div className="w-3.5 h-3.5 rounded-full border-2 border-brand-300 border-t-brand-700 animate-spin flex-shrink-0"/>{lang==='en'?'Checking...':'A verificar...'}</>:<>{avail?.disponivel?(lang==='en'?'Available':'Disponível'):(lang==='en'?'Not available':'Indisponível')}</>}</div>}
        <div className="grid grid-cols-2 gap-4"><Cnt label={lang==='en'?`Adults (1-${maxAdultos})`:`Adultos (1-${maxAdultos})`} val={adults} set={sa} min={1} max={maxAdultos}/><Cnt label={lang==='en'?`Children (0-${maxCriancas})`:`Crianças (0-${maxCriancas})`} val={kids} set={sk} min={0} max={maxCriancas}/></div>
      </div>
      :step===2?<div className="p-5"><p className={SH}>{lang==='en'?'Guest details':'Dados do hóspede'}</p><GF d={info} set={si} lang={lang} emailLocked={!!traveler}><div><label className={LB}>{lang==='en'?'Special requests':'Pedidos especiais'}</label><textarea className={IN+' resize-none'} rows={3} value={info.notes} onChange={e=>si(i=>({...i,notes:e.target.value}))} placeholder={lang==='en'?'Early check-in, quiet room...':'Early check-in, quarto silencioso...'}/></div></GF></div>
      :<div className="p-5 space-y-4"><p className={SH}>{lang==='en'?'Review & payment':'Resumo e pagamento'}</p><ST lines={sumL}/>
        {antesDesconto>0&&<VoucherField slug={slug} unitId={unit.id} amount={antesDesconto} lang={lang} onApplied={(c)=>svc(c)}/>}
        <AvisoCotacaoEstadia cot={cot} lang={lang}/>
        <p className="text-xs font-body font-semibold text-n-700">{lang==='en'?'Payment method':'Método de pagamento'}</p><PO lang={lang} v={pay} set={sp} metodos={op.payment_methods}/>
        <CancelPolicyCheck op={op} lang={lang} checked={policyOk} onChange={setPolicyOk}/>
        {pay==='paypal'&&(policyOk?<PayPalButton slug={slug} reservationId={pendingRes?.id} amount={toEUR(pendingRes?.total_price ?? totalCot ?? 0,op.currency)} lang={lang} onSuccess={()=>{ sro(true); sr(pendingRes?.id); }} onError={se}/>:<p className="text-xs font-body text-amber-700 bg-amber-50 rounded-lg px-3 py-2">{lang==='en'?'Accept the cancellation policy above to pay.':'Aceite a política de cancelamento acima para pagar.'}</p>)}
      </div>}
    </MS>
  );
}

/* ── ActivityModal ────────────────────────────────── */
/* seleccao (opcional) -- vem do "Reservar" da coluna de reserva (ReservaActividade):
   { date, time|null, adults, children, mode, language|null, voucher|null, optionId|null, vehicles|null,
     guideLanguage|null, quote: { lines, total, before } }, e com locais de recolha tambem
     pickupPointId (null: vai ter ao ponto de encontro) e pickup: { name, time }|null.
   Com ela o modal abre nos dados do cliente (o passo 1 ja foi feito na coluna, e "Anterior"
   no passo 2 fecha o modal), a revisao mostra as linhas e o total da cotacao do servidor
   (o modal nao calcula total nenhum) e o voucher e o que a coluna aplicou (sem campo proprio).
   Sem seleccao fica tudo como sempre: fallback para qualquer entrada antiga.
   rascunho (ref) -- os dados do cliente, guardados na pagina enquanto nao houver reserva feita.
   onVoltar() -- volta a coluna para escolher outra coisa e guarda-os. onClose() fecha de vez e a pagina
   apaga-os: o aparelho pode ser partilhado (tablet de uma recepcao). O consentimento do WhatsApp nunca
   se guarda: so conta o que o cliente marca antes de enviar.
   onRecusa({ code }) -- o servidor recusou por algo que se escolhe na coluna: ela pede-o outra vez,
   e aqui so fica o botao que leva la. */
function ActivityModal({ unit, op, slug, lang, onClose, onVoltar, refCode, traveler, seleccao, rascunho, onRecusa }) {
  const unitMeta=getUnitMeta(unit);
  const hasPerPerson=!!unit.base_price;
  const hasPrivate=temPrecoPrivado(unitMeta);
  /* Opcoes da actividade (como na coluna): com elas ha sempre preco e nao ha toggle */
  const opcoesUnidade=opcoesValidas(unitMeta);
  /* Sem preco nenhum (como na coluna): reserva-se por pessoa com o preco a combinar */
  const semPreco=opcoesUnidade.length===0&&!hasPerPerson&&!hasPrivate;
  const priceTiers=Array.isArray(unitMeta.price_tiers)?unitMeta.price_tiers:[];
  const col=seleccao||null;
  const [step,ss]=useState(col?2:1); const [date,sd]=useState(col?.date||''); const [time,st]=useState(col?.time||''); const [adults,sa]=useState(col?.adults||2); const [kids,sk]=useState(col?(col.children||0):0);
  const [tourLang,stl]=useState(col?.language||'');
  /* Modo de reserva -- so relevante quando o tour tem AMBOS preco por
     pessoa e preco privado/escaloes configurados (pedido real da Logan
     Tours: preco privado nao pode continuar a ser forcado por pessoa).
     Sem preco por pessoa, cai automaticamente para privado, sem toggle. */
  const [bookingMode,setBookingMode]=useState(hasPerPerson?'per_person':'private');
  const [info,si]=useState(()=>({name:traveler?.name||'',email:traveler?.email||'',phone:traveler?.phone||'',country:traveler?.country||'',needs:'',hotel:'',arrival:'',departure:'',referredBy:refCode||'',whatsappOptIn:false,...rascunho?.current,...(traveler?.email?{email:traveler.email}:{})})); const [pay,sp]=useState('cash'); const [sub,ssub]=useState(false); const [resId,sr]=useState(null); const [resOk,sro]=useState(false); const [pendingRes,spr]=useState(null); const [err,se]=useState('');
  const [voucherCode,svc]=useState(null); const [policyOk,setPolicyOk]=useState(false);
  const [resFeita,srf]=useState(null); /* a reserva como o servidor a gravou */
  const [falta,sfalta]=useState(null); /* 'recolha' ou 'data': o que ha a escolher de novo na coluna */
  useEffect(()=>{ if(rascunho) rascunho.current=resId?null:{...info,whatsappOptIn:false}; },[rascunho,info,resId]);
  const numPessoas=adults+kids;
  const isPrivateMode=col?col.mode==='private':hasPrivate&&(bookingMode==='private'||!hasPerPerson);
  /* Sem seleccao o total e calculado aqui (como sempre); com seleccao vem do /quote */
  const rawTotal=col?null:(isPrivateMode?calcPrivatePrice(unitMeta,numPessoas):numPessoas*(unit.base_price||0));
  const total=rawTotal?fmtPrice(rawTotal,null,op.currency||'EUR','EUR',lang):null;
  /* Preco a combinar (mesmo com uma recolha paga, que nao e o preco todo) ou total 0 (voucher que
     cobre tudo): nada a cobrar online, so no local */
  const semCobranca=semPreco||(col?Number(col.quote?.total)||0:Number(rawTotal)||0)<=0;
  /* So vai na reserva o voucher que a cotacao aceitou (a linha de desconto e do codigo); um voucher
     recusado (INVALID_VOUCHER) faria o POST falhar com 400, e um vencido por uma oferta nao conta */
  const voucherDaColuna=col&&col.voucher&&(col.quote?.lines||[]).some(l=>l.type==='discount'&&l.source==='voucher')?col.voucher:null;
  /* Opcao escolhida na coluna (nome em ingles nas linhas da revisao) */
  const opcaoDaColuna=col&&col.optionId?opcoesUnidade.find(o=>o.id===col.optionId)||null:null;
  const tourLanguages=Array.isArray(unitMeta.languages)?unitMeta.languages:[];
  /* Horarios com capacidade real (TourForm's TimeSlotsEditor) -- so activo
     quando a unidade tem meta.time_slots configurado. Sem isso, a reserva
     continua exactamente como sempre foi (sem selector de hora nenhum --
     o antigo TOUR_SLOTS fixo era so decorativo, nunca validado a serio
     contra disponibilidade, por isso foi removido em vez de mantido). */
  const configuredSlots=Array.isArray(unitMeta.time_slots)?unitMeta.time_slots:[];
  const hasSlots=configuredSlots.length>0;
  const [slotAvail,ssa]=useState([]); const [loadingSlots,sls]=useState(false);
  useEffect(()=>{ if(col) return; if(!hasSlots||!date){ssa([]);return;} sls(true); st(''); getSlotAvailability(slug,unit.id,date).then(ssa).finally(()=>sls(false)); },[date,hasSlots,slug,unit.id]);
  /* Alojamento e datas de estadia (pedido real da Logan Tours: precisam de
     saber onde recolher e quando o turista chega/parte). Tudo opcional. */
  const stayLine=[info.hotel.trim()?`${lang==='en'?'Accommodation':'Alojamento'}: ${info.hotel.trim()}`:'',info.arrival?`${lang==='en'?'arrival':'chegada'} ${info.arrival}`:'',info.departure?`${lang==='en'?'departure':'partida'} ${info.departure}`:''].filter(Boolean).join(', ');
  function buildPayload(){ const notes=[time?`${lang==='en'?'Time':'Hora'}: ${time}`:'',`${textoAdultos(adults,lang)}, ${textoCriancas(kids,lang)}`,tourLang?(lang==='en'?'Language: ':'Idioma: ')+tourLang:'',stayLine,info.needs?(lang==='en'?'Additional request:':'Pedido adicional:')+' '+info.needs:''].filter(Boolean).join('. '); return {unit_id:unit.id,customer_name:info.name,customer_email:info.email,customer_phone:info.phone||null,customer_country:info.country||null,check_in:date,check_out:date,guests:adults+kids,...(col?{adults,children:kids,option_id:col.optionId||undefined,vehicles:col.vehicles||undefined,guide_language:col.guideLanguage||undefined,pickup_point_id:col.pickupPointId||undefined}:{}),notes,tour_time:col?(col.time||undefined):(hasSlots?time:undefined),voucher_code:(col?voucherDaColuna:voucherCode)||undefined,ref_code:refCode||undefined,referred_by:info.referredBy.trim()||undefined,whatsapp_opt_in:info.whatsappOptIn||undefined,booking_mode:isPrivateMode?'private':undefined,payment_method:pay}; }
  const postGen=useRef(0);
  useEffect(()=>{ if(step<3){ postGen.current++; if(pendingRes) spr(null); ssub(false); } },[step]);
  /* Voucher mudado ja com a reserva PayPal publicada (ou a caminho): essa reserva tem o total antigo.
     Larga-se como ao voltar atras e publica-se de novo com o voucher (o servidor substitui o lugar retido). */
  const voucherEnviado=buildPayload().voucher_code; const [repost,srp]=useState(0);
  useEffect(()=>{ if(pendingRes||(pay==='paypal'&&sub)){ postGen.current++; spr(null); ssub(false); srp(n=>n+1); } },[voucherEnviado]);
  useEffect(()=>{ if(step===3&&pay==='paypal'&&!pendingRes&&!sub&&!falta){ const g=postGen.current; ssub(true); postReservation(slug,buildPayload(),lang).then(r=>{ if(g===postGen.current) spr(r); }).catch(e=>{ if(g===postGen.current) recusada(e); }).finally(()=>{ if(g===postGen.current) ssub(false); }); } },[step,pay,repost]);
  /* Uma recusa por algo que se escolhe na coluna avisa-a logo: a lista nova ja la esta ao voltar */
  function recusada(e){ se(e.message); const f=col?oQueEscolherDeNovo(e.code):null; if(f){ sfalta(f); onRecusa?.({code:e.code}); } }
  function valid(){ if(step===1){if(!date){se(lang==='en'?'Select a date':'Seleccione uma data');return false;} if(hasSlots&&!time){se(lang==='en'?'Select a time slot':'Seleccione um horário');return false;} if(adults<1){se(lang==='en'?'At least 1 adult required':'Mínimo 1 adulto');return false;}} if(step===2&&(!info.name||!info.email)){se(lang==='en'?'Name and email required':'Nome e email obrigatórios');return false;} if(step===2&&info.arrival&&info.departure&&info.departure<info.arrival){se(lang==='en'?'Departure date must be after arrival':'A data de partida deve ser depois da chegada');return false;} se('');return true; }
  async function submit(){
    ssub(true);se('');
    try{
      const newRes = await postReservation(slug,buildPayload(),lang);
      /* Com seleccao, o valor a pagar e o total da reserva gravada no servidor (o mesmo calculo do /quote) */
      if (col ? (pay==='sisp' && Number(newRes.total_price)>0) : (pay==='sisp' && rawTotal>0)) {
        await iniciarPagamentoSisp(slug, newRes.id, toCVE(col ? Number(newRes.total_price) : (newRes.total_price ?? rawTotal), op.currency), lang);
        return;
      }
      srf(newRes); sro(newRes.status==='confirmed'); sr(newRes.id);
    }catch(e){recusada(e);}finally{ssub(false);}
  }
  function next(){ if(falta){ onVoltar(); irParaReserva(`reserva-${falta}`); return; } if(!valid())return; step<3?ss(s=>s+1):submit(); }
  const tr=textosRecolha(lang);
  /* So quando a actividade tem locais de recolha; sem local escolhido, o cliente vai ao ponto de encontro */
  const linhaRecolha=!col||col.pickupPointId===undefined?[]:[col.pickup?{label:tr.local,value:tr.comHora(col.pickup.name,col.pickup.time)}:{label:tr.ponto,value:pontoEncontroDe(unit,unitMeta).texto}];
  /* No fim, o que ficou gravado (o nome na lingua do cliente, se for o local que ele escolheu) */
  const recolhaFeita=resFeita?.pickup_name?{name:col?.pickup&&resFeita.pickup_point_id===col.pickupPointId?col.pickup.name:resFeita.pickup_name,time:String(resFeita.pickup_time||'').slice(0,5)}:null;
  const sumL=[{label:lang==='en'?'Tour / Activity':'Tour / Actividade',value:unit.name},{label:lang==='en'?'Date':'Data',value:date},...(time?[{label:lang==='en'?'Time':'Horário',value:time}]:[]),...linhaRecolha,{label:lang==='en'?'Group':'Grupo',value:`${textoAdultos(adults,lang)}${kids>0?` + ${textoCriancas(kids,lang)}`:''}`},...(tourLang?[{label:lang==='en'?'Language':'Idioma',value:col?nomeLingua(tourLang,lang):tourLang}]:[]),...(info.hotel.trim()?[{label:lang==='en'?'Accommodation':'Alojamento',value:info.hotel.trim()}]:[]),...(hasPerPerson&&hasPrivate&&!(col&&opcoesUnidade.length>0)?[{label:lang==='en'?'Booking type':'Tipo de reserva',value:isPrivateMode?(lang==='en'?'Private / group':'Privado / grupo'):(lang==='en'?'Per person':'Por pessoa')}]:[]),...(col?linhasDaCotacao():(total?[{label:'Total',value:fmtTotalBoth(rawTotal,op.currency,lang),hi:true}]:[]))];
  /* Linhas e total da cotacao do servidor para a seleccao da coluna (total tambem em CVE, exigencia SISP) */
  function linhasDaCotacao(){
    const en=lang==='en'; const cur=op.currency||'EUR';
    const valor=(v)=>{ const n=Number(v)||0; if(n===0) return en?'Free':'Grátis'; return n<0?`-${fmtExato(-n,cur,'EUR',lang)}`:fmtExato(n,cur,'EUR',lang); };
    const totalCot=Number(col.quote?.total)||0;
    const linhas=(col.quote?.lines||[]).filter(l=>!semPreco||l.type==='pickup').map(l=>({label:textoDaLinha(l,col.mode,col.voucher,en,{opcao:opcaoDaColuna,meta:unitMeta}),value:valor(l.total)}));
    if(semPreco) return [...linhas,{label:'Total',value:en?'Price agreed with the operator':'Preço a combinar com o operador',hi:true}];
    return [
      ...linhas,
      {label:'Total',value:totalCot>0?fmtTotalBoth(totalCot,op.currency,lang,true):valor(0),hi:true},
    ];
  }
  /* Com seleccao nao ha passo 1 no modal: "Anterior" no passo 2 fecha e volta a coluna */
  function prev(){ if(col&&step===2){ onVoltar(); return; } ss(s=>s-1); }
  return (
    <MS icon={<Compass size={18} strokeWidth={1.75}/>} title={lang==='en'?'Book tour':'Reservar tour'} step={step} lang={lang} onClose={onClose} onPrev={prev} onNext={next} hidePrev={!!falta} nextLabel={falta?(falta==='recolha'?tr.escolherRecolha:hasSlots?tr.escolherDataHora:tr.escolherData):step<3?(lang==='en'?'Continue':'Continuar'):(lang==='en'?'Confirm booking':'Confirmar reserva')} nextDis={!falta&&((step===1&&(!date||(hasSlots&&!time)))||(step===3&&!policyOk))} sub={sub} err={err} ok={!!resId} hideNext={step===3&&pay==='paypal'&&!falta}>
      {resId?<div className="p-5"><BS resId={resId} lang={lang} type="activity" confirmed={resOk} recolha={recolhaFeita} onClose={onClose}/></div>
      :step===1?<div className="p-5 space-y-4"><p className={SH}>{lang==='en'?'Select date, time & group':'Data, horário e grupo'}</p>
        {hasPerPerson&&hasPrivate&&(
          <div className="flex gap-1 p-1 bg-n-100 rounded-xl">
            <button type="button" onClick={()=>setBookingMode('per_person')}
              className={`flex-1 text-xs font-body font-semibold py-2 rounded-lg transition ${bookingMode==='per_person'?'bg-white text-brand-700 shadow-sm':'text-n-500'}`}>
              {lang==='en'?'Per person':'Por pessoa'}
            </button>
            <button type="button" onClick={()=>setBookingMode('private')}
              className={`flex-1 text-xs font-body font-semibold py-2 rounded-lg transition ${bookingMode==='private'?'bg-white text-brand-700 shadow-sm':'text-n-500'}`}>
              {lang==='en'?'Private / group':'Privado / grupo'}
            </button>
          </div>
        )}
        <div className={hasSlots?"grid grid-cols-2 gap-3":""}><div><label className={LB}>{lang==='en'?'Date':'Data'} *</label><input type="date" className={IN} min={TODAY()} value={date} onChange={e=>sd(e.target.value)}/></div>
        {hasSlots&&<div><label className={LB}>{lang==='en'?'Time slot':'Horário'} *</label><select className={SEL} value={time} onChange={e=>st(e.target.value)} disabled={loadingSlots||!date}><option value="">{loadingSlots?(lang==='en'?'Loading...':'A carregar...'):lang==='en'?'-- Select --':'-- Seleccionar --'}</option>{slotAvail.map(s=><option key={s.time} value={s.time} disabled={s.remaining<=0}>{s.time} {s.remaining<=0?(lang==='en'?'(full)':'(esgotado)'):`(${s.remaining} ${lang==='en'?'left':'lugares'})`}</option>)}</select></div>}</div>
        {total&&(date||adults)&&<div className="flex justify-between items-center bg-brand-50 border border-brand-100 rounded-xl px-4 py-2.5"><span className="text-xs font-body text-brand-600">{adults+kids} {lang==='en'?'people':'pessoas'}</span><span className="font-display font-bold text-brand-700 text-sm">{total}</span></div>}
        <div className="grid grid-cols-2 gap-4"><Cnt label={lang==='en'?'Adults (1-20)':'Adultos (1-20)'} val={adults} set={sa} min={1} max={20}/><Cnt label={lang==='en'?'Children (0-10)':'Crianças (0-10)'} val={kids} set={sk} min={0} max={10}/></div>
        {isPrivateMode&&priceTiers.length>0&&(
          <div className="bg-n-50 border border-n-200 rounded-xl p-3 space-y-1.5">
            <p className="text-xs font-body font-semibold text-n-600">{lang==='en'?'Group pricing':'Preços por grupo'}</p>
            {priceTiers.map((t,i)=>{
              const activeTier=t===escalaoDoGrupo(priceTiers,numPessoas);
              return (
                <div key={i} className={`flex justify-between text-xs font-body ${activeTier?'text-brand-700 font-bold':'text-n-500'}`}>
                  <span>{t.pax_min}-{t.pax_max} {lang==='en'?'people':'pessoas'}</span>
                  <span>{fmtPrice(Number(t.price)||0,null,op.currency||'EUR','EUR',lang)}</span>
                </div>
              );
            })}
          </div>
        )}
        {tourLanguages.length>0&&<div><label className={LB}>{lang==='en'?'Tour language':'Idioma do tour'}</label><select className={SEL} value={tourLang} onChange={e=>stl(e.target.value)}><option value="">{lang==='en'?'-- Select --':'-- Seleccionar --'}</option>{tourLanguages.map(l=><option key={l} value={l}>{l}</option>)}</select></div>}
      </div>
      :step===2?<div className="p-5"><p className={SH}>{lang==='en'?'Contact details':'Dados de contacto'}</p><GF d={info} set={si} lang={lang} emailLocked={!!traveler}>
        <div><label className={LB}>{lang==='en'?'Where are you staying? (optional)':'Onde vai ficar hospedado? (opcional)'}</label><input className={IN} value={info.hotel} onChange={e=>si(i=>({...i,hotel:e.target.value}))} placeholder={lang==='en'?'Hotel or accommodation name':'Nome do hotel ou alojamento'}/></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={LB}>{lang==='en'?'Arrival date':'Data de chegada'}</label><input type="date" className={IN} value={info.arrival} onChange={e=>si(i=>({...i,arrival:e.target.value}))}/></div>
          <div><label className={LB}>{lang==='en'?'Departure date':'Data de partida'}</label><input type="date" className={IN} min={info.arrival||undefined} value={info.departure} onChange={e=>si(i=>({...i,departure:e.target.value}))}/></div>
        </div>
        <div><label className={LB}>{lang==='en'?'Additional request (optional)':'Pedido adicional (opcional)'}</label><textarea className={IN+' resize-none'} rows={3} value={info.needs} onChange={e=>si(i=>({...i,needs:e.target.value}))} placeholder={lang==='en'?'Wheelchair, birthday, allergies...':'Cadeira de rodas, aniversário, alergias...'}/></div>
        <label className="flex items-start gap-2 text-xs text-n-600 cursor-pointer"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={info.whatsappOptIn} onChange={e=>si(i=>({...i,whatsappOptIn:e.target.checked}))}/><span>{lang==='en'?'I agree to receive messages about this booking on WhatsApp (confirmation and reminders).':'Aceito receber mensagens sobre esta reserva por WhatsApp (confirmação e lembretes).'}</span></label>
        <div><label className={LB}>{lang==='en'?'Referred by (optional)':'Indicado por (opcional)'}</label><input className={IN} value={info.referredBy} onChange={e=>si(i=>({...i,referredBy:e.target.value}))} maxLength={100} placeholder={lang==='en'?'Name or code of who recommended us':'Nome ou código de quem nos indicou'}/></div>
      </GF></div>
      :<div className="p-5 space-y-4"><p className={SH}>{lang==='en'?'Review & payment':'Resumo e pagamento'}</p><ST lines={sumL}/>
        {!col&&rawTotal>0&&<VoucherField slug={slug} unitId={unit.id} amount={rawTotal} lang={lang} onApplied={(c)=>svc(c)}/>}
        <p className="text-xs font-body font-semibold text-n-700">{lang==='en'?'Payment method':'Método de pagamento'}</p><PO lang={lang} v={pay} set={sp} soNoLocal={semCobranca} metodos={op.payment_methods}/>
        <CancelPolicyCheck op={op} lang={lang} checked={policyOk} onChange={setPolicyOk}/>
        {pay==='paypal'&&!semCobranca&&!falta&&(policyOk?<PayPalButton slug={slug} reservationId={pendingRes?.id} amount={col?toEUR(Number(pendingRes?.total_price)||0,op.currency):toEUR(pendingRes?.total_price ?? rawTotal,op.currency)} lang={lang} onSuccess={()=>{ srf(pendingRes); sro(true); sr(pendingRes?.id); }} onError={se}/>:<p className="text-xs font-body text-amber-700 bg-amber-50 rounded-lg px-3 py-2">{lang==='en'?'Accept the cancellation policy above to pay.':'Aceite a política de cancelamento acima para pagar.'}</p>)}
      </div>}
    </MS>
  );
}

/* ── RentACarModal ────────────────────────────────── */
function RentACarModal({ unit, op, slug, lang, onClose, refCode, traveler }) {
  const [step,ss]=useState(1); const [pu,spu]=useState({date:'',time:'09:00',loc:''}); const [re,sre]=useState({date:'',time:'09:00',loc:''});
  const [drv,sd]=useState(()=>({name:traveler?.name||'',email:traveler?.email||'',phone:traveler?.phone||'',country:traveler?.country||'',license:'',licCountry:'',age:''})); const [ext,sex]=useState({insurance:false,gps:false,baby_seat:false,extra_driver:false});
  const [driverIncluded,setDriverIncluded]=useState(false);
  const [pay,sp]=useState('cash'); const [sub,ssub]=useState(false); const [resId,sr]=useState(null); const [resOk,sro]=useState(false); const [pendingRes,spr]=useState(null); const [err,se]=useState('');
  const [voucherCode,svc]=useState(null); const [policyOk,setPolicyOk]=useState(false);
  /* "Executivo" -- categoria de viatura com motorista incluido opcional
     (extra real, com preco) e sem franquia (beneficio automatico, sem
     toggle). chauffeur_daily_rate vem da propria viatura, nunca inventado. */
  const isExecutivo=unit.unit_type==='Executivo';
  const chauffeurRate=isExecutivo?Number(getUnitMeta(unit).chauffeur_daily_rate||0):0;
  const days=dys(pu.date,re.date);
  /* Total do servidor (regras de preco, motorista e codigo de desconto), o mesmo que a reserva cobra */
  const cot=useCotacaoEstadia({api:API,slug,unitId:unit.id,checkIn:pu.date,checkOut:re.date,driver:driverIncluded&&chauffeurRate>0,voucher:voucherCode});
  const totalCot=totalDaCotacao(cot.cotacao); const antesDesconto=valorAntesDoDesconto(cot.cotacao);
  const chauffeurTotal=Number((cot.cotacao?.lines||[]).find(l=>l.type==='chauffeur')?.total)||0;
  const total=totalCot>0?fmtPrice(totalCot,null,op.currency||'EUR','EUR',lang):null;
  const cotPronta=!cot.aCarregar&&!cot.falhou&&!!cot.cotacao&&!cot.cotacao.error;
  const locs=buildLocs(lang, op.islands?.airport_code); const extList=CAR_EXTRAS.filter(e=>ext[e.k]);
  function buildPayload(){ const notes=[`${lang==='en'?'Pickup':'Levantamento'}: ${pu.loc} ${pu.date} ${pu.time}`,`${lang==='en'?'Return':'Devolução'}: ${re.loc||pu.loc} ${re.date} ${re.time}`,extList.length?`Extras: ${extList.map(e=>lang==='en'?e.en:e.pt).join(', ')}`:'',driverIncluded&&chauffeurRate>0?(lang==='en'?'Chauffeur included':'Motorista incluído'):'',drv.license?`${lang==='en'?'Driving licence':'Carta de condução'}: ${drv.license.trim()}${drv.licCountry?` (${drv.licCountry.trim()})`:''}`:'',drv.age?`${lang==='en'?'Driver age':'Idade do condutor'}: ${drv.age}`:'' ].filter(Boolean).join('. '); return {unit_id:unit.id,customer_name:drv.name,customer_email:drv.email,customer_phone:drv.phone||null,customer_country:drv.country||null,check_in:pu.date,check_out:re.date,guests:1,notes,driver_included:driverIncluded&&chauffeurRate>0,voucher_code:voucherCode||undefined,ref_code:refCode||undefined,payment_method:pay}; }
  const postGen=useRef(0);
  useEffect(()=>{ if(step<3){ postGen.current++; if(pendingRes) spr(null); ssub(false); } },[step]);
  /* Voucher mudado ja com a reserva PayPal publicada (ou a caminho): essa reserva tem o total antigo.
     Larga-se como ao voltar atras e publica-se de novo com o voucher (o servidor substitui o lugar retido). */
  const voucherEnviado=buildPayload().voucher_code; const [repost,srp]=useState(0);
  useEffect(()=>{ if(pendingRes||(pay==='paypal'&&sub)){ postGen.current++; spr(null); ssub(false); srp(n=>n+1); } },[voucherEnviado]);
  useEffect(()=>{ if(step===3&&pay==='paypal'&&!pendingRes&&!sub){ const g=postGen.current; ssub(true); postReservation(slug,buildPayload(),lang).then(r=>{ if(g===postGen.current) spr(r); }).catch(e=>{ if(g===postGen.current) se(e.message); }).finally(()=>{ if(g===postGen.current) ssub(false); }); } },[step,pay,repost]);
  function valid(){ if(step===1){if(!pu.date||!re.date){se(lang==='en'?'Select pickup and return dates':'Seleccione datas');return false;} if(re.date<=pu.date){se(lang==='en'?'Return after pickup':'Devolução após levantamento');return false;} if(!pu.loc){se(lang==='en'?'Select pickup location':'Seleccione o local');return false;}} if(step===2&&(!drv.name||!drv.email)){se(lang==='en'?'Name and email required':'Nome e email obrigatórios');return false;} if(step===2&&!drv.license){se(lang==='en'?'Driving licence required':'Carta de condução obrigatória');return false;} se('');return true; }
  async function submit(){
    ssub(true);se('');
    try{
      const newRes = await postReservation(slug,buildPayload(),lang);
      if (pay==='sisp' && Number(newRes.total_price) > 0) {
        await iniciarPagamentoSisp(slug, newRes.id, toCVE(newRes.total_price, op.currency), lang);
        return;
      }
      sro(newRes.status==='confirmed'); sr(newRes.id);
    }catch(e){se(e.message);}finally{ssub(false);}
  }
  function next(){ if(!valid())return; step<3?ss(s=>s+1):submit(); }
  const sumL=[{label:lang==='en'?'Vehicle':'Viatura',value:unit.name},{label:lang==='en'?'Pickup':'Levantamento',value:`${pu.date} ${pu.time} · ${pu.loc}`},{label:lang==='en'?'Return':'Devolução',value:`${re.date} ${re.time} · ${re.loc||pu.loc}`},{label:lang==='en'?'Duration':'Duração',value:`${days} ${lang==='en'?(days===1?'day':'days'):(days===1?'dia':'dias')}`},...(extList.length?[{label:'Extras',value:extList.map(e=>lang==='en'?e.en:e.pt).join(' · ')}]:[]),...(driverIncluded&&chauffeurTotal>0?[{label:lang==='en'?'Chauffeur':'Motorista',value:fmtPrice(chauffeurTotal,null,op.currency||'EUR','EUR',lang)}]:[]),...(isExecutivo?[{label:lang==='en'?'Deductible':'Franquia',value:lang==='en'?'Waived':'Sem franquia'}]:[]),...linhasDescontoEstadia(cot.cotacao,op,lang),...(total?[{label:'Total',value:fmtTotalBoth(totalCot,op.currency,lang,true),hi:true}]:[])];
  return (
    <MS icon={<Car size={18} strokeWidth={1.75}/>} title={lang==='en'?'Book vehicle':'Reservar viatura'} step={step} lang={lang} onClose={onClose} onPrev={()=>ss(s=>s-1)} onNext={next} nextLabel={step<3?(lang==='en'?'Continue':'Continuar'):(lang==='en'?'Confirm booking':'Confirmar reserva')} nextDis={(step===1&&(!pu.date||!re.date||!pu.loc||!cotPronta))||(step===3&&(!policyOk||!cotPronta))} sub={sub} err={err} ok={!!resId} hideNext={step===3&&pay==='paypal'}>
      {resId?<div className="p-5"><BS resId={resId} lang={lang} type="rentacar" confirmed={resOk} onClose={onClose}/></div>
      :step===1?<div className="p-5 space-y-4"><p className={SH}>{lang==='en'?'Pickup & return':'Levantamento e devolução'}</p>
        <div><p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-2">{lang==='en'?'Pickup':'Levantamento'}</p><div className="grid grid-cols-2 gap-3 mb-2"><div><label className={LB}>{lang==='en'?'Date':'Data'} *</label><input type="date" className={IN} min={TODAY()} value={pu.date} onChange={e=>spu(p=>({...p,date:e.target.value}))}/></div><div><label className={LB}>{lang==='en'?'Time':'Hora'}</label><input type="time" className={IN} value={pu.time} onChange={e=>spu(p=>({...p,time:e.target.value}))}/></div></div><select className={SEL} value={pu.loc} onChange={e=>spu(p=>({...p,loc:e.target.value}))}><option value="">{lang==='en'?'-- Select location --':'-- Seleccionar local --'}</option>{locs.map(l=><option key={l} value={l}>{l}</option>)}</select></div>
        <div><p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-2">{lang==='en'?'Return':'Devolução'}</p><div className="grid grid-cols-2 gap-3 mb-2"><div><label className={LB}>{lang==='en'?'Date':'Data'} *</label><input type="date" className={IN} min={pu.date||TODAY()} value={re.date} onChange={e=>sre(p=>({...p,date:e.target.value}))}/></div><div><label className={LB}>{lang==='en'?'Time':'Hora'}</label><input type="time" className={IN} value={re.time} onChange={e=>sre(p=>({...p,time:e.target.value}))}/></div></div><select className={SEL} value={re.loc} onChange={e=>sre(p=>({...p,loc:e.target.value}))}><option value="">{lang==='en'?'Same as pickup':'Mesmo local'}</option>{locs.map(l=><option key={l} value={l}>{l}</option>)}</select></div>
        {days>0&&<div className="flex justify-between items-center bg-brand-50 border border-brand-100 rounded-xl px-4 py-2.5"><span className="text-sm font-body font-semibold text-brand-700">{days} {lang==='en'?(days===1?'day':'days'):(days===1?'dia':'dias')}</span>{total&&<span className="font-display font-bold text-brand-700 text-sm">{total}</span>}</div>}
        <AvisoCotacaoEstadia cot={cot} lang={lang}/>
      </div>
      :step===2?<div className="p-5 space-y-4"><p className={SH}>{lang==='en'?'Driver details':'Dados do condutor'}</p><GF d={drv} set={sd} lang={lang} emailLocked={!!traveler}><div className="grid grid-cols-2 gap-3"><div><label className={LB}>{lang==='en'?'Licence no.':'Nº carta'} *</label><input className={IN} value={drv.license} onChange={e=>sd(d=>({...d,license:e.target.value}))} required placeholder="PT-123456"/></div><div><label className={LB}>{lang==='en'?'Issuing country':'País emissor'}</label><input className={IN} value={drv.licCountry} onChange={e=>sd(d=>({...d,licCountry:e.target.value}))} placeholder="Portugal"/></div></div><div><label className={LB}>{lang==='en'?'Driver age':'Idade do condutor'}</label><input className={IN} type="number" min={18} max={99} value={drv.age} onChange={e=>sd(d=>({...d,age:e.target.value}))} placeholder="28"/></div></GF>
        <div><p className="text-xs font-body font-bold text-n-700 mb-3">{lang==='en'?'Extras (optional)':'Extras (opcional)'}</p><div className="grid grid-cols-2 gap-2.5">{CAR_EXTRAS.map(e=><button key={e.k} type="button" onClick={()=>sex(x=>({...x,[e.k]:!x[e.k]}))} className={`p-3 rounded-xl border-2 text-left transition-colors ${ext[e.k]?'border-brand-700 bg-brand-50':'border-n-200 hover:border-n-300'}`}><div className="flex items-center gap-2"><div className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${ext[e.k]?'border-brand-700 bg-brand-700':'border-n-300'}`}>{ext[e.k]&&<Check size={10} strokeWidth={3} className="text-white"/>}</div><span className={`text-xs font-body font-semibold ${ext[e.k]?'text-brand-700':'text-n-700'}`}>{lang==='en'?e.en:e.pt}</span></div></button>)}</div></div>
        {isExecutivo&&chauffeurRate>0&&(
          <div>
            <button type="button" onClick={()=>setDriverIncluded(v=>!v)} className={`w-full p-3 rounded-xl border-2 text-left transition-colors ${driverIncluded?'border-brand-700 bg-brand-50':'border-n-200 hover:border-n-300'}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className={`w-4 h-4 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${driverIncluded?'border-brand-700 bg-brand-700':'border-n-300'}`}>{driverIncluded&&<Check size={10} strokeWidth={3} className="text-white"/>}</div>
                  <span className={`text-xs font-body font-semibold ${driverIncluded?'text-brand-700':'text-n-700'}`}>{lang==='en'?'Chauffeur included':'Motorista incluído'}</span>
                </div>
                <span className="text-xs font-mono text-n-500">+{fmtPrice(chauffeurRate,'day',op.currency||'EUR','EUR',lang)}</span>
              </div>
            </button>
            <p className="text-xs font-body text-n-500 mt-2">{lang==='en'?'This vehicle also includes a waived insurance deductible.':'Este veículo inclui também seguro sem franquia.'}</p>
          </div>
        )}
      </div>
      :<div className="p-5 space-y-4"><p className={SH}>{lang==='en'?'Review & payment':'Resumo e pagamento'}</p><ST lines={sumL}/>
        {antesDesconto>0&&<VoucherField slug={slug} unitId={unit.id} amount={antesDesconto} lang={lang} onApplied={(c)=>svc(c)}/>}
        <AvisoCotacaoEstadia cot={cot} lang={lang}/>
        <p className="text-xs font-body font-semibold text-n-700">{lang==='en'?'Payment method':'Método de pagamento'}</p><PO lang={lang} v={pay} set={sp} metodos={op.payment_methods}/>
        <CancelPolicyCheck op={op} lang={lang} checked={policyOk} onChange={setPolicyOk}/>
        {pay==='paypal'&&(policyOk?<PayPalButton slug={slug} reservationId={pendingRes?.id} amount={toEUR(pendingRes?.total_price ?? totalCot ?? 0,op.currency)} lang={lang} onSuccess={()=>{ sro(true); sr(pendingRes?.id); }} onError={se}/>:<p className="text-xs font-body text-amber-700 bg-amber-50 rounded-lg px-3 py-2">{lang==='en'?'Accept the cancellation policy above to pay.':'Aceite a política de cancelamento acima para pagar.'}</p>)}
      </div>}
    </MS>
  );
}

/* Restaurante nao tem mais pagina de detalhe de mesa -- getUnit devolve 404
   para unidades de operadores restaurant (mesas sao inventario interno,
   reservadas via o formulario proprio em PublicBooking.jsx). RestaurantModal,
   REST_SLOTS e OCCASIONS foram removidos por serem codigo morto: nunca sao
   alcançados, dado que este ecrã cai sempre no NotFoundPage para esse tipo. */
function BookingModal({ unit, op, slug, lang, onClose, onVoltar, refCode, traveler, seleccao, rascunho, onRecusa }) {
  if (!unit||!op) return null;
  const t=op.operator_type;
  const props={unit,op,slug,lang,onClose,refCode,traveler};
  if (t==='hotel') return <HotelModal {...props}/>;
  /* seleccao (coluna de reserva) so existe na pagina de actividade */
  if (t==='activity') return <ActivityModal {...props} seleccao={seleccao} rascunho={rascunho} onVoltar={onVoltar} onRecusa={onRecusa}/>;
  if (t==='rentacar') return <RentACarModal {...props}/>;
  return <ActivityModal {...props}/>;
}

/* ── HeroGallery ─────────────────────────────────── */
function HeroGallery({ images, unitName, onOpen }) {
  const imgs = images?.filter(Boolean).length ? images.filter(Boolean) : FALLBACK_IMGS;
  const main = imgs[0];
  const thumbs = imgs.slice(1, 5);

  return (
    <div className="relative">
      <div className="grid grid-cols-4 grid-rows-2 gap-2 h-[55vh] min-h-[360px] max-h-[560px]">
        {/* Main photo */}
        <div className="col-span-4 md:col-span-2 row-span-2 relative overflow-hidden rounded-none md:rounded-l-2xl cursor-pointer group"
          onClick={() => onOpen(0)}>
          <img src={main} alt={unitName} className="w-full h-full object-cover"/>
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors"/>
        </div>
        {/* Grid thumbs */}
        {[0,1,2,3].map(i => (
          thumbs[i] ? (
            <div key={i} className={`hidden md:block relative overflow-hidden cursor-pointer group ${i===1?'rounded-tr-2xl':''} ${i===3?'rounded-br-2xl':''}`}
              onClick={() => onOpen(i+1)}>
              <img src={thumbs[i]} alt="" className="w-full h-full object-cover"/>
              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/15 transition-colors"/>
              {i===3 && imgs.length > 5 && (
                <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                  <div className="text-white text-center">
                    <Camera size={22} strokeWidth={1.75} className="mx-auto mb-1"/>
                    <p className="font-display font-bold text-sm">+{imgs.length - 5} fotos</p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div key={i} className="hidden md:block bg-n-100"/>
          )
        ))}
      </div>
      {/* Ver todas button */}
      <button onClick={() => onOpen(0)}
        className="absolute bottom-4 right-4 flex items-center gap-1.5 bg-white text-n-800 text-xs font-body font-semibold px-3 py-2 rounded-lg shadow-md hover:shadow-lg transition border border-n-200">
        <Camera size={14} strokeWidth={1.75}/>
        {imgs.length > 1 ? `Ver todas ${imgs.length} fotos` : 'Ver foto'}
      </button>
    </div>
  );
}

/* ── ListaAvaliacoes ─────────────────────────────── */
/* Resumo das notas e as tres primeiras avaliacoes. `actividade`: estilo da pagina de actividade,
   onde o titulo vem da seccao "avaliacoes" da SeccoesActividade. */
function ListaAvaliacoes({ reviews, avgRating, ratingBreakdown, op, lang, onVote, actividade = false }) {
  return (
    <div className={`grid grid-cols-1 lg:grid-cols-5 gap-6 ${actividade ? '' : 'mb-6'}`}>
      {/* Rating summary */}
      <div className="lg:col-span-2 bg-n-50 rounded-2xl p-5 border border-n-200 flex flex-col items-center justify-center">
        <p className="font-display font-extrabold text-5xl text-n-900 mb-1">{avgRating.toFixed(1)}</p>
        <StarRating rating={avgRating} size={18}/>
        <p className="text-sm font-body text-n-400 mt-2">{reviews.length} {lang==='en'?'reviews':'avaliações'}</p>
        <div className="w-full mt-4 space-y-2">
          {ratingBreakdown.map(({ r, count, pct }) => (
            <div key={r} className="flex items-center gap-2">
              <span className="text-xs font-body font-semibold text-n-600 w-3">{r}</span>
              <Star size={10} strokeWidth={1.75} className="text-sand-400 fill-sand-400 flex-shrink-0"/>
              <div className="flex-1 bg-n-200 rounded-full h-1.5">
                <div className="bg-sand-400 h-full rounded-full" style={{ width:`${pct}%` }}/>
              </div>
              <span className="text-xs text-n-400 font-body w-4 text-right">{count}</span>
            </div>
          ))}
        </div>
      </div>
      {/* Review cards */}
      <div className="lg:col-span-3 space-y-4">
        {reviews.slice(0, 3).map((r, i) => (
          <div key={i} className={`bg-white border border-n-200 ${actividade ? 'rounded-2xl' : 'rounded-xl'} p-4 shadow-sm`}>
            <div className="flex items-start justify-between mb-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-brand-100 flex items-center justify-center font-display font-bold text-brand-700 text-sm flex-shrink-0">
                  {(r.author_name||'C').charAt(0).toUpperCase()}
                </div>
                <div>
                  <p className="font-body font-semibold text-n-900 text-sm">{r.author_name||'Cliente'}</p>
                  <p className="text-xs font-body text-n-400">{r.created_at?.split('T')[0]}</p>
                </div>
              </div>
              <StarRating rating={r.rating} size={12}/>
            </div>
            {r.comment && <p className="text-sm font-body text-n-600 leading-relaxed">{r.comment}</p>}
            {r.reply_text && (
              <div className="mt-3 bg-brand-50 border border-brand-100 rounded-xl px-3 py-2.5">
                <p className="text-xs font-body font-bold text-brand-700 mb-1">{op.name}</p>
                <p className="text-xs font-body text-n-600">{r.reply_text}</p>
              </div>
            )}
            <button onClick={() => onVote(r.id)} disabled={hasVotedReview(r.id)}
              className={`mt-3 flex items-center gap-1.5 text-xs font-body font-semibold transition-colors ${hasVotedReview(r.id)?'text-brand-700 cursor-default':'text-n-400 hover:text-brand-700'}`}>
              <ThumbsUp size={13} strokeWidth={1.75} className={hasVotedReview(r.id)?'fill-brand-100':''}/>
              {lang==='en'?'Helpful':'Útil'}{r.helpful_count>0?` (${r.helpful_count})`:''}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── SimilarServices ─────────────────────────────── */
/* `semTitulo`: na pagina de actividade a seccao (titulo e id "outros") e da SeccoesActividade */
function SimilarServices({ units, slug, lang, currency, opCurrency, semTitulo = false }) {
  const navigate = useNavigate();
  if (!units?.length) return null;
  const Caixa = semTitulo ? 'div' : 'section';
  return (
    <Caixa className={semTitulo ? '' : 'py-10 border-t border-n-100'}>
      {!semTitulo && (
      <h3 className="font-display font-bold text-xl text-n-900 mb-5">
        {lang === 'en' ? 'More services' : 'Outros serviços'}
      </h3>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {units.map(u => (
          <div key={u.id} onClick={() => navigate(`/book/${slug}/servico/${u.id}`)}
            {...(semTitulo ? {
              role: 'link', tabIndex: 0,
              onKeyDown: (e) => { if (e.key === 'Enter') navigate(`/book/${slug}/servico/${u.id}`); },
            } : {})}
            className={semTitulo
              ? 'bg-white border border-n-200 rounded-2xl overflow-hidden shadow-sm hover:border-n-300 transition-colors motion-reduce:transition-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2'
              : 'bg-white border border-n-200 rounded-xl overflow-hidden hover:border-n-300 transition-colors cursor-pointer'}>
            <div className={`h-36 bg-cover bg-center ${semTitulo ? 'bg-n-100' : ''}`}
              style={u.images?.[0] ? { backgroundImage: `url(${u.images[0]})` } : (semTitulo ? undefined : { backgroundImage: `url(${FALLBACK_IMGS[0]})` })}/>
            <div className="p-3">
              <p className="font-display font-bold text-n-900 text-sm mb-1 line-clamp-1">{u.name}</p>
              {u.base_price ? (
                <p className="font-display font-bold text-brand-700 text-sm">
                  {fmtPrice(u.base_price, u.price_unit, opCurrency, currency, lang)}
                </p>
              ) : (() => {
                const startingFrom = startingFromPrice(getUnitMeta(u));
                return startingFrom ? (
                  <p className="font-display font-bold text-brand-700 text-sm">
                    {lang==='en'?'From ':'A partir de '}{fmtPrice(startingFrom, null, opCurrency, currency, lang)}
                  </p>
                ) : null;
              })()}
            </div>
          </div>
        ))}
      </div>
    </Caixa>
  );
}

/* ── Skeleton ─────────────────────────────────────── */
function SkeletonPage() {
  return (
    <div className="min-h-screen bg-n-50 animate-pulse">
      <div className="h-14 bg-white border-b border-n-200"/>
      <div className="h-[55vh] bg-n-200"/>
      <div className="max-w-6xl mx-auto px-4 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-6">
            <div className="h-8 bg-n-200 rounded w-64"/>
            <div className="h-4 bg-n-100 rounded w-full"/>
            <div className="h-4 bg-n-100 rounded w-3/4"/>
          </div>
          <div className="h-80 bg-n-200 rounded-2xl"/>
        </div>
      </div>
    </div>
  );
}

/* ── NotFound ─────────────────────────────────────── */
function NotFoundPage({ slug, lang }) {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-n-50 p-6 text-center">
      <Logo size="lg"/>
      <div className="mt-8 max-w-sm">
        <h2 className="font-display font-bold text-xl text-n-900 mb-3">
          {lang === 'en' ? 'Service not found' : 'Serviço não encontrado'}
        </h2>
        <p className="text-sm font-body text-n-500 leading-relaxed mb-6">
          {lang === 'en' ? 'This service does not exist or is no longer available.' : 'Este serviço não existe ou já não está disponível.'}
        </p>
        <button onClick={() => navigate(slug ? `/book/${slug}` : '/')}
          className="inline-flex items-center gap-2 bg-brand-700 text-white font-body font-semibold px-6 py-3 rounded-xl hover:bg-brand-500 transition-colors text-sm">
          <ChevronLeft size={16} strokeWidth={2}/>
          {lang === 'en' ? 'Back to operator' : 'Voltar ao operador'}
        </button>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════
   MAIN COMPONENT
══════════════════════════════════════════════════ */
/* Passar para um servico relacionado muda so o :id do endereco: sem recomecar, a pagina ficava com o
   mapa do servico anterior (o Leaflet so le o centro quando nasce), com o formulario de reserva a meio
   e com os dados para o Google do servico antigo no endereco do novo. A chave recomeca tudo. */
export default function ServiceDetail() {
  const { slug, id } = useParams();
  return <ServiceDetailPagina key={`${slug}/${id}`} />;
}

function ServiceDetailPagina() {
  const { slug, id } = useParams();
  const navigate     = useNavigate();
  const [searchParams] = useSearchParams();
  const isWidget     = useIsWidget(searchParams);
  useWidgetResize(isWidget);
  const refCode      = searchParams.get('ref') || null;

  const [op, setOp]           = useState(null);
  useBrandColor(op?.brand_color); /* cor da marca do operador (tailwind brand-*) */
  const [unit, setUnit]       = useState(null);
  const [related, setRelated] = useState([]);
  const [reviews, setReviews] = useState([]);
  /* classificacao propria desta experiencia (so para o Google); null com avaliacoes do operador */
  const [classificacao, setClassificacao] = useState(null);
  const [recentBookings, setRecentBookings] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [lang, setLang]       = useState(initialLang);
  const [currency, setCur]    = useState('EUR');
  const [bookOpen, setBookOpen] = useState(false);
  const [lbIdx, setLbIdx]     = useState(null);
  const [navScrolled, setNavScrolled] = useState(false);
  const [mobileMenu, setMobileMenu]   = useState(false);
  const [wishlisted, setWishlisted]   = useState(false);
  const [copied, setCopied]           = useState(false);
  const [opUnits, setOpUnits]         = useState([]); // so para restaurante -- ver useEffect abaixo
  /* Seleccao da coluna de reserva da actividade (data, hora, pessoas, modo, idioma, voucher e a
     cotacao do servidor): o ActivityModal abre com ela nos dados do cliente. */
  const [seleccao, setSeleccao]       = useState(null);
  const [recusa, setRecusa]           = useState(null); // { code } da ultima reserva recusada, para a coluna
  const dadosCliente                  = useRef(null);   // dados escritos no ActivityModal, enquanto nao houver reserva
  const [traveler, setTraveler]       = useState(null); // sessao de viajante (cookie partilhada), ver useEffect abaixo
  // Coluna de reserva fixa ao rolar (lg), sem barra de scroll propria (ver useTopoColante)
  const colunaColante = useTopoColante();

  /* Bridge de sessao com a conta de viajante -- mesmo mecanismo do
     Discover (bootstrapTravelerSession em website/discover/index.html):
     le a cookie httpOnly partilhada sd_travel_rt (dominio .saldesk.cv)
     via /traveler-auth/session, sem exigir login directo nesta app.
     Usado para pre-preencher e bloquear o email no checkout, para a
     reserva ficar sempre ligada a conta certa (GET /traveler/bookings
     liga por email). Falha silenciosamente para o caminho anonimo. */
  useEffect(() => {
    fetch(`${API}/traveler-auth/session`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then(j => { if (j?.data?.traveler) setTraveler(j.data.traveler); })
      .catch(() => {});
  }, []);

  /* ── Load data ── */
  useEffect(() => {
    Promise.all([
      fetch(`${API}/public/${slug}/units/${id}`).then(r => r.json()),
      fetch(`${API}/public/${slug}/units/${id}/reviews`).then(r => r.json()).catch(() => ({ data: [] })),
    ]).then(([unitData, revData]) => {
      if (unitData.data?.unit) {
        setOp(unitData.data.operator);
        setUnit(unitData.data.unit);
        setRelated(unitData.data.related || []);
        setRecentBookings(unitData.data.recent_bookings || 0);
        setReviews(revData.data || []);
        setClassificacao(revData.scope === 'unit' ? (revData.unit_rating || null) : null);
        document.title = `${unitData.data.unit.name} — ${unitData.data.operator.name} · SalDesk`;
      } else {
        setNotFound(true);
      }
    }).catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [slug, id]);

  /* Dados estruturados para o Google (Product + Offer + avaliacoes desta experiencia);
     sai quando a pagina muda de servico ou fecha */
  useEffect(() => {
    if (!unit || !op) return undefined;
    const dados = jsonLdExperiencia({ unit, op, classificacao, url: `${window.location.origin}/book/${slug}/servico/${id}` });
    if (!dados) return undefined;
    const el = document.createElement('script');
    el.type = 'application/ld+json';
    el.id = 'sd-jsonld';
    el.textContent = JSON.stringify(dados).replace(/</g, '\\u003c');
    document.head.appendChild(el);
    return () => { el.remove(); };
  }, [unit, op, classificacao, slug, id]);

  /* Prato/menu de degustação: o widget de reserva completo (escolha de mesa +
     pré-pedido) precisa da lista COMPLETA de unidades do operador (mesas +
     pratos), não só desta ficha -- reaproveita GET /public/:slug, o mesmo
     endpoint que PublicBooking.jsx já usa. So dispara depois de sabermos que
     o operador é um restaurante. */
  useEffect(() => {
    if (op?.operator_type !== 'restaurant') return;
    fetch(`${API}/public/${slug}`).then(r => r.json()).then(d => {
      setOpUnits(d.data?.units || []);
    }).catch(() => {});
  }, [op, slug]);

  /* ── Sticky nav ── */
  useEffect(() => {
    const h = () => setNavScrolled(window.scrollY > 60);
    window.addEventListener('scroll', h, { passive: true });
    return () => window.removeEventListener('scroll', h);
  }, []);

  function toggleLang() {
    const nl = lang === 'pt' ? 'en' : 'pt';
    setLang(nl); localStorage.setItem('sd-lang', nl);
  }

  function copyLink() {
    navigator.clipboard.writeText(window.location.href).then(() => {
      setCopied(true); setTimeout(() => setCopied(false), 2500);
    });
  }

  /* Partilhar (pagina de actividade): a folha de partilha do telemovel quando existe, senao copia o link */
  function partilhar() {
    if (typeof navigator.share === 'function') {
      navigator.share({ title: document.title, url: window.location.href }).catch(() => {});
      return;
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') copyLink();
  }

  /* Visitante anonimo (sem conta) -- um voto por browser via localStorage,
     mesmo padrao ja usado pela wishlist anonima do Conect. Actualiza o
     numero optimisticamente, sem esperar pela resposta do servidor. */
  function handleVoteHelpful(reviewId) {
    if (hasVotedReview(reviewId)) return;
    markReviewVoted(reviewId);
    setReviews(rs => rs.map(r => r.id === reviewId ? { ...r, helpful_count: (r.helpful_count || 0) + 1 } : r));
    fetch(`${API}/public/${slug}/units/${id}/reviews/${reviewId}/helpful`, { method: 'POST' }).catch(() => {});
  }

  if (loading)  return <SkeletonPage/>;
  if (notFound) return <NotFoundPage slug={slug} lang={lang}/>;

  /* ── Derived values ── */
  const imgs = unit.images?.filter(Boolean).length ? unit.images.filter(Boolean) : FALLBACK_IMGS;
  const avgRating = reviews.length ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : 0;
  const ratingBreakdown = [5,4,3,2,1].map(r => ({
    r, count: reviews.filter(rv => Math.round(rv.rating) === r).length,
    pct: reviews.length ? reviews.filter(rv => Math.round(rv.rating) === r).length / reviews.length * 100 : 0,
  }));

  /* op.operator_type e' a fonte fiavel do tipo de negocio -- unit.unit_type
     e' antes a categoria especifica escolhida no UnitForm (ex: "Double",
     "Mergulho", "Economico", "Interior"), nunca um dos 4 tipos literais, por
     isso nunca deve ser usado para esta deteccao (bug encontrado: todas as
     unidades caiam sempre no branch generico/restaurante). */
  const isActivity   = op.operator_type === 'activity';
  const isHotel      = op.operator_type === 'hotel';
  const isRentaCar   = op.operator_type === 'rentacar';
  const isRestaurant = op.operator_type === 'restaurant';
  /* Subscricao do operador inactiva: a pagina fica visivel, as reservas online fecham */
  const reservasFechadas = op.booking_open === false;

  /* Para um prato/menu de degustação, "reservar" nao abre um modal generico
     -- desloca ate ao widget de reserva completo (mesa+pre-pedido) embutido
     mais abaixo nesta mesma pagina, ver RestaurantReservationSection.
     Numa actividade leva a coluna de reserva (#reserva), como a barra do telemovel:
     o modal so abre a partir do "Reservar" da coluna, ja com a seleccao. */
  function handleReservarClick() {
    if (reservasFechadas && !isActivity && !isRestaurant) {
      document.querySelector('[data-testid="reservas-fechadas"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (isRestaurant) {
      document.getElementById('servicos')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (isActivity) {
      irParaReserva();
    } else {
      setBookOpen(true);
    }
  }

  const unitMeta = getUnitMeta(unit);
  const amenities = Array.isArray(unitMeta.amenities) ? unitMeta.amenities.filter(Boolean) : [];
  const includedItems = Array.isArray(unitMeta.included_items)
    ? unitMeta.included_items.filter(it => it?.label?.trim())
    : [];
  const importantInfo = unitMeta.important_info || '';

  const typeBadge = {
    activity:   { pt:'Actividade',  en:'Activity',      icon:<Compass size={12} strokeWidth={1.75}/> },
    hotel:      { pt:'Alojamento',  en:'Accommodation', icon:<Building size={12} strokeWidth={1.75}/> },
    rentacar:   { pt:'Viatura',     en:'Vehicle',       icon:<Car size={12} strokeWidth={1.75}/> },
    restaurant: unit.unit_type === 'tasting_menu'
      ? { pt:'Menu Degustação', en:'Tasting Menu', icon:<Utensils size={12} strokeWidth={1.75}/> }
      : { pt:'Prato',           en:'Dish',          icon:<Utensils size={12} strokeWidth={1.75}/> },
  }[op.operator_type] || { pt:'Serviço', en:'Service', icon:<Compass size={12} strokeWidth={1.75}/> };

  const priceSuffix = {
    night:   lang==='en'?'/noite':'/noite',
    day:     lang==='en'?'/day':'/dia',
    hour:    lang==='en'?'/hour':'/hora',
    session: lang==='en'?'/session':'/sessão',
    person:  lang==='en'?'/person':'/pessoa',
  }[unit.price_unit] || '';

  /* Sem preco por pessoa (base_price), um tour pode ainda ter preco
     privado/por escaloes configurado -- mostra "A partir de EUR X" em vez
     de "Consultar", pedido real de um operador (Logan Tours) cujo preco e
     so por escalao/privado, nunca por pessoa. */
  const startingFrom = isActivity && !unit.base_price ? startingFromPrice(unitMeta) : null;
  const displayPrice = unit.base_price
    ? fmtPrice(unit.base_price, unit.price_unit, op.currency||'EUR', currency, lang)
    : (startingFrom ? `${lang==='en'?'From ':'A partir de '}${fmtPrice(startingFrom, null, op.currency||'EUR', currency, lang)}` : null);
  const rawPrice     = fmtRaw(unit.base_price, op.currency||'EUR', currency);

  /* Coluna de reserva da actividade: o preco "Desde" (por pessoa, ou por grupo quando so ha
     preco privado) e o formatador da pagina para as linhas do /quote. "Reservar" entrega a
     seleccao inteira ao modal de hoje, que abre nos dados do cliente. */
  const formatarPrecoReserva = (v) => fmtExato(v, op.currency||'EUR', currency, lang);
  /* Com opcoes, as opcoes substituem a tabela de precos: "Desde" e a opcao mais barata (coluna e
     barra do telemovel), nunca um base_price que tenha ficado para tras */
  const opcaoDesde = opcaoMaisBarata(unitMeta);
  const desdeReserva = opcaoDesde
    ? { valor: opcaoDesde.price, porGrupo: opcaoDesde.type === 'per_group' }
    : unit.base_price
      ? { valor: Number(unit.base_price), porGrupo: false }
      : { valor: startingFromPrice(unitMeta), porGrupo: true };
  function reservarSeleccao(s) {
    setSeleccao(s);
    setBookOpen(true);
  }
  function voltarAColuna() {
    setBookOpen(false);
    setSeleccao(null);
  }
  function fecharReserva() {
    dadosCliente.current = null;
    voltarAColuna();
  }
  const currSymbol   = currency === 'CVE' ? 'CVE' : '€';

  const whatsappUrl = op.whatsapp
    ? `https://wa.me/${op.whatsapp.replace(/\D/g,'')}?text=${encodeURIComponent(lang==='en'?`Hello, I'm interested in "${unit.name}" on SalDesk.`:`Olá, tenho interesse no serviço "${unit.name}" no SalDesk.`)}`
    : null;

  /* ── Pagina completa de actividade: dados das seccoes (utils/paginaActividade) e os blocos de
     sempre (itinerario com mapa, ponto de encontro com mapa, avaliacoes, outros servicos), que
     entram na SeccoesActividade pela ordem da spec. ── */
  const metaActividade = isActivity ? metaDaActividade(unit, unitMeta, lang) : unitMeta;
  const tituloActividade = (lang === 'en' && typeof unitMeta.name_en === 'string' && unitMeta.name_en.trim()) || unit.name;
  const factos = isActivity ? factosActividade(unit, metaActividade, lang) : [];
  const idsSeccoes = isActivity ? seccoesActividade({ meta: metaActividade, op, reviews, related, lang, unit }) : [];
  const blocosActividade = isActivity ? {
    /* Paragens do itinerario; sem NENHUMA dentro de Cabo Verde (0,0 = campos nunca preenchidos)
       fica so a lista, sem mapa vazio nem pin inventado */
    itinerario: (() => {
      const paragens = (Array.isArray(unitMeta.stops) ? unitMeta.stops : []).filter(s => s && typeof s.name === 'string' && s.name.trim());
      if (!paragens.length) return null;
      const stopsWithCoords = paragens.filter(s => s.lat !== null && s.lat !== '' && s.lng !== null && s.lng !== ''
        && dentroDeCaboVerde(Number(s.lat), Number(s.lng)));
      return (
        <div className={`grid grid-cols-1 ${stopsWithCoords.length>0?'lg:grid-cols-2':''} gap-6`}>
          <ol className="space-y-4">
            {paragens.map((s, i) => (
              <li key={i} className="flex items-start gap-3">
                <span className="shrink-0 w-7 h-7 rounded-full bg-brand-700 text-white text-xs font-body font-bold flex items-center justify-center mt-0.5" aria-hidden="true">{i+1}</span>
                <div className="min-w-0">
                  <p className="font-body font-semibold text-n-800 text-sm">{lang==='en'&&s.name_en?s.name_en:s.name}</p>
                  {(lang==='en'&&s.desc_en?s.desc_en:s.desc) && (
                    <p className="text-sm font-body text-n-500 mt-0.5 leading-relaxed">{lang==='en'&&s.desc_en?s.desc_en:s.desc}</p>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {stopsWithCoords.length > 0 && (
            <div className="h-72 rounded-2xl overflow-hidden border border-n-200 isolate">
              <MapContainer center={[Number(stopsWithCoords[0].lat), Number(stopsWithCoords[0].lng)]} zoom={12} style={{ height:'100%', width:'100%' }} scrollWheelZoom={false}>
                <TileLayer attribution='&copy; OpenStreetMap contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"/>
                {stopsWithCoords.map((s, i) => (
                  <Marker key={i} position={[Number(s.lat), Number(s.lng)]} icon={stopDivIcon(paragens.indexOf(s)+1)}>
                    <Popup>{lang==='en'&&s.name_en?s.name_en:s.name}</Popup>
                  </Marker>
                ))}
              </MapContainer>
            </div>
          )}
        </div>
      );
    })(),
    /* Ponto de encontro: texto do operador e, com coordenadas (units.lat/lng, marcadas no mapa do
       formulario), um mapa pequeno e o link para o Google Maps. Nunca inventa uma localizacao. */
    encontro: (() => {
      const { texto, la, ln, temPonto } = pontoEncontroDe(unit, unitMeta);
      if (!texto && !temPonto) return null;
      return (
        <div className={`grid grid-cols-1 ${temPonto?'lg:grid-cols-2':''} gap-6 items-start`}>
          <div className="space-y-3">
            {texto && <p className="font-body text-n-800 text-base leading-relaxed">{texto}</p>}
            {unitMeta.pickup_included === true && (
              <p className="font-body text-sm text-n-600">{lang==='en'?'Hotel pickup is included.':'A recolha no hotel está incluída.'}</p>
            )}
            {temPonto && (
              <a href={`https://www.google.com/maps/search/?api=1&query=${la},${ln}`} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-sm font-body font-semibold text-brand-700 hover:text-brand-800 underline underline-offset-2 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                {lang==='en'?'Open in Google Maps':'Abrir no Google Maps'}
              </a>
            )}
          </div>
          {temPonto && (
            <div className="h-56 rounded-2xl overflow-hidden border border-n-200 isolate">
              <MapContainer center={[la, ln]} zoom={14} style={{ height:'100%', width:'100%' }} scrollWheelZoom={false}>
                <TileLayer attribution='&copy; OpenStreetMap contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"/>
                <Marker position={[la, ln]} icon={pontoEncontroIcon}>
                  <Popup>{texto || (lang==='en'?'Meeting point':'Ponto de encontro')}</Popup>
                </Marker>
              </MapContainer>
            </div>
          )}
        </div>
      );
    })(),
    avaliacoes: reviews.length > 0
      ? <ListaAvaliacoes reviews={reviews} avgRating={avgRating} ratingBreakdown={ratingBreakdown} op={op} lang={lang} onVote={handleVoteHelpful} actividade/>
      : null,
    outros: <SimilarServices units={related} slug={slug} lang={lang} currency={currency} opCurrency={op.currency||'EUR'} semTitulo/>,
  } : {};

  /* ── RENDER ── */
  return (
    /* Sem min-h-screen em modo widget: "100vh" reflecte a altura do
       proprio iframe, que e definida pelo pai a partir do resize
       reportado por useWidgetResize() -- usar min-height:100vh aqui
       criava um loop de realimentacao (a altura reportada crescia
       porque o iframe tinha acabado de crescer). */
    <div className={isWidget ? 'bg-white' : 'min-h-screen bg-white'}>

      {/* ── Navbar ── */}
      {!isWidget && (
      <nav className={`fixed top-0 left-0 right-0 z-40 transition duration-300 ${navScrolled ? 'bg-white shadow-md' : 'bg-white/95 backdrop-blur-sm border-b border-n-100'}`}>
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          {/* Logo + breadcrumb — mesmo logo do Conect, breadcrumb mantido
              (util nesta pagina de detalhe, ausente no Conect por nao ter
              para onde recuar). */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button onClick={() => { window.location.href = 'https://saldesk.cv/discover/'; }} className="flex-shrink-0">
              <Logo size="sm"/>
            </button>
            <div className="hidden sm:flex items-center gap-1.5 text-xs font-body text-n-400 min-w-0 border-l border-n-200 pl-2.5">
              <button onClick={() => navigate(`/book/${slug}`)} className="text-brand-600 hover:text-brand-700 font-semibold truncate max-w-[120px]">
                {op.name}
              </button>
              <ChevronRight size={12} strokeWidth={2} className="text-n-300 flex-shrink-0"/>
              <span className="text-n-500 truncate max-w-[120px]">{unit.name}</span>
            </div>
          </div>

          {/* Right actions — mesmo conjunto do Conect (moeda / idioma / as
              minhas reservas / perfil), so acrescentado ao que ja existia. */}
          <div className="flex items-center gap-2 flex-shrink-0">
            <button onClick={() => setCur(c => c==='EUR'?'CVE':'EUR')}
              className="hidden sm:block text-xs font-body font-bold border border-n-200 text-n-600 rounded-full px-3 py-1.5 hover:border-brand-700 hover:text-brand-700 transition-colors">
              {currency}
            </button>
            <button onClick={toggleLang}
              className="hidden sm:flex items-center gap-1 text-xs font-body font-bold border border-n-200 text-n-600 rounded-full px-3 py-1.5 hover:border-brand-700 hover:text-brand-700 transition-colors">
              <Globe size={12} strokeWidth={1.75}/>
              {lang === 'pt' ? 'EN' : 'PT'}
            </button>
            <button onClick={() => navigate('/viajante')} title={lang==='en'?'My bookings':'As minhas reservas'}
              className="w-9 h-9 rounded-full border border-n-200 text-n-500 flex items-center justify-center hover:border-brand-700 hover:text-brand-700 transition-colors">
              <ShoppingBag size={16} strokeWidth={1.75}/>
            </button>
            <button onClick={() => navigate(traveler ? '/viajante' : '/viajante/entrar')} title={lang==='en'?'Profile':'Perfil'}
              className="w-9 h-9 rounded-full border border-n-200 text-n-500 flex items-center justify-center hover:border-brand-700 hover:text-brand-700 transition-colors">
              <User size={16} strokeWidth={1.75}/>
            </button>
            <button onClick={handleReservarClick}
              className="hidden sm:flex items-center gap-1.5 bg-brand-700 text-white text-sm font-body font-semibold px-4 py-2 rounded-full hover:bg-brand-500 transition-colors">
              <Calendar size={14} strokeWidth={1.75}/>
              {lang === 'en' ? 'Book Now' : 'Reservar'}
            </button>
          </div>
        </div>
      </nav>
      )}

      {/* ── Alojamento e viatura: a ficha de sempre ── */}
      {!isActivity && (<>
      {/* ── Hero Gallery ── */}
      <div className={isWidget ? '' : 'pt-14'}>
        <HeroGallery images={imgs} unitName={unit.name} onOpen={i => setLbIdx(i)}/>
      </div>

      {/* ── Main layout ── */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">

          {/* ══ LEFT COLUMN ══ */}
          <div className="lg:col-span-2 space-y-10">

            {/* ── Header ── */}
            <div>
              {/* Type badge + actions */}
              <div className="flex items-start justify-between gap-4 mb-3">
                <div className="flex flex-wrap gap-2">
                  <span className="flex items-center gap-1.5 bg-brand-50 text-brand-700 text-xs font-body font-bold px-3 py-1 rounded-full border border-brand-100">
                    {typeBadge.icon}
                    {lang === 'en' ? typeBadge.en : typeBadge.pt}
                  </span>
                  {unit.capacity && !isRestaurant && (
                    <span className="flex items-center gap-1 bg-n-50 text-n-600 text-xs font-body font-semibold px-3 py-1 rounded-full border border-n-200">
                      <Users size={11} strokeWidth={1.75}/>
                      {lang==='en'?`Up to ${unit.capacity}`:` Até ${unit.capacity} pessoas`}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button onClick={() => setWishlisted(w => !w)}
                    className={`w-9 h-9 rounded-full border flex items-center justify-center transition-colors ${wishlisted?'bg-red-50 border-red-200 text-red-500':'border-n-200 text-n-400 hover:border-n-300'}`}>
                    <Heart size={16} strokeWidth={1.75} className={wishlisted?'fill-red-500':''}/>
                  </button>
                  <button onClick={copyLink}
                    className="w-9 h-9 rounded-full border border-n-200 text-n-400 flex items-center justify-center hover:border-n-300 transition-colors">
                    {copied ? <Check size={16} strokeWidth={2} className="text-green-600"/> : <Share2 size={16} strokeWidth={1.75}/>}
                  </button>
                </div>
              </div>

              {/* Name */}
              <h1 className="font-display font-extrabold text-3xl sm:text-4xl text-n-900 tracking-tight mb-3 leading-tight">
                {unit.name}
              </h1>
              {getUnitShortDescription(unit, lang) && (
                <p className="font-body text-n-600 text-base sm:text-lg leading-relaxed mb-4 max-w-2xl">
                  {getUnitShortDescription(unit, lang)}
                </p>
              )}

              {/* Rating + location */}
              <div className="flex flex-wrap items-center gap-4 mb-4">
                {avgRating > 0 ? (
                  <div className="flex items-center gap-2">
                    <StarRating rating={avgRating} size={15}/>
                    <span className="font-display font-bold text-n-800 text-sm">{avgRating.toFixed(1)}</span>
                    <span className="text-n-400 text-sm font-body">({reviews.length} {lang==='en'?'reviews':'avaliações'})</span>
                  </div>
                ) : (
                  <span className="text-xs font-body font-semibold text-n-400 bg-n-50 px-3 py-1 rounded-full border border-n-200">{lang==='en'?'New':'Novo'}</span>
                )}
                {op.address && (
                  <div className="flex items-center gap-1.5 text-n-500 text-sm font-body">
                    <MapPin size={14} strokeWidth={1.75} className="text-brand-500"/>
                    {op.address}
                  </div>
                )}
                <div className="flex items-center gap-1.5 text-n-500 text-sm font-body">
                  <Globe size={14} strokeWidth={1.75} className="text-brand-500"/>
                  PT · EN
                </div>
              </div>

              {/* Quick badges */}
              <div className="flex flex-wrap gap-2">
                {unit.price_unit && (
                  <span className="flex items-center gap-1.5 bg-n-50 border border-n-200 text-n-600 text-xs font-body font-semibold px-3 py-1.5 rounded-full">
                    <Clock size={12} strokeWidth={1.75}/>
                    {isHotel && (lang==='en'?'Per night':'Por noite')}
                    {isRentaCar && (lang==='en'?'Per day':'Por dia')}
                    {isRestaurant && (lang==='en'?'Per person':'Por pessoa')}
                  </span>
                )}
                {unit.capacity && !isRestaurant && (
                  <span className="flex items-center gap-1.5 bg-n-50 border border-n-200 text-n-600 text-xs font-body font-semibold px-3 py-1.5 rounded-full">
                    <Users size={12} strokeWidth={1.75}/>
                    {lang==='en'?`Capacity: ${unit.capacity}`:`Capacidade: ${unit.capacity}`}
                  </span>
                )}
                {isRestaurant && unitMeta.category && MENU_CATEGORY_LABELS[unitMeta.category] && (
                  <span className="flex items-center gap-1.5 bg-brand-50 border border-brand-100 text-brand-700 text-xs font-body font-semibold px-3 py-1.5 rounded-full">
                    {lang==='en'?MENU_CATEGORY_LABELS[unitMeta.category].en:MENU_CATEGORY_LABELS[unitMeta.category].pt}
                  </span>
                )}
                {isRestaurant && !!unitMeta.daily_special?.[String(diaSemanaCaboVerde())] && (
                  <span className="flex items-center gap-1.5 bg-brand-50 border border-brand-100 text-brand-700 text-xs font-body font-semibold px-3 py-1.5 rounded-full">
                    {lang==='en'?"Today's special":'Prato do dia'}
                  </span>
                )}
                {isRestaurant && unitMeta.diets?.map(d => (
                  <span key={d} className="flex items-center gap-1.5 bg-[#ECFDF5] border border-[#BBF7D0] text-[#1A7A4A] text-xs font-body font-semibold px-3 py-1.5 rounded-full">
                    {lang==='en'?MENU_DIET_LABELS[d]?.en||d:MENU_DIET_LABELS[d]?.pt||d}
                  </span>
                ))}
                {isRestaurant && unitMeta.allergens?.map(a => (
                  <span key={a} className="flex items-center gap-1.5 bg-[#FEF2F2] border border-red-100 text-error text-xs font-body font-semibold px-3 py-1.5 rounded-full">
                    {lang==='en'?MENU_ALLERGEN_LABELS[a]?.en||a:MENU_ALLERGEN_LABELS[a]?.pt||a}
                  </span>
                ))}
              </div>

              {/* CTA inline — so em modo widget: a sidebar com o botao "Reservar"
                  e' desktop-only (lg:) e a barra fixa mobile fica ancorada ao fundo
                  do iframe redimensionado (ate 1600px, ver useWidgetResize), nao ao
                  ecra visivel — sem isto o botao de reserva fica inalcancavel. */}
              {isWidget && reservasFechadas && <div className="mt-5"><AvisoReservasFechadas op={op} lang={lang}/></div>}
              {isWidget && !reservasFechadas && (
                <button onClick={handleReservarClick}
                  className="w-full mt-5 bg-brand-700 text-white font-body font-bold py-3.5 rounded-xl flex items-center justify-center gap-2 hover:bg-brand-500 transition-colors text-sm shadow-sm">
                  <Calendar size={16} strokeWidth={1.75}/>
                  {lang==='en'?'Book Now':'Reservar agora'}
                  {displayPrice && <span className="opacity-90 font-semibold">· {displayPrice}</span>}
                </button>
              )}
            </div>

            {/* ── Sobre este serviço ── */}
            {getUnitDescription(unit, lang) && (
              <div className="pb-10 border-b border-n-100">
                <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-3">
                  {lang==='en'?'About this service':'Sobre este serviço'}
                </p>
                <p className="font-body text-n-600 leading-relaxed text-base whitespace-pre-line">{getUnitDescription(unit, lang)}</p>

                {/* Highlights grid — type-specific */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6">
                  {isHotel && [
                    { icon:<Shield size={20} strokeWidth={1.75}/>, pt:'Limpeza diária', en:'Daily cleaning' },
                    { icon:<Globe size={20} strokeWidth={1.75}/>, pt:'Wi-Fi incluído', en:'Wi-Fi included' },
                    { icon:<Check size={20} strokeWidth={1.75}/>, pt:'Check-in flexível', en:'Flexible check-in' },
                  ].map((h,i) => (
                    <div key={i} className="flex items-start gap-3 p-4 bg-brand-50 rounded-xl border border-brand-100">
                      <div className="w-9 h-9 bg-brand-100 rounded-lg flex items-center justify-center text-brand-700 flex-shrink-0">{h.icon}</div>
                      <p className="font-body font-semibold text-n-800 text-sm leading-snug mt-1">{lang==='en'?h.en:h.pt}</p>
                    </div>
                  ))}
                  {isRentaCar && [
                    { icon:<Shield size={20} strokeWidth={1.75}/>, pt:'Seguro incluído', en:'Insurance included' },
                    { icon:<MapPin size={20} strokeWidth={1.75}/>, pt:'Entrega em qualquer local', en:'Delivery anywhere' },
                    { icon:<Clock size={20} strokeWidth={1.75}/>, pt:'Disponível 24h', en:'Available 24h' },
                  ].map((h,i) => (
                    <div key={i} className="flex items-start gap-3 p-4 bg-brand-50 rounded-xl border border-brand-100">
                      <div className="w-9 h-9 bg-brand-100 rounded-lg flex items-center justify-center text-brand-700 flex-shrink-0">{h.icon}</div>
                      <p className="font-body font-semibold text-n-800 text-sm leading-snug mt-1">{lang==='en'?h.en:h.pt}</p>
                    </div>
                  ))}
                  {isRestaurant && [
                    { icon:<Utensils size={20} strokeWidth={1.75}/>, pt:'Cozinha local', en:'Local cuisine' },
                    { icon:<Users size={20} strokeWidth={1.75}/>, pt:'Grupos e eventos', en:'Groups & events' },
                    { icon:<Shield size={20} strokeWidth={1.75}/>, pt:'Reserva confirmada', en:'Confirmed booking' },
                  ].map((h,i) => (
                    <div key={i} className="flex items-start gap-3 p-4 bg-brand-50 rounded-xl border border-brand-100">
                      <div className="w-9 h-9 bg-brand-100 rounded-lg flex items-center justify-center text-brand-700 flex-shrink-0">{h.icon}</div>
                      <p className="font-body font-semibold text-n-800 text-sm leading-snug mt-1">{lang==='en'?h.en:h.pt}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── O que está incluído (menu de degustação) ── */}
            {isRestaurant && unit.unit_type === 'tasting_menu' && unitMeta.items?.length > 0 && (
              <div className="pb-10 border-b border-n-100">
                <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-4">
                  {lang==='en'?'What\'s included':'O que está incluído'}
                </p>
                <div className="space-y-2">
                  {unitMeta.items.map((it, i) => (
                    <div key={i} className="flex items-center gap-2.5 p-3 rounded-xl border border-n-200 bg-n-50">
                      <Check size={15} strokeWidth={2} className="text-brand-600 flex-shrink-0"/>
                      <span className="text-sm font-body font-medium text-n-700">{it.name_pt}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── Comodidades ── configurado pelo operador (UnitForm), nunca inventado */}
            {amenities.length > 0 && (
              <div className="pb-10 border-b border-n-100">
                <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-4">
                  {lang==='en'?'Amenities':'Comodidades'}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {amenities.map((a, i) => (
                    <div key={i} className="flex items-center gap-2.5 p-3 rounded-xl border border-n-200 bg-n-50">
                      <Check size={15} strokeWidth={2} className="text-brand-600 flex-shrink-0"/>
                      <span className="text-sm font-body font-medium text-n-700">{a}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── O que está incluído ── configurado pelo operador (UnitForm);
                secção fica escondida se nada foi configurado, nunca mostra
                uma lista generica que pode nao corresponder ao servico real. */}
            {/* Incluido e nao incluido em blocos separados (pedido real da
                Logan Tours: entradas e almoco costumam ficar fora do preco e
                precisam de estar claros). Cada bloco so aparece se tiver itens. */}
            {[{ inc: true,  title: lang==='en'?'What\'s included':'O que está incluído' },
              { inc: false, title: lang==='en'?'Not included':'Não incluído' }].map(({ inc, title }) => {
              const group = includedItems.filter(it => !!it.included === inc);
              if (group.length === 0) return null;
              return (
                <div key={String(inc)} className="pb-10 border-b border-n-100">
                  <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-4">{title}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {group.map((item, i) => (
                      <div key={i} className={`flex items-center gap-3 p-3 rounded-xl border ${inc?'bg-green-50 border-green-100':'bg-n-50 border-n-200'}`}>
                        {inc
                          ? <Check size={16} strokeWidth={2} className="text-green-600 flex-shrink-0"/>
                          : <X size={16} strokeWidth={2} className="text-n-400 flex-shrink-0"/>}
                        <span className={`text-sm font-body font-medium ${inc?'text-green-800':'text-n-500'}`}>
                          {item.label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

            {/* ── Informação importante ── texto livre do operador (UnitForm) */}
            {importantInfo && (
              <div className="pb-10 border-b border-n-100">
                <div className="flex items-start gap-2 bg-amber-50 border border-amber-100 rounded-xl p-4">
                  <AlertCircle size={16} strokeWidth={1.75} className="text-amber-600 flex-shrink-0 mt-0.5"/>
                  <p className="text-sm font-body text-amber-800">{importantInfo}</p>
                </div>
              </div>
            )}

            {/* ── Avaliações ── */}
            {reviews.length > 0 && (
              <div className="pb-10 border-b border-n-100">
                <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-4">
                  {lang==='en'?'Customer reviews':'Avaliações dos clientes'}
                </p>
                <ListaAvaliacoes reviews={reviews} avgRating={avgRating} ratingBreakdown={ratingBreakdown} op={op} lang={lang} onVote={handleVoteHelpful}/>
              </div>
            )}

            {/* ── Política de cancelamento ──
                Texto real configurado pelo operador (Definições > Perfil) --
                deixou de ser um texto fixo identico para todos, que nem
                sempre era verdade (exigido pelo checklist de validacao de
                site da SISP). Sem nada configurado, mostra um aviso honesto
                em vez de inventar uma politica. */}
            <div className="pb-10 border-b border-n-100">
              <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-4">
                {lang==='en'?'Cancellation policy':'Política de cancelamento'}
              </p>
              {textoPoliticaCancelamento(op, lang) ? (
                <div className="flex items-start gap-3 p-4 bg-n-50 border border-n-200 rounded-xl">
                  <RotateCcw size={18} strokeWidth={1.75} className="text-brand-700 flex-shrink-0 mt-0.5"/>
                  <p className="font-body text-sm text-n-700 whitespace-pre-wrap">
                    {textoPoliticaCancelamento(op, lang)}
                  </p>
                </div>
              ) : (
                <div className="flex items-start gap-3 p-4 bg-amber-50 border border-amber-100 rounded-xl">
                  <AlertCircle size={18} strokeWidth={1.75} className="text-amber-600 flex-shrink-0 mt-0.5"/>
                  <p className="font-body text-sm text-amber-800">
                    {lang==='en'
                      ?'This operator has not yet defined a cancellation policy. Contact them directly before booking.'
                      :'Este operador ainda não definiu uma política de cancelamento. Contacte-o directamente antes de reservar.'}
                  </p>
                </div>
              )}
            </div>

            {/* ── Localização (morada do operador) ── */}
            <div className="pb-10 border-b border-n-100">
              <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-4">
                {lang==='en'?'Location':'Localização'}
              </p>
              <div className="relative h-44 rounded-2xl overflow-hidden bg-brand-50 border border-brand-100 cursor-pointer group"
                onClick={() => window.open(`https://maps.google.com?q=${encodeURIComponent((op.address||op.islands?.name||'Cabo Verde')+' Cabo Verde')}`, '_blank')}>
                <img src="https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=800&q=75" alt="Map" className="w-full h-full object-cover"/>
                <div className="absolute inset-0 bg-brand-900/35 group-hover:bg-brand-900/25 transition-colors"/>
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="bg-white rounded-xl px-4 py-3 text-center shadow-xl">
                    <MapPin size={20} strokeWidth={1.75} className="text-brand-700 mx-auto mb-1"/>
                    <p className="font-display font-bold text-n-900 text-sm">{op.address||(op.islands?.name ? `${op.islands.name}, Cabo Verde` : 'Cabo Verde')}</p>
                    <p className="text-xs font-body text-brand-600 mt-1 flex items-center gap-1 justify-center">
                      <ExternalLink size={10} strokeWidth={1.75}/>
                      {lang==='en'?'Open in Google Maps':'Abrir no Google Maps'}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* ── Partilhar ── */}
            <div className="pb-10 border-b border-n-100">
              <p className="text-xs font-body font-bold text-brand-700 uppercase tracking-widest mb-4">
                {lang==='en'?'Share this service':'Partilhar este serviço'}
              </p>
              <div className="flex flex-wrap gap-3">
                {whatsappUrl && (
                  <a href={`https://wa.me/?text=${encodeURIComponent(`${unit.name} — ${op.name}: ${window.location.href}`)}`}
                    target="_blank" rel="noopener noreferrer"
                    className="flex items-center gap-2 bg-[#25D366] text-white text-sm font-body font-semibold px-5 py-2.5 rounded-xl hover:opacity-90 transition-opacity">
                    <MessageCircle size={16} strokeWidth={1.75}/>
                    WhatsApp
                  </a>
                )}
                <a href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(window.location.href)}`}
                  target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-2 bg-[#1877F2] text-white text-sm font-body font-semibold px-5 py-2.5 rounded-xl hover:opacity-90 transition-opacity">
                  <Share2 size={16} strokeWidth={1.75}/>
                  Facebook
                </a>
                <button onClick={copyLink}
                  className="flex items-center gap-2 border-2 border-n-200 text-n-700 text-sm font-body font-semibold px-5 py-2.5 rounded-xl hover:border-brand-700 hover:text-brand-700 transition-colors">
                  {copied ? <Check size={16} strokeWidth={2} className="text-green-600"/> : <Copy size={16} strokeWidth={1.75}/>}
                  {copied ? (lang==='en'?'Copied!':'Copiado!') : (lang==='en'?'Copy link':'Copiar link')}
                </button>
              </div>
            </div>

            {/* ── Serviços similares ── */}
            <SimilarServices units={related} slug={slug} lang={lang} currency={currency} opCurrency={op.currency||'EUR'}/>
          </div>

          {/* ══ RIGHT COLUMN — Sticky booking card ══ */}
          <div className="lg:col-span-1">
            <div className="sticky top-20">
              <div className="bg-white border-2 border-n-200 rounded-2xl shadow-xl overflow-hidden">

                {/* Price header */}
                <div className="px-5 pt-5 pb-4 border-b border-n-100">
                  <div className="flex items-end justify-between mb-2">
                    <div>
                      {displayPrice ? (
                        <p className="font-display font-extrabold text-2xl text-brand-700 leading-none">
                          {displayPrice}
                        </p>
                      ) : (
                        <p className="font-display font-bold text-lg text-n-500">{lang==='en'?'On request':'Consultar'}</p>
                      )}
                    </div>
                    {/* CVE/EUR toggle */}
                    <div className="flex items-center gap-1 bg-n-100 rounded-full p-0.5">
                      <button onClick={() => setCur('EUR')} className={`text-xs font-body font-bold px-3 py-1 rounded-full transition-colors ${currency==='EUR'?'bg-brand-700 text-white':'text-n-500'}`}>EUR</button>
                      <button onClick={() => setCur('CVE')} className={`text-xs font-body font-bold px-3 py-1 rounded-full transition-colors ${currency==='CVE'?'bg-brand-700 text-white':'text-n-500'}`}>CVE</button>
                    </div>
                  </div>
                  {avgRating > 0 && (
                    <div className="flex items-center gap-1.5">
                      <StarRating rating={avgRating} size={12}/>
                      <span className="text-xs font-body text-n-500">{avgRating.toFixed(1)} · {reviews.length} {lang==='en'?'reviews':'avaliações'}</span>
                    </div>
                  )}
                </div>

                {/* Quick info */}
                <div className="px-5 py-4 border-b border-n-100 space-y-2.5">
                  {unit.capacity && !isRestaurant && (
                    <div className="flex items-center justify-between text-sm font-body">
                      <span className="text-n-500 flex items-center gap-2"><Users size={14} strokeWidth={1.75} className="text-brand-500"/>{lang==='en'?'Capacity':'Capacidade'}</span>
                      <span className="font-semibold text-n-800">{lang==='en'?`Up to ${unit.capacity} people`:`Até ${unit.capacity} pessoas`}</span>
                    </div>
                  )}
                  {isHotel && (
                    <div className="flex items-center justify-between text-sm font-body">
                      <span className="text-n-500 flex items-center gap-2"><Clock size={14} strokeWidth={1.75} className="text-brand-500"/>Check-in</span>
                      <span className="font-semibold text-n-800">14:00</span>
                    </div>
                  )}
                  {isRentaCar && (
                    <div className="flex items-center justify-between text-sm font-body">
                      <span className="text-n-500 flex items-center gap-2"><MapPin size={14} strokeWidth={1.75} className="text-brand-500"/>{lang==='en'?'Pickup':'Levantamento'}</span>
                      <span className="font-semibold text-n-800">{lang==='en'?'On request':'A combinar'}</span>
                    </div>
                  )}
                  {op.phone && (
                    <div className="flex items-center justify-between text-sm font-body">
                      <span className="text-n-500 flex items-center gap-2"><Phone size={14} strokeWidth={1.75} className="text-brand-500"/>{lang==='en'?'Contact':'Contacto'}</span>
                      <a href={`tel:${op.phone}`} className="font-semibold text-brand-700 hover:underline">{op.phone}</a>
                    </div>
                  )}
                </div>

                {/* Urgency — so mostra com reservas reais dos ultimos 30 dias (recentBookings,
                    vindo do backend); nunca fabrica um numero quando nao ha nenhuma reserva.
                    Para um prato, reservations nunca referencia o seu unit_id (reservas de
                    restaurante sao sempre contra uma mesa) -- seria sempre 0, por isso esconde-se
                    em vez de mostrar um "0 reservas" enganoso/negativo. */}
                {!isRestaurant && recentBookings > 0 && (
                  <div className="px-5 py-3 border-b border-n-100 bg-amber-50">
                    <p className="text-xs font-body font-semibold text-amber-700">
                      <span className="font-bold">{recentBookings}</span> {lang==='en'?'bookings this month':'reservas este mês'}
                    </p>
                  </div>
                )}

                {/* CTA buttons */}
                <div className="px-5 py-5 space-y-3">
                  {reservasFechadas ? <AvisoReservasFechadas op={op} lang={lang}/> : (
                  <button onClick={handleReservarClick}
                    className="w-full bg-brand-700 text-white font-body font-bold py-4 rounded-xl flex items-center justify-center gap-2 hover:bg-brand-500 transition-colors text-base shadow-sm hover:shadow-md">
                    <Calendar size={18} strokeWidth={1.75}/>
                    {lang==='en'?'Book Now':'Reservar agora'}
                  </button>
                  )}
                  <p className="text-center text-xs font-body text-n-400">
                    {lang==='en'?'No charge now — confirm details first':'Sem cobrança agora — confirme os detalhes'}
                  </p>
                  {whatsappUrl && (
                    <a href={whatsappUrl} target="_blank" rel="noopener noreferrer"
                      className="w-full border-2 border-n-200 text-n-700 font-body font-semibold py-3 rounded-xl flex items-center justify-center gap-2 hover:border-brand-700 hover:text-brand-700 transition-colors text-sm">
                      <MessageCircle size={16} strokeWidth={1.75}/>
                      {lang==='en'?'Contact operator':'Contactar operador'}
                    </a>
                  )}
                </div>

                {/* Trust badges */}
                <div className="px-5 pb-5 grid grid-cols-3 gap-2">
                  {[
                    { icon:<Shield size={14} strokeWidth={1.75}/>, pt:'Verificado', en:'Verified' },
                    { icon:<CreditCard size={14} strokeWidth={1.75}/>, pt:'Pagamento seguro', en:'Secure payment' },
                    { icon:<RotateCcw size={14} strokeWidth={1.75}/>, pt:'Cancelamento', en:'Free cancel' },
                  ].map((b,i) => (
                    <div key={i} className="flex flex-col items-center gap-1 text-center">
                      <div className="w-7 h-7 rounded-full bg-brand-50 flex items-center justify-center text-brand-700">{b.icon}</div>
                      <p className="text-xs font-body text-n-400 leading-tight">{lang==='en'?b.en:b.pt}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Operator info card */}
              <div className="mt-4 bg-n-50 border border-n-200 rounded-xl p-4">
                <div className="flex items-center gap-3 mb-3">
                  {op.logo_url ? (
                    <img src={op.logo_url} alt={op.name} className="w-10 h-10 rounded-full object-cover border border-n-200"/>
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-brand-100 flex items-center justify-center font-display font-bold text-brand-700 text-sm flex-shrink-0">
                      {op.name.charAt(0)}
                    </div>
                  )}
                  <div>
                    <p className="font-display font-bold text-n-900 text-sm">{op.name}</p>
                    <p className="text-xs font-body text-n-400">{lang==='en'?'Responds quickly':'Resposta rápida'}</p>
                  </div>
                </div>
                <button onClick={() => navigate(`/book/${slug}`)}
                  className="w-full text-xs font-body font-semibold text-brand-700 border border-brand-200 py-2 rounded-lg hover:bg-brand-50 transition-colors flex items-center justify-center gap-1.5">
                  <ExternalLink size={12} strokeWidth={1.75}/>
                  {lang==='en'?'View all services':'Ver todos os serviços'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      </>)}

      {/* ── Pagina completa de actividade: cabecalho, galeria e factos e, a partir de lg, duas
          colunas (seccoes a esquerda, coluna de reserva a direita). Abaixo de lg fica uma so coluna
          com a reserva logo a seguir aos factos; no widget a reserva vem primeiro e nao ha menu
          (o iframe cresce com a pagina, um menu fixo nao teria onde ficar). ── */}
      {isActivity && (
        <div className={isWidget ? '' : 'pt-14'}>
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <CabecalhoActividade titulo={tituloActividade} meta={metaActividade} op={op} classificacao={classificacao}
              lang={lang} mostrarCaminho={!isWidget} onPartilhar={partilhar} copiado={copied}/>
            <GaleriaActividade images={unit.images} titulo={tituloActividade} lang={lang}/>
            {factos.length > 0 && (
              <div className="mt-6">
                <FactosActividade factos={factos} lang={lang}/>
              </div>
            )}
            <div className={isWidget
              ? 'grid grid-cols-[minmax(0,1fr)] gap-8 mt-8 pb-12'
              : 'grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_380px] gap-8 lg:gap-12 mt-8 pb-28 lg:pb-12'}>
              {/* Coluna de reserva por passos (opcao, quem vem, data e hora, preco do servidor).
                  Fixa ao rolar a partir de lg; abaixo de lg fica a seguir aos factos e a barra em
                  baixo (BarraReservaMovel) leva ate aqui. No widget fica primeiro, numa so coluna. */}
              <aside id="reserva" tabIndex={-1} aria-label={lang==='en'?'Booking':'Reserva'} data-testid="coluna-reserva"
                className={isWidget ? 'min-w-0 focus:outline-none' : 'lg:col-start-2 lg:row-start-1 min-w-0 focus:outline-none'}>
                <div ref={colunaColante.ref} style={colunaColante.style} className="lg:sticky lg:top-20 rounded-2xl">
                  {reservasFechadas ? <AvisoReservasFechadas op={op} lang={lang}/> : (
                  <ReservaActividade api={API} slug={slug} unit={unit} meta={unitMeta} lang={lang}
                    formatarPreco={formatarPrecoReserva} desde={desdeReserva} temPrivado={temPrecoPrivado(unitMeta)}
                    onReservar={reservarSeleccao} recusa={recusa}>
                  {recentBookings > 0 && (
                    <p className="text-xs font-body font-semibold text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
                      <span className="font-bold">{recentBookings}</span> {lang==='en'?'bookings this month':'reservas este mês'}
                    </p>
                  )}
                  {whatsappUrl && (
                    <a href={whatsappUrl} target="_blank" rel="noopener noreferrer"
                      className="w-full border-2 border-n-200 text-n-700 font-body font-semibold py-3 rounded-xl flex items-center justify-center gap-2 hover:border-brand-700 hover:text-brand-700 transition-colors motion-reduce:transition-none text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2">
                      <MessageCircle size={16} strokeWidth={1.75} aria-hidden="true"/>
                      {lang==='en'?'Contact operator':'Contactar operador'}
                    </a>
                  )}
                  </ReservaActividade>
                  )}
                </div>
              </aside>
              <div className={isWidget ? 'min-w-0' : 'lg:col-start-1 lg:row-start-1 min-w-0'}>
                {!isWidget && <MenuSeccoes ids={idsSeccoes} lang={lang}/>}
                <SeccoesActividade ids={idsSeccoes} meta={metaActividade} op={op} lang={lang} blocos={blocosActividade}/>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Reserva (prato/menu de degustação) — o widget completo (escolha de
          mesa + pré-pedido) fica embutido nesta própria página, com este item
          já pré-adicionado ao carrinho. ── */}
      {isRestaurant && opUnits.length > 0 && reservasFechadas && (
        <div id="servicos" className="max-w-6xl mx-auto px-4 sm:px-6 pb-12"><AvisoReservasFechadas op={op} lang={lang}/></div>
      )}
      {isRestaurant && opUnits.length > 0 && !reservasFechadas && (
        <RestaurantReservationSection
          slug={slug} lang={lang} units={opUnits} opCurrency={op.currency} currency={currency}
          preselectedDishId={unit.id}
        />
      )}

      {/* ── Footer ── */}
      {isWidget ? (
        <div className="text-center py-3 text-[11px] font-body text-n-400 border-t border-n-100">
          {lang === 'en' ? 'Powered by' : 'Tecnologia'}{' '}
          <a href="https://saldesk.cv" target="_blank" rel="noopener noreferrer" className="font-semibold text-n-500 hover:text-brand-600 transition-colors">SalDesk</a>
        </div>
      ) : (
      <footer className="bg-brand-900 text-white/70 mt-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {op.logo_url
                ? <img src={op.logo_url} alt={op.name} className="h-7 object-contain brightness-0 invert"/>
                : <Logo size="sm" white/>}
              <div className="text-sm font-body text-white/50">
                {op.name} · {lang==='en'?'Ilha do Sal, Cape Verde':'Ilha do Sal, Cabo Verde'}
              </div>
            </div>
            <p className="text-xs font-body text-white/35">
              {lang==='en'?'Powered by':'Plataforma'}{' '}
              <a href="https://saldesk.cv" className="text-white/55 hover:text-white font-semibold transition-colors">SalDesk</a>
              {' '}&middot;{' '}
              <a href="https://wandr.cv" className="text-white/55 hover:text-white font-semibold transition-colors">WANDR</a>
            </p>
          </div>
          <div className="border-t border-white/10 pt-5 mt-5">
            <SiteComplianceFooter op={op} lang={lang} />
          </div>
        </div>
      </footer>
      )}

      {/* ── Mobile bottom bar ── (actividade: "Desde X" e "Ver disponibilidade", que leva a coluna
          de reserva; no widget a coluna ja vem primeiro, por isso nao ha barra) */}
      {isActivity ? (!isWidget && (
        <BarraReservaMovel lang={lang} precoTexto={desdeReserva.valor ? formatarPrecoReserva(desdeReserva.valor) : null}/>
      )) : (
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-n-200 px-4 py-3 flex gap-3 z-30 lg:hidden shadow-lg">
        {displayPrice && (
          <div className="flex flex-col justify-center mr-2">
            <p className="font-display font-bold text-brand-700 text-base leading-tight">{displayPrice}</p>
          </div>
        )}
        {reservasFechadas ? <div className="flex-1"><AvisoReservasFechadas op={op} lang={lang} compacto/></div> : (
        <button onClick={handleReservarClick}
          className="flex-1 bg-brand-700 text-white font-body font-semibold py-3 rounded-xl flex items-center justify-center gap-2 hover:bg-brand-500 transition-colors text-sm">
          <Calendar size={16} strokeWidth={1.75}/>
          {lang==='en'?'Book Now':'Reservar agora'}
        </button>
        )}
        {whatsappUrl && (
          <a href={whatsappUrl} target="_blank" rel="noopener noreferrer"
            className="bg-[#25D366] text-white font-body font-semibold py-3 px-4 rounded-xl flex items-center justify-center">
            <MessageCircle size={18} strokeWidth={1.75}/>
          </a>
        )}
      </div>
      )}

      {/* ── Booking Modal ── */}
      {bookOpen && !reservasFechadas && (
        <BookingModal unit={unit} op={op} slug={slug} lang={lang} onClose={fecharReserva} refCode={refCode} traveler={traveler}
          seleccao={seleccao} rascunho={dadosCliente} onVoltar={voltarAColuna} onRecusa={setRecusa}/>
      )}

      {/* ── Lightbox ── */}
      {lbIdx !== null && (
        <Lightbox images={imgs} idx={lbIdx} lang={lang} onClose={() => setLbIdx(null)} onMove={d => setLbIdx(i => (i+d+imgs.length)%imgs.length)}/>
      )}
    </div>
  );
}
