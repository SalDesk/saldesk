const { supabaseAdmin } = require('../config/supabase');
const { podeAvaliarViajante, hojeCaboVerde } = require('../helpers/pedidoAvaliacao');
const { criarAviso } = require('../helpers/textosAvisos');
const { getDiscoverCatalog } = require('../services/discoverCatalogService');
const PDFDocument = require('pdfkit');
const { desenharRecibo } = require('../helpers/receiptPdf');
const { frontendBase } = require('../utils/urls');
// As reservas do viajante sao as que tem o email dele (curingas do LIKE escapados, igualdade exacta)
const { padraoEmail, mesmoEmail } = require('../helpers/emailPadrao');
const { ligarAoGuia } = require('../helpers/avaliacaoGuia');

/* Reservas, recibos e avaliacoes so com o email confirmado: sem isto, quem soubesse o email de
   um turista criava uma conta com ele e via as reservas dele (helpers/verificacaoEmailViajante.js) */
function exigirEmailConfirmado(req, res) {
  if (req.traveler && req.traveler.email_verificado === true) return false;
  res.status(403).json({ error: 'Confirme o seu email para ver as suas reservas', code: 'EMAIL_NOT_VERIFIED' });
  return true;
}

async function getProfile(req, res) {
  return res.json({ data: req.traveler, message: 'Perfil do viajante' });
}

async function updateProfile(req, res, next) {
  try {
    const { name, phone, country, language, avatar_url } = req.body;
    const updates = { updated_at: new Date().toISOString() };
    if (name !== undefined) updates.name = name;
    if (phone !== undefined) updates.phone = phone || null;
    if (country !== undefined) updates.country = country || null;
    if (language !== undefined) updates.language = language;
    if (avatar_url !== undefined) updates.avatar_url = avatar_url || null;

    const { data, error } = await supabaseAdmin
      .from('travelers')
      .update(updates)
      .eq('id', req.traveler.id)
      .select()
      .single();

    if (error) throw error;
    return res.json({ data: { ...data, email_verificado: req.traveler.email_verificado }, message: 'Perfil actualizado' });
  } catch (err) {
    next(err);
  }
}

/* Reservas do viajante entre TODOS os operadores -- reservations.customer_email
   ja e denormalizado por linha, sem depender de customers (que e so CRM por
   operador). Case-insensitive porque o email e escrito livremente em cada
   formulario de reserva, sem normalizacao garantida. */
async function getBookings(req, res, next) {
  try {
    if (exigirEmailConfirmado(req, res)) return;
    const email = req.traveler.email.trim().toLowerCase();

    const { data: linhas, error } = await supabaseAdmin
      .from('reservations')
      .select('*')
      .ilike('customer_email', padraoEmail(email))
      .order('check_in', { ascending: false });

    if (error) throw error;
    /* retencoes substituidas ou abandonadas nao sao reservas do viajante; 'paid_after_expiry' fica (foi cobrada) */
    const reservations = (linhas || []).filter(r => mesmoEmail(r.customer_email, email)
      && r.cancel_reason !== 'replaced' && r.cancel_reason !== 'payment_not_completed');
    if (!reservations.length) return res.json({ data: [] });

    const operatorIds = [...new Set(reservations.map(r => r.operator_id))];
    const unitIds = [...new Set(reservations.map(r => r.unit_id))];

    const [{ data: operators }, { data: units }] = await Promise.all([
      supabaseAdmin.from('operators').select('id, name, slug').in('id', operatorIds),
      supabaseAdmin.from('units').select('id, name, images').in('id', unitIds),
    ]);

    const operatorMap = Object.fromEntries((operators || []).map(o => [o.id, o]));
    const unitMap = Object.fromEntries((units || []).map(u => [u.id, u]));

    const reservationIds = reservations.map(r => r.id);
    const { data: reviews } = await supabaseAdmin
      .from('reviews')
      .select('reservation_id, rating, comment')
      .in('reservation_id', reservationIds)
      .not('rating', 'is', null);
    const reviewMap = Object.fromEntries((reviews || []).map(rv => [rv.reservation_id, rv]));

    const enriched = reservations.map(r => ({
      ...r,
      operator_name: operatorMap[r.operator_id]?.name || null,
      operator_slug: operatorMap[r.operator_id]?.slug || null,
      unit_name: unitMap[r.unit_id]?.name || null,
      unit_image: unitMap[r.unit_id]?.images?.[0] || null,
      review: reviewMap[r.id] || null,
      can_review: podeAvaliarViajante(r, hojeCaboVerde(new Date())) && !reviewMap[r.id],
    }));

    return res.json({ data: enriched, message: 'Reservas listadas' });
  } catch (err) {
    next(err);
  }
}

/* So permite avaliar reservas ja terminadas (check_out passado, mesmo sem check-out marcado) e que pertencam
   mesmo ao viajante autenticado (por customer_email, mesma verificacao de
   getBookings) -- nunca confia no reservation_id vindo do cliente sem
   validar a posse. Reaproveita a mesma tabela reviews e o mesmo efeito
   (is_public=true ao submeter, sem fila de moderacao) do fluxo existente
   por token em reviewController.js, mas dispensa o token porque o viajante
   ja esta autenticado. */
async function submitReview(req, res, next) {
  try {
    if (exigirEmailConfirmado(req, res)) return;
    const { reservationId } = req.params;
    const { rating, comment } = req.body;
    const email = req.traveler.email.trim().toLowerCase();

    const { data: reservation } = await supabaseAdmin
      .from('reservations')
      .select('id, operator_id, customer_id, customer_email, status, check_out')
      .eq('id', reservationId)
      .maybeSingle();

    if (!reservation || !mesmoEmail(reservation.customer_email, email)) {
      return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    }
    if (!podeAvaliarViajante(reservation, hojeCaboVerde(new Date()))) {
      return res.status(400).json({ error: 'Só pode avaliar reservas já concluídas', code: 'INVALID_STATUS' });
    }

    const { data: existing } = await supabaseAdmin
      .from('reviews')
      .select('id, rating')
      .eq('reservation_id', reservationId)
      .maybeSingle();

    if (existing?.rating) {
      return res.status(409).json({ error: 'Já avaliou esta reserva', code: 'ALREADY_REVIEWED' });
    }

    const texto = typeof comment === 'string' ? comment.trim() : '';
    const payload = { rating, comment: texto || null, is_public: true, review_token: null, token_expires_at: null };
    /* um pedido por responder so e preenchido se ainda nao tiver nota; dois envios ao mesmo tempo dao
       409 (a UNIQUE da reserva ou o filtro rating null), nunca 500 nem duas avaliacoes */
    const { data, error } = existing
      ? await supabaseAdmin.from('reviews').update(payload).eq('id', existing.id).is('rating', null).select('id, reservation_id, rating, comment').maybeSingle()
      : await supabaseAdmin.from('reviews').insert({
        operator_id: reservation.operator_id, reservation_id: reservationId, customer_id: reservation.customer_id || null, ...payload,
      }).select('id, reservation_id, rating, comment').maybeSingle();

    if (error && error.code !== '23505') throw error;
    if (!data) return res.status(409).json({ error: 'Já avaliou esta reserva', code: 'ALREADY_REVIEWED' });

    /* na lingua do operador; nunca lanca */
    const { error: notifErr } = await criarAviso(supabaseAdmin, {
      operador: reservation.operator_id, tipo: 'new_review', chave: 'nova_avaliacao', params: { nota: rating }, link: '/avaliacoes',
    });
    if (notifErr) console.error('[Notificacao] Erro ao criar notificacao:', notifErr.message);

    /* a avaliacao fica com o guia da reserva e a media dele recalcula-se */
    await ligarAoGuia(data);

    return res.status(201).json({ data: { rating: data.rating, comment: data.comment }, message: 'Avaliação enviada, obrigado!' });
  } catch (err) {
    next(err);
  }
}

async function getWishlist(req, res, next) {
  try {
    const { data: rows, error } = await supabaseAdmin
      .from('traveler_wishlist')
      .select('*')
      .eq('traveler_id', req.traveler.id)
      .order('created_at', { ascending: false });

    if (error) throw error;
    if (!rows?.length) return res.json({ data: [] });

    const unitIds = [...new Set(rows.map(r => r.unit_id))];
    const { data: units } = await supabaseAdmin
      .from('units')
      .select('id, name, images, base_price, unit_type, status, conect_status, operator_id')
      .in('id', unitIds);

    const operatorIds = [...new Set((units || []).map(u => u.operator_id))];
    const { data: operators } = await supabaseAdmin
      .from('operators').select('id, name, slug').in('id', operatorIds);

    const unitMap = Object.fromEntries((units || []).map(u => [u.id, u]));
    const operatorMap = Object.fromEntries((operators || []).map(o => [o.id, o]));

    const enriched = rows.map(r => {
      const unit = unitMap[r.unit_id];
      const operator = unit ? operatorMap[unit.operator_id] : null;
      return {
        unit_id: r.unit_id,
        saved_at: r.created_at,
        unit_name: unit?.name || null,
        images: unit?.images || [],
        base_price: unit?.base_price ?? null,
        unit_type: unit?.unit_type || null,
        still_published: unit?.conect_status === 'published' && unit?.status === 'active',
        operator_name: operator?.name || null,
        operator_slug: operator?.slug || null,
      };
    });

    return res.json({ data: enriched, message: 'Wishlist listada' });
  } catch (err) {
    next(err);
  }
}

async function addWishlist(req, res, next) {
  try {
    const { unit_id } = req.body;

    const { data, error } = await supabaseAdmin
      .from('traveler_wishlist')
      .insert({ traveler_id: req.traveler.id, unit_id })
      .select()
      .single();

    if (error) {
      /* unique(traveler_id, unit_id) -- ja guardado, devolve idempotentemente */
      if (error.code === '23505') {
        const { data: existing } = await supabaseAdmin
          .from('traveler_wishlist')
          .select('*')
          .eq('traveler_id', req.traveler.id)
          .eq('unit_id', unit_id)
          .single();
        return res.json({ data: existing, message: 'Já estava nos guardados' });
      }
      throw error;
    }

    return res.status(201).json({ data, message: 'Adicionado a wishlist' });
  } catch (err) {
    next(err);
  }
}

async function removeWishlist(req, res, next) {
  try {
    const { error } = await supabaseAdmin
      .from('traveler_wishlist')
      .delete()
      .eq('traveler_id', req.traveler.id)
      .eq('unit_id', req.params.unitId);

    if (error) throw error;
    return res.json({ data: null, message: 'Removido da wishlist' });
  } catch (err) {
    next(err);
  }
}

/* Recomendacoes reais, baseadas em conteudo -- nunca ML, nunca fabricadas.
   Junta o historico do viajante (wishlist + reservas), deriva as
   categorias/ilhas que isso representa, e pontua o resto do catalogo por
   correspondencia (categoria pesa mais que ilha). Sem historico, ou sem
   nenhuma correspondencia (ex: category_id ainda nao preenchido em nenhuma
   unidade -- estado real da BD nesta data), cai honestamente no catalogo
   ja ordenado por popularidade que getDiscoverCatalog devolve -- o campo
   "personalized" na resposta e o que impede o frontend de alegar
   personalizacao que nao aconteceu. */
async function getRecommendations(req, res, next) {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 6, 20);
    const email = req.traveler.email.trim().toLowerCase();

    const [{ data: wishRows }, { data: bookingRows }, catalog] = await Promise.all([
      supabaseAdmin.from('traveler_wishlist').select('unit_id').eq('traveler_id', req.traveler.id),
      supabaseAdmin.from('reservations').select('unit_id, customer_email').ilike('customer_email', padraoEmail(email)),
      getDiscoverCatalog(),
    ]);

    const historyIds = new Set([
      ...(wishRows || []).map(r => r.unit_id),
      ...(req.traveler.email_verificado === true ? bookingRows || [] : []).filter(r => mesmoEmail(r.customer_email, email)).map(r => r.unit_id),
    ]);
    const historyItems = catalog.filter(c => historyIds.has(c.unit_id));
    const categorySet = new Set(historyItems.map(i => i.category_id).filter(Boolean));
    const islandSet    = new Set(historyItems.map(i => i.island_id).filter(Boolean));
    const candidates   = catalog.filter(c => !historyIds.has(c.unit_id));

    let personalized = false;
    let ranked;

    if (categorySet.size === 0 && islandSet.size === 0) {
      ranked = candidates; // ja vem ordenado por recent_bookings desc, depois created_at desc
    } else {
      const scored = candidates.map(c => ({
        item: c,
        score: (categorySet.has(c.category_id) ? 2 : 0) + (islandSet.has(c.island_id) ? 1 : 0),
      }));
      const matched = scored
        .filter(s => s.score > 0)
        /* desempate pelas estrelas da propria experiencia (nunca pela media do operador) */
        .sort((a, b) => b.score - a.score
          || (b.item.unit_avg_rating || 0) - (a.item.unit_avg_rating || 0)
          || (b.item.unit_review_count || 0) - (a.item.unit_review_count || 0)
          || b.item.recent_bookings - a.item.recent_bookings);

      if (matched.length) {
        personalized = true;
        ranked = [...matched.map(s => s.item), ...scored.filter(s => s.score === 0).map(s => s.item)];
      } else {
        ranked = candidates;
      }
    }

    return res.json({
      data: ranked.slice(0, limit),
      personalized,
      message: personalized ? 'Recomendacoes personalizadas' : 'Populares agora',
    });
  } catch (err) {
    next(err);
  }
}

/* Notificacoes reais (traveler_notifications) + um lembrete sintetico de
   "reserva por avaliar", calculado em tempo real a partir do mesmo sinal
   ja usado em getBookings (can_review) -- nunca guardado em duplicado.
   O lembrete sintetico usa id "review-reminder" e nao e marcavel via
   markNotificationRead (so as linhas reais da tabela sao). */
async function getNotifications(req, res, next) {
  try {
    const email = req.traveler.email.trim().toLowerCase();

    const [{ data: rows, error }, { data: reservas }] = await Promise.all([
      supabaseAdmin
        .from('traveler_notifications')
        .select('*')
        .eq('traveler_id', req.traveler.id)
        .order('created_at', { ascending: false })
        .limit(50),
      supabaseAdmin
        .from('reservations')
        .select('id, status, check_out, customer_email')
        .ilike('customer_email', padraoEmail(email)),
    ]);
    if (error) throw error;

    /* mesma regra do separador Avaliacoes (getBookings.can_review): terminada, mesmo sem check-out marcado */
    const hoje = hojeCaboVerde(new Date());
    const avaliaveis = req.traveler.email_verificado === true
      ? (reservas || []).filter(r => mesmoEmail(r.customer_email, email) && podeAvaliarViajante(r, hoje))
      : [];
    let pendingReview = 0;
    if (avaliaveis.length) {
      const ids = avaliaveis.map(r => r.id);
      const { data: reviewed } = await supabaseAdmin
        .from('reviews')
        .select('reservation_id')
        .in('reservation_id', ids)
        .not('rating', 'is', null);
      const reviewedIds = new Set((reviewed || []).map(r => r.reservation_id));
      pendingReview = ids.filter(id => !reviewedIds.has(id)).length;
    }

    const notificacoes = [...(rows || [])];
    if (pendingReview > 0) {
      notificacoes.unshift({
        id: 'review-reminder',
        type: 'review_reminder',
        content: `Tem ${pendingReview} reserva${pendingReview > 1 ? 's' : ''} por avaliar.`,
        link: null,
        is_read: false,
        created_at: new Date().toISOString(),
        synthetic: true,
      });
    }

    const unread_count = notificacoes.filter(n => !n.is_read).length;

    return res.json({ data: notificacoes, unread_count, message: 'Notificações listadas' });
  } catch (err) {
    next(err);
  }
}

async function markNotificationRead(req, res, next) {
  try {
    const { id } = req.params;
    const { error } = await supabaseAdmin
      .from('traveler_notifications')
      .update({ is_read: true })
      .eq('id', id)
      .eq('traveler_id', req.traveler.id);
    if (error) throw error;
    return res.json({ data: null, message: 'Notificação marcada como lida' });
  } catch (err) {
    next(err);
  }
}

/* Recibo real por reserva -- a tab "Facturas" do portal (TravelerPortal.jsx)
   so mostrava a lista de reservas reaproveitada, sem nenhum documento
   descarregavel. Desenho do PDF partilhado com o email de confirmacao de
   pagamento (ver receiptPdf.js) -- so a origem do pedido muda (download
   autenticado aqui, anexo automatico no momento do pagamento em
   paymentController.js/billingController.js). ilike('customer_email',
   email) -- mesmo filtro ja usado em getBookings, para nunca deixar um
   viajante descarregar o recibo de uma reserva que nao e dele. */
async function getBookingInvoice(req, res, next) {
  try {
    if (exigirEmailConfirmado(req, res)) return;
    const email = req.traveler.email.trim().toLowerCase();
    const { data: reserva, error } = await supabaseAdmin
      .from('reservations')
      .select('*, units(name), operators(name, slug, address, email, phone, currency, logo_url)')
      .eq('id', req.params.id)
      .maybeSingle();
    if (error) throw error;
    if (!reserva || !mesmoEmail(reserva.customer_email, email)) {
      return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });
    }

    const ref = reserva.id.slice(0, 8).toUpperCase();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="recibo-${ref}.pdf"`);

    const doc = new PDFDocument({ margin: 0, size: 'A4' });
    doc.pipe(res);
    const bookingUrl = reserva.operators?.slug ? `${frontendBase()}/book/${reserva.operators.slug}` : null;
    await desenharRecibo(doc, reserva, bookingUrl);
    doc.end();
  } catch (err) { next(err); }
}

module.exports = {
  getProfile, updateProfile, getBookings, getBookingInvoice, getWishlist, addWishlist, removeWishlist, submitReview,
  getRecommendations, getNotifications, markNotificationRead,
};
