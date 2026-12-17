/* Nome do cliente nas paginas publicas (avaliacoes): primeiro nome e inicial do ultimo apelido,
   como nas plataformas de viagens ("Ana Maria Silva" -> "Ana S."). O nome completo do cliente
   nunca sai em paginas publicas. Sem nome devolve null (quem chama decide o texto de recurso). */
function maiuscula(palavra) {
  return palavra.charAt(0).toLocaleUpperCase('pt-PT') + palavra.slice(1);
}

function nomePublico(nome) {
  const partes = String(nome || '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return null;
  const primeiro = maiuscula(partes[0]);
  if (partes.length === 1) return primeiro;
  return `${primeiro} ${partes[partes.length - 1].charAt(0).toLocaleUpperCase('pt-PT')}.`;
}

module.exports = { nomePublico };
