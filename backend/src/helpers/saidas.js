/* Saidas (actividade + data + hora) e pickups.
   As regras de lugares vivem na BD (migracao 085); aqui ficam a criacao da saida
   quando e precisa, a capacidade/estado aplicados as vagas, o pickup e o seu preco,
   e a traducao dos erros da BD. */
const { normalizarHora, parseUnitMeta, addDays } = require('./bookingHelpers');

const PAGINA = 1000; // maximo de linhas que o Supabase devolve por pedido

const ERROS_LUGAR = {
  DEPARTURE_FULL: { error: 'Esta saída já não tem lugares suficientes.', message_en: 'This departure no longer has enough places.' },
  PICKUP_FULL: { error: 'Este local de recolha já não tem lugares suficientes.', message_en: 'This pickup point no longer has enough places.' },
  DEPARTURE_CLOSED: { error: 'Esta saída está fechada.', message_en: 'This departure is closed.' },
  DEPARTURE_MISMATCH: { error: 'A reserva não corresponde à saída escolhida.', message_en: 'The booking does not match the chosen departure.' },
  CAPACITY_BELOW_BOOKED: { error: 'Os lugares não podem ficar abaixo dos que já estão reservados.', message_en: 'Places cannot go below those already booked.' },
};

// Codigos de erro de resolverPickup, com o texto para o cliente
const ERROS_PICKUP = {
  PICKUP_REQUIRED: { error: 'Escolha um local de recolha.', message_en: 'Please choose a pickup point.' },
  INVALID_PICKUP: { error: 'Este local de recolha não está disponível nesta actividade.', message_en: 'This pickup point is not available for this activity.' },
};

function arredondar(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function horaRecolha(startTime, minutesBefore) {
  const [h, m] = String(normalizarHora(startTime)).split(':').map(Number);
  const total = (((h * 60 + m - (Number(minutesBefore) || 0)) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/* Dia da recolha de uma reserva (YYYY-MM-DD). horaRecolha da a volta a meia-noite e nao ha coluna com o dia:
   uma hora de recolha depois da hora da saida quer dizer na vespera. */
function diaDaRecolha(date, pickupTime, startTime) {
  const recolha = normalizarHora(pickupTime);
  const saida = normalizarHora(startTime);
  return recolha && saida && recolha > saida ? addDays(date, -1) : date;
}

/* Base do preco do pickup, a partir do resultado de precoActividade: por viatura quando a propria
   reserva tem preco por viatura (privada, ou opcao por veiculo), senao por pessoa. So decide o
   preco: a opcao por veiculo continua a partilhar os lugares da saida. */
function basePickup(preco) {
  return preco && (preco.mode === 'private' || preco.vehicles != null) ? 'vehicle' : 'person';
}

// privado: cobrar por viatura (basePickup === 'vehicle'); sem viaturas conta 1.
function precoPickup(unitPickup, { pessoas, privado, viaturas } = {}) {
  const preco = Number(unitPickup?.price) || 0;
  const multiplicador = privado ? Math.max(1, Number(viaturas) || 1) : (Number(pessoas) || 0);
  return arredondar(preco * multiplicador);
}

function capacidadeEfectiva(slot, saida) {
  if (!saida) return { capacity: slot.capacity, closed: false };
  return { capacity: saida.capacity, closed: saida.status !== 'open' };
}

function erroDeLugar(error) {
  const texto = error && typeof error.message === 'string' ? error.message : '';
  const code = Object.keys(ERROS_LUGAR).find((c) => texto.includes(c));
  if (!code) return null;
  return { status: 409, code, ...ERROS_LUGAR[code] };
}

// consulta: funcao que devolve o pedido, sempre com uma ordem que nao muda entre paginas.
async function lerTudo(consulta) {
  const linhas = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await consulta().range(de, de + PAGINA - 1);
    if (error) throw error;
    linhas.push(...(data || []));
    if (!data || data.length < PAGINA) return linhas;
  }
}

async function saidasEmLote(supabase, unitId, dataInicio, dataFimExclusiva) {
  const saidas = await lerTudo(() => supabase.from('departures')
    .select('id, date, start_time, capacity, status, pickup_mode, capacity_custom')
    .eq('unit_id', unitId).gte('date', dataInicio).lt('date', dataFimExclusiva).order('id'));
  const mapa = {};
  for (const s of saidas) {
    const hora = normalizarHora(s.start_time);
    (mapa[s.date] = mapa[s.date] || {})[hora] = {
      id: s.id, capacity: s.capacity, status: s.status,
      pickup_mode: s.pickup_mode, capacity_custom: s.capacity_custom,
    };
  }
  return mapa;
}

async function obterOuCriarSaida(supabase, unit, meta, date, time) {
  if (!unit || !unit.uses_departures) return null;
  const hora = normalizarHora(time);
  const slot = (meta?.time_slots || []).find((s) => normalizarHora(s.time) === hora);
  if (!slot) {
    const err = new Error('INVALID_TIME_SLOT');
    err.code = 'INVALID_TIME_SLOT';
    throw err;
  }
  const colunas = 'id, operator_id, unit_id, date, start_time, capacity, status, pickup_mode, capacity_custom';
  const procurar = () => supabase.from('departures').select(colunas)
    .eq('unit_id', unit.id).eq('date', date).eq('start_time', hora).maybeSingle();

  const existente = await procurar();
  if (existente.error) throw existente.error;
  if (existente.data) return existente.data;

  const { error: eUp } = await supabase.from('departures').upsert({
    operator_id: unit.operator_id, unit_id: unit.id, date, start_time: hora,
    capacity: slot.capacity, pickup_mode: unit.pickup_mode || 'shared',
  }, { onConflict: 'unit_id,date,start_time', ignoreDuplicates: true });
  if (eUp) throw eUp;
  const { data, error } = await procurar();
  if (error) throw error;
  return data;
}

/* Reserva que volta a ocupar lugar (estava cancelada) e ainda nao tem saida: { departure_id } para juntar
   ao update que muda o estado, e assim o gatilho da 085 decide se cabe. {} quando nao ha nada a juntar:
   ja tem saida, a actividade nao usa saidas, ou a hora nao e um dos horarios. */
async function saidaAoRepor(supabase, reserva) {
  if (reserva.departure_id || !reserva.start_time) return {};
  const { data: unit, error } = await supabase.from('units')
    .select('id, operator_id, description, uses_departures, pickup_mode')
    .eq('id', reserva.unit_id).eq('operator_id', reserva.operator_id).maybeSingle();
  if (error) throw error;
  try {
    const saida = await obterOuCriarSaida(supabase, unit, parseUnitMeta(unit), reserva.check_in, reserva.start_time);
    return saida ? { departure_id: saida.id } : {};
  } catch (err) {
    if (err.code !== 'INVALID_TIME_SLOT') throw err;
    return {};
  }
}

async function pickupsDaActividade(supabase, unitId, { saida, startTime, lang } = {}) {
  const { data: unit, error: eu } = await supabase.from('units')
    .select('operator_id, pickup_mode').eq('id', unitId).maybeSingle();
  if (eu) throw eu;
  if (!unit) return [];
  const { data, error } = await supabase.from('unit_pickups')
    .select('pickup_point_id, minutes_before, price, quota, sort, '
      + 'pickup_points!unit_pickups_point_fkey(name_pt, name_en, address, active)')
    .eq('unit_id', unitId).eq('operator_id', unit.operator_id).eq('active', true)
    .order('sort', { ascending: true });
  if (error) throw error;
  const activos = (data || []).filter((p) => p.pickup_points && p.pickup_points.active);

  let ocupados = {};
  const contaQuota = saida && saida.pickup_mode === 'quota';
  if (contaQuota) {
    const { data: reservas, error: er } = await supabase.from('reservations')
      .select('pickup_point_id, guests').eq('departure_id', saida.id)
      .in('status', ['pending', 'confirmed', 'checked_in']).not('pickup_point_id', 'is', null);
    if (er) throw er;
    ocupados = (reservas || []).reduce((acc, r) => {
      acc[r.pickup_point_id] = (acc[r.pickup_point_id] || 0) + r.guests;
      return acc;
    }, {});
  }
  const modoQuota = (saida ? saida.pickup_mode : unit.pickup_mode) === 'quota';

  return activos.map((p) => {
    const ponto = p.pickup_points;
    let remaining = null;
    if (modoQuota && p.quota != null) remaining = Math.max(0, p.quota - (ocupados[p.pickup_point_id] || 0));
    return {
      pickup_point_id: p.pickup_point_id,
      name: lang === 'en' && ponto.name_en ? ponto.name_en : ponto.name_pt,
      address: ponto.address || null,
      minutes_before: p.minutes_before,
      pickup_time: startTime ? horaRecolha(startTime, p.minutes_before) : null,
      price: Number(p.price),
      quota: p.quota,
      remaining,
    };
  });
}

// Sem startTime (actividade sem horarios) nao ha hora de recolha: pickup_time fica null.
async function resolverPickup(supabase, unit, meta, { pickupPointId, saida, startTime, pessoas, privado, viaturas } = {}) {
  const { data, error } = await supabase.from('unit_pickups')
    .select('pickup_point_id, minutes_before, price, quota, '
      + 'pickup_points!unit_pickups_point_fkey(name_pt, active)')
    .eq('unit_id', unit.id).eq('operator_id', unit.operator_id).eq('active', true);
  if (error) throw error;
  const activos = (data || []).filter((p) => p.pickup_points && p.pickup_points.active);

  if (!pickupPointId) {
    if (activos.length > 0 && !meta?.meeting_point) return { pickup: null, error: { code: 'PICKUP_REQUIRED' } };
    return { pickup: null };
  }
  const escolhido = activos.find((p) => p.pickup_point_id === pickupPointId);
  if (!escolhido) return { pickup: null, error: { code: 'INVALID_PICKUP' } };

  const pickup_price = Number(escolhido.price);
  return {
    pickup: {
      pickup_point_id: escolhido.pickup_point_id,
      pickup_name: escolhido.pickup_points.name_pt,
      pickup_time: startTime ? horaRecolha(startTime, escolhido.minutes_before) : null,
      pickup_price,
      pickup_total: precoPickup(escolhido, { pessoas, privado, viaturas }),
    },
  };
}

/* Quota do pickup numa saida em modo quota: a mesma conta do gatilho verificar_lugares_reserva (085),
   para recusar antes de mexer noutras reservas. excluir: ids que nao contam (lugares retidos do proprio
   cliente que esta reserva substitui). A corrida entre dois clientes continua a ser do gatilho. */
async function pickupTemLugar(supabase, saida, pickupPointId, pessoas, excluir = []) {
  if (!saida || saida.pickup_mode !== 'quota' || !pickupPointId) return true;
  const { data: ligacao, error } = await supabase.from('unit_pickups').select('quota')
    .eq('unit_id', saida.unit_id).eq('operator_id', saida.operator_id)
    .eq('pickup_point_id', pickupPointId).maybeSingle();
  if (error) throw error;
  if (!ligacao || ligacao.quota == null) return true;
  const { data: reservas, error: er } = await supabase.from('reservations').select('id, guests')
    .eq('departure_id', saida.id).eq('operator_id', saida.operator_id).eq('pickup_point_id', pickupPointId)
    .in('status', ['pending', 'confirmed', 'checked_in']);
  if (er) throw er;
  const ocupados = (reservas || []).filter((r) => !excluir.includes(r.id)).reduce((soma, r) => soma + r.guests, 0);
  return ocupados + (Number(pessoas) || 0) <= ligacao.quota;
}

module.exports = {
  lerTudo, horaRecolha, diaDaRecolha, basePickup, precoPickup, capacidadeEfectiva, saidasEmLote, obterOuCriarSaida, saidaAoRepor,
  erroDeLugar, pickupsDaActividade, resolverPickup, pickupTemLugar, ERROS_PICKUP,
};
