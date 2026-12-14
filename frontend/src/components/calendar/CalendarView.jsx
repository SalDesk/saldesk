import { useMemo, useRef } from 'react';
import reservationCoversDay from './reservationCoversDay';
import { useT } from '../../i18n';
import { useLingua } from '../../utils/formatoLingua';
import { diaInicial, rotuloEstado } from './rotulosCalendario';

const STATUS_COLORS = {
  confirmed:   'bg-ocean-700 text-white',
  pending:     'bg-sand-400 text-n-900',
  checked_in:  'bg-[var(--success)] text-white',
  checked_out: 'bg-n-300 text-n-700',
  cancelled:   'bg-n-200 text-n-400 line-through',
};

function getDaysInMonth(year, month) {
  const total = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: total }, (_, i) => new Date(year, month, i + 1));
}

function toDateStr(d) {
  return d.toISOString().split('T')[0];
}

function isFromSeller(reservation) {
  return reservation?.source === 'manual' && reservation?.notes?.startsWith('Vendedor:');
}

function getSellerName(reservation) {
  if (!isFromSeller(reservation)) return null;
  const match = reservation.notes.match(/^Vendedor:\s*([^(]+)\(/);
  return match ? match[1].trim() : null;
}

export default function CalendarView({
  year, month, units, reservations, blockedDates, onBlockedClick,
  onDayClick, onEventClick,
  onDrop, draggingId,
  filterUnit,
}) {
  const t            = useT();
  const lang         = useLingua();
  const days         = useMemo(() => getDaysInMonth(year, month), [year, month]);
  const todayStr     = toDateStr(new Date());
  const dragDataRef  = useRef(null);

  const visibleUnits = filterUnit
    ? (units || []).filter(u => u.id === filterUnit)
    : (units || []);

  const reservationsByUnit = useMemo(() => {
    const map = {};
    for (const r of reservations || []) {
      if (!map[r.unit_id]) map[r.unit_id] = [];
      map[r.unit_id].push(r);
    }
    return map;
  }, [reservations]);

  const blockedByUnit = useMemo(() => {
    const map = {};
    for (const b of blockedDates || []) {
      if (!map[b.unit_id]) map[b.unit_id] = new Set();
      map[b.unit_id].add(b.date || b.start_date);
    }
    return map;
  }, [blockedDates]);

  if (!visibleUnits.length) {
    return (
      <div className="flex items-center justify-center py-20 text-n-400">
        <p className="font-body text-sm">{t('calendar.noUnitsCreate')}</p>
      </div>
    );
  }

  /* Em pt a dica mostra o estado gravado, como sempre; nas outras linguas o rotulo traduzido */
  function rotuloEstadoTitulo(estado) {
    return lang === 'pt' ? estado : rotuloEstado(estado, t);
  }

  function handleDragStart(e, reservation) {
    const dur = (reservation.check_in && reservation.check_out)
      ? Math.max(1, Math.round((new Date(reservation.check_out) - new Date(reservation.check_in)) / 86400000))
      : 1;
    const payload = { reservationId: reservation.id, duration: dur, unitId: reservation.unit_id };
    dragDataRef.current = payload;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify(payload));
  }

  function handleDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }

  function handleDrop(e, dateStr, unit) {
    e.preventDefault();
    let payload = dragDataRef.current;
    try {
      const raw = e.dataTransfer.getData('text/plain');
      if (raw) payload = JSON.parse(raw);
    } catch {}
    if (payload?.reservationId) onDrop?.(dateStr, unit.id, payload);
  }

  return (
    <div className="overflow-x-auto rounded-[18px] border border-mare-card bg-white">
      <table className="w-full text-xs border-collapse" style={{ minWidth: visibleUnits.length * 130 + 80 }}>
        <thead>
          <tr className="bg-mare-head">
            <th className="sticky left-0 z-10 bg-mare-head border-b border-r border-mare-card px-3 py-2.5 text-left text-n-500 font-body font-semibold w-20 min-w-[80px]">
              {t('calendar.views.day')}
            </th>
            {visibleUnits.map((u) => (
              <th key={u.id} className="border-b border-r border-mare-card px-3 py-2.5 text-left min-w-[130px]">
                <div className="font-display font-semibold text-n-700 truncate">{u.name}</div>
                <div className="font-body text-n-400 font-normal mt-0.5">{u.unit_type}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((day) => {
            const dateStr  = toDateStr(day);
            const isToday  = dateStr === todayStr;
            const isWeekend = day.getDay() === 0 || day.getDay() === 6;

            return (
              <tr key={dateStr} className={`border-b border-mare-card hover:bg-n-50/50 ${isWeekend ? 'bg-n-50/30' : ''}`}>
                <td
                  aria-current={isToday ? 'date' : undefined}
                  className={`sticky left-0 z-10 border-r border-mare-card px-3 py-1.5 font-body font-medium whitespace-nowrap ${isToday ? 'bg-sand-50 text-ocean-900' : 'bg-white text-n-600'}`}
                >
                  {/* hoje: ponto areia + data em negrito (nao depende so da cor) */}
                  <div className="flex items-center gap-1.5">
                    {isToday && <span className="w-2 h-2 rounded-full bg-sand-500 shrink-0" aria-hidden="true" />}
                    <span className={`font-display ${isToday ? 'font-bold' : 'font-semibold'}`}>{day.getDate()}</span>
                    <span className="text-n-300">{diaInicial(day.getDay(), t)}</span>
                  </div>
                </td>

                {visibleUnits.map((unit) => {
                  const isBlocked   = blockedByUnit[unit.id]?.has(dateStr);
                  /* todas as reservas do dia nesta unidade (varias no mesmo dia e comum); canceladas por ultimo */
                  const lista = (reservationsByUnit[unit.id] || [])
                    .filter((r) => reservationCoversDay(r, dateStr))
                    .sort((a, b) => (a.status === 'cancelled') - (b.status === 'cancelled'));

                  return (
                    <td
                      key={unit.id}
                      className="border-r border-mare-card px-1.5 py-1 cursor-pointer"
                      onClick={() => {
                        if (lista.length) return;
                        if (isBlocked) onBlockedClick?.(unit, dateStr);
                        else onDayClick?.(dateStr, unit, null);
                      }}
                      onDragOver={handleDragOver}
                      onDrop={(e) => handleDrop(e, dateStr, unit)}
                    >
                      {lista.length > 0 ? (
                        <div className="space-y-0.5">
                          {isBlocked && (
                            <button
                              type="button"
                              aria-label={t('calendar.blockedDay')}
                              title={t('calendar.blockedDay')}
                              onClick={(e) => { e.stopPropagation(); onBlockedClick?.(unit, dateStr); }}
                              className="block ml-auto text-[10px] leading-none px-1 text-n-500 hover:text-n-800"
                            >
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
                            </button>
                          )}
                          {lista.map((reservation) => (
                            <div
                              key={reservation.id}
                              draggable
                              onDragStart={(e) => handleDragStart(e, reservation)}
                              onClick={(e) => { e.stopPropagation(); onEventClick?.(reservation); }}
                              className={`relative rounded-xs px-2 py-0.5 truncate font-body font-medium cursor-grab active:cursor-grabbing select-none transition-opacity ${STATUS_COLORS[reservation.status] || 'bg-n-100 text-n-600'} ${reservation.id === draggingId ? 'opacity-30' : ''} ${isFromSeller(reservation) ? 'border-l-[3px] border-l-sand-500' : ''}`}
                              title={
                                isFromSeller(reservation)
                                  ? `${reservation.customer_name} · ${rotuloEstadoTitulo(reservation.status)} · ${t('calendar.soldBy', { name: getSellerName(reservation) })}`
                                  : `${reservation.customer_name} · ${rotuloEstadoTitulo(reservation.status)}`
                              }
                            >
                              {isFromSeller(reservation) && (
                                <span className="inline-block w-1.5 h-1.5 rounded-full bg-sand-500 mr-1 shrink-0" aria-hidden="true" />
                              )}
                              {reservation.check_in === dateStr ? reservation.customer_name : '·'}
                            </div>
                          ))}
                        </div>
                      ) : isBlocked ? (
                        <div className="rounded-xs px-2 py-0.5 bg-n-200 text-n-400 font-body">
                          {t('calendar.blockedShort')}
                        </div>
                      ) : (
                        <div className="h-5" />
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
