import { useT } from '../../i18n';
import { useLingua, formatarData } from '../../utils/formatoLingua';
import { DEGRAUS, NEUTRO, degrauDe, eFimDeSemana, semPonto } from './OcupacaoDias';

/* Mapa dos quartos nas proximas noites e, em modo compacto, as barras de "Proximos 7 dias" do telemovel.
   mapa: resultado de mapaUnidades (estadiasLogic.js) = { linhas, total }; dias: datas YYYY-MM-DD. */

const lista = (v) => (Array.isArray(v) ? v : []);

function Nota({ children }) {
  return <p className="text-[13px] font-body text-n-600">{children}</p>;
}

function Barras({ total, dias, erro, cortada }) {
  const t = useT();
  const lang = useLingua();
  return (
    <section aria-labelledby="unidades-semana" className="bg-white border border-n-200 rounded-md p-4 space-y-3">
      <h2 id="unidades-semana" className="font-display font-semibold text-sm text-n-900">{t('dashboard.activity.next7Days')}</h2>
      {(erro || cortada) ? <Nota>{erro || t('dashboard.mare.truncated.days')}</Nota> : (
      <div className="grid grid-cols-7 gap-1.5">
        {dias.map((data, i) => {
          const pct = total[i]?.pct ?? 0;
          const dia = semPonto(formatarData(data, { weekday: 'short' }, lang));
          return (
            <div key={data} className="flex flex-col items-center gap-1.5">
              <div
                role="img"
                aria-label={t('dashboard.mare.units.hotel.barAria', { day: dia, pct })}
                className="w-full h-16 rounded-md bg-ocean-50 flex items-end overflow-hidden"
              >
                <div className={`w-full ${degrauDe(pct).fundo}`} style={{ height: `${pct ? Math.max(6, Math.min(100, pct)) : 0}%` }} />
              </div>
              <span className={`font-mono text-[11px] capitalize ${eFimDeSemana(data) ? 'text-n-900 font-medium' : 'text-n-600'}`}>{dia}</span>
            </div>
          );
        })}
      </div>
      )}
    </section>
  );
}

/* erro: texto quando as reservas ou os quartos nao carregaram; cortada: a lista de reservas pode ter ficado
   pelo limite de linhas, por isso as percentagens nao se mostram (travessao) e ha uma nota */
export default function OcupacaoUnidades({ mapa, dias = [], tipo = 'hotel', compacto = false, erro = null, cortada = false }) {
  const t = useT();
  const lang = useLingua();
  const k = (chave) => t(`dashboard.mare.units.${tipo}.${chave}`);
  const linhas = lista(mapa?.linhas);
  const total = lista(mapa?.total);
  const days = lista(dias);

  if (compacto) return <Barras total={total} dias={days} erro={erro} cortada={cortada} />;

  return (
    <section aria-labelledby="unidades-titulo" className="bg-white border border-n-200 rounded-md p-4 md:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="unidades-titulo" className="font-display font-semibold text-base text-n-900">{k('title')}</h2>
          <p className="text-[13px] font-body text-n-600">{k('subtitle')}</p>
        </div>
        <div className="flex items-center gap-2 text-xs font-body text-n-600" data-testid="unidades-legenda">
          <span aria-hidden="true" className="w-[18px] h-3 rounded-[3px] border border-n-200 bg-ocean-50" />
          <span>{k('free')}</span>
          <span aria-hidden="true" className="ml-2 w-[18px] h-3 rounded-[3px] bg-ocean-700" />
          <span>{k('busy')}</span>
        </div>
      </div>

      {erro ? (
        <Nota>{erro}</Nota>
      ) : linhas.length === 0 ? (
        <p className="text-[13px] font-body text-n-500">{k('empty')}</p>
      ) : (
        <>
        {cortada && <Nota>{t('dashboard.mare.truncated.days')}</Nota>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-separate border-spacing-1">
            <caption className="sr-only">{k('caption')}</caption>
            <thead>
              <tr>
                <th scope="col" className="text-left text-xs font-body font-semibold text-n-600 pr-2">{k('unit')}</th>
                {days.map((data) => (
                  <th
                    key={data}
                    scope="col"
                    aria-label={`${formatarData(data, { weekday: 'long' }, lang)}, ${Number(data.slice(8, 10))}`}
                    className={`font-mono text-[11px] font-medium text-center ${eFimDeSemana(data) ? 'text-n-900' : 'text-n-500'}`}
                  >
                    <span className="capitalize">{semPonto(formatarData(data, { weekday: 'short' }, lang))}</span>
                    <br />
                    {Number(data.slice(8, 10))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row" className="text-left text-[13px] font-body font-semibold text-n-900 whitespace-nowrap pr-2">{k('total')}</th>
                {days.map((data, i) => {
                  const pct = total[i]?.pct;
                  const semValor = cortada || pct === null || pct === undefined;
                  const degrau = semValor ? NEUTRO : degrauDe(pct);
                  return (
                    <td key={data} className="p-0">
                      <div className={`h-[34px] rounded-md font-mono text-[11px] flex items-center justify-center ${degrau.fundo} ${degrau.texto}`}>
                        {semValor ? '—' : `${pct}%`}
                      </div>
                    </td>
                  );
                })}
              </tr>
              {linhas.map((linha) => (
                <tr key={linha.unidadeId}>
                  <th scope="row" className="text-left text-[13px] font-body font-semibold text-n-900 whitespace-nowrap pr-2">{linha.nome}</th>
                  {lista(linha.celulas).map((c) => {
                    const estado = c.ocupada ? k('busy') : k('free');
                    const cor = cortada ? NEUTRO.fundo : (c.ocupada ? DEGRAUS[3].fundo : DEGRAUS[0].fundo);
                    return (
                      <td key={c.data} className="p-0">
                        <div
                          title={cortada ? undefined : estado}
                          className={`h-[34px] rounded-md font-mono text-[11px] flex items-center justify-center ${cor} ${cortada ? NEUTRO.texto : ''}`}
                        >
                          {cortada ? '—' : <span className="sr-only">{estado}</span>}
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
