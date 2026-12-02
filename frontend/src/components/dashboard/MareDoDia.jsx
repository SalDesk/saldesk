import { useEffect, useRef } from 'react';
import { useT } from '../../i18n';
import { pessoasAs } from '../../pages/dashboard/mareLogic';
import { LARGURA, ALTURA, TOPO, BASE, caminhoSuave, desenhaAoEntrar, Numero } from './mareDesenho';

/* Mare do dia: quantas pessoas estao na rua, hora a hora, com a linha do "agora".
   curva: resultado de curvaMare (mareLogic.js); agoraMin: minutos desde a meia-noite;
   erro: texto quando as reservas ou os servicos nao carregaram (substitui o grafico e o vazio). */
const doisDigitos = (n) => String(n).padStart(2, '0');

/* Etiquetas das horas: de `passo` em `passo` e a ultima. Se a ultima ficar a menos de 2 h da anterior
   (o que se sobrepunha no telemovel), sai a anterior. */
function rotulosHoras(inicio, fim, passo) {
  const horas = [];
  for (let h = inicio; h <= fim; h += passo) horas.push(h);
  if (horas[horas.length - 1] !== fim) {
    if (passo > 2 && horas.length > 1 && fim - horas[horas.length - 1] < 2) horas.pop();
    horas.push(fim);
  }
  return horas;
}
const horaCheia = (h) => `${doisDigitos(h)}:00`;
const horaDeMinutos = (min) => `${doisDigitos(Math.floor(min / 60))}:${doisDigitos(min % 60)}`;

export default function MareDoDia({ curva, agoraMin, reservasHoje = 0, erro = null, tipo = 'activity' }) {
  const t = useT();
  /* restaurante: os textos vem de 'sala' e as pastilhas agrupam-se em almoco e jantar */
  const sala = tipo === 'restaurant';
  const ns = sala ? 'dashboard.mare.sala' : 'dashboard.mare.tide';
  const graficoRef = useRef(null);
  const temGrafico = !!curva?.pico;
  useEffect(() => {
    if (temGrafico) desenhaAoEntrar(graficoRef.current);
  }, [temGrafico]);
  const pontos = Array.isArray(curva?.pontos) ? curva.pontos : [];
  const pico = curva?.pico || null;
  const saidas = Array.isArray(curva?.saidas) ? curva.saidas : [];

  const cabecalho = (
    <div className="flex flex-col gap-1">
      <h2 id="mare-titulo" className="font-display font-semibold text-base lg:text-lg text-white">{t(`${ns}.title`)}</h2>
      <span className="text-[13px] font-body text-ocean-200">{t(`${ns}.subtitle`)}</span>
    </div>
  );

  if (erro || !pico || pontos.length === 0) {
    return (
      <section aria-labelledby="mare-titulo" className="bg-ocean-900 rounded-[18px] p-4 lg:p-6 text-white flex flex-col gap-3">
        {cabecalho}
        <p className="text-sm font-body text-ocean-200 py-6">{erro || t(reservasHoje > 0 ? `${ns}.emptyNoTime` : `${ns}.empty`)}</p>
      </section>
    );
  }

  const agora = pessoasAs(curva, agoraMin);
  const maximo = pico.pessoas * 1.1;
  const nPontos = pontos.length;
  const xDe = (i) => (nPontos > 1 ? (i / (nPontos - 1)) * LARGURA : LARGURA / 2);
  const yDe = (pessoas) => BASE - (pessoas / maximo) * (BASE - TOPO);
  const xy = pontos.map((p, i) => ({ x: xDe(i), y: yDe(p.pessoas) }));
  const linha = caminhoSuave(xy);
  const area = `${linha} L${LARGURA} ${BASE} L0 ${BASE} Z`;

  /* posicao do agora no eixo (fracao de horas desde a primeira hora), limitada ao grafico */
  const horasDesdeInicio = agoraMin / 60 - curva.inicioHora;
  const duracaoEixo = Math.max(1, curva.fimHora - curva.inicioHora);
  const fracao = Math.min(1, Math.max(0, horasDesdeInicio / duracaoEixo));
  const nowX = fracao * LARGURA;
  const nowY = yDe(agora);

  /* etiquetas das horas: de duas em duas no ecra largo; no telemovel de quatro em quatro, para nao se sobreporem */
  const horasLargo = rotulosHoras(curva.inicioHora, curva.fimHora, 2);
  const horasTelemovel = rotulosHoras(curva.inicioHora, curva.fimHora, 4);
  const etiquetasHoras = (horas, id, classe) => (
    <div aria-hidden="true" data-testid={id} className={`relative h-4 font-mono text-[11px] lg:text-xs text-ocean-200 ${classe}`}>
      {horas.map((h, i) => (
        <span
          key={h}
          className="absolute whitespace-nowrap"
          style={{
            left: `${((h - curva.inicioHora) / duracaoEixo) * 100}%`,
            transform: i === 0 ? 'none' : (h === curva.fimHora ? 'translateX(-100%)' : 'translateX(-50%)'),
          }}
        >
          {`${doisDigitos(h)}h`}
        </span>
      ))}
    </div>
  );

  const rotuloGrafico = t(`${ns}.aria`, {
    from: horaCheia(curva.inicioHora),
    to: horaCheia(curva.fimHora),
    peak: pico.pessoas,
    time: horaCheia(pico.hora),
    now: agora,
  });

  return (
    <section aria-labelledby="mare-titulo" className="bg-ocean-900 rounded-[18px] p-4 lg:p-6 lg:pb-[18px] text-white flex flex-col gap-3.5">
      <div className="flex flex-wrap justify-between items-baseline gap-3">
        {cabecalho}
        <div className="flex flex-wrap gap-[22px]">
          <Numero destaque valor={pico.pessoas} rotulo={t(`${ns}.peak`, { time: horaCheia(pico.hora) })} />
          <Numero valor={agora} rotulo={t(`${ns}.now`, { time: horaDeMinutos(agoraMin) })} />
          <Numero valor={sala ? reservasHoje : saidas.length} rotulo={t(sala ? 'dashboard.mare.sala.reservations' : 'dashboard.mare.tide.departures')} />
        </div>
      </div>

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
          {/* o que ainda nao aconteceu fica mais escuro */}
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

      {etiquetasHoras(horasLargo, 'mare-horas-largo', 'hidden md:block')}
      {etiquetasHoras(horasTelemovel, 'mare-horas-telemovel', 'md:hidden')}

      {sala && (
        <div className="flex flex-col gap-2">
          {[['lunch', 'almoco'], ['dinner', 'jantar']].map(([chave, servico]) => {
            const doServico = saidas.filter((s) => s.servico === servico);
            if (doServico.length === 0) return null;
            return (
              <div key={servico} className="flex flex-col gap-1.5">
                <span className="text-[11px] font-body font-semibold uppercase tracking-wide text-ocean-200">{t(`dashboard.mare.sala.${chave}`)}</span>
                <ul className="flex flex-wrap gap-2">
                  {doServico.map((s) => (
                    <li key={`${s.inicio}|${s.pessoas}`} className="inline-flex gap-2 items-center text-[13px] font-body px-3 py-1.5 rounded-full bg-ocean-800 text-ocean-50 tabular-nums">
                      <span className="font-mono text-sand-500">{s.inicio}</span>
                      {` · ${s.pessoas}`}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {!sala && saidas.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {saidas.map((s) => (
            <li key={`${s.inicio}|${s.titulo}`} className="inline-flex gap-2 items-center text-[13px] font-body px-3 py-1.5 rounded-full bg-ocean-800 text-ocean-50">
              <span className="font-mono text-sand-500">{s.inicio}</span>
              {s.titulo}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
