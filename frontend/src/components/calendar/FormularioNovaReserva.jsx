import { useEffect, useRef, useState } from 'react';
import { listUnits } from '../../services/unitsService';
import { unidadesParaReserva } from '../../utils/tiposMenu';
import { useT } from '../../i18n';
import ReservationForm from '../reservations/ReservationForm';
import LoadingSpinner from '../shared/LoadingSpinner';

/* Formulario de reserva aberto no Calendario. As unidades do calendario so trazem o nome e o tipo; o
   formulario precisa da ficha completa (horarios, opcoes, preco), por isso pede-se aqui, ao abrir. */
export default function FormularioNovaReserva({ operatorType, ...props }) {
  const t = useT();
  const caixa = useRef(null);
  const [units, setUnits] = useState(null);
  const [falhou, setFalhou] = useState(false);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let activo = true;
    listUnits()
      .then((lista) => { if (activo) setUnits(unidadesParaReserva(lista, operatorType)); })
      .catch(() => { if (activo) setFalhou(true); });
    return () => { activo = false; };
  }, [tentativa, operatorType]);

  function repetir() {
    caixa.current?.focus(); // o botao vai desaparecer
    setFalhou(false);
    setTentativa((n) => n + 1);
  }

  return (
    <div ref={caixa} tabIndex={-1} className="focus:outline-none">
      {units ? (
        <ReservationForm {...props} operatorType={operatorType} units={units} />
      ) : falhou ? (
        <div role="alert" className="text-sm font-body text-n-700">
          <p>{t('calendar.unitsLoadError')}</p>
          <button
            type="button" onClick={repetir}
            className="min-h-11 font-semibold text-ocean-700 underline rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ocean-300"
          >
            {t('units.retry')}
          </button>
        </div>
      ) : (
        <p role="status" className="flex items-center justify-center gap-2 py-10 text-sm font-body text-n-600">
          <LoadingSpinner />{t('common.loading')}
        </p>
      )}
    </div>
  );
}
