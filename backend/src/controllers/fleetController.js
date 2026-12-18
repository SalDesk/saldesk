const { supabaseAdmin } = require('../config/supabase');
const { hojeCaboVerde } = require('../helpers/pedidoAvaliacao');

const TIPOS = ['vehicle', 'equipment', 'gear'];
const ESTADOS = ['available', 'in_use', 'maintenance', 'retired'];
const MAX = { name: 120, plate: 20, description: 1000, notes: 2000 };
const MAX_IMAGENS = 5;
const MAX_IMAGEM = 1500000; /* fotos antigas gravadas em base64 (~190 KB); as novas sao links */
const SELECT = '*, units(id, name)';

function getOperatorId(req) {
  return req.operator?.id || req.staff?.operator_id;
}

const erro400 = (res, code, error) => res.status(400).json({ error, code });

/* Valida o que veio no pedido (na edicao so os campos enviados). Devolve { campos } ou { falha }. */
function validar(body, { parcial = false } = {}) {
  const campos = {};
  for (const chave of ['name', 'plate', 'description', 'notes']) {
    if (body[chave] === undefined) continue;
    if (body[chave] !== null && typeof body[chave] !== 'string') return { falha: ['INVALID_VALUE', `Valor inválido: ${chave}`] };
    const v = (body[chave] || '').trim();
    if (v.length > MAX[chave]) return { falha: ['TOO_LONG', `Texto demasiado longo: ${chave}`] };
    campos[chave] = v || null;
  }
  if ((!parcial || body.name !== undefined) && !campos.name) return { falha: ['MISSING_FIELDS', 'O nome é obrigatório'] };

  if (!parcial || body.type !== undefined) {
    if (!TIPOS.includes(body.type)) return { falha: ['INVALID_VALUE', 'Tipo inválido'] };
    campos.type = body.type;
  }
  if (body.status !== undefined) {
    if (!ESTADOS.includes(body.status)) return { falha: ['INVALID_VALUE', 'Estado inválido'] };
    campos.status = body.status;
  }
  if (body.capacity !== undefined && body.capacity !== null) {
    const c = body.capacity;
    if (!Number.isInteger(c) || c < 1 || c > 99) return { falha: ['INVALID_VALUE', 'A capacidade tem de ser entre 1 e 99'] };
    campos.capacity = c;
  } else if (!parcial) {
    campos.capacity = 2;
  }
  for (const chave of ['last_maintenance_at', 'next_maintenance_at']) {
    if (body[chave] === undefined) continue;
    const v = body[chave];
    if (v === null || v === '') { campos[chave] = null; continue; }
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v) || Number.isNaN(Date.parse(v.slice(0, 10)))) {
      return { falha: ['INVALID_VALUE', `Data inválida: ${chave}`] };
    }
    campos[chave] = v.slice(0, 10);
  }
  if (body.images !== undefined) {
    const imgs = body.images === null ? [] : body.images;
    if (!Array.isArray(imgs) || imgs.length > MAX_IMAGENS || imgs.some((i) => typeof i !== 'string')) {
      return { falha: ['INVALID_VALUE', 'Fotografias inválidas'] };
    }
    if (imgs.some((i) => i.length > MAX_IMAGEM)) return { falha: ['TOO_LONG', 'Fotografia demasiado grande'] };
    campos.images = imgs;
  }
  if (body.unit_id !== undefined) campos.unit_id = body.unit_id || null;
  return { campos };
}

/* O tour associado tem de ser do proprio operador */
async function unidadeDoOperador(operatorId, unitId) {
  if (!unitId) return true;
  const { data, error } = await supabaseAdmin
    .from('units').select('id').eq('id', unitId).eq('operator_id', operatorId).maybeSingle();
  if (error && error.code !== '22P02') throw error;
  return !!data;
}

async function listar(req, res, next) {
  try {
    const { status, type } = req.query;
    let q = supabaseAdmin.from('fleet').select(SELECT).eq('operator_id', req.operator.id).order('name');
    if (status) q = q.eq('status', status);
    if (type)   q = q.eq('type', type);
    const { data, error } = await q;
    if (error) throw error;
    return res.json({ data, message: 'Frota listada' });
  } catch (err) { next(err); }
}

async function criar(req, res, next) {
  try {
    const { campos, falha } = validar(req.body);
    if (falha) return erro400(res, ...falha);
    if (!(await unidadeDoOperador(req.operator.id, campos.unit_id))) return erro400(res, 'INVALID_UNIT', 'Tour inválido');
    const { status: _ignorado, ...semEstado } = campos;
    const { data, error } = await supabaseAdmin
      .from('fleet')
      .insert({ images: [], unit_id: null, ...semEstado, operator_id: req.operator.id })
      .select(SELECT).single();
    if (error) throw error;
    return res.status(201).json({ data, message: 'Item de frota criado' });
  } catch (err) { next(err); }
}

async function actualizar(req, res, next) {
  try {
    const { campos, falha } = validar(req.body, { parcial: true });
    if (falha) return erro400(res, ...falha);
    if (!(await unidadeDoOperador(req.operator.id, campos.unit_id))) return erro400(res, 'INVALID_UNIT', 'Tour inválido');
    const { data, error } = await supabaseAdmin
      .from('fleet').update({ ...campos, updated_at: new Date().toISOString() })
      .eq('id', req.params.id).eq('operator_id', req.operator.id)
      .select(SELECT).maybeSingle();
    if (error && error.code !== '22P02') throw error;
    if (!data) return res.status(404).json({ error: 'Não encontrado', code: 'NOT_FOUND' });
    return res.json({ data, message: 'Item actualizado' });
  } catch (err) { next(err); }
}

/* Nao se apaga uma viatura que ainda esta num trabalho ou numa reserva por fazer:
   o trabalho rebentava e a reserva perdia a viatura sem aviso. Pode passar a "Retirado". */
async function eliminar(req, res, next) {
  try {
    const opId = req.operator.id;
    const id = req.params.id;
    const { data: trabalhos, error: e1 } = await supabaseAdmin
      .from('job_assignments').select('id').eq('operator_id', opId).eq('vehicle_id', id).limit(1);
    if (e1 && e1.code !== '22P02') throw e1;
    const { data: reservas, error: e2 } = await supabaseAdmin
      .from('reservations').select('id')
      .eq('operator_id', opId).eq('fleet_id', id).neq('status', 'cancelled').gte('check_in', hojeCaboVerde()).limit(1);
    if (e2 && e2.code !== '22P02') throw e2;
    if (trabalhos?.length || reservas?.length) {
      return res.status(409).json({ error: 'Esta viatura está em uso em trabalhos ou reservas', code: 'FLEET_IN_USE' });
    }
    const { data, error } = await supabaseAdmin
      .from('fleet').delete().eq('id', id).eq('operator_id', opId).select('id');
    if (error && error.code !== '22P02') throw error;
    if (!data?.length) return res.status(404).json({ error: 'Não encontrado', code: 'NOT_FOUND' });
    return res.json({ data: null, message: 'Item eliminado' });
  } catch (err) { next(err); }
}

async function getAvailability(req, res, next) {
  try {
    const { unit_id, date } = req.query;
    if (!unit_id || !date) {
      return res.status(400).json({ error: 'unit_id e date são obrigatórios', code: 'MISSING_FIELDS' });
    }
    const operatorId = getOperatorId(req);

    const { data: viaturas, error: fleetError } = await supabaseAdmin
      .from('fleet')
      .select('id, name, capacity, status')
      .eq('operator_id', operatorId)
      .eq('unit_id', unit_id)
      .eq('status', 'available');
    if (fleetError) throw fleetError;

    const { data: reservas, error: resError } = await supabaseAdmin
      .from('reservations')
      .select('fleet_id, guests, status')
      .eq('operator_id', operatorId)
      .eq('check_in', date)
      .not('fleet_id', 'is', null)
      .not('status', 'in', '("cancelled")');
    if (resError) throw resError;

    const ocupadas = new Set((reservas || []).map(r => r.fleet_id));
    const result = (viaturas || []).map(v => ({
      ...v,
      available: !ocupadas.has(v.id),
    }));

    return res.json({ data: result, message: 'Disponibilidade calculada' });
  } catch (err) { next(err); }
}

module.exports = { listar, criar, actualizar, eliminar, getAvailability };
