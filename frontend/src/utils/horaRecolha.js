import { getT } from '../i18n';
import { formatarData, linguaActual } from './formatoLingua';

const curta = (hora) => (hora ? String(hora).slice(0, 5) : '');

/* Hora de recolha para mostrar, em qualquer ecra: "08:30" ou, quando e na vespera, "23:00 na véspera
   (14 de janeiro)"; '' sem hora. A hora de recolha nao tem dia: a depois da hora da saida e a do dia
   anterior (a regra de diaDaRecolha no servidor, helpers/saidas.js).
   saida: hora da saida; data: dia da saida, AAAA-MM-DD, se se souber. */
export function textoHoraRecolha(hora, { saida, data } = {}, lang = linguaActual()) {
  const time = curta(hora);
  if (!time || !saida || time <= curta(saida)) return time;
  const t = getT(lang);
  if (!data) return t('pickupPlace.dayBefore', { time });
  const [ano, mes, dia] = String(data).slice(0, 10).split('-').map(Number);
  const date = formatarData(new Date(ano, mes - 1, dia - 1), { day: 'numeric', month: 'long' }, lang);
  return t('pickupPlace.dayBeforeDate', { time, date });
}
