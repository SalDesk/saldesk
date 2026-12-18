// Avisos das reservas entre parceiros: so para operadores (notificacao no painel + email
// para operators.email). Nunca contacta o turista nem usa WhatsApp.
const { supabaseAdmin } = require('../config/supabase');
const { enviarEmail } = require('./emailHelper');
const { avisoParceiroEmail } = require('./emailTemplates');
const { frontendBase } = require('../utils/urls');
const { textoAviso, normalizarLingua } = require('./textosAvisos');

// '2026-12-20' -> '20/12'
function dataCurta(data) {
  const [, m, d] = String(data || '').slice(0, 10).split('-');
  return d && m ? `${d}/${m}` : String(data || '');
}

// '09:00:00' -> '09:00'
function horaCurta(hora) {
  return String(hora || '').slice(0, 5);
}

// Tipos: partner_booking_new, partner_booking_cancelled, partner_booking_late_cancel,
// partner_booking_provider_cancelled. chave/params: texto em textosAvisos.js.
// A notificacao vai na lingua do operador; o email continua em portugues.
// Nunca lanca: os erros ficam so no log.
async function avisarOperador({ operatorId, tipo, chave, params, assunto }) {
  // Uma so consulta para a lingua e o email; se falhar, notificacao em portugues e sem email
  let operador = null;
  try {
    const { data, error } = await supabaseAdmin
      .from('operators').select('email, language').eq('id', operatorId).maybeSingle();
    if (error) throw error;
    operador = data;
  } catch (err) {
    console.error('[Parceiros] Erro ao ler o operador para o aviso:', err.message);
  }

  try {
    const { error } = await supabaseAdmin.from('notifications').insert({
      operator_id: operatorId,
      notification_type: tipo,
      content: textoAviso(chave, params, normalizarLingua(operador?.language)),
      link: '/reservas',
    });
    if (error) console.error('[Parceiros] Erro ao criar notificacao:', error.message);
  } catch (err) {
    console.error('[Parceiros] Erro ao criar notificacao:', err.message);
  }

  try {
    if (!operador?.email) return;
    const texto = textoAviso(chave, params, 'pt');
    const { html, text } = avisoParceiroEmail({ titulo: assunto, texto, ctaUrl: `${frontendBase()}/reservas` });
    await enviarEmail({ to: operador.email, subject: assunto, html, text });
  } catch (err) {
    console.error('[Parceiros] Erro ao enviar email de aviso:', err.message);
  }
}

module.exports = { avisarOperador, dataCurta, horaCurta };
