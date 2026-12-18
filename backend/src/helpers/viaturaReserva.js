const { supabaseAdmin } = require('../config/supabase');

/* Verifica a viatura escolhida para uma reserva: tem de ser do operador e nao pode estar
   noutra reserva (nao cancelada) no mesmo dia. Devolve null se esta tudo bem, ou
   { status, code, error } para responder ao pedido. Erros da BD sao lancados. */
async function verificarViatura({ operatorId, fleetId, checkIn, ignorarReservaId = null }) {
  if (!fleetId) return null;

  const { data: viatura, error: erroViatura } = await supabaseAdmin
    .from('fleet').select('id')
    .eq('id', fleetId).eq('operator_id', operatorId)
    .maybeSingle();
  if (erroViatura && erroViatura.code !== '22P02') throw erroViatura;
  if (!viatura) return { status: 400, code: 'INVALID_FLEET', error: 'Viatura inválida' };

  if (!checkIn) return null;
  let q = supabaseAdmin
    .from('reservations').select('id')
    .eq('operator_id', operatorId).eq('fleet_id', fleetId).eq('check_in', checkIn)
    .neq('status', 'cancelled');
  if (ignorarReservaId) q = q.neq('id', ignorarReservaId);
  const { data: ocupadas, error } = await q.limit(1);
  if (error) throw error;
  if (ocupadas?.length) return { status: 409, code: 'FLEET_UNAVAILABLE', error: 'Esta viatura já está ocupada nesse dia' };
  return null;
}

module.exports = { verificarViatura };
