const { supabaseAdmin } = require('../config/supabase');
const { validarHorasCancelamento } = require('../helpers/politicaOperador');
const { enviarEmail } = require('../helpers/emailHelper');
const { operatorWelcomeEmail } = require('../helpers/emailTemplates');
const { validarConfig } = require('../helpers/chatAutoReply');
const { validarCor } = require('../helpers/brandColor');
const { validarPerguntas } = require('../helpers/perguntasOperador');

const VALID_TYPES = ['hotel', 'activity', 'rentacar', 'restaurant'];

const MOEDAS = ['CVE', 'EUR'];
/* So pt e en tem efeito (emails e mensagens aos clientes so existem nestas duas) */
const IDIOMAS = ['pt', 'en'];

const MAX_SLUG = 60;
/* /book/success e /book/cancel sao paginas da app (retorno do pagamento) */
const SLUGS_RESERVADOS = ['success', 'cancel'];

/* "São João & Filhos" -> "sao-joao-filhos" (os acentos caem, as letras ficam) */
function limparSlug(s) {
  return (typeof s === 'string' ? s : '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-/, '').slice(0, MAX_SLUG).replace(/-$/, '');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESPOSTA_ILHA = { error: 'Ilha inválida. Escolha uma ilha da lista.', code: 'INVALID_ISLAND' };
/* Vazio = sem ilha. Uma ilha que nao existe dava erro 500 (chave estrangeira). */
async function ilhaValida(islandId) {
  if (!islandId) return true;
  if (typeof islandId !== 'string' || !UUID.test(islandId)) return false;
  const { data, error } = await supabaseAdmin.from('islands').select('id').eq('id', islandId).maybeSingle();
  if (error) throw error;
  return !!data;
}

/* Gera slug unico — tenta base, depois base-XXXX com sufixo aleatorio */
async function gerarSlugUnico(base, excludeId = null) {
  let candidato = limparSlug(base);
  if (!candidato) candidato = 'operador';

  for (let tentativa = 0; tentativa < 10; tentativa++) {
    let q = supabaseAdmin.from('operators').select('id').eq('slug', candidato);
    if (excludeId) q = q.neq('id', excludeId);
    const { data } = await q.maybeSingle();
    if (!data && !SLUGS_RESERVADOS.includes(candidato)) return candidato;
    const sufixo = Math.random().toString(36).slice(2, 6);
    candidato = `${limparSlug(base)}-${sufixo}`;
  }
  return `${limparSlug(base)}-${Date.now().toString(36)}`;
}

async function createOperator(req, res, next) {
  try {
    if (req.operator) {
      return updateOperator(req, res, next);
    }

    const { name, operator_type, phone, whatsapp, address, description,
            slug, language, currency, timezone, island_id } = req.body;

    if (!name || !operator_type) {
      return res.status(400).json({ error: 'Nome e tipo são obrigatórios', code: 'MISSING_FIELDS' });
    }
    if (!VALID_TYPES.includes(operator_type)) {
      return res.status(400).json({ error: 'Tipo de operador inválido', code: 'INVALID_TYPE' });
    }

    if (language && !IDIOMAS.includes(language)) {
      return res.status(400).json({ error: 'Idioma inválido (pt ou en)', code: 'INVALID_LANGUAGE' });
    }
    if (currency && !MOEDAS.includes(currency)) {
      return res.status(400).json({ error: 'Moeda inválida (CVE ou EUR)', code: 'INVALID_CURRENCY' });
    }
    if (!(await ilhaValida(island_id))) return res.status(400).json(RESPOSTA_ILHA);

    const slugFinal = await gerarSlugUnico(slug || name);

    const { data, error } = await supabaseAdmin
      .from('operators')
      .insert({
        user_id:             req.user.id,
        name,
        operator_type,
        slug:                slugFinal,
        email:               req.user.email,
        phone:               phone || null,
        whatsapp:            whatsapp || null,
        address:             address || null,
        description:         description || null,
        language:            language || 'pt',
        currency:            currency || 'EUR',
        timezone:            timezone || 'Atlantic/Cape_Verde',
        island_id:           island_id || null,
        onboarding_complete: false,
      })
      .select()
      .single();

    if (error) {
      return res.status(500).json({ error: 'Erro ao criar operador', code: 'DB_ERROR' });
    }

    /* Boas-vindas automaticas -- pedido real do fundador, que ate agora
       enviava isto manualmente a cada novo operador. Nunca bloqueia a
       criacao do perfil se o envio falhar (mesmo padrao ja usado em todo
       o resto do codigo para emails "de cortesia", nao criticos ao fluxo). */
    if (data.email) {
      enviarEmail({
        to: data.email,
        ...operatorWelcomeEmail({ operatorName: data.name }),
      }).catch((e) => console.error('[Onboarding] Falha ao enviar boas-vindas:', e.message));
    }

    return res.status(201).json({ data, message: 'Perfil criado com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function updateOperator(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(404).json({ error: 'Perfil de operador não encontrado', code: 'NOT_FOUND' });
    }

    const { name, operator_type, phone, whatsapp, address, description,
            slug, language, currency, timezone, onboarding_complete, logo_url, cover_images, business_name, tagline,
            custom_faqs, page_config, island_id,
            cancellation_policy_pt, cancellation_policy_en, chat_auto_reply, brand_color,
            free_cancellation_hours, auto_confirm_bookings } = req.body;

    /* Resposta automatica do chat do site: valida e normaliza antes de gravar (null desliga) */
    let chatAutoReply;
    if (chat_auto_reply !== undefined) {
      const v = validarConfig(chat_auto_reply);
      if (!v.ok) return res.status(400).json({ error: v.error, code: 'INVALID_CHAT_AUTO_REPLY' });
      chatAutoReply = v.config;
    }

    /* Cor da marca da pagina publica: #rrggbb com texto branco legivel (null ou vazio repoe a original) */
    let brandColor;
    if (brand_color !== undefined) {
      const c = validarCor(brand_color);
      if (!c.ok) return res.status(400).json({ error: c.error, code: 'INVALID_BRAND_COLOR' });
      brandColor = c.cor;
    }

    /* Prazo de cancelamento gratis (null, 0, 24, 48, 72, 168) e confirmacao automatica (booleano) */
    let horasCancelamento;
    if (free_cancellation_hours !== undefined) {
      const h = validarHorasCancelamento(free_cancellation_hours);
      if (!h.ok) return res.status(400).json({ error: 'Prazo de cancelamento inválido', code: 'INVALID_FREE_CANCELLATION' });
      horasCancelamento = h.valor;
    }
    if (auto_confirm_bookings !== undefined && typeof auto_confirm_bookings !== 'boolean') {
      return res.status(400).json({ error: 'auto_confirm_bookings tem de ser verdadeiro ou falso', code: 'INVALID_AUTO_CONFIRM' });
    }

    if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
      return res.status(400).json({ error: 'O nome não pode ficar vazio.', code: 'INVALID_NAME' });
    }
    if (language !== undefined && !IDIOMAS.includes(language)) {
      return res.status(400).json({ error: 'Idioma inválido (pt ou en)', code: 'INVALID_LANGUAGE' });
    }

    if (island_id !== undefined && !(await ilhaValida(island_id))) return res.status(400).json(RESPOSTA_ILHA);

    /* O endereco so muda se vier outro. Vazio mantem o actual (o registo envia-o vazio entre passos;
       antes trocava-o pelo nome). */
    const slugVazio = slug === undefined || slug === null || (typeof slug === 'string' && !slug.trim());
    const mudaSlug = !slugVazio && slug !== req.operator.slug;
    if (mudaSlug && !limparSlug(slug)) {
      return res.status(400).json({ error: 'O endereço da página precisa de letras ou números.', code: 'INVALID_SLUG' });
    }

    let perguntas;
    if (custom_faqs !== undefined) {
      const p = validarPerguntas(custom_faqs);
      if (!p.ok) return res.status(400).json({ error: p.error, code: 'INVALID_FAQS' });
      perguntas = p.perguntas;
    }

    /* Moeda: so CVE ou EUR (os pagamentos so sabem estas). Os precos dos servicos e o total das
       reservas nao sao convertidos, por isso a moeda deixa de mudar depois de haver servicos ou
       reservas -- 15 000 CVE passariam a 15 000 EUR. A partir dai, so pelo suporte. */
    if (currency !== undefined) {
      if (!MOEDAS.includes(currency)) {
        return res.status(400).json({ error: 'Moeda inválida (CVE ou EUR)', code: 'INVALID_CURRENCY' });
      }
      if (currency !== req.operator.currency) {
        const [servicos, reservas] = await Promise.all(['units', 'reservations'].map((tabela) => supabaseAdmin
          .from(tabela).select('id', { count: 'exact', head: true }).eq('operator_id', req.operator.id)));
        if (servicos.error || reservas.error) throw servicos.error || reservas.error;
        if ((servicos.count || 0) > 0 || (reservas.count || 0) > 0) {
          return res.status(409).json({
            error: 'A moeda não pode ser mudada depois de criar serviços ou reservas, porque os preços não são convertidos. Fale com o suporte.',
            code: 'CURRENCY_LOCKED',
          });
        }
      }
    }

    const updates = { updated_at: new Date().toISOString() };
    if (name !== undefined)              updates.name = name.trim();
    if (operator_type !== undefined && VALID_TYPES.includes(operator_type)) updates.operator_type = operator_type;
    if (phone !== undefined)             updates.phone = phone;
    if (whatsapp !== undefined)          updates.whatsapp = whatsapp;
    if (address !== undefined)           updates.address = address;
    if (description !== undefined)       updates.description = description;
    if (language !== undefined)          updates.language = language;
    if (currency !== undefined)          updates.currency = currency;
    if (timezone !== undefined)          updates.timezone = timezone;
    if (island_id !== undefined)         updates.island_id = island_id || null;
    if (onboarding_complete !== undefined) updates.onboarding_complete = onboarding_complete;
    if (logo_url !== undefined)          updates.logo_url = logo_url;
    if (cover_images !== undefined)      updates.cover_images = cover_images;
    if (business_name !== undefined)     updates.business_name = business_name;
    if (tagline !== undefined)           updates.tagline = tagline;
    if (custom_faqs !== undefined)       updates.custom_faqs = perguntas;
    if (cancellation_policy_pt !== undefined) updates.cancellation_policy_pt = cancellation_policy_pt;
    if (cancellation_policy_en !== undefined) updates.cancellation_policy_en = cancellation_policy_en;
    if (chat_auto_reply !== undefined)   updates.chat_auto_reply = chatAutoReply;
    if (brand_color !== undefined)       updates.brand_color = brandColor;
    if (free_cancellation_hours !== undefined) updates.free_cancellation_hours = horasCancelamento;
    if (auto_confirm_bookings !== undefined)   updates.auto_confirm_bookings = auto_confirm_bookings;
    if (page_config !== undefined && typeof page_config === 'object' && page_config !== null && !Array.isArray(page_config)) {
      updates.page_config = page_config;
    }

    if (mudaSlug) {
      const slugFinal = await gerarSlugUnico(slug, req.operator.id);
      if (slugFinal !== req.operator.slug) updates.slug = slugFinal;
    }

    const { data, error } = await supabaseAdmin
      .from('operators')
      .update(updates)
      .eq('id', req.operator.id)
      .select()
      .single();

    if (error) throw error;

    return res.json({ data, message: 'Perfil actualizado com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function getStatus(req, res) {
  return res.json({
    data: {
      onboarding_complete: req.operator?.onboarding_complete || false,
      operator: req.operator || null,
    },
    message: 'Estado do onboarding',
  });
}

async function markTourSeen(req, res, next) {
  try {
    if (!req.operator) {
      return res.status(404).json({ error: 'Perfil de operador não encontrado', code: 'NOT_FOUND' });
    }
    /* Sempre now() no servidor -- nunca aceitar um timestamp vindo do
       cliente para este tipo de flag "vista/nao vista". */
    const { data, error } = await supabaseAdmin
      .from('operators')
      .update({ tour_completed_at: new Date().toISOString() })
      .eq('id', req.operator.id)
      .select()
      .single();
    if (error) throw error;
    return res.json({ data, message: 'Tour marcado como concluído' });
  } catch (err) {
    next(err);
  }
}

module.exports = { createOperator, updateOperator, getStatus, markTourSeen };
