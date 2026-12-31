const { supabaseAdmin } = require('../config/supabase');
const { hojeCaboVerde } = require('../helpers/pedidoAvaliacao');

function getOperatorId(req) {
  return req.operator?.id || req.staff?.operator_id;
}

async function listar(req, res, next) {
  try {
    const { data, error } = await supabaseAdmin
      .from('vouchers')
      .select('*')
      .eq('operator_id', getOperatorId(req))
      .order('created_at', { ascending: false });
    if (error) throw error;
    return res.json({ data, message: 'Vouchers listados' });
  } catch (err) { next(err); }
}

const TIPOS = ['percent', 'fixed'];
const VALOR_INVALIDO = { error: 'Valor inválido.', code: 'INVALID_VALUE' };
const vazio = (v) => v === undefined || v === null || v === '';

/* Tipo, desconto e validade que a base de dados (ou uma reserva) nao aceitaria */
function valoresInvalidos({ type, value, min_amount, max_uses, expires_at }) {
  if (!TIPOS.includes(type)) return true;
  if (!(Number(value) > 0) || !Number.isFinite(Number(value)) || (type === 'percent' && Number(value) > 100)) return true;
  if ([min_amount, max_uses].some((v) => !vazio(v) && !(Number(v) >= 0 && Number.isFinite(Number(v))))) return true;
  return !vazio(expires_at) && Number.isNaN(Date.parse(expires_at));
}

async function criar(req, res, next) {
  try {
    const { code, type, value, min_amount, expires_at, max_uses, unit_ids, active } = req.body;
    if (!code || !type || !value) {
      return res.status(400).json({ error: 'code, type e value são obrigatórios', code: 'MISSING_FIELDS' });
    }
    if (valoresInvalidos(req.body)) return res.status(400).json(VALOR_INVALIDO);
    const { data, error } = await supabaseAdmin
      .from('vouchers')
      .insert({
        operator_id: getOperatorId(req),
        code: String(code).trim().toUpperCase(),
        type,
        value: Number(value),
        min_amount: min_amount ? Number(min_amount) : 0,
        expires_at: expires_at || null,
        max_uses: max_uses ? Number(max_uses) : 0,
        unit_ids: unit_ids || [],
        active: active ?? true,
      })
      .select()
      .single();
    if (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'Já existe um voucher com este código', code: 'DUPLICATE_CODE' });
      }
      throw error;
    }
    return res.status(201).json({ data, message: 'Voucher criado' });
  } catch (err) { next(err); }
}

async function actualizar(req, res, next) {
  try {
    const { code, type, value, min_amount, expires_at, max_uses, unit_ids, active } = req.body;
    if ([type, value, min_amount, max_uses, expires_at].some((v) => v !== undefined)) {
      /* O tipo e o valor validam-se juntos: o que nao vem no pedido e o que esta gravado */
      const { data: actual, error: erroActual } = await supabaseAdmin
        .from('vouchers').select('type, value').eq('id', req.params.id).eq('operator_id', getOperatorId(req)).maybeSingle();
      if (erroActual) throw erroActual;
      if (!actual) return res.status(404).json({ error: 'Voucher não encontrado', code: 'NOT_FOUND' });
      if (valoresInvalidos({ ...req.body, type: type ?? actual.type, value: value ?? actual.value })) {
        return res.status(400).json(VALOR_INVALIDO);
      }
    }
    const updates = { updated_at: new Date().toISOString() };
    if (code !== undefined) updates.code = String(code).trim().toUpperCase();
    if (type !== undefined) updates.type = type;
    if (value !== undefined) updates.value = Number(value);
    if (min_amount !== undefined) updates.min_amount = Number(min_amount) || 0;
    if (expires_at !== undefined) updates.expires_at = expires_at || null;
    if (max_uses !== undefined) updates.max_uses = Number(max_uses) || 0;
    if (unit_ids !== undefined) updates.unit_ids = unit_ids;
    if (active !== undefined) updates.active = active;

    const { data, error } = await supabaseAdmin
      .from('vouchers')
      .update(updates)
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .select()
      .maybeSingle();
    if (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'Já existe um voucher com este código', code: 'DUPLICATE_CODE' });
      }
      throw error;
    }
    if (!data) return res.status(404).json({ error: 'Voucher não encontrado', code: 'NOT_FOUND' });
    return res.json({ data, message: 'Voucher actualizado' });
  } catch (err) { next(err); }
}

async function eliminar(req, res, next) {
  try {
    const { error } = await supabaseAdmin
      .from('vouchers')
      .delete()
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req));
    if (error) throw error;
    return res.json({ data: null, message: 'Voucher eliminado' });
  } catch (err) { next(err); }
}

/* Validacao usada no motor de reservas publico — devolve o desconto a
   aplicar sem expor detalhes do voucher a quem nao acertou o codigo. */
async function validarVoucher(operatorId, code, unitId, amount) {
  if (!code) return { valid: false };

  const { data: voucher } = await supabaseAdmin
    .from('vouchers')
    .select('*')
    .eq('operator_id', operatorId)
    .eq('code', String(code).trim().toUpperCase())
    .maybeSingle();

  /* error: portugues (pagina e painel); error_en: a mesma mensagem para a pagina em ingles */
  const recusa = (error, error_en) => ({ valid: false, error, error_en });
  if (!voucher) return recusa('Código inválido', 'Invalid code');
  if (!voucher.active) return recusa('Código inactivo', 'This code is no longer active');
  /* expires_at e uma data (ultimo dia valido): vale ate ao fim desse dia em Cabo Verde */
  if (voucher.expires_at && String(voucher.expires_at).slice(0, 10) < hojeCaboVerde()) return recusa('Código expirado', 'This code has expired');
  if (voucher.max_uses > 0 && voucher.uses_count >= voucher.max_uses) return recusa('Código esgotado', 'This code has been fully used');
  if (voucher.min_amount > 0 && amount < voucher.min_amount) return recusa(`Valor mínimo da reserva: ${voucher.min_amount}`, `Minimum booking amount: ${voucher.min_amount}`);
  if (voucher.unit_ids?.length > 0 && unitId && !voucher.unit_ids.includes(unitId)) return recusa('Código não aplicável a este serviço', 'This code does not apply to this service');

  const discount = voucher.type === 'percent' ? amount * (voucher.value / 100) : Math.min(voucher.value, amount);
  return { valid: true, voucherId: voucher.id, discount: Math.round(discount * 100) / 100 };
}

/* read-then-write (SELECT + UPDATE em dois passos) tinha uma corrida real:
   duas reservas concorrentes com o mesmo codigo de uso unico podiam ambas
   passar em validarVoucher() antes de qualquer uma gravar o incremento,
   furando max_uses. registar_uso_voucher() faz o incremento condicional ao
   limite numa UNICA instrucao SQL (atomico ao nivel da linha). */
async function registarUsoVoucher(voucherId) {
  const { data: aplicado, error } = await supabaseAdmin.rpc('registar_uso_voucher', { p_voucher_id: voucherId });
  if (error) throw error;
  if (!aplicado) console.error('[Voucher] Uso nao registado -- limite max_uses ja atingido na corrida:', voucherId);
}

/* Rota publica — permite ao cliente ver o desconto antes de confirmar a
   reserva. Nao regista uso (isso so acontece na criacao da reserva). */
async function validarVoucherPublico(req, res, next) {
  try {
    const { code, unit_id, amount } = req.body;
    if (!code || amount === undefined) {
      return res.status(400).json({ error: 'code e amount são obrigatórios', code: 'MISSING_FIELDS' });
    }
    const { data: operatorRow } = await supabaseAdmin
      .from('operators').select('id').eq('slug', req.params.slug).single();
    if (!operatorRow) return res.status(404).json({ error: 'Operador não encontrado', code: 'NOT_FOUND' });

    const resultado = await validarVoucher(operatorRow.id, code, unit_id, Number(amount));
    return res.json({ data: resultado, message: resultado.valid ? 'Código válido' : 'Código inválido' });
  } catch (err) { next(err); }
}

module.exports = { listar, criar, actualizar, eliminar, validarVoucher, registarUsoVoucher, validarVoucherPublico };
