import { useState, useEffect, useCallback, useRef } from 'react';
import { ChevronLeft, ChevronRight, Wallet } from 'lucide-react';
import { getPartnerAccounts, markPartnerBookingsPaid } from '../../services/partnerBookingsService';
import Button from '../../components/ui/Button';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import EmptyState from '../../components/ui/EmptyState';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import { useT } from '../../i18n';
import { mensagemErro } from '../../utils/mensagemErro';
import { hojeCaboVerde } from '../../utils/hojeCaboVerde';
import { LOCALES, useLingua } from '../../utils/formatoLingua';
import { formatDate, eurosDecimais } from '../reservations/shared';

/* ── Estilo Mare, o mesmo dos outros separadores de Parcerias ── */
const CARTAO = 'bg-white rounded-[18px] border border-mare-card p-[22px] min-w-0';
const TITULO = 'font-display text-[18px] font-semibold text-ocean-900';
const NUM = 'font-mono tabular-nums';

/* mes seguinte ou anterior de um YYYY-MM */
function deslocarMes(mes, delta) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function rotuloMes(mes, lang) {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString(LOCALES[lang] || LOCALES.pt, { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/* ── Um bloco (a receber ou a pagar) com um cartao por parceiro ── */
function BlocoContas({ titulo, grupos, lang, podeMarcar, onMarcar }) {
  const t = useT();
  return (
    <section aria-label={titulo}>
      <h2 className={`${TITULO} mb-3`}>{titulo}</h2>
      {grupos.length === 0 ? (
        <div className={CARTAO}><p className="text-sm font-body text-n-600">{t('partnersPage.accounts.noneBlock')}</p></div>
      ) : (
        <div className="space-y-3">
          {grupos.map(g => {
            const idsPorPagar = g.linhas.filter(l => !l.paid_at).map(l => l.id);
            return (
              <article key={g.partner_operator_id} className={CARTAO} aria-label={g.partner_name}>
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <p className="font-display font-semibold text-base text-ocean-900 break-words min-w-0 basis-[10rem] flex-1">{g.partner_name}</p>
                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-right">
                    <div>
                      <p className={`${NUM} font-bold text-sm text-ocean-900`}>{eurosDecimais(g.total, lang)}</p>
                      <p className="text-[11px] font-body text-n-600">{t('partnersPage.accounts.total')}</p>
                    </div>
                    <div>
                      <p className={`${NUM} font-bold text-sm text-ocean-900`}>{eurosDecimais(g.pendente, lang)}</p>
                      <p className="text-[11px] font-body text-n-600">{t('partnersPage.accounts.pending')}</p>
                    </div>
                  </div>
                </div>
                <ul className="mt-3 divide-y divide-n-100">
                  {g.linhas.map(l => (
                    <li key={l.id} className="py-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <div className="flex-1 min-w-0 basis-[12rem]">
                        <p className="text-sm font-body font-semibold text-n-900 break-words">{l.unit_name}</p>
                        <p className="text-xs font-body text-n-600">
                          {formatDate(l.service_date)}{l.start_time ? ` ${String(l.start_time).slice(0, 5)}` : ''} · {t('partnersPage.accounts.guests', { n: l.guests })}
                        </p>
                      </div>
                      <p className={`${NUM} text-sm text-n-900`}>{eurosDecimais(l.partner_price, lang)}</p>
                      <Badge variant={l.paid_at ? 'ready' : 'warning'}>
                        {l.paid_at ? t('partnersPage.accounts.paid') : t('partnersPage.accounts.unpaid')}
                      </Badge>
                      {podeMarcar && !l.paid_at && (
                        <Button size="sm" variant="secondary" className="min-h-11 md:min-h-0" onClick={() => onMarcar([l.id])}>
                          {t('partnersPage.accounts.markPaid')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
                {podeMarcar && idsPorPagar.length > 0 && (
                  <div className="mt-3">
                    <Button size="sm" className="min-h-11 md:min-h-0" onClick={() => onMarcar(idsPorPagar)}>
                      {t('partnersPage.accounts.markMonthPaid')}
                    </Button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ── Contas com parceiros SalDesk, mes a mes ──
   onPaid: avisa a pagina depois de marcar como pago, para os totais do dashboard se actualizarem */
export default function ContasParceiros({ onPaid } = {}) {
  const t = useT();
  const lang = useLingua();
  const [mes,     setMes]     = useState(() => hojeCaboVerde().slice(0, 7));
  const [dados,   setDados]   = useState(null);
  const [loading, setLoading] = useState(true);
  const [erro,    setErro]    = useState('');
  const [aMarcar, setAMarcar] = useState(null); /* ids a marcar, a espera do metodo */
  const [aGravar, setAGravar] = useState(false);
  const pedido = useRef(0); /* contador: so a resposta do pedido mais recente conta */

  const carregar = useCallback(async () => {
    const meu = ++pedido.current;
    setLoading(true);
    setErro('');
    try {
      const r = await getPartnerAccounts(mes);
      if (meu === pedido.current) setDados(r);
    } catch (err) {
      if (meu !== pedido.current) return;
      setDados(null);
      setErro(mensagemErro(err, t, t('partnersPage.accounts.errLoad')));
    } finally {
      if (meu === pedido.current) setLoading(false);
    }
  }, [mes]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { carregar(); }, [carregar]);

  async function confirmarMetodo(method) {
    const ids = aMarcar;
    setAGravar(true);
    setErro('');
    try {
      await markPartnerBookingsPaid({ ids, method });
      setAMarcar(null);
      if (onPaid) onPaid();
      await carregar();
    } catch (err) {
      setAMarcar(null);
      setErro(mensagemErro(err, t, t('partnersPage.accounts.errPay')));
    } finally {
      setAGravar(false);
    }
  }

  const receber = dados?.receber || [];
  const pagar   = dados?.pagar   || [];
  const vazio   = !loading && dados && receber.length === 0 && pagar.length === 0;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <button type="button" aria-label={t('partnersPage.accounts.prevMonth')} onClick={() => setMes(m => deslocarMes(m, -1))}
          className="w-11 h-11 md:w-9 md:h-9 inline-flex items-center justify-center rounded-[10px] border border-mare-card bg-white text-n-700 hover:bg-n-50">
          <ChevronLeft size={16} strokeWidth={1.75} />
        </button>
        <p className="font-display font-semibold text-base text-ocean-900 capitalize min-w-[9rem] text-center" aria-live="polite">{rotuloMes(mes, lang)}</p>
        <button type="button" aria-label={t('partnersPage.accounts.nextMonth')} onClick={() => setMes(m => deslocarMes(m, 1))}
          className="w-11 h-11 md:w-9 md:h-9 inline-flex items-center justify-center rounded-[10px] border border-mare-card bg-white text-n-700 hover:bg-n-50">
          <ChevronRight size={16} strokeWidth={1.75} />
        </button>
      </div>

      {erro && <p role="alert" className="text-xs text-[var(--error)]">{erro}</p>}

      {loading && <div className="flex justify-center py-12"><LoadingSpinner size={28} /></div>}

      {vazio && (
        <section className="bg-white rounded-[18px] border border-mare-card min-w-0 overflow-hidden">
          <EmptyState icon={Wallet} title={t('partnersPage.accounts.empty')} />
        </section>
      )}

      {!loading && dados && !vazio && (
        <div className="space-y-6">
          <BlocoContas titulo={t('partnersPage.accounts.receivable')} grupos={receber} lang={lang} podeMarcar onMarcar={setAMarcar} />
          <BlocoContas titulo={t('partnersPage.accounts.payable')} grupos={pagar} lang={lang} podeMarcar={false} />
        </div>
      )}

      {aMarcar && (
        <Modal open onClose={() => setAMarcar(null)} title={t('partnersPage.accounts.methodTitle')} size="sm">
          <div className="space-y-4">
            <p className="text-sm font-body text-n-600">{t('partnersPage.accounts.methodHelp')}</p>
            <div className="flex gap-3">
              <Button className="flex-1 min-h-11 md:min-h-0" loading={aGravar} onClick={() => confirmarMetodo('transfer')}>{t('partnersPage.accounts.transfer')}</Button>
              <Button className="flex-1 min-h-11 md:min-h-0" loading={aGravar} onClick={() => confirmarMetodo('cash')}>{t('partnersPage.accounts.cash')}</Button>
            </div>
            <Button variant="secondary" className="w-full" onClick={() => setAMarcar(null)}>{t('partnersPage.accounts.cancel')}</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
