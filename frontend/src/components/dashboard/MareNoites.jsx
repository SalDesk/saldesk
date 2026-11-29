import { useEffect, useRef } from 'react';
import { useT } from '../../i18n';
import { useLingua, formatarData } from '../../utils/formatoLingua';
import { LARGURA, ALTURA, TOPO, BASE, caminhoSuave, desenhaAoEntrar, Numero } from './mareDesenho';

/* Mare da ocupacao: quartos ocupados noite a noite (7 antes de hoje a 14 depois), com a linha de "esta noite".
   curva: resultado de curvaOcupacao (estadiasLogic.js); tipo: ramo i18n dashboard.mare.nights.<tipo>;
   erro: texto quando as reservas ou os quartos nao carregaram (substitui o grafico e o vazio);
   cortada: a lista de reservas pode estar incompleta (nota de truncagem). */
const INDICE_HOJE = 7;

const semPonto = (txt) => String(txt).replace(/\.$/, '');

export default function MareNoites({ curva, tipo = 'hotel', erro = null, cortada = false }) {
  const t = useT();
  const lang = useLingua();
  const graficoRef = useRef(null);
  const dias = Array.isArray(curva?.dias) ? curva.dias : [];
  const capacidade = curva?.capacidade || 0;
  const pico = curva?.pico || null;
  const chave = (k) => `dashboard.mare.nights.${tipo}.${k}`;
  const temGrafico = !erro && capacidade > 0 && !!pico && dias.length > 1;
  useEffect(() => {
    if (temGrafico) desenhaAoEntrar(graficoRef.current);
  }, [temGrafico]);

  const cabecalho = (
    <div className="flex flex-col gap-1">
      <h2 id="mare-noites-titulo" className="font-display font-semibold text-base lg:text-lg text-white">{t(chave('title'))}</h2>
      <span className="text-[13px] font-body text-ocean-200">{t(chave('subtitle'))}</span>
    </div>
  );

  if (!temGrafico) {
    const vazio = erro || t(chave(capacidade === 0 ? 'noUnits' : 'empty'));
    return (
      <section aria-labelledby="mare-noites-titulo" className="bg-ocean-900 rounded-[18px] p-4 lg:p-6 text-white flex flex-col gap-3">
        {cabecalho}
        <p className="text-sm font-body text-ocean-200 py-6">{vazio}</p>
      </section>
    );
  }

  const ultimo = dias.length - 1;
  const xDe = (i) => (i / ultimo) * LARGURA;
  const yDe = (ocupadas) => BASE - (ocupadas / capacidade) * (BASE - TOPO);
  const xy = dias.map((d, i) => ({ x: xDe(i), y: yDe(d.ocupadas) }));
  const linha = caminhoSuave(xy);
  const area = `${linha} L${LARGURA} ${BASE} L0 ${BASE} Z`;

  const fracao = INDICE_HOJE / ultimo;
  const nowX = fracao * LARGURA;
  const nowY = yDe(curva.hoje.ocupadas);

  const diaCurto = (data) => semPonto(formatarData(data, { day: 'numeric', month: 'short' }, lang));
  const diaEixo = (data) => `${Number(data.slice(8, 10))} ${semPonto(formatarData(data, { weekday: 'short' }, lang))}`;

  /* etiquetas das datas: de duas em duas no ecra largo; no telemovel so -7, hoje, +7 e +14 */
  const indicesLargo = dias.map((_, i) => i).filter((i) => i % 2 === 0);
  const indicesTelemovel = [0, INDICE_HOJE, 14, ultimo].filter((i, k, a) => a.indexOf(i) === k);
  const etiquetasDias = (indices, id, classe) => (
    <div aria-hidden="true" data-testid={id} className={`relative h-4 font-mono text-[11px] lg:text-xs text-ocean-200 ${classe}`}>
      {indices.map((i) => (
        <span
          key={dias[i].data}
          className="absolute whitespace-nowrap"
          style={{
            left: `${(i / ultimo) * 100}%`,
            transform: i === 0 ? 'none' : (i === ultimo ? 'translateX(-100%)' : 'translateX(-50%)'),
          }}
        >
          {diaEixo(dias[i].data)}
        </span>
      ))}
    </div>
  );

  const rotuloGrafico = t(chave('aria'), {
    from: diaCurto(dias[0].data),
    to: diaCurto(dias[ultimo].data),
    peak: pico.ocupadas,
    date: diaCurto(pico.data),
    now: curva.hoje.ocupadas,
    total: capacidade,
  });

  return (
    <section aria-labelledby="mare-noites-titulo" className="bg-ocean-900 rounded-[18px] p-4 lg:p-6 lg:pb-[18px] text-white flex flex-col gap-3.5">
      <div className="flex flex-wrap justify-between items-baseline gap-3">
        {cabecalho}
        <div className="flex flex-wrap gap-[22px]">
          <Numero destaque valor={pico.ocupadas} rotulo={t(chave('peak'), { date: diaCurto(pico.data) })} />
          <Numero valor={curva.hoje.ocupadas} rotulo={t(chave('tonight'))} />
          <Numero valor={curva.hoje.livres} rotulo={t(chave('free'))} />
        </div>
      </div>
      {cortada && <p className="text-[13px] font-body text-sand-400">{t('dashboard.mare.truncated.days')}</p>}

      <div className="relative">
        <svg
          ref={graficoRef}
          viewBox={`0 0 ${LARGURA} ${ALTURA}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={rotuloGrafico}
          className="block w-full h-[130px] lg:h-[210px]"
        >
          {[0.25, 0.5, 0.75, 1].map((f) => {
            const y = BASE - f * (BASE - TOPO);
            return <line key={f} x1="0" x2={LARGURA} y1={y} y2={y} className="stroke-ocean-700" strokeWidth="1" vectorEffect="non-scaling-stroke" />;
          })}
          <path d={area} className="fill-ocean-600" fillOpacity="0.55" />
          <path d={linha} fill="none" className="stroke-ocean-300" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          {/* as noites que ainda nao chegaram ficam mais escuras */}
          <rect x={nowX} y="0" width={LARGURA - nowX} height={ALTURA} className="fill-ocean-900" fillOpacity="0.4" />
        </svg>
        <span
          aria-hidden="true"
          className="absolute top-0 h-full border-l-2 border-dashed border-sand-500 pointer-events-none"
          style={{ left: `${fracao * 100}%`, top: `${(TOPO / ALTURA) * 100}%`, height: `${((BASE - TOPO) / ALTURA) * 100}%` }}
        />
        <span
          aria-hidden="true"
          className="absolute w-3 h-3 -ml-1.5 -mt-1.5 rounded-full bg-sand-500 border-2 border-ocean-900 pointer-events-none"
          style={{ left: `${fracao * 100}%`, top: `${(nowY / ALTURA) * 100}%` }}
        />
      </div>

      {etiquetasDias(indicesLargo, 'mare-noites-largo', 'hidden md:block')}
      {etiquetasDias(indicesTelemovel, 'mare-noites-telemovel', 'md:hidden')}
    </section>
  );
}
