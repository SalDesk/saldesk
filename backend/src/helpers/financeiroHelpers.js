/* Taxa fixa do escudo (a mesma dos pagamentos e recibos). O Financeiro conta tudo em euros:
   um valor guardado em CVE converte-se antes de somar. */
const CVE_POR_EUR = 110.265;

function emEur(valor, moeda) {
  const n = Number(valor) || 0;
  return Math.round((moeda === 'CVE' ? n / CVE_POR_EUR : n) * 100) / 100;
}

function percentChange(atual, anterior) {
  if (anterior === 0) return atual > 0 ? 100 : 0;
  return Math.round(((atual - anterior) / anterior) * 100);
}

function calcularPeriodoAnterior(inicio, fim) {
  const dtIn = new Date(inicio + 'T00:00:00Z');
  const dtFim = new Date(fim + 'T00:00:00Z');
  const duracaoMs = dtFim.getTime() - dtIn.getTime();

  const prevFim = new Date(dtIn.getTime() - 24 * 60 * 60 * 1000);
  const prevIn = new Date(prevFim.getTime() - duracaoMs);

  return {
    inicio: prevIn.toISOString().split('T')[0],
    fim: prevFim.toISOString().split('T')[0]
  };
}

function bucketKey(dateStr, granularidade) {
  const d = new Date(dateStr + 'T00:00:00Z');
  if (granularidade === 'month') {
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  if (granularidade === 'week') {
    const dow = d.getUTCDay() || 7;
    const seg = new Date(d); seg.setUTCDate(d.getUTCDate() - dow + 1);
    return seg.toISOString().split('T')[0];
  }
  return dateStr;
}

/* Regras do Financeiro (dono, 2026-12-07): conta como receita a reserva confirmada, em curso ou
   concluida, na data do servico (check_in). Pendentes (a espera de pagamento), canceladas e no-show
   nao contam. */
const ESTADOS_RECEITA = ['confirmed', 'checked_in', 'checked_out'];
/* Tudo o que nao vem de uma OTA: site/pagina publica, painel (manual) e administracao */
const CANAIS_DIRECTOS = ['direct', 'public', 'manual', 'admin'];

function contaComoReceita(r, inicio, fim) {
  return ESTADOS_RECEITA.includes(r.status) && r.check_in >= inicio && r.check_in <= fim;
}

/* Um passeio, mesa ou actividade (entrada e saida no mesmo dia) ocupa esse dia; uma estadia ocupa
   as noites (do check_in ao dia antes do check_out). So ocupam as reservas que contam como receita
   (verificacao das Analises, 2026-12-18): uma pendente -- incluindo o lugar retido de um pagamento
   abandonado -- nao entra na receita e tambem nao entra na ocupacao. */
function ocupaDia(r, dia) {
  if (!ESTADOS_RECEITA.includes(r.status)) return false;
  if (r.check_out <= r.check_in) return r.check_in === dia;
  return r.check_in <= dia && r.check_out > dia;
}

function diasDoPeriodo(inicio, fim) {
  const dias = [];
  const cur = new Date(inicio + 'T00:00:00Z');
  const dtFim = new Date(fim + 'T00:00:00Z');
  while (cur <= dtFim) {
    dias.push(cur.toISOString().split('T')[0]);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dias;
}

const arred = (n) => Math.round(n * 100) / 100;

function calcularMetricas(reservas, numUnidades, inicio, fim) {
  const contadas = reservas.filter((r) => contaComoReceita(r, inicio, fim));
  const receita = contadas.reduce((sum, r) => sum + Number(r.total_price || 0), 0);
  const valorMedio = contadas.length > 0 ? receita / contadas.length : 0;

  const dias = diasDoPeriodo(inicio, fim);
  let diasOcupados = 0;
  for (const dia of dias) {
    const unidadesOcupadas = new Set();
    for (const r of reservas) if (ocupaDia(r, dia)) unidadesOcupadas.add(r.unit_id);
    diasOcupados += unidadesOcupadas.size;
  }

  return {
    receita: arred(receita),
    num_reservas: contadas.length,
    valor_medio: arred(valorMedio),
    taxa_ocupacao: numUnidades > 0
      ? Math.min(100, Math.round((diasOcupados / (numUnidades * dias.length)) * 100))
      : 0
  };
}

const MOEDAS = ['EUR', 'CVE'];

/* Valor e moeda de uma receita ou despesa manual: devolve o erro (para responder 400) ou null.
   O valor tem de ser um numero maior que zero; a moeda, se vier, EUR ou CVE. */
function erroValorMoeda(amount, currency) {
  if (amount !== undefined) {
    const n = Number(amount);
    if (amount === null || amount === '' || !Number.isFinite(n) || n <= 0) {
      return { error: 'O valor tem de ser um número maior que zero.', code: 'INVALID_AMOUNT' };
    }
  }
  if (currency !== undefined && currency !== null && currency !== '' && !MOEDAS.includes(currency)) {
    return { error: 'Moeda inválida (EUR ou CVE).', code: 'INVALID_CURRENCY' };
  }
  return null;
}

module.exports = {
  MOEDAS, erroValorMoeda, CVE_POR_EUR, emEur, ESTADOS_RECEITA, CANAIS_DIRECTOS, contaComoReceita, ocupaDia, diasDoPeriodo, percentChange, calcularPeriodoAnterior, calcularMetricas, bucketKey };
