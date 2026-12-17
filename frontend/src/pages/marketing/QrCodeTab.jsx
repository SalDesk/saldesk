import { useState, useEffect } from 'react';
import { QrCode, RefreshCw, Download } from 'lucide-react';
import { getQrCode } from '../../services/marketingService';
import Button from '../../components/ui/Button';
import { Select } from '../../components/ui/Input';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import { useT } from '../../i18n';
import { CARTAO, CAIXA, TITULO } from './shared';

const QR_COLORS     = ['#0D5470', '#062A38', '#D4A82A', '#1A7A4A', '#B91C1C', '#1A2332'];

/* ── QrCodeTab ── */
export default function QrCodeTab({ slug, units, bookingLink }) {
  const t = useT();
  const [selectedUnit, setSelectedUnit] = useState('');
  const [qrColor,      setQrColor]      = useState('#0D5470');
  const [qrSize,       setQrSize]       = useState('300');
  const [qrUrl,        setQrUrl]        = useState('');
  const [loading,      setLoading]      = useState(false);
  const [erro,         setErro]         = useState(false);

  const parametros = (extra = {}) => {
    const params = { size: qrSize, color: qrColor.replace('#', ''), ...extra };
    if (selectedUnit) params.unitId = selectedUnit;
    return params;
  };

  function generateQr() {
    setLoading(true);
    setErro(false);
    getQrCode(parametros())
      .then(blob => setQrUrl(URL.createObjectURL(blob)))
      .catch(() => { setQrUrl(''); setErro(true); })
      .finally(() => setLoading(false));
  }

  /* endereco que o QR abre (o mesmo que o servidor codifica) */
  const base = bookingLink || (slug ? `${window.location.origin}/book/${slug}` : '');
  const destino = selectedUnit ? `${base}/mesa/${selectedUnit}` : base;

  useEffect(() => { generateQr(); }, [selectedUnit]);

  function downloadPng() {
    if (!qrUrl) return;
    const a = document.createElement('a');
    a.href = qrUrl;
    a.download = `qrcode-${selectedUnit || slug || 'saldesk'}.png`;
    a.click();
  }

  /* SVG verdadeiro (vectorial), pedido ao servidor: aumenta sem perder qualidade na impressao */
  function downloadSvg() {
    if (!qrUrl) return;
    setErro(false);
    getQrCode(parametros({ format: 'svg' }))
      .then(blob => {
        const url = URL.createObjectURL(blob);
        const a   = document.createElement('a');
        a.href = url; a.download = `qrcode-${selectedUnit || slug || 'saldesk'}.svg`; a.click();
        URL.revokeObjectURL?.(url);
      })
      .catch(() => setErro(true));
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Controls */}
      <section className={`${CARTAO} space-y-5`}>
        {units.length > 0 && (
          <Select label={t('marketingPage.qr.for')} aria-label={t('marketingPage.qr.for')} value={selectedUnit} onChange={e => setSelectedUnit(e.target.value)}>
            <option value="">{t('marketingPage.qr.publicProfile')}</option>
            {units.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        )}

        <div>
          <label className="text-xs font-body font-bold uppercase tracking-wide text-n-600 block mb-2">{t('marketingPage.qr.color')}</label>
          <div className="flex items-center gap-2 flex-wrap">
            {QR_COLORS.map(c => (
              <button key={c} type="button" aria-label={t('marketingPage.qr.colorNamed', { color: c })} aria-pressed={qrColor === c} onClick={() => setQrColor(c)}
                className={`w-11 h-11 md:w-7 md:h-7 rounded-sm border-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500 ${qrColor === c ? 'border-n-700 scale-110' : 'border-transparent hover:scale-105'}`}
                style={{ backgroundColor: c }} />
            ))}
            <input type="color" aria-label={t('marketingPage.qr.customColor')} value={qrColor} onChange={e => setQrColor(e.target.value)}
              className="w-11 h-11 md:w-7 md:h-7 rounded-sm cursor-pointer border border-n-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500" />
            <span className="text-xs font-mono tabular-nums text-n-600">{qrColor}</span>
          </div>
        </div>

        <div>
          <label className="text-xs font-body font-bold uppercase tracking-wide text-n-600 block mb-2">
            {t('marketingPage.qr.size', { size: qrSize })}
          </label>
          <input type="range" aria-label={t('marketingPage.qr.sizeAria')} min="200" max="600" step="50" value={qrSize}
            onChange={e => setQrSize(e.target.value)}
            className="w-full accent-ocean-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500" />
          <div className="flex justify-between text-xs font-mono tabular-nums text-n-600 mt-1">
            <span>200px</span><span>600px</span>
          </div>
        </div>

        <Button icon={RefreshCw} onClick={generateQr} loading={loading} variant="secondary" className="w-full justify-center min-h-11 md:min-h-0">
          {t('marketingPage.qr.generate')}
        </Button>

        {erro && <p role="alert" className="text-sm font-body text-[var(--error)]">{t('marketingPage.qr.loadError')}</p>}

        <div className="flex gap-3">
          <Button variant="secondary" icon={Download} onClick={downloadPng} disabled={!qrUrl || loading} className="flex-1 min-h-11 md:min-h-0">
            PNG
          </Button>
          <Button variant="secondary" icon={Download} onClick={downloadSvg} disabled={!qrUrl || loading} className="flex-1 min-h-11 md:min-h-0">
            SVG
          </Button>
        </div>
      </section>

      {/* Preview */}
      <section className={`${CARTAO} flex flex-col items-center gap-4`}>
        <h2 className={`${TITULO} self-start`}>{t('marketingPage.qr.preview')}</h2>
        <div className="w-full min-h-56 flex items-center justify-center rounded-[14px] border border-mare-card bg-white p-6">
          {loading ? (
            <LoadingSpinner size={32} />
          ) : qrUrl ? (
            <img src={qrUrl} alt={t('marketingPage.qr.alt')} className="max-w-48 max-h-48" />
          ) : (
            <QrCode size={64} strokeWidth={0.75} className="text-n-200" />
          )}
        </div>
        <div className={`${CAIXA} w-full`}>
          <p className="text-xs font-mono text-n-600 break-all text-center">
            {destino || '...'}
          </p>
        </div>
      </section>
    </div>
  );
}
