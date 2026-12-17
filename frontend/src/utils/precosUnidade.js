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
