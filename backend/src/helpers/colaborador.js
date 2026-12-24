const { supabaseAdmin } = require('../config/supabase');

/* Igual a STARTER_STAFF_LIMIT no ecra (pages/staff/shared.jsx). Contam os activos. */
const LIMITE_STARTER = 2;
/* O mesmo valor que CARGO_VENDEDOR no ecra: e este cargo que abre a app de venda na praia */
const CARGO_VENDEDOR = 'Vendedor de Praia';
const MAX_FOTO = 2.8 * 1024 * 1024; // 2 MB de imagem em base64
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* Nota dos dias que as ferias aprovadas marcam em staff_availability (os marcados a mao nao a tem) */
const NOTA_AUSENCIA = 'Férias/ausência';

const erro = (status, code, error) => ({ status, body: { error, code } });

/* 'AAAA-MM-DD' que existe mesmo no calendario */
function dataValida(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

const fotoValida = (v) => typeof v === 'string' && v.length <= MAX_FOTO
  && (/^https:\/\//i.test(v) || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(v));
const FOTO_INVALIDA = erro(400, 'INVALID_PHOTO', 'A foto tem de ser uma imagem JPG, PNG ou WebP até 2 MB.');

const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());

/* Campos de uma ficha prontos a gravar (so os que vieram no pedido), ou o erro a devolver.
   criar: nome e cargo tem de vir; ao editar, se vierem, nao podem ficar vazios. */
async function camposColaborador(body, operatorId, { criar = false } = {}) {
  const c = {};
  for (const campo of ['name', 'role']) {
    if (criar || body[campo] !== undefined) {
      c[campo] = texto(body[campo]);
      if (!c[campo]) return { falha: erro(400, 'MISSING_FIELDS', 'Nome e cargo são obrigatórios') };
    }
  }
  for (const campo of ['phone', 'whatsapp', 'email', 'seller_zone', 'photo_url', 'hire_date']) {
    if (body[campo] !== undefined) c[campo] = texto(body[campo]) || null;
  }
  if (c.email && !EMAIL.test(c.email)) return { falha: erro(400, 'INVALID_EMAIL', 'Email inválido') };
  if (c.photo_url && !fotoValida(c.photo_url)) return { falha: FOTO_INVALIDA };
  if (c.hire_date && !dataValida(c.hire_date)) return { falha: erro(400, 'INVALID_DATES', 'Data inválida') };

  if (body.status !== undefined) {
    if (!['active', 'inactive'].includes(body.status)) return { falha: erro(400, 'INVALID_STATUS', 'Estado inválido') };
    c.status = body.status;
  }
  if (body.commission_pct !== undefined) {
    const vazio = texto(body.commission_pct) === '';
    c.commission_pct = vazio ? null : Number(body.commission_pct);
    if (!vazio && !(c.commission_pct >= 0 && c.commission_pct <= 50)) {
      return { falha: erro(400, 'INVALID_COMMISSION', 'A comissão tem de estar entre 0 e 50%.') };
    }
  }
  for (const campo of ['skills', 'schedule']) {
    if (body[campo] !== undefined) {
      c[campo] = [...new Set((Array.isArray(body[campo]) ? body[campo] : []).map(texto).filter(Boolean))];
    }
  }
  /* Guia: idiomas que fala e apresentacao (aparecem no cartao da pagina Guias) */
  if (body.languages !== undefined) {
    const l = body.languages === null ? [] : body.languages;
    if (!Array.isArray(l) || l.length > 20 || l.some((x) => typeof x !== 'string' || x.trim().length > 30)) {
      return { falha: erro(400, 'INVALID_VALUE', 'Idiomas inválidos') };
    }
    c.languages = [...new Set(l.map(texto).filter(Boolean))];
  }
  if (body.bio !== undefined) {
    c.bio = texto(body.bio) || null;
    if (c.bio && c.bio.length > 1000) return { falha: erro(400, 'TOO_LONG', 'Apresentação demasiado longa') };
  }
  /* Servicos que vende (vendedor) e tours que faz (guia): so servicos do proprio operador */
  for (const campo of ['seller_tour_ids', 'tour_ids']) {
    if (body[campo] === undefined) continue;
    const ids = [...new Set((Array.isArray(body[campo]) ? body[campo] : []).map(String))];
    if (ids.length) {
      const { data, error } = await supabaseAdmin.from('units').select('id').eq('operator_id', operatorId).in('id', ids);
      if (error) throw error;
      if ((data || []).length !== ids.length) {
        return { falha: erro(400, 'INVALID_UNITS', 'Um dos serviços escolhidos não existe.') };
      }
    }
    c[campo] = ids;
  }
  return { campos: c };
}

/* O cargo de vendedor de praia so existe nos planos Pro e Business */
function cargoForaDoPlano(operator, cargo) {
  return operator.plan === 'starter' && cargo === CARGO_VENDEDOR
    ? erro(403, 'SELLER_PLAN', 'O cargo Vendedor de Praia está incluído nos planos Pro e Business.')
    : null;
}

/* Plano Starter com os lugares de colaborador activo todos ocupados */
async function limiteAtingido(operator) {
  if (operator.plan !== 'starter') return null;
  const { count, error } = await supabaseAdmin.from('staff').select('id', { count: 'exact', head: true })
    .eq('operator_id', operator.id).eq('status', 'active');
  if (error) throw error;
  return count >= LIMITE_STARTER
    ? erro(403, 'STAFF_LIMIT', `O plano Starter permite até ${LIMITE_STARTER} colaboradores activos.`)
    : null;
}

/* Trabalhos, salarios, comissoes ou vendas em nome do colaborador: eliminar apagava-os em cascata */
async function temHistorico(staffId) {
  const fontes = [
    ['job_assignments', 'staff_id'], ['salary_payments', 'staff_id'],
    ['seller_commissions', 'seller_id'], ['reservations', 'seller_id'],
  ];
  const respostas = await Promise.all(fontes.map(([tabela, coluna]) => supabaseAdmin
    .from(tabela).select('id', { count: 'exact', head: true }).eq(coluna, staffId)));
  const falhou = respostas.find((r) => r.error);
  if (falhou) throw falhou.error;
  return respostas.some((r) => r.count > 0);
}

/* A conta de acesso so serve o portal do colaborador: fica se a pessoa tambem for operador ou viajante */
async function contaSoDeColaborador(userId) {
  const respostas = await Promise.all(['operators', 'travelers'].map((tabela) => supabaseAdmin
    .from(tabela).select('id', { count: 'exact', head: true }).eq('user_id', userId)));
  return respostas.every((r) => !r.error && r.count === 0);
}

/* requireOperatorOrStaff so confirma que existe ALGUM operador/colaborador autenticado, nunca que o :id
   do URL pertence a esse operador: confirmar sempre antes de ler ou escrever em nome dessa pessoa. */
async function staffPertenceAoOperador(staffId, operatorId) {
  if (!staffId || !operatorId) return false;
  const { data } = await supabaseAdmin
    .from('staff').select('id').eq('id', staffId).eq('operator_id', operatorId).maybeSingle();
  return !!data;
}

module.exports = {
  NOTA_AUSENCIA, erro, dataValida, fotoValida, FOTO_INVALIDA, camposColaborador, cargoForaDoPlano, limiteAtingido, temHistorico,
  contaSoDeColaborador, staffPertenceAoOperador,
};
