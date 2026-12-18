const { supabaseAdmin } = require('../config/supabase');
const { hojeCaboVerde } = require('../helpers/pedidoAvaliacao');

function getOperatorId(req) {
  return req.operator?.id || req.staff?.operator_id;
}

const TRANSICOES = {
  received:  ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready:     ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

/* Origens validas de um pedido (mesma regra do CHECK orders_source_check) */
const ORIGENS = ['qr', 'staff', 'reservation'];

/* Pedidos ainda por acabar */
const POR_ACABAR = ['received', 'preparing', 'ready'];

/* Reservas que ja nao vao acontecer: os pre-pedidos delas nao vao para a cozinha */
const RESERVA_SEM_SERVICO = ['cancelled', 'no_show'];

const SELECT_PEDIDO = '*, units(name, description), order_items(*), reservations(check_in, start_time, status, party_size:guests)';

/* Dia seguinte a AAAA-MM-DD (as contas em UTC nao mudam de dia por causa do fuso) */
function diaSeguinte(dia) {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function diaValido(dia) {
  if (typeof dia !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dia)) return false;
  const d = new Date(`${dia}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dia;
}

const preparadoDeReservaSemServico = (o) => o.source === 'reservation' && RESERVA_SEM_SERVICO.includes(o.reservations?.status);

async function listar(req, res, next) {
  try {
    const { status, unit_id, date, source, recentes } = req.query;
    if (source !== undefined && !ORIGENS.includes(source)) {
      return res.status(400).json({ error: 'Origem inválida', code: 'INVALID_SOURCE' });
    }
    if (date !== undefined && !diaValido(date)) {
      return res.status(400).json({ error: 'Data inválida', code: 'INVALID_DATE' });
    }
    let q = supabaseAdmin
      .from('orders')
      .select(SELECT_PEDIDO)
      .eq('operator_id', getOperatorId(req))
      .order('created_at', { ascending: false })
      .limit(200);
    if (status)  q = q.eq('status', status);
    if (unit_id) q = q.eq('unit_id', unit_id);
    if (source)  q = q.eq('source', source);
    /* Dia de Cabo Verde (UTC-1), da meia-noite a meia-noite seguinte */
    if (date) {
      q = q.gte('created_at', `${date}T00:00:00-01:00`).lt('created_at', `${diaSeguinte(date)}T00:00:00-01:00`);
    }
    /* Vista da cozinha: tudo o que esta por acabar, de qualquer dia, e o que entrou hoje */
    if (recentes === '1' && !status && !date) {
      q = q.or(`status.in.(${POR_ACABAR.join(',')}),created_at.gte.${hojeCaboVerde()}T00:00:00-01:00`);
    }
    const { data, error } = await q;
    if (error) throw error;
    return res.json({ data: (data || []).filter((o) => !preparadoDeReservaSemServico(o)), message: 'Pedidos listados' });
  } catch (err) { next(err); }
}

async function mudarStatus(req, res, next) {
  try {
    const { status } = req.body;
    if (!Object.keys(TRANSICOES).includes(status)) {
      return res.status(400).json({ error: 'Status inválido', code: 'INVALID_STATUS' });
    }

    const { data: order } = await supabaseAdmin
      .from('orders')
      .select('status, source, reservations(status)')
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .maybeSingle();
    if (!order) return res.status(404).json({ error: 'Pedido não encontrado', code: 'NOT_FOUND' });

    /* Pre-pedido de uma reserva cancelada ou que faltou: so pode ser cancelado */
    if (status !== 'cancelled' && RESERVA_SEM_SERVICO.includes(order.reservations?.status)) {
      return res.status(409).json({ error: 'A reserva deste pedido foi cancelada', code: 'RESERVATION_CANCELLED' });
    }

    if (!TRANSICOES[order.status].includes(status)) {
      return res.status(400).json({ error: `Transição de "${order.status}" para "${status}" não permitida`, code: 'INVALID_TRANSITION' });
    }

    const { data, error } = await supabaseAdmin
      .from('orders')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', req.params.id)
      .eq('operator_id', getOperatorId(req))
      .eq('status', order.status) // outro colega pode ter mudado o pedido entretanto
      .select(SELECT_PEDIDO)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return res.status(409).json({ error: 'O pedido foi alterado entretanto. Actualize a lista.', code: 'ORDER_CHANGED' });
    }

    return res.json({ data, message: `Status actualizado para "${status}"` });
  } catch (err) { next(err); }
}

module.exports = { listar, mudarStatus };
