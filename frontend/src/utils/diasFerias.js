/* Duracao de uma ausencia. As ferias gastam dias uteis (segunda a sexta), como no saldo do servidor
   (backend/src/controllers/staffHrController.js); doenca, maternidade, etc. contam todos os dias. */
const DIA = 86400000;

export function diasAusencia({ type, start_date, end_date }) {
  let n = 0;
  for (let d = Date.parse(start_date); d <= Date.parse(end_date); d += DIA) {
    if (type !== 'vacation' || ![0, 6].includes(new Date(d).getUTCDay())) n += 1;
  }
  return n;
}

export function textoDiasAusencia(ausencia, t) {
  const n = diasAusencia(ausencia);
  if (ausencia.type === 'vacation') return n === 1 ? t('hr.workday') : t('hr.workdaysCount', { n });
  return n === 1 ? t('hr.day') : t('hr.daysCount', { n });
}
