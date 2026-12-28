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
   cotacao: a resposta de /quote, com pickupPedido (o local que ia nesse pedido).
   aCotar: ha uma cotacao a caminho. repetirCotacao(): pede-a outra vez. */
export default function useRecolhaReserva({ unitId, pedido, pessoas, pontoEncontro, cotacao, aCotar, repetirCotacao, pedir }) {
  const lista = useLocaisRecolha({ unitId, pedido, pessoas, pedir });
  const { locais, escolhido, escolher: escolherLocal } = lista;
  const [semLocal, setSemLocal] = useState(false);
  /* A escolha foi feita pela pagina, por ser a unica possivel, e o cliente nao lhe tocou */
  const [automatica, setAutomatica] = useState(false);
  /* O servidor exige um local: o ponto de encontro que a pagina conhece ja nao serve */
  const [obrigatoria, setObrigatoria] = useState(false);
  const codigo = cotacao?.error?.code;

  useEffect(() => {
    if (codigo === 'PICKUP_REQUIRED') setObrigatoria(true);
    if (codigo === 'INVALID_PICKUP') lista.recarregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cotacao]);

  const carregado = !!pedido && !lista.aCarregar;
  const vazia = carregado && !locais.length;
  const ponto = obrigatoria ? '' : pontoEncontro;
  const noPonto = semLocal && !!ponto;
  const recusado = codigo === 'INVALID_PICKUP' && !!escolhido && cotacao.pickupPedido === escolhido.pickup_point_id;
  const indisponivel = lista.indisponivel || recusado;
  const local = recusado ? null : lista.local;
  /* Lista vazia e cotacao a exigir recolha: uma das duas esta desactualizada, pedem-se ambas outra
     vez. Com a cotacao a caminho ainda nao se sabe: continua a carregar. */
  const contradizem = vazia && codigo === 'PICKUP_REQUIRED';
  const falhou = !!pedido && (lista.falhou || (contradizem && !aCotar));
  const aCarregar = lista.aCarregar || (contradizem && aCotar);

  /* id: um local, null (ponto de encontro) ou '' (nada escolhido) */
  function escolher(id, pelaPagina = false) {
    setSemLocal(id === null);
    escolherLocal(id);
    setAutomatica(pelaPagina);
  }

  /* So uma escolha possivel: fica feita, como a hora, e sai quando passa a haver mais. Nunca no lugar
     de outra que o cliente fez, nem no de uma que deixou de servir. */
  useEffect(() => {
    if (!carregado || !locais.length) return;
    const possiveis = locais.filter((l) => temLugares(l, pessoas)).map((l) => l.pickup_point_id);
    if (ponto) possiveis.push(null);
    const feita = !!escolhido || noPonto;
    if (!feita && possiveis.length === 1) escolher(possiveis[0], true);
    if (feita && automatica && possiveis.length > 1) escolher('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carregado, locais, pessoas, escolhido, noPonto, ponto, automatica]);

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
    pronta: carregado && !lista.falhou && !contradizem && !indisponivel && (!locais.length || !!local || noPonto),
    paraCotacao: escolhido && !lista.indisponivel ? escolhido.pickup_point_id : '',
    escolher: (id) => escolher(id),
    recarregar: () => {
      if (contradizem) repetirCotacao();
      lista.recarregar();
    },
    aoSerRecusada: (motivo) => {
      if (motivo === 'PICKUP_REQUIRED') setObrigatoria(true);
      lista.recarregar();
    },
  };
}
