import { useEffect, useState } from 'react';
import { listStoredDepartures } from '../services/departuresService';
import { indexarSaidas } from '../pages/dashboard/agendaLogic';

/* Saidas gravadas de todas as actividades entre duas datas (inclusive), ja indexadas para capacidadeDe e
   lugaresDoDia. activo: so se pede quando alguma actividade usa saidas.
   saidas e null enquanto nao houver resposta ou se o pedido falhar: a lotacao fica por saber. */
export default function useSaidasGravadas(activo, inicio, fim) {
  const chave = activo ? `${inicio}|${fim}` : '';
  const [resposta, setResposta] = useState({ chave: '', saidas: null });

  useEffect(() => {
    if (!chave) return undefined;
    let vivo = true;
    listStoredDepartures(inicio, fim)
      .then((linhas) => { if (vivo) setResposta({ chave, saidas: indexarSaidas(linhas) }); })
      .catch(() => { if (vivo) setResposta({ chave, saidas: null }); });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  const chegou = !!chave && resposta.chave === chave;
  return { saidas: chegou ? resposta.saidas : null, falhou: chegou && !resposta.saidas };
}
