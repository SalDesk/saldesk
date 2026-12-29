/* "Onde o vamos buscar?": locais de recolha da actividade para o dia e a hora escolhidos, mais o
   ponto de encontro quando a actividade o tem. `recolha` vem de useRecolhaReserva; sem locais nao
   aparece nada. data e hora: as da saida, para dizer quando a recolha e na vespera. */
import { useId, useRef, useState } from 'react';
import FalhaComRepetir from './FalhaComRepetir';
import Passo from './Passo';
import { temLugares } from '../../hooks/useLocaisRecolha';
import { textoHoraRecolha } from '../../utils/horaRecolha';

const TEXTOS = {
  pt: {
    titulo: 'Onde o vamos buscar?',
    aCarregar: 'A carregar os locais de recolha…',
    falha: 'Não foi possível carregar os locais de recolha',
    semLista: 'Não foi possível verificar se esta actividade tem recolha. Pode reservar sem recolha ou tentar de novo.',
    hora: (h) => `Recolha às ${h}`,
    porPessoa: 'por pessoa',
    porViatura: 'por viatura',
    gratis: 'Grátis',
    restam: (n) => (n === 1 ? 'Resta 1' : `Restam ${n}`),
    esgotado: 'Esgotado',
    ponto: 'Vou ter ao ponto de encontro',
    semRecolha: 'Sem recolha',
    indisponivel: (nome) => `O local «${nome}» já não está disponível para esta reserva. Escolha outra opção.`,
  },
  en: {
    titulo: 'Where should we pick you up?',
    aCarregar: 'Loading pickup points…',
    falha: 'Could not load pickup points',
    semLista: 'We could not check whether this activity offers pickup. You can book without pickup or try again.',
    hora: (h) => `Pickup at ${h}`,
    porPessoa: 'per person',
    porViatura: 'per vehicle',
    gratis: 'Free',
    restam: (n) => `Only ${n} left`,
    esgotado: 'Sold out',
    ponto: 'I will go to the meeting point',
    semRecolha: 'No pickup',
    indisponivel: (nome) => `“${nome}” is no longer available for this booking. Choose another option.`,
  },
};

/* Como nos horarios: so se diz quantos restam quando sao poucos, ou quando nao chegam para o grupo */
const POUCOS_LUGARES = 5;

function Opcao({ grupo, titulo, morada, detalhes, nota, activa, desactivada, onEscolher }) {
  const cor = desactivada
    ? 'bg-n-50 border-n-100 cursor-not-allowed'
    : `cursor-pointer ${activa ? 'border-brand-700 bg-brand-50' : 'border-n-200 hover:border-brand-500'}`;
  return (
    <label className={`flex items-start gap-3 min-h-11 rounded-xl border px-3 py-2.5 transition-colors motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500 has-[:focus-visible]:ring-offset-1 ${cor}`}>
      <input type="radio" name={grupo} checked={activa} disabled={desactivada} onChange={onEscolher}
        onClick={activa ? onEscolher : undefined /* tocar na que ja esta escolhida confirma-a */}
        className="mt-0.5 h-4 w-4 shrink-0 accent-brand-700 focus:outline-none"/>
      <span className="min-w-0 break-words">
        <span className={`block font-body font-semibold text-sm ${desactivada ? 'text-n-500' : 'text-n-900'}`}>{titulo}</span>{' '}
        {morada && <span className={`block font-body text-xs ${desactivada ? 'text-n-500' : 'text-n-600'}`}>{morada}</span>}{' '}
        {detalhes && <span className={`block font-body text-xs ${desactivada ? 'text-n-500' : 'text-n-600'}`}>{detalhes}</span>}{' '}
        {nota && <span className={`block font-body font-semibold text-xs ${desactivada ? 'text-n-600' : 'text-amber-700'}`}>{nota}</span>}
      </span>
    </label>
  );
}

export default function PickupReserva({ recolha, numero, pessoas, data, hora, lang, formatarPreco }) {
  const t = TEXTOS[lang === 'en' ? 'en' : 'pt'];
  const grupo = useId();
  const caixa = useRef(null);
  const [repetiu, setRepetiu] = useState(false);
  const { local, ponto, indisponivel } = recolha;
  if (!recolha.visivel && !repetiu) return null;

  /* O botao desaparece com o pedido: o foco passa para a caixa, que por isso fica mesmo sem locais */
  function repetir() {
    setRepetiu(true);
    caixa.current?.focus();
    recolha.recarregar();
  }

  const preco = (l) => (l.price > 0
    ? `+${formatarPreco(l.price)} ${l.price_basis === 'vehicle' ? t.porViatura : t.porPessoa}`
    : t.gratis);
  const nota = (l, cabe) => {
    if (typeof l.remaining !== 'number' || (cabe && l.remaining > POUCOS_LUGARES)) return '';
    return l.remaining > 0 ? t.restam(l.remaining) : t.esgotado;
  };

  return (
    <div id="reserva-recolha" ref={caixa} tabIndex={-1} className={`scroll-mt-20 focus:outline-none ${recolha.visivel || recolha.aCarregar ? '' : 'sr-only'}`}>
      {recolha.falhou ? (
        <FalhaComRepetir lang={lang} texto={recolha.semLista ? t.semLista : t.falha} onTentar={repetir}/>
      ) : recolha.aCarregar && !recolha.visivel ? (
        <p role="status" className="text-xs font-body text-n-500">{t.aCarregar}</p>
      ) : recolha.visivel && (
        <Passo numero={numero} titulo={t.titulo} idTitulo={`${grupo}-titulo`}>
          {indisponivel && (
            <p id={`${grupo}-aviso`} role="alert" className="text-sm font-body text-red-700">
              {t.indisponivel(recolha.escolhido.name)}
            </p>
          )}
          {recolha.aCarregar ? (
            <p role="status" className="text-xs font-body text-n-500">{t.aCarregar}</p>
          ) : (
            <fieldset aria-labelledby={`${grupo}-titulo`} aria-describedby={indisponivel ? `${grupo}-aviso` : undefined} className="min-w-0 space-y-2">
              {recolha.locais.map((l) => {
                const cabe = temLugares(l, pessoas);
                return (
                  <Opcao key={l.pickup_point_id} grupo={grupo} titulo={l.name} morada={l.address}
                    detalhes={[l.pickup_time && t.hora(textoHoraRecolha(l.pickup_time, { saida: hora, data }, lang)), preco(l)].filter(Boolean).join(' · ')}
                    nota={nota(l, cabe)} desactivada={!cabe} activa={local?.pickup_point_id === l.pickup_point_id}
                    onEscolher={() => recolha.escolher(l.pickup_point_id)}/>
                );
              })}
              {(ponto || recolha.semRecolha) && (
                <Opcao grupo={grupo} titulo={ponto ? t.ponto : t.semRecolha} morada={ponto}
                  activa={recolha.noPonto} onEscolher={() => recolha.escolher(null)}/>
              )}
            </fieldset>
          )}
        </Passo>
      )}
    </div>
  );
}
