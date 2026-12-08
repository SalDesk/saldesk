/* Estadias (hotel e rent-a-car) na reserva publica.
   - precoEstadia: o mesmo calculo serve a cotacao mostrada na pagina (GET .../quote-stay) e a
     reserva (criarReserva), para o turista ver exactamente o que vai pagar.
   - validarDatasEstadia: regras decididas pelo dono (2026-12-08): no maximo 30 noites/dias,
     entrada a partir de hoje (hora de Cabo Verde) e no maximo 18 meses a frente. */
const { calcularPreco, parseUnitMeta } = require('./bookingHelpers');
const { hojeCaboVerde } = require('./pedidoAvaliacao');

const MAX_DIAS_ESTADIA = 30;
const MAX_MESES_ANTECEDENCIA = 18;

const arred = (v) => Math.round(Number(v) * 100) / 100;
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

function dataValida(s) {
  if (typeof s !== 'string' || !DATA_ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function diasEntre(de, ate) {
  return Math.round((new Date(`${ate}T00:00:00Z`) - new Date(`${de}T00:00:00Z`)) / 86400000);
}

function somarMeses(dataStr, meses) {
  const d = new Date(`${dataStr}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + meses);
  return d.toISOString().slice(0, 10);
}

const erro = (code, pt, en) => ({ code, message_pt: pt, message_en: en });

/* null se as datas servem; senao { code, message_pt, message_en } */
function validarDatasEstadia(checkIn, checkOut, { rentacar = false, agora = new Date() } = {}) {
  const noites = rentacar ? 'dias' : 'noites';
  const nights = rentacar ? 'days' : 'nights';
  if (!dataValida(checkIn) || !dataValida(checkOut)) {
    return erro('INVALID_DATES', 'Datas inválidas.', 'Invalid dates.');
  }
  if (checkOut <= checkIn) {
    return erro('INVALID_DATES',
      rentacar ? 'A devolução tem de ser depois do levantamento.' : 'O check-out tem de ser depois do check-in.',
      rentacar ? 'Return must be after pickup.' : 'Check-out must be after check-in.');
  }
  const hoje = hojeCaboVerde(agora);
  if (checkIn < hoje) {
    return erro('DATE_IN_PAST', 'A data de entrada já passou.', 'The start date is in the past.');
  }
  if (checkIn > somarMeses(hoje, MAX_MESES_ANTECEDENCIA)) {
    return erro('DATE_TOO_FAR',
      `Só é possível reservar online até ${MAX_MESES_ANTECEDENCIA} meses à frente. Contacte o operador.`,
      `Online bookings are only possible up to ${MAX_MESES_ANTECEDENCIA} months ahead. Please contact the operator.`);
  }
  if (diasEntre(checkIn, checkOut) > MAX_DIAS_ESTADIA) {
    return erro('STAY_TOO_LONG',
      `Uma reserva online tem no máximo ${MAX_DIAS_ESTADIA} ${noites}. Para mais tempo, contacte o operador.`,
      `Online bookings are limited to ${MAX_DIAS_ESTADIA} ${nights}. For longer stays, please contact the operator.`);
  }
  return null;
}

/* Preco da estadia antes de descontos: noites/dias com as regras de preco da unidade e, no
   rent-a-car "Executivo", o motorista (chauffeur_daily_rate da propria viatura). */
function precoEstadia(unit, checkIn, checkOut, { rentacar = false, driverIncluded = false } = {}) {
  const { total: base, dias } = calcularPreco(unit, checkIn, checkOut);
  const lines = [{
    type: rentacar ? 'days' : 'nights',
    description: rentacar ? 'Dias' : 'Noites',
    quantity: dias,
    total: arred(base),
  }];
  let chauffeurPrice = 0;
  if (rentacar && driverIncluded && dias > 0) {
    const taxa = Number(parseUnitMeta(unit).chauffeur_daily_rate) || 0;
    if (taxa > 0) {
      chauffeurPrice = arred(taxa * dias);
      lines.push({ type: 'chauffeur', description: 'Motorista', quantity: dias, total: chauffeurPrice });
    }
  }
  return { total: arred(base + chauffeurPrice), dias, chauffeurPrice, lines };
}

module.exports = { MAX_DIAS_ESTADIA, MAX_MESES_ANTECEDENCIA, validarDatasEstadia, precoEstadia, dataValida };
