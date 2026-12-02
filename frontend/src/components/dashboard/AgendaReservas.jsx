import { useState } from 'react';
import { useT } from '../../i18n';
import { ordenarAgenda } from '../../pages/dashboard/agendaLogic';
import { pessoasDe } from '../../pages/dashboard/agendaTipos';
import { parseVehicleMeta } from '../../pages/dashboard/shared';
import { reservaDoEvento } from '../../pages/dashboard/estadiasLogic';
import { eurosDecimais } from '../../pages/reservations/shared';
import { formatarData, useLingua } from '../../utils/formatoLingua';
import { nomeDoPais } from './QuemSaoClientes';
import ReservationDetailModal from '../reservations/ReservationDetailModal';

/* Estado da reserva -> chave de dashboard.status.* (as mesmas etiquetas da vista antiga do hotel) */
const STATUS_KEY = {
  pending: 'pending', confirmed: 'confirmed',
  checked_in: 'active', checked_out: 'completed', cancelled: 'cancelled',
};

const TONS = {
  alerta: { ponto: 'bg-red-600', halo: 'ring-red-100', pilula: 'bg-red-50 text-red-700' },
  chegada: { ponto: 'bg-ocean-500', halo: 'ring-ocean-100', pilula: 'bg-ocean-100 text-ocean-800' },
  partida: { ponto: 'bg-sand-500', halo: 'ring-sand-100', pilula: 'bg-sand-100 text-n-800' },
};

/* Rent-a-car: levantamento usa o tom de chegada, devolucao o de partida */
const TIPOS_RENTACAR = {
  levantamento: { tom: TONS.chegada, chave: 'pillPickup' },
  devolucao: { tom: TONS.partida, chave: 'pillReturn' },
};

/* Noites entre a entrada e a saida, no minimo 1 */
function noitesDe(reserva) {
  const a = new Date(`${reserva.check_in}T00:00:00Z`).getTime();
  const b = new Date(`${reserva.check_out}T00:00:00Z`).getTime();
  const n = Math.round((b - a) / 86400000);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/* Tom e texto da pilula: "por confirmar" (reserva pendente) sobrepoe-se a chegada/partida */
function visualDe(evento, reserva) {
  if (reserva?.status === 'pending') return { tom: TONS.alerta, chave: 'pillToConfirm' };
  if (TIPOS_RENTACAR[evento.tipo]) return TIPOS_RENTACAR[evento.tipo];
  if (evento.tipo === 'partida') return { tom: TONS.partida, chave: 'pillDeparture' };
  return { tom: TONS.chegada, chave: 'pillArrival' };
}

/* Viatura: "<marca> <modelo> · <matricula>" sem as partes em falta; sem meta, o nome da unidade */
function viaturaDe(unidade) {
  const m = parseVehicleMeta(unidade);
  const nome = [m.brand, m.model].filter(Boolean).join(' ');
  return [nome, m.plate].filter(Boolean).join(' · ') || unidade?.name || '—';
}

/* Linhas do detalhe do hotel (as do meio, entre o hospede e o estado) */
function linhasHotel(r, unidade, t, lang) {
  return [
    [t('dashboard.reservasAgenda.room'), unidade?.name || '—'],
    [t('dashboard.reservasAgenda.checkIn'), formatarData(r.check_in, { day: '2-digit', month: 'short' }, lang)],
    [t('dashboard.reservasAgenda.checkOut'), formatarData(r.check_out, { day: '2-digit', month: 'short' }, lang)],
    [t('dashboard.reservasAgenda.nights'), String(noitesDe(r))],
    [t('dashboard.reservasAgenda.people'), String(pessoasDe(r))],
  ];
}

/* Linhas do detalhe do aluguer: viatura, datas, dias e motorista (so quando incluido); sem pessoas */
function linhasRentacar(r, unidade, t, lang) {
  return [
    [t('dashboard.reservasAgenda.vehicle'), viaturaDe(unidade)],
    [t('dashboard.reservasAgenda.pickup'), formatarData(r.check_in, { day: '2-digit', month: 'short' }, lang)],
    [t('dashboard.reservasAgenda.return'), formatarData(r.check_out, { day: '2-digit', month: 'short' }, lang)],
    [t('dashboard.reservasAgenda.days'), String(noitesDe(r))],
    r.driver_included ? [t('dashboard.reservasAgenda.chauffeur'), t('dashboard.reservasAgenda.yes')] : null,
  ];
}

/* Agenda do dia do hotel: chegadas e partidas (esquerda) e detalhe da reserva escolhida (direita;
   no telemovel fica por baixo da lista). Eventos ja normalizados por eventosHotel.
   erro: texto de erro que substitui a lista e o vazio. tipo: 'hotel' ou 'rentacar'. */
export default function AgendaReservas({ eventos, reservas, unidades, tipo = 'hotel', vazio, erro = null }) {
  const t = useT();
  const lang = useLingua();
  const lista = Array.isArray(eventos) ? eventos : [];
  const { semHora, comHora } = ordenarAgenda(lista);
  const ordenados = [...comHora, ...semHora];
  const [escolhidoId, setEscolhidoId] = useState(null);
  const [abertaId, setAbertaId] = useState(null);

  const escolhido = ordenados.find((e) => e.id === escolhidoId) || ordenados[0];
  const rentacar = tipo === 'rentacar';
  const chegadas = lista.filter((e) => e.tipo === (rentacar ? 'levantamento' : 'chegada')).length;
  const partidas = lista.filter((e) => e.tipo === (rentacar ? 'devolucao' : 'partida')).length;
  const reservaDe = (e) => reservaDoEvento(e, reservas);

  let painel = null;
  if (escolhido) {
    const r = reservaDe(escolhido);
    const unidade = r ? (Array.isArray(unidades) ? unidades : []).find((u) => u.id === r.unit_id) : null;
    const porReceber = r ? Math.max(0, (Number(r.total_price) || 0) - (Number(r.amount_paid) || 0)) : 0;
    const dados = r ? [
      [t(`dashboard.reservasAgenda.${rentacar ? 'customer' : 'guest'}`), r.customer_name || '—'],
      r.customer_country ? [t('dashboard.reservasAgenda.country'), nomeDoPais(r.customer_country, lang)] : null,
      ...(rentacar ? linhasRentacar(r, unidade, t, lang) : linhasHotel(r, unidade, t, lang)),
      [t('dashboard.reservasAgenda.status'), STATUS_KEY[r.status] ? t(`dashboard.status.${STATUS_KEY[r.status]}`) : r.status],
      [t('dashboard.reservasAgenda.toReceive'), eurosDecimais(porReceber), true],
    ].filter(Boolean) : [];
    painel = (
      <aside aria-label={t('dashboard.reservasAgenda.detail')} className="bg-ocean-50/60 border border-ocean-100 rounded-xl p-4 lg:p-5 flex flex-col gap-3.5 min-w-0">
        <div className="flex flex-col gap-1">
          {escolhido.inicio && <span className="font-mono text-[13px] text-ocean-600">{escolhido.inicio}</span>}
          <span className="font-display font-bold text-lg lg:text-xl text-ocean-900 leading-tight">{escolhido.titulo}</span>
          {!r && escolhido.detalhe && <span className="font-body text-[13px] text-n-600">{escolhido.detalhe}</span>}
        </div>

        {r && (
          <>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm font-body">
              {dados.map(([rotulo, valor, mono]) => (
                <div key={rotulo} className="contents">
                  <dt className="text-n-600">{rotulo}</dt>
                  <dd className={mono ? 'font-mono tabular-nums text-n-900' : 'font-semibold text-n-900 tabular-nums'}>{valor}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setAbertaId(r.id)}
                className="inline-flex items-center min-h-[44px] px-4 rounded-full bg-ocean-900 text-white text-sm font-body font-semibold hover:bg-ocean-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500 focus-visible:ring-offset-2"
              >
                {t('dashboard.reservasAgenda.open')}
              </button>
            </div>
          </>
        )}
      </aside>
    );
  }

  return (
    <section data-tipo={tipo} className="bg-white border border-n-200 rounded-2xl p-4 lg:p-[22px] flex flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="font-display font-semibold text-base lg:text-lg text-ocean-900">{t('dashboard.agenda.title')}</h2>
        {!erro && ordenados.length > 0 && (
          <span className="text-[13px] font-body text-n-600 tabular-nums">
            {t(rentacar ? 'dashboard.agenda.summaryRentacar' : 'dashboard.agenda.summaryHotel', { a: chegadas, d: partidas })}
          </span>
        )}
      </header>

      {erro ? (
        <p className="text-sm font-body text-n-600 py-4">{erro}</p>
      ) : ordenados.length === 0 ? vazio : (
        <>
          <p className="text-[13px] font-body text-n-600">{t('dashboard.reservasAgenda.hint')}</p>
          <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4 items-start">
            <ul className="flex flex-col gap-0.5 min-w-0">
              {ordenados.map((e) => {
                const visual = visualDe(e, reservaDe(e));
                const ativo = escolhido?.id === e.id;
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => setEscolhidoId(e.id)}
                      className={[
                        'w-full min-h-11 text-left grid grid-cols-[52px_12px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-3 rounded-xl transition-colors',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500',
                        ativo ? 'bg-ocean-50' : 'bg-transparent hover:bg-n-50',
                      ].join(' ')}
                    >
                      <span className="font-mono text-[15px] font-medium text-ocean-900 tabular-nums">{e.inicio || '—'}</span>
                      <span aria-hidden="true" className={`w-3 h-3 rounded-full ring-4 ${visual.tom.ponto} ${visual.tom.halo}`} />
                      <span className="flex flex-col gap-0.5 min-w-0">
                        <span className="font-body text-[15px] font-semibold text-n-900 truncate">{e.titulo}</span>
                        <span className="font-body text-[13px] text-n-600 truncate">{e.detalhe}</span>
                      </span>
                      <span className={`text-xs font-body font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${visual.tom.pilula}`}>
                        {t(`dashboard.reservasAgenda.${visual.chave}`)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {painel}
          </div>
        </>
      )}

      <ReservationDetailModal reservationId={abertaId} open={abertaId != null} onClose={() => setAbertaId(null)} />
    </section>
  );
}
