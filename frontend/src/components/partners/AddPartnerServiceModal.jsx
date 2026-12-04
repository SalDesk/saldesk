import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Input, { Select } from '../ui/Input';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import { useT } from '../../i18n';
import { useLingua } from '../../utils/formatoLingua';
import { mensagemErro } from '../../utils/mensagemErro';
import { hojeCaboVerde } from '../../utils/hojeCaboVerde';
import { eurosDecimais } from '../../pages/reservations/shared';
import { listAvailableOffers, createPartnerBooking } from '../../services/partnerBookingsService';

/* Custo para o vendedor: por pessoa multiplica, por reserva e fixo (arredondado a centimos) */
function custoDe(oferta, pessoas) {
  if (!oferta) return 0;
  const preco = Number(oferta.partner_price) || 0;
  const bruto = oferta.price_basis === 'per_person' ? preco * pessoas : preco;
  return Math.round(bruto * 100) / 100;
}

/* Primeiro horario com lugares para o numero de pessoas (ou vazio) */
function primeiroHorario(oferta, pessoas) {
  const slot = (oferta?.slots || []).find((s) => Number(s.remaining) >= pessoas);
  return slot ? slot.time : '';
}

/* Janela de datas: de max(entrada, hoje) ate a saida */
function janela(reservation) {
  const hoje = hojeCaboVerde();
  const entrada = String(reservation?.check_in || '');
  const min = entrada > hoje ? entrada : hoje;
  return { min, max: String(reservation?.check_out || '') || min };
}

export default function AddPartnerServiceModal({ reservation, open, onClose, onCreated }) {
  const t = useT();
  const lang = useLingua();
  const { min, max } = janela(reservation);
  const [date, setDate] = useState(min);
  const [guests, setGuests] = useState(String(reservation?.guests || 1));
  const [dados, setDados] = useState({ offers: [], other_currency_partners: [] });
  const [aCarregar, setACarregar] = useState(false);
  const [offerId, setOfferId] = useState('');
  const [time, setTime] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [precoEditado, setPrecoEditado] = useState(false);
  const [erro, setErro] = useState('');
  const [aGuardar, setAGuardar] = useState(false);

  const pessoas = Number(guests);
  const pessoasValidas = Number.isInteger(pessoas) && pessoas >= 1;
  const oferta = dados.offers.find((o) => o.id === offerId) || null;
  const custo = custoDe(oferta, pessoasValidas ? pessoas : 0);

  /* Recarrega as ofertas quando a data muda */
  useEffect(() => {
    if (!open || !date) return undefined;
    let cancelado = false;
    setACarregar(true);
    setErro('');
    listAvailableOffers(date)
      .then((res) => {
        if (cancelado) return;
        const ofertas = Array.isArray(res?.offers) ? res.offers : [];
        setDados({ offers: ofertas, other_currency_partners: res?.other_currency_partners || [] });
        const primeira = ofertas[0] || null;
        setOfferId(primeira ? primeira.id : '');
        setTime(primeiroHorario(primeira, pessoasValidas ? pessoas : 1));
      })
      .catch((err) => {
        if (cancelado) return;
        setDados({ offers: [], other_currency_partners: [] });
        setErro(mensagemErro(err, t, t('partnerBookings.offersError')));
      })
      .finally(() => { if (!cancelado) setACarregar(false); });
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, date]);

  /* O preco de venda acompanha o custo ate o operador o mexer */
  useEffect(() => {
    if (!precoEditado) setSalePrice(oferta ? String(custo) : '');
  }, [custo, oferta, precoEditado]);

  function mudarOferta(e) {
    const nova = dados.offers.find((o) => o.id === e.target.value) || null;
    setOfferId(e.target.value);
    setTime(primeiroHorario(nova, pessoasValidas ? pessoas : 1));
  }

  function mudarPessoas(e) {
    const valor = e.target.value;
    setGuests(valor);
    const n = Number(valor);
    const atual = (oferta?.slots || []).find((s) => s.time === time);
    if (Number.isInteger(n) && n >= 1 && (!atual || Number(atual.remaining) < n)) setTime(primeiroHorario(oferta, n));
  }

  async function confirmar() {
    setErro('');
    /* Validacao local: vazio nao vale zero; pessoas inteiras, pelo menos 1 */
    const textoPreco = String(salePrice).trim();
    const preco = Number(textoPreco);
    if (!textoPreco || !Number.isFinite(preco) || preco < 0 || !pessoasValidas) {
      setErro(t('partnerBookings.invalid'));
      return;
    }
    if (!oferta || !time) {
      setErro(t('partnerBookings.choose'));
      return;
    }
    setAGuardar(true);
    try {
      await createPartnerBooking({
        seller_reservation_id: reservation.id,
        offer_id: oferta.id,
        service_date: date,
        start_time: time,
        guests: pessoas,
        sale_price: preco,
      });
      if (onCreated) onCreated();
    } catch (err) {
      setErro(mensagemErro(err, t, t('partnerBookings.createError')));
    } finally {
      setAGuardar(false);
    }
  }

  const outrasMoedas = dados.other_currency_partners || [];
  const modal = (
    <Modal
      open={open}
      onClose={onClose}
      title={t('partnerBookings.addTitle')}
      size="md"
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose}>{t('partnerBookings.cancel')}</Button>
          <Button type="button" loading={aGuardar} disabled={!oferta} onClick={confirmar}>{t('partnerBookings.confirm')}</Button>
        </>
      )}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('partnerBookings.date')} type="date" value={date} min={min} max={max} onChange={(e) => setDate(e.target.value)} />
          <Input label={t('partnerBookings.guests')} type="number" min="1" step="1" value={guests} onChange={mudarPessoas} />
        </div>

        {!aCarregar && dados.offers.length === 0 && (
          <p className="text-sm font-body text-n-500">{t('partnerBookings.empty')}</p>
        )}
        {outrasMoedas.length > 0 && (
          <p className="text-xs font-body text-n-500">{t('partnerBookings.otherCurrency', { names: outrasMoedas.join(', ') })}</p>
        )}

        {dados.offers.length > 0 && (
          <>
            <Select label={t('partnerBookings.service')} value={offerId} onChange={mudarOferta}>
              {dados.offers.map((o) => (
                <option key={o.id} value={o.id}>{o.partner_name} - {o.unit_name}</option>
              ))}
            </Select>
            <Select label={t('partnerBookings.time')} value={time} onChange={(e) => setTime(e.target.value)}>
              <option value="">{t('partnerBookings.chooseSlot')}</option>
              {(oferta?.slots || []).map((s) => (
                <option key={s.time} value={s.time} disabled={!pessoasValidas || Number(s.remaining) < pessoas}>
                  {t('partnerBookings.slot', { time: s.time, n: s.remaining })}
                </option>
              ))}
            </Select>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('partnerBookings.cost')} value={eurosDecimais(custo, lang)} readOnly />
              <Input
                label={t('partnerBookings.salePrice')}
                type="number"
                min="0"
                step="0.01"
                value={salePrice}
                onChange={(e) => { setPrecoEditado(true); setSalePrice(e.target.value); }}
              />
            </div>
          </>
        )}
        {erro && <p role="alert" className="text-xs font-body text-error">{erro}</p>}
      </div>
    </Modal>
  );
  /* Portal: a secao vive dentro do formulario da reserva e o Enter nao pode submete-lo */
  return createPortal(modal, document.body);
}
