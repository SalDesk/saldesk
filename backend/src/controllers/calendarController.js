const { supabaseAdmin } = require('../config/supabase');
const { parseUnitMeta } = require('../helpers/bookingHelpers');
const { lugaresPorHora } = require('../helpers/saidasActividade');
const { semItensDoMenu } = require('../helpers/tiposMenu');
const { avisarGyg } = require('../services/gygAviso');

/* Lugares de um dia numa actividade: soma dos horarios com capacidade, ou a capacidade da
   unidade quando nao ha horarios. Hotel, rent-a-car e restaurante nao tem "lugares" (null). */
function lugaresDoDia(unidade, tipo) {
  if (tipo !== 'activity') return null;
  const slots = Array.isArray(parseUnitMeta(unidade).time_slots) ? parseUnitMeta(unidade).time_slots : [];
  const total = slots.length > 0
    ? slots.reduce((s, h) => s + (Number(h.capacity) || 0), 0)
    : Number(unidade.capacity) || 0;
  return total > 0 ? total : null;
}

/* So nas actividades: se usam saidas e, nesse caso, os horarios da ficha (capacity null quando falta). */
function saidasDaUnidade(unidade, tipo) {
  if (tipo !== 'activity') return {};
  if (!unidade.uses_departures) return { uses_departures: false };
  const time_slots = [...lugaresPorHora(unidade)].map(([time, lugares]) => ({ time, capacity: lugares || null }));
  return { uses_departures: true, time_slots };
}

async function getCalendar(req, res, next) {
  try {
    const { start, end } = req.query;

    if (!start || !end) {
      return res.status(400).json({ error: 'Parâmetros start e end são obrigatórios', code: 'MISSING_FIELDS' });
    }

    // Obter IDs das unidades do operador para filtrar blocked_dates
    const { data: todasUnidades } = await supabaseAdmin
      .from('units')
      .select('id, name, unit_type, capacity, description, uses_departures')
      .eq('operator_id', req.operator.id)
      .eq('status', 'active')
      .order('name');
    /* os pratos e menus de degustacao do restaurante nao sao linhas do calendario */
    const unidades = semItensDoMenu(todasUnidades);

    const unitIds = (unidades || []).map((u) => u.id);

    let tipo = req.operator.operator_type;
    if (!tipo) {
      const { data: op } = await supabaseAdmin.from('operators').select('operator_type').eq('id', req.operator.id).single();
      tipo = op?.operator_type;
    }

    const [reservasRes, bloqueiosRes] = await Promise.all([
      supabaseAdmin
        .from('reservations')
        .select('id, unit_id, customer_name, check_in, check_out, status, guests, source, start_time, job_assignments(staff_id, status)')
        .eq('operator_id', req.operator.id)
        .neq('status', 'cancelled')
        .lte('check_in', end)
        .gte('check_out', start)
        .order('check_in'),

      unitIds.length > 0
        ? supabaseAdmin
            .from('blocked_dates')
            .select('id, unit_id, date, reason')
            .in('unit_id', unitIds)
            .gte('date', start)
            .lte('date', end)
        : Promise.resolve({ data: [] })
    ]);

    return res.json({
      data: {
        units: (unidades || []).map((u) => ({ id: u.id, name: u.name, unit_type: u.unit_type, lugares_dia: lugaresDoDia(u, tipo), ...saidasDaUnidade(u, tipo) })),
        // um so dia (check_in === check_out) conta; hotel que sai no 1.o dia nao.
        // staff_ids: guias/motoristas atribuidos (job_assignments), para o filtro de guia
        reservations: (reservasRes.data || [])
          .filter((r) => r.check_out > start || r.check_in === r.check_out)
          .map(({ job_assignments: atribuicoes, ...r }) => ({
            ...r,
            staff_ids: [...new Set((atribuicoes || []).filter((a) => a.status !== 'cancelled').map((a) => a.staff_id).filter(Boolean))],
          })),
        blocked_dates: bloqueiosRes.data || []
      },
      message: 'Calendário carregado'
    });
  } catch (err) {
    next(err);
  }
}

async function criarBloqueio(req, res, next) {
  try {
    const { unit_id, dates, reason, confirmar } = req.body;

    if (!unit_id || !Array.isArray(dates) || dates.length === 0) {
      return res.status(400).json({ error: 'unit_id e dates[] são obrigatórios', code: 'MISSING_FIELDS' });
    }

    const { data: unit } = await supabaseAdmin
      .from('units')
      .select('id')
      .eq('id', unit_id)
      .eq('operator_id', req.operator.id)
      .single();

    if (!unit) {
      return res.status(404).json({ error: 'Unidade não encontrada', code: 'NOT_FOUND' });
    }

    /* Dias com reservas activas: avisa primeiro (o bloqueio nao cancela as reservas). Uma estadia
       ocupa de check_in ate ao dia antes de check_out; um passeio (mesmo dia) ocupa o proprio dia. */
    if (confirmar !== true) {
      const ordenadas = [...dates].map(String).sort();
      const primeiro = ordenadas[0];
      const ultimo = ordenadas[ordenadas.length - 1];
      const { data: reservas, error: errRes } = await supabaseAdmin
        .from('reservations')
        .select('id, check_in, check_out')
        .eq('unit_id', unit_id)
        .in('status', ['pending', 'confirmed', 'checked_in'])
        .lte('check_in', ultimo)
        .gte('check_out', primeiro);
      if (errRes) throw errRes;
      const dias = new Set(ordenadas);
      const ocupa = (r, d) => (r.check_out > r.check_in ? d >= r.check_in && d < r.check_out : d === r.check_in);
      const comReserva = (reservas || []).filter((r) => [...dias].some((d) => ocupa(r, d)));
      if (comReserva.length > 0) {
        return res.status(409).json({
          error: `Há ${comReserva.length} reserva(s) nestes dias. O bloqueio não as cancela.`,
          code: 'BLOCK_HAS_BOOKINGS',
          reservas: comReserva.length,
        });
      }
    }

    const rows = dates.map((date) => ({ unit_id, date, reason: reason || null }));

    const { data, error } = await supabaseAdmin
      .from('blocked_dates')
      .upsert(rows, { onConflict: 'unit_id,date' })
      .select();

    if (error) throw error;
    avisarGyg(unit_id);

    return res.status(201).json({ data, message: `${data.length} data(s) bloqueada(s)` });
  } catch (err) {
    next(err);
  }
}

async function eliminarBloqueio(req, res, next) {
  try {
    /* blocked_dates nao tem operator_id proprio -- sem este join, qualquer
       operador autenticado conseguia apagar o bloqueio de outro operador
       só por adivinhar/conhecer o id (sem isolamento nenhum). */
    const { data: bloqueio } = await supabaseAdmin
      .from('blocked_dates')
      .select('id, unit_id, units!inner(operator_id)')
      .eq('id', req.params.id)
      .eq('units.operator_id', req.operator.id)
      .maybeSingle();

    if (!bloqueio) {
      return res.status(404).json({ error: 'Bloqueio não encontrado', code: 'NOT_FOUND' });
    }

    const { error } = await supabaseAdmin
      .from('blocked_dates')
      .delete()
      .eq('id', req.params.id);

    if (error) throw error;
    avisarGyg(bloqueio.unit_id);

    return res.json({ data: null, message: 'Bloqueio removido' });
  } catch (err) {
    next(err);
  }
}

module.exports = { getCalendar, criarBloqueio, eliminarBloqueio };
