const crypto = require('crypto');

/* Chave da API de catalogo (sites proprios dos operadores). So aparece ao operador quando e
   criada; na BD (operator_api_keys) guarda-se o hash sha256 e os ultimos 4 caracteres. */
const PREFIXO = 'sdk_';

function gerarChave() {
  return PREFIXO + crypto.randomBytes(30).toString('base64url');
}

function hashChave(chave) {
  return crypto.createHash('sha256').update(String(chave)).digest('hex');
}

function ultimos4(chave) {
  return String(chave).slice(-4);
}

/* "Authorization: Bearer sdk_..." -> "sdk_..."; qualquer outra coisa -> null */
function lerChaveDoCabecalho(header) {
  if (typeof header !== 'string') return null;
  const m = header.trim().match(/^Bearer\s+(\S+)$/i);
  if (!m || !m[1].startsWith(PREFIXO)) return null;
  return m[1];
}

module.exports = { gerarChave, hashChave, ultimos4, lerChaveDoCabecalho };
