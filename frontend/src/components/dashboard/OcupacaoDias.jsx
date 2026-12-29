import { Lock } from 'lucide-react';
import { useT } from '../../i18n';
import { useLingua, formatarData, diaSemanaCurto } from '../../utils/formatoLingua';

/* Ocupacao por servico e dia (mapa de calor) e, em modo compacto, as barras de "Proximos 7 dias" do telemovel.
   linhas: resultado de ocupacaoDias (mareLogic.js); dias: datas YYYY-MM-DD. */

/* Quatro degraus do oceano; pct acima de 100 (overbooking) mostra o numero real mas usa o ultimo degrau.
   O texto de cada degrau e escolhido para dar contraste. */
export const DEGRAUS = [
  { fundo: 'bg-ocean-50', texto: 'text-n-600' },
  { fundo: 'bg-ocean-200', texto: 'text-ocean-900' },
  { fundo: 'bg-ocean-400', texto: 'text-ocean-900' },
  { fundo: 'bg-ocean-700', texto: 'text-white' },
];
export const NEUTRO = { fundo: 'bg-n-100', texto: 'text-n-600' };

export function degrauDe(pct) {
  if (pct === null || pct === undefined) return NEUTRO;
  if (pct < 25) return DEGRAUS[0];
  if (pct < 50) return DEGRAUS[1];
  if (pct < 80) return DEGRAUS[2];
  return DEGRAUS[3];
}

const lista = (v) => (Array.isArray(v) ? v : []);
export const semPonto = (s) => s.replace(/\.$/, '');

/* sabado e domingo: a data local YYYY-MM-DD sem deriva de fuso */
export function eFimDeSemana(data) {
  const [a, m, d] = data.split('-').map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return dia === 0 || dia === 6;
}

/* Altura (%) e degrau de uma barra: com capacidade conhecida e a taxa de ocupacao (so dos servicos com
   lotacao: pessoas e lotacao saem dos mesmos servicos); sem nenhuma lotacao, o dia mais cheio da semana */
function barraDe(pessoas, pessoasComLotacao, capacidade, maximo) {
  const base = capacidade ? capacidade : maximo;
  const contadas = capacidade ? pessoasComLotacao : pessoas;
  const razao = base ? contadas / base : 0;
  const pct = Math.round(razao * 100);
  return {
    altura: contadas ? Math.max(6, Math.min(100, pct)) : 0,
    degrau: capacidade ? degrauDe(pct) : DEGRAUS[2],
  };
}

function Nota({ children }) {
  return <p className="text-[13px] font-body text-n-600">{children}</p>;
}

function Barras({ linhas, dias, erro, cortada, saidasFalhou }) {
  const t = useT();
  const lang = useLingua();
  const totais = dias.map((data, i) => {
    let pessoas = 0;
    let pessoasComLotacao = 0;
    let capacidade = 0;
    linhas.forEach((l) => {
      const c = l.celulas?.[i];
      if (!c) return;
      pessoas += c.pessoas || 0;
      if (c.capacidade) {
        capacidade += c.capacidade;
        pessoasComLotacao += c.pessoas || 0;
      }
    });
    const fechado = linhas.length > 0 && linhas.every((l) => l.celulas?.[i]?.fechada);
    return { data, pessoas, pessoasComLotacao, capacidade, fechado };
  });
  const maximo = totais.reduce((m, x) => Math.max(m, x.pessoas), 0);

  return (
    <section aria-labelledby="ocupacao-semana" className="bg-white border border-n-200 rounded-md p-4 space-y-3">
      <h2 id="ocupacao-semana" className="font-display font-semibold text-sm text-n-900">{t('dashboard.activity.next7Days')}</h2>
      {(erro || cortada) ? <Nota>{erro || t('dashboard.mare.truncated.days')}</Nota> : (
      <>
      {saidasFalhou && <Nota>{t('units.departures.placesError')}</Nota>}
      <div className="grid grid-cols-7 gap-1.5">
        {totais.map(({ data, pessoas, pessoasComLotacao, capacidade, fechado }) => {
          const { altura, degrau } = barraDe(pessoas, pessoasComLotacao, capacidade, maximo);
          const dia = diaSemanaCurto(data, lang);
          return (
            <div key={data} className="flex flex-col items-center gap-1.5">
              <div
                role="img"
                aria-label={fechado && pessoas === 0
                  ? `${dia}: ${t('units.departures.allClosed')}`
                  : t('dashboard.mare.occupancy.barAria', { day: dia, people: pessoas })}
                className={`w-full h-16 rounded-md flex overflow-hidden ${fechado && pessoas === 0 ? 'bg-n-100 items-center justify-center' : 'bg-ocean-50 items-end'}`}
              >
                {fechado && pessoas === 0
                  ? <Lock size={14} strokeWidth={1.75} aria-hidden="true" className="text-n-600" />
                  : <div className={`w-full ${degrau.fundo}`} style={{ height: `${altura}%` }} />}
              </div>
              <span className={`font-mono text-[11px] capitalize ${eFimDeSemana(data) ? 'text-n-900 font-medium' : 'text-n-600'}`}>{dia}</span>
            </div>
          );
        })}
      </div>
      </>
      )}
    </section>
  );
}

/* erro: texto quando as reservas ou os servicos nao carregaram; cortada: a lista de reservas pode ter ficado
   pelo limite de linhas, por isso as percentagens nao se mostram (travessao) e ha uma nota;
   saidasFalhou: os lugares das saidas nao carregaram, e essas actividades ficam so com as pessoas */
export default function OcupacaoDias({ linhas = [], dias = [], compacto = false, erro = null, cortada = false, saidasFalhou = false, tipo = 'activity' }) {
  const t = useT();
  /* restaurante: titulo, subtitulo e legenda da tabela falam de almoco e jantar */
  const ns = tipo === 'restaurant' ? 'dashboard.mare.occupancy.restaurant' : 'dashboard.mare.occupancy';
  const lang = useLingua();
  const rows = lista(linhas);
  const days = lista(dias);

  if (compacto) return <Barras linhas={rows} dias={days} erro={erro} cortada={cortada} saidasFalhou={saidasFalhou} />;

  const celulas = rows.flatMap((l) => lista(l.celulas));
  const haNeutra = celulas.some((c) => (c.pct === null || c.pct === undefined) && !c.fechada && !c.porLer);
  const haFechada = celulas.some((c) => c.fechada);

  /* O que a celula quer dizer, por extenso */
  const descricao = (c) => {
    if (c.porLer) return t('dashboard.saidas.people', { n: c.pessoas });
    const fechadas = c.fechada
      ? t('units.departures.allClosed')
      : c.horasFechadas?.length > 0 && t('units.departures.closedTimes', { times: c.horasFechadas.join(', ') });
    const lugares = c.pct === null || c.pct === undefined
      ? (c.fechada
        ? c.pessoas > 0 && t('dashboard.saidas.people', { n: c.pessoas })
        : t('dashboard.mare.occupancy.cellNoCapacity', { people: c.pessoas }))
      : t('dashboard.mare.occupancy.cell', { people: c.pessoas, capacity: c.capacidade });
    return [lugares, fechadas].filter(Boolean).join(' · ');
  };

  return (
    <section aria-labelledby="ocupacao-titulo" className="bg-white border border-n-200 rounded-md p-4 md:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="ocupacao-titulo" className="font-display font-semibold text-base text-n-900">{t(`${ns}.title`)}</h2>
          <p className="text-[13px] font-body text-n-600">{t(`${ns}.subtitle`)}</p>
        </div>
        <div className="flex items-center gap-2 text-xs font-body text-n-600" data-testid="ocupacao-legenda">
          <span>{t('dashboard.mare.occupancy.legendEmpty')}</span>
          {DEGRAUS.map((d) => <span key={d.fundo} aria-hidden="true" className={`w-[18px] h-3 rounded-[3px] ${d.fundo}`} />)}
          <span>{t('dashboard.mare.occupancy.legendFull')}</span>
          {haNeutra && (
            <>
              <span aria-hidden="true" className={`ml-2 w-[18px] h-3 rounded-[3px] border border-n-200 ${NEUTRO.fundo}`} />
              <span>{t('dashboard.mare.occupancy.legendNoCapacity')}</span>
            </>
          )}
          {haFechada && (
            <>
              <Lock size={12} strokeWidth={1.75} aria-hidden="true" className="ml-2" />
              <span>{t('units.departures.allClosed')}</span>
            </>
          )}
        </div>
      </div>

      {erro ? (
        <Nota>{erro}</Nota>
      ) : rows.length === 0 ? (
        <p className="text-[13px] font-body text-n-500">{t('dashboard.mare.occupancy.empty')}</p>
      ) : (
        <>
        {cortada && <Nota>{t('dashboard.mare.truncated.days')}</Nota>}
        {saidasFalhou && <Nota>{t('units.departures.placesError')}</Nota>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-separate border-spacing-1">
            <caption className="sr-only">{t(`${ns}.caption`)}</caption>
            <thead>
              <tr>
                <th scope="col" className="text-left text-xs font-body font-semibold text-n-600 pr-2">{t('dashboard.mare.occupancy.service')}</th>
                {days.map((data) => (
                  <th
                    key={data}
                    scope="col"
                    aria-label={`${formatarData(data, { weekday: 'long' }, lang)}, ${Number(data.slice(8, 10))}`}
                    className={`font-mono text-[11px] font-medium text-center ${eFimDeSemana(data) ? 'text-n-900' : 'text-n-500'}`}
                  >
                    <span className="capitalize">{diaSemanaCurto(data, lang)}</span>
                    <br />
                    {Number(data.slice(8, 10))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((linha) => (
                <tr key={linha.tourId}>
                  <th scope="row" className="text-left text-[13px] font-body font-semibold text-n-900 whitespace-nowrap pr-2">{linha.nome}</th>
                  {lista(linha.celulas).map((c) => {
                    const degrau = cortada || c.fechada ? NEUTRO : degrauDe(c.pct);
                    const semCapacidade = c.pct === null || c.pct === undefined;
                    return (
                      <td key={c.data} className="p-0">
                        <div
                          title={cortada ? undefined : descricao(c)}
                          className={`h-[34px] rounded-md font-mono text-[11px] flex items-center justify-center ${degrau.fundo} ${degrau.texto}`}
                        >
                          {cortada ? '—' : c.fechada
                            ? (
                              <span className="inline-flex items-center gap-1">
                                <Lock size={13} strokeWidth={1.75} role="img" aria-hidden="false" aria-label={descricao(c)} />
                                {c.pessoas > 0 && <span aria-hidden="true">{c.pessoas}</span>}
                              </span>
                            )
                            : (semCapacidade ? c.pessoas : `${c.pct}%`)}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  );
}
