const { supabaseAdmin } = require('../config/supabase');
const { randomUUID } = require('crypto');
const { criarAviso, textosEmTodasAsLinguas } = require('../helpers/textosAvisos');

function getOperatorId(req) {
  return req.operator?.id || req.staff?.operator_id;
}

/* Na lingua do operador avisado (sem lingua, portugues). Nunca lanca. */
function notificarOperador(operador, tipo, chave, params, link) {
  return criarAviso(supabaseAdmin, { operador, tipo, chave, params, link })
    .then(({ error }) => { if (error) console.error('[Parcerias] Erro ao notificar:', error.message); });
}

/* Comissao entre 0 e 50 % (o mesmo limite do formulario); valor medio >= 0 */
const COMISSAO_MAX = 50;
function erroValores(body) {
  if (body.commission_pct !== undefined && body.commission_pct !== null && body.commission_pct !== '') {
    const c = Number(body.commission_pct);
    if (!Number.isFinite(c) || c < 0 || c > COMISSAO_MAX) {
      return { error: `A comissão tem de estar entre 0 e ${COMISSAO_MAX} %.`, code: 'INVALID_COMMISSION' };
    }
  }
  if (body.avg_booking_value !== undefined && body.avg_booking_value !== null && body.avg_booking_value !== '') {
    const v = Number(body.avg_booking_value);
    if (!Number.isFinite(v) || v < 0) return { error: 'Valor inválido.', code: 'INVALID_AMOUNT' };
  }
  return null;
}

function toRow(body) {
  const row = {};
  if (body.name !== undefined) row.name = body.name;
  if (body.partner_type !== undefined) row.partner_type = body.partner_type;
  if (body.partnership_type !== undefined) row.partnership_type = body.partnership_type;
  if (body.commission_pct !== undefined) row.commission_pct = Number(body.commission_pct) || 0;
  if (body.avg_booking_value !== undefined) row.avg_booking_value = Number(body.avg_booking_value) || 0;
  if (body.message_pt !== undefined) row.message_pt = body.message_pt || null;
  if (body.message_en !== undefined) row.message_en = body.message_en || null;
  if (body.active !== undefined) row.active = body.active;
  return row;
}

async function listar(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('partners').select('*').eq('operator_id', getOperatorId(req)).order('created_at', { ascending: false });
    if (error) throw error;
    const lista = data || [];

    /* Parceiros SalDesk aceites: contadores reais a partir das ligacoes (uma so consulta) */
    if (lista.some((p) => p.partner_operator_id && p.status === 'accepted')) {
      const me = getOperatorId(req);
      const { data: ligacoes, error: lerErr } = await supabaseAdmin
        .from('partner_bookings')
        .select('seller_operator_id, provider_operator_id, partner_price, paid_at')
        .eq('status', 'active')
        .or(`seller_operator_id.eq.${me},provider_operator_id.eq.${me}`);
      if (lerErr) throw lerErr;
      for (const p of lista) {
        if (!p.partner_operator_id || p.status !== 'accepted') continue;
        let enviadas = 0, recebidas = 0, aReceber = 0, aPagar = 0;
        for (const l of ligacoes || []) {
          const preco = Number(l.partner_price) || 0;
          if (l.seller_operator_id === me && l.provider_operator_id === p.partner_operator_id) {
            enviadas += 1;
            if (!l.paid_at) aPagar += preco;
          } else if (l.provider_operator_id === me && l.seller_operator_id === p.partner_operator_id) {
            recebidas += 1;
            if (!l.paid_at) aReceber += preco;
          }
        }
        p.bookings_sent = enviadas;
        p.bookings_received = recebidas;
        p.to_receive = Math.round(aReceber * 100) / 100;
        p.to_pay = Math.round(aPagar * 100) / 100;
        p.counts_automatic = true;
      }
    }
    return res.json({ data: lista, message: 'Parceiros' });
  } catch (err) { next(err); }
}

async function criar(req, res, next) {
  try {
    const { name } = req.body;
    if (!name) return res.status(400).json({ error: 'Nome é obrigatório', code: 'MISSING_FIELDS' });
    const invalido = erroValores(req.body);
    if (invalido) return res.status(400).json(invalido);

    const { data, error } = await supabaseAdmin
      .from('partners').insert({ operator_id: getOperatorId(req), ...toRow(req.body) }).select().single();
    if (error) throw error;
    return res.status(201).json({ data, message: 'Parceiro criado' });
  } catch (err) { next(err); }
}

async function actualizar(req, res, next) {
  try {
    const invalido = erroValores(req.body);
    if (invalido) return res.status(400).json(invalido);
    const { data, error } = await supabaseAdmin
      .from('partners')
      .update({ ...toRow(req.body), updated_at: new Date().toISOString() })
      .eq('id', req.params.id).eq('operator_id', getOperatorId(req))
      .select().single();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Parceiro não encontrado', code: 'NOT_FOUND' });
    return res.json({ data, message: 'Parceiro actualizado' });
  } catch (err) { next(err); }
}

async function eliminar(req, res, next) {
  try {
    const operatorId = getOperatorId(req);
    const { data: linha } = await supabaseAdmin
      .from('partners').select('status, partnership_group_id, partner_operator_id, requested_by_operator_id, name').eq('id', req.params.id).eq('operator_id', operatorId).maybeSingle();
    if (!linha) return res.status(404).json({ error: 'Parceiro não encontrado', code: 'NOT_FOUND' });

    /* Um pedido pendente cancelado por qualquer um dos lados nao deve deixar
       a linha do outro lado pendurada -- apaga as duas. Uma parceria aceite
       tambem e bilateral: terminar apaga as duas linhas e avisa o outro
       operador. Parcerias recusadas so apagam a propria linha. */
    if (['pending', 'accepted'].includes(linha.status) && linha.partnership_group_id) {
      const { error } = await supabaseAdmin.from('partners').delete().eq('partnership_group_id', linha.partnership_group_id);
      if (error) throw error;
      if (linha.status === 'accepted') {
        await notificarOperador(linha.partner_operator_id, 'partnership_ended', 'parceria_terminada', { nome: req.operator.name }, '/parcerias');
      } else {
        /* Pedido cancelado: a notificacao "quer ser seu parceiro" deixa de fazer sentido */
        const pediEu = linha.requested_by_operator_id === operatorId;
        const destinatario = pediEu ? linha.partner_operator_id : operatorId;
        const requerente = pediEu ? req.operator.name : linha.name;
        const { error: errNotif } = await supabaseAdmin.from('notifications').delete()
          .eq('operator_id', destinatario)
          .eq('notification_type', 'partnership_request')
          .in('content', textosEmTodasAsLinguas('parceria_pedido', { nome: requerente }));
        if (errNotif) console.error('[Parcerias] Erro ao apagar notificacao:', errNotif.message);
      }
    } else {
      const { error } = await supabaseAdmin.from('partners').delete().eq('id', req.params.id).eq('operator_id', operatorId);
      if (error) throw error;
    }
    return res.json({ message: 'Parceiro eliminado' });
  } catch (err) { next(err); }
}

async function registarReserva(req, res, next) {
  try {
    const { direction, delta } = req.body;
    if (!['sent', 'received'].includes(direction)) return res.status(400).json({ error: 'Direcção inválida', code: 'INVALID_DIRECTION' });
    /* Inteiro de 1 a 1000 (sem delta conta 1); nunca negativo */
    const inc = delta === undefined || delta === null || delta === '' ? 1 : Number(delta);
    if (!Number.isInteger(inc) || inc < 1 || inc > 1000) {
      return res.status(400).json({ error: 'Número de reservas inválido.', code: 'INVALID_DELTA' });
    }

    const { data: parceiro } = await supabaseAdmin
      .from('partners').select('bookings_sent, bookings_received, partner_operator_id').eq('id', req.params.id).eq('operator_id', getOperatorId(req)).maybeSingle();
    if (!parceiro) return res.status(404).json({ error: 'Parceiro não encontrado', code: 'NOT_FOUND' });
    if (parceiro.partner_operator_id) {
      return res.status(409).json({ error: 'Com operadores SalDesk, as reservas são contadas automaticamente', code: 'PARTNER_COUNTS_AUTOMATIC' });
    }

    const updates = direction === 'sent'
      ? { bookings_sent: parceiro.bookings_sent + inc }
      : { bookings_received: parceiro.bookings_received + inc };

    const { data, error } = await supabaseAdmin
      .from('partners').update({ ...updates, updated_at: new Date().toISOString() }).eq('id', req.params.id).select().single();
    if (error) throw error;
    return res.json({ data, message: 'Reservas registadas' });
  } catch (err) { next(err); }
}

/* Pesquisa de operadores reais para escolher como parceiro -- scoped a esta
   funcionalidade (so campos nao sensiveis, so operadores com onboarding
   concluido, nunca o proprio operador). Nao e um directorio geral. */
async function pesquisarOperadores(req, res, next) {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ data: [], message: 'Pesquisa demasiado curta' });

    const { data, error } = await supabaseAdmin
      .from('operators')
      .select('id, name, slug, logo_url, operator_type')
      .ilike('name', `%${q}%`)
      .eq('onboarding_complete', true)
      .eq('is_demo', false)
      .neq('id', getOperatorId(req))
      .limit(10);
    if (error) throw error;
    return res.json({ data: data || [], message: 'Operadores encontrados' });
  } catch (err) { next(err); }
}

/* Pedido de parceria a um operador real -- cria DUAS linhas (uma por cada
   lado, ligadas por partnership_group_id) em vez de uma linha partilhada,
   para nao ter de inverter o significado de bookings_sent/bookings_received
   consoante quem esta a ver -- cada lado le sempre a sua propria linha,
   exactamente como ja acontecia para parceiros de texto livre. */
async function criarPedidoParceria(req, res, next) {
  try {
    const operatorId = getOperatorId(req);
    const { partner_operator_id, partnership_type, commission_pct, avg_booking_value, message_pt, message_en } = req.body;

    if (!partner_operator_id) {
      return res.status(400).json({ error: 'partner_operator_id é obrigatório', code: 'MISSING_FIELDS' });
    }
    const invalido = erroValores(req.body);
    if (invalido) return res.status(400).json(invalido);
    if (partner_operator_id === operatorId) {
      return res.status(400).json({ error: 'Não pode ser parceiro de si próprio', code: 'INVALID_PARTNER' });
    }

    const { data: alvo } = await supabaseAdmin
      .from('operators').select('id, name, operator_type, language').eq('id', partner_operator_id).eq('onboarding_complete', true).eq('is_demo', false).maybeSingle();
    if (!alvo) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    /* Este par tem sempre DUAS linhas (uma por lado) quando ja existe uma
       parceria pending/accepted -- .maybeSingle() falhava em silencio com
       "multiple rows" (o erro nunca era verificado) e o pedido duplicado
       passava sempre. Basta confirmar que a lista nao vem vazia. */
    const { data: existente } = await supabaseAdmin
      .from('partners')
      .select('id')
      .in('status', ['pending', 'accepted'])
      .or(`and(operator_id.eq.${operatorId},partner_operator_id.eq.${partner_operator_id}),and(operator_id.eq.${partner_operator_id},partner_operator_id.eq.${operatorId})`);
    if (existente?.length > 0) {
      return res.status(409).json({ error: 'Já existe uma parceria (pendente ou activa) com este operador', code: 'ALREADY_EXISTS' });
    }

    const proprio = req.operator;
    const partnershipGroupId = randomUUID();
    const camposComuns = {
      partnership_type: partnership_type || 'recommendation',
      commission_pct:     Number(commission_pct) || 0,
      avg_booking_value:  Number(avg_booking_value) || 0,
      message_pt: message_pt || null,
      message_en: message_en || null,
      status: 'pending',
      partnership_group_id: partnershipGroupId,
      requested_by_operator_id: operatorId,
    };

    const { data, error } = await supabaseAdmin.from('partners').insert([
      { operator_id: operatorId, partner_operator_id: alvo.id, partner_type: alvo.operator_type, name: alvo.name, ...camposComuns },
      { operator_id: alvo.id, partner_operator_id: operatorId, partner_type: proprio.operator_type, name: proprio.name, ...camposComuns },
    ]).select();
    if (error) throw error;

    await notificarOperador(alvo, 'partnership_request', 'parceria_pedido', { nome: proprio.name }, '/parcerias?tab=pedidos');

    return res.status(201).json({ data: data.find(r => r.operator_id === operatorId), message: 'Pedido de parceria enviado' });
  } catch (err) { next(err); }
}

/* So o destinatario do pedido (dono da linha respondida) pode aceitar/
   recusar -- actualiza as DUAS linhas do partnership_group_id, ja que a
   posse da linha do destinatario confirma a legitimidade da resposta. */
async function responderPedidoParceria(req, res, next) {
  try {
    const operatorId = getOperatorId(req);
    const { status } = req.body;
    if (!['accepted', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'status inválido', code: 'INVALID_STATUS' });
    }

    const { data: linha } = await supabaseAdmin
      .from('partners').select('*').eq('id', req.params.id).eq('operator_id', operatorId).maybeSingle();
    if (!linha) return res.status(404).json({ error: 'Pedido não encontrado', code: 'NOT_FOUND' });
    if (linha.status !== 'pending') {
      return res.status(400).json({ error: 'Este pedido já foi respondido', code: 'ALREADY_RESPONDED' });
    }
    if (linha.requested_by_operator_id === operatorId) {
      return res.status(403).json({ error: 'Não pode responder ao seu próprio pedido', code: 'FORBIDDEN' });
    }

    const { data, error } = await supabaseAdmin
      .from('partners')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('partnership_group_id', linha.partnership_group_id)
      .select();
    if (error) throw error;

    const proprio = req.operator;
    const tipo = status === 'accepted' ? 'partnership_accepted' : 'partnership_rejected';
    const chave = status === 'accepted' ? 'parceria_aceite' : 'parceria_recusada';
    await notificarOperador(linha.partner_operator_id, tipo, chave, { nome: proprio.name }, '/parcerias');

    return res.json({ data: data.find(r => r.operator_id === operatorId), message: `Pedido ${status === 'accepted' ? 'aceite' : 'recusado'}` });
  } catch (err) { next(err); }
}

module.exports = {
  listar, criar, actualizar, eliminar, registarReserva,
  pesquisarOperadores, criarPedidoParceria, responderPedidoParceria,
};
