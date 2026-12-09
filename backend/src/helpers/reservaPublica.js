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

/* Selo "Mais Popular" da pagina publica, com dados reais: o servico activo com mais reservas
   (linhas { unit_id }), desde que tenha pelo menos MIN_RESERVAS_POPULAR e fique sozinho a frente.
   Com um so servico, poucas reservas ou empate no primeiro lugar: null (sem selo). */
const MIN_RESERVAS_POPULAR = 3;

function servicoMaisReservado(linhas, unitIdsActivos) {
  const activos = new Set(unitIdsActivos || []);
  if (activos.size < 2) return null;
  const contagem = {};
  (linhas || []).forEach((l) => {
    if (l && activos.has(l.unit_id)) contagem[l.unit_id] = (contagem[l.unit_id] || 0) + 1;
  });
  const ordenados = Object.entries(contagem).sort((a, b) => b[1] - a[1]);
  if (!ordenados.length || ordenados[0][1] < MIN_RESERVAS_POPULAR) return null;
  if (ordenados[1] && ordenados[1][1] === ordenados[0][1]) return null;
  return ordenados[0][0];
}

module.exports = {
  CAMPOS_PLANO, reservasAbertas, RESPOSTA_RESERVAS_FECHADAS, semCamposPlano, emailValido, pessoasValidas, MAX_PESSOAS,
  servicoMaisReservado,
};
