// Ofertas de parceiro: o operador partilha passeios com parceiros SalDesk a um preco de parceiro.
const { supabaseAdmin } = require('../config/supabase');
const {
  parseUnitMeta, listarSlotsComDisponibilidade, slotJaComecou,
} = require('../helpers/bookingHelpers');
const { parceirosAceites } = require('../helpers/parceiros');

const BASES = ['per_person', 'per_booking'];

function getOperatorId(req) {
  return req.operator?.id;
}

function naoEncontrado(res) {
  return res.status(404).json({ error: 'Não encontrado', code: 'NOT_FOUND' });
}

// Data YYYY-MM-DD existente no calendario.
function dataValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const [a, m, d] = valor.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Unidade do operador (ou null).
async function unidadeDoOperador(unitId, operatorId) {
  const { data, error } = await supabaseAdmin
    .from('units').select('id, name, description, status')
    .eq('id', unitId).eq('operator_id', operatorId).maybeSingle();
  if (error) throw error;
  return data || null;
}

async function obterOferta(req, res, next) {
  try {
    const operatorId = getOperatorId(req);
    const unidade = await unidadeDoOperador(req.params.unitId, operatorId);
    if (!unidade) return naoEncontrado(res);
    const { data, error } = await supabaseAdmin
      .from('partner_offers').select('*').eq('unit_id', unidade.id).eq('operator_id', operatorId).maybeSingle();
    if (error) throw error;
    res.json({ data: data || null });
  } catch (err) { next(err); }
}

async function guardarOferta(req, res, next) {
  try {
    const operatorId = getOperatorId(req);
    const unidade = await unidadeDoOperador(req.params.unitId, operatorId);
    if (!unidade) return naoEncontrado(res);

    const slots = parseUnitMeta(unidade).time_slots;
    const temLugares = Array.isArray(slots) && slots.some((s) => Number(s.capacity) > 0);
    if (!temLugares) {
      return res.status(400).json({ error: 'Para partilhar com parceiros, o passeio precisa de horários com lugares', code: 'PARTNER_OFFER_NEEDS_SLOTS' });
    }

    const { active, partner_price, price_basis, cancel_hours } = req.body || {};
    const preco = typeof partner_price === 'string' && partner_price.trim() === '' ? NaN : Number(partner_price);
    const horas = typeof cancel_hours === 'string' && cancel_hours.trim() === '' ? NaN : Number(cancel_hours);
    if (!Number.isFinite(preco) || preco < 0 || !BASES.includes(price_basis)
      || !Number.isInteger(horas) || horas < 0 || horas > 720) {
      return res.status(400).json({ error: 'Preço de parceiro, base ou prazo de cancelamento inválidos', code: 'PARTNER_OFFER_INVALID' });
    }

    const { data, error } = await supabaseAdmin
      .from('partner_offers')
      .upsert({
        operator_id: operatorId,
        unit_id: unidade.id,
        partner_price: Math.round(preco * 100) / 100,
        price_basis,
        cancel_hours: horas,
        active: active !== false,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'unit_id' })
      .select('*')
      .single();
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
}

// Ofertas activas de parceiros aceites, com vagas por horario no dia pedido.
async function disponiveis(req, res, next) {
  try {
    const operatorId = getOperatorId(req);
    const date = req.query?.date;
    if (!dataValida(date)) {
      return res.status(400).json({ error: 'Data inválida', code: 'INVALID_DATE' });
    }

    const parceiros = await parceirosAceites(operatorId);
    const ids = [...new Set(parceiros.map((p) => p.partner_operator_id))];
    if (ids.length === 0) return res.json({ data: { offers: [], other_currency_partners: [] } });

    const { data: ops, error: opsErr } = await supabaseAdmin
      .from('operators').select('id, name, currency').in('id', [operatorId, ...ids]);
    if (opsErr) throw opsErr;
    const porId = new Map((ops || []).map((o) => [o.id, o]));
    const minhaMoeda = porId.get(operatorId)?.currency;

    const mesmaMoeda = ids.filter((id) => porId.get(id) && porId.get(id).currency === minhaMoeda);
    const outraMoeda = ids.filter((id) => porId.get(id) && porId.get(id).currency !== minhaMoeda);
    const other_currency_partners = outraMoeda.map((id) => porId.get(id).name);
    if (mesmaMoeda.length === 0) return res.json({ data: { offers: [], other_currency_partners } });

    const { data: ofertas, error: ofErr } = await supabaseAdmin
      .from('partner_offers').select('*').in('operator_id', mesmaMoeda).eq('active', true);
    if (ofErr) throw ofErr;
    if (!ofertas || ofertas.length === 0) return res.json({ data: { offers: [], other_currency_partners } });

    const { data: unidades, error: unErr } = await supabaseAdmin
      .from('units').select('id, name, description, status')
      .in('id', ofertas.map((o) => o.unit_id)).eq('status', 'active');
    if (unErr) throw unErr;
    const unidadePorId = new Map((unidades || []).map((u) => [u.id, u]));

    const offers = [];
    for (const o of ofertas) {
      const unidade = unidadePorId.get(o.unit_id);
      if (!unidade) continue;
      const slotsCfg = (parseUnitMeta(unidade).time_slots || []).filter((s) => Number(s.capacity) > 0);
      if (slotsCfg.length === 0) continue;
      const calculados = await listarSlotsComDisponibilidade(supabaseAdmin, unidade.id, date, slotsCfg);
      const slots = calculados.map((s) => ({
        time: s.time,
        capacity: s.capacity,
        remaining: slotJaComecou(date, s.time) ? 0 : s.remaining,
      }));
      offers.push({
        id: o.id,
        unit_id: unidade.id,
        unit_name: unidade.name,
        partner_operator_id: o.operator_id,
        partner_name: porId.get(o.operator_id).name,
        partner_price: o.partner_price,
        price_basis: o.price_basis,
        cancel_hours: o.cancel_hours,
        slots,
      });
    }
    res.json({ data: { offers, other_currency_partners } });
  } catch (err) { next(err); }
}

module.exports = { obterOferta, guardarOferta, disponiveis };
