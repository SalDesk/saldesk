import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, X as XIcon, BedDouble, Sparkles } from 'lucide-react';
import { listUnits } from '../../services/unitsService';
import { listReservations } from '../../services/reservationsService';
import { estadiaEm } from '../../services/reservationRanges';
import { useT } from '../../i18n';
import AttentionPanel from '../../components/dashboard/AttentionPanel';
import AgendaReservas from '../../components/dashboard/AgendaReservas';
import MareNoites from '../../components/dashboard/MareNoites';
import OcupacaoUnidades from '../../components/dashboard/OcupacaoUnidades';
import TilesTendencia from '../../components/dashboard/TilesTendencia';
import Badge from '../../components/ui/Badge';
import EmptyState from '../../components/ui/EmptyState';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import { eurosInteiros } from '../reservations/shared';
import { TODAY, uniaoPorId, HotelMap } from './shared';
import { buildAttentionItems, unpaidReservations } from './dashboardLogic';
import { porReceber } from './agendaLogic';
import { eventosHotel } from './agendaTipos';
import { listaPossivelmenteCortada } from './resumoLogic';
import { somarDias, variacaoSemana } from './mareLogic';
import {
  unidadesAtivas, curvaOcupacao, contagemPorDia, serieOcupacaoPct, mapaUnidades,
} from './estadiasLogic';

/* Os proximos 14 dias: o mapa largo usa os 14, o compacto os 7 primeiros */
const DIAS_MAPA = 14;
const DIAS_COMPACTO = 7;

/* Lista vazia partilhada: as listas que falharam (null) lem-se como vazias nos calculos, mas o ecra diz que falharam */
const VAZIA = [];

function proximosDias(n) {
  /* Data local do dispositivo, nao UTC: o primeiro dia tem de bater certo com TODAY */
  return Array.from({ length: n }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    return d.toLocaleDateString('en-CA');
  });
}

/* ─── Hotel dashboard ───────────────────────────────────────── */

const STATUS_BADGE_MAP_H = {
  pending: 'pending', confirmed: 'confirmed',
  checked_in: 'info', checked_out: 'default', cancelled: 'cancelled',
};
const STATUS_KEY_H = {
  pending: 'pending', confirmed: 'confirmed',
  checked_in: 'active', checked_out: 'completed', cancelled: 'cancelled',
};

export default function HotelDashboard() {
  const t        = useT();
  const navigate = useNavigate();
  const dias14   = useMemo(() => proximosDias(DIAS_MAPA), []);
  const dias7    = useMemo(() => dias14.slice(0, DIAS_COMPACTO), [dias14]);

  /* null = o pedido falhou (nao e o mesmo que "nao ha nada"): o ecra mostra o erro em vez de zeros */
  const [units,     setUnits]     = useState([]);
  const [todayRes,  setTodayRes]  = useState([]);
  const [checkedIn, setCheckedIn] = useState([]);
  /* janela de 13 dias antes a 14 depois (null = falhou) */
  const [janela,    setJanela]    = useState([]);
  const [unpaidRes, setUnpaidRes] = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [selected,  setSelected]  = useState(null);

  useEffect(() => {
    /* Cada chamada falha para o seu valor: uma falha nao apaga as outras, e null diz ao ecra que falhou */
    Promise.all([
      listUnits().catch(() => null),
      listReservations(estadiaEm(TODAY)).catch(() => null),
      /* Quem ja fez check-in e passou a data de saida nao sobrepoe hoje, mas continua a ocupar */
      listReservations({ status: 'checked_in' }).catch(() => null),
      /* Uma so janela: 13 dias antes de hoje (tendencia e semana passada) ate 14 depois (mare e mapa) */
      listReservations(estadiaEm(somarDias(TODAY, -13), somarDias(TODAY, 14))).catch(() => null),
      /* Pagamentos por regularizar de QUALQUER mes */
      listReservations({ payment_status: 'pending,partial' }).catch(() => []),
    ])
      .then(([u, tRes, ciRes, jRes, uRes]) => {
        setUnits(Array.isArray(u) ? u : null);
        setTodayRes(Array.isArray(tRes) ? tRes : null);
        setCheckedIn(Array.isArray(ciRes) ? ciRes : null);
        setJanela(Array.isArray(jRes) ? jRes : null);
        setUnpaidRes(Array.isArray(uRes) ? uRes : []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const unidadesFalhou = units === null;
  const hojeFalhou = todayRes === null;
  const janelaFalhou = janela === null;
  const unitsL = units || VAZIA;
  /* Janela possivelmente cortada pelo limite de linhas: vale como falha para tendencia e variacao */
  const janelaCortada = !janelaFalhou && listaPossivelmenteCortada(janela);
  const hojeCortada = listaPossivelmenteCortada(todayRes);
  const janelaUtil = !janelaFalhou && !janelaCortada;

  /* Reservas de hoje e hospedes instalados (sem repetir) */
  const hojeL = useMemo(() => uniaoPorId(todayRes || VAZIA, checkedIn || VAZIA), [todayRes, checkedIn]);
  /* Todas as reservas conhecidas, sem repetir: base da mare, do mapa e das series */
  const todas = useMemo(() => uniaoPorId(hojeL, janela || VAZIA), [hojeL, janela]);

  /* Agenda: partidas as 11:00 e chegadas as 14:00 (agendaTipos.js) */
  const eventos = useMemo(
    () => eventosHotel({ reservas: hojeL, unidades: unitsL, hoje: TODAY, t }),
    [hojeL, unitsL, t],
  );

  const alertas = useMemo(() => ({
    manutencao:      unitsL.filter(u => u.status === 'maintenance'),
    semConfirmacao:  hojeL.filter(r => r.check_in === TODAY && r.status === 'pending'),
    limpeza:         unitsL.filter(u => u.status === 'cleaning').length,
  }), [unitsL, hojeL]);

  const roomRes = useMemo(() => {
    if (!selected) return null;
    return hojeL.find(r =>
      r.unit_id === selected.id && ['checked_in', 'confirmed', 'pending'].includes(r.status)
    ) || null;
  }, [selected, hojeL]);

  const porPagar = useMemo(() => unpaidReservations(unpaidRes, TODAY), [unpaidRes]);

  /* Itens do painel "Requer atencao" (manutencao, por confirmar, limpezas, por pagar) */
  const attentionItems = useMemo(() => buildAttentionItems({
    maintenance: alertas.manutencao,
    unconfirmed: alertas.semConfirmacao,
    cleaning:    alertas.limpeza,
    unpaid:      porPagar,
  }, t), [alertas, porPagar, t]);

  /* Mare das noites e mapas de quartos (uma so fonte: as reservas conhecidas) */
  const curva = useMemo(() => curvaOcupacao(todas, unitsL, TODAY), [todas, unitsL]);
  const mapa14 = useMemo(() => mapaUnidades(todas, unitsL, dias14, TODAY), [todas, unitsL, dias14]);
  const mapa7 = useMemo(() => mapaUnidades(todas, unitsL, dias7, TODAY), [todas, unitsL, dias7]);

  /* Numeros de hoje e tendencia: 14 dias terminados hoje; o ultimo e hoje, o indice 6 a semana passada,
     a tendencia os ultimos 7. Sem janela util so se mostra o valor de hoje (nada de tendencia inventada).
     contagemPorDia nao salta quartos inativos: filtra-se aqui para os cartoes baterem certo com a mare */
  const numeros = useMemo(() => {
    const ativos = new Set(unidadesAtivas(unitsL).map((u) => u.id));
    const base = (janelaUtil ? todas : hojeL).filter((r) => ativos.has(r.unit_id));
    const n = janelaUtil ? 14 : 1;
    const medida = (serie) => ({
      hoje: serie[n - 1],
      semanaPassada: janelaUtil ? serie[6] : null,
      serie: janelaUtil ? serie.slice(7) : null,
    });
    return {
      chegadas: medida(contagemPorDia(base, TODAY, n, 'check_in')),
      partidas: medida(contagemPorDia(base, TODAY, n, 'check_out')),
      ocupacao: medida(serieOcupacaoPct(base, unitsL, TODAY, n, TODAY)),
    };
  }, [unitsL, todas, hojeL, janelaUtil]);

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size={32} /></div>;

  const chegadasPendentes = hojeL.filter((r) => r.check_in === TODAY && r.status === 'pending').length;
  const aindaNoHotel = hojeL.filter((r) => r.check_out === TODAY && r.status === 'checked_in').length;

  /* Delta: subida boa, descida a pedir atencao, sem variacao neutro */
  const tomDe = (delta) => {
    if (!delta) return null;
    if (delta.startsWith('+')) return 'bom';
    if (delta.startsWith('-')) return 'aviso';
    return null;
  };
  const tileDe = (id, label, medida, delta, nota, formatar = String) => {
    /* reservas de hoje ou quartos falhados: um travessao, sem variacao nem tendencia (zero seria uma mentira) */
    if (hojeFalhou || unidadesFalhou) {
      return { id, label, value: '—', delta: null, deltaTom: null, deltaTitulo: null, nota: null, serie: null, serieRotulo: null };
    }
    return {
      id,
      label,
      value: formatar(medida.hoje),
      delta,
      deltaTom: tomDe(delta),
      deltaTitulo: delta ? t('dashboard.mare.vsLastWeek') : null,
      /* lista de hoje possivelmente cortada: os numeros podem estar por baixo */
      nota: hojeCortada ? t('dashboard.mare.truncated.today') : nota,
      serie: medida.serie,
      serieRotulo: medida.serie ? t('dashboard.mare.sparkline', { label, values: medida.serie.map((v) => formatar(v)).join(', ') }) : null,
    };
  };

  /* Mensagens de erro: a causa mais provavel primeiro */
  const erroHoje = hojeFalhou ? t('dashboard.mare.errors.today') : (unidadesFalhou ? t('dashboard.mare.errors.units') : null);
  const erroDias = unidadesFalhou ? t('dashboard.mare.errors.units') : (janelaFalhou ? t('dashboard.mare.errors.days') : null);

  const deltaPp = variacaoSemana(numeros.ocupacao.hoje, numeros.ocupacao.semanaPassada);
  const tiles = [
    tileDe(
      'chegadas', t('dashboard.mare.hotel.tiles.arrivals'), numeros.chegadas,
      variacaoSemana(numeros.chegadas.hoje, numeros.chegadas.semanaPassada),
      chegadasPendentes > 0
        ? t('dashboard.mare.hotel.notes.arrivalsPending', { n: chegadasPendentes })
        : t('dashboard.mare.hotel.notes.arrivalsAllConfirmed'),
    ),
    tileDe(
      'partidas', t('dashboard.mare.hotel.tiles.departures'), numeros.partidas,
      variacaoSemana(numeros.partidas.hoje, numeros.partidas.semanaPassada),
      t('dashboard.mare.hotel.notes.departuresStillIn', { n: aindaNoHotel }),
    ),
    tileDe(
      'ocupacao', t('dashboard.mare.hotel.tiles.occupancy'), numeros.ocupacao,
      deltaPp ? t('dashboard.mare.hotel.pp', { d: deltaPp }) : null,
      t('dashboard.mare.hotel.notes.occupancyRooms', { n: curva.hoje.ocupadas, total: curva.capacidade }),
      (v) => `${v}%`,
    ),
    {
      id: 'receber',
      label: t('dashboard.tiles.toReceive'),
      value: eurosInteiros(porReceber(porPagar)),
      delta: porPagar.length > 0 ? String(porPagar.length) : null,
      deltaTom: 'aviso',
      nota: t('dashboard.mare.notes.toReceive', { n: porPagar.length }),
      serie: null,
    },
  ];

  return (
    <div className="space-y-4">
      <TilesTendencia tiles={tiles} />

      <MareNoites curva={curva} tipo="hotel" erro={erroDias} cortada={janelaCortada} />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] gap-4 items-start">
        <AgendaReservas
          eventos={eventos}
          reservas={hojeL}
          unidades={unitsL}
          tipo="hotel"
          erro={erroHoje}
          vazio={<EmptyState icon={BedDouble} title={t('dashboard.agenda.empty')} />}
        />
        <AttentionPanel items={attentionItems} />
      </div>

      {/* Mapa de 14 dias no ecra largo; no telemovel, os proximos 7 dias */}
      <div className="hidden md:block">
        <OcupacaoUnidades mapa={mapa14} dias={dias14} tipo="hotel" erro={erroDias} cortada={janelaCortada} />
      </div>
      <div className="md:hidden">
        <OcupacaoUnidades compacto mapa={mapa7} dias={dias7} tipo="hotel" erro={erroDias} cortada={janelaCortada} />
      </div>

      {/* Mapa de quartos */}
      <section className="bg-white border border-n-200 rounded-md">
        <header className="flex items-center gap-2 px-4 py-3 border-b border-n-200">
          <BedDouble size={14} strokeWidth={1.75} className="text-n-500" aria-hidden="true" />
          <h2 className="font-display font-semibold text-sm text-n-900">{t('dashboard.hotel.roomMap')}</h2>
          <button
            type="button"
            onClick={() => navigate('/housekeeping')}
            className="ml-auto text-xs font-body text-ocean-700 hover:underline flex items-center gap-1"
          >
            <Sparkles size={11} strokeWidth={1.75} aria-hidden="true" />
            {t('dashboard.hotel.housekeeping')}
          </button>
        </header>
        <div className="p-4">
          <HotelMap units={unitsL} todayRes={hojeL} onSelect={setSelected} />
        </div>
      </section>

      {/* Room detail overlay */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
          onClick={e => { if (e.target === e.currentTarget) setSelected(null); }}
        >
          <div className="bg-white rounded-xl border border-n-200 shadow-2xl p-6 w-full max-w-sm">
            <div className="flex items-start justify-between mb-4">
              <div>
                <h3 className="font-display font-bold text-base text-n-900">{selected.name}</h3>
                <p className="text-xs font-body text-n-500 mt-0.5">
                  {selected.unit_type || '—'}
                  {(() => { try { const m = JSON.parse(selected.description || '{}'); return m.floor ? ` · ${t('dashboard.hotel.floor', { n: m.floor })}` : ''; } catch { return ''; } })()}
                </p>
              </div>
              <button onClick={() => setSelected(null)} className="p-1 text-n-400 hover:text-n-700 rounded">
                <XIcon size={16} strokeWidth={1.75} />
              </button>
            </div>

            {roomRes ? (
              <div className="bg-n-50 rounded-md p-3 mb-4 space-y-1">
                <p className="text-sm font-display font-semibold text-n-900">{roomRes.customer_name || '—'}</p>
                <p className="text-xs font-body text-n-500">
                  {t('dashboard.hotel.checkIn')}: {roomRes.check_in} · {t('dashboard.hotel.checkOut')}: {roomRes.check_out}
                </p>
                <p className="text-xs font-body text-n-500">{roomRes.guests || 1} {t('dashboard.common.guestsSuffix')}</p>
                <div className="pt-1">
                  <Badge variant={STATUS_BADGE_MAP_H[roomRes.status] || 'default'}>
                    {STATUS_KEY_H[roomRes.status] ? t(`dashboard.status.${STATUS_KEY_H[roomRes.status]}`) : roomRes.status}
                  </Badge>
                </div>
              </div>
            ) : (
              <p className="text-sm font-body text-n-400 mb-4">{t('dashboard.hotel.noActiveReservation')}</p>
            )}

            <div className="flex gap-2">
              <button
                onClick={() => setSelected(null)}
                className="flex-1 h-9 rounded-md border border-n-200 text-sm font-body text-n-700 hover:bg-n-50 transition-colors"
              >
                {t('dashboard.common.close')}
              </button>
              <button
                onClick={() => { navigate('/reservas'); setSelected(null); }}
                className="flex-1 h-9 rounded-md bg-ocean-700 text-white text-sm font-body font-medium hover:bg-ocean-500 transition-colors flex items-center justify-center gap-1.5"
              >
                <BookOpen size={13} strokeWidth={1.75} />
                {t('dashboard.common.viewReservations')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
