import { opcoesValidas } from './opcoesActividade';

/* Regras de preco do servidor (backend/src/helpers/bookingHelpers.js), para o preco mostrado ser o
   cobrado. Mudar sempre nos dois lados. */

/* Desconto (%) do rent-a-car por duracao: do mes a partir de 30 dias, senao da semana a partir de 7 */
export function descontoPorDuracao(meta, dias) {
  const valido = (v) => { const n = Number(v); return n > 0 && n < 100 ? n : 0; };
  return (dias >= 30 && valido(meta?.discount_month)) || (dias >= 7 && valido(meta?.discount_week)) || 0;
}

/* Escalao de preco de grupo: com escaloes sobrepostos vale o de menor maximo que cobre o grupo */
export function escalaoDoGrupo(tiers, pessoas) {
  return (Array.isArray(tiers) ? tiers : [])
    .filter((t) => pessoas >= Number(t.pax_min) && pessoas <= Number(t.pax_max))
    .sort((a, b) => Number(a.pax_max) - Number(b.pax_max) || Number(b.pax_min) - Number(a.pax_min))[0];
}

/* Total de um grupo privado: o escalao que cobre o grupo, senao o preco privado fixo (calcularPrecoPrivado) */
export function precoPrivado(meta, pessoas) {
  const escalao = escalaoDoGrupo(meta?.price_tiers, pessoas);
  return Number(escalao ? escalao.price : meta?.price_private) || 0;
}

export function temPrecoPrivado(meta) {
  return !!meta?.price_private || (Array.isArray(meta?.price_tiers) && meta.price_tiers.length > 0);
}

/* "Desde" de um preco privado: o escalao mais barato, senao o preco fixo; null sem nenhum */
export function precoPrivadoDesde(meta) {
  const escaloes = Array.isArray(meta?.price_tiers) ? meta.price_tiers : [];
  const minimo = escaloes.length ? Math.min(...escaloes.map((t) => Number(t.price) || 0)) : null;
  return minimo || (Number(meta?.price_private) || null);
}

/* Actividade so com preco privado: sem dizer o modo, o servidor reserva o grupo todo (modoPorDefeito) */
export function soPrecoPrivado(unidade, meta) {
  return !opcoesValidas(meta).length && !(Number(unidade?.base_price) > 0) && temPrecoPrivado(meta);
}
