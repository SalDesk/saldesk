import { AlertTriangle, ArrowRight } from 'lucide-react';
import usePlan from '../../hooks/usePlan';
import { useT } from '../../i18n';

/* Com o plano parado a pagina publica e o widget abrem, mas o servidor recusa reservas: dizer ao
   operador antes de ele partilhar o link. E um <a> normal (nao Link) porque as Definicoes so leem
   ?tab= ao abrir. */
export default function AvisoReservasFechadas({ className = '' }) {
  const t = useT();
  const { isPlanBlocked } = usePlan();
  if (!isPlanBlocked()) return null;
  return (
    <div role="status" className={`flex flex-wrap items-center gap-3 px-3 py-2 rounded-sm border bg-red-50 border-red-200 ${className}`}>
      <AlertTriangle size={15} strokeWidth={1.75} className="text-red-600 shrink-0" aria-hidden="true" />
      <div className="flex-1 min-w-[12rem] text-[13px] font-body text-red-700">
        <p className="font-semibold">{t('plan.bookingsClosedTitle')}</p>
        <p>{t('plan.bookingsClosedBody')}</p>
      </div>
      <a
        href="/definicoes?tab=facturacao"
        className="inline-flex items-center gap-1 min-h-11 md:min-h-7 px-2.5 rounded-sm bg-red-600 text-white text-xs font-body font-semibold hover:bg-red-700 hover:text-white transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500"
      >
        {t('dashboard.trial.viewPlans')}
        <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
      </a>
    </div>
  );
}
