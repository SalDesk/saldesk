import { useEffect, useState } from 'react';
import { getPickupsAvailability } from '../services/pickupsService';
import { precoPickup } from '../utils/precoPickup';

/* Recusas do servidor que so dizem respeito ao local de recolha: a lista tem de ser pedida outra vez */
export function erroDeRecolha(codigo) {
  return codigo === 'PICKUP_FULL' || codigo === 'INVALID_PICKUP';
}

/* Lugares que chegam para o grupo; sem numero, o local nao tem limite proprio */
export function temLugares(local, pessoas) {
  return typeof local.remaining !== 'number' || local.remaining >= Math.max(1, pessoas);
}

/* Locais de recolha de uma reserva nova (painel, venda de praia e, por useRecolhaReserva, pagina publica).
   pedido: { date, time, option, lang }, ou null enquanto faltar escolher o dia ou a hora.
   pedir(unitId, pedido): devolve a lista; por omissao, a rota do painel.
   A escolha nunca se perde em silencio: se o local deixar de servir, ou a lista falhar, fica escolhido
   e podeGravar passa a false. So outra actividade a apaga. */
export default function useLocaisRecolha({ unitId, pedido, pessoas, viaturas, pedir = getPickupsAvailability }) {
  const [resposta, setResposta] = useState({ pedido: null, unitId: '', locais: [], erro: false, codigo: '' });
  const [escolhido, setEscolhido] = useState(null);
  const [tentativa, setTentativa] = useState(0);
  const chave = unitId && pedido ? JSON.stringify([unitId, pedido, tentativa]) : '';
  /* Cada mudanca da chave e um pedido novo, mesmo que volte a uma hora ja vista: a resposta antiga
     deixa de contar ate a nova chegar */
  const [actual, setActual] = useState({ chave });
  if (actual.chave !== chave) setActual({ chave });

  useEffect(() => { setEscolhido(null); }, [unitId]);

  useEffect(() => {
    if (!chave) return undefined;
    let activo = true;
    pedir(unitId, pedido)
      .then((locais) => { if (activo) setResposta({ pedido: actual, unitId, locais: locais || [], erro: false, codigo: '' }); })
      .catch((e) => {
        if (activo) setResposta({ pedido: actual, unitId, locais: [], erro: true, codigo: e?.response?.data?.code || e?.code || '' });
      });
    return () => { activo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actual]);

  const carregado = !!chave && resposta.pedido === actual;
  const aCarregar = !!chave && !carregado;
  const locais = carregado ? resposta.locais : [];
  const local = escolhido
    ? locais.find((l) => l.pickup_point_id === escolhido.pickup_point_id && temLugares(l, pessoas)) || null
    : null;
  /* Ao pedir a lista outra vez o campo fica no sitio, se esta actividade ja mostrou locais */
  const jaRespondeu = resposta.unitId === unitId && !resposta.erro;
  const tinhaLocais = aCarregar && jaRespondeu && resposta.locais.length > 0;

  return {
    locais,
    escolhido,
    local, // o escolhido, so quando serve para esta reserva
    total: local ? precoPickup(local, { pessoas, viaturas }) : 0,
    aCarregar,
    /* ainda nao se sabe se a actividade tem locais (e nao ha campo onde o dizer) */
    primeiraCarga: aCarregar && !jaRespondeu && !escolhido,
    falhou: carregado && resposta.erro,
    codigoFalha: carregado ? resposta.codigo : '',
    indisponivel: !!escolhido && carregado && !resposta.erro && !local,
    visivel: !!escolhido || locais.length > 0 || tinhaLocais,
    podeGravar: !escolhido || !!local,
    escolher: (id) => setEscolhido(locais.find((l) => l.pickup_point_id === id) || null),
    recarregar: () => setTentativa((n) => n + 1),
  };
}
