const rateLimit = require('express-rate-limit');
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
    if (!chave) return recusar(res, 401, 'INVALID_KEY', 'Chave da API em falta ou inválida.');

    const { data: linha, error } = await supabaseAdmin
      .from('operator_api_keys')
      .select('id, operator_id')
      .eq('key_hash', hashChave(chave))
      .maybeSingle();
    if (error) throw error;
    if (!linha) return recusar(res, 401, 'INVALID_KEY', 'Chave da API em falta ou inválida.');

    const { data: operador, error: erroOp } = await supabaseAdmin
      .from('operators')
      .select(CAMPOS_OPERADOR)
      .eq('id', linha.operator_id)
      .maybeSingle();
    if (erroOp) throw erroOp;
    if (!operador) return recusar(res, 401, 'INVALID_KEY', 'Chave da API em falta ou inválida.');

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

const RESPOSTA_LIMITE = { error: 'Demasiados pedidos. Tente de novo dentro de um minuto.', code: 'RATE_LIMITED' };

/* 120 pedidos por minuto por chave (corre depois de requireCatalogKey). Em memoria chega: a API
   corre num so processo (pm2 saldesk-api, modo fork). */
const limiteCatalogo = rateLimit({
  windowMs: UM_MINUTO,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `chave:${req.catalogKeyId}`,
  message: RESPOSTA_LIMITE,
});

/* Tentativas as cegas: no maximo 30 respostas 401 por minuto por IP (corre antes da chave). */
const limiteChaveErrada = rateLimit({
  windowMs: UM_MINUTO,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode !== 401,
  message: RESPOSTA_LIMITE,
});

function _limparMemoria() { ultimaEscrita.clear(); }

module.exports = { requireCatalogKey, limiteCatalogo, limiteChaveErrada, _limparMemoria };
