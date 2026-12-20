const { parseUnitMeta } = require('./bookingHelpers');

/* Formato estavel das respostas da API de catalogo (/api/v1/catalog). Os sites dos operadores
   dependem destes nomes: mudar um campo e partir esses sites. So sai o que a pagina publica ja
   mostra; nunca precos internos (price_private, price_tiers), horarios, ids de OTA ou dados da conta. */

const CVE_POR_EUR = 110.265;
const TIPOS_RESTAURANTE = ['menu_item', 'tasting_menu'];
const UNIDADE_POR_OMISSAO = { activity: 'per_person', hotel: 'per_night', rentacar: 'per_day', restaurant: 'per_person' };
const MODOS = { grupo: ['group'], privado: ['private'], ambos: ['group', 'private'] };
/* Os formularios gravam price_unit sem prefixo (person, night, day, hour); a API devolve sempre per_*. */
const UNIDADES_INTERNAS = { person: 'per_person', night: 'per_night', day: 'per_day', hour: 'per_hour', session: 'per_session' };

function unidadePreco(valor, tipo) {
  if (typeof valor === 'string') {
    if (UNIDADES_INTERNAS[valor]) return UNIDADES_INTERNAS[valor];
    if (/^per_[a-z]+$/.test(valor)) return valor;
  }
  return UNIDADE_POR_OMISSAO[tipo] || 'per_person';
}

const texto = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const arred = (n, casas) => { const f = 10 ** casas; return Math.round(n * f) / f; };

/* Mesmos limites que frontend/src/utils/coordenadas.js (dentroDeCaboVerde): 0,0 e campos por
   preencher ficam de fora. */
function localizacao(lat, lng) {
  if (lat === null || lat === undefined || lat === '' || lng === null || lng === undefined || lng === '') return null;
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (la < 14.5 || la > 17.5 || ln < -25.5 || ln > -22.5) return null;
  return { lat: la, lng: ln };
}

/* Restaurante: so pratos e menus de degustacao; as mesas nunca saem (como em getUnit). */
function servicoVisivel(unit, operatorType) {
  if (operatorType !== 'restaurant') return true;
  return TIPOS_RESTAURANTE.includes(unit && unit.unit_type);
}

function modosDoServico(meta) {
  return [...(MODOS[meta && meta.tour_type] || MODOS.grupo)];
}

function precos(basePrice, moeda) {
  const n = basePrice === null || basePrice === undefined || basePrice === '' ? NaN : Number(basePrice);
  if (!Number.isFinite(n)) return { from_eur: null, from_cve: null };
  if (moeda === 'CVE') return { from_eur: arred(n / CVE_POR_EUR, 2), from_cve: arred(n, 0) };
  return { from_eur: arred(n, 2), from_cve: arred(n * CVE_POR_EUR, 0) };
}

function descricao(unit, meta) {
  const raw = unit && unit.description;
  if (typeof raw === 'string' && raw.trim() && !raw.startsWith('{')) return { pt: raw.trim(), en: null };
  /* os quartos de hotel gravam o texto em meta.description (como le a ServiceDetail) */
  return { pt: texto(meta.desc_pt) || texto(meta.description), en: texto(meta.desc_en) };
}

function itensIncluidos(lista) {
  if (!Array.isArray(lista)) return [];
  return lista
    .map((it) => (typeof it === 'string' ? texto(it) : texto(it && it.label)))
    .filter(Boolean);
}

function paragens(lista) {
  if (!Array.isArray(lista)) return [];
  return lista
    .filter((s) => s && texto(s.name))
    .map((s) => ({
      name: texto(s.name),
      description: { pt: texto(s.desc), en: texto(s.desc_en) },
      location: localizacao(s.lat, s.lng),
    }));
}

function formatarOperador(operator, base) {
  const pagina = `${base}/book/${operator.slug}`;
  const ilha = operator.islands && operator.islands.slug
    ? { name: operator.islands.name || null, slug: operator.islands.slug }
    : null;
  return {
    slug: operator.slug,
    name: operator.business_name || operator.name,
    tagline: operator.tagline || null,
    logo_url: operator.logo_url || null,
    operator_type: operator.operator_type,
    currency: operator.currency || 'EUR',
    island: ilha,
    booking_url: pagina,
    widget_url: `${pagina}?widget=1`,
  };
}

function formatarServico(unit, operator, base) {
  const meta = parseUnitMeta(unit);
  const tipo = operator.operator_type;
  const actividade = tipo === 'activity';
  const pagina = `${base}/book/${operator.slug}/servico/${unit.id}`;
  const idiomasMeta = Array.isArray(meta.languages) ? meta.languages.filter(Boolean) : [];
  const idiomasColuna = Array.isArray(unit.languages_offered) ? unit.languages_offered.filter(Boolean) : [];
  /* meta.duration esta em horas (6.5 = 6 h 30) e manda, como no cartao do Discover; a coluna
     duration_minutes so conta quando o meta nao tem duracao */
  const horas = meta.duration === null || meta.duration === undefined || meta.duration === '' ? NaN : Number(meta.duration);
  const minutosColuna = unit.duration_minutes === null || unit.duration_minutes === undefined ? NaN : Number(unit.duration_minutes);
  const duracao = Number.isFinite(horas) && horas > 0
    ? Math.round(horas * 60)
    : (Number.isFinite(minutosColuna) && minutosColuna > 0 ? minutosColuna : null);
  const capacidade = unit.capacity === null || unit.capacity === undefined ? null : Number(unit.capacity);

  return {
    id: unit.id,
    name: { pt: unit.name, en: texto(meta.name_en) },
    category: tipo === 'restaurant' ? null : (unit.unit_type || null),
    description: descricao(unit, meta),
    images: Array.isArray(unit.images) ? unit.images.filter((i) => typeof i === 'string' && i) : [],
    price: { ...precos(unit.base_price, operator.currency), unit: unidadePreco(unit.price_unit, tipo) },
    modes: actividade ? modosDoServico(meta) : [],
    duration_minutes: duracao,
    capacity: Number.isFinite(capacidade) ? capacidade : null,
    languages: idiomasMeta.length ? idiomasMeta : idiomasColuna,
    difficulty: actividade ? texto(meta.difficulty) : null,
    included_items: itensIncluidos(meta.included_items),
    important_info: actividade ? texto(meta.important_info) : null,
    stops: actividade ? paragens(meta.stops) : [],
    location: localizacao(unit.lat, unit.lng),
    amenities: tipo === 'hotel' && Array.isArray(meta.amenities) ? meta.amenities.filter((a) => texto(a)) : [],
    menu_category: tipo === 'restaurant' ? texto(meta.category) : null,
    booking_url: pagina,
    widget_url: `${pagina}?widget=1`,
    availability: actividade,
    updated_at: unit.updated_at || null,
  };
}

module.exports = {
  TIPOS_RESTAURANTE, CVE_POR_EUR, servicoVisivel, formatarOperador, formatarServico, modosDoServico,
};
