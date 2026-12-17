const { supabaseAdmin } = require('../config/supabase');

/* Texto por omissao (neutro: serve actividades, hoteis, rent-a-car e restaurantes) */
const {
  DEFAULT_TEMPLATE, ESTADOS_AVALIAVEIS, VALIDADE_TOKEN_DIAS, estadoDoToken, hojeCaboVerde, textoNotificacao,
} = require('../helpers/pedidoAvaliacao');
const { detectarIdioma } = require('../helpers/languageHelper');
const { enviarPedido } = require('../services/pedidoAvaliacaoService');
const { nomePublico } = require('../helpers/nomePublico');

const TOKEN_VALIDO = /^[a-f0-9]{40}$/;
const MAX_ASSUNTO = 200;
const MAX_CORPO = 5000;
const MAX_RESPOSTA = 1000;
/* O cartao do painel: servico (com id, para o filtro) e o nome da reserva para quem nao tem ficha de cliente */
const SELECT_PAINEL = '*, reservations(check_in, check_out, customer_name, units(id, name)), customers(name, country_code)';

async function obterTemplate(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('review_request_templates').select('*').eq('operator_id', req.operator.id).maybeSingle();
    /* uma falha nunca devolve o texto por omissao: o painel gravava-o por cima do modelo do operador */
    if (error) throw error;
    if (data) return res.json({ data, message: 'Template de pedido de avaliação' });
    return res.json({ data: { operator_id: req.operator.id, ...DEFAULT_TEMPLATE }, message: 'Template de pedido de avaliação (default)' });
  } catch (err) { next(err); }
}

/* PUT /reviews/template: cada campo enviado tem de ser texto, nao vazio, dentro do limite; os corpos
   levam sempre {link_avaliacao} (sem ele o cliente recebe um pedido sem forma de avaliar). */
async function actualizarTemplate(req, res, next) {
  try {
    const corpo = req.body || {};
    const updates = { operator_id: req.operator.id, updated_at: new Date().toISOString() };
    for (const campo of ['subject_pt', 'subject_en', 'body_pt', 'body_en']) {
      if (corpo[campo] === undefined) continue;
      if (typeof corpo[campo] !== 'string') {
        return res.status(400).json({ error: 'O modelo tem de ser texto', code: 'INVALID_TEMPLATE' });
      }
      const texto = corpo[campo].trim();
      const eAssunto = campo.startsWith('subject');
      if (!texto) {
        return res.status(400).json({ error: eAssunto ? 'O assunto não pode ficar vazio' : 'O texto do e-mail não pode ficar vazio', code: 'MISSING_FIELDS' });
      }
      if (texto.length > (eAssunto ? MAX_ASSUNTO : MAX_CORPO)) {
        return res.status(400).json({ error: `Texto demasiado longo (máximo ${eAssunto ? MAX_ASSUNTO : MAX_CORPO} caracteres)`, code: 'TOO_LONG' });
      }
      if (!eAssunto && !texto.includes('{link_avaliacao}')) {
        return res.status(400).json({ error: 'O pedido de avaliação tem de incluir {link_avaliacao}', code: 'MISSING_REVIEW_LINK' });
      }
      updates[campo] = texto;
    }

    const { data, error } = await supabaseAdmin
      .from('review_request_templates').upsert(updates, { onConflict: 'operator_id' }).select().single();
    if (error) throw error;
    return res.json({ data, message: 'Template actualizado' });
  } catch (err) { next(err); }
}

async function listar(req, res, next) {
  try {
    const { is_public, min_rating } = req.query;
    if (min_rating !== undefined && min_rating !== '' && !/^[1-5]$/.test(String(min_rating))) {
      return res.status(400).json({ error: 'min_rating tem de ser de 1 a 5', code: 'INVALID_VALUE' });
    }
    let q = supabaseAdmin
      .from('reviews')
      .select(SELECT_PAINEL)
      .eq('operator_id', req.operator.id)
      /* so avaliacoes dadas: os pedidos por responder (rating null) nao sao avaliacoes */
      .not('rating', 'is', null)
      .order('created_at', { ascending: false });
    if (is_public !== undefined) q = q.eq('is_public', is_public === 'true');
    if (min_rating) q = q.gte('rating', Number(min_rating));
    const { data, error } = await q;
    if (error) throw error;
    return res.json({ data, message: 'Avaliações listadas' });
  } catch (err) { next(err); }
}

async function stats(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('reviews').select('rating').eq('operator_id', req.operator.id).not('rating', 'is', null);
    if (error) throw error;
    const ratings = data || [];
    const total   = ratings.length;
    const average = total ? ratings.reduce((s, r) => s + r.rating, 0) / total : 0;
    const distribution = [5,4,3,2,1].map((r) => ({
      rating: r, count: ratings.filter((x) => x.rating === r).length,
    }));
    return res.json({ data: { total, average: Math.round(average * 10) / 10, distribution }, message: 'Stats calculadas' });
  } catch (err) { next(err); }
}

/* GET /reviews/requests: pedidos enviados e ainda sem resposta, para o painel mostrar "pedido a <data>".
   A data do pedido e a validade menos 30 dias (cada envio renova a validade). Nunca devolve o link. */
async function pedidosAbertos(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('reviews')
      .select('reservation_id, token_expires_at')
      .eq('operator_id', req.operator.id)
      .is('rating', null)
      .not('token_expires_at', 'is', null);
    if (error) throw error;
    const dias = VALIDADE_TOKEN_DIAS * 24 * 60 * 60 * 1000;
    const lista = (data || []).map((r) => ({
      reservation_id: r.reservation_id,
      requested_at: new Date(new Date(r.token_expires_at).getTime() - dias).toISOString(),
      expires_at: new Date(r.token_expires_at).toISOString(),
    }));
    return res.json({ data: lista });
  } catch (err) { next(err); }
}

async function requestReview(req, res, next) {
  try {
    const { reservation_id } = req.body || {};
    const { data: reserva, error } = await supabaseAdmin
      .from('reservations')
      .select('id, status, source, customer_name, customer_email, customer_id, customer_country, check_out, operator_id, units(name)')
      .eq('id', reservation_id).eq('operator_id', req.operator.id).maybeSingle();
    if (error && error.code !== '22P02') throw error;
    if (!reserva) return res.status(404).json({ error: 'Reserva não encontrada', code: 'NOT_FOUND' });

    // Reserva de parceiro: o cliente e o operador vendedor, nunca recebe pedido de avaliacao
    if (reserva.source === 'partner') {
      return res.status(409).json({ error: 'As reservas de parceiro não recebem mensagens automáticas', code: 'PARTNER_MESSAGES_DISABLED' });
    }
    /* so reservas que aconteceram: nunca canceladas, por confirmar ou futuras (o proprio dia conta) */
    if (!ESTADOS_AVALIAVEIS.includes(reserva.status)) {
      return res.status(400).json({ error: 'Só se pede avaliação de reservas confirmadas', code: 'INVALID_STATUS' });
    }
    const fim = String(reserva.check_out || '').slice(0, 10);
    if (!fim || fim > hojeCaboVerde(new Date())) {
      return res.status(400).json({ error: 'A reserva ainda não terminou', code: 'BOOKING_NOT_ENDED' });
    }

    /* mesmo codigo da tarefa diaria; nunca substitui uma avaliacao ja dada */
    const r = await enviarPedido(reserva, {
      operadorId: req.operator.id,
      operador: { name: req.operator.name, email: req.operator.email },
    });
    if (!r.ok && r.code === 'NO_EMAIL') return res.status(400).json({ error: 'Cliente sem email', code: 'NO_EMAIL' });
    if (!r.ok && r.code === 'ALREADY_REVIEWED') return res.status(409).json({ error: 'Esta reserva já foi avaliada', code: 'ALREADY_REVIEWED' });

    return res.json({ data: { token: r.token, link: r.link }, message: 'Pedido de avaliação enviado' });
  } catch (err) { next(err); }
}

/* GET /reviews/token/:token (publico): o minimo para a pagina de avaliacao mostrar o que se
   avalia. Nunca devolve e-mail, telefone, precos nem ids internos. Uma falha da base de dados
   da erro (a pagina mostra "tentar de novo"), nunca "link invalido". */
async function tokenInfo(req, res, next) {
  try {
    const token = String(req.params.token || '');
    if (!TOKEN_VALIDO.test(token)) return res.json({ data: { estado: 'invalido' } });

    const { data: review, error } = await supabaseAdmin
      .from('reviews').select('review_token, token_expires_at, operator_id, reservation_id')
      .eq('review_token', token).maybeSingle();
    if (error) throw error;
    const estado = estadoDoToken(review, new Date());
    if (estado === 'invalido') return res.json({ data: { estado } });

    const { data: op, error: erroOp } = await supabaseAdmin
      .from('operators').select('name, slug, brand_color').eq('id', review.operator_id).maybeSingle();
    if (erroOp) throw erroOp;
    const operador = { name: op?.name || '', slug: op?.slug || '', brand_color: op?.brand_color || null };
    if (estado === 'expirado') return res.json({ data: { estado, operador } });

    const { data: reserva, error: erroReserva } = await supabaseAdmin
      .from('reservations').select('customer_name, customer_country, check_in, units(name)')
      .eq('id', review.reservation_id).maybeSingle();
    if (erroReserva) throw erroReserva;
    const primeiroNome = String(reserva?.customer_name || '').trim().split(/\s+/)[0] || null;
    return res.json({
      data: {
        estado,
        operador,
        unidade: reserva?.units?.name || null,
        data: reserva?.check_in ? String(reserva.check_in).slice(0, 10) : null,
        cliente: primeiroNome,
        lingua: detectarIdioma(reserva?.customer_country) === 'en' ? 'en' : 'pt',
      },
    });
  } catch (err) { next(err); }
}

/* GET/PUT /reviews/settings: o operador liga ou desliga o pedido automatico (ligado por omissao) */
async function obterDefinicoes(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('operators').select('review_auto_request').eq('id', req.operator.id).maybeSingle();
    if (error) throw error;
    return res.json({ data: { review_auto_request: data?.review_auto_request !== false } });
  } catch (err) { next(err); }
}

async function guardarDefinicoes(req, res, next) {
  try {
    const valor = req.body?.review_auto_request;
    if (typeof valor !== 'boolean') {
      return res.status(400).json({ error: 'review_auto_request tem de ser verdadeiro ou falso', code: 'INVALID_VALUE' });
    }
    const { error } = await supabaseAdmin
      .from('operators').update({ review_auto_request: valor }).eq('id', req.operator.id);
    if (error) throw error;
    return res.json({ data: { review_auto_request: valor }, message: 'Definição guardada' });
  } catch (err) { next(err); }
}

async function submitReview(req, res, next) {
  try {
    /* staff_id nao vem do publico: quem tem o link so da a nota e o comentario */
    const { token, rating, comment } = req.body || {};
    if (!token || rating === undefined || rating === null || rating === '') {
      return res.status(400).json({ error: 'O link e a nota são obrigatórios', code: 'MISSING_FIELDS' });
    }
    /* so texto com o formato do link: um objecto ou lista nunca chega a base de dados */
    if (typeof token !== 'string' || !TOKEN_VALIDO.test(token)) {
      return res.status(404).json({ error: 'Link inválido', code: 'NOT_FOUND' });
    }
    const nota = Number(rating);
    if (!Number.isInteger(nota) || nota < 1 || nota > 5) {
      return res.status(400).json({ error: 'A nota tem de ser de 1 a 5', code: 'INVALID_RATING' });
    }
    const texto = comment ? String(comment).trim() : '';
    if (texto.length > 1000) {
      return res.status(400).json({ error: 'Comentário demasiado longo (máximo 1000 caracteres)', code: 'COMMENT_TOO_LONG' });
    }

    const { data: review, error: erroLeitura } = await supabaseAdmin
      .from('reviews').select('id, token_expires_at').eq('review_token', token).maybeSingle();
    if (erroLeitura) throw erroLeitura;
    if (!review) return res.status(404).json({ error: 'Link inválido', code: 'NOT_FOUND' });
    if (new Date(review.token_expires_at) < new Date()) {
      return res.status(410).json({ error: 'Link expirado', code: 'EXPIRED' });
    }

    /* so grava se o link ainda for este: dois envios seguidos (ou um reenvio do pedido entretanto)
       nao gravam duas vezes nem notificam duas vezes */
    const { data, error } = await supabaseAdmin
      .from('reviews')
      .update({ rating: nota, comment: texto || null, review_token: null, token_expires_at: null, is_public: true })
      .eq('id', review.id).eq('review_token', token)
      .select('id, operator_id, staff_id, rating, comment')
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Link inválido', code: 'NOT_FOUND' });

    supabaseAdmin.from('notifications').insert({
      operator_id:        data.operator_id,
      notification_type:  'new_review',
      content:             textoNotificacao(nota),
      link:                '/avaliacoes',
    }).then(({ error: notifErr }) => {
      if (notifErr) console.error('[Notificacao] Erro ao criar notificacao:', notifErr.message);
    });

    if (data.staff_id) {
      const { data: staff } = await supabaseAdmin.from('staff').select('average_rating, total_jobs_completed').eq('id', data.staff_id).single();
      if (staff) {
        const n = staff.total_jobs_completed || 1;
        const newAvg = ((staff.average_rating || 0) * (n - 1) + nota) / n;
        await supabaseAdmin.from('staff').update({ average_rating: Math.round(newAvg * 100) / 100 }).eq('id', data.staff_id);
      }
    }

    /* ao publico so volta o que ele proprio enviou: nunca ids internos */
    return res.json({ data: { rating: data.rating, comment: data.comment }, message: 'Avaliação enviada. Obrigado!' });
  } catch (err) { next(err); }
}

/* PUT /reviews/:id/reply: publica ou corrige a resposta do operador. So a avaliacoes dadas (nunca a um
   pedido por responder); devolve o cartao completo (cliente e servico) para o painel o redesenhar. */
async function reply(req, res, next) {
  try {
    const texto = typeof req.body?.reply_text === 'string' ? req.body.reply_text.trim() : '';
    if (!texto) return res.status(400).json({ error: 'Texto de resposta obrigatório', code: 'MISSING_FIELDS' });
    if (texto.length > MAX_RESPOSTA) {
      return res.status(400).json({ error: `Resposta demasiado longa (máximo ${MAX_RESPOSTA} caracteres)`, code: 'TOO_LONG' });
    }
    const { data, error } = await supabaseAdmin
      .from('reviews')
      .update({ reply_text: texto, replied_at: new Date().toISOString() })
      .eq('id', req.params.id).eq('operator_id', req.operator.id).not('rating', 'is', null)
      .select(SELECT_PAINEL)
      .maybeSingle();
    /* 22P02: id que nao e uuid, e so "nao encontrada" */
    if (error && error.code !== '22P02') throw error;
    if (!data) return res.status(404).json({ error: 'Avaliação não encontrada', code: 'NOT_FOUND' });
    return res.json({ data, message: 'Resposta publicada' });
  } catch (err) { next(err); }
}

/* GET /reviews/public/:slug: ultimas 20 avaliacoes publicas do operador, com o nome do cliente
   reduzido ao primeiro nome e inicial */
async function publicReviews(req, res, next) {
  try {
    const { data: op, error: erroOp } = await supabaseAdmin.from('operators').select('id').eq('slug', req.params.slug).maybeSingle();
    if (erroOp) throw erroOp;
    if (!op) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });
    const { data, error } = await supabaseAdmin
      .from('reviews')
      .select('rating, comment, reply_text, replied_at, created_at, customers(name, country_code), reservations(customer_name)')
      .eq('operator_id', op.id).eq('is_public', true).not('rating', 'is', null)
      .order('created_at', { ascending: false }).limit(20);
    if (error) throw error;
    const lista = (data || []).map((r) => ({
      rating: r.rating,
      comment: r.comment,
      reply_text: r.reply_text,
      replied_at: r.replied_at,
      created_at: r.created_at,
      author_name: nomePublico(r.customers?.name || r.reservations?.customer_name),
      country_code: r.customers?.country_code || null,
    }));
    return res.json({ data: lista, message: 'Avaliações públicas' });
  } catch (err) { next(err); }
}

module.exports = {
  listar, stats, pedidosAbertos, requestReview, submitReview, reply, publicReviews,
  obterTemplate, actualizarTemplate, tokenInfo, obterDefinicoes, guardarDefinicoes,
};
