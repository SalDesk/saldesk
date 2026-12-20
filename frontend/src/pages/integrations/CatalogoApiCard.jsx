import { useEffect, useState } from 'react';
import { KeyRound, Copy, Check, ExternalLink, Trash2, RefreshCw } from 'lucide-react';
import { useT } from '../../i18n';
import Button from '../../components/ui/Button';
import Badge from '../../components/ui/Badge';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import { obterChave, criarChave, apagarChave } from '../../services/catalogKeysService';
import { formatarData, useLingua } from '../../utils/formatoLingua';
import { mensagemErro } from '../../utils/mensagemErro';

/* Mesmo estilo dos outros cartoes da pagina Integracoes */
const CARTAO = 'bg-white rounded-[18px] border border-mare-card p-[22px] min-w-0';
const TITULO = 'font-display text-lg font-semibold text-ocean-900';
const DOCS_URL = 'https://saldesk.cv/api';
const DATA = { day: '2-digit', month: '2-digit', year: 'numeric' };

/* Chave da API de catalogo (sites com servidor proprio). A chave em claro so aparece logo a seguir
   a ser criada; depois o painel so sabe os ultimos 4 caracteres. */
export default function CatalogoApiCard() {
  const t = useT();
  const lang = useLingua();
  const [estado, setEstado] = useState(null);
  const [chaveNova, setChaveNova] = useState('');
  const [copiada, setCopiada] = useState(false);
  const [aConfirmar, setAConfirmar] = useState(null); // 'replace' | 'delete'
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');

  async function carregar() {
    setErro('');
    try {
      setEstado(await obterChave());
    } catch (err) {
      setErro(mensagemErro(err, t, t('integrationsPage.catalogApi.loadError')));
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criar() {
    setAConfirmar(null);
    setOcupado(true);
    setErro('');
    try {
      const nova = await criarChave();
      setChaveNova(nova.key);
      setCopiada(false);
      setEstado({ exists: true, last4: nova.last4, created_at: nova.created_at, last_used_at: null });
    } catch (err) {
      setErro(mensagemErro(err, t, t('integrationsPage.catalogApi.loadError')));
    } finally {
      setOcupado(false);
    }
  }

  async function apagar() {
    setAConfirmar(null);
    setOcupado(true);
    setErro('');
    try {
      await apagarChave();
      setChaveNova('');
      setEstado({ exists: false, last4: null, created_at: null, last_used_at: null });
    } catch (err) {
      setErro(mensagemErro(err, t, t('integrationsPage.catalogApi.loadError')));
    } finally {
      setOcupado(false);
    }
  }

  function copiar() {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(chaveNova).then(() => setCopiada(true), () => {});
  }

  const temChave = !!estado?.exists;

  return (
    <article className={`${CARTAO} flex flex-col gap-4`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-[12px] bg-ocean-700 flex items-center justify-center text-white shrink-0">
            <KeyRound size={18} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h2 className={`${TITULO} break-words`}>{t('integrationsPage.catalogApi.title')}</h2>
            <p className="text-xs font-body text-n-600 mt-0.5">{t('integrationsPage.catalogApi.description')}</p>
          </div>
        </div>
        {temChave && (
          <div className="shrink-0">
            <Badge variant="confirmed">{t('integrationsPage.catalogApi.active')}</Badge>
          </div>
        )}
      </div>

      {estado === null && !erro ? (
        <div className="flex justify-center py-4"><LoadingSpinner size={24} /></div>
      ) : temChave ? (
        <div className="text-sm font-body space-y-1">
          <p className="font-mono tabular-nums text-ocean-700 break-all">{`sdk_••••${estado.last4}`}</p>
          <p className="text-xs text-n-600">
            {t('integrationsPage.catalogApi.createdAt', { date: formatarData(estado.created_at, DATA, lang) })}
            {' · '}
            {estado.last_used_at
              ? t('integrationsPage.catalogApi.lastUsed', { when: formatarData(estado.last_used_at, DATA, lang) })
              : t('integrationsPage.catalogApi.neverUsed')}
          </p>
        </div>
      ) : estado ? (
        <p className="text-sm font-body text-n-600">{t('integrationsPage.catalogApi.noKey')}</p>
      ) : null}

      {chaveNova && (
        <div className="bg-mare-head rounded-[14px] px-4 py-3 space-y-2">
          <p className="text-xs font-body font-semibold text-ocean-900">{t('integrationsPage.catalogApi.saveNow')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="font-mono text-xs text-ocean-700 break-all min-w-0 flex-1">{chaveNova}</code>
            <Button size="sm" variant="secondary" icon={copiada ? Check : Copy} onClick={copiar} className="min-h-11 md:min-h-8">
              {copiada ? t('integrationsPage.catalogApi.copied') : t('integrationsPage.catalogApi.copy')}
            </Button>
          </div>
        </div>
      )}

      {erro && (
        <p role="alert" className="text-sm font-body px-4 py-3 rounded-[14px] bg-[var(--error-light)] text-[var(--error)] break-words">{erro}</p>
      )}

      <div className="flex flex-wrap gap-2 pt-3 border-t border-mare-card">
        {estado && (temChave ? (
          <>
            <Button size="sm" variant="secondary" icon={RefreshCw} loading={ocupado} onClick={() => setAConfirmar('replace')} className="min-h-11 md:min-h-8">
              {t('integrationsPage.catalogApi.createNew')}
            </Button>
            <Button size="sm" variant="ghost" icon={Trash2} disabled={ocupado} onClick={() => setAConfirmar('delete')} className="min-h-11 md:min-h-8">
              {t('integrationsPage.catalogApi.delete')}
            </Button>
          </>
        ) : (
          <Button size="sm" icon={KeyRound} loading={ocupado} onClick={criar} className="min-h-11 md:min-h-8">
            {t('integrationsPage.catalogApi.create')}
          </Button>
        ))}
        <Button as="a" href={DOCS_URL} target="_blank" rel="noopener noreferrer" size="sm" variant="ghost" iconRight={ExternalLink} className="min-h-11 md:min-h-8">
          {t('integrationsPage.catalogApi.docs')}
        </Button>
      </div>

      {aConfirmar && (
        <ConfirmDialog
          mensagem={t('integrationsPage.catalogApi.confirmReplace')}
          onConfirmar={aConfirmar === 'delete' ? apagar : criar}
          onCancelar={() => setAConfirmar(null)}
          danger={aConfirmar === 'delete'}
        />
      )}
    </article>
  );
}
