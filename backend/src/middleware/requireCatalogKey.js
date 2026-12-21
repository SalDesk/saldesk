const { supabaseAdmin } = require('../config/supabase');
const { isPlanActive } = require('../helpers/planoActivo');
const { lerChaveDoCabecalho, hashChave } = require('../helpers/chaveCatalogo');
const { NIVEL_PLANO } = require('./requirePlano');

/* API de catalogo (/api/v1/catalog): a chave no cabecalho "Authorization: Bearer sdk_..." diz
   qual e o operador. Ordem das verificacoes: chave, plano activo, plano Pro/Business, perfil
   completo. Procura-se sempre pelo hash na BD (sem cache de chaves): uma chave apagada ou
   substituida deixa de funcionar logo. */

const CAMPOS_OPERADOR = 'id, name, business_name, slug, tagline, logo_url, operator_type, currency, onboarding_complete, plan, plan_status, trial_ends_at, plan_paid_until, islands(name, slug)';
const UM_MINUTO = 60 * 1000;
const ultimaEscrita = new Map();

function recusar(res, status, code, error) {
  return res.status(status).json({ error, code });
}

/* Tentativas com chave errada: no maximo 30 por minuto por IP. So as chaves erradas sao travadas;
   uma chave valida passa sempre, mesmo vinda de um IP com tentativas a mais (varios sites de
   operadores podem partilhar o mesmo servidor). Em memoria: a API corre num so processo. */
const MAX_ERRADAS = 30;
const erradas = new Map();
const RESPOSTA_LIMITE = { error: 'Demasiados pedidos. Tente de novo dentro de um minuto.', code: 'RATE_LIMITED' };

function chaveErrada(req, res) {
  const agora = Date.now();
  const ip = req.ip || 'sem-ip';
  if (erradas.size > 5000) {
    for (const [k, v] of erradas) if (agora - v.inicio >= UM_MINUTO) erradas.delete(k);
  }
  let e = erradas.get(ip);
  if (!e || agora - e.inicio >= UM_MINUTO) { e = { n: 0, inicio: agora }; erradas.set(ip, e); }
  if (e.n >= MAX_ERRADAS) return res.status(429).json(RESPOSTA_LIMITE);
  e.n += 1;
  return recusar(res, 401, 'INVALID_KEY', 'Chave da API em falta ou inválida.');
}

/* Pedidos por chave: no maximo 120 por minuto, contando tambem as recusas 402/403/404 (uma chave
   valida de uma conta parada nao pode bater sem limite). Em memoria: a API corre num so processo
   (pm2 saldesk-api, modo fork). */
const MAX_POR_CHAVE = 120;
const porChave = new Map();

function excedeuPorChave(keyId) {
  const agora = Date.now();
  if (porChave.size > 5000) {
    for (const [k, v] of porChave) if (agora - v.inicio >= UM_MINUTO) porChave.delete(k);
  }
  let c = porChave.get(keyId);
  if (!c || agora - c.inicio >= UM_MINUTO) { c = { n: 0, inicio: agora }; porChave.set(keyId, c); }
  if (c.n >= MAX_POR_CHAVE) return true;
  c.n += 1;
  return false;
}

/* last_used_at: no maximo uma escrita por minuto por chave; o pedido nao espera por ela. */
function registarUso(keyId) {
  const agora = Date.now();
  const antes = ultimaEscrita.get(keyId);
  if (antes && agora - antes < UM_MINUTO) return;
  ultimaEscrita.set(keyId, agora);
  Promise.resolve(
    supabaseAdmin.from('operator_api_keys').update({ last_used_at: new Date(agora).toISOString() }).eq('id', keyId)
  ).catch(() => {});
}

async function requireCatalogKey(req, res, next) {
  try {
    const chave = lerChaveDoCabecalho(req.headers && req.headers.authorization);
    if (!chave) return chaveErrada(req, res);

    const { data: linha, error } = await supabaseAdmin
      .from('operator_api_keys')
      .select('id, operator_id')
      .eq('key_hash', hashChave(chave))
      .maybeSingle();
    if (error) throw error;
    if (!linha) return chaveErrada(req, res);
    if (excedeuPorChave(linha.id)) return res.status(429).json(RESPOSTA_LIMITE);

    const { data: operador, error: erroOp } = await supabaseAdmin
      .from('operators')
      .select(CAMPOS_OPERADOR)
      .eq('id', linha.operator_id)
      .maybeSingle();
    if (erroOp) throw erroOp;
    if (!operador) return chaveErrada(req, res);

    if (!isPlanActive(operador)) {
      return recusar(res, 402, 'PLAN_INACTIVE', 'A subscrição SalDesk deste operador está parada.');
    }
    if ((NIVEL_PLANO[operador.plan] || 0) < NIVEL_PLANO.pro) {
      return recusar(res, 403, 'PLAN_REQUIRED', 'A API de catálogo está nos planos Pro e Business.');
    }
    if (!operador.onboarding_complete) {
      return recusar(res, 404, 'NOT_FOUND', 'Operador não encontrado.');
    }

    req.catalogOperator = operador;
    req.catalogKeyId = linha.id;
    registarUso(linha.id);
    return next();
  } catch (err) {
    return next(err);
  }
}

function _limparMemoria() { ultimaEscrita.clear(); erradas.clear(); porChave.clear(); }

module.exports = { requireCatalogKey, _limparMemoria };
