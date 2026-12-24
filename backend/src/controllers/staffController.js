const crypto = require('crypto');
const { supabaseAdmin } = require('../config/supabase');
const { enviarEmail } = require('../helpers/emailHelper');
const { staffInviteEmail } = require('../helpers/emailTemplates');
const { emailJaRegistado } = require('../helpers/erroContaExistente');
const {
  NOTA_AUSENCIA, erro, dataValida, fotoValida, FOTO_INVALIDA, camposColaborador, cargoForaDoPlano, limiteAtingido, temHistorico,
  contaSoDeColaborador, staffPertenceAoOperador,
} = require('../helpers/colaborador');

const responder = (res, falha) => res.status(falha.status).json(falha.body);
/* O que um colaborador pode ver dos colegas (chat da equipa): nunca contactos, comissao ou admissao */
const COLEGA = ['id', 'name', 'role', 'photo_url', 'status'];

async function listar(req, res, next) {
  try {
    const { status } = req.query;
    let q = supabaseAdmin
      .from('staff')
      .select('*')
      .eq('operator_id', req.operator?.id || req.staff?.operator_id)
      .order('name');
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw error;
    const lista = req.operator ? data : (data || []).map((c) => Object.fromEntries(COLEGA.map((k) => [k, c[k] ?? null])));
    return res.json({ data: lista, message: 'Colaboradores listados' });
  } catch (err) { next(err); }
}

async function obter(req, res, next) {
  try {
    const [staffRes, jobsRes] = await Promise.all([
      supabaseAdmin.from('staff').select('*').eq('id', req.params.id).eq('operator_id', req.operator.id).single(),
      supabaseAdmin.from('job_assignments').select('*, reservations(check_in, check_out, customer_name, units(name)), fleet(name, type)').eq('staff_id', req.params.id).eq('operator_id', req.operator.id).order('created_at', { ascending: false }).limit(20),
    ]);
    if (!staffRes.data) return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    return res.json({ data: { ...staffRes.data, jobs: jobsRes.data || [] }, message: 'Colaborador encontrado' });
  } catch (err) { next(err); }
}

async function criar(req, res, next) {
  try {
    const { campos, falha } = await camposColaborador(req.body, req.operator.id, { criar: true });
    if (falha) return responder(res, falha);
    const foraDoPlano = cargoForaDoPlano(req.operator, campos.role);
    if (foraDoPlano) return responder(res, foraDoPlano);
    const limite = await limiteAtingido(req.operator);
    if (limite) return responder(res, limite);
    delete campos.status; // um colaborador novo entra sempre activo
    const { data, error } = await supabaseAdmin
      .from('staff')
      .insert({ skills: [], schedule: [], seller_tour_ids: [], ...campos, operator_id: req.operator.id })
      .select().single();
    if (error) throw error;
    return res.status(201).json({ data, message: 'Colaborador criado' });
  } catch (err) { next(err); }
}

async function actualizar(req, res, next) {
  try {
    const { data: actual, error: erroLer } = await supabaseAdmin
      .from('staff').select('id, email, role, status, user_id').eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
    if (erroLer) throw erroLer;
    if (!actual) return res.status(404).json({ error: 'Não encontrado', code: 'NOT_FOUND' });

    const { campos, falha } = await camposColaborador(req.body, req.operator.id);
    if (falha) return responder(res, falha);

    /* Com conta criada, a entrada continua a ser pelo email antigo: mudar so a ficha deixava a pessoa sem
       saber com que email entrar e sem receber a recuperacao da password. */
    if (actual.user_id && campos.email !== undefined) {
      if ((campos.email || '').toLowerCase() !== (actual.email || '').toLowerCase()) {
        return responder(res, erro(409, 'STAFF_EMAIL_LOCKED',
          'Este colaborador já tem conta de acesso com o email actual, por isso o email não pode ser alterado.'));
      }
      delete campos.email;
    }
    /* Passar a vendedor ou reactivar um vendedor; quem ja o era pode continuar a ser editado */
    const cargo = campos.role ?? actual.role;
    const reactiva = campos.status === 'active' && actual.status !== 'active';
    if (cargo !== actual.role || reactiva) {
      const foraDoPlano = cargoForaDoPlano(req.operator, cargo);
      if (foraDoPlano) return responder(res, foraDoPlano);
    }
    if (reactiva) {
      const limite = await limiteAtingido(req.operator);
      if (limite) return responder(res, limite);
    }

    const { data, error } = await supabaseAdmin
      .from('staff').update({ ...campos, updated_at: new Date().toISOString() })
      .eq('id', req.params.id).eq('operator_id', req.operator.id).select().single();
    if (error) throw error;
    return res.json({ data, message: 'Colaborador actualizado' });
  } catch (err) { next(err); }
}

async function eliminar(req, res, next) {
  try {
    const { data: staff, error: erroLer } = await supabaseAdmin
      .from('staff').select('id, user_id').eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
    if (erroLer) throw erroLer;
    if (!staff) return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    if (await temHistorico(staff.id)) {
      return responder(res, erro(409, 'STAFF_HAS_HISTORY',
        'Este colaborador tem trabalhos, salários, comissões ou vendas registados. Para não perder esse histórico, edite a ficha e mude o estado para inactivo.'));
    }

    const { error } = await supabaseAdmin.from('staff').delete().eq('id', staff.id).eq('operator_id', req.operator.id);
    if (error) throw error;

    /* Sem isto a conta ficava orfa e o mesmo email nunca mais podia receber acesso */
    if (staff.user_id && await contaSoDeColaborador(staff.user_id)) {
      const { error: erroConta } = await supabaseAdmin.auth.admin.deleteUser(staff.user_id);
      if (erroConta) console.error('[Staff] Conta de acesso não removida:', erroConta.message);
    }
    return res.json({ data: null, message: 'Colaborador eliminado' });
  } catch (err) { next(err); }
}

async function getJobs(req, res, next) {
  try {
    if (req.staff && req.staff.id !== req.params.id) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }
    let q = supabaseAdmin
      .from('job_assignments')
      .select('*, reservations(status, check_in, check_out, customer_name, total_price, units(name, unit_type)), fleet(name, type)')
      .eq('staff_id', req.params.id)
      .order('created_at', { ascending: false });
    if (req.operator) q = q.eq('operator_id', req.operator.id);
    const { data, error } = await q;
    if (error) throw error;
    return res.json({ data, message: 'Trabalhos listados' });
  } catch (err) { next(err); }
}

async function getEarnings(req, res, next) {
  try {
    if (req.staff && req.staff.id !== req.params.id) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }
    let q = supabaseAdmin
      .from('job_assignments')
      .select('earnings_amount, earnings_paid, completed_at')
      .eq('staff_id', req.params.id)
      .eq('status', 'completed');
    if (req.operator) q = q.eq('operator_id', req.operator.id);
    const { data, error } = await q;
    if (error) throw error;
    const total = (data || []).reduce((s, j) => s + Number(j.earnings_amount), 0);
    const paid  = (data || []).filter((j) => j.earnings_paid).reduce((s, j) => s + Number(j.earnings_amount), 0);
    return res.json({ data: { total, paid, pending: total - paid, jobs: data || [] }, message: 'Ganhos calculados' });
  } catch (err) { next(err); }
}

async function getAvailability(req, res, next) {
  try {
    if (req.staff && req.staff.id !== req.params.id) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }
    const operatorId = req.operator?.id || req.staff?.operator_id;
    if (!(await staffPertenceAoOperador(req.params.id, operatorId))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }
    const { from, to } = req.query;
    let q = supabaseAdmin.from('staff_availability').select('date, is_available, notes')
      .eq('staff_id', req.params.id).eq('operator_id', operatorId).order('date');
    if (dataValida(from)) q = q.gte('date', from);
    if (dataValida(to))   q = q.lte('date', to);
    const { data, error } = await q;
    if (error) throw error;
    const dias = (data || []).map((d) => ({
      date: d.date, is_available: d.is_available, on_leave: !d.is_available && d.notes === NOTA_AUSENCIA,
    }));
    return res.json({ data: dias, message: 'Disponibilidade listada' });
  } catch (err) { next(err); }
}

async function setAvailability(req, res, next) {
  try {
    if (req.staff && req.staff.id !== req.params.id) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }
    const { dates } = req.body;
    if (!Array.isArray(dates) || !dates.length) {
      return res.status(400).json({ error: 'Escolha pelo menos um dia', code: 'MISSING_FIELDS' });
    }
    if (dates.length > 366 || !dates.every((d) => dataValida(d?.date))) {
      return res.status(400).json({ error: 'Data inválida', code: 'INVALID_DATES' });
    }
    const operatorId = req.operator?.id || req.staff?.operator_id;
    if (!(await staffPertenceAoOperador(req.params.id, operatorId))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }

    const porData = [...new Map(dates.map((d) => [d.date, d])).values()];
    const livres = porData.filter((d) => d.is_available ?? true).map((d) => d.date);
    if (livres.length) {
      const { data: ausencias, error: erroAusencias } = await supabaseAdmin.from('staff_leave').select('start_date, end_date')
        .eq('staff_id', req.params.id).eq('operator_id', operatorId).eq('status', 'approved');
      if (erroAusencias) throw erroAusencias;
      if (livres.some((d) => (ausencias || []).some((l) => l.start_date <= d && d <= l.end_date))) {
        return res.status(409).json({ error: 'Um dos dias está dentro de férias ou ausência aprovada.', code: 'ON_LEAVE' });
      }
    }

    const rows = porData.map((d) => ({
      staff_id: req.params.id, operator_id: operatorId,
      date: d.date, is_available: d.is_available ?? true, notes: d.notes || null,
    }));
    const { data, error } = await supabaseAdmin
      .from('staff_availability').upsert(rows, { onConflict: 'staff_id,date' }).select();
    if (error) throw error;
    return res.json({ data, message: 'Disponibilidade actualizada' });
  } catch (err) { next(err); }
}

async function savePushSubscription(req, res, next) {
  try {
    const { subscription } = req.body;
    const { error } = await supabaseAdmin.from('staff').update({ push_subscription: subscription }).eq('id', req.params.id).eq('operator_id', req.operator.id);
    if (error) throw error;
    return res.json({ data: null, message: 'Subscrição push guardada' });
  } catch (err) { next(err); }
}

async function createAccount(req, res, next) {
  try {
    const { data: staff, error } = await supabaseAdmin
      .from('staff').select('*').eq('id', req.params.id).eq('operator_id', req.operator.id).single();
    if (error || !staff) return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    if (!staff.email) return res.status(400).json({ error: 'Colaborador precisa de email para criar conta', code: 'MISSING_EMAIL' });
    if (staff.status !== 'active') {
      return res.status(400).json({ error: 'Este colaborador está inactivo. Active-o antes de criar a conta de acesso.', code: 'STAFF_INACTIVE' });
    }
    if (staff.user_id) return res.status(400).json({ error: 'Conta já existe para este colaborador', code: 'ACCOUNT_EXISTS' });

    const tempPassword = crypto.randomBytes(18).toString('base64url');

    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email: staff.email,
      password: tempPassword,
      email_confirm: true,
      user_metadata: {
        role: 'STAFF',
        staff_id: staff.id,
        operator_id: req.operator.id,
        name: staff.name,
        staff_role: staff.role,
      },
    });
    if (createErr) {
      if (emailJaRegistado(createErr)) {
        return res.status(409).json({ error: 'Este email já está registado na SalDesk', code: 'EMAIL_EXISTS' });
      }
      throw createErr;
    }

    const { error: erroLigar } = await supabaseAdmin.from('staff')
      .update({ user_id: created.user.id, updated_at: new Date().toISOString() })
      .eq('id', staff.id);
    if (erroLigar) {
      /* Sem a ligacao a conta nao entra em lado nenhum e o email ficava ocupado */
      await supabaseAdmin.auth.admin.deleteUser(created.user.id);
      throw erroLigar;
    }

    /* A conta ja existe: uma falha no email nao a desfaz, mas a resposta di-lo. A pessoa pode sempre
       definir a password em "Esqueci-me da password". */
    let emailEnviado = false;
    try {
      const { data: link, error: erroLink } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery',
        email: staff.email,
        options: { redirectTo: 'https://app.saldesk.cv/reset-password' },
      });
      const endereco = link?.properties?.action_link;
      if (erroLink || !endereco) throw erroLink || new Error('link em falta');
      const { subject, html, text } = staffInviteEmail({
        name: staff.name,
        operatorName: req.operator.business_name || req.operator.name,
        link: endereco,
      });
      await enviarEmail({ to: staff.email, subject, html, text, segredos: [endereco] });
      emailEnviado = true;
    } catch (errEmail) {
      console.error('[Staff] Convite não enviado:', errEmail.message);
    }

    return res.status(201).json({
      data: { user_id: created.user.id, email_sent: emailEnviado },
      message: emailEnviado ? 'Conta criada e email enviado' : 'Conta criada, mas o email não foi enviado',
    });
  } catch (err) { next(err); }
}

async function obterPerfilProprio(req, res, next) {
  try {
    if (!req.staff) {
      return res.status(403).json({ error: 'Apenas colaboradores podem ver o próprio perfil', code: 'STAFF_ONLY' });
    }
    /* Nome do operador (gestor) -- usado pelo StaffChat para identificar a
       conversa com o gestor, que ate agora nao existia como contacto
       possivel do lado do colaborador (mensagens do gestor nunca tinham
       para onde ir na UI, ficavam invisiveis). */
    const { data: operador } = await supabaseAdmin
      .from('operators').select('name, business_name').eq('id', req.staff.operator_id).maybeSingle();
    return res.json({
      data: { ...req.staff, operator_name: operador?.business_name || operador?.name || null },
      message: 'Perfil encontrado',
    });
  } catch (err) { next(err); }
}

async function actualizarPerfilProprio(req, res, next) {
  try {
    if (!req.staff) {
      return res.status(403).json({ error: 'Apenas colaboradores podem editar o próprio perfil', code: 'STAFF_ONLY' });
    }
    const { phone, whatsapp, photo_url } = req.body;
    const updates = { updated_at: new Date().toISOString() };
    if (photo_url && !fotoValida(photo_url)) return responder(res, FOTO_INVALIDA);
    if (phone !== undefined)     updates.phone = String(phone || '').trim() || null;
    if (whatsapp !== undefined)  updates.whatsapp = String(whatsapp || '').trim() || null;
    if (photo_url !== undefined) updates.photo_url = photo_url || null;
    const { data, error } = await supabaseAdmin
      .from('staff')
      .update(updates)
      .eq('id', req.staff.id)
      .select()
      .single();
    if (error) throw error;
    return res.json({ data, message: 'Perfil actualizado' });
  } catch (err) { next(err); }
}

module.exports = { listar, obter, criar, actualizar, eliminar, getJobs, getEarnings, getAvailability, setAvailability, savePushSubscription, createAccount, obterPerfilProprio, actualizarPerfilProprio };
