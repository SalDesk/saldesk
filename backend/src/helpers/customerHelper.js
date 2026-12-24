const { supabaseAdmin } = require('../config/supabase');
const { detectarIdioma } = require('./languageHelper');
const { obterConfigActiva } = require('../controllers/loyaltyController');

// Procura cliente existente por email+operador ou cria um novo
async function obterOuCriarCliente(operatorId, { name, email, phone, country_code }) {
  const emailNorm = email.toLowerCase().trim();
  const language = detectarIdioma(country_code);

  const { data: existente } = await supabaseAdmin
    .from('customers')
    .select('*')
    .eq('operator_id', operatorId)
    .eq('email', emailNorm)
    .maybeSingle();

  if (existente) {
    // Actualizar nome/telefone/país se a reserva trouxer dados mais recentes
    const updates = {};
    if (phone && !existente.phone) updates.phone = phone;
    if (country_code && !existente.country_code) {
      updates.country_code = country_code;
      updates.language = language;
    }

    if (Object.keys(updates).length > 0) {
      const { data: updated } = await supabaseAdmin
        .from('customers')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', existente.id)
        .select()
        .single();
      return updated || existente;
    }

    return existente;
  }

  const { data, error } = await supabaseAdmin
    .from('customers')
    .insert({
      operator_id: operatorId,
      name,
      email: emailNorm,
      phone: phone || null,
      country_code: country_code || null,
      language
    })
    .select()
    .single();

  /* Outro pedido criou o mesmo cliente entre a procura e o insert (ex.: book repetido da GYG) */
  if (error && error.code === '23505') {
    const criado = await procurarClientePorEmail(operatorId, emailNorm);
    if (criado) return criado;
  }
  if (error) throw error;
  return data;
}

// Procura cliente existente por email+operador, sem criar (o chat publico usa-o
// para saber se tem de pedir o codigo de verificacao antes de abrir a conversa)
async function procurarClientePorEmail(operatorId, email) {
  const emailNorm = String(email ?? '').toLowerCase().trim();
  if (!emailNorm) return null;
  const { data } = await supabaseAdmin
    .from('customers')
    .select('*')
    .eq('operator_id', operatorId)
    .eq('email', emailNorm)
    .maybeSingle();
  return data || null;
}

/* Incrementa total_visits, total_spent e pontos de fidelizacao apos checkout */
async function actualizarStatsCheckout(operatorId, customerId, totalPrice, source = 'admin', reservationId = null) {
  const { data: customer } = await supabaseAdmin
    .from('customers')
    .select('total_visits, total_spent, loyalty_points')
    .eq('id', customerId)
    .single();

  if (!customer) return;

  /* Reservas directas ganham pontos conforme a taxa configurada; OTAs nunca ganham */
  const elegivel = ['direct', 'public', 'admin', 'manual'].includes(source);
  const config = elegivel ? await obterConfigActiva(operatorId) : null;
  const pontosGanhos = config ? Math.round(Number(totalPrice) * Number(config.points_per_euro)) : 0;
  const novoSaldo = (customer.loyalty_points || 0) + pontosGanhos;

  await supabaseAdmin
    .from('customers')
    .update({
      total_visits:   customer.total_visits + 1,
      total_spent:    Number(customer.total_spent) + Number(totalPrice),
      loyalty_points: novoSaldo,
      updated_at:     new Date().toISOString(),
    })
    .eq('id', customerId);

  if (pontosGanhos > 0) {
    await supabaseAdmin.from('loyalty_ledger').insert({
      operator_id: operatorId, customer_id: customerId, type: 'earn',
      points: pontosGanhos, balance_after: novoSaldo,
      reason: 'Checkout de reserva', reservation_id: reservationId,
    });
  }
}

module.exports = { obterOuCriarCliente, procurarClientePorEmail, actualizarStatsCheckout };
