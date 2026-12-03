import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, X as XIcon, UtensilsCrossed } from 'lucide-react';
import { listOrders } from '../../services/ordersService';
import { listUnits } from '../../services/unitsService';
import { listReservations } from '../../services/reservationsService';
import { estadiaEm } from '../../services/reservationRanges';
import { useT } from '../../i18n';
import useAgora from '../../hooks/useAgora';
import AttentionPanel from '../../components/dashboard/AttentionPanel';
import AgendaReservas from '../../components/dashboard/AgendaReservas';
import MareDoDia from '../../components/dashboard/MareDoDia';
import OcupacaoDias from '../../components/dashboard/OcupacaoDias';
import TilesTendencia from '../../components/dashboard/TilesTendencia';
import EmptyState from '../../components/ui/EmptyState';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import { eurosInteiros, rotuloOcasiao, rotuloTurno } from '../reservations/shared';
import { TODAY, uniaoPorId, CELL, unitStatus, parseVehicleMeta, TableMap, ZONE_KEYS } from './shared';
import { buildAttentionItems, unpaidReservations } from './dashboardLogic';
import { porReceber, paraMinutos } from './agendaLogic';
import { eventosRestaurante } from './agendaTipos';
import { listaPossivelmenteCortada } from './resumoLogic';
import {
  somarDias, variacaoSemana, variacaoSemanaPct, diasSeguintes, ativa, pessoasDe,
} from './mareLogic';
import {
  mesasAtivas, servicoDe, curvaSala, contagemMesas, seriePrePedidos, mapaServicos,
} from './salaLogic';

/* Os proximos 14 dias: o mapa largo usa os 14, o compacto os 7 primeiros */
const DIAS_MAPA = 14;
const DIAS_COMPACTO = 7;

/* O backend devolve os ultimos 200 pre-pedidos: uma lista desse tamanho pode estar cortada */
const LIMITE_PEDIDOS = 200;

/* Pratos e menus de degustacao nunca sao mesas */
const PRATOS = ['menu_item', 'tasting_menu'];

/* Lista vazia partilhada: as listas que falharam (null) lem-se como vazias nos calculos, mas o ecra diz que falharam */
const VAZIA = [];

/* ─── Restaurant dashboard ──────────────────────────────────── */

function TableDetailCard({ unit, state, reservation, onClose, onNavigate }) {
  const t    = useT();
  const s    = CELL[state] || CELL.available;
  const meta = parseVehicleMeta(unit);
  const tbl  = meta.number ? t('dashboard.restaurant.table', { n: meta.number }) : unit.name;
  const zone = ZONE_KEYS[meta.zone] ? t(`dashboard.zones.${meta.zone}`) : (meta.zone || '');
  const cap  = meta.capacity_max || unit.capacity;
  let gm = {};
  if (reservation) { try { gm = JSON.parse(reservation.notes_guest || '{}'); } catch {} }

  return (
    <div className="bg-white rounded-xl border border-n-200 shadow-2xl w-full max-w-sm">
      <div className="p-6">
        <div className="flex items-start justify-between mb-3">
          <div>
            <h3 className="font-display font-bold text-base text-n-900">{tbl}</h3>
            <p className="text-xs font-body text-n-500 mt-0.5">
              {[zone, cap ? `${cap} ${t('dashboard.common.pax')}` : null].filter(Boolean).join(' · ')}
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
              {reservation.guests} {t('dashboard.restaurant.people')}{gm.turno ? ` · ${t('dashboard.restaurant.shift', { turno: rotuloTurno(gm.turno, t) })}` : ''}
            </p>
            {gm.ocasiao && <p className="text-xs font-body text-n-400">{rotuloOcasiao(gm.ocasiao, t)}</p>}
            {gm.pedidos_especiais && <p className="text-xs font-body text-n-400 italic">{gm.pedidos_especiais}</p>}
          </div>
        ) : (
          <p className="text-sm font-body text-n-400 mb-4">{t('dashboard.restaurant.tableAvailable')}</p>
        )}

        <div className="flex gap-2">
          <button onClick={onClose}
            className="flex-1 h-9 rounded-md border border-n-200 text-sm font-body text-n-700 hover:bg-n-50 transition-colors">
            {t('dashboard.common.close')}
          </button>
          <button onClick={onNavigate}
            className="flex-1 h-9 rounded-md bg-ocean-700 text-white text-sm font-body font-medium hover:bg-ocean-500 transition-colors flex items-center justify-center gap-1.5">
            <BookOpen size={13} strokeWidth={1.75} />
            {t('dashboard.common.viewReservations')}
          </button>
        </div>
      </div>
    </div>
  );
}
export default function RestaurantDashboard() {
  const t        = useT();
  const navigate = useNavigate();
  const agora    = useAgora();
  const dias14   = useMemo(() => diasSeguintes(TODAY, DIAS_MAPA), []);
  const dias7    = useMemo(() => dias14.slice(0, DIAS_COMPACTO), [dias14]);

  /* null = o pedido falhou (nao e o mesmo que "nao ha nada"): o ecra mostra o erro em vez de zeros */
  const [units,     setUnits]     = useState([]);
  const [todayRes,  setTodayRes]  = useState([]);
  /* janela de 13 dias antes a 14 depois (null = falhou) */
  const [janela,    setJanela]    = useState([]);
  const [unpaidRes, setUnpaidRes] = useState([]);
  /* pre-pedidos (null = falhou) */
  const [pedidos,   setPedidos]   = useState([]);
  const [loading,   setLoading]   = useState(true);
  const [selected,  setSelected]  = useState(null);

  useEffect(() => {
    /* Cada chamada falha para o seu valor: uma falha nao apaga as outras, e null diz ao ecra que falhou.
       Uma reserva de mesa dura minutos: nao ha pedido de check-ins feitos */
    Promise.all([
      listUnits().catch(() => null),
      listReservations(estadiaEm(TODAY)).catch(() => null),
      /* Uma so janela: 13 dias antes de hoje (tendencia e semana passada) ate 14 depois (mapa) */
      listReservations(estadiaEm(somarDias(TODAY, -13), somarDias(TODAY, 14))).catch(() => null),
      /* Pagamentos por regularizar de QUALQUER mes */
      listReservations({ payment_status: 'pending,partial' }).catch(() => []),
      /* so pre-pedidos (ultimos 200), cruzados por reservation_id na agenda: os pedidos de QR
         e de balcao ficam de fora para nao empurrarem os pre-pedidos para la do limite */
      listOrders({ source: 'reservation' }).catch(() => null),
    ])
      .then(([u, tRes, jRes, uRes, ords]) => {
        setUnits(Array.isArray(u) ? u : null);
        setTodayRes(Array.isArray(tRes) ? tRes : null);
        setJanela(Array.isArray(jRes) ? jRes : null);
        setUnpaidRes(Array.isArray(uRes) ? uRes : []);
        setPedidos(Array.isArray(ords) ? ords : null);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const unidadesFalhou = units === null;
  const hojeFalhou = todayRes === null;
  const janelaFalhou = janela === null;
  const pedidosFalhou = pedidos === null;
  const unitsL = units || VAZIA;
  const hojeL = todayRes || VAZIA;
  const pedidosL = pedidos || VAZIA;
  /* Janela possivelmente cortada pelo limite de linhas: vale como falha para tendencia e variacao */
  const janelaCortada = !janelaFalhou && listaPossivelmenteCortada(janela);
  const hojeCortada = listaPossivelmenteCortada(todayRes);
  const janelaUtil = !janelaFalhou && !janelaCortada;
  const pedidosCortados = !pedidosFalhou && pedidosL.length >= LIMITE_PEDIDOS;

  /* Todas as reservas conhecidas, sem repetir: base da mare, do mapa e das series */
  const todas = useMemo(() => uniaoPorId(hojeL, janela || VAZIA), [hojeL, janela]);

  /* Mesas do mapa: sem pratos nem menus de degustacao */
  const mesas = useMemo(() => unitsL.filter((x) => !PRATOS.includes(x.unit_type)), [unitsL]);

  /* Reservas de hoje em mesas ativas, nao canceladas (um prato nunca e uma mesa) */
  const reservasMesaHoje = useMemo(() => {
    const ids = new Set(mesasAtivas(unitsL).map((m) => m.id));
    return hojeL.filter((r) => ativa(r) && r.check_in === TODAY && ids.has(r.unit_id));
  }, [hojeL, unitsL]);
  const pendentesHoje = useMemo(() => reservasMesaHoje.filter((r) => r.status === 'pending'), [reservasMesaHoje]);

  /* Pessoas de hoje por servico: quem nao tem hora fica fora dos dois */
  const porServico = useMemo(() => {
    const soma = { almoco: 0, jantar: 0 };
    reservasMesaHoje.forEach((r) => {
      const min = paraMinutos(r.start_time);
      if (min !== null) soma[servicoDe(min)] += pessoasDe(r);
    });
    return soma;
  }, [reservasMesaHoje]);

  /* Reservas que contam para os pre-pedidos: ativas e em mesas ativas (pratos, canceladas e no-show ficam fora) */
  const idsReservasMesa = useMemo(() => {
    const mesasIds = new Set(mesasAtivas(unitsL).map((m) => m.id));
    return new Set(todas.filter((r) => ativa(r) && mesasIds.has(r.unit_id)).map((r) => r.id));
  }, [todas, unitsL]);

  /* Agenda: reservas de mesa por hora (agendaTipos.js) */
  const eventos = useMemo(
    () => eventosRestaurante({ reservas: hojeL, unidades: unitsL, pedidos: pedidosL, hoje: TODAY, t }),
    [hojeL, unitsL, pedidosL, t],
  );

  const statusMap = useMemo(() => {
    const m = {};
    hojeL.forEach(r => {
      if (r.status === 'checked_in' && !m[r.unit_id])               { m[r.unit_id] = 'occupied'; return; }
      if (['pending', 'confirmed'].includes(r.status) && !m[r.unit_id]) m[r.unit_id] = 'checkin';
    });
    return m;
  }, [hojeL]);

  function getTableState(unit) { return unitStatus(unit) || statusMap[unit.id] || 'available'; }

  const porPagar = useMemo(() => unpaidReservations(unpaidRes, TODAY), [unpaidRes]);

  /* Itens do painel "Requer atencao" (reservas de mesa pendentes de hoje, por pagar) */
  const attentionItems = useMemo(
    () => buildAttentionItems({ pendingToday: pendentesHoje, unpaid: porPagar }, t),
    [pendentesHoje, porPagar, t],
  );

  const tableRes = useMemo(() => {
    if (!selected) return null;
    return hojeL.find(r =>
      r.unit_id === selected.id && ['pending', 'confirmed', 'checked_in'].includes(r.status)
    ) || null;
  }, [selected, hojeL]);

  /* Mare da sala e mapas de almoco e jantar (uma so fonte: as reservas conhecidas) */
  const curva = useMemo(
    () => curvaSala(hojeL.filter((r) => r.check_in === TODAY), unitsL),
    [hojeL, unitsL],
  );
  const rotulos = useMemo(
    () => ({ almoco: t('dashboard.mare.sala.lunch'), jantar: t('dashboard.mare.sala.dinner') }),
    [t],
  );
  const mapa14 = useMemo(() => mapaServicos(todas, unitsL, dias14, rotulos), [todas, unitsL, dias14, rotulos]);
  const mapa7 = useMemo(() => mapaServicos(todas, unitsL, dias7, rotulos), [todas, unitsL, dias7, rotulos]);

  /* Numeros de hoje e tendencia: 14 dias terminados hoje; o ultimo e hoje, o indice 6 a semana passada,
     a tendencia os ultimos 7. Sem janela util so se mostra o valor de hoje (nada de tendencia inventada) */
  const numeros = useMemo(() => {
    const base = janelaUtil ? todas : hojeL;
    const n = janelaUtil ? 14 : 1;
    const medida = (serie, util = janelaUtil) => ({
      hoje: serie[serie.length - 1],
      semanaPassada: util ? serie[6] : null,
      serie: util ? serie.slice(7) : null,
    });
    /* os pre-pedidos tambem perdem a tendencia quando a lista dos ultimos 200 pode estar cortada */
    const utilPedidos = janelaUtil && !pedidosCortados;
    return {
      reservas: medida(contagemMesas(base, unitsL, TODAY, n, 'reservas')),
      pessoas: medida(contagemMesas(base, unitsL, TODAY, n, 'pessoas')),
      prepedidos: medida(seriePrePedidos(pedidosL, TODAY, utilPedidos ? 14 : 1, idsReservasMesa), utilPedidos),
    };
  }, [unitsL, todas, hojeL, janelaUtil, pedidosL, idsReservasMesa, pedidosCortados]);

  if (loading) return <div className="flex justify-center py-20"><LoadingSpinner size={32} /></div>;

  /* Delta: subida boa, descida a pedir atencao, sem variacao neutro */
  const tomDe = (delta) => {
    if (!delta) return null;
    if (delta.startsWith('+')) return 'bom';
    if (delta.startsWith('-')) return 'aviso';
    return null;
  };
  const tileDe = (id, label, medida, delta, nota, falhou = false) => {
    /* reservas de hoje, mesas ou pedidos falhados: um travessao, sem variacao nem tendencia (zero seria uma mentira) */
    if (hojeFalhou || unidadesFalhou || falhou) {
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
      serieRotulo: medida.serie ? t('dashboard.mare.sparkline', { label, values: medida.serie.join(', ') }) : null,
    };
  };

  /* Mensagens de erro: a causa mais provavel primeiro */
  const erroHoje = hojeFalhou ? t('dashboard.mare.errors.today') : (unidadesFalhou ? t('dashboard.mare.errors.units') : null);
  const erroDias = unidadesFalhou ? t('dashboard.mare.errors.units') : (janelaFalhou ? t('dashboard.mare.errors.days') : null);
  const agoraMin = agora.getHours() * 60 + agora.getMinutes();

  const tiles = [
    tileDe(
      'reservas', t('dashboard.mare.restaurant.tiles.bookings'), numeros.reservas,
      variacaoSemana(numeros.reservas.hoje, numeros.reservas.semanaPassada),
      pendentesHoje.length > 0
        ? t('dashboard.mare.hotel.notes.arrivalsPending', { n: pendentesHoje.length })
        : t('dashboard.mare.hotel.notes.arrivalsAllConfirmed'),
    ),
    tileDe(
      'pessoas', t('dashboard.mare.restaurant.tiles.guests'), numeros.pessoas,
      variacaoSemanaPct(numeros.pessoas.hoje, numeros.pessoas.semanaPassada),
      t('dashboard.mare.restaurant.notes.guestsSplit', { a: porServico.almoco, j: porServico.jantar }),
    ),
    tileDe(
      'prepedidos', t('dashboard.mare.restaurant.tiles.preorders'), numeros.prepedidos,
      variacaoSemana(numeros.prepedidos.hoje, numeros.prepedidos.semanaPassada),
      t('dashboard.mare.restaurant.notes.preordersOf', { n: reservasMesaHoje.length }),
      pedidosFalhou,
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

      <MareDoDia curva={curva} agoraMin={agoraMin} reservasHoje={reservasMesaHoje.length} erro={erroHoje} tipo="restaurant" />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] gap-4 items-start">
        <AgendaReservas
          eventos={eventos}
          reservas={hojeL}
          unidades={unitsL}
          tipo="restaurant"
          pedidos={pedidosL}
          erro={erroHoje}
          vazio={<EmptyState icon={UtensilsCrossed} title={t('dashboard.agenda.empty')} />}
        />
        <AttentionPanel items={attentionItems} />
      </div>

      {/* Mapa de 14 dias no ecra largo; no telemovel, os proximos 7 dias */}
      <div className="hidden md:block">
        <OcupacaoDias linhas={mapa14} dias={dias14} tipo="restaurant" erro={erroDias} cortada={janelaCortada} />
      </div>
      <div className="md:hidden">
        <OcupacaoDias compacto linhas={mapa7} dias={dias7} tipo="restaurant" erro={erroDias} cortada={janelaCortada} />
      </div>

      {/* Mapa de mesas */}
      <section className="bg-white border border-n-200 rounded-md">
        <header className="flex items-center gap-2 px-4 py-3 border-b border-n-200">
          <UtensilsCrossed size={14} strokeWidth={1.75} className="text-n-500" aria-hidden="true" />
          <h2 className="font-display font-semibold text-sm text-n-900">
            {t('dashboard.restaurant.tableMap')}
          </h2>
          <button
            type="button"
            onClick={() => navigate('/unidades')}
            className="ml-auto text-xs font-body text-ocean-700 hover:underline"
          >
            {t('dashboard.restaurant.manageTables')}
          </button>
        </header>
        <div className="p-4">
          <TableMap units={mesas} todayRes={hojeL} onSelect={setSelected} />
        </div>
      </section>

      {/* Table detail overlay */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
          onClick={e => { if (e.target === e.currentTarget) setSelected(null); }}
        >
          <TableDetailCard
            unit={selected}
            state={getTableState(selected)}
            reservation={tableRes}
            onClose={() => setSelected(null)}
            onNavigate={() => { navigate('/reservas'); setSelected(null); }}
          />
        </div>
      )}
    </div>
  );
}
