const express = require('express');
const router  = express.Router();
const { supabaseAdmin } = require('../config/supabase');
const { encrypt, decrypt } = require('../utils/encrypt');
const auth  = require('../middleware/auth');
const reqOp = require('../middleware/requireOperator');
const requirePlanActive = require('../middleware/requirePlanActive');
const requirePlano = require('../middleware/requirePlano');
const { frontendBase } = require('../utils/urls');
const { metodosDisponiveis } = require('../helpers/metodosPagamento');

router.use(auth);
router.use(reqOp);
router.use(requirePlanActive);

/* Marketing e Analises sao do plano Business (FEATURE_PLAN em frontend/src/hooks/usePlan.js). So as
   rotas dessas paginas ficam bloqueadas: o link de reserva, os QR codes, o codigo do widget e as
   credenciais de pagamento sao usados por ecras de todos os planos (Menu digital, Servicos,
   Afiliados, Definicoes) e continuam abertos. */
const soBusiness = requirePlano('business');

/* Link de reserva */
router.get('/booking-link', (req, res) => {
  const base = frontendBase();
  return res.json({
    data: { url: `${base}/book/${req.operator.slug}` },
    message: 'Link de reserva',
  });
});

/* QR Code — SVG/PNG via API publica de QR. ?unitId= gera o QR de uma mesa
   especifica (book/{slug}/mesa/{unitId}) em vez do QR geral do restaurante --
   nao exige status='active' (operador pode querer imprimir antes de activar). */
router.get('/qrcode', async (req, res, next) => {
  try {
    const base = frontendBase();
    let bookingPath = `book/${req.operator.slug}`;

    if (req.query.unitId) {
      const { data: unit } = await supabaseAdmin
        .from('units')
        .select('id, unit_type, operator_id')
        .eq('id', req.query.unitId)
        .single();

      if (!unit || unit.operator_id !== req.operator.id ||
          unit.unit_type === 'menu_item' || unit.unit_type === 'tasting_menu') {
        return res.status(404).json({ error: 'Mesa não encontrada', code: 'NOT_FOUND' });
      }
      bookingPath += `/mesa/${unit.id}`;
    }

    /* tamanho (150 a 1000 px), cor (hex de 6 digitos) e formato escolhidos no painel; valores estranhos
       voltam aos de omissao */
    const pedido = parseInt(req.query.size, 10);
    const lado = Number.isFinite(pedido) ? Math.min(1000, Math.max(150, pedido)) : 300;
    const cor = /^[0-9a-f]{6}$/i.test(String(req.query.color || '')) ? String(req.query.color) : '000000';
    const formato = req.query.format === 'svg' ? 'svg' : 'png';
    const url = encodeURIComponent(`${base}/${bookingPath}?ref=qr`);
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=${lado}x${lado}&color=${cor}&data=${url}&format=${formato}`;
    return res.redirect(qrUrl);
  } catch (err) { next(err); }
});

/* O nome do operador entra num atributo e num comentario do codigo que ele cola no site */
const escaparHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* Widget embebivel */
router.get('/widget-code', (req, res) => {
  const base = frontendBase();
  const slug = req.operator.slug;
  const iframeId = `saldesk-widget-${slug}`;
  const nome = escaparHtml(req.operator.name);
  const html = `<!-- SalDesk Widget — ${nome.replace(/-{2,}/g, '-')} -->
<iframe
  id="${iframeId}"
  src="${base}/book/${slug}?widget=1"
  width="100%"
  height="500"
  frameborder="0"
  style="border:none;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,0.1)"
  title="Reservar em ${nome}"
></iframe>
<script>
(function () {
  var iframe = document.getElementById('${iframeId}');
  if (!iframe) return;
  window.addEventListener('message', function (event) {
    if (event.source === iframe.contentWindow && event.data && event.data.type === 'saldesk-widget-resize') {
      iframe.style.height = event.data.height + 'px';
    }
  });
})();
</script>`;
  return res.json({ data: { html, slug }, message: 'Widget code gerado' });
});

/* Guardar credenciais de pagamento por operador */
router.put('/payment-settings', async (req, res, next) => {
  try {
    const { paypal_client_id, paypal_client_secret, paypal_webhook_id, sisp_merchant_id, sisp_api_key, remove_paypal, remove_sisp } = req.body;
    const updates = { updated_at: new Date().toISOString() };
    /* Retirar um metodo: apaga todas as partes (um campo vazio continua a querer dizer "manter") */
    if (remove_paypal === true) Object.assign(updates, { paypal_client_id_enc: null, paypal_client_secret_enc: null, paypal_webhook_id_enc: null });
    if (remove_sisp === true)   Object.assign(updates, { sisp_merchant_id_enc: null, sisp_api_key_enc: null });
    /* valores colados com espacos ou mudancas de linha a volta fariam falhar o pagamento */
    const limpo = (v) => (typeof v === 'string' ? v.trim() : '');
    if (limpo(paypal_client_id))     updates.paypal_client_id_enc     = encrypt(limpo(paypal_client_id));
    if (limpo(paypal_client_secret)) updates.paypal_client_secret_enc = encrypt(limpo(paypal_client_secret));
    if (limpo(paypal_webhook_id))    updates.paypal_webhook_id_enc    = encrypt(limpo(paypal_webhook_id));
    if (limpo(sisp_merchant_id))     updates.sisp_merchant_id_enc     = encrypt(limpo(sisp_merchant_id));
    if (limpo(sisp_api_key))         updates.sisp_api_key_enc         = encrypt(limpo(sisp_api_key));
    const { error } = await supabaseAdmin.from('operators').update(updates).eq('id', req.operator.id);
    if (error) throw error;
    return res.json({ data: null, message: 'Credenciais de pagamento guardadas' });
  } catch (err) { next(err); }
});

/* Ler credenciais (mascaradas) */
router.get('/payment-settings', async (req, res, next) => {
  try {
    const { data } = await supabaseAdmin
      .from('operators')
      .select('paypal_client_id_enc, paypal_client_secret_enc, paypal_webhook_id_enc, sisp_merchant_id_enc, sisp_api_key_enc')
      .eq('id', req.operator.id)
      .single();
    const mask = (enc) => enc ? `${'*'.repeat(12)}${decrypt(enc).slice(-4)}` : null;
    /* "configurado" so com as duas partes (sem o segredo o pagamento falha) */
    const metodos = metodosDisponiveis(data);
    return res.json({
      data: {
        paypal_client_id:   mask(data?.paypal_client_id_enc),
        paypal_webhook_id:  mask(data?.paypal_webhook_id_enc),
        sisp_merchant_id:   mask(data?.sisp_merchant_id_enc),
        has_paypal:         metodos.paypal,
        has_paypal_webhook: !!data?.paypal_webhook_id_enc,
        has_sisp:           metodos.sisp,
      },
      message: 'Configurações de pagamento',
    });
  } catch (err) { next(err); }
});

/* Alimenta a tab "Estatisticas" (frontend/src/pages/Marketing.jsx) -- a
   rota nunca existiu, a tab ficava sempre a mostrar 0 em silencio.
   profile_views/clicks vem da instrumentacao real de page_views (ver
   trackView em publicController.js); bookings_direct/sources ja existiam
   nas reservas, sem precisar de nenhuma instrumentacao nova. */
router.get('/stats', soBusiness, async (req, res, next) => {
  try {
    const desde = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    /* contagens na BD (sem o limite de 1000 linhas); uma falha da BD da erro, nunca zeros */
    const [visitas, cliques] = await Promise.all([
      supabaseAdmin.from('page_views').select('id', { count: 'exact', head: true }).eq('operator_id', req.operator.id).gte('created_at', desde),
      supabaseAdmin.from('page_views').select('id', { count: 'exact', head: true }).eq('operator_id', req.operator.id).gte('created_at', desde).in('ref', ['qr', 'widget']),
    ]);
    if (visitas.error) throw visitas.error;
    if (cliques.error) throw cliques.error;

    const reservas = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await supabaseAdmin.from('reservations').select('source')
        .eq('operator_id', req.operator.id).neq('status', 'cancelled').gte('created_at', desde)
        .order('created_at', { ascending: true }).range(de, de + 999);
      if (error) throw error;
      reservas.push(...(data || []));
      if (!data || data.length < 1000) break;
    }

    const profileViews = visitas.count || 0;
    const clicks = cliques.count || 0;
    /* reservas pelo link: so as feitas na pagina de reservas (as do painel sao 'admin'/'manual'/'direct') */
    const bookingsDirect = reservas.filter((r) => r.source === 'public').length;
    /* conversao: visitas a pagina que acabaram em reserva */
    const conversionRate = profileViews > 0 ? Math.round((bookingsDirect / profileViews) * 1000) / 10 : 0;

    const sources = {};
    for (const r of reservas) {
      const key = r.source || 'manual';
      sources[key] = (sources[key] || 0) + 1;
    }

    return res.json({
      data: {
        profile_views: profileViews,
        clicks,
        bookings_direct: bookingsDirect,
        conversion_rate: conversionRate,
        sources,
      },
      message: 'Estatisticas de marketing',
    });
  } catch (err) { next(err); }
});

/* Programa de referencia entre operadores -- cada operador tem um link
   proprio (usa o slug, ja unico) que, quando alguem se candidata a partir
   dele, grava referred_by_operator_id em operator_leads (submitLead,
   publicController.js). Devolve o link + as candidaturas ja indicadas por
   este operador, para ele acompanhar o proprio progresso -- a recompensa
   em si (ex. 1 mes gratis) continua manual do lado do fundador por agora,
   sem facturacao automatica montada ainda. */
router.get('/referrals', soBusiness, async (req, res, next) => {
  try {
    const base = 'https://saldesk.cv';
    const referralLink = `${base}/operadores.html?ref=${req.operator.slug}`;

    const { data: referred, error } = await supabaseAdmin
      .from('operator_leads')
      .select('id, nome_negocio, nome, tipo_negocio, status, created_at, converted_at')
      .eq('referred_by_operator_id', req.operator.id)
      .order('created_at', { ascending: false });
    if (error) throw error;

    return res.json({
      data: {
        referral_link: referralLink,
        referred: referred || [],
        total: (referred || []).length,
        convertidos: (referred || []).filter(l => l.status === 'convertido').length,
      },
      message: 'Indicações',
    });
  } catch (err) { next(err); }
});

module.exports = router;
