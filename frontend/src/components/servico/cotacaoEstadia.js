/* Cotacao de estadia (hotel e rent-a-car) pedida ao servidor: GET .../quote-stay.
   O total mostrado ao turista e o mesmo que a reserva cobra (regras de preco, motorista e
   codigo de desconto); a pagina nunca calcula noites x preco base.
   Devolve { cotacao, aCarregar, falhou, tentarDeNovo }; cotacao = { lines, total, before, dias, error }. */
import { useEffect, useState } from 'react';

const VAZIO = { cotacao: null, aCarregar: false, falhou: false };

export function useCotacaoEstadia({ api, slug, unitId, checkIn, checkOut, driver = false, voucher = null }) {
  const [estado, setEstado] = useState(VAZIO);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    if (!checkIn || !checkOut || checkOut <= checkIn) { setEstado(VAZIO); return undefined; }
    let vivo = true;
    setEstado((e) => ({ ...e, aCarregar: true, falhou: false }));
    const q = new URLSearchParams({ check_in: checkIn, check_out: checkOut });
    if (driver) q.set('driver', '1');
    if (voucher) q.set('voucher', voucher);
    (async () => {
      try {
        const r = await fetch(`${api}/public/${slug}/units/${unitId}/quote-stay?${q.toString()}`);
        const j = await r.json();
        if (!r.ok || !j.data) throw new Error('quote');
        if (vivo) setEstado({ cotacao: j.data, aCarregar: false, falhou: false });
      } catch {
        if (vivo) setEstado({ cotacao: null, aCarregar: false, falhou: true });
      }
    })();
    return () => { vivo = false; };
  }, [api, slug, unitId, checkIn, checkOut, driver, voucher, tentativa]);

  return { ...estado, tentarDeNovo: () => setTentativa((n) => n + 1) };
}

/* Total a pagar (depois do desconto) ou null enquanto nao ha cotacao valida */
export function totalDaCotacao(cotacao) {
  return cotacao && !cotacao.error ? Number(cotacao.total) || 0 : null;
}

/* Valor antes do codigo de desconto (o que o campo do codigo valida) */
export function valorAntesDoDesconto(cotacao) {
  if (!cotacao || cotacao.error) return 0;
  return Number(cotacao.before ?? cotacao.total) || 0;
}

export function textoErroCotacao(erro, lang) {
  if (!erro) return '';
  return (lang === 'en' ? erro.message_en : erro.message_pt) || erro.message_pt || '';
}
