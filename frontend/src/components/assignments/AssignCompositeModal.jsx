import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { listFleet } from '../../services/fleetService';
import { createCompositeAssignment } from '../../services/assignmentService';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import { Select } from '../ui/Input';
import { useT } from '../../i18n';
import { mensagemErro } from '../../utils/mensagemErro';
import { formatarData, useLingua } from '../../utils/formatoLingua';
import { hojeCaboVerde } from '../../utils/hojeCaboVerde';
import { rotuloCargo, FUNCOES_GUIA } from '../../pages/staff/shared';

/* Data do servico na lingua do painel, com a hora de inicio quando a reserva a tem (ex.: 02/03/2099 09:30) */
export function rotuloDataReserva(r, lang) {
  if (!r?.check_in) return '—';
  const data = formatarData(String(r.check_in).slice(0, 10), {}, lang);
  return r.start_time ? `${data} ${String(r.start_time).slice(0, 5)}` : data;
}

/* Quem pode ir como guia ou condutor: activo e com funcao de servico (a pagina de Reservas tambem manda
   os motoristas, que ficam). Administracao, gestao e vendedores nao aparecem. */
const podeIrAServico = (g) => g?.status === 'active' && (FUNCOES_GUIA.includes(g.role) || g.role === 'Motorista');

/**
 * Atribuicao composta Guia + Condutor + Viatura para reservas de Activity/Tour.
 * Aceita uma `reservation` ja escolhida (entrada a partir da propria reserva), ou uma
 * lista `reservations` para o operador escolher de dentro do modal (entrada a partir
 * da pagina de Guias, por colaborador).
 */
export default function AssignCompositeModal({ reservation, reservations, guide, guides, onClose, onDone }) {
  const t = useT();
  const lang = useLingua();
  const [selected,   setSelected]   = useState(reservation?.id || '');
  const [guideId,    setGuideId]    = useState(guide?.id || '');
  const [driverId,   setDriverId]   = useState(guide?.id || '');
  const [samePerson, setSamePerson] = useState(true);
  const [vehicles,   setVehicles]   = useState([]);
  const [vehicleId,  setVehicleId]  = useState('');
  const [saving,     setSaving]     = useState(false);
  const [error,      setError]      = useState('');

  useEffect(() => {
    listFleet({ type: 'vehicle', status: 'available' }).then(setVehicles).catch(() => setVehicles([]));
  }, []);

  useEffect(() => {
    if (samePerson) setDriverId(guideId);
  }, [samePerson, guideId]);

  const hoje = hojeCaboVerde();
  const upcoming = (reservations || []).filter(r =>
    ['pending', 'confirmed'].includes(r.status) && r.check_in >= hoje
  ).sort((a, b) => a.check_in.localeCompare(b.check_in));
  const equipa = (guides || []).filter(podeIrAServico);

  const canSubmit = selected && guideId && driverId;

  async function handleAssign() {
    if (!canSubmit) return;
    setSaving(true); setError('');
    try {
      await createCompositeAssignment({
        reservation_id: selected,
        vehicle_id: vehicleId || null,
        guide_id: guideId,
        driver_id: driverId,
      });
      onDone();
    } catch (err) {
      setError(mensagemErro(err, t, t('reservations.assign.error')));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={t('reservations.assign.title')} size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={handleAssign} loading={saving} disabled={!canSubmit}>{t('reservations.assign.submit')}</Button>
        </>
      }>
      <div className="space-y-4">
        {!reservation && (
          <div>
            <p className="text-xs font-body font-bold uppercase tracking-wide text-n-500 mb-2">{t('reservations.assign.booking')}</p>
            {upcoming.length === 0 ? (
              <p className="text-sm font-body text-n-500 text-center py-4">{t('reservations.assign.noUpcoming')}</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {upcoming.map(r => (
                  <label key={r.id}
                    className={`flex items-start gap-3 p-3 rounded-sm border cursor-pointer transition-colors ${
                      selected === r.id ? 'bg-ocean-50 border-ocean-300' : 'bg-n-50 border-n-200 hover:border-n-300'
                    }`}>
                    <input type="radio" name="res" value={r.id} checked={selected === r.id}
                      onChange={() => setSelected(r.id)} className="mt-0.5 accent-ocean-700" />
                    <div>
                      <p className="text-sm font-display font-semibold text-n-900">
                        {r.units?.name || r.unit_id?.slice(0, 8)}
                      </p>
                      <p className="text-xs font-body text-n-500 mt-0.5">
                        {rotuloDataReserva(r, lang)} · {t('reservations.paxCount', { n: r.guests })} · {r.customer_name || '—'}
                      </p>
                    </div>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {reservation && (
          <div className="bg-ocean-50 border border-ocean-100 rounded-sm px-3 py-2.5">
            <p className="text-sm font-display font-semibold text-ocean-900">
              {reservation.units?.name || '—'}
            </p>
            <p className="text-xs font-body text-ocean-600 mt-0.5">
              {rotuloDataReserva(reservation, lang)} · {t('reservations.paxCount', { n: reservation.guests })} · {reservation.customer_name || '—'}
            </p>
          </div>
        )}

        <Select label={t('reservations.assign.guide')} value={guideId} onChange={e => setGuideId(e.target.value)} required>
          <option value="">{t('reservations.assign.selectGuide')}</option>
          {equipa.map(g => <option key={g.id} value={g.id}>{g.name} ({rotuloCargo(g.role, t, lang)})</option>)}
        </Select>

        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input type="checkbox" checked={samePerson} onChange={e => setSamePerson(e.target.checked)} className="accent-ocean-700" />
          <span className="text-sm font-body text-n-700">{t('reservations.assign.sameDriver')}</span>
        </label>

        <Select label={t('reservations.assign.driver')} value={driverId} onChange={e => setDriverId(e.target.value)} disabled={samePerson} required>
          <option value="">{t('reservations.assign.selectDriver')}</option>
          {equipa.map(g => <option key={g.id} value={g.id}>{g.name} ({rotuloCargo(g.role, t, lang)})</option>)}
        </Select>

        <Select label={t('reservations.assign.vehicleOptional')} value={vehicleId} onChange={e => setVehicleId(e.target.value)}>
          <option value="">{t('reservations.none')}</option>
          {vehicles.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
        </Select>

        {vehicles.length === 0 && (
          <p className="text-xs font-body text-n-500">
            {t('reservations.assign.noVehiclesPrefix')}{' '}
            <Link to="/frota" className="text-ocean-700 underline">{t('nav.fleet')}</Link>{t('reservations.assign.noVehiclesSuffix')}
          </p>
        )}

        {error && <p className="text-xs font-body text-error">{error}</p>}
      </div>
    </Modal>
  );
}
