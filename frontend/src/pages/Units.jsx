import { useState, useEffect, useMemo } from 'react';
import { Plus, QrCode, Link as LinkIcon, Copy, CheckCircle, Sparkles } from 'lucide-react';
import { listUnits, createUnit, updateUnitComAvisos, deleteUnit, toggleUnitStatus, updateConectStatus } from '../services/unitsService';
import { saveUnitPickups } from '../services/pickupsService';
import { getQrCode } from '../services/marketingService';
import useAuthStore from '../store/authStore';
import { useT } from '../i18n';
import PageHeader from '../components/layout/PageHeader';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import UnitList from '../components/units/UnitList';
import UnitForm, { parseTourMeta } from '../components/units/UnitForm';
import AvisosSaidas from '../components/units/AvisosSaidas';
import SaidasModal from '../components/units/SaidasModal';
import LoadingSpinner from '../components/shared/LoadingSpinner';
import { mensagemErro } from '../utils/mensagemErro';

const CAIXA_ERRO = 'text-sm font-body px-4 py-3 rounded-[14px] bg-[var(--error-light)] text-[var(--error)]';

function TableQrModal({ unit, onClose }) {
  const t = useT();
  const { operator } = useAuthStore();
  const meta = parseTourMeta(unit?.description);
  const [blobUrl, setBlobUrl] = useState(null);
  const [copied,  setCopied]  = useState(false);
  const url = unit && operator ? `${window.location.origin}/book/${operator.slug}/mesa/${unit.id}` : '';

  useEffect(() => {
    if (!unit) { setBlobUrl(null); return; }
    let revoke = null;
    getQrCode({ unitId: unit.id }).then(blob => {
      const u = URL.createObjectURL(blob);
      revoke = u;
      setBlobUrl(u);
    }).catch(() => setBlobUrl(null));
    return () => { if (revoke) URL.revokeObjectURL(revoke); };
  }, [unit]);

  function download() {
    if (!blobUrl) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `qrcode-mesa-${meta.number || unit.id}.png`;
    a.click();
  }

  function copyLink() {
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <Modal open={!!unit} onClose={onClose} title={`QR — ${unit?.name || ''}`} size="sm" footer={null}>
      {blobUrl && (
        <img src={blobUrl} alt={t('units.qrAlt')} className="w-40 h-40 mx-auto mb-4 rounded-md border border-n-200" />
      )}
      <div className="flex items-center gap-2 bg-n-50 border border-n-200 rounded-md px-3 py-2 mb-3">
        <LinkIcon size={12} strokeWidth={1.75} className="text-n-400 shrink-0" />
        <span className="text-xs font-mono text-n-700 truncate flex-1">{url}</span>
        <button onClick={copyLink} aria-label={t('units.copyLink')} className="p-1 text-n-400 hover:text-ocean-700 transition-colors shrink-0">
          {copied ? <CheckCircle size={13} strokeWidth={1.75} className="text-[var(--success)]" /> : <Copy size={13} strokeWidth={1.75} />}
        </button>
      </div>
      <Button onClick={download} className="w-full" icon={QrCode}>{t('units.downloadQr')}</Button>
    </Modal>
  );
}

/* Textos da pagina por tipo de operador (units.page.<tipo>.*); um tipo sem textos proprios usa os do hotel */
const PAGINAS = ['activity', 'hotel', 'rentacar', 'restaurant'];

export default function Units() {
  const t = useT();
  const { operator } = useAuthStore();
  const opType = operator?.operator_type || 'hotel';
  const pagina = PAGINAS.includes(opType) ? opType : 'hotel';

  const [units,        setUnits]        = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [modal,        setModal]        = useState(null);
  const [formLoading,  setFormLoading]  = useState(false);
  /* { alvo, texto }: erro da ultima gravacao; alvo: 'create' ou o id da unidade a que pertence */
  const [formError,    setFormError]    = useState(null);
  /* { unitId, lista, terminado }: avisos da ultima gravacao; terminado: ja nao ha nada por gravar */
  const [avisos,       setAvisos]       = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError,  setDeleteError]  = useState('');
  const [deleting,     setDeleting]     = useState(false);
  const [loadError,    setLoadError]    = useState(false);
  const [actionError,  setActionError]  = useState('');
  const [qrTarget,     setQrTarget]     = useState(null);
  const [saidasDe,     setSaidasDe]     = useState(null);

  /* discreto: le outra vez sem tirar a lista do ecra; se falhar fica a que la estava */
  async function carregar({ discreto = false } = {}) {
    if (!discreto) setLoading(true);
    setLoadError(false);
    try {
      const data = await listUnits();
      const filtered = opType === 'restaurant'
        ? data.filter(u => u.unit_type !== 'menu_item' && u.unit_type !== 'tasting_menu')
        : data;
      setUnits(filtered);
    } catch {
      if (!discreto) setLoadError(true);
    } finally {
      if (!discreto) setLoading(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  /* recolhas: lista de locais de recolha a gravar depois da unidade; undefined quando nao mudou */
  async function handleSave(dados, recolhas) {
    const alvo = modal === 'create' ? 'create' : modal.id;
    setFormError(null);
    setAvisos(null);
    setFormLoading(true);
    try {
      if (modal === 'create') {
        const unit = await createUnit(dados);
        setUnits((actuais) => [unit, ...actuais]);
        setModal((aberta) => (aberta === 'create' ? null : aberta));
      } else {
        const { unit, warnings } = await updateUnitComAvisos(alvo, dados);
        let lista = warnings;
        setUnits((actuais) => actuais.map((u) => (u.id === unit.id ? unit : u)));
        /* A janela passa a comparar com o que ficou gravado, para uma segunda tentativa enviar o certo */
        setModal((aberta) => (aberta?.id === unit.id ? unit : aberta));
        const comAvisos = (terminado) => setAvisos(lista.length ? { unitId: unit.id, lista, terminado } : null);
        if (recolhas) {
          try {
            const daLista = await saveUnitPickups(unit.id, recolhas);
            /* Este pedido voltou a ligar as reservas, ja com as quotas novas: valem os avisos dele. Os da
               capacidade so vem no primeiro. */
            lista = [...warnings.filter((a) => a.code === 'CAPACITY_BELOW_BOOKED'), ...daLista];
          } catch (err) {
            comAvisos(false);
            setFormError({ alvo, texto: t('units.departures.pickupsFailed', { reason: mensagemErro(err, t, t('errors.generic')) }) });
            return;
          }
        }
        comAvisos(true);
        if (!lista.length) setModal((aberta) => (aberta?.id === unit.id ? null : aberta));
      }
    } catch (err) {
      setFormError({ alvo, texto: mensagemErro(err, t, t('errors.generic')) });
    } finally {
      setFormLoading(false);
    }
  }

  async function handleToggle(unit) {
    const next = unit.status === 'inactive' ? 'active' : 'inactive';
    setActionError('');
    try {
      const updated = await toggleUnitStatus(unit.id, next);
      setUnits((actuais) => actuais.map((u) => (u.id === updated.id ? updated : u)));
    } catch (err) {
      setActionError(mensagemErro(err, t, t('errors.generic')));
    }
  }

  async function handleSubmitConect(unit) {
    const next = ['published', 'paused'].includes(unit.conect_status) ? 'draft' : 'pending_review';
    setActionError('');
    try {
      const updated = await updateConectStatus(unit.id, next);
      setUnits((actuais) => actuais.map((u) => (u.id === updated.id ? updated : u)));
    } catch (err) {
      setActionError(mensagemErro(err, t, t('errors.generic')));
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleteError('');
    setDeleting(true);
    try {
      await deleteUnit(deleteTarget.id);
      setUnits((actuais) => actuais.filter((u) => u.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(mensagemErro(err, t, t('errors.generic')));
    } finally {
      setDeleting(false);
    }
  }

  /* abre (unidade) ou fecha (null) a confirmacao, sempre sem o erro da vez anterior */
  function confirmarEliminar(unit) {
    setDeleteError('');
    setDeleteTarget(unit);
  }

  const stats = useMemo(() => ({
    total:    units.length,
    active:   units.filter(u => u.status !== 'inactive').length,
    inactive: units.filter(u => u.status === 'inactive').length,
  }), [units]);

  /* Recomendacoes e o "eyebrow" de coordenadas no SalDesk Conect dependem
     de category_id/lat/lng -- so ficam mudos sem isto preenchido (nunca
     inventamos categoria/coordenadas). Mesas de restaurante nunca sao
     elegiveis para o Conect (so os pratos, geridos no Menu Digital), por
     isso o lembrete nao se aplica a elas. */
  const incompleteUnits = opType === 'restaurant' ? [] : units.filter(
    (u) => u.status !== 'inactive' && (!u.category_id || u.lat == null || u.lng == null)
  );

  /* alvo: 'create' ou a unidade a editar, sempre sem os erros e avisos da vez anterior */
  function abrirFicha(alvo) {
    setFormError(null);
    setAvisos(null);
    setModal(alvo);
  }
  const erroDaFicha = formError && formError.alvo === (modal?.id || modal) ? formError.texto : '';
  /* Um pedido a uma unidade que falhou pode ter gravado na mesma: ao fechar le-se o que ficou no servidor */
  function fecharFicha() {
    setModal(null);
    if (erroDaFicha && modal !== 'create') carregar({ discreto: true });
  }
  const abrirCriar = () => abrirFicha('create');
  const avisosDaFicha = avisos && avisos.unitId === modal?.id ? avisos : null;

  const newBtn = t(`units.page.${pagina}.newBtn`);
  const modalTitle = modal === 'create'
    ? newBtn
    : modal ? `${t(`units.page.${pagina}.editPrefix`)}: ${modal.name}` : '';

  return (
    <div>
      <PageHeader
        eyebrow={t('nav.sections.operacao')}
        title={t(`units.page.${pagina}.title`)}
        subtitle={t(`units.page.${pagina}.subtitle`, { n: stats.total })}
        actions={
          <Button icon={Plus} onClick={abrirCriar}>
            {newBtn}
          </Button>
        }
      />

      {!loading && units.length > 0 && (
        <div className="flex flex-wrap gap-3 mb-6">
          <div className="rounded-full border border-mare-card bg-white px-4 py-2 flex items-center gap-2">
            <span className="text-xs font-body font-semibold text-n-600">{t('units.statTotal')}</span>
            <span className="font-mono font-bold text-sm text-ocean-900 tabular-nums">{stats.total}</span>
          </div>
          <div className="rounded-full border border-mare-card bg-white px-4 py-2 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-turquoise-600" />
            <span className="text-xs font-body font-semibold text-n-600">{t('units.statActive')}</span>
            <span className="font-mono font-bold text-sm text-ocean-900 tabular-nums">{stats.active}</span>
          </div>
          {stats.inactive > 0 && (
            <div className="rounded-full border border-mare-card bg-white px-4 py-2 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-n-300" />
              <span className="text-xs font-body font-semibold text-n-600">{t('units.statInactive')}</span>
              <span className="font-mono font-bold text-sm text-ocean-900 tabular-nums">{stats.inactive}</span>
            </div>
          )}
        </div>
      )}

      {!loading && incompleteUnits.length > 0 && (
        <div className="mb-6 px-4 py-3 bg-sand-50 border border-sand-100 rounded-[14px] flex items-start gap-3">
          <Sparkles size={16} strokeWidth={1.75} className="text-sand-600 shrink-0 mt-0.5" />
          <p className="text-sm font-body text-n-700">
            <span className="font-semibold">{incompleteUnits.length}</span>
            {' '}{t(incompleteUnits.length === 1 ? 'units.incompleteOne' : 'units.incompleteMany')}
          </p>
        </div>
      )}

      {actionError && <p role="alert" className={`${CAIXA_ERRO} mb-6`}>{actionError}</p>}

      {loading ? (
        <div className="flex justify-center py-20">
          <LoadingSpinner size={32} />
        </div>
      ) : loadError ? (
        <div className={`${CAIXA_ERRO} flex flex-wrap items-center justify-between gap-3`}>
          <p role="alert">{t('units.loadError')}</p>
          <Button size="sm" variant="secondary" onClick={carregar} className="min-h-11 md:min-h-0">{t('units.retry')}</Button>
        </div>
      ) : (
        <UnitList
          units={units}
          operatorType={opType}
          onEdit={abrirFicha}
          onDelete={confirmarEliminar}
          onToggle={handleToggle}
          onSubmitConect={handleSubmitConect}
          onViewQr={opType === 'restaurant' ? setQrTarget : undefined}
          onDepartures={setSaidasDe}
          onCreate={abrirCriar}
          createLabel={newBtn}
        />
      )}

      <TableQrModal unit={qrTarget} onClose={() => setQrTarget(null)} />

      {saidasDe && <SaidasModal unit={saidasDe} onClose={() => setSaidasDe(null)} />}

      <Modal
        open={!!modal}
        onClose={fecharFicha}
        title={modalTitle}
        size={['activity', 'hotel', 'rentacar'].includes(opType) ? 'lg' : 'sm'}
        footer={null}
      >
        {modal && !avisosDaFicha?.terminado && (
          <UnitForm
            unit={modal !== 'create' ? modal : null}
            operatorType={opType}
            onSave={handleSave}
            onCancel={fecharFicha}
            loading={formLoading}
            error={erroDaFicha}
          />
        )}
        {avisosDaFicha && (
          <div className="mt-4 first:mt-0 space-y-4">
            <AvisosSaidas avisos={avisosDaFicha.lista} />
            {avisosDaFicha.terminado && (
              <Button onClick={() => setModal(null)} className="w-full" autoFocus>{t('common.close')}</Button>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={!!deleteTarget}
        onClose={() => confirmarEliminar(null)}
        title={t('common.confirm')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => confirmarEliminar(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={handleDelete} loading={deleting}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm font-body text-n-700">
          {t(`units.page.${pagina}.deleteMsg`, { name: deleteTarget?.name || '' })}
        </p>
        {deleteError && <p role="alert" className={`${CAIXA_ERRO} mt-4`}>{deleteError}</p>}
      </Modal>
    </div>
  );
}
