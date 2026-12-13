/* Regra da subscricao activa (sem base de dados): usada pelo middleware requirePlanActive
   e pelo pedido automatico de avaliacao. */
function isPlanActive(operator) {
  if (!operator) return true; // deixa requireOperator/requireOperatorOrStaff tratar a ausencia
  if (operator.plan_status === 'suspended') return false;
  /* Cancelada: o acesso dura ate ao fim do periodo ja pago (como promete o aviso de cancelar). */
  if (operator.plan_status === 'cancelled') return pagoAte(operator, 0);
  if (operator.plan_status === 'trial') {
    const trialExpired = operator.trial_ends_at && new Date(operator.trial_ends_at) <= new Date();
    if (!trialExpired) return true;
    const coveredByPayment = operator.plan_paid_until && new Date(operator.plan_paid_until) > new Date();
    return !!coveredByPayment;
  }
  /* Activa: o SISP nao renova sozinho, por isso acabado o periodo pago a conta fica bloqueada.
     Os dias de folga dao tempo a renovacao da PayPal (e as suas novas tentativas) de chegar.
     Sem data de fim (conta marcada a mao pelo fundador) continua activa. */
  if (!operator.plan_paid_until) return true;
  return pagoAte(operator, FOLGA_DIAS);
}

const FOLGA_DIAS = 3;

function pagoAte(operator, folgaDias) {
  if (!operator.plan_paid_until) return false;
  return new Date(operator.plan_paid_until).getTime() + folgaDias * 86400000 > Date.now();
}

module.exports = { isPlanActive, FOLGA_DIAS };
