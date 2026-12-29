import { useState, useEffect, useRef } from 'react';
import { useT } from '../../i18n';
import Input, { Textarea, Select } from '../ui/Input';
import Button from '../ui/Button';
import FleetSelector from '../fleet/FleetSelector';
import { parseTourMeta } from '../units/UnitForm';
import useUiStore from '../../store/uiStore';
import LocalRecolha from './LocalRecolha';
import useLocaisRecolha, { erroDeRecolha } from '../../hooks/useLocaisRecolha';
import PartnerServicesSection from '../partners/PartnerServicesSection';
import { eurosDecimais, textoRecolha } from '../../pages/reservations/shared';
import { quoteReservation } from '../../services/reservationsService';
import { mensagemErro } from '../../utils/mensagemErro';
import { descontoPorDuracao, precoPrivado, soPrecoPrivado } from '../../utils/precosUnidade';
import {
  opcoesValidas, nomeOpcao, unidadeOpcao, limitarVeiculos, precoEstimado, opcaoMaisBarata,
} from '../../utils/opcoesActividade';

const SOURCES = ['direct', 'booking_com', 'airbnb', 'viator', 'getyourguide', 'manual'];

/* As notas de uma actividade comecam por "Hora: HH:MM" (escrito ao gravar). Ao editar separa-se,
   para nao se acumular outro "Hora:" a cada gravacao. */
function separarHora(notas) {
  const m = /^Hora: (\d{2}:\d{2})(?: \| )?/.exec(notas || '');
  return m ? { hora: m[1], resto: (notas || '').slice(m[0].length) } : { hora: '', resto: notas || '' };
}

function LinhaPreco({ texto, valor }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs font-body text-ocean-700">{texto}</span>
      <span className="font-mono tabular-nums font-medium text-ocean-900">{eurosDecimais(valor)}</span>
    </div>
  );
}

/* `initial`: valores de partida de uma reserva NOVA (ex: unidade e data clicadas no Calendario).
   `reservation`: reserva existente a editar (activa o modo de edicao).
   `error` e `errorCode`: texto e codigo da ultima recusa ao gravar. */
export default function ReservationForm({ reservation, initial, units, operatorType, onSave, onCancel, loading, error, errorCode, onPartnerChanged }) {
  const t = useT();
  const lang = useUiStore((s) => s.lang);
  const langOpcao = lang === 'pt' ? 'pt' : 'en';
  const origem = reservation || initial || null;
  const notasDaReserva = reservation && operatorType === 'activity' ? separarHora(reservation.notes) : null;
  const [fleetId, setFleetId] = useState(reservation?.fleet_id || null);
  const [form, setForm] = useState({
    unit_id:          origem?.unit_id || '',
    customer_name:    origem?.customer_name || '',
    customer_email:   origem?.customer_email || '',
    customer_phone:   origem?.customer_phone || '',
    customer_country: origem?.customer_country || '',
    check_in:         origem?.check_in || '',
    check_out:        origem?.check_out || '',
    guests:           origem?.guests || 1,
    tour_time:        reservation
      ? (reservation.start_time?.slice(0, 5) || notasDaReserva?.hora || '')
      : (origem?.tour_time || '09:00'),
    /* Na edicao, sem hora guardada fica vazio (nunca se inventa as 19:00) */
    start_time:       reservation ? (reservation.start_time?.slice(0, 5) || '') : (origem?.start_time?.slice(0, 5) || '19:00'),
    source:           origem?.source || 'manual',
    notes:            notasDaReserva ? notasDaReserva.resto : (origem?.notes || ''),
    whatsapp_opt_in:  origem?.whatsapp_opt_in === true,
    option_id:        '',
    vehicles:         '',
  });
  const [pricePreview, setPricePreview] = useState(null);
  // Edicao: preco e lugares vem do servidor (as mesmas regras de quem grava)
  const [orcamento, setOrcamento] = useState(null); // { preco } | { erro }
  // Veiculos: a escrever mostra-se o que foi escrito; fora do campo, o valor limitado que se reserva
  const [aEditarVeiculos, setAEditarVeiculos] = useState(false);

  const set = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  /* Horarios com capacidade propria (TourForm's TimeSlotsEditor) -- so
     activo quando a unidade tem meta.time_slots configurado. Sem isso, o
     campo "Hora" continua livre e so cai em notes, tal como sempre foi. */
  const selectedUnit = units.find((u) => u.id === form.unit_id);
  const selectedUnitMeta = operatorType === 'activity' ? parseTourMeta(selectedUnit?.description) : {};
  const unitSlots = Array.isArray(selectedUnitMeta.time_slots) ? selectedUnitMeta.time_slots : [];

  /* Opcoes (variantes) da actividade -- so numa reserva nova (editar nao volta a calcular o
     preco). Sem escolha fica a mais barata, como faz o servidor; todos contam como adultos. */
  const unitOptions = !reservation ? opcoesValidas(selectedUnitMeta) : [];
  const opcaoActual = unitOptions.length > 0
    ? (unitOptions.find((o) => o.id === form.option_id) || opcaoMaisBarata(selectedUnitMeta))
    : null;
  const pessoas = Number(form.guests) || 0;
  const porVeiculo = opcaoActual?.type === 'per_vehicle';
  const veiculosMin = porVeiculo ? limitarVeiculos(opcaoActual.seats, pessoas) : null;
  const veiculos = porVeiculo ? limitarVeiculos(opcaoActual.seats, pessoas, form.vehicles) : null;
  const opcaoTotal = opcaoActual ? precoEstimado(opcaoActual, { adults: pessoas, children: 0, vehicles: veiculos }) : null;
  /* So com preco privado o servidor reserva o grupo todo: a estimativa e a do grupo */
  const privado = operatorType === 'activity' && soPrecoPrivado(selectedUnit, selectedUnitMeta);
  const totalPrivado = privado ? precoPrivado(selectedUnitMeta, pessoas) : null;
  /* Local de recolha, so numa reserva nova de actividade: pede-se com o dia e, havendo horarios, com um
     deles escolhido (a hora com que o formulario abre pode nao ser nenhum) */
  const horaEscolhida = unitSlots.some((s) => s.time === form.tour_time);
  const recolha = useLocaisRecolha({
    unitId: !reservation && operatorType === 'activity' ? form.unit_id : '',
    pedido: form.check_in && (unitSlots.length === 0 || horaEscolhida)
      ? { date: form.check_in, time: horaEscolhida ? form.tour_time : undefined, option: opcaoActual?.id, lang: langOpcao }
      : null,
    pessoas,
    viaturas: veiculos,
  });
  const campoRecolha = useRef(null);
  /* Gravar com a lista ainda a caminho: espera por ela. Depois segue sozinho, salvo se houver locais por
     escolher ou se a lista falhar: ai para no campo ou no aviso. */
  const formulario = useRef(null);
  const [esperaLista, setEsperaLista] = useState(false);
  useEffect(() => {
    if (!esperaLista || recolha.aCarregar) return;
    setEsperaLista(false);
    if (recolha.local || !(recolha.visivel || recolha.falhou)) {
      const f = formulario.current;
      /* Safari 15 e anteriores nao tem requestSubmit, que tambem confirma os campos obrigatorios */
      if (f?.requestSubmit) f.requestSubmit();
      else if (f?.reportValidity()) f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    } else campoRecolha.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esperaLista, recolha.aCarregar]);
  useEffect(() => {
    if (error && erroDeRecolha(errorCode)) recolha.recarregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error, errorCode]);
  const temOpcoesNaEdicao = !!reservation && opcoesValidas(selectedUnitMeta).length > 0;

  useEffect(() => {
    const unit = units.find((u) => u.id === form.unit_id);
    if (!unit || reservation) { setPricePreview(null); return; }

    if (operatorType === 'restaurant') {
      // Mesas nao tem preco por reserva (base_price e sempre 0) -- sem pre-visualizacao.
      setPricePreview(null);
    } else if (operatorType === 'activity') {
      const total = opcaoTotal ?? totalPrivado ?? Number(unit.base_price) * Number(form.guests);
      /* unidades sem preco (ex: as do calendario) nao dao previsao, em vez de "€NaN" */
      if (form.check_in && form.guests && Number.isFinite(total) && !temOpcoesNaEdicao) {
        setPricePreview({ total, tipo: 'activity', semPreco: totalPrivado === 0 });
      } else {
        setPricePreview(null);
      }
    } else {
      if (form.check_in && form.check_out && form.check_out > form.check_in) {
        const dias = Math.ceil(
          (new Date(form.check_out) - new Date(form.check_in)) / (1000 * 60 * 60 * 24)
        );
        const desconto = descontoPorDuracao(parseTourMeta(unit.description), dias);
        const total = Math.round(Number(unit.base_price) * dias * (100 - desconto)) / 100;
        setPricePreview(Number.isFinite(total) ? { total, dias, tipo: 'hotel' } : null);
      } else {
        setPricePreview(null);
      }
    }
  }, [form.unit_id, form.check_in, form.check_out, form.guests, units, operatorType, opcaoTotal, totalPrivado, temOpcoesNaEdicao, reservation]);

  /* Edicao: so quando muda unidade, datas, pessoas ou hora se pergunta ao servidor (sem gravar) */
  const horaEnviada = operatorType === 'restaurant' ? form.start_time : (unitSlots.length > 0 ? form.tour_time : null);
  const pedidoEdicao = reservation ? {
    unit_id: form.unit_id,
    check_in: form.check_in,
    check_out: form.check_out,
    guests: Number(form.guests),
    start_time: horaEnviada,
  } : null;
  const mudouLugar = !!reservation && (
    form.unit_id !== reservation.unit_id
    || form.check_in !== reservation.check_in
    || form.check_out !== reservation.check_out
    || Number(form.guests) !== Number(reservation.guests)
    || (!!horaEnviada && horaEnviada !== (reservation.start_time || '').slice(0, 5))
  );
  const chaveEdicao = mudouLugar ? JSON.stringify(pedidoEdicao) : '';
  useEffect(() => {
    if (!chaveEdicao || !(Number(form.guests) >= 1)) { setOrcamento(null); return undefined; }
    /* espera que se acabe de escrever: antes pedia o preco a cada tecla */
    let activo = true;
    const espera = setTimeout(() => {
      quoteReservation(reservation.id, JSON.parse(chaveEdicao))
        .then((preco) => { if (activo) setOrcamento({ preco }); })
        .catch((err) => { if (activo) setOrcamento({ erro: mensagemErro(err, t) }); });
    }, 400);
    return () => { activo = false; clearTimeout(espera); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveEdicao]);

  function handleSubmit(e) {
    e.preventDefault();
    if (recolha.aCarregar) { setEsperaLista(true); return; }
    if (!recolha.podeGravar) { campoRecolha.current?.focus(); return; }
    // option_id e vehicles do estado so seguem (corrigidos) quando a actividade tem opcoes
    const resto = { ...form };
    delete resto.option_id;
    delete resto.vehicles;
    const escolhaOpcao = opcaoActual
      ? { option_id: opcaoActual.id, ...(porVeiculo ? { vehicles: veiculos } : {}) }
      : {};
    onSave({
      ...resto,
      ...escolhaOpcao,
      ...(recolha.local ? { pickup_point_id: recolha.local.pickup_point_id } : {}),
      guests:   Number(form.guests),
      fleet_id: fleetId || null,
      start_time: operatorType === 'restaurant' ? form.start_time : (unitSlots.length > 0 ? form.tour_time : null),
      notes: operatorType === 'activity' && form.tour_time
        ? `Hora: ${form.tour_time}${form.notes ? ' | ' + form.notes : ''}`
        : form.notes,
    });
  }

  return (
    <form ref={formulario} onSubmit={handleSubmit} className="space-y-4">
      <Select label={operatorType === 'activity' ? t('reservations.form.tourActivity') : t('reservations.unit')} value={form.unit_id} onChange={(e) => setForm((f) => ({ ...f, unit_id: e.target.value, option_id: '', vehicles: '' }))} required>
        <option value="">{t('reservations.form.selectUnit')}</option>
        {units.map((u) => (
          <option key={u.id} value={u.id}>{u.name}</option>
        ))}
      </Select>

      {operatorType === 'activity' ? (
        <div className="grid grid-cols-2 gap-3">
          <Input
            label={t('reservations.form.tourDate')}
            type="date"
            value={form.check_in}
            onChange={e => setForm(f => ({ ...f, check_in: e.target.value, check_out: e.target.value }))}
            required
          />
          {unitSlots.length > 0 ? (
            <Select label={t('reservations.form.timeSlot')} value={form.tour_time} onChange={set('tour_time')} required={!reservation}>
              <option value="">{t('reservations.form.selectSlot')}</option>
              {unitSlots.map((s) => (
                /* com saidas os lugares sao os da saida de cada dia, nao os do horario */
                <option key={s.time} value={s.time}>
                  {selectedUnit.uses_departures ? s.time : t('reservations.form.slot', { time: s.time, n: s.capacity })}
                </option>
              ))}
            </Select>
          ) : (
            <Input label={t('reservations.time')} type="time" value={form.tour_time} onChange={set('tour_time')} />
          )}
        </div>
      ) : operatorType === 'restaurant' ? (
        <div className="grid grid-cols-2 gap-3">
          <Input
            label={t('reservations.form.bookingDate')}
            type="date"
            value={form.check_in}
            onChange={e => setForm(f => ({ ...f, check_in: e.target.value, check_out: e.target.value }))}
            required
          />
          <Input label={t('reservations.time')} type="time" value={form.start_time} onChange={set('start_time')} required={!reservation} />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('reservations.checkIn')} type="date" value={form.check_in} onChange={set('check_in')} required />
          <Input label={t('reservations.checkOut')} type="date" value={form.check_out} onChange={set('check_out')} min={form.check_in || undefined} required />
        </div>
      )}

      {unitOptions.length > 0 && (
        <div className={porVeiculo ? 'grid grid-cols-2 gap-3' : ''}>
          <Select label={t('opcoesActividade.option')} value={opcaoActual.id} onChange={(e) => setForm((f) => ({ ...f, option_id: e.target.value, vehicles: '' }))}>
            {unitOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {`${nomeOpcao(o, langOpcao)} · €${o.price} ${unidadeOpcao(o, langOpcao)}`}
              </option>
            ))}
          </Select>
          {porVeiculo && (
            <Input
              label={t('opcoesActividade.vehicles')}
              type="number"
              min={veiculosMin}
              max={Math.max(veiculosMin, pessoas)}
              value={aEditarVeiculos ? form.vehicles : veiculos}
              onChange={set('vehicles')}
              onFocus={() => { setAEditarVeiculos(true); setForm((f) => ({ ...f, vehicles: String(veiculos) })); }}
              onBlur={() => { setAEditarVeiculos(false); setForm((f) => ({ ...f, vehicles: String(veiculos) })); }}
              hint={t('opcoesActividade.vehiclesHint', { min: veiculosMin, max: Math.max(veiculosMin, pessoas) })}
            />
          )}
        </div>
      )}

      <LocalRecolha
        ref={campoRecolha} recolha={recolha} pessoas={pessoas}
        data={form.check_in} hora={horaEscolhida ? form.tour_time : undefined}
      />

      {reservation?.pickup_name && (
        <div className="text-sm font-body text-n-700 space-y-1">
          <p className="text-[13px] font-semibold">{t('pickupPlace.label')}</p>
          <p>{textoRecolha(reservation)}</p>
          {orcamento?.preco?.pickup_removido && (
            <p role="alert" className="text-xs px-3 py-2 rounded-[14px] bg-[var(--warning-light)] text-[var(--warning)]">{t('pickupPlace.removed')}</p>
          )}
        </div>
      )}

      <FleetSelector
        unitId={form.unit_id}
        date={form.check_in}
        value={fleetId}
        onChange={setFleetId}
        onLoad={() => setFleetId(reservation?.fleet_id || null)}
      />

      {orcamento?.preco && (
        <div className="bg-ocean-50 border border-ocean-100 rounded-[14px] px-3 py-2 text-xs font-body text-ocean-700" role="status">
          {orcamento.preco.recalculado
            ? t('reservations.form.newPrice', { de: eurosDecimais(orcamento.preco.anterior), para: eurosDecimais(orcamento.preco.novo) })
            : t('reservations.form.priceKept', {
              valor: eurosDecimais(orcamento.preco.anterior),
              motivo: t(`reservations.form.priceKeptReason.${orcamento.preco.motivo || 'none'}`),
            })}
        </div>
      )}
      {orcamento?.erro && (
        <p className="text-xs font-body px-3 py-2 rounded-[14px] bg-[var(--warning-light)] text-[var(--warning)]" role="alert">{orcamento.erro}</p>
      )}

      {pricePreview?.semPreco && (
        <p className="text-xs font-body px-3 py-2 rounded-[14px] bg-[var(--warning-light)] text-[var(--warning)]">{t('errors.code.NO_PRICE_FOR_GROUP')}</p>
      )}
      {pricePreview && !pricePreview.semPreco && (
        <div className="bg-ocean-50 border border-ocean-100 rounded-[14px] px-3 py-2 space-y-1">
          <LinhaPreco
            texto={pricePreview.tipo === 'activity'
              ? `${t('reservations.form.people', { n: form.guests })}${porVeiculo ? ` · ${t('opcoesActividade.vehiclesCount', { n: veiculos })}` : ''}`
              : t('reservations.form.nights', { n: pricePreview.dias })}
            valor={pricePreview.total}
          />
          {recolha.local && (
            <>
              <LinhaPreco texto={`${t('pickupPlace.label')}: ${recolha.local.name}`} valor={recolha.total} />
              <LinhaPreco texto={t('pickupPlace.estimatedTotal')} valor={pricePreview.total + recolha.total} />
            </>
          )}
        </div>
      )}

      <Input label={t('reservations.customer')} value={form.customer_name} onChange={set('customer_name')} required placeholder={t('reservations.form.customerName')} />

      <div className="grid grid-cols-2 gap-3">
        <Input label={t('auth.email')} type="email" value={form.customer_email} onChange={set('customer_email')} required placeholder={t('reservations.form.emailPlaceholder')} />
        <Input label={t('customers.phone')} type="tel" value={form.customer_phone} onChange={set('customer_phone')} placeholder="+238 900 0000" />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Input label={t('customers.nationality')} value={form.customer_country} onChange={set('customer_country')} placeholder="PT, DE, GB..." hint={t('reservations.form.isoHint')} />
        <Input label={t('reservations.guests')} type="number" value={form.guests} onChange={(e) => setForm((f) => ({ ...f, guests: e.target.value, vehicles: '' }))} min="1" />
      </div>

      {/* Consentimento: so marcar se o cliente aceitou. Sem isto, as mensagens por WhatsApp abrem no telemovel (wa.me),
            nunca saem sozinhas pela Cloud API. */}
      {!reservation && (
        <label className="flex items-start gap-2 text-sm font-body text-n-700 cursor-pointer">
          <input
            type="checkbox" className="mt-0.5 h-4 w-4 rounded border-n-300 text-ocean-700 focus:ring-ocean-300"
            checked={form.whatsapp_opt_in}
            onChange={(e) => setForm((f) => ({ ...f, whatsapp_opt_in: e.target.checked }))}
          />
          <span>{t('reservations.form.optIn')}</span>
        </label>
      )}

      <Select label={t('reservations.form.source')} value={form.source} onChange={set('source')}>
        {SOURCES.map((s) => (
          <option key={s} value={s}>{t(`reservations.source.${s}`)}</option>
        ))}
      </Select>

      <Textarea label={t('reservations.internalNotes')} value={form.notes} onChange={set('notes')} rows={2} placeholder={t('reservations.form.internalPlaceholder')} />

      {reservation?.id && <PartnerServicesSection reservation={reservation} onChanged={onPartnerChanged} />}

      {error && (
        <p role="alert" className="text-sm font-body px-3 py-2 rounded-[14px] bg-[var(--error-light)] text-[var(--error)]">{error}</p>
      )}

      <div className="flex gap-3 pt-2">
        <Button type="button" variant="secondary" onClick={onCancel} className="flex-1">{t('common.cancel')}</Button>
        <Button type="submit" loading={loading || esperaLista} className="flex-1">
          {reservation ? t('common.save') : t('reservations.new')}
        </Button>
      </div>
    </form>
  );
}
