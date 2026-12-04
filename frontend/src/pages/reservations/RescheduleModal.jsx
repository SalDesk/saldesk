import { useState, useEffect } from 'react';
import { CalendarDays } from 'lucide-react';
import { updateReservation } from '../../services/reservationsService';
import { listPartnerBookings } from '../../services/partnerBookingsService';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import Modal from '../../components/ui/Modal';
import { useT } from '../../i18n';
import { mensagemErro } from '../../utils/mensagemErro';
import { TextoComNome } from './shared';

export default function RescheduleModal({ reservation, open, onClose, onDone }) {
  const t = useT();
  const [newDate,  setNewDate]  = useState(reservation?.check_in || '');
  const [saving,   setSaving]   = useState(false);
  const [error,    setError]    = useState('');
  const [temParceiros, setTemParceiros] = useState(false);

  useEffect(() => { if (reservation) setNewDate(reservation.check_in || ''); }, [reservation]);

  /* Avisa se a reserva tem servicos de parceiros activos: mudar a data aqui nao os muda */
  useEffect(() => {
    setTemParceiros(false);
    if (!open || !reservation?.id) return undefined;
    let cancelado = false;
    listPartnerBookings(reservation.id)
      .then((linhas) => { if (!cancelado) setTemParceiros(Array.isArray(linhas) && linhas.some((l) => l.status === 'active')); })
      .catch(() => {});
    return () => { cancelado = true; };
  }, [open, reservation?.id]);

  async function handleSave() {
    if (!newDate || !reservation) return;
    setSaving(true); setError('');
    try {
      await updateReservation(reservation.id, { check_in: newDate });
      onDone(newDate);
    } catch (err) {
      setError(mensagemErro(err, t, t('reservations.reschedule.error')));
    } finally { setSaving(false); }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('reservations.reschedule.title')} size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button loading={saving} onClick={handleSave} icon={CalendarDays}>{t('reservations.actions.reschedule')}</Button>
        </>
      }>
      <div className="space-y-3">
        <p className="text-sm font-body text-n-700">
          <TextoComNome chave="reservations.reschedule.bookingOf" nome={reservation?.customer_name} />
        </p>
        <Input label={t('reservations.reschedule.newDate')} type="date" value={newDate} onChange={e => setNewDate(e.target.value)}
          min={new Date().toISOString().split('T')[0]}
        />
        {temParceiros && <p className="text-xs font-body text-n-700 rounded-md bg-sand-50 border border-sand-100 p-2">{t('partnerBookings.rescheduleWarning')}</p>}
        {error && <p className="text-xs font-body text-error">{error}</p>}
      </div>
    </Modal>
  );
}
