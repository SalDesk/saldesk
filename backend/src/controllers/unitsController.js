const { supabaseAdmin } = require('../config/supabase');
const { eTipoMenu } = require('../helpers/tiposMenu');
const { avisarGyg } = require('../services/gygAviso');
const { ERROS_SAIDAS, horariosServemSaidas, acertarSaidas } = require('../helpers/saidasActividade');

const UNIT_STATUSES = ['active', 'inactive'];

/* Limites de tamanho: a descricao guarda o JSON de metadados de varios tipos de unidade
   (horarios, opcoes, pratos do menu e o historico de manutencao das viaturas, que cresce
   a cada intervencao), por isso o limite e largo (o maior gravado em 2026-12-18 tinha
   ~5600 caracteres; cada intervencao ocupa cerca de 300). */
const MAX_NOME = 120;
const MAX_DESCRICAO = 100000;
const MAX_IMAGENS = 10;

function getOperatorId(req) {
  return req.operator?.id || req.staff?.operator_id;
}

/* Conect: category_id nao tem UI propria -- unit_type ja e a mesma lista
   (experience_categories foi semeada a partir do UNIT_TYPES_BY_OPERATOR
   do frontend), so procurar a categoria correspondente por label_pt.
   Sem correspondencia (ex: operador escreveu um tipo livre em "Outro") =
   category_id fica null, nunca inventa uma categoria. */
/* Tipos do formulario de quarto sem categoria com o mesmo nome */
const CATEGORIA_DO_QUARTO = { Single: 'Quarto Standard', Twin: 'Quarto Standard', Double: 'Quarto Double' };

async function resolveCategoryId(unitType) {
  if (!unitType) return null;
  const { data } = await supabaseAdmin
    .from('experience_categories').select('id').eq('label_pt', CATEGORIA_DO_QUARTO[unitType] || unitType).maybeSingle();
  return data?.id || null;
}

/* Campos que mudam as vagas anunciadas a GYG (a descricao guarda os horarios) */
const CAMPOS_DE_VAGAS = ['capacity', 'description', 'status', 'ota_product_ids', 'uses_departures', 'pickup_mode'];

const CANAIS_OTA = { viator: 'Viator', getyourguide: 'GetYourGuide' };

/* Codigos de produto das OTA sem espacos; vazio = null; chaves desconhecidas nao se gravam */
function limparCodigosOta(codigos) {
  const limpos = {};
  Object.keys(CANAIS_OTA).forEach((canal) => { limpos[canal] = String(codigos?.[canal] ?? '').trim() || null; });
  return limpos;
}

/* O codigo do produto diz a que servico pertence uma reserva da OTA: repetido (mesmo noutro
   operador) deixava os dois sem receber reservas. Devolve o nome do canal repetido, ou null. */
async function canalComCodigoRepetido(codigos, unitId = null) {
  for (const canal of Object.keys(CANAIS_OTA)) {
    if (!codigos[canal]) continue;
    let q = supabaseAdmin.from('units').select('id').contains('ota_product_ids', { [canal]: codigos[canal] });
    if (unitId) q = q.neq('id', unitId);
    const { data, error } = await q.limit(1);
    if (error) throw error;
    if (data?.length) return CANAIS_OTA[canal];
  }
  return null;
}

/* Lista de imagens: ate MAX_IMAGENS enderecos https (nunca data: URIs, que encheriam a BD) */
function imagensValidas(images) {
  return Array.isArray(images) && images.length <= MAX_IMAGENS
    && images.every((url) => typeof url === 'string' && url.startsWith('https://'));
}

/* Valida so os campos presentes no pedido; null se servem, senao { error, code } */
function validarCampos({ name, base_price, capacity, description, images }) {
  if (name !== undefined && !String(name ?? '').trim()) {
    return { error: 'O nome é obrigatório', code: 'MISSING_FIELDS' };
  }
  if (name !== undefined && String(name).length > MAX_NOME) {
    return { error: `O nome tem no máximo ${MAX_NOME} caracteres`, code: 'NAME_TOO_LONG' };
  }
  if (description !== undefined && description !== null && String(description).length > MAX_DESCRICAO) {
    return { error: 'A descrição é demasiado longa', code: 'DESCRIPTION_TOO_LONG' };
  }
  if (images !== undefined && images !== null && !imagensValidas(images)) {
    return { error: `Imagens inválidas (até ${MAX_IMAGENS} endereços https)`, code: 'INVALID_IMAGES' };
  }
  if (base_price !== undefined) {
    const vazio = base_price === null || String(base_price).trim() === '';
    if (vazio || !Number.isFinite(Number(base_price)) || Number(base_price) < 0) {
      return { error: 'Preço base inválido', code: 'INVALID_PRICE' };
    }
  }
  if (capacity !== undefined && !(Number.isInteger(Number(capacity)) && Number(capacity) > 0)) {
    return { error: 'A capacidade tem de ser um número inteiro maior que zero', code: 'INVALID_CAPACITY' };
  }
  return null;
}

/* Um prato ou menu de degustacao a 0 EUR aparecia "sob consulta" mas podia ser encomendado */
function precoDoMenuEmFalta(unitType, basePrice) {
  return eTipoMenu(unitType) && !(Number(basePrice) > 0);
}

function respostaPrecoDoMenu(res) {
  return res.status(400).json({ error: 'Os pratos e menus têm de ter um preço maior que zero', code: 'MENU_PRICE_REQUIRED' });
}

function codigoRepetido(res, canal) {
  return res.status(409).json({ error: `Este código da ${canal} já está ligado a outro serviço`, code: 'OTA_PRODUCT_IN_USE' });
}

async function listUnits(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('units')
      .select('*, pricing_rules(*)')
      .eq('operator_id', getOperatorId(req))
      .order('created_at', { ascending: false });

    if (error) throw error;

    return res.json({ data, message: 'Unidades listadas com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function createUnit(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir unidades', code: 'OPERATOR_ONLY' });
    }

    const {
      name, description, unit_type, base_price, capacity, images, ota_product_ids,
      duration_minutes, languages_offered, lat, lng, price_unit, status,
    } = req.body;

    if (!name || !unit_type || base_price === undefined || base_price === null) {
      return res.status(400).json({ error: 'Nome, tipo e preço base são obrigatórios', code: 'MISSING_FIELDS' });
    }

    /* units_status_check na BD so aceita estes dois valores; sem estado = active */
    if (status !== undefined && status !== null && !UNIT_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Estado inválido', code: 'INVALID_STATUS' });
    }

    /* capacidade em branco (null ou '') = 1, como sempre foi */
    const semCapacidade = capacity === undefined || capacity === null || capacity === '';
    const invalido = validarCampos({
      name, base_price, capacity: semCapacidade ? undefined : capacity, description, images,
    });
    if (invalido) return res.status(400).json(invalido);
    if (precoDoMenuEmFalta(unit_type, base_price)) return respostaPrecoDoMenu(res);

    const codigosOta = ota_product_ids ? limparCodigosOta(ota_product_ids) : {};
    const repetido = await canalComCodigoRepetido(codigosOta);
    if (repetido) return codigoRepetido(res, repetido);

    const { data, error } = await supabaseAdmin
      .from('units')
      .insert({
        operator_id: req.operator.id,
        name,
        description: description || null,
        unit_type,
        base_price: Number(base_price),
        price_unit: price_unit || null,
        capacity: semCapacidade ? 1 : Number(capacity),
        images: images || [],
        ota_product_ids: codigosOta,
        category_id: await resolveCategoryId(unit_type),
        duration_minutes: duration_minutes || null,
        languages_offered: languages_offered || [],
        lat: lat || null,
        lng: lng || null,
        status: status || 'active'
      })
      .select('*, pricing_rules(*)')
      .single();

    if (error && error.code === '23514') {
      return res.status(400).json({ error: 'Valor inválido', code: 'INVALID_VALUE' });
    }
    if (error) throw error;
    avisarGyg(data.id);

    return res.status(201).json({ data, message: 'Unidade criada com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function getUnit(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('units')
      .select('*, pricing_rules(*)')
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    return res.json({ data, message: 'Unidade encontrada' });
  } catch (err) {
    next(err);
  }
}

async function updateUnit(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir unidades', code: 'OPERATOR_ONLY' });
    }

    const {
      name, description, unit_type, base_price, capacity, images, status, ota_product_ids,
      duration_minutes, languages_offered, lat, lng, price_unit, uses_departures, pickup_mode,
    } = req.body;

    /* units_status_check na BD so aceita estes dois valores */
    if (status !== undefined && !UNIT_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Estado inválido', code: 'INVALID_STATUS' });
    }

    const invalido = validarCampos({ name, base_price, capacity, description, images });
    if (invalido) return res.status(400).json(invalido);
    if ((uses_departures !== undefined && typeof uses_departures !== 'boolean')
      || (pickup_mode !== undefined && !['shared', 'quota'].includes(pickup_mode))) {
      return res.status(400).json({ error: 'Valor inválido', code: 'INVALID_VALUE' });
    }

    /* Com saidas a ficha tem de ter horarios que sirvam. Vale o estado final: o pedido por cima do que
       esta gravado. Sem linha gravada segue, e o update abaixo da o 404. */
    if (uses_departures !== undefined || description !== undefined) {
      const { data: gravada, error: erroLeitura } = await supabaseAdmin
        .from('units').select('description, uses_departures').eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
      if (erroLeitura) throw erroLeitura;
      const comSaidas = uses_departures ?? gravada?.uses_departures;
      const ficha = { description: description === undefined ? gravada?.description : description };
      if (gravada && comSaidas && !horariosServemSaidas(ficha)) {
        return res.status(400).json({ ...ERROS_SAIDAS.DEPARTURES_NEED_TIME_SLOTS, code: 'DEPARTURES_NEED_TIME_SLOTS' });
      }
    }

    /* preco a 0 num prato ou menu: o tipo vem do pedido ou, se nao vier, do que esta gravado */
    if (base_price !== undefined && !(Number(base_price) > 0)) {
      let tipo = unit_type;
      if (tipo === undefined) {
        const { data: atual } = await supabaseAdmin
          .from('units').select('unit_type').eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
        tipo = atual?.unit_type;
      }
      if (precoDoMenuEmFalta(tipo, base_price)) return respostaPrecoDoMenu(res);
    }

    const codigosOta = ota_product_ids === undefined ? null : limparCodigosOta(ota_product_ids);
    const repetido = codigosOta && await canalComCodigoRepetido(codigosOta, req.params.id);
    if (repetido) return codigoRepetido(res, repetido);

    const updates = {};
    if (name !== undefined) updates.name = name;
    if (description !== undefined) updates.description = description;
    if (unit_type !== undefined) {
      updates.unit_type = unit_type;
      /* o formulario envia sempre o tipo: so recalcular a categoria quando o tipo muda, senao
         guardar um servico de tipo sem categoria correspondente apagava a categoria posta a mao */
      const { data: gravado } = await supabaseAdmin
        .from('units').select('unit_type').eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
      if (gravado?.unit_type !== unit_type) updates.category_id = await resolveCategoryId(unit_type);
    }
    if (base_price !== undefined) updates.base_price = Number(base_price);
    if (price_unit !== undefined) updates.price_unit = price_unit || null;
    if (capacity !== undefined) updates.capacity = Number(capacity);
    if (images !== undefined) updates.images = images;
    if (status !== undefined) updates.status = status;
    if (codigosOta) updates.ota_product_ids = codigosOta;
    if (duration_minutes !== undefined) updates.duration_minutes = duration_minutes || null;
    if (languages_offered !== undefined) updates.languages_offered = languages_offered || [];
    if (lat !== undefined) updates.lat = lat || null;
    if (lng !== undefined) updates.lng = lng || null;
    if (uses_departures !== undefined) updates.uses_departures = uses_departures;
    if (pickup_mode !== undefined) updates.pickup_mode = pickup_mode;
    updates.updated_at = new Date().toISOString();

    const { data, error } = await supabaseAdmin
      .from('units')
      .update(updates)
      .eq('id', req.params.id)
      .eq('operator_id', req.operator.id)
      .select('*, pricing_rules(*)')
      .single();

    /* PGRST116: nenhuma linha com este id para este operador */
    if ((error && error.code === 'PGRST116') || (!error && !data)) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }
    /* 23514: um valor violou uma regra CHECK da tabela (preco, capacidade, ...) */
    if (error && error.code === '23514') {
      return res.status(400).json({ error: 'Valor inválido', code: 'INVALID_VALUE' });
    }
    if (error) throw error;

    /* So depois de gravar: as reservas que entrem entretanto ja vem com saida. warnings: o que ficou por
       acertar; repetir o pedido tenta outra vez. Com as saidas ligadas, mexer nos horarios tambem volta a
       ligar: podem caber agora reservas recusadas antes. */
    let warnings = [];
    try {
      warnings = await acertarSaidas(supabaseAdmin, data, {
        modo: pickup_mode !== undefined, horarios: description !== undefined,
        ligar: data.uses_departures === true && (uses_departures !== undefined || description !== undefined),
      });
    } finally {
      if (CAMPOS_DE_VAGAS.some((c) => c in updates)) avisarGyg(req.params.id);
    }

    return res.json({ data, warnings, message: 'Unidade actualizada com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function deleteUnit(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir unidades', code: 'OPERATOR_ONLY' });
    }

    const { error } = await supabaseAdmin
      .from('units')
      .delete()
      .eq('id', req.params.id)
      .eq('operator_id', req.operator.id);

    /* 23503: ha reservas ou pedidos deste servico, que nao se podem perder */
    if (error && error.code === '23503') {
      return res.status(409).json({
        error: 'Este serviço tem reservas ou pedidos e não pode ser eliminado. Desactive-o para deixar de aparecer.',
        code: 'UNIT_IN_USE',
      });
    }
    if (error) throw error;

    return res.json({ data: null, message: 'Unidade eliminada com sucesso' });
  } catch (err) {
    next(err);
  }
}

/* Conect: o operador so pode submeter (draft->pending_review) ou retirar
   (published/paused->draft) -- a aprovacao pending_review->published fica
   reservada ao admin (ver adminController.js). */
async function submeterParaConect(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir unidades', code: 'OPERATOR_ONLY' });
    }
    const { conect_status } = req.body;
    if (!['pending_review', 'draft'].includes(conect_status)) {
      return res.status(400).json({ error: 'Estado inválido', code: 'INVALID_STATUS' });
    }

    const { data: current } = await supabaseAdmin
      .from('units').select('conect_status').eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
    if (!current) return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });

    if (conect_status === 'pending_review' && current.conect_status !== 'draft') {
      return res.status(400).json({ error: 'Só é possível submeter unidades em rascunho', code: 'INVALID_TRANSITION' });
    }
    if (conect_status === 'draft' && !['published', 'paused'].includes(current.conect_status)) {
      return res.status(400).json({ error: 'Só é possível retirar unidades publicadas ou pausadas', code: 'INVALID_TRANSITION' });
    }

    const { data, error } = await supabaseAdmin
      .from('units').update({ conect_status, updated_at: new Date().toISOString() })
      .eq('id', req.params.id).eq('operator_id', req.operator.id)
      .select('*, pricing_rules(*)').single();
    if (error) throw error;

    return res.json({ data, message: 'Estado Conect actualizado' });
  } catch (err) { next(err); }
}

/* As regras de preco so tem unit_id: confirma-se sempre que a unidade e deste operador */
async function unidadeDoOperador(req) {
  const { data } = await supabaseAdmin
    .from('units').select('id').eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
  return !!data;
}

async function createPricingRule(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir unidades', code: 'OPERATOR_ONLY' });
    }

    const { name, price_modifier, modifier_type, start_date, end_date, days_of_week } = req.body;

    if (!name || price_modifier === undefined || !modifier_type) {
      return res.status(400).json({ error: 'Nome, modificador e tipo são obrigatórios', code: 'MISSING_FIELDS' });
    }

    if (!['percentage', 'fixed'].includes(modifier_type)) {
      return res.status(400).json({ error: 'Tipo de modificador inválido', code: 'INVALID_MODIFIER_TYPE' });
    }

    if (price_modifier === null || !Number.isFinite(Number(price_modifier))) {
      return res.status(400).json({ error: 'Valor inválido', code: 'INVALID_VALUE' });
    }

    if (!(await unidadeDoOperador(req))) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const { data, error } = await supabaseAdmin
      .from('pricing_rules')
      .insert({
        unit_id: req.params.id,
        name,
        price_modifier: Number(price_modifier),
        modifier_type,
        start_date: start_date || null,
        end_date: end_date || null,
        days_of_week: days_of_week || null,
        active: true
      })
      .select()
      .single();

    if (error) throw error;

    return res.status(201).json({ data, message: 'Regra de preço criada com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function updatePricingRule(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir unidades', code: 'OPERATOR_ONLY' });
    }

    const { name, price_modifier, modifier_type, start_date, end_date, days_of_week, active } = req.body;

    if (modifier_type !== undefined && !['percentage', 'fixed'].includes(modifier_type)) {
      return res.status(400).json({ error: 'Tipo de modificador inválido', code: 'INVALID_MODIFIER_TYPE' });
    }
    if (price_modifier !== undefined && (price_modifier === null || !Number.isFinite(Number(price_modifier)))) {
      return res.status(400).json({ error: 'Valor inválido', code: 'INVALID_VALUE' });
    }
    if (!(await unidadeDoOperador(req))) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const updates = {};
    if (name !== undefined) updates.name = name;
    if (price_modifier !== undefined) updates.price_modifier = Number(price_modifier);
    if (modifier_type !== undefined) updates.modifier_type = modifier_type;
    if (start_date !== undefined) updates.start_date = start_date;
    if (end_date !== undefined) updates.end_date = end_date;
    if (days_of_week !== undefined) updates.days_of_week = days_of_week;
    if (active !== undefined) updates.active = active;

    const { data, error } = await supabaseAdmin
      .from('pricing_rules')
      .update(updates)
      .eq('id', req.params.ruleId)
      .eq('unit_id', req.params.id)
      .select()
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Regra não encontrada', code: 'NOT_FOUND' });
    }

    return res.json({ data, message: 'Regra actualizada com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function deletePricingRule(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(403).json({ error: 'Apenas operadores podem gerir unidades', code: 'OPERATOR_ONLY' });
    }

    if (!(await unidadeDoOperador(req))) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    const { error } = await supabaseAdmin
      .from('pricing_rules')
      .delete()
      .eq('id', req.params.ruleId)
      .eq('unit_id', req.params.id);

    if (error) throw error;

    return res.json({ data: null, message: 'Regra eliminada com sucesso' });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listUnits,
  createUnit,
  getUnit,
  updateUnit,
  deleteUnit,
  submeterParaConect,
  createPricingRule,
  updatePricingRule,
  deletePricingRule
};
