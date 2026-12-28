import { useEffect, useState } from 'react';
import { getPickupsAvailability } from '../services/pickupsService';
import { precoPickup } from '../utils/precoPickup';

/* Recusas do servidor que so dizem respeito ao local de recolha: a lista tem de ser pedida outra vez */
export function erroDeRecolha(codigo) {
  return codigo === 'PICKUP_FULL' || codigo === 'INVALID_PICKUP';
}

/* Lugares que chegam para o grupo; sem numero, o local nao tem limite proprio */
export function temLugares(local, pessoas) {
  return typeof local.remaining !== 'number' || local.remaining >= pessoas;
}

/* Locais de recolha de uma reserva nova (painel e venda de praia).
   pedido: { date, time, option, lang }, ou null enquanto faltar escolher o dia ou a hora.
   A escolha nunca se perde em silencio: se o local deixar de servir fica escolhido, com aviso, e
   podeGravar passa a false. So outra actividade a apaga. */
export default function useLocaisRecolha({ unitId, pedido, pessoas, viaturas }) {
  const [resposta, setResposta] = useState({ chave: '', unitId: '', locais: [], erro: false });
  const [escolhido, setEscolhido] = useState(null);
  const [tentativa, setTentativa] = useState(0);
  const chave = unitId && pedido ? JSON.stringify([unitId, pedido, tentativa]) : '';

  useEffect(() => { setEscolhido(null); }, [unitId]);

  useEffect(() => {
    if (!chave) return undefined;
    let activo = true;
    getPickupsAvailability(unitId, pedido)
      .then((locais) => { if (activo) setResposta({ chave, unitId, locais: locais || [], erro: false }); })
      .catch(() => { if (activo) setResposta({ chave, unitId, locais: [], erro: true }); });
    return () => { activo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  const carregado = !!chave && resposta.chave === chave;
  const aCarregar = !!chave && !carregado;
  const locais = carregado ? resposta.locais : [];
  const local = escolhido
    ? locais.find((l) => l.pickup_point_id === escolhido.pickup_point_id && temLugares(l, pessoas)) || null
    : null;
  /* Ao pedir a lista outra vez o campo fica no sitio, se esta actividade ja mostrou locais */
  const tinhaLocais = aCarregar && resposta.unitId === unitId && resposta.locais.length > 0;

  return {
    locais,
    escolhido,
    local, // o escolhido, so quando serve para esta reserva
    total: local ? precoPickup(local, { pessoas, viaturas }) : 0,
    aCarregar,
    falhou: carregado && resposta.erro,
    indisponivel: !!escolhido && carregado && !resposta.erro && !local,
    visivel: !!escolhido || locais.length > 0 || tinhaLocais,
    podeGravar: !escolhido || !!local,
    escolher: (id) => setEscolhido(locais.find((l) => l.pickup_point_id === id) || null),
    recarregar: () => setTentativa((n) => n + 1),
  };
}
