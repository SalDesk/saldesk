/* Avisos de uma reserva publica: notificacao ao operador, email ao cliente e email ao operador.
   Reservas pagas com cartao adiam estes avisos ate o pagamento ser confirmado. */
const { supabaseAdmin } = require('../config/supabase');
const { enviarEmail } = require('./emailHelper');
const { detectarIdioma } = require('./languageHelper');
const { confirmacaoClienteEmail, notificacaoOperadorEmail } = require('./emailTemplates');
const { registarUsoVoucher } = require('../controllers/vouchersController');
const { criarAviso } = require('./textosAvisos');

const AVISO_INCOMPLETO = 'Pagamento incompleto — verificar';

// Nunca lanca: qualquer falha fica so no log.
// canal: reserva feita numa OTA (ex: 'GetYourGuide') -- o cliente ja recebeu a confirmacao dela,
// por isso so se avisa o operador.
async function avisarNovaReserva({ reserva, operator, unitName, totalOperador, incompleto = false, canal = null }) {
  try {
    const jaConfirmada = reserva.status === 'confirmed';
    const currency = operator.currency || 'EUR';

    // Na lingua do operador (sem lingua no objecto, consulta-a; uma falha fica em portugues)
    const { error: notifErr } = await criarAviso(supabaseAdmin, {
      operador: operator,
      tipo: 'new_booking',
      chave: 'nova_reserva',
      params: {
        cliente: reserva.customer_name, unidade: unitName, canal,
        motorista: !!reserva.driver_included, confirmada: jaConfirmada, incompleto,
      },
      link: `/reservas/${reserva.id}`,
    });
    if (notifErr) console.error('[Notificacao] Erro ao criar notificacao:', notifErr.message);

    const idioma = detectarIdioma(reserva.customer_country);

    if (!incompleto && !canal) {
      /* O email de confirmacao mostra o nome real da mesa/unidade. */
      const clienteEmail = confirmacaoClienteEmail({
        idioma,
        customerName: reserva.customer_name,
        tourName: unitName,
        checkIn: reserva.check_in,
        checkOut: reserva.check_out,
        guests: reserva.guests,
        total: reserva.total_price,
        currency,
        operator,
        status: reserva.status,
        pickupName: reserva.pickup_name,
        pickupTime: reserva.pickup_time,
        startTime: reserva.start_time,
      });
      enviarEmail({
        to: reserva.customer_email,
        subject: clienteEmail.subject,
        html: clienteEmail.html,
        text: clienteEmail.text,
      }).catch((err) => console.error('[Email] Erro ao enviar recepção:', err.message));
    }

    if (operator.email) {
      const operadorEmail = notificacaoOperadorEmail({
        operatorName: operator.name,
        tourName: unitName,
        checkIn: reserva.check_in,
        checkOut: reserva.check_out,
        guests: reserva.guests,
        total: totalOperador ?? reserva.total_price,
        currency,
        customer: {
          name: reserva.customer_name,
          email: reserva.customer_email,
          phone: reserva.customer_phone,
          country: reserva.customer_country,
        },
        notes: incompleto
          ? (reserva.notes ? `${AVISO_INCOMPLETO} | ${reserva.notes}` : AVISO_INCOMPLETO)
          : reserva.notes,
        confirmada: jaConfirmada,
        pickupName: reserva.pickup_name,
        pickupTime: reserva.pickup_time,
        startTime: reserva.start_time,
      });
      enviarEmail({
        to: operator.email,
        subject: operadorEmail.subject,
        html: operadorEmail.html,
        text: operadorEmail.text,
      }).catch((err) => console.error('[Email] Erro ao enviar notificação ao operador:', err.message));
    }
  } catch (err) {
    console.error('[Avisos] Erro ao avisar nova reserva:', err.message);
  }
}

// Reserva ja paga (ou paga a menos): gasta o voucher e envia os avisos adiados.
async function concluirReservaPaga(reserva, { incompleto = false } = {}) {
  if (!incompleto && reserva.voucher_id) {
    try {
      await registarUsoVoucher(reserva.voucher_id);
    } catch (err) {
      console.error('[Voucher] Erro ao registar uso:', err.message);
    }
  }
  await avisarNovaReserva({
    reserva,
    operator: reserva.operators,
    unitName: reserva.units?.name,
    incompleto,
  });
}

module.exports = { avisarNovaReserva, concluirReservaPaga };
