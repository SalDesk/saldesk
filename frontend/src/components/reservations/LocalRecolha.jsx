import { forwardRef, useId, useImperativeHandle, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { Select } from '../ui/Input';
import { eurosDecimais } from '../../pages/reservations/shared';
import { temLugares } from '../../hooks/useLocaisRecolha';
import { textoHoraRecolha } from '../../utils/horaRecolha';

/* Escolha do local de recolha numa reserva nova. `recolha` vem de useLocaisRecolha.
   data e hora: as da saida, para dizer quando a recolha e na vespera. Sem locais nao ocupa espaco nenhum.
   ref: o campo ou, enquanto nao existe, a caixa com o aviso. */
const LocalRecolha = forwardRef(function LocalRecolha({ recolha, pessoas, data, hora }, ref) {
  const t = useT();
  const avisoId = useId();
  const falhaId = useId();
  const caixa = useRef(null);
  const campo = useRef(null);
  useImperativeHandle(ref, () => ({ focus: () => (campo.current || caixa.current)?.focus() }), []);
  const [repetiu, setRepetiu] = useState(false);
  const { locais, escolhido, local, indisponivel, falhou, primeiraCarga } = recolha;
  const vazio = !recolha.visivel && !falhou && !primeiraCarga;
  if (vazio && !repetiu) return null;

  const detalhes = (l) => [
    l.address,
    textoHoraRecolha(l.pickup_time, { saida: hora, data }),
    l.price > 0
      ? `${eurosDecimais(l.price)} ${t(l.price_basis === 'vehicle' ? 'pickupPlace.perVehicle' : 'pickupPlace.perPerson')}`
      : t('pickupPlace.free'),
    typeof l.remaining === 'number' ? t('pickupPlace.placesLeft', { n: l.remaining }) : null,
  ].filter(Boolean).join(' · ');
  const naLista = escolhido && locais.some((l) => l.pickup_point_id === escolhido.pickup_point_id);
  /* No telemovel o campo fechado corta o texto: os detalhes do escolhido repetem-se por baixo */
  const dica = local ? detalhes(local) : (recolha.aCarregar ? t('pickupPlace.loading') : undefined);

  /* O botao desaparece com o pedido: o foco passa para a caixa, que por isso fica mesmo sem locais */
  function repetir() {
    setRepetiu(true);
    caixa.current?.focus();
    recolha.recarregar();
  }

  return (
    <div ref={caixa} tabIndex={-1} className={vazio ? 'sr-only' : 'space-y-1 focus:outline-none'}>
      {primeiraCarga && (
        <p role="status" className="text-sm font-body text-n-600">{t('pickupPlace.loading')}</p>
      )}
      {recolha.visivel && (
        <Select
          ref={campo}
          label={t('pickupPlace.label')}
          value={escolhido?.pickup_point_id || ''}
          onChange={(e) => recolha.escolher(e.target.value)}
          hint={dica}
          aria-invalid={indisponivel || undefined}
          aria-describedby={indisponivel ? avisoId : falhou ? falhaId : undefined}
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
          <p id={falhaId}>{t(escolhido ? 'pickupPlace.loadErrorChosen' : 'pickupPlace.loadError')}</p>
          <button
            type="button" onClick={repetir}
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
