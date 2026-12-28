import { useEffect, useState } from 'react';
import useLocaisRecolha, { erroDeRecolha, temLugares } from './useLocaisRecolha';

/* O que o cliente tem de escolher outra vez na coluna quando o servidor recusa a reserva: 'recolha',
   'data' ou null. UNAVAILABLE e a resposta habitual a uma saida cheia ou fechada: o servidor verifica
   os lugares antes de gravar, e DEPARTURE_* so vem de quem perde a corrida pelo ultimo lugar. */
export function oQueEscolherDeNovo(codigo) {
  if (erroDeRecolha(codigo) || codigo === 'PICKUP_REQUIRED') return 'recolha';
  if (['DEPARTURE_FULL', 'DEPARTURE_CLOSED', 'UNAVAILABLE'].includes(codigo)) return 'data';
  return null;
}

/* Escolha do local de recolha na pagina publica: useLocaisRecolha mais o ponto de encontro e a
   obrigacao de escolher.
   pedido: { date, time, mode, option, lang }, ou null enquanto faltar o dia ou a hora.
   cotacao: a resposta de /quote, com pickupPedido (o local que ia nesse pedido). */
export default function useRecolhaReserva({ unitId, pedido, pessoas, pontoEncontro, cotacao, pedir }) {
  const lista = useLocaisRecolha({ unitId, pedido, pessoas, pedir });
  const { locais, escolhido, aCarregar, escolher: escolherLocal, recarregar } = lista;
  const [semLocal, setSemLocal] = useState(false);
  /* O servidor exige um local: o ponto de encontro que a pagina conhece ja nao serve */
  const [obrigatoria, setObrigatoria] = useState(false);
  const codigo = cotacao?.error?.code;

  useEffect(() => {
    if (codigo === 'PICKUP_REQUIRED') setObrigatoria(true);
    if (codigo === 'INVALID_PICKUP') recarregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cotacao]);

  const carregado = !!pedido && !aCarregar;
  const vazia = carregado && !locais.length;
  const ponto = obrigatoria ? '' : pontoEncontro;
  const noPonto = semLocal && !!ponto;
  const recusado = codigo === 'INVALID_PICKUP' && !!escolhido && cotacao.pickupPedido === escolhido.pickup_point_id;
  const indisponivel = lista.indisponivel || recusado;
  const local = recusado ? null : lista.local;
  /* Lista vazia numa actividade que exige recolha: a lista esta errada, pede-se outra vez */
  const falhou = !!pedido && (lista.falhou || (vazia && codigo === 'PICKUP_REQUIRED'));

  function escolher(id) {
    setSemLocal(id === null);
    escolherLocal(id);
  }

  /* So uma escolha possivel: fica feita, como a hora. Nunca no lugar de outra que o cliente fez. */
  useEffect(() => {
    if (!carregado || !locais.length || escolhido || noPonto) return;
    const possiveis = locais.filter((l) => temLugares(l, pessoas)).map((l) => l.pickup_point_id);
    if (ponto) possiveis.push(null);
    if (possiveis.length === 1) escolher(possiveis[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carregado, locais, pessoas, escolhido, noPonto, ponto]);

  return {
    locais,
    escolhido,
    local, // o escolhido, so quando serve para esta reserva
    ponto,
    noPonto,
    /* o local escolhido saiu e nao ha outro: so resta reservar sem recolha */
    semRecolha: vazia && !!escolhido && !ponto,
    aCarregar,
    falhou,
    indisponivel,
    /* Na primeira carga ainda nao se sabe se ha locais: nada aparece, salvo se a recolha for exigida */
    visivel: !!pedido && (falhou || lista.visivel || (aCarregar && obrigatoria)),
    pronta: carregado && !falhou && !indisponivel && (!locais.length || !!local || noPonto),
    paraCotacao: escolhido && !lista.indisponivel ? escolhido.pickup_point_id : '',
    escolher,
    recarregar,
    aoSerRecusada: (motivo) => {
      if (motivo === 'PICKUP_REQUIRED') setObrigatoria(true);
      recarregar();
    },
  };
}
