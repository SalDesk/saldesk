import { useEffect, useState } from 'react';
import Input, { Select } from '../ui/Input';
import Button from '../ui/Button';
import { SectionLabel, CAIXA_SECAO } from '../units/forms/editors';
import { useT } from '../../i18n';
import { mensagemErro } from '../../utils/mensagemErro';
import { getPartnerOffer, savePartnerOffer } from '../../services/partnerBookingsService';

/* Valores por omissao quando o passeio ainda nao tem oferta */
const OFERTA_VAZIA = { active: true, partner_price: '', price_basis: 'per_person', cancel_hours: '24' };

/* Partilhar com parceiros: grava a sua propria oferta, sem mexer no payload do formulario do passeio */
export default function PartnerOfferSection({ unit }) {
  const t = useT();
  const unitId = unit?.id;
  const [form, setForm] = useState(OFERTA_VAZIA);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState('');
  const [guardado, setGuardado] = useState(false);

  /* Carrega a oferta existente (se houver) */
  useEffect(() => {
    if (!unitId) return undefined;
    let cancelado = false;
    getPartnerOffer(unitId)
      .then((oferta) => {
        if (cancelado || !oferta) return;
        setForm({
          active: oferta.active !== false,
          partner_price: oferta.partner_price ?? '',
          price_basis: oferta.price_basis || 'per_person',
          cancel_hours: String(oferta.cancel_hours ?? 24),
        });
      })
      .catch((err) => { if (!cancelado) setErro(mensagemErro(err, t, t('partnerOffer.loadError'))); });
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitId]);

  const set = (campo) => (e) => {
    setGuardado(false);
    setForm((f) => ({ ...f, [campo]: e.target.value }));
  };

  async function guardar() {
    setErro('');
    setGuardado(false);
    /* Validacao local: vazio nao vale zero; prazo inteiro de 0 a 720 */
    const textoPreco = String(form.partner_price).trim();
    const textoPrazo = String(form.cancel_hours).trim();
    const preco = Number(textoPreco);
    const prazo = Number(textoPrazo);
    if (!textoPreco || !Number.isFinite(preco) || preco < 0
      || !textoPrazo || !Number.isInteger(prazo) || prazo < 0 || prazo > 720) {
      setErro(t('partnerOffer.invalid'));
      return;
    }
    setAGuardar(true);
    try {
      await savePartnerOffer(unitId, {
        active: form.active,
        partner_price: preco,
        price_basis: form.price_basis,
        cancel_hours: prazo,
      });
      setGuardado(true);
    } catch (err) {
      setErro(mensagemErro(err, t, t('partnerOffer.saveError')));
    } finally {
      setAGuardar(false);
    }
  }

  return (
    <div className={CAIXA_SECAO}>
      <SectionLabel>{t('partnerOffer.title')}</SectionLabel>
      {!unitId ? (
        <p className="text-xs text-n-500">{t('partnerOffer.needsSave')}</p>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-n-500">{t('partnerOffer.helper')}</p>
          <label className="flex items-center gap-2 min-h-11 text-sm text-n-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => { setGuardado(false); setForm((f) => ({ ...f, active: e.target.checked })); }}
              className="h-4 w-4 accent-ocean-700"
            />
            {t('partnerOffer.active')}
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label={t('partnerOffer.price')}
              type="number"
              min="0"
              step="0.01"
              value={form.partner_price}
              onChange={set('partner_price')}
              placeholder="0.00"
            />
            <Select label={t('partnerOffer.basis')} value={form.price_basis} onChange={set('price_basis')}>
              <option value="per_person">{t('partnerOffer.perPerson')}</option>
              <option value="per_booking">{t('partnerOffer.perBooking')}</option>
            </Select>
            <Input
              label={t('partnerOffer.cancelHours')}
              type="number"
              min="0"
              step="1"
              value={form.cancel_hours}
              onChange={set('cancel_hours')}
            />
          </div>
          {erro && <p role="alert" className="text-xs text-error">{erro}</p>}
          {guardado && <p role="status" className="text-xs text-ocean-700">{t('partnerOffer.saved')}</p>}
          <Button type="button" size="sm" onClick={guardar} loading={aGuardar}>
            {t('partnerOffer.save')}
          </Button>
        </div>
      )}
    </div>
  );
}
