const { supabaseAdmin } = require('../config/supabase');
const { encrypt } = require('../utils/encrypt');
const { verifyViatorSignature, verifyGygSignature } = require('../utils/webhookVerify');
const { addWebhookJob, addSyncJob } = require('../queues/queueManager');
const { ehAlteracao } = require('../queues/webhookWorker');

/* ─── Auxiliares ─────────────────────────────────────────── */

async function registarLog(operatorId, channel, eventType, payload, status, errorMsg, externalRef) {
  await supabaseAdmin.from('integration_logs').insert({
    operator_id:   operatorId,
    channel,
    event_type:    eventType,
    payload:       payload || null,
    status,
    error_message: errorMsg || null,
    external_ref:  externalRef || null,
  });
}

/* Repetido = o MESMO evento da mesma reserva ja tratado. Um cancelamento tem a referencia da
   reserva ja importada e nao e repeticao; uma alteracao pode vir varias vezes e trata-se sempre. */
async function verificarIdempotencia(externalRef, channel, evento) {
  if (!externalRef || ehAlteracao(evento)) return false;
  const { data } = await supabaseAdmin
    .from('integration_logs')
    .select('id')
    .eq('external_ref', externalRef)
    .eq('channel', channel)
    .eq('event_type', evento)
    .eq('status', 'processed')
    .limit(1)
    .maybeSingle();
  return !!data;
}

/* De que operador e a reserva recebida: o dono do servico com aquele codigo de produto, senao o
   dono do supplier ID, senao o unico operador ligado ao canal. null quando nao se sabe -- nunca
   se entrega a reserva (nem os dados do cliente) a um operador ao acaso. */
async function operadorDoWebhook(channel, { productCode, supplierId }) {
  const { data: canais, error } = await supabaseAdmin
    .from('operator_channels')
    .select('operator_id, supplier_id')
    .eq('channel', channel)
    .eq('is_active', true);
  if (error) throw error;
  const ligados = canais || [];
  if (!ligados.length) return null;

  if (productCode) {
    const { data: unidades, error: errUnidades } = await supabaseAdmin
      .from('units')
      .select('operator_id')
      .contains('ota_product_ids', { [channel]: String(productCode) });
    if (errUnidades) throw errUnidades;
    const donos = [...new Set((unidades || []).map((u) => u.operator_id))];
    if (donos.length) {
      return donos.length === 1 && ligados.some((c) => c.operator_id === donos[0]) ? donos[0] : null;
    }
  }
  if (supplierId) {
    const doFornecedor = ligados.filter((c) => c.supplier_id === String(supplierId));
    return doFornecedor.length === 1 ? doFornecedor[0].operator_id : null;
  }
  return ligados.length === 1 ? ligados[0].operator_id : null;
}

async function receberWebhook(channel, payload, { externalRef, productCode, supplierId }) {
  const evento = payload?.event || 'booking_event';
  if (await verificarIdempotencia(externalRef, channel, evento)) {
    console.log(`[${channel}] Webhook duplicado ignorado: ${externalRef}`);
    return;
  }
  const operatorId = await operadorDoWebhook(channel, { productCode, supplierId });
  if (!operatorId) {
    console.error(`[${channel}] Webhook sem operador identificado: ref ${externalRef}, produto ${productCode || '-'}`);
    return;
  }
  await registarLog(operatorId, channel, evento, payload, 'received', null, externalRef);
  await addWebhookJob({ channel, operatorId, payload, externalRef });
}

/* ─── Connect / Disconnect ───────────────────────────────── */

async function connectChannel(req, res, next) {
  try {
    const { channel } = req.params;
    const { api_key, supplier_id, product_ids } = req.body;

    if (!['viator', 'getyourguide'].includes(channel)) {
      return res.status(400).json({ error: 'Canal inválido', code: 'INVALID_CHANNEL' });
    }
    if (!api_key) {
      return res.status(400).json({ error: 'api_key é obrigatório', code: 'MISSING_FIELDS' });
    }

    const { data, error } = await supabaseAdmin
      .from('operator_channels')
      .upsert({
        operator_id: req.operator.id,
        channel,
        api_key_enc: encrypt(api_key),
        supplier_id: supplier_id || null,
        product_ids: product_ids || null,
        is_active:   true,
        updated_at:  new Date().toISOString(),
      }, { onConflict: 'operator_id,channel' })
      .select('id, channel, supplier_id, product_ids, is_active, last_sync_at, created_at')
      .single();

    if (error) throw error;

    return res.status(201).json({ data, message: `Canal ${channel} configurado com sucesso` });
  } catch (err) {
    next(err);
  }
}

async function disconnectChannel(req, res, next) {
  try {
    const { channel } = req.params;
    const { error } = await supabaseAdmin
      .from('operator_channels')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('operator_id', req.operator.id)
      .eq('channel', channel);

    if (error) throw error;
    return res.json({ data: null, message: `Canal ${channel} desactivado` });
  } catch (err) {
    next(err);
  }
}

/* ─── Status ─────────────────────────────────────────────── */

async function getStatus(req, res, next) {
  try {
    const [channelsRes, logsRes] = await Promise.all([
      supabaseAdmin
        .from('operator_channels')
        .select('id, channel, supplier_id, product_ids, is_active, last_sync_at, sync_error, created_at')
        .eq('operator_id', req.operator.id),
      supabaseAdmin
        .from('integration_logs')
        .select('channel, status')
        .eq('operator_id', req.operator.id),
    ]);

    if (channelsRes.error) throw channelsRes.error;
    if (logsRes.error) throw logsRes.error;

    const channels = (channelsRes.data || []).map((c) => {
      const logs = (logsRes.data || []).filter((l) => l.channel === c.channel);
      return {
        ...c,
        total_events:    logs.length,
        failed_events:   logs.filter((l) => l.status === 'failed').length,
        processed_events: logs.filter((l) => l.status === 'processed').length,
      };
    });

    const configured = ['viator', 'getyourguide'].map((ch) => {
      const existing = channels.find((c) => c.channel === ch);
      return existing || { channel: ch, is_active: false, configured: false };
    });

    return res.json({ data: configured, message: 'Estado das integrações' });
  } catch (err) {
    next(err);
  }
}

/* ─── Sync manual ────────────────────────────────────────── */

async function syncManual(req, res, next) {
  try {
    const { channel } = req.body;

    let consulta = supabaseAdmin
      .from('operator_channels')
      .select('id, channel')
      .eq('operator_id', req.operator.id)
      .eq('is_active', true);
    if (channel) consulta = consulta.eq('channel', channel);
    const { data: channels, error } = await consulta;
    if (error) throw error;

    if (!channels?.length) {
      return res.status(404).json({ error: 'Nenhum canal activo encontrado', code: 'NOT_FOUND' });
    }

    for (const ch of channels) {
      await addSyncJob({ channelId: ch.id, operatorId: req.operator.id, channel: ch.channel });
    }

    return res.json({ data: null, message: `Sincronização iniciada para ${channels.length} canal(is)` });
  } catch (err) {
    next(err);
  }
}

/* ─── Logs ───────────────────────────────────────────────── */

async function getLogs(req, res, next) {
  try {
    const { channel, status } = req.query;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    let q = supabaseAdmin
      .from('integration_logs')
      .select('*', { count: 'exact' })
      .eq('operator_id', req.operator.id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (channel) q = q.eq('channel', channel);
    if (status)  q = q.eq('status', status);

    const { data, error, count } = await q;
    if (error) throw error;

    return res.json({ data, total: count, message: 'Logs listados' });
  } catch (err) {
    next(err);
  }
}

/* ─── Webhooks ───────────────────────────────────────────── */

async function viatorWebhook(req, res, next) {
  res.status(200).json({ received: true });

  try {
    if (!verifyViatorSignature(req)) {
      console.warn('[Viator] Webhook com assinatura invalida');
      return;
    }

    const payload = req.body;
    const b = payload?.booking || payload || {};
    await receberWebhook('viator', payload, {
      externalRef: b.bookingRef || payload?.bookingRef || null,
      productCode: b.productCode || null,
      supplierId:  b.supplierId || payload?.supplierId || null,
    });
  } catch (err) {
    console.error('[Viator] Erro no webhook handler:', err.message);
  }
}

async function gygWebhook(req, res, next) {
  res.status(200).json({ received: true });

  try {
    if (!verifyGygSignature(req)) {
      console.warn('[GYG] Webhook com assinatura invalida');
      return;
    }

    const payload = req.body;
    const b = payload?.booking || payload || {};
    const ref = payload?.booking?.id || payload?.bookingId || null;
    await receberWebhook('getyourguide', payload, {
      externalRef: ref === null ? null : String(ref),
      productCode: b.tour_id || b.activity_id || null,
      supplierId:  null,
    });
  } catch (err) {
    console.error('[GYG] Erro no webhook handler:', err.message);
  }
}

module.exports = { connectChannel, disconnectChannel, getStatus, syncManual, getLogs, viatorWebhook, gygWebhook };
