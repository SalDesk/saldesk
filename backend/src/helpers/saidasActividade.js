/* Saidas e recolhas de uma actividade vistas pelo painel: a lista de saidas por dia, a ligacao das
   reservas que ja existem quando o operador liga as saidas, e os acertos quando muda os horarios.
   As regras de lugares continuam a ser dos gatilhos da 085; aqui so se traduz o que eles recusam. */
const {
  parseUnitMeta, normalizarHora, hojeEHoraCaboVerde, addDays, diasBloqueadosEmLote, precoActividade,
} = require('./bookingHelpers');
const { obterOuCriarSaida, saidasEmLote, pickupsDaActividade, basePickup, erroDeLugar } = require('./saidas');
const { dataValida } = require('./reservaEstadia');

const ESTADOS_ACTIVOS = ['pending', 'confirmed', 'checked_in'];
const MAX_INTEIRO = 2147483647; // integer do Postgres
const PAGINA = 1000; // maximo de linhas que o Supabase devolve por pedido

const ERROS_SAIDAS = {
  DEPARTURES_NEED_TIME_SLOTS: {
    error: 'Para gerir saídas, a actividade precisa de pelo menos um horário, e cada horário precisa de uma hora e de um número inteiro de lugares.',
    message_en: 'To manage departures, the activity needs at least one time slot, and every slot needs a time and a whole number of places.',
  },
  DEPARTURES_OFF: { error: 'Esta actividade não tem as saídas ligadas.', message_en: 'Departures are turned off for this activity.' },
};

const horaValida = (h) => typeof h === 'string' && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(h);

// Numero inteiro entre min e max, vindo como numero ou texto; senao null.
function inteiro(valor, min, max = MAX_INTEIRO) {
  const texto = typeof valor === 'number' || typeof valor === 'string' ? String(valor).trim() : '';
  if (!/^\d+$/.test(texto)) return null;
  const n = Number(texto);
  return n >= min && n <= max ? n : null;
}

const horariosDaFicha = (unit) => {
  const slots = parseUnitMeta(unit).time_slots;
  return Array.isArray(slots) ? slots : [];
};

// Com saidas: pelo menos um horario, e todos com hora valida e um numero inteiro de lugares.
function horariosServemSaidas(unit) {
  const slots = horariosDaFicha(unit);
  return slots.length > 0 && slots.every((s) => horaValida(s?.time) && inteiro(s.capacity, 1) !== null);
}

// 'HH:MM' -> lugares. Com a hora repetida vale o primeiro, como em obterOuCriarSaida.
function lugaresPorHora(unit) {
  const mapa = new Map();
  horariosDaFicha(unit).forEach((s) => {
    if (!horaValida(s?.time)) return;
    const hora = normalizarHora(s.time);
    if (!mapa.has(hora)) mapa.set(hora, Number(s.capacity) || 0);
  });
  return mapa;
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

// A unidade, se for deste operador; senao null (22P02: o id nem e um uuid).
async function unidadeDoOperador(supabase, operatorId, unitId) {
  const { data, error } = await supabase.from('units')
    .select('id, operator_id, base_price, capacity, description, uses_departures, pickup_mode')
    .eq('id', unitId).eq('operator_id', operatorId).maybeSingle();
  if (error && error.code !== '22P02') throw error;
  return data || null;
}

/* Ids dos retidos que ja deram uma reserva activa. As reservas anteriores a 085 nao tem ota_hold_id:
   para essas vale o reservation_id do retido. */
async function retidosComReserva(supabase, operatorId, retidos) {
  const activasPor = async (coluna, ids) => {
    if (!ids.length) return [];
    const { data, error } = await supabase.from('reservations').select('id, ota_hold_id')
      .eq('operator_id', operatorId).in(coluna, ids).in('status', ESTADOS_ACTIVOS);
    if (error) throw error;
    return data || [];
  };
  const [novas, antigas] = await Promise.all([
    activasPor('ota_hold_id', retidos.map((h) => h.id)),
    activasPor('id', retidos.map((h) => h.reservation_id).filter(Boolean)),
  ]);
  const comReserva = new Set(novas.map((r) => r.ota_hold_id));
  const reservas = new Set(antigas.map((r) => r.id));
  return new Set(retidos.filter((h) => comReserva.has(h.id) || reservas.has(h.reservation_id)).map((h) => h.id));
}

const chaveDaSaida = (dia, hora) => `${dia} ${normalizarHora(hora)}`;
const daUnidade = (supabase, unit, tabela, colunas) => supabase.from(tabela).select(colunas)
  .eq('operator_id', unit.operator_id).eq('unit_id', unit.id);

/* Pessoas por chaveDaSaida, de `de` ate antes de `fim`: { booked, held, private }. Conta pela data e hora,
   com ou sem departure_id, como o resto da app; um retido que ja deu reserva nao conta duas vezes. */
async function ocupacaoPorSaida(supabase, unit, de, fim) {
  const [reservas, retidos] = await Promise.all([
    lerTudo(() => daUnidade(supabase, unit, 'reservations', 'id, check_in, start_time, guests, is_group_booking')
      .in('status', ESTADOS_ACTIVOS).gte('check_in', de).lt('check_in', fim).order('id')),
    lerTudo(() => daUnidade(supabase, unit, 'ota_reservation_holds', 'id, reservation_id, check_in, start_time, participants, is_group_booking')
      .eq('status', 'held').gt('expires_at', new Date().toISOString()).gte('check_in', de).lt('check_in', fim).order('id')),
  ]);
  const convertidos = await retidosComReserva(supabase, unit.operator_id, retidos);

  const ocupacao = {};
  const soma = (r, campo, pessoas) => {
    const k = chaveDaSaida(r.check_in, r.start_time);
    const o = (ocupacao[k] = ocupacao[k] || { booked: 0, held: 0, private: false });
    o[campo] += Number(pessoas) || 0;
    if (r.is_group_booking) o.private = true;
  };
  reservas.forEach((r) => soma(r, 'booked', r.guests));
  retidos.filter((h) => !convertidos.has(h.id)).forEach((h) => soma(h, 'held', h.participants));
  return ocupacao;
}

/* Uma linha por dia e horario entre `de` e `ate` (inclusive), mais as saidas cuja hora ja saiu da ficha. */
async function linhasDeSaidas(supabase, unit, de, ate) {
  const fim = addDays(ate, 1);
  const [saidas, ocupacao, bloqueados] = await Promise.all([
    lerTudo(() => daUnidade(supabase, unit, 'departures', 'id, date, start_time, capacity, status, capacity_custom, pickup_mode')
      .gte('date', de).lt('date', fim).order('id')),
    ocupacaoPorSaida(supabase, unit, de, fim),
    diasBloqueadosEmLote(supabase, unit.id, de, fim),
  ]);

  const porSaida = Object.fromEntries(saidas.map((s) => [chaveDaSaida(s.date, s.start_time), s]));
  const horarios = lugaresPorHora(unit);
  const linhas = [];
  for (let dia = de; dia < fim; dia = addDays(dia, 1)) {
    const horas = new Set([...horarios.keys(), ...saidas.filter((s) => s.date === dia).map((s) => normalizarHora(s.start_time))]);
    for (const hora of [...horas].sort()) {
      const saida = porSaida[chaveDaSaida(dia, hora)];
      linhas.push({
        date: dia,
        start_time: hora,
        departure_id: saida?.id || null,
        capacity: saida ? saida.capacity : horarios.get(hora),
        status: saida?.status || 'open',
        capacity_custom: saida?.capacity_custom || false,
        pickup_mode: saida?.pickup_mode || unit.pickup_mode,
        booked: 0,
        held: 0,
        private: false,
        ...ocupacao[chaveDaSaida(dia, hora)],
        blocked: bloqueados.has(dia),
      });
    }
  }
  return linhas;
}

/* Retidos validos da GYG sem saida, menos os que ja deram uma reserva e os que substituem uma reserva
   existente (mudar quantidade): esses ficam sem saida, senao os lugares contavam em dobro. */
async function retidosPorLigar(supabase, unit, quais) {
  const retidos = await lerTudo(() => quais(supabase.from('ota_reservation_holds')
    .select('id, created_at, external_ref, reservation_id, check_in, start_time')
    .eq('operator_id', unit.operator_id).eq('unit_id', unit.id).eq('status', 'held')
    .gt('expires_at', new Date().toISOString()).is('departure_id', null)).order('id'));
  if (!retidos.length) return [];
  const referencias = [...new Set(retidos.map((h) => h.external_ref).filter(Boolean))];
  // Todos os retidos dessas referencias, em qualquer estado, incluindo os proprios
  const daReferencia = await lerTudo(() => supabase.from('ota_reservation_holds').select('id, external_ref, reservation_id')
    .eq('operator_id', unit.operator_id).in('external_ref', referencias).order('id'));
  const comReserva = await retidosComReserva(supabase, unit.operator_id, daReferencia);
  const ocupadas = new Set(daReferencia.filter((h) => comReserva.has(h.id)).map((h) => h.external_ref));
  return retidos.filter((h) => !ocupadas.has(h.external_ref));
}

/* Liga as saidas as reservas e aos retidos que ja existiam, uma linha de cada vez, da mais antiga para a
   mais nova, criando as saidas que faltam: sem departure_id o gatilho da 085 nao os conta. As que nao
   cabem ficam como estao e vem na lista devolvida. So toca no que ainda nao tem saida, por isso correr
   outra vez so acaba o que ficou a meio.
   desde: o primeiro dia a ver. saida { id, date, start_time }: so as desse dia e hora, ligadas a ela. */
async function ligarReservasExistentes(supabase, unit, { desde, saida }) {
  const quais = (consulta) => (saida
    ? consulta.eq('check_in', saida.date).eq('start_time', saida.start_time)
    : consulta.gte('check_in', desde));
  const reservas = await lerTudo(() => quais(supabase.from('reservations').select('id, created_at, check_in, start_time')
    .eq('operator_id', unit.operator_id).eq('unit_id', unit.id).in('status', ESTADOS_ACTIVOS)
    .is('departure_id', null)).order('id'));
  const retidos = await retidosPorLigar(supabase, unit, quais);
  const porLigar = [
    ...reservas.map((r) => ({ ...r, tabela: 'reservations', campo: 'reservation_id', estados: ESTADOS_ACTIVOS })),
    ...retidos.map((h) => ({ ...h, tabela: 'ota_reservation_holds', campo: 'hold_id', estados: ['held'] })),
  ].sort((a, b) => (a.created_at === b.created_at ? 0 : a.created_at < b.created_at ? -1 : 1));

  const meta = parseUnitMeta(unit);
  const horarios = lugaresPorHora(unit);
  const saidas = saida ? { [chaveDaSaida(saida.date, saida.start_time)]: saida.id } : {};
  const avisos = [];
  for (const linha of porLigar) {
    const hora = normalizarHora(linha.start_time) || null;
    const avisar = (code) => avisos.push({ [linha.campo]: linha.id, date: linha.check_in, start_time: hora, code });
    const chave = chaveDaSaida(linha.check_in, hora);
    if (!saidas[chave] && !horarios.has(hora)) {
      avisar('INVALID_TIME_SLOT');
      continue;
    }
    saidas[chave] = saidas[chave] || (await obterOuCriarSaida(supabase, unit, meta, linha.check_in, hora)).id;
    const { error } = await supabase.from(linha.tabela).update({ departure_id: saidas[chave] })
      .eq('id', linha.id).eq('operator_id', unit.operator_id).eq('unit_id', unit.id)
      .is('departure_id', null).in('status', linha.estados);
    const recusa = error && erroDeLugar(error);
    if (error && !recusa) throw error;
    if (recusa) avisar(recusa.code);
  }
  return avisos;
}

/* Saidas de hoje em diante que o operador nao mudou a mao passam a ter os lugares do seu horario. As que
   ja tem mais pessoas ficam como estao e vem na lista devolvida: contam tambem as reservas por ligar, que o
   gatilho nao ve. */
async function acertarCapacidades(supabase, unit, hoje) {
  const horarios = lugaresPorHora(unit);
  if (!horarios.size) return [];
  const saidas = await lerTudo(() => daUnidade(supabase, unit, 'departures', 'id, date, start_time, capacity')
    .eq('capacity_custom', false).gte('date', hoje).order('date').order('start_time'));
  const porAcertar = saidas
    .map((s) => ({ ...s, lugares: inteiro(horarios.get(normalizarHora(s.start_time)), 1) }))
    .filter((s) => s.lugares !== null && s.lugares !== s.capacity); // null: hora que saiu da ficha, ou horario sem lugares
  const aBaixar = porAcertar.filter((s) => s.lugares < s.capacity);
  const ocupacao = aBaixar.length
    ? await ocupacaoPorSaida(supabase, unit, aBaixar[0].date, addDays(aBaixar[aBaixar.length - 1].date, 1))
    : {};

  const avisos = [];
  for (const { lugares, ...saida } of porAcertar) {
    const avisar = (code) => avisos.push({ date: saida.date, start_time: normalizarHora(saida.start_time), code });
    const { booked, held } = ocupacao[chaveDaSaida(saida.date, saida.start_time)] || { booked: 0, held: 0 };
    if (lugares < saida.capacity && booked + held > lugares) {
      avisar('CAPACITY_BELOW_BOOKED');
      continue;
    }
    const { error: erro } = await supabase.from('departures').update({ capacity: lugares })
      .eq('id', saida.id).eq('operator_id', unit.operator_id).eq('capacity_custom', false);
    const recusa = erro && erroDeLugar(erro);
    if (erro && !recusa) throw erro;
    if (recusa) avisar(recusa.code);
  }
  return avisos;
}

/* Depois de gravar a ficha. Devolve os avisos para o operador. unit: a linha ja gravada.
   A capacidade acerta-se antes de ligar as reservas, para caberem as que cabem no horario novo. */
async function acertarSaidas(supabase, unit, { modo = false, horarios = false, ligar = false } = {}) {
  const { hoje } = hojeEHoraCaboVerde();
  const avisos = [];
  if (modo) {
    const { error } = await supabase.from('departures').update({ pickup_mode: unit.pickup_mode })
      .eq('operator_id', unit.operator_id).eq('unit_id', unit.id).gte('date', hoje);
    if (error) throw error;
  }
  if (horarios || ligar) avisos.push(...await acertarCapacidades(supabase, unit, hoje));
  if (ligar) avisos.push(...await ligarReservasExistentes(supabase, unit, { desde: hoje }));
  return avisos;
}

/* Data e hora opcionais das leituras de pickup e da cotacao. A hora so conta em actividades com
   horarios e tem de ser um deles. Devolve { date, startTime } ou { erro } (corpo do 400). */
function lerDataEHora(query, meta) {
  const date = query.date || null;
  if (date !== null && !dataValida(date)) {
    return { erro: { error: 'Data inválida', message_en: 'Invalid date', code: 'INVALID_DATES' } };
  }
  const slots = Array.isArray(meta.time_slots) ? meta.time_slots : [];
  if (!query.time || !slots.length) return { date, startTime: null };
  const slot = slots.find((s) => normalizarHora(s.time) === normalizarHora(query.time));
  if (!slot) {
    return { erro: { error: 'Horário inválido para esta actividade', message_en: 'Invalid time for this activity', code: 'INVALID_TIME_SLOT' } };
  }
  return { date, startTime: slot.time };
}

/* Locais de recolha para escolher numa reserva (pagina publica, painel e venda de praia).
   query: date, time, mode, option, lang. Devolve { data } ou { erro } (corpo do 400).
   So leitura: nunca cria a saida. remaining so tem valor quando a quota se aplica mesmo
   (actividade com saidas, em modo quota, com data e hora escolhidas). */
async function pickupsParaEscolher(supabase, unit, query) {
  const meta = parseUnitMeta(unit);
  const { date, startTime, erro } = lerDataEHora(query, meta);
  if (erro) return { erro };

  const comSaida = !!(unit.uses_departures && date && startTime);
  let saida = null;
  if (comSaida) {
    const saidas = await saidasEmLote(supabase, unit.id, date, addDays(date, 1));
    saida = (saidas[date] || {})[normalizarHora(startTime)] || null;
  }
  const pontos = await pickupsDaActividade(supabase, unit.id, { saida, startTime, lang: query.lang === 'en' ? 'en' : 'pt' });
  /* Com uma opcao escolhida manda a opcao, como na cotacao; sem opcao, o mode pedido */
  const mode = query.mode === 'private' ? 'private' : 'per_person';
  const optionId = typeof query.option === 'string' ? query.option.trim() : '';
  const preco = precoActividade(unit, meta, { adults: 1, mode, optionId });
  const priceBasis = basePickup(preco.option ? preco : { mode });
  return { data: pontos.map((p) => ({ ...p, remaining: comSaida ? p.remaining : null, price_basis: priceBasis })) };
}

module.exports = {
  ERROS_SAIDAS, horaValida, inteiro, horariosServemSaidas, unidadeDoOperador, linhasDeSaidas, ligarReservasExistentes,
  acertarSaidas, lerDataEHora, pickupsParaEscolher,
};
