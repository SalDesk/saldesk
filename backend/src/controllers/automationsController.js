const { supabaseAdmin } = require('../config/supabase');

const TRIGGERS_VALIDOS = [
  'booking_confirmed', 'checkin_reminder', 'checkout_thanks',
  'days_before_checkin', 'days_after_checkout'
];
const TRIGGERS_COM_DIAS = ['days_before_checkin', 'days_after_checkout'];
const CANAIS = ['email', 'whatsapp'];
const MAX = { name: 120, subject: 200, subject_en: 200, message_pt: 5000, message_en: 5000 };

const erro400 = (res, code, error) => res.status(400).json({ error, code });

/* Valida os campos enviados (no actualizar so os que vierem). Devolve { campos } ou { falha: [code, msg] }. */
function validar(body, triggerType, { parcial = false } = {}) {
  const campos = {};
  for (const chave of ['name', 'subject', 'subject_en', 'message_pt', 'message_en']) {
    if (body[chave] === undefined) continue;
    if (body[chave] !== null && typeof body[chave] !== 'string') return { falha: ['INVALID_VALUE', `Valor inválido: ${chave}`] };
    const v = (body[chave] || '').trim();
    if (v.length > MAX[chave]) return { falha: ['TOO_LONG', `Texto demasiado longo: ${chave}`] };
    campos[chave] = v || null;
  }
  for (const chave of ['name', 'message_pt', 'message_en']) {
    if ((parcial ? body[chave] !== undefined : true) && !campos[chave]) return { falha: ['MISSING_FIELDS', 'Campos obrigatórios em falta'] };
  }
  if (body.channel !== undefined || !parcial) {
    if (!CANAIS.includes(body.channel)) return { falha: ['INVALID_CHANNEL', 'Canal inválido'] };
    campos.channel = body.channel;
  }
  if (body.trigger_days !== undefined || !parcial) {
    if (TRIGGERS_COM_DIAS.includes(triggerType)) {
      const d = body.trigger_days;
      if (!Number.isInteger(d) || d < 1 || d > 365) return { falha: ['INVALID_DAYS', 'Indique um número de dias entre 1 e 365'] };
      campos.trigger_days = d;
    } else {
      campos.trigger_days = null;
    }
  }
  if (body.active !== undefined) {
    if (typeof body.active !== 'boolean') return { falha: ['INVALID_VALUE', 'Valor inválido: active'] };
    campos.active = body.active;
  }
  return { campos };
}

async function listar(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('automations')
      .select('*')
      .eq('operator_id', req.operator.id)
      .order('created_at', { ascending: false });

    if (error) throw error;

    return res.json({ data, message: 'Automações listadas' });
  } catch (err) {
    next(err);
  }
}

async function criar(req, res, next) {
  try {
    const { trigger_type } = req.body;
    if (!TRIGGERS_VALIDOS.includes(trigger_type)) return erro400(res, 'INVALID_TRIGGER', 'Tipo de trigger inválido');
    const { campos, falha } = validar(req.body, trigger_type);
    if (falha) return erro400(res, ...falha);
    if (campos.channel === 'email' && !campos.subject) return erro400(res, 'MISSING_SUBJECT', 'O assunto é obrigatório no email');

    /* uma so automacao por momento e canal: duas iguais mandavam a mesma mensagem duas vezes */
    let q = supabaseAdmin.from('automations').select('id')
      .eq('operator_id', req.operator.id).eq('trigger_type', trigger_type).eq('channel', campos.channel);
    q = campos.trigger_days == null ? q.is('trigger_days', null) : q.eq('trigger_days', campos.trigger_days);
    const { data: existentes, error: erroExistentes } = await q.limit(1);
    if (erroExistentes) throw erroExistentes;
    if (existentes?.length) return res.status(409).json({ error: 'Esta automação já existe', code: 'AUTOMATION_EXISTS' });

    const { data, error } = await supabaseAdmin
      .from('automations')
      .insert({
        operator_id: req.operator.id,
        name: campos.name,
        trigger_type,
        trigger_days: campos.trigger_days,
        channel: campos.channel,
        subject: campos.subject || null,
        subject_en: campos.subject_en || null,
        message_pt: campos.message_pt,
        message_en: campos.message_en,
        active: campos.active ?? true,
      })
      .select()
      .single();

    if (error) throw error;

    return res.status(201).json({ data, message: 'Automação criada com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function actualizar(req, res, next) {
  try {
    const { data: actual, error: erroActual } = await supabaseAdmin
      .from('automations').select('id, trigger_type, channel, subject')
      .eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
    if (erroActual && erroActual.code !== '22P02') throw erroActual;
    if (!actual) return res.status(404).json({ error: 'Automação não encontrada', code: 'NOT_FOUND' });

    const { campos, falha } = validar(req.body, actual.trigger_type, { parcial: true });
    if (falha) return erro400(res, ...falha);
    const canal = campos.channel || actual.channel;
    const assunto = campos.subject !== undefined ? campos.subject : actual.subject;
    if (canal === 'email' && !assunto) return erro400(res, 'MISSING_SUBJECT', 'O assunto é obrigatório no email');

    const { data, error } = await supabaseAdmin
      .from('automations')
      .update({ ...campos, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .eq('operator_id', req.operator.id)
      .select()
      .single();

    if (error) throw error;

    return res.json({ data, message: 'Automação actualizada' });
  } catch (err) {
    next(err);
  }
}

async function eliminar(req, res, next) {
  try {
    const { error } = await supabaseAdmin
      .from('automations')
      .delete()
      .eq('id', req.params.id)
      .eq('operator_id', req.operator.id);

    if (error) throw error;

    return res.json({ data: null, message: 'Automação eliminada' });
  } catch (err) {
    next(err);
  }
}

async function getLogs(req, res, next) {
  try {
    /* so o historico das automacoes do proprio operador */
    const { data: dona, error: erroDona } = await supabaseAdmin
      .from('automations').select('id').eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
    if (erroDona && erroDona.code !== '22P02') throw erroDona;
    if (!dona) return res.status(404).json({ error: 'Automação não encontrada', code: 'NOT_FOUND' });

    const { data, error } = await supabaseAdmin
      .from('automation_logs')
      .select('*, reservations(customer_name, customer_email, check_in, check_out)')
      .eq('automation_id', req.params.id)
      .order('sent_at', { ascending: false })
      .limit(50);

    if (error) throw error;

    return res.json({ data, message: 'Logs listados' });
  } catch (err) {
    next(err);
  }
}

/* Historico de envios de todas as automacoes do operador (separador "Historico de envios") */
async function listarLogs(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('automation_logs')
      .select('id, sent_at, channel, status, error_message, automations!inner(name, operator_id), reservations(customer_name)')
      .eq('automations.operator_id', req.operator.id)
      .order('sent_at', { ascending: false })
      .limit(200);

    if (error) throw error;

    const linhas = (data || []).map((l) => ({
      id: l.id,
      sent_at: l.sent_at,
      channel: l.channel,
      status: l.status,
      error_message: l.error_message,
      automation_name: l.automations?.name || null,
      customer_name: l.reservations?.customer_name || null,
    }));
    return res.json({ data: linhas, message: 'Histórico de envios' });
  } catch (err) {
    next(err);
  }
}

module.exports = { listar, criar, actualizar, eliminar, getLogs, listarLogs };
