/* Comissao de uma reserva, com o arredondamento do servidor (backend) */
export const comissaoDe = (total, pct) => Math.round(total * pct) / 100;

/* Comissoes de vendedor: a de uma reserva cancelada fica registada mas nao conta em nenhum total. */
export const comissaoConta = (c) => c.status !== 'cancelled';
export const somaComissoes = (lista) => lista.filter(comissaoConta).reduce((soma, c) => soma + (c.amount || 0), 0);
