/* Regras gerais da reserva publica (todas as paginas /book/:slug).
   - reservasAbertas: so operadores com a subscricao activa recebem reservas e pagamentos
     online (decisao do dono 2026-12-08: a pagina fica visivel, as reservas fecham).
   - emailValido / pessoasValidas: o pedido vem de fora, nao se confia no ecra. */
const { isPlanActive } = require('./planoActivo');

/* Colunas do operador que reservasAbertas precisa */
const CAMPOS_PLANO = 'plan_status, trial_ends_at, plan_paid_until';

function reservasAbertas(operator) {
  return !!operator && isPlanActive(operator);
}

const RESPOSTA_RESERVAS_FECHADAS = {
  error: 'As reservas online deste operador estão temporariamente indisponíveis. Contacte o operador.',
  message_en: 'Online bookings for this operator are temporarily unavailable. Please contact the operator.',
  code: 'BOOKINGS_CLOSED',
};

/* Retira as colunas do plano antes de enviar o operador para a pagina publica */
function semCamposPlano(operator) {
  const { plan_status, trial_ends_at, plan_paid_until, ...resto } = operator; // eslint-disable-line no-unused-vars
  return resto;
}

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;
function emailValido(email) {
  return typeof email === 'string' && email.trim().length <= 254 && EMAIL.test(email.trim());
}

const MAX_PESSOAS = 100;
/* Inteiro de 1 a 100, ou null se o valor nao serve */
function pessoasValidas(valor) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PESSOAS) return null;
  return n;
}

module.exports = {
  CAMPOS_PLANO, reservasAbertas, RESPOSTA_RESERVAS_FECHADAS, semCamposPlano, emailValido, pessoasValidas, MAX_PESSOAS,
};
