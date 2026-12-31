const { supabaseAdmin } = require('../config/supabase');
const { parseUnitMeta, normalizarHora, hojeEHoraCaboVerde, addDays } = require('../helpers/bookingHelpers');
const { lerTudo, obterOuCriarSaida, erroDeLugar } = require('../helpers/saidas');
const { ERROS_SAIDAS, horaValida, inteiro, unidadeDoOperador, linhasDeSaidas, ligarReservasExistentes } = require('../helpers/saidasActividade');
const { dataValida } = require('../helpers/reservaEstadia');
const { avisarGyg } = require('../services/gygAviso');

const MAX_DIAS = 62;

const recusar = (res, code, error, status = 400) => res.status(status).json({ error, code });

function recusarLugar(res, code) {
  const { status, ...corpo } = erroDeLugar({ message: code });
  return res.status(status).json(corpo);
}

/* Saidas gravadas de todas as actividades do operador que as usam, entre duas datas (incluidas) */
async function saidasGravadas(operatorId, from, to) {
  const actividades = await lerTudo(() => supabaseAdmin.from('units').select('id')
    .eq('operator_id', operatorId).eq('uses_departures', true).order('id'));
  if (!actividades.length) return [];
  const linhas = await lerTudo(() => supabaseAdmin.from('departures').select('unit_id, date, start_time, capacity, status')
    .eq('operator_id', operatorId).in('unit_id', actividades.map((u) => u.id)).gte('date', from).lte('date', to)
    .order('date').order('start_time').order('unit_id'));
  return linhas.map((s) => ({ ...s, start_time: normalizarHora(s.start_time) }));
}

/* GET /departures?unit_id&from&to: saidas de cada dia e horario, criadas ou nao. Responde tambem com as
   saidas desligadas na actividade. Sem unit_id: so as linhas gravadas, de todas (saidasGravadas). */
async function listar(req, res, next) {
  try {
    const { unit_id: unitId, from, to } = req.query;
    const deTodas = unitId === undefined;
    if (!deTodas && (typeof unitId !== 'string' || !unitId)) return recusar(res, 'MISSING_FIELDS', 'Indique a actividade');
    if (!dataValida(from) || !dataValida(to) || to < from) return recusar(res, 'INVALID_DATES', 'Datas inválidas');
    if (to >= addDays(from, MAX_DIAS)) return recusar(res, 'INVALID_RANGE', `O intervalo tem no máximo ${MAX_DIAS} dias`);

    const operatorId = req.operator?.id || req.staff?.operator_id;
    if (deTodas) return res.json({ data: await saidasGravadas(operatorId, from, to), message: 'Saídas listadas com sucesso' });

    const unit = await unidadeDoOperador(supabaseAdmin, operatorId, unitId);
    if (!unit) return recusar(res, 'NOT_FOUND', 'Unidade não encontrada', 404);

    return res.json({ data: await linhasDeSaidas(supabaseAdmin, unit, from, to), message: 'Saídas listadas com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function saidaExistente(unit, date, hora) {
  const { data, error } = await supabaseAdmin.from('departures').select('id, capacity, status')
    .eq('operator_id', unit.operator_id).eq('unit_id', unit.id).eq('date', date).eq('start_time', hora).maybeSingle();
  if (error) throw error;
  return data;
}

/* PATCH /departures { unit_id, date, start_time, capacity?, status? }: fecha, reabre ou muda os lugares de
   uma saida, criando-a se ainda nao existir. Se ficar aberta, liga-lhe as reservas e os retidos desse dia e
   hora que ainda nao tinham saida; warnings: os que continuam sem caber. */
async function mudar(req, res, next) {
  try {
    if (!req.operator) return recusar(res, 'OPERATOR_ONLY', 'Apenas operadores podem gerir saídas', 403);

    const { unit_id: unitId, date, start_time: startTime, capacity, status } = req.body;
    if (typeof unitId !== 'string' || !unitId || (capacity === undefined && status === undefined)) {
      return recusar(res, 'MISSING_FIELDS', 'Indique a actividade e o que quer mudar na saída');
    }
    if (!dataValida(date)) return recusar(res, 'INVALID_DATES', 'Data inválida');
    if (!horaValida(startTime)) return recusar(res, 'INVALID_TIME_SLOT', 'Horário inválido para esta actividade');
    if (status !== undefined && !['open', 'closed'].includes(status)) return recusar(res, 'INVALID_STATUS', 'Estado inválido');
    const lugares = inteiro(capacity, 1);
    if (capacity !== undefined && lugares === null) {
      return recusar(res, 'INVALID_CAPACITY', 'A capacidade tem de ser um número inteiro maior que zero');
    }

    const unit = await unidadeDoOperador(supabaseAdmin, req.operator.id, unitId);
    if (!unit) return recusar(res, 'NOT_FOUND', 'Unidade não encontrada', 404);
    if (!unit.uses_departures) return res.status(400).json({ ...ERROS_SAIDAS.DEPARTURES_OFF, code: 'DEPARTURES_OFF' });
    if (date < hojeEHoraCaboVerde().hoje) return recusar(res, 'DATE_IN_PAST', 'Não pode mudar saídas de dias que já passaram');

    const hora = normalizarHora(startTime);
    const linha = async () => (await linhasDeSaidas(supabaseAdmin, unit, date, date)).find((s) => s.start_time === hora);
    let saida = await saidaExistente(unit, date, hora);
    if (!saida) {
      try {
        saida = await obterOuCriarSaida(supabaseAdmin, unit, parseUnitMeta(unit), date, hora);
      } catch (err) {
        if (err.code !== 'INVALID_TIME_SLOT') throw err;
        return recusar(res, 'INVALID_TIME_SLOT', 'Horário inválido para esta actividade');
      }
    }
    if (saida.status === 'cancelled') return recusarLugar(res, 'DEPARTURE_CLOSED');
    /* O gatilho so conta as reservas ligadas a saida; as que ficaram por ligar tambem ocupam lugar */
    if (lugares !== null && lugares < saida.capacity) {
      const { booked, held } = await linha();
      if (booked + held > lugares) return recusarLugar(res, 'CAPACITY_BELOW_BOOKED');
    }

    const { data: mudada, error } = await supabaseAdmin.from('departures')
      .update({ ...(status ? { status } : {}), ...(lugares !== null ? { capacity: lugares, capacity_custom: true } : {}) })
      .eq('id', saida.id).eq('operator_id', unit.operator_id).neq('status', 'cancelled')
      .select('id, status').maybeSingle();
    if (error) {
      const recusa = erroDeLugar(error);
      if (recusa) return recusarLugar(res, recusa.code);
      throw error;
    }
    if (!mudada) return recusarLugar(res, 'DEPARTURE_CLOSED'); // cancelada entretanto
    avisarGyg(unit.id);

    const warnings = mudada.status === 'open'
      ? await ligarReservasExistentes(supabaseAdmin, unit, { saida: { id: saida.id, date, start_time: hora } })
      : [];
    return res.json({ data: await linha(), warnings, message: 'Saída actualizada com sucesso' });
  } catch (err) {
    next(err);
  }
}

module.exports = { listar, mudar };
