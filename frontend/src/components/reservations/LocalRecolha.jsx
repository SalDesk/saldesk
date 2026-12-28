import { forwardRef, useId } from 'react';
import { useT } from '../../i18n';
import { Select } from '../ui/Input';
import { eurosDecimais } from '../../pages/reservations/shared';
import { temLugares } from '../../hooks/useLocaisRecolha';

/* Escolha do local de recolha numa reserva nova. `recolha` vem de useLocaisRecolha.
   Sem locais nao ocupa espaco nenhum. */
const LocalRecolha = forwardRef(function LocalRecolha({ recolha, pessoas }, ref) {
  const t = useT();
  const avisoId = useId();
  const { locais, escolhido, local, indisponivel, falhou } = recolha;
  if (!recolha.visivel && !falhou) return null;

  const detalhes = (l) => [
    l.pickup_time,
    l.price > 0
      ? `${eurosDecimais(l.price)} ${t(l.price_basis === 'vehicle' ? 'pickupPlace.perVehicle' : 'pickupPlace.perPerson')}`
      : t('pickupPlace.free'),
    typeof l.remaining === 'number' ? t('pickupPlace.placesLeft', { n: l.remaining }) : null,
  ].filter(Boolean).join(' · ');
  const naLista = escolhido && locais.some((l) => l.pickup_point_id === escolhido.pickup_point_id);
  /* No telemovel o campo fechado corta o texto: os detalhes do escolhido repetem-se por baixo */
  const dica = local ? detalhes(local) : (recolha.aCarregar ? t('pickupPlace.loading') : undefined);

  return (
    <div className="space-y-1">
      {recolha.visivel && (
        <Select
          ref={ref}
          label={t('pickupPlace.label')}
          value={escolhido?.pickup_point_id || ''}
          onChange={(e) => recolha.escolher(e.target.value)}
          hint={dica}
          aria-invalid={indisponivel || undefined}
          aria-describedby={indisponivel ? avisoId : undefined}
          className="min-h-11"
        >
          <option value="">{t('pickupPlace.none')}</option>
          {escolhido && !naLista && <option value={escolhido.pickup_point_id} disabled>{escolhido.name}</option>}
          {locais.map((l) => (
            <option key={l.pickup_point_id} value={l.pickup_point_id} disabled={!temLugares(l, pessoas)}>
              {`${l.name} · ${detalhes(l)}`}
            </option>
          ))}
        </Select>
      )}
      {indisponivel && (
        <p id={avisoId} role="alert" className="text-sm font-body text-[var(--error)]">{t('pickupPlace.gone')}</p>
      )}
      {falhou && (
        <div role="alert" className="text-sm font-body text-n-700">
          <p>{t('pickupPlace.loadError')}</p>
          <button
            type="button" onClick={recolha.recarregar}
            className="min-h-11 font-semibold text-ocean-700 underline rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ocean-300"
          >
            {t('pickupPlace.retry')}
          </button>
        </div>
      )}
    </div>
  );
});

export default LocalRecolha;
