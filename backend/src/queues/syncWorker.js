const { supabaseAdmin } = require('../config/supabase');
const { decrypt } = require('../utils/encrypt');
const axios = require('axios');

async function processSyncJob({ data }) {
  const { channelId, operatorId, channel } = data;

  const { data: ch } = await supabaseAdmin
    .from('operator_channels')
    .select('*')
    .eq('id', channelId)
    .single();

  if (!ch || !ch.is_active) return;

  /* Nada a enviar nao e uma sincronizacao feita: fica dito o que falta, sem data nem sucesso */
  const { data: unidades, error: errUnidades } = await supabaseAdmin
    .from('units')
    .select('id, name, ota_product_ids')
    .eq('operator_id', operatorId)
    .eq('status', 'active');
  if (errUnidades) throw errUnidades;
  const ligadas = (unidades || []).filter((u) => u.ota_product_ids?.[channel]);
  const impedimento = razaoParaNaoEnviar(channel, ch, ligadas);
  if (impedimento) {
    await supabaseAdmin
      .from('operator_channels')
      .update({ sync_error: impedimento, updated_at: new Date().toISOString() })
      .eq('id', channelId);
    return;
  }

  const apiKey = decrypt(ch.api_key_enc);
  const hoje   = new Date().toISOString().split('T')[0];
  const fim    = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  /* Obter reservas e datas bloqueadas do periodo */
  const [reservasRes, bloqueiosRes] = await Promise.all([
    supabaseAdmin
      .from('reservations')
      .select('unit_id, check_in, check_out, status')
      .eq('operator_id', operatorId)
      .neq('status', 'cancelled')
      .lte('check_in', fim)
      .gte('check_out', hoje),
    supabaseAdmin
      .from('blocked_dates')
      .select('unit_id, date')
      .in('unit_id', ligadas.map((u) => u.id))
      .gte('date', hoje)
      .lte('date', fim),
  ]);
  /* Sem estes dados enviava-se tudo como livre: falha e a fila volta a tentar */
  if (reservasRes.error) throw reservasRes.error;
  if (bloqueiosRes.error) throw bloqueiosRes.error;

  const daysUnavailable = {};
  for (const r of reservasRes.data || []) {
    const cur = new Date(r.check_in + 'T00:00:00Z');
    const endBruto = new Date(r.check_out + 'T00:00:00Z');
    /* Tours/actividades sao reservas de um so dia (check_in === check_out) --
       sem normalizar, "end" ficava igual a "cur" e o while nunca corria,
       nunca reportando esse dia como indisponivel aos canais OTA (risco real
       de overbooking vindo de fora). */
    const end = endBruto > cur ? endBruto : new Date(cur.getTime() + 86400000);
    while (cur < end) {
      const ds = cur.toISOString().split('T')[0];
      if (!daysUnavailable[r.unit_id]) daysUnavailable[r.unit_id] = new Set();
      daysUnavailable[r.unit_id].add(ds);
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }
  for (const b of bloqueiosRes.data || []) {
    if (!daysUnavailable[b.unit_id]) daysUnavailable[b.unit_id] = new Set();
    daysUnavailable[b.unit_id].add(b.date);
  }

  let syncError = null;

  try {
    if (channel === 'viator') {
      await sincronizarViator(apiKey, ch.supplier_id, ligadas, daysUnavailable);
    } else if (channel === 'getyourguide') {
      await sincronizarGyg(apiKey, ligadas, daysUnavailable);
    }
  } catch (err) {
    syncError = err.message;
    await supabaseAdmin.from('integration_logs').insert({
      operator_id: operatorId, channel,
      event_type: 'sync_failed', payload: { error: err.message },
      status: 'failed', error_message: err.message,
    });
  }

  await supabaseAdmin
    .from('operator_channels')
    .update({
      ...(syncError ? {} : { last_sync_at: new Date().toISOString() }),
      sync_error:   syncError || null,
      updated_at:   new Date().toISOString(),
    })
    .eq('id', channelId);

  if (!syncError) {
    await supabaseAdmin.from('integration_logs').insert({
      operator_id: operatorId, channel,
      event_type: 'sync_success', payload: { units: ligadas.length },
      status: 'processed',
    });
  }
}

function razaoParaNaoEnviar(channel, ch, ligadas) {
  const nome = channel === 'viator' ? 'Viator' : 'GetYourGuide';
  const url = channel === 'viator' ? process.env.VIATOR_API_BASE_URL : process.env.GYG_API_BASE_URL;
  if (!url) return `O envio para a ${nome} ainda não está disponível.`;
  if (channel === 'viator' && !ch.supplier_id) return 'Falta o Supplier ID da Viator.';
  if (!ligadas.length) return `Nenhum serviço activo tem o código do produto ${nome}. Preencha-o na edição do serviço.`;
  return null;
}

/* Envia sempre, mesmo sem dias ocupados: so assim um dia que ficou livre volta a abrir no canal */
async function sincronizarViator(apiKey, supplierId, units, daysUnavailable) {
  /* Viator Connectivity API — actualizar disponibilidade */
  const baseUrl = process.env.VIATOR_API_BASE_URL;
  for (const unit of units) {
    const blocked = [...(daysUnavailable[unit.id] || [])].sort();
    await axios.post(
      `${baseUrl}/availability/schedules/update`,
      { supplierId, productCode: unit.ota_product_ids.viator, blocked },
      { headers: { 'exp-api-key': apiKey, 'Content-Type': 'application/json' }, timeout: 10000 }
    );
  }
}

async function sincronizarGyg(apiKey, units, daysUnavailable) {
  const baseUrl = process.env.GYG_API_BASE_URL;
  for (const unit of units) {
    const blocked = [...(daysUnavailable[unit.id] || [])].sort();
    await axios.put(
      `${baseUrl}/availability`,
      { product_id: unit.ota_product_ids.getyourguide, blocked_dates: blocked },
      { headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, timeout: 10000 }
    );
  }
}

module.exports = { processSyncJob };
