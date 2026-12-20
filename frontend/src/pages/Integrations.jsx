import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, ArrowRight } from 'lucide-react';
import { listUnits } from '../services/unitsService';
import { useT } from '../i18n';
import PageHeader from '../components/layout/PageHeader';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import LoadingSpinner from '../components/shared/LoadingSpinner';
import { mensagemErro } from '../utils/mensagemErro';
import { eItemDoMenu } from '../utils/tiposMenu';
import CatalogoApiCard from './integrations/CatalogoApiCard';
import useAuthStore from '../store/authStore';

/* Estilo Mare: cartao de pagina, titulo de cartao e figuras (codigos) */
const CARTAO = 'bg-white rounded-[18px] border border-mare-card p-[22px] min-w-0';
const TITULO = 'font-display text-lg font-semibold text-ocean-900';
const NUM = 'font-mono tabular-nums';

/* A GetYourGuide liga-se pela API de integrador: uma reserva chega ao servico cujo
   ota_product_ids.getyourguide e o codigo do produto. Contam so os servicos activos
   (os pratos e menus do Menu Digital nao se reservam pela GetYourGuide). */
function servicosComGyg(units) {
  return (units || [])
    .filter((u) => u.status !== 'inactive' && !eItemDoMenu(u))
    .map((u) => ({ id: u.id, name: u.name, codigo: String(u.ota_product_ids?.getyourguide ?? '').trim() }))
    .filter((u) => u.codigo);
}

function CartaoGyg({ servicos }) {
  const t = useT();
  const ligada = servicos.length > 0;

  return (
    <article className={`${CARTAO} flex flex-col gap-4`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-[12px] bg-sand-600 flex items-center justify-center text-white font-display font-bold text-sm shrink-0">
            G
          </div>
          <div className="min-w-0">
            <h2 className={`${TITULO} break-words`}>GetYourGuide</h2>
            <p className="text-xs font-body text-n-600 mt-0.5">{t('integrationsPage.getyourguideDescription')}</p>
          </div>
        </div>
        <div className="shrink-0">
          <Badge variant={ligada ? 'confirmed' : 'default'}>
            {ligada ? t('integrationsPage.connected') : t('integrationsPage.notConnected')}
          </Badge>
        </div>
      </div>

      {ligada ? (
        <div>
          <p className="text-xs font-body font-semibold text-n-700 mb-2">{t('integrationsPage.servicesTitle')}</p>
          <ul className="divide-y divide-mare-card">
            {servicos.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm font-body">
                <span className="text-n-800 min-w-0 break-words">{s.name}</span>
                <span className={`${NUM} text-xs text-ocean-700 break-all shrink-0`}>{s.codigo}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm font-body text-n-600">{t('integrationsPage.noServices')}</p>
      )}

      <div className="bg-mare-head rounded-[14px] px-4 py-3 space-y-1 text-xs font-body text-ocean-700">
        <p>{t('integrationsPage.howAuto')}</p>
        <p>{t('integrationsPage.howConnect', { field: t('unitForm.editors.otaGyg') })}</p>
      </div>

      <div className="flex flex-wrap gap-2 pt-3 border-t border-mare-card">
        <Button as={Link} to="/unidades" size="sm" variant="secondary" iconRight={ArrowRight} className="min-h-11 md:min-h-0">
          {t('integrationsPage.openServices')}
        </Button>
      </div>
    </article>
  );
}

export default function Integrations() {
  const t = useT();
  /* A GetYourGuide so serve actividades; a API de catalogo serve todos os tipos */
  const tipo = useAuthStore((s) => s.operator?.operator_type);
  const comGyg = !tipo || tipo === 'activity';
  const [servicos, setServicos] = useState([]);
  const [loading, setLoading] = useState(comGyg);
  const [erro, setErro] = useState('');

  async function carregar() {
    if (!comGyg) return;
    setLoading(true);
    setErro('');
    try {
      setServicos(servicosComGyg(await listUnits()));
    } catch (err) {
      setErro(mensagemErro(err, t, t('integrationsPage.loadError')));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  return (
    <div>
      <PageHeader
        eyebrow={t('nav.sections.crescimento')}
        title={t('nav.integrations')}
        subtitle={comGyg ? t('integrationsPage.subtitle') : t('integrationsPage.subtitleCatalog')}
        actions={comGyg && (
          <Button variant="secondary" icon={RefreshCw} onClick={carregar} loading={loading}>
            {t('integrationsPage.refresh')}
          </Button>
        )}
      />

      {loading ? (
        <div className="flex justify-center py-20"><LoadingSpinner size={32} /></div>
      ) : erro ? (
        /* uma falha nao pode parecer "Por ligar": sem cartao, so o erro e o botao para tentar de novo */
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm font-body px-4 py-3 rounded-[14px] bg-[var(--error-light)] text-[var(--error)]">
          <span className="min-w-0 break-words">{erro}</span>
          <Button size="sm" variant="secondary" icon={RefreshCw} onClick={carregar} className="min-h-11 md:min-h-0">
            {t('integrationsPage.retry')}
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {comGyg && <CartaoGyg servicos={servicos} />}
          <CatalogoApiCard />
        </div>
      )}
    </div>
  );
}
