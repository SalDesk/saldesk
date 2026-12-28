const { supabaseAdmin } = require('../config/supabase');
const { ERROS_PICKUP, lerTudo } = require('../helpers/saidas');
const { inteiro, unidadeDoOperador, ligarReservasExistentes, pickupsParaEscolher } = require('../helpers/saidasActividade');
const { hojeEHoraCaboVerde } = require('../helpers/bookingHelpers');

const CAMPOS = 'id, name_pt, name_en, address, lat, lng, active';
const MAX_NOME = 120;
const MAX_MORADA = 300;
const MAX_MINUTOS = 720;
const MAX_PRECO = 99999999.99; // numeric(10,2)

const recusar = (res, code, error, status = 400) => res.status(status).json({ error, code });
const soOperadores = (res) => recusar(res, 'OPERATOR_ONLY', 'Apenas operadores podem gerir locais de recolha', 403);
const localNaoEncontrado = (res) => recusar(res, 'NOT_FOUND', 'Local de recolha não encontrado', 404);
const unidadeNaoEncontrada = (res) => recusar(res, 'NOT_FOUND', 'Unidade não encontrada', 404);
const getOperatorId = (req) => req.operator?.id || req.staff?.operator_id;

const falha = (code, error) => ({ falha: { code, error } });
const emBranco = (v) => v === null || v === undefined || (typeof v === 'string' && !v.trim());

/* Campos do pedido prontos a gravar: { campos } ou { falha }. Os que nao vem no pedido ficam de fora. */
function lerPonto(corpo) {
  const campos = {};
  if (corpo.name_pt !== undefined) {
    if (typeof corpo.name_pt !== 'string' || !corpo.name_pt.trim()) return falha('MISSING_FIELDS', 'O nome é obrigatório');
    campos.name_pt = corpo.name_pt.trim();
  }
  for (const campo of ['name_en', 'address']) {
    if (corpo[campo] === undefined) continue;
    if (!emBranco(corpo[campo]) && typeof corpo[campo] !== 'string') return falha('INVALID_VALUE', 'Valor inválido');
    campos[campo] = emBranco(corpo[campo]) ? null : corpo[campo].trim();
  }
  if ([campos.name_pt, campos.name_en].some((n) => n && n.length > MAX_NOME)) {
    return falha('NAME_TOO_LONG', `O nome tem no máximo ${MAX_NOME} caracteres`);
  }
  if (campos.address && campos.address.length > MAX_MORADA) return falha('INVALID_VALUE', `A morada tem no máximo ${MAX_MORADA} caracteres`);
  for (const [campo, limite] of [['lat', 90], ['lng', 180]]) {
    if (corpo[campo] === undefined) continue;
    const valor = emBranco(corpo[campo]) ? null : Number(corpo[campo]);
    if (valor !== null && !(['number', 'string'].includes(typeof corpo[campo]) && Math.abs(valor) <= limite)) return falha('INVALID_COORDINATES', 'Coordenadas inválidas');
    campos[campo] = valor;
  }
  if (corpo.active !== undefined) {
    if (typeof corpo.active !== 'boolean') return falha('INVALID_VALUE', 'Valor inválido');
    campos.active = corpo.active;
  }
  return { campos };
}

/* Cada local leva units: as actividades que o usam, com a ligacao activa ou nao (para as dizer antes de o apagar). */
async function listar(req, res, next) {
  try {
    const operatorId = getOperatorId(req);
    const [{ data, error }, ligacoes] = await Promise.all([
      supabaseAdmin.from('pickup_points').select(CAMPOS).eq('operator_id', operatorId).order('name_pt'),
      lerTudo(() => supabaseAdmin.from('unit_pickups').select('pickup_point_id, units!unit_pickups_unit_fkey(id, name)')
        .eq('operator_id', operatorId).order('id')),
    ]);
    if (error) throw error;
    const locais = data.map((p) => ({
      ...p,
      units: ligacoes.filter((l) => l.pickup_point_id === p.id && l.units).map((l) => l.units)
        .sort((a, b) => a.name.localeCompare(b.name, 'pt')),
    }));
    return res.json({ data: locais, message: 'Locais de recolha listados com sucesso' });
  } catch (err) {
    next(err);
  }
}

async function criar(req, res, next) {
  try {
    if (!req.operator) return soOperadores(res);
    const lido = lerPonto({ ...req.body, name_pt: req.body.name_pt ?? '' });
    if (lido.falha) return res.status(400).json(lido.falha);

    const { data, error } = await supabaseAdmin.from('pickup_points')
      .insert({ ...lido.campos, operator_id: req.operator.id }).select(CAMPOS).single();
    if (error) throw error;
    return res.status(201).json({ data, message: 'Local de recolha criado com sucesso' });
  } catch (err) {
    next(err);
  }
}

/* null quando o local nao existe ou e de outro operador (22P02: o id nem e um uuid) */
async function gravarPonto(req, campos) {
  const { data, error } = await supabaseAdmin.from('pickup_points').update(campos)
    .eq('id', req.params.id).eq('operator_id', req.operator.id).select(CAMPOS).maybeSingle();
  if (error && error.code !== '22P02') throw error;
  return data || null;
}

async function actualizar(req, res, next) {
  try {
    if (!req.operator) return soOperadores(res);
    const lido = lerPonto(req.body);
    if (lido.falha) return res.status(400).json(lido.falha);
    if (!Object.keys(lido.campos).length) return recusar(res, 'MISSING_FIELDS', 'Indique o que quer mudar');

    const data = await gravarPonto(req, lido.campos);
    if (!data) return localNaoEncontrado(res);
    return res.json({ data, message: 'Local de recolha actualizado com sucesso' });
  } catch (err) {
    next(err);
  }
}

// Ligado a uma actividade ou presente numa reserva, em qualquer estado.
async function pontoEmUso(operatorId, id) {
  for (const tabela of ['unit_pickups', 'reservations']) {
    const { data, error } = await supabaseAdmin.from(tabela).select('id')
      .eq('operator_id', operatorId).eq('pickup_point_id', id).limit(1);
    if (error) throw error;
    if (data?.length) return true;
  }
  return false;
}

/* Um local em uso nao se apaga: fica inactivo (deactivated: true) */
async function eliminar(req, res, next) {
  try {
    if (!req.operator) return soOperadores(res);
    const { data: ponto, error } = await supabaseAdmin.from('pickup_points').select('id')
      .eq('id', req.params.id).eq('operator_id', req.operator.id).maybeSingle();
    if (error && error.code !== '22P02') throw error;
    if (!ponto) return localNaoEncontrado(res);

    let desactivar = await pontoEmUso(req.operator.id, ponto.id);
    if (!desactivar) {
      const { error: erro } = await supabaseAdmin.from('pickup_points').delete()
        .eq('id', ponto.id).eq('operator_id', req.operator.id);
      if (erro && erro.code !== '23503') throw erro;
      desactivar = !!erro; // 23503: ligado a uma actividade entretanto
    }
    if (desactivar) await gravarPonto(req, { active: false });
    return res.json({
      data: { deactivated: desactivar },
      message: desactivar ? 'Local de recolha em uso: ficou desactivado' : 'Local de recolha eliminado com sucesso',
    });
  } catch (err) {
    next(err);
  }
}

async function pickupsConfigurados(unit) {
  const { data, error } = await supabaseAdmin.from('unit_pickups')
    .select('pickup_point_id, minutes_before, price, quota, active, sort, '
      + 'pickup_points!unit_pickups_point_fkey(name_pt, name_en, address, active)')
    .eq('unit_id', unit.id).eq('operator_id', unit.operator_id).order('sort').order('pickup_point_id');
  if (error) throw error;
  return (data || []).map(({ pickup_points: ponto, ...p }) => ({
    pickup_point_id: p.pickup_point_id,
    name_pt: ponto.name_pt,
    name_en: ponto.name_en,
    address: ponto.address,
    point_active: ponto.active,
    minutes_before: p.minutes_before,
    price: Number(p.price),
    quota: p.quota,
    active: p.active,
    sort: p.sort,
  }));
}

async function listarDaActividade(req, res, next) {
  try {
    const unit = await unidadeDoOperador(supabaseAdmin, getOperatorId(req), req.params.id);
    if (!unit) return unidadeNaoEncontrada(res);
    return res.json({ data: await pickupsConfigurados(unit), message: 'Locais de recolha listados com sucesso' });
  } catch (err) {
    next(err);
  }
}

// Zero ou mais, com 2 casas decimais no maximo; senao null.
function lerPreco(valor) {
  const texto = typeof valor === 'number' || typeof valor === 'string' ? String(valor).trim() : '';
  return /^\d+(\.\d{1,2})?$/.test(texto) && Number(texto) <= MAX_PRECO ? Number(texto) : null;
}

/* A lista do pedido pronta a gravar: { linhas } ou { falha }. meusPontos: ids dos locais do operador. */
function lerPickups(lista, unit, meusPontos) {
  const vistos = new Set();
  const linhas = [];
  for (const [i, item] of lista.entries()) {
    const id = item?.pickup_point_id;
    if (!meusPontos.has(id)) return falha('INVALID_PICKUP', ERROS_PICKUP.INVALID_PICKUP.error);
    if (vistos.has(id)) return falha('PICKUP_REPEATED', 'O mesmo local de recolha aparece mais do que uma vez');
    vistos.add(id);
    const { minutes_before: antes = 0, price = 0, quota = null, active = true, sort = i } = item;
    const linha = {
      operator_id: unit.operator_id,
      unit_id: unit.id,
      pickup_point_id: id,
      minutes_before: inteiro(antes, 0, MAX_MINUTOS),
      price: lerPreco(price),
      quota: emBranco(quota) ? null : inteiro(quota, 1),
      active,
      sort: inteiro(sort, 0),
    };
    if (linha.minutes_before === null) return falha('INVALID_PICKUP_MINUTES', `Os minutos antes da saída têm de ser um número inteiro entre 0 e ${MAX_MINUTOS}`);
    if (linha.price === null) return falha('INVALID_PRICE', 'O preço da recolha tem de ser zero ou mais, com 2 casas decimais no máximo');
    if (!emBranco(quota) && linha.quota === null) return falha('INVALID_PICKUP_QUOTA', 'Os lugares do local de recolha têm de ser um número inteiro maior que zero, ou ficar em branco');
    if (typeof active !== 'boolean' || linha.sort === null) return falha('INVALID_VALUE', 'Valor inválido');
    linhas.push(linha);
  }
  return { linhas };
}

/* PUT /units/:id/pickups: a lista enviada substitui a que la estava. Grava-se antes de tirar as que
   faltam: uma falha a meio pode deixar locais a mais, nunca a actividade sem nenhum. As reservas ja
   feitas guardam a sua propria copia e nao mudam.
   Com as saidas ligadas volta a ligar as reservas que ficaram sem saida: com uma quota maior ja podem
   caber. warnings: as que continuam de fora, como no PUT /units/:id. Se ligar falhar, a lista ja ficou
   gravada e repetir o pedido acaba o que faltava. */
async function substituirDaActividade(req, res, next) {
  try {
    if (!req.operator) return soOperadores(res);
    if (!Array.isArray(req.body)) return recusar(res, 'INVALID_VALUE', 'Envie a lista de locais de recolha');
    const unit = await unidadeDoOperador(supabaseAdmin, req.operator.id, req.params.id);
    if (!unit) return unidadeNaoEncontrada(res);

    const { data: pontos, error: erroPontos } = await supabaseAdmin.from('pickup_points').select('id').eq('operator_id', unit.operator_id);
    if (erroPontos) throw erroPontos;
    const lida = lerPickups(req.body, unit, new Set((pontos || []).map((p) => p.id)));
    if (lida.falha) return res.status(400).json(lida.falha);

    if (lida.linhas.length) {
      const { error } = await supabaseAdmin.from('unit_pickups').upsert(lida.linhas, { onConflict: 'unit_id,pickup_point_id' });
      if (error?.code === '23503') return recusar(res, 'INVALID_PICKUP', ERROS_PICKUP.INVALID_PICKUP.error); // local apagado entretanto
      if (error) throw error;
    }
    let tirar = supabaseAdmin.from('unit_pickups').delete().eq('unit_id', unit.id).eq('operator_id', unit.operator_id);
    if (lida.linhas.length) tirar = tirar.not('pickup_point_id', 'in', `(${lida.linhas.map((l) => l.pickup_point_id).join(',')})`);
    const { error: erroTirar } = await tirar;
    if (erroTirar) throw erroTirar;

    const warnings = unit.uses_departures
      ? await ligarReservasExistentes(supabaseAdmin, unit, { desde: hojeEHoraCaboVerde().hoje })
      : [];
    return res.json({ data: await pickupsConfigurados(unit), warnings, message: 'Locais de recolha actualizados com sucesso' });
  } catch (err) {
    next(err);
  }
}

/* GET /units/:id/pickups-availability?date&time&mode&option&lang: o formato da pagina publica, para o
   painel e a venda de praia. */
async function disponiveis(req, res, next) {
  try {
    const unit = await unidadeDoOperador(supabaseAdmin, getOperatorId(req), req.params.id);
    if (!unit) return unidadeNaoEncontrada(res);
    const { data, erro } = await pickupsParaEscolher(supabaseAdmin, unit, req.query);
    if (erro) return res.status(400).json(erro);
    return res.json({ data });
  } catch (err) {
    next(err);
  }
}

module.exports = { listar, criar, actualizar, eliminar, listarDaActividade, substituirDaActividade, disponiveis };
