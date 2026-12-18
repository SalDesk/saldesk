import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Car, X as XIcon, Wrench } from 'lucide-react';
import { listUnits } from '../../services/unitsService';
import { diasAte } from '../../utils/diasAte';
import { listReservations } from '../../services/reservationsService';
import { estadiaEm } from '../../services/reservationRanges';
import { useT } from '../../i18n';
import AttentionPanel from '../../components/dashboard/AttentionPanel';
import AgendaReservas from '../../components/dashboard/AgendaReservas';
import MareNoites from '../../components/dashboard/MareNoites';
import OcupacaoUnidades from '../../components/dashboard/OcupacaoUnidades';
import TilesTendencia from '../../components/dashboard/TilesTendencia';
import EmptyState from '../../components/ui/EmptyState';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import { eurosInteiros } from '../reservations/shared';
import { TODAY, uniaoPorId, CELL, unitStatus, parseVehicleMeta, MapLegend } from './shared';
import { buildAttentionItems, unpaidReservations } from './dashboardLogic';
import { porReceber } from './agendaLogic';
import { eventosRentacar } from './agendaTipos';
import { listaPossivelmenteCortada } from './resumoLogic';
import { somarDias, variacaoSemana, diasSeguintes } from './mareLogic';
import {
  unidadesAtivas, curvaOcupacao, contagemPorDia, serieOcupadas, mapaUnidades,
} from './estadiasLogic';

/* Os proximos 14 dias: o mapa largo usa os 14, o compacto os 7 primeiros */
const DIAS_MAPA = 14;
const DIAS_COMPACTO = 7;

/* Lista vazia partilhada: as listas que falharam (null) lem-se como vazias nos calculos, mas o ecra diz que falharam */
const VAZIA = [];

/* ─── Rentacar dashboard ─────────────────────────────────────── */

function VehicleFleet({ units, getState, onSelect }) {
  const t = useT();
  if (!units.length)
    return <p className="text-sm font-body text-n-400 py-4">{t('dashboard.rentacar.noVehiclesRegistered')}</p>;
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {units.map(u => {
          const st  = getState(u);
          const s   = CELL[st] || CELL.available;
          const meta = parseVehicleMeta(u);
          const photo = u.images?.[0];
          return (
            <button
              key={u.id}
              type="button"
              onClick={() => onSelect?.(u)}
              className={`rounded-sm border border-n-100 overflow-hidden text-left hover:ring-2 hover:ring-ocean-300 transition-all ${s.bg}`}
            >
              {photo ? (
                <div className="w-full aspect-video bg-n-100 overflow-hidden">
                  <img src={photo} alt={u.name} className="w-full h-full object-cover" />
                </div>
              ) : (
                <div className={`w-full aspect-video flex items-center justify-center ${s.bg}`}>
                  <Car size={24} strokeWidth={1.25} className={`${s.text} opacity-40`} />
                </div>
              )}
              <div className="p-2.5">
                <p className={`text-xs font-display font-semibold truncate ${s.text}`}>
                  {meta.brand ? `${meta.brand} ${meta.model || ''}`.trim() : u.name}
                </p>
                {meta.plate && (
                  <p className="text-[10px] font-mono text-n-500 mt-0.5 uppercase">{meta.plate}</p>
                )}
                <div className="flex items-center gap-1 mt-1.5">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s.dot}`} />
                  <span className={`text-[10px] font-mono uppercase tracking-wide ${s.text}`}>{t(`dashboard.map.${st}`)}</span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
      <MapLegend keys={['available', 'occupied', 'inactive']} />
    </>
  );
}

function VehicleDetailCard({ unit, state, reservation, onClose, onNavigate }) {
  const t    = useT();
  const s    = CELL[state] || CELL.available;
  const meta = parseVehicleMeta(unit);
  const photo = unit.images?.[0];
  return (
    <div className="bg-white rounded-xl border border-n-200 shadow-2xl w-full max-w-sm">
      {photo && (
        <div className="w-full aspect-video rounded-t-xl overflow-hidden bg-n-100">
          <img src={photo} alt={unit.name} className="w-full h-full object-cover" />
        </div>
      )}
      <div className="p-6">
        <div className="flex items-start justify-between mb-3">
          <div>
            <h3 className="font-display font-bold text-base text-n-900">
              {meta.brand ? `${meta.brand} ${meta.model || ''}`.trim() : unit.name}
            </h3>
            <p className="text-xs font-body text-n-500 mt-0.5">
              {[meta.plate, meta.year, unit.unit_type].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button onClick={onClose} className="p-1 text-n-400 hover:text-n-700 rounded">
            <XIcon size={16} strokeWidth={1.75} />
          </button>
        </div>

        <div className={`flex items-center gap-2 px-2.5 py-2 rounded-md mb-4 ${s.bg}`}>
          <span className={`w-2 h-2 rounded-full ${s.dot}`} />
          <span className={`text-xs font-mono font-bold uppercase tracking-wide ${s.text}`}>{t(`dashboard.map.${state}`)}</span>
        </div>

        {reservation ? (
          <div className="bg-n-50 rounded-md p-3 mb-4 space-y-1">
            <p className="text-sm font-display font-semibold text-n-900">{reservation.customer_name || '—'}</p>
            <p className="text-xs font-body text-n-500">
              {t('dashboard.rentacar.pickup')}: {reservation.check_in} · {t('dashboard.rentacar.return')}: {reservation.check_out}
            </p>
            <p className="text-xs font-body text-n-500">
              €{Number(reservation.total_price || 0).toFixed(0)}
            </p>
          </div>
        ) : (
          <p className="text-sm font-body text-n-400 mb-4">{t('dashboard.rentacar.vehicleAvailable')}</p>
        )}

        <div className="flex gap-2">
          <button
            onClick={onClose}
            className="flex-1 h-9 rounded-md border border-n-200 text-sm font-body text-n-700 hover:bg-n-50 transition-colors"
          >
            {t('dashboard.common.close')}
          </button>
          <button
            onClick={onNavigate}
            className="flex-1 h-9 rounded-md bg-ocean-700 text-white text-sm font-body font-medium hover:bg-ocean-500 transition-colors flex items-center justify-center gap-1.5"
          >
            <BookOpen size={13} strokeWidth={1.75} />
            {t('dashboard.common.viewReservations')}
          </button>
        </div>
      </div>
    </div>
  );
}

/* Viaturas inactivas (paradas) nao geram alertas de documentos */
function computeDocAlerts(units, t) {
  const alerts = [];
  units.forEach(u => {
    if (u.status === 'inactive') return;
    const meta  = parseVehicleMeta(u);
    const label = meta.plate || u.name;
    const check = (expiry, name) => {
      /* dias de calendario a partir de hoje em Cabo Verde: 0 = expira hoje (ainda valido) */
      const days = diasAte(expiry);
      if (days === null) return;
      if (days < 0)  alerts.push({ type: 'expired', msg: t('dashboard.rentacar.expired', { label, name }),                unit: u });
      else if (days === 0) alerts.push({ type: 'expired', msg: t('dashboard.rentacar.expiresToday', { label, name }),  unit: u });
      else if (days <= 30) alerts.push({ type: 'warning', msg: t('dashboard.rentacar.expiresIn', { label, name, days }),   unit: u });
    };
    check(meta.seguro_expiry,   t('dashboard.rentacar.insurance'));
    check(meta.iuc_expiry,      t('dashboard.rentacar.roadTax'));
    check(meta.inspecao_expiry, t('dashboard.rentacar.inspection'));
    check(meta.revisao_expiry,  t('dashboard.rentacar.service'));
    if (meta.next_revision_km && meta.current_km) {
      const kmLeft = Number(meta.next_revision_km) - Number(meta.current_km);
      if (kmLeft <= 0)   alerts.push({ type: 'expired', msg: t('dashboard.rentacar.revisionOverdue', { label, km: Math.abs(kmLeft) }), unit: u });
      else if (kmLeft <= 500) alerts.push({ type: 'warning', msg: t('dashboard.rentacar.revisionIn', { label, km: kmLeft }),           unit: u });
    }
  });
  return alerts;
}

export default function RentacarDashboard() {
  const t        = useT();
  const navigate = useNavigate();
  const dias14   = useMemo(() => diasSeguintes(TODAY, DIAS_MAPA), []);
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
      /* Quem ja levantou e passou a data de devolucao nao sobrepoe hoje, mas continua na rua */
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

  /* Reservas de hoje e alugueres na rua (sem repetir) */
  const hojeL = useMemo(() => uniaoPorId(todayRes || VAZIA, checkedIn || VAZIA), [todayRes, checkedIn]);
  /* Todas as reservas conhecidas, sem repetir: base da mare, do mapa e das series */
  const todas = useMemo(() => uniaoPorId(hojeL, janela || VAZIA), [hojeL, janela]);

  /* Agenda: levantamentos e devolucoes a hora da reserva (agendaTipos.js) */
  const eventos = useMemo(
    () => eventosRentacar({ reservas: hojeL, unidades: unitsL, hoje: TODAY, t }),
    [hojeL, unitsL, t],
  );

  /* Viaturas na rua: alugueres ja levantados */
  const vehicleStatusMap = useMemo(() => {
    const m = {};
    hojeL.forEach(r => {
      if (r.status === 'checked_in') m[r.unit_id] = 'occupied';
    });
    return m;
  }, [hojeL]);

  function getVehicleState(unit) {
    const us = unitStatus(unit);
    if (us) return us;
    return vehicleStatusMap[unit.id] || 'available';
  }

  const vehicleRes = useMemo(() => {
    if (!selected) return null;
    return hojeL.find(r =>
      r.unit_id === selected.id && ['checked_in', 'confirmed', 'pending'].includes(r.status)
    ) || null;
  }, [selected, hojeL]);

  const porPagar = useMemo(() => unpaidReservations(unpaidRes, TODAY), [unpaidRes]);

  /* Itens do painel "Requer atencao" (documentos expirados ou a expirar, revisoes, por pagar) */
  const attentionItems = useMemo(() => buildAttentionItems({
    docAlerts: computeDocAlerts(unitsL, t),
    unpaid:    porPagar,
  }, t), [unitsL, porPagar, t]);

  /* Mare da frota e mapas de viaturas: regra do dia (uma so fonte: as reservas conhecidas) */
  const curva = useMemo(() => curvaOcupacao(todas, unitsL, TODAY, { regra: 'dia' }), [todas, unitsL]);
  const mapa14 = useMemo(() => mapaUnidades(todas, unitsL, dias14, TODAY, 'dia'), [todas, unitsL, dias14]);
  const mapa7 = useMemo(() => mapaUnidades(todas, unitsL, dias7, TODAY, 'dia'), [todas, unitsL, dias7]);

  /* Numeros de hoje e tendencia: 14 dias terminados hoje; o ultimo e hoje, o indice 6 a semana passada,
     a tendencia os ultimos 7. Sem janela util so se mostra o valor de hoje (nada de tendencia inventada).
     contagemPorDia nao salta viaturas inativas: filtra-se aqui para os cartoes baterem certo com a mare */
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
      levantamentos: medida(contagemPorDia(base, TODAY, n, 'check_in')),
      devolucoes: medida(contagemPorDia(base, TODAY, n, 'check_out')),
      narua: medida(serieOcupadas(base, unitsL, TODAY, n, TODAY, 'dia')),
      ativas: ativos,
    };
  }, [unitsL, todas, hojeL, janelaUtil]);

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size={32} /></div>;

  const hojeAtivas = hojeL.filter((r) => numeros.ativas.has(r.unit_id));
  const levantamentosPendentes = hojeAtivas.filter((r) => r.check_in === TODAY && r.status === 'pending').length;
  const aindaNaRua = hojeAtivas.filter((r) => r.check_out === TODAY && r.status === 'checked_in').length;

  /* Delta: subida boa, descida a pedir atencao, sem variacao neutro */
  const tomDe = (delta) => {
    if (!delta) return null;
    if (delta.startsWith('+')) return 'bom';
    if (delta.startsWith('-')) return 'aviso';
    return null;
  };
  const tileDe = (id, label, medida, delta, nota) => {
    /* reservas de hoje ou viaturas falhadas: um travessao, sem variacao nem tendencia (zero seria uma mentira) */
    if (hojeFalhou || unidadesFalhou) {
      return { id, label, value: '—', delta: null, deltaTom: null, deltaTitulo: null, nota: null, serie: null, serieRotulo: null };
    }
    return {
      id,
      label,
      value: String(medida.hoje),
      delta,
      deltaTom: tomDe(delta),
      deltaTitulo: delta ? t('dashboard.mare.vsLastWeek') : null,
      /* lista de hoje possivelmente cortada: os numeros podem estar por baixo */
      nota: hojeCortada ? t('dashboard.mare.truncated.today') : nota,
      serie: medida.serie,
      serieRotulo: medida.serie ? t('dashboard.mare.sparkline', { label, values: medida.serie.map((v) => String(v)).join(', ') }) : null,
    };
  };

  /* Mensagens de erro: a causa mais provavel primeiro */
  const erroHoje = hojeFalhou ? t('dashboard.mare.errors.today') : (unidadesFalhou ? t('dashboard.mare.errors.units') : null);
  const erroDias = unidadesFalhou ? t('dashboard.mare.errors.units') : (janelaFalhou ? t('dashboard.mare.errors.days') : null);

  const tiles = [
    tileDe(
      'levantamentos', t('dashboard.mare.rentacar.tiles.pickups'), numeros.levantamentos,
      variacaoSemana(numeros.levantamentos.hoje, numeros.levantamentos.semanaPassada),
      levantamentosPendentes > 0
        ? t('dashboard.mare.rentacar.notes.pickupsPending', { n: levantamentosPendentes })
        : t('dashboard.mare.rentacar.notes.pickupsAllConfirmed'),
    ),
    tileDe(
      'devolucoes', t('dashboard.mare.rentacar.tiles.returns'), numeros.devolucoes,
      variacaoSemana(numeros.devolucoes.hoje, numeros.devolucoes.semanaPassada),
      t('dashboard.mare.rentacar.notes.returnsStillOut', { n: aindaNaRua }),
    ),
    tileDe(
      'narua', t('dashboard.mare.rentacar.tiles.out'), numeros.narua,
      variacaoSemana(numeros.narua.hoje, numeros.narua.semanaPassada),
      t('dashboard.mare.rentacar.notes.outVehicles', { n: numeros.narua.hoje, total: numeros.ativas.size }),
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

      <MareNoites curva={curva} tipo="rentacar" erro={erroDias} cortada={janelaCortada} />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] gap-4 items-start">
        <AgendaReservas
          eventos={eventos}
          reservas={hojeL}
          unidades={unitsL}
          tipo="rentacar"
          erro={erroHoje}
          vazio={<EmptyState icon={Car} title={t('dashboard.agenda.empty')} />}
        />
        <AttentionPanel items={attentionItems} />
      </div>

      {/* Mapa de 14 dias no ecra largo; no telemovel, os proximos 7 dias */}
      <div className="hidden md:block">
        <OcupacaoUnidades mapa={mapa14} dias={dias14} tipo="rentacar" erro={erroDias} cortada={janelaCortada} />
      </div>
      <div className="md:hidden">
        <OcupacaoUnidades compacto mapa={mapa7} dias={dias7} tipo="rentacar" erro={erroDias} cortada={janelaCortada} />
      </div>

      {/* Frota */}
      <section className="bg-white border border-n-200 rounded-md">
        <header className="flex items-center gap-2 px-4 py-3 border-b border-n-200">
          <Car size={14} strokeWidth={1.75} className="text-n-500" aria-hidden="true" />
          <h2 className="font-display font-semibold text-sm text-n-900">
            {t('dashboard.rentacar.fleetStatus')}
          </h2>
          <button
            type="button"
            onClick={() => navigate('/manutencao')}
            className="ml-auto text-xs font-body text-ocean-700 hover:underline flex items-center gap-1"
          >
            <Wrench size={11} strokeWidth={1.75} aria-hidden="true" />
            {t('dashboard.common.maintenance')}
          </button>
        </header>
        <div className="p-4">
          <VehicleFleet units={unitsL} getState={getVehicleState} onSelect={setSelected} />
        </div>
      </section>

      {/* Vehicle detail overlay */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
          onClick={e => { if (e.target === e.currentTarget) setSelected(null); }}
        >
          <VehicleDetailCard
            unit={selected}
            state={getVehicleState(selected)}
            reservation={vehicleRes}
            onClose={() => setSelected(null)}
            onNavigate={() => { navigate('/reservas'); setSelected(null); }}
          />
        </div>
      )}
    </div>
  );
}
