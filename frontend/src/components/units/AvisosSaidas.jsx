import { useT } from '../../i18n';
import { formatarData, useLingua } from '../../utils/formatoLingua';

const CODIGOS = ['CAPACITY_BELOW_BOOKED', 'DEPARTURE_FULL', 'DEPARTURE_CLOSED', 'DEPARTURE_MISMATCH', 'PICKUP_FULL', 'INVALID_TIME_SLOT'];

/* Avisos do PUT /units/:id, uma linha por saida e motivo. O servidor manda uma entrada por reserva, sem
   dizer quantas pessoas sao: as repetidas juntam-se e nao se mostra nenhum numero nem id. */
export default function AvisosSaidas({ avisos }) {
  const t = useT();
  const lang = useLingua();
  const linhas = new Map();
  for (const a of avisos) {
    const code = CODIGOS.includes(a.code) ? a.code : 'OTHER';
    linhas.set(`${a.date} ${a.start_time || ''} ${code}`, { ...a, code });
  }
  const quando = ({ date, start_time: time }) => {
    const dia = formatarData(date, { day: '2-digit', month: '2-digit', year: 'numeric' }, lang);
    return time ? t('units.departures.warnings.when', { date: dia, time }) : t('units.departures.warnings.whenNoTime', { date: dia });
  };
  return (
    <div role="alert" className="text-sm font-body px-4 py-3 rounded-[14px] bg-sand-50 border border-sand-100 text-n-700 space-y-2">
      <p className="font-semibold">{t('units.departures.warnings.title')}</p>
      <ul className="space-y-2">
        {[...linhas].map(([chave, a]) => (
          <li key={chave}>{quando(a)}: {t(`units.departures.warnings.${a.code}`)}</li>
        ))}
      </ul>
      {[...linhas.values()].some((a) => a.code !== 'CAPACITY_BELOW_BOOKED') && <p>{t('units.departures.warnings.note')}</p>}
    </div>
  );
}
