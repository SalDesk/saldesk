/* API de catalogo: formato estavel das respostas, por tipo de operador. */
const {
  servicoVisivel, formatarOperador, formatarServico, modosDoServico,
} = require('../helpers/catalogoFormato');

const BASE = 'https://app.saldesk.cv';
const op = (extra = {}) => ({
  id: 'op1', slug: 'zy-tours', name: 'zy', business_name: 'Zy Tours', tagline: 'Passeios',
  logo_url: 'https://x/logo.png', operator_type: 'activity', currency: 'EUR',
  islands: { name: 'Sal', slug: 'sal' }, plan: 'business', email: 'a@b.cv', ...extra,
});
const unit = (meta, extra = {}) => ({
  id: 'u1', name: 'Volta à Ilha', description: meta === undefined ? null : (typeof meta === 'string' ? meta : JSON.stringify(meta)),
  unit_type: 'Volta à Ilha', base_price: 35, price_unit: null, duration_minutes: null, capacity: 12,
  images: ['https://api.saldesk.cv/uploads/a.jpg'], languages_offered: [], lat: null, lng: null,
  updated_at: '2026-12-20T10:00:00Z', ota_product_ids: { gyg: '1' }, conect_status: 'x', pricing_rules: [],
  ...extra,
});

describe('formatarServico: actividades', () => {
  it('actividade_EUR_tem_precos_modos_e_links', () => {
    const s = formatarServico(unit({ tour_type: 'ambos', desc_pt: 'PT', desc_en: 'EN', name_en: 'Island tour' }), op(), BASE);
    expect(s.price).toEqual({ from_eur: 35, from_cve: 3859, unit: 'per_person' });
    expect(s.modes).toEqual(['group', 'private']);
    expect(s.name).toEqual({ pt: 'Volta à Ilha', en: 'Island tour' });
    expect(s.description).toEqual({ pt: 'PT', en: 'EN' });
    expect(s.booking_url).toBe('https://app.saldesk.cv/book/zy-tours/servico/u1');
    expect(s.widget_url).toBe('https://app.saldesk.cv/book/zy-tours/servico/u1?widget=1');
    expect(s.availability).toBe(true);
    expect(s.category).toBe('Volta à Ilha');
  });

  it('operador_CVE_converte_para_EUR', () => {
    const s = formatarServico(unit({}, { base_price: 3190 }), op({ currency: 'CVE' }), BASE);
    expect(s.price.from_cve).toBe(3190);
    expect(s.price.from_eur).toBe(28.93);
  });

  it('sem_preco_base_da_null_nas_duas_moedas', () => {
    const s = formatarServico(unit({}, { base_price: null }), op(), BASE);
    expect(s.price.from_eur).toBeNull();
    expect(s.price.from_cve).toBeNull();
  });

  it('descricao_em_texto_simples_ou_JSON_partido_nao_rebenta', () => {
    expect(formatarServico(unit('Passeio'), op(), BASE).description).toEqual({ pt: 'Passeio', en: null });
    expect(formatarServico(unit('{x'), op(), BASE).description).toEqual({ pt: null, en: null });
    expect(formatarServico(unit(undefined), op(), BASE).description).toEqual({ pt: null, en: null });
  });

  it('paragens_sem_coordenadas_validas_tem_location_null', () => {
    const s = formatarServico(unit({ stops: [
      { name: 'A', desc: 'a', desc_en: 'a en', lat: 0, lng: 0 },
      { name: 'B', desc: 'b', lat: 16.61, lng: -22.9 },
      { name: '  ' },
    ] }), op(), BASE);
    expect(s.stops).toEqual([
      { name: 'A', description: { pt: 'a', en: 'a en' }, location: null },
      { name: 'B', description: { pt: 'b', en: null }, location: { lat: 16.61, lng: -22.9 } },
    ]);
  });

  it('itens_incluidos_aceitam_textos_e_objectos_com_label', () => {
    const s = formatarServico(unit({ included_items: ['Guia', { label: 'Transporte' }, { label: ' ' }, ''] }), op(), BASE);
    expect(s.included_items).toEqual(['Guia', 'Transporte']);
  });

  it('idiomas_vem_do_meta_ou_de_languages_offered', () => {
    expect(formatarServico(unit({ languages: ['PT', 'EN'] }), op(), BASE).languages).toEqual(['PT', 'EN']);
    expect(formatarServico(unit({}, { languages_offered: ['FR'] }), op(), BASE).languages).toEqual(['FR']);
  });

  it('localizacao_do_servico_so_dentro_de_Cabo_Verde', () => {
    expect(formatarServico(unit({}, { lat: 16.6, lng: -22.9 }), op(), BASE).location).toEqual({ lat: 16.6, lng: -22.9 });
    expect(formatarServico(unit({}, { lat: 0, lng: 0 }), op(), BASE).location).toBeNull();
  });

  it('nunca_expoe_campos_internos', () => {
    const s = formatarServico(unit({ price_private: 100, price_tiers: [{ pax_min: 1 }], time_slots: [{ time: '09:00' }] }), op(), BASE);
    const texto = JSON.stringify(s);
    ['pricing_rules', 'ota_product_ids', 'conect_status', 'price_private', 'price_tiers', 'time_slots', 'operator_id']
      .forEach((k) => expect(texto).not.toContain(k));
  });
});

describe('modosDoServico', () => {
  it('mapeia_grupo_privado_ambos_e_vazio', () => {
    expect(modosDoServico({ tour_type: 'grupo' })).toEqual(['group']);
    expect(modosDoServico({ tour_type: 'privado' })).toEqual(['private']);
    expect(modosDoServico({ tour_type: 'ambos' })).toEqual(['group', 'private']);
    expect(modosDoServico({})).toEqual(['group']);
  });
});

describe('formatarServico: outros tipos', () => {
  it('hotel_por_noite_sem_modos_nem_disponibilidade', () => {
    const s = formatarServico(unit({ amenities: ['Wi-Fi', '', 'Ar condicionado'], tour_type: 'grupo', difficulty: 'facil' }, { unit_type: 'Double' }), op({ operator_type: 'hotel' }), BASE);
    expect(s.price.unit).toBe('per_night');
    expect(s.modes).toEqual([]);
    expect(s.availability).toBe(false);
    expect(s.amenities).toEqual(['Wi-Fi', 'Ar condicionado']);
    expect(s.difficulty).toBeNull();
  });

  it('rent_a_car_por_dia', () => {
    expect(formatarServico(unit({}, { unit_type: 'SUV' }), op({ operator_type: 'rentacar' }), BASE).price.unit).toBe('per_day');
  });

  it('price_unit_preenchido_tem_prioridade', () => {
    expect(formatarServico(unit({}, { price_unit: 'per_group' }), op(), BASE).price.unit).toBe('per_group');
  });

  it('restaurante_so_pratos_com_categoria_do_menu', () => {
    expect(servicoVisivel({ unit_type: 'Interior' }, 'restaurant')).toBe(false);
    expect(servicoVisivel({ unit_type: 'menu_item' }, 'restaurant')).toBe(true);
    expect(servicoVisivel({ unit_type: 'tasting_menu' }, 'restaurant')).toBe(true);
    expect(servicoVisivel({ unit_type: 'Interior' }, 'activity')).toBe(true);
    const s = formatarServico(unit({ category: 'mains' }, { unit_type: 'menu_item' }), op({ operator_type: 'restaurant' }), BASE);
    expect(s.menu_category).toBe('mains');
    expect(s.category).toBeNull();
    expect(s.price.unit).toBe('per_person');
  });
});

describe('formatarOperador', () => {
  it('usa_business_name_e_links_da_pagina', () => {
    expect(formatarOperador(op(), BASE)).toEqual({
      slug: 'zy-tours', name: 'Zy Tours', tagline: 'Passeios', logo_url: 'https://x/logo.png',
      operator_type: 'activity', currency: 'EUR', island: { name: 'Sal', slug: 'sal' },
      booking_url: 'https://app.saldesk.cv/book/zy-tours', widget_url: 'https://app.saldesk.cv/book/zy-tours?widget=1',
    });
  });

  it('sem_ilha_da_null_e_nao_expoe_plano_nem_email', () => {
    const o = formatarOperador(op({ islands: null, business_name: null }), BASE);
    expect(o.island).toBeNull();
    expect(o.name).toBe('zy');
    expect(JSON.stringify(o)).not.toMatch(/business|a@b\.cv/);
  });
});

describe('revisao final', () => {
  it('price_unit_interno_passa_ao_vocabulario_documentado', () => {
    const pu = (v, tipo = 'activity') => formatarServico(unit({}, { price_unit: v }), op({ operator_type: tipo }), BASE).price.unit;
    expect(pu('person')).toBe('per_person');
    expect(pu('night', 'hotel')).toBe('per_night');
    expect(pu('day', 'rentacar')).toBe('per_day');
    expect(pu('hour', 'restaurant')).toBe('per_hour');
    expect(pu('per_group')).toBe('per_group');
    expect(pu('xpto', 'hotel')).toBe('per_night');
  });

  it('quarto_de_hotel_usa_meta_description', () => {
    const s = formatarServico(unit({ description: 'Quarto com varanda' }, { unit_type: 'Double' }), op({ operator_type: 'hotel' }), BASE);
    expect(s.description).toEqual({ pt: 'Quarto com varanda', en: null });
  });
});

describe('duracao', () => {
  const dur = (meta, extra) => formatarServico(unit(meta, extra), op(), BASE).duration_minutes;
  it('meta_duration_esta_em_horas_e_tem_prioridade_como_no_Discover', () => {
    expect(dur({ duration: 7 })).toBe(420);
    expect(dur({ duration: '6.5' })).toBe(390);
    expect(dur({ duration: 1.5 }, { duration_minutes: 120 })).toBe(90);
  });
  it('sem_meta_usa_a_coluna_em_minutos_e_sem_nada_da_null', () => {
    expect(dur({}, { duration_minutes: 20 })).toBe(20);
    expect(dur({})).toBeNull();
    expect(dur({ duration: 'x' })).toBeNull();
  });
});

