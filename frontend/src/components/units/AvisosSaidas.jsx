import { useT } from '../../i18n';
import { formatarData, useLingua } from '../../utils/formatoLingua';

const CODIGOS = ['CAPACITY_BELOW_BOOKED', 'DEPARTURE_FULL', 'DEPARTURE_CLOSED', 'DEPARTURE_MISMATCH', 'PICKUP_FULL', 'INVALID_TIME_SLOT'];

/* Avisos sobre saidas que o servidor devolve ao gravar a actividade, os seus locais de recolha ou uma saida:
   uma linha por saida e motivo. Vem uma entrada por reserva, sem dizer quantas pessoas sao: as repetidas
   juntam-se e nao se mostra nenhum numero nem id.
   umaSaida: na janela das saidas, ao lado da saida que se mudou; o titulo e o texto de saida cheia sao outros. */
export default function AvisosSaidas({ avisos, umaSaida = false }) {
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
  const motivo = (code) => (umaSaida && code === 'DEPARTURE_FULL' ? 'DEPARTURE_FULL_DATE' : code);
  return (
    <div role="alert" className="text-sm font-body px-4 py-3 rounded-[14px] bg-sand-50 border border-sand-100 text-n-700 space-y-2">
      <p className="font-semibold">{t(`units.departures.warnings.${umaSaida ? 'titleDate' : 'title'}`)}</p>
      <ul className="space-y-2">
        {[...linhas].map(([chave, a]) => (
          <li key={chave}>{quando(a)}: {t(`units.departures.warnings.${motivo(a.code)}`)}</li>
        ))}
      </ul>
      {[...linhas.values()].some((a) => a.code !== 'CAPACITY_BELOW_BOOKED') && <p>{t('units.departures.warnings.note')}</p>}
    </div>
  );
}
