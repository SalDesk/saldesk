import { useCallback, useEffect, useState } from 'react';
import Button from '../ui/Button';
import { SectionLabel, CAIXA_SECAO } from '../units/forms/editors';
import AddPartnerServiceModal from './AddPartnerServiceModal';
import { useT } from '../../i18n';
import { useLingua } from '../../utils/formatoLingua';
import { mensagemErro } from '../../utils/mensagemErro';
import { hojeCaboVerde } from '../../utils/hojeCaboVerde';
import { eurosDecimais } from '../../pages/reservations/shared';
import { listPartnerBookings, cancelPartnerBooking } from '../../services/partnerBookingsService';

/* Servicos de parceiros juntos a uma reserva do vendedor: lista, adicionar e remover */
export default function PartnerServicesSection({ reservation, onChanged }) {
  const t = useT();
  const lang = useLingua();
  const reservationId = reservation?.id;
  /* Reserva de parceiro (o vendedor e o cliente): nao se revende, por isso nao ha seccao */
  const deParceiro = reservation?.source === 'partner';
  const [linhas, setLinhas] = useState([]);
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState('');
  const [aRemover, setARemover] = useState(null);

  /* Carrega a lista de servicos desta reserva */
  const carregar = useCallback(async () => {
    if (!reservationId || deParceiro) return;
    try {
      const dados = await listPartnerBookings(reservationId);
      setLinhas(Array.isArray(dados) ? dados : []);
    } catch (err) {
      setErro(mensagemErro(err, t, t('partnerBookings.loadError')));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reservationId, deParceiro]);

  useEffect(() => { carregar(); }, [carregar]);

  /* So reservas pendentes ou confirmadas, que ainda nao acabaram */
  const podeAdicionar = !!reservation
    && ['pending', 'confirmed'].includes(reservation.status)
    && String(reservation.check_out || '') >= hojeCaboVerde();

  async function remover(linha) {
    if (!window.confirm(t('partnerBookings.confirmRemove'))) return;
    setErro('');
    setARemover(linha.id);
    try {
      await cancelPartnerBooking(linha.id);
      await carregar();
      if (onChanged) onChanged();
    } catch (err) {
      setErro(mensagemErro(err, t, t('partnerBookings.removeError')));
      await carregar();
    } finally {
      setARemover(null);
    }
  }

  async function aoCriar() {
    setAberto(false);
    await carregar();
    if (onChanged) onChanged();
  }

  if (!reservationId || deParceiro) return null;
  /* Sem servicos e sem poder adicionar: nada para mostrar */
  if (!linhas.length && !podeAdicionar && !erro) return null;

  return (
    <div className={CAIXA_SECAO}>
      <SectionLabel>{t('partnerBookings.section')}</SectionLabel>
      <div className="space-y-3">
        {linhas.length > 0 && (
          <ul className="space-y-2">
            {linhas.map((l) => {
              const ativo = l.status === 'active';
              return (
                <li key={l.id} className="flex items-start justify-between gap-3 text-sm font-body">
                  <div className="min-w-0">
                    <p className={ativo ? 'text-n-900' : 'text-n-500 line-through'}>
                      {t('partnerBookings.line', {
                        unit: l.unit_name, provider: l.provider_name, guests: l.guests, price: eurosDecimais(l.sale_price, lang),
                      })}
                    </p>
                    <p className="text-xs text-n-500">
                      {l.service_date}{l.start_time ? ` ${String(l.start_time).slice(0, 5)}` : ''}
                    </p>
                    <p className="text-xs text-n-500">{t('partnerBookings.costLine', { cost: eurosDecimais(l.partner_price, lang) })}</p>
                    {!ativo && (
                      <p className="text-xs text-error">
                        {l.status === 'cancelled_by_provider' ? t('partnerBookings.cancelledByProvider') : t('partnerBookings.cancelled')}
                      </p>
                    )}
                  </div>
                  {ativo && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!l.can_cancel || aRemover === l.id}
                      title={l.can_cancel ? undefined : t('partnerBookings.deadlinePassed')}
                      onClick={() => remover(l)}
                    >
                      {t('partnerBookings.remove')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {erro && <p role="alert" className="text-xs text-error">{erro}</p>}
        {podeAdicionar && (
          <Button type="button" size="sm" variant="secondary" onClick={() => setAberto(true)}>
            {t('partnerBookings.add')}
          </Button>
        )}
      </div>
      {aberto && (
        <AddPartnerServiceModal reservation={reservation} open={aberto} onClose={() => setAberto(false)} onCreated={aoCriar} />
      )}
    </div>
  );
}
