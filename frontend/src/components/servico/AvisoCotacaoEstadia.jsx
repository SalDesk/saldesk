/* Estado da cotacao de estadia (hotel e rent-a-car) no modal de reserva: a calcular, falha do
   pedido (com "Tentar de novo") ou erro do servidor (datas fora das regras, codigo recusado). */
import FalhaComRepetir from './FalhaComRepetir';
import { textoErroCotacao } from './cotacaoEstadia';

export default function AvisoCotacaoEstadia({ cot, lang }) {
  const en = lang === 'en';
  if (cot.aCarregar) {
    return <p className="text-xs font-body text-n-500" aria-live="polite">{en ? 'Calculating price…' : 'A calcular o preço…'}</p>;
  }
  if (cot.falhou) {
    return <FalhaComRepetir lang={lang} texto={en ? 'Could not calculate the price' : 'Não foi possível calcular o preço'} onTentar={cot.tentarDeNovo}/>;
  }
  if (cot.cotacao?.error) {
    return (
      <p role="alert" className="text-xs font-body font-semibold text-red-700 bg-red-50 rounded-lg px-3 py-2">
        {textoErroCotacao(cot.cotacao.error, lang)}
      </p>
    );
  }
  return null;
}
