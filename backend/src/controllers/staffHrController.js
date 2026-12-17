const { supabaseAdmin } = require('../config/supabase');
const { NOTA_AUSENCIA, dataValida, staffPertenceAoOperador } = require('../helpers/colaborador');

const TIPOS_AUSENCIA = ['vacation', 'sick', 'maternity', 'paternity', 'unpaid', 'other'];
const DIA = 86400000;
const contarDias = (inicio, fim) => Math.round((Date.parse(fim) - Date.parse(inicio)) / DIA) + 1;
/* As ferias gastam dias uteis (segunda a sexta). Igual no ecra: frontend/src/utils/diasFerias.js */
const contarDiasUteis = (inicio, fim) => {
  let n = 0;
  for (let d = Date.parse(inicio); d <= Date.parse(fim); d += DIA) if (![0, 6].includes(new Date(d).getUTCDay())) n += 1;
  return n;
};
/* O endereco abre-se num link do painel: so http(s), nunca javascript: */
const ficheiroValido = (v) => typeof v === 'string' && /^https?:\/\//i.test(v);

function getOperatorId(req) {
  return req.operator?.id || req.staff?.operator_id;
}

/* Sugestao de dias de ferias a partir da data de admissao, seguindo a
   proporcao legal cabo-verdiana (22 dias / 12 meses trabalhados, ~1.83
   dias/mes) -- e so uma sugestao para pre-preencher o formulario, nunca
   substitui o entitled_days que o operador configurar. */
function suggestedLeaveDays(hireDate) {
  if (!hireDate) return null;
  const hire = new Date(hireDate);
  const now = new Date();
  let months = (now.getFullYear() - hire.getFullYear()) * 12 + (now.getMonth() - hire.getMonth());
  if (now.getDate() < hire.getDate()) months -= 1; // ainda nao completou o mes corrente
  return Math.min(22, Math.round(Math.max(0, months) * 22 / 12));
}

/* ══════════════════════════════════════════
   FERIAS / AUSENCIAS
══════════════════════════════════════════ */
async function listarFerias(req, res, next) {
  try {
    if (req.staff && req.staff.id !== req.params.id) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }
    const operatorId = getOperatorId(req);
    if (!(await staffPertenceAoOperador(req.params.id, operatorId))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }
    const { data, error } = await supabaseAdmin
      .from('staff_leave')
      .select('*')
      .eq('staff_id', req.params.id)
      .eq('operator_id', operatorId)
      .order('start_date', { ascending: false });
    if (error) throw error;
    return res.json({ data, message: 'Férias listadas' });
  } catch (err) { next(err); }
}

async function criarFerias(req, res, next) {
  try {
    if (req.staff && req.staff.id !== req.params.id) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }
    const operatorId = getOperatorId(req);
    if (!(await staffPertenceAoOperador(req.params.id, operatorId))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }
    const { type, start_date, end_date, notes } = req.body;
    if (!start_date || !end_date) {
      return res.status(400).json({ error: 'As datas de início e de fim são obrigatórias', code: 'MISSING_FIELDS' });
    }
    if (type && !TIPOS_AUSENCIA.includes(type)) {
      return res.status(400).json({ error: 'Tipo de ausência inválido', code: 'INVALID_LEAVE_TYPE' });
    }
    if (!dataValida(start_date) || !dataValida(end_date) || end_date < start_date || contarDias(start_date, end_date) > 366) {
      return res.status(400).json({
        error: 'Datas inválidas: o fim tem de ser igual ou posterior ao início, e o período até um ano.', code: 'INVALID_DATES',
      });
    }
    const { data: sobrepostas, error: erroSobrepostas } = await supabaseAdmin
      .from('staff_leave').select('id').eq('staff_id', req.params.id).eq('operator_id', operatorId)
      .in('status', ['pending', 'approved']).lte('start_date', end_date).gte('end_date', start_date);
    if (erroSobrepostas) throw erroSobrepostas;
    if ((sobrepostas || []).length) {
      return res.status(409).json({ error: 'Já existe um pedido para alguns destes dias.', code: 'LEAVE_OVERLAP' });
    }
    const { data, error } = await supabaseAdmin
      .from('staff_leave')
      .insert({
        operator_id: operatorId,
        staff_id: req.params.id,
        type: type || 'vacation',
        start_date, end_date,
        notes: notes || null,
        status: req.staff ? 'pending' : 'approved',
      })
      .select().single();
    if (error) throw error;

    if (data.status === 'approved') {
      await marcarIndisponivel(data);
    }
    return res.status(201).json({ data, message: 'Pedido de férias criado' });
  } catch (err) { next(err); }
}

async function actualizarEstadoFerias(req, res, next) {
  try {
    const { status } = req.body;
    if (!['approved', 'rejected', 'pending'].includes(status)) {
      return res.status(400).json({ error: 'Estado inválido', code: 'INVALID_STATUS' });
    }
    const { data: antes, error: erroLer } = await supabaseAdmin
      .from('staff_leave').select('id, status').eq('id', req.params.leaveId)
      .eq('staff_id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
    if (erroLer) throw erroLer;
    if (!antes) return res.status(404).json({ error: 'Não encontrado', code: 'NOT_FOUND' });

    const { data, error } = await supabaseAdmin
      .from('staff_leave')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', req.params.leaveId)
      .eq('staff_id', req.params.id)
      .eq('operator_id', req.operator.id)
      .select().single();
    if (error) throw error;

    if (status === 'approved') await marcarIndisponivel(data);
    else if (antes.status === 'approved') await libertarDias(data);
    return res.json({ data, message: 'Estado actualizado' });
  } catch (err) { next(err); }
}

/* Ao aprovar ferias, expande o periodo em linhas de staff_availability
   (is_available:false) -- mesma tecnica ja usada por StaffAvailability no
   StaffPortal.jsx -- para que escalas/job_assignments continuem a funcionar
   sem precisarem de saber nada sobre ferias. */
async function marcarIndisponivel(leave) {
  const rows = [];
  let d = new Date(leave.start_date + 'T00:00:00Z');
  const end = new Date(leave.end_date + 'T00:00:00Z');
  while (d <= end) {
    rows.push({
      staff_id: leave.staff_id,
      operator_id: leave.operator_id,
      date: d.toISOString().split('T')[0],
      is_available: false,
      notes: NOTA_AUSENCIA,
    });
    d = new Date(d.getTime() + 86400000);
  }
  if (rows.length) {
    const { error } = await supabaseAdmin.from('staff_availability').upsert(rows, { onConflict: 'staff_id,date' });
    if (error) throw error;
  }
}

/* Ferias aprovadas que deixam de o estar: retira os dias que elas marcaram (os marcados a mao tem outra
   nota) e volta a marcar os que pertencam a outra ausencia aprovada. */
async function libertarDias(leave) {
  const { error } = await supabaseAdmin.from('staff_availability').delete()
    .eq('staff_id', leave.staff_id).eq('operator_id', leave.operator_id).eq('notes', NOTA_AUSENCIA)
    .gte('date', leave.start_date).lte('date', leave.end_date);
  if (error) throw error;
  const { data: outras, error: erroOutras } = await supabaseAdmin.from('staff_leave').select('*')
    .eq('staff_id', leave.staff_id).eq('operator_id', leave.operator_id).eq('status', 'approved')
    .neq('id', leave.id).lte('start_date', leave.end_date).gte('end_date', leave.start_date);
  if (erroOutras) throw erroOutras;
  for (const outra of outras || []) await marcarIndisponivel(outra);
}

async function obterSaldoFerias(req, res, next) {
  try {
    if (req.staff && req.staff.id !== req.params.id) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }
    const operatorId = getOperatorId(req);
    if (!(await staffPertenceAoOperador(req.params.id, operatorId))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }
    const year = parseInt(req.query.year) || new Date().getFullYear();

    const respostas = await Promise.all([
      supabaseAdmin.from('staff_leave_balance').select('*')
        .eq('staff_id', req.params.id).eq('operator_id', operatorId).eq('year', year).maybeSingle(),
      supabaseAdmin.from('staff_leave').select('start_date, end_date')
        .eq('staff_id', req.params.id).eq('operator_id', operatorId).eq('status', 'approved').eq('type', 'vacation')
        .gte('end_date', `${year}-01-01`).lte('start_date', `${year}-12-31`),
      supabaseAdmin.from('staff').select('hire_date').eq('id', req.params.id).eq('operator_id', operatorId).maybeSingle(),
    ]);

    const falhou = respostas.find((r) => r.error);
    if (falhou) throw falhou.error;
    const [{ data: balance }, { data: approved }, { data: staffRow }] = respostas;

    /* So ferias (doenca, maternidade... nao gastam o direito) e so os dias que caem neste ano */
    const usedDays = (approved || []).reduce((sum, l) => sum + contarDiasUteis(
      l.start_date < `${year}-01-01` ? `${year}-01-01` : l.start_date,
      l.end_date > `${year}-12-31` ? `${year}-12-31` : l.end_date,
    ), 0);

    return res.json({
      data: {
        year,
        entitled_days: balance?.entitled_days ?? null,
        suggested_days: balance?.entitled_days == null ? suggestedLeaveDays(staffRow?.hire_date) : null,
        used_days: usedDays,
        remaining_days: balance ? Math.max(0, balance.entitled_days - usedDays) : null,
      },
      message: 'Saldo calculado',
    });
  } catch (err) { next(err); }
}

async function actualizarSaldoFerias(req, res, next) {
  try {
    const { year, entitled_days } = req.body;
    if (!year || entitled_days === undefined) {
      return res.status(400).json({ error: 'O ano e o número de dias são obrigatórios', code: 'MISSING_FIELDS' });
    }
    const ano = Number(year);
    const dias = entitled_days === null || entitled_days === '' ? NaN : Number(entitled_days);
    if (!Number.isInteger(ano) || ano < 2000 || ano > 2100 || !(dias >= 0 && dias <= 366)) {
      return res.status(400).json({ error: 'O número de dias tem de estar entre 0 e 366.', code: 'INVALID_DAYS' });
    }
    if (!(await staffPertenceAoOperador(req.params.id, req.operator.id))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }
    const { data, error } = await supabaseAdmin
      .from('staff_leave_balance')
      .upsert({
        operator_id: req.operator.id,
        staff_id: req.params.id,
        year: ano,
        entitled_days: dias,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'staff_id,year' })
      .select().single();
    if (error) throw error;
    return res.json({ data, message: 'Saldo de férias actualizado' });
  } catch (err) { next(err); }
}

/* ══════════════════════════════════════════
   DOCUMENTOS
══════════════════════════════════════════ */
async function listarDocumentos(req, res, next) {
  try {
    if (req.staff && req.staff.id !== req.params.id) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }
    const operatorId = getOperatorId(req);
    if (!(await staffPertenceAoOperador(req.params.id, operatorId))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }
    const { data, error } = await supabaseAdmin
      .from('staff_documents')
      .select('*')
      .eq('staff_id', req.params.id)
      .eq('operator_id', operatorId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return res.json({ data, message: 'Documentos listados' });
  } catch (err) { next(err); }
}

async function criarDocumento(req, res, next) {
  try {
    if (!(await staffPertenceAoOperador(req.params.id, req.operator.id))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }
    const { type, name, file_url, expiry_date } = req.body;
    if (!name || !file_url) {
      return res.status(400).json({ error: 'O nome e o ficheiro são obrigatórios', code: 'MISSING_FIELDS' });
    }
    if (!ficheiroValido(file_url)) return res.status(400).json({ error: 'Ficheiro inválido', code: 'INVALID_FILE' });
    if (expiry_date && !dataValida(expiry_date)) return res.status(400).json({ error: 'Data inválida', code: 'INVALID_DATES' });
    const { data, error } = await supabaseAdmin
      .from('staff_documents')
      .insert({
        operator_id: req.operator.id,
        staff_id: req.params.id,
        type: type || 'other',
        name, file_url,
        expiry_date: expiry_date || null,
      })
      .select().single();
    if (error) throw error;
    return res.status(201).json({ data, message: 'Documento guardado' });
  } catch (err) { next(err); }
}

async function eliminarDocumento(req, res, next) {
  try {
    const { error } = await supabaseAdmin
      .from('staff_documents')
      .delete()
      .eq('id', req.params.docId)
      .eq('staff_id', req.params.id)
      .eq('operator_id', req.operator.id);
    if (error) throw error;
    return res.json({ data: null, message: 'Documento eliminado' });
  } catch (err) { next(err); }
}

/* ══════════════════════════════════════════
   CERTIFICACOES
══════════════════════════════════════════ */
async function listarCertificacoes(req, res, next) {
  try {
    if (req.staff && req.staff.id !== req.params.id) {
      return res.status(403).json({ error: 'Acesso não autorizado', code: 'FORBIDDEN' });
    }
    const operatorId = getOperatorId(req);
    if (!(await staffPertenceAoOperador(req.params.id, operatorId))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }
    const { data, error } = await supabaseAdmin
      .from('staff_certifications')
      .select('*')
      .eq('staff_id', req.params.id)
      .eq('operator_id', operatorId)
      .order('expiry_date', { ascending: true, nullsFirst: false });
    if (error) throw error;
    return res.json({ data, message: 'Certificações listadas' });
  } catch (err) { next(err); }
}

async function criarCertificacao(req, res, next) {
  try {
    if (!(await staffPertenceAoOperador(req.params.id, req.operator.id))) {
      return res.status(404).json({ error: 'Colaborador não encontrado', code: 'NOT_FOUND' });
    }
    const { name, issuer, issued_date, expiry_date, file_url } = req.body;
    if (!name) return res.status(400).json({ error: 'O nome é obrigatório', code: 'MISSING_FIELDS' });
    if (file_url && !ficheiroValido(file_url)) return res.status(400).json({ error: 'Ficheiro inválido', code: 'INVALID_FILE' });
    if ([issued_date, expiry_date].some((d) => d && !dataValida(d))) {
      return res.status(400).json({ error: 'Data inválida', code: 'INVALID_DATES' });
    }
    const { data, error } = await supabaseAdmin
      .from('staff_certifications')
      .insert({
        operator_id: req.operator.id,
        staff_id: req.params.id,
        name, issuer: issuer || null,
        issued_date: issued_date || null,
        expiry_date: expiry_date || null,
        file_url: file_url || null,
      })
      .select().single();
    if (error) throw error;
    return res.status(201).json({ data, message: 'Certificação guardada' });
  } catch (err) { next(err); }
}

async function eliminarCertificacao(req, res, next) {
  try {
    const { error } = await supabaseAdmin
      .from('staff_certifications')
      .delete()
      .eq('id', req.params.certId)
      .eq('staff_id', req.params.id)
      .eq('operator_id', req.operator.id);
    if (error) throw error;
    return res.json({ data: null, message: 'Certificação eliminada' });
  } catch (err) { next(err); }
}

/* ══════════════════════════════════════════
   VISAO GERAL DE RH (operador)
══════════════════════════════════════════ */
async function obterVisaoGeralRH(req, res, next) {
  try {
    const operatorId = req.operator.id;
    const in30Days = new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0];

    const respostas = await Promise.all([
      supabaseAdmin.from('staff').select('id, name, role, photo_url, status')
        .eq('operator_id', operatorId).eq('status', 'active').order('name'),
      supabaseAdmin.from('staff_leave').select('*, staff(name)')
        .eq('operator_id', operatorId).eq('status', 'pending').order('start_date'),
      supabaseAdmin.from('staff_documents').select('*, staff(name)')
        .eq('operator_id', operatorId).not('expiry_date', 'is', null).lte('expiry_date', in30Days),
      supabaseAdmin.from('staff_certifications').select('*, staff(name)')
        .eq('operator_id', operatorId).not('expiry_date', 'is', null).lte('expiry_date', in30Days),
    ]);

    const falhou = respostas.find((r) => r.error);
    if (falhou) throw falhou.error;
    const [{ data: staffList }, { data: pendingLeave }, { data: docs }, { data: certs }] = respostas;

    const expiring = [
      ...(docs || []).map((d) => ({ ...d, kind: 'document', staff_name: d.staff?.name })),
      ...(certs || []).map((c) => ({ ...c, kind: 'certification', staff_name: c.staff?.name })),
    ].sort((a, b) => new Date(a.expiry_date) - new Date(b.expiry_date));

    return res.json({
      data: {
        staff: staffList || [],
        pending_leave: (pendingLeave || []).map((l) => ({ ...l, staff_name: l.staff?.name })),
        expiring,
      },
      message: 'Visão geral de RH',
    });
  } catch (err) { next(err); }
}

module.exports = {
  listarFerias, criarFerias, actualizarEstadoFerias, obterSaldoFerias, actualizarSaldoFerias,
  listarDocumentos, criarDocumento, eliminarDocumento,
  listarCertificacoes, criarCertificacao, eliminarCertificacao,
  obterVisaoGeralRH,
};
