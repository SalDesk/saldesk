/* Chat da pagina publica: quem pode ler e escrever numa conversa.

   Antes bastava saber o numero de cliente (customer_id), e quem escrevia com o email
   de um cliente existente recebia esse numero -- e lia a conversa toda. Agora:
   - cada conversa tem uma chave (HMAC do operador + cliente) que so vai para o
     navegador de quem a comecou, ou de quem provou ser dono do email;
   - o codigo de 6 digitos enviado por email e derivado do mesmo segredo e de uma
     janela de 10 minutos (vale na janela actual e na anterior: 10 a 20 minutos).
   Sem tabela nova. As tentativas falhadas e os envios ficam em memoria: a API corre
   num so processo (pm2 fork); um reinicio apenas os esquece. */
const crypto = require('crypto');

const JANELA_MS = 10 * 60 * 1000;
const MAX_FALHAS = 5;
const BLOQUEIO_MS = 20 * 60 * 1000;
const INTERVALO_ENVIO_MS = 60 * 1000;

function chaveMestra() {
  const base = process.env.CHAT_PUBLICO_SECRET || process.env.ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!base) throw new Error('Sem segredo no servidor para o chat publico');
  return crypto.createHash('sha256').update(`saldesk-chat-publico:${base}`).digest();
}

function hmac(texto) {
  return crypto.createHmac('sha256', chaveMestra()).update(texto).digest();
}

function iguais(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function chaveConversa(operatorId, customerId) {
  return hmac(`chat:v1:${operatorId}:${customerId}`).toString('base64url');
}

function chaveValida(operatorId, customerId, chave) {
  if (typeof chave !== 'string' || !chave) return false;
  return iguais(chave, chaveConversa(operatorId, customerId));
}

function codigoDaJanela(operatorId, customerId, janela) {
  const n = hmac(`chat-codigo:v1:${operatorId}:${customerId}:${janela}`).readUInt32BE(0) % 1000000;
  return String(n).padStart(6, '0');
}

function codigoVerificacao(operatorId, customerId, agora = Date.now()) {
  return codigoDaJanela(operatorId, customerId, Math.floor(agora / JANELA_MS));
}

function codigoValido(operatorId, customerId, codigo, agora = Date.now()) {
  if (codigo === null || codigo === undefined) return false;
  const limpo = String(codigo).trim();
  if (!/^\d{6}$/.test(limpo)) return false;
  const janela = Math.floor(agora / JANELA_MS);
  return [janela, janela - 1].some((j) => iguais(limpo, codigoDaJanela(operatorId, customerId, j)));
}

/* ── Limites em memoria ── */
const falhas = new Map();  // chave -> { n, desde }
const envios = new Map();  // chave -> ultimo envio (ms)

function registarFalha(chave, agora = Date.now()) {
  const f = falhas.get(chave);
  if (!f || agora - f.desde > BLOQUEIO_MS) falhas.set(chave, { n: 1, desde: agora });
  else f.n += 1;
}

function bloqueado(chave, agora = Date.now()) {
  const f = falhas.get(chave);
  if (!f) return false;
  if (agora - f.desde > BLOQUEIO_MS) { falhas.delete(chave); return false; }
  return f.n >= MAX_FALHAS;
}

function limparFalhas(chave) { falhas.delete(chave); }

function podeEnviarCodigo(chave, agora = Date.now()) {
  const ultimo = envios.get(chave);
  return !ultimo || agora - ultimo >= INTERVALO_ENVIO_MS;
}

function marcarEnvio(chave, agora = Date.now()) {
  envios.set(chave, agora);
  /* nao deixar o mapa crescer sem fim */
  if (envios.size > 5000) {
    for (const [k, t] of envios) if (agora - t >= INTERVALO_ENVIO_MS) envios.delete(k);
  }
}

function _limparMemoria() { falhas.clear(); envios.clear(); }

module.exports = {
  chaveConversa, chaveValida, codigoVerificacao, codigoValido,
  registarFalha, bloqueado, limparFalhas, podeEnviarCodigo, marcarEnvio,
  _limparMemoria,
};
