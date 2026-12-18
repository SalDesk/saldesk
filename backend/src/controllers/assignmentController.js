const { supabaseAdmin } = require('../config/supabase');
const { emitToOperator } = require('../services/socketService');
const { notifyStaff } = require('../services/pushService');

/* O colaborador segue os passos (confirmar, iniciar, concluir); o operador, no quadro de tarefas, pode
   saltar directamente para iniciar ou concluir. */
const TRANSITIONS_OPERADOR = {
  pending:     ['confirmed', 'in_progress', 'completed', 'cancelled'],
  confirmed:   ['in_progress', 'completed', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
};
/* Papeis de uma atribuicao: guia e condutor no servico; 'task' e uma tarefa de preparacao do quadro de
   tarefas (nao e um tour: nao conta no historial do guia nem nos trabalhos concluidos). */
const PAPEIS = ['guide', 'driver', 'task'];
/* Servico sem duracao gravada: conta 2 horas */
const DURACAO_OMISSAO_MIN = 120;

const TRANSITIONS = {
  pending:     ['confirmed','cancelled'],
  confirmed:   ['in_progress','cancelled'],
  in_progress: ['completed','cancelled'],
  completed:   [],
  cancelled:   [],
};

async function listar(req, res, next) {
  try {
    const { status, staff_id, date_from, date_to } = req.query;
    let q = supabaseAdmin
      .from('job_assignments')
      .select('*, staff(name, role, photo_url), reservations(check_in, check_out, customer_name, total_price, units(name, unit_type))')
      .eq('operator_id', req.operator.id)
      .order('created_at', { ascending: false });
    if (status)    q = q.eq('status', status);
    if (staff_id)  q = q.eq('staff_id', staff_id);
    if (date_from) q = q.gte('created_at', date_from);
    if (date_to)   q = q.lte('created_at', date_to);
    const { data, error } = await q;
    if (error) throw error;
    return res.json({ data, message: 'Atribuições listadas' });
  } catch (err) { next(err); }
}

const diaSeguinte = (dia) => {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
/* Dias da reserva: check_in <= dia < check_out; com check_out igual ao check_in, so esse dia */
const inicioDias = (r) => String(r.check_in).slice(0, 10);
function fimDias(r) {
  const inicio = inicioDias(r);
  const fim = r.check_out ? String(r.check_out).slice(0, 10) : inicio;
  return fim > inicio ? fim : diaSeguinte(inicio);
}
const minutos = (hora) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hora || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/* Duas reservas ocupam a mesma pessoa: partilham um dia e, se as duas tem hora, as janelas (hora de inicio
   + duracao) cruzam-se; sem hora numa delas, o mesmo dia ja chega. */
function servicosCruzam(a, b) {
  if (!(inicioDias(a) < fimDias(b) && inicioDias(b) < fimDias(a))) return false;
  const ia = minutos(a.start_time);
  const ib = minutos(b.start_time);
  if (ia === null || ib === null) return true;
  const fa = ia + (Number(a.duration_minutes) || DURACAO_OMISSAO_MIN);
  const fb = ib + (Number(b.duration_minutes) || DURACAO_OMISSAO_MIN);
  return ia < fb && ib < fa;
}

/* Reserva, pessoas e viatura tem de ser deste operador e estar em condicoes. diaDoServico: e um trabalho no
   dia da reserva (nao uma tarefa de preparacao), por isso conta a disponibilidade e nao se repete a pessoa. */
async function prepararAtribuicao(operatorId, { reservationId, staffIds, vehicleId, diaDoServico }) {
  const falha = (status, code, error) => ({ falha: { status, body: { error, code } } });
  const { data: reserva, error: erroReserva } = await supabaseAdmin.from('reservations')
    .select('id, status, check_in, check_out, start_time, duration_minutes, customer_name, units(name)')
    .eq('id', reservationId).eq('operator_id', operatorId).maybeSingle();
  if (erroReserva) throw erroReserva;
  if (!reserva) return falha(404, 'NOT_FOUND', 'Reserva não encontrada');
  if (reserva.status === 'cancelled') return falha(400, 'RESERVATION_CANCELLED', 'Esta reserva está cancelada');

  if (vehicleId) {
    const { data: viatura, error: erroViatura } = await supabaseAdmin.from('fleet')
      .select('id').eq('id', vehicleId).eq('operator_id', operatorId).maybeSingle();
    if (erroViatura) throw erroViatura;
    if (!viatura) return falha(404, 'NOT_FOUND', 'Viatura não encontrada');
  }

  const ids = [...new Set(staffIds.filter(Boolean))];
  if (!ids.length) return { reserva, pessoas: [] };
  const { data: pessoas, error } = await supabaseAdmin.from('staff').select('*').eq('operator_id', operatorId).in('id', ids);
  if (error) throw error;
  if ((pessoas || []).length !== ids.length) return falha(404, 'NOT_FOUND', 'Colaborador não encontrado');
  const inactivo = pessoas.find((p) => p.status !== 'active');
  if (inactivo) return falha(400, 'STAFF_INACTIVE', `${inactivo.name} está inactivo`);

  if (diaDoServico) {
    /* Indisponivel em qualquer dia da reserva, nao so no primeiro */
    const inicio = inicioDias(reserva);
    const fim = fimDias(reserva);
    const [ocupados, repetidos, noutros] = await Promise.all([
      supabaseAdmin.from('staff_availability').select('staff_id, date').eq('operator_id', operatorId)
        .gte('date', inicio).lt('date', fim).eq('is_available', false).in('staff_id', ids),
      supabaseAdmin.from('job_assignments').select('staff_id').eq('operator_id', operatorId)
        .eq('reservation_id', reservationId).neq('status', 'cancelled').in('staff_id', ids),
      /* Servicos das mesmas pessoas noutras reservas que tocam estes dias (o cruzamento de horas ve-se aqui) */
      supabaseAdmin.from('job_assignments')
        .select('staff_id, role, reservation_id, reservations!inner(status, check_in, check_out, start_time, duration_minutes)')
        .eq('operator_id', operatorId).neq('reservation_id', reservationId).neq('status', 'cancelled').in('staff_id', ids)
        .lt('reservations.check_in', fim).gte('reservations.check_out', inicio),
    ]);
    if (ocupados.error || repetidos.error || noutros.error) throw ocupados.error || repetidos.error || noutros.error;
    const nome = (linhas) => pessoas.find((p) => p.id === linhas[0].staff_id)?.name;
    if (ocupados.data.length) {
      const dia = [...ocupados.data].sort((x, y) => String(x.date).localeCompare(String(y.date)))[0].date;
      return falha(409, 'STAFF_UNAVAILABLE', `${nome(ocupados.data)} não está disponível em ${dia}`);
    }
    if (repetidos.data.length) return falha(409, 'ALREADY_ASSIGNED', `${nome(repetidos.data)} já está nesta reserva`);
    const cruzados = (noutros.data || []).filter((j) => j.role !== 'task' && j.reservations
      && j.reservations.status !== 'cancelled' && servicosCruzam(reserva, j.reservations));
    if (cruzados.length) {
      return falha(409, 'STAFF_DOUBLE_BOOKED', `${nome(cruzados)} já está noutro serviço a essa hora.`);
    }
  }
  return { reserva, pessoas };
}

/* O trabalho ja esta gravado: uma falha no aviso nunca o estraga */
async function avisarPessoas(pessoas, reserva) {
  await Promise.all(pessoas.map(async (p) => {
    try {
      await notifyStaff(p, {
        title: 'Novo trabalho atribuído',
        body:  `${reserva.units?.name || 'Reserva'} — ${reserva.customer_name} (${reserva.check_in})`,
        tag:   'new_assignment',
        url:   '/staff/jobs',
      });
    } catch (err) { console.error('[Assignments] Aviso não enviado:', err.message); }
  }));
}

async function criar(req, res, next) {
  try {
    const { reservation_id, staff_id, earnings_amount, notes_manager, role } = req.body;
    if (!reservation_id) return res.status(400).json({ error: 'Escolha a reserva', code: 'MISSING_FIELDS' });
    const papel = role === undefined || role === null || role === '' ? 'guide' : role;
    if (!PAPEIS.includes(papel)) return res.status(400).json({ error: 'Papel inválido', code: 'INVALID_VALUE' });
    const ganho = Number(earnings_amount || 0);
    if (!(ganho >= 0)) return res.status(400).json({ error: 'Valor inválido', code: 'INVALID_AMOUNT' });

    const { falha, reserva, pessoas } = await prepararAtribuicao(req.operator.id, {
      reservationId: reservation_id, staffIds: [staff_id], diaDoServico: !notes_manager && papel !== 'task',
    });
    if (falha) return res.status(falha.status).json(falha.body);

    const { data, error } = await supabaseAdmin
      .from('job_assignments')
      .insert({
        reservation_id, staff_id: staff_id || null, operator_id: req.operator.id, status: 'pending',
        earnings_amount: ganho, notes_manager: notes_manager || null, role: papel,
      })
      .select('*, staff(name, role), reservations(check_in, check_out, customer_name, units(name))')
      .single();
    if (error) throw error;

    emitToOperator(req.operator.id, 'assignment:new', data);
    await avisarPessoas(pessoas, reserva);
    return res.status(201).json({ data, message: 'Atribuição criada' });
  } catch (err) { next(err); }
}

async function mudarStatus(req, res, next) {
  try {
    const { status, notes_staff, notes_manager } = req.body;
    const { data: current } = await supabaseAdmin
      .from('job_assignments').select('*, staff(*), reservations(status)').eq('id', req.params.id).single();
    if (!current) return res.status(404).json({ error: 'Não encontrada', code: 'NOT_FOUND' });

    const isOwnerOperator = req.operator && current.operator_id === req.operator.id;
    const isOwnerStaff    = req.staff && current.staff_id === req.staff.id;
    if (!isOwnerOperator && !isOwnerStaff) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }

    const passos = isOwnerOperator ? TRANSITIONS_OPERADOR : TRANSITIONS;
    if (!passos[current.status]?.includes(status)) {
      return res.status(400).json({ error: `Transição ${current.status} -> ${status} inválida`, code: 'INVALID_TRANSITION' });
    }
    /* Reserva cancelada: o servico nao se inicia nem se conclui (cancelar a atribuicao continua possivel) */
    if (['in_progress', 'completed'].includes(status) && current.reservations?.status === 'cancelled') {
      return res.status(409).json({ error: 'Esta reserva está cancelada', code: 'RESERVATION_CANCELLED' });
    }

    const updates = { status, updated_at: new Date().toISOString() };
    if (notes_staff)   updates.notes_staff   = notes_staff;
    if (notes_manager && isOwnerOperator) updates.notes_manager = notes_manager;
    if (status === 'confirmed')   updates.confirmed_at  = new Date().toISOString();
    if (status === 'in_progress') updates.started_at    = new Date().toISOString();
    if (status === 'completed')   updates.completed_at  = new Date().toISOString();

    /* So muda se o estado ainda for o que se leu: dois cliques seguidos nao contam o trabalho duas vezes */
    const { data, error } = await supabaseAdmin
      .from('job_assignments').update(updates).eq('id', req.params.id).eq('status', current.status)
      .select('*, staff(name, role), reservations(check_in, check_out, customer_name, units(name))').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(409).json({ error: 'O estado mudou entretanto. Actualize a página.', code: 'STATUS_CHANGED' });

    /* So os servicos contam como trabalhos concluidos; as tarefas do quadro nao */
    if (status === 'completed' && current.staff_id && current.role !== 'task') {
      const { data: pessoa, error: erroPessoa } = await supabaseAdmin
        .from('staff').select('total_jobs_completed').eq('id', current.staff_id).maybeSingle();
      const { error: erroContador } = erroPessoa ? { error: erroPessoa } : await supabaseAdmin.from('staff').update({
        total_jobs_completed: (pessoa?.total_jobs_completed || 0) + 1,
        updated_at: new Date().toISOString(),
      }).eq('id', current.staff_id);
      if (erroContador) console.error('[Assignments] Contador de trabalhos não actualizado:', erroContador.message);
    }

    emitToOperator(current.operator_id, 'assignment:updated', data);
    return res.json({ data, message: `Estado actualizado para ${status}` });
  } catch (err) { next(err); }
}

async function criarComposta(req, res, next) {
  try {
    const { reservation_id, vehicle_id, guide_id, driver_id } = req.body;
    if (!reservation_id || !guide_id || !driver_id) {
      return res.status(400).json({ error: 'Escolha a reserva, o guia e o condutor', code: 'MISSING_FIELDS' });
    }
    const { falha, reserva, pessoas } = await prepararAtribuicao(req.operator.id, {
      reservationId: reservation_id, staffIds: [guide_id, driver_id], vehicleId: vehicle_id, diaDoServico: true,
    });
    if (falha) return res.status(falha.status).json(falha.body);

    const isCombined = guide_id === driver_id;
    const rows = [];

    if (isCombined) {
      rows.push({
        reservation_id, vehicle_id: vehicle_id || null,
        staff_id: guide_id,
        operator_id: req.operator.id,
        role: 'guide',
        role_combined: true,
        status: 'pending',
      });
    } else {
      rows.push({
        reservation_id, vehicle_id: vehicle_id || null,
        staff_id: guide_id,
        operator_id: req.operator.id,
        role: 'guide',
        role_combined: false,
        status: 'pending',
      });
      rows.push({
        reservation_id, vehicle_id: vehicle_id || null,
        staff_id: driver_id,
        operator_id: req.operator.id,
        role: 'driver',
        role_combined: false,
        status: 'pending',
      });
    }

    const { data, error } = await supabaseAdmin
      .from('job_assignments')
      .insert(rows)
      .select('*, staff(name, role), reservations(check_in, check_out, customer_name, units(name)), fleet(name, type)');
    if (error) throw error;

    (data || []).forEach((linha) => emitToOperator(req.operator.id, 'assignment:new', linha));
    await avisarPessoas(pessoas, reserva);
    return res.status(201).json({ data, message: 'Atribuição criada' });
  } catch (err) { next(err); }
}

async function actualizarNotas(req, res, next) {
  try {
    const { notes_staff } = req.body;
    if (!notes_staff) return res.status(400).json({ error: 'Escreva a nota', code: 'MISSING_FIELDS' });

    const { data: current } = await supabaseAdmin
      .from('job_assignments').select('staff_id, operator_id').eq('id', req.params.id).single();
    if (!current) return res.status(404).json({ error: 'Não encontrada', code: 'NOT_FOUND' });

    const isOwnerOperator = req.operator && current.operator_id === req.operator.id;
    const isOwnerStaff    = req.staff && current.staff_id === req.staff.id;
    if (!isOwnerOperator && !isOwnerStaff) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }

    const { data, error } = await supabaseAdmin
      .from('job_assignments')
      .update({ notes_staff, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .select()
      .single();
    if (error) throw error;
    return res.json({ data, message: 'Nota guardada' });
  } catch (err) { next(err); }
}

async function getAvailableStaff(req, res, next) {
  try {
    const { date } = req.query;
    const { data: allStaff, error: erroStaff } = await supabaseAdmin
      .from('staff').select('id, name, role, photo_url, average_rating')
      .eq('operator_id', req.operator.id).eq('status', 'active');

    if (erroStaff) throw erroStaff;

    if (!date) return res.json({ data: allStaff || [], message: 'Staff listado' });

    const { data: unavailable, error: erroDisp } = await supabaseAdmin
      .from('staff_availability').select('staff_id').eq('operator_id', req.operator.id).eq('date', date).eq('is_available', false);

    if (erroDisp) throw erroDisp;

    const unavailableIds = new Set((unavailable || []).map((u) => u.staff_id));
    const available = (allStaff || []).filter((s) => !unavailableIds.has(s.id));
    return res.json({ data: available, message: 'Staff disponível' });
  } catch (err) { next(err); }
}

module.exports = { listar, criar, criarComposta, mudarStatus, actualizarNotas, getAvailableStaff };
