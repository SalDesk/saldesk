import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Hotel, Waves, Car, UtensilsCrossed, Check, ArrowLeft, ArrowRight, ImageIcon } from 'lucide-react';
import { createClient } from '@supabase/supabase-js';
import useAuthStore from '../../store/authStore';
import { createOperator, updateOperator } from '../../services/authService';
import { listIslands } from '../../services/islandsService';
import { useT } from '../../i18n';
import Logo from '../shared/Logo';
import Button from '../ui/Button';
import Input, { Textarea, Select } from '../ui/Input';
import LanguageToggle from '../shared/LanguageToggle';
import { mensagemErro } from '../../utils/mensagemErro';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL || '',
  import.meta.env.VITE_SUPABASE_ANON_KEY || ''
);

const STEPS = [1, 2, 3, 4, 5];

const TYPE_CONFIG = {
  hotel:      { icon: Hotel },
  activity:   { icon: Waves },
  rentacar:   { icon: Car },
  restaurant: { icon: UtensilsCrossed },
};

export default function OnboardingWizard() {
  const t = useT();
  const navigate = useNavigate();
  const { user, operator, setOperator } = useAuthStore();

  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [logoPreview, setLogoPreview] = useState(operator?.logo_url || null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [islands, setIslands] = useState([]);
  const logoInputRef = useRef(null);

  useEffect(() => { listIslands().then(setIslands).catch(() => {}); }, []);

  async function handleLogoUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { setError(t('onboarding.logoTooBig')); return; }
    setUploadingLogo(true);
    setError('');
    try {
      const ext  = file.name.split('.').pop();
      const path = `logos/${user?.id || Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from('logos').upload(path, file, { upsert: true });
      if (upErr) throw upErr;
      const { data: { publicUrl } } = supabase.storage.from('logos').getPublicUrl(path);
      setLogoPreview(publicUrl);
      setData((d) => ({ ...d, logo_url: publicUrl }));
    } catch (err) {
      setError(t('onboarding.logoUploadError'));
    } finally {
      setUploadingLogo(false);
    }
  }

  const [data, setData] = useState({
    operator_type:     operator?.operator_type || '',
    name:              operator?.name || '',
    phone:             operator?.phone || '',
    whatsapp:          operator?.whatsapp || '',
    address:           operator?.address || '',
    island_id:         operator?.island_id || '',
    description:       operator?.description || '',
    language:          operator?.language || 'pt',
    currency:          operator?.currency || 'EUR',
    timezone:          operator?.timezone || 'Atlantic/Cape_Verde',
    slug:              operator?.slug || '',
  });

  const set = (field) => (e) => setData({ ...data, [field]: e.target.value });

  async function saveStep(nextStep) {
    setError('');
    setLoading(true);
    try {
      const payload = { ...data, user_id: user?.id };
      const updated = operator?.id
        ? await updateOperator(payload)
        : await createOperator(payload);
      setOperator(updated);
      /* o endereco e criado pelo servidor: mostra-lo no passo 4 e na confirmacao */
      if (updated?.slug) setData((d) => ({ ...d, slug: updated.slug }));
      setStep(nextStep);
    } catch (err) {
      setError(mensagemErro(err, t, t('errors.generic')));
    } finally {
      setLoading(false);
    }
  }

  async function finish() {
    setError('');
    setLoading(true);
    try {
      const updated = await updateOperator({ ...data, onboarding_complete: true });
      setOperator(updated);
      navigate('/');
    } catch (err) {
      setError(mensagemErro(err, t, t('errors.generic')));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="w-full max-w-lg">
      <div className="flex items-center justify-between mb-6">
        <Logo />
        <LanguageToggle />
      </div>

      {/* Progresso */}
      <div className="flex items-center gap-2 mb-8">
        {STEPS.map((s) => (
          <div key={s} className="flex items-center gap-2 flex-1">
            <div
              className={[
                'w-7 h-7 rounded-full flex items-center justify-center text-xs font-display font-bold shrink-0 transition-colors',
                s < step  ? 'bg-ocean-700 text-white' :
                s === step ? 'bg-ocean-700 text-white ring-4 ring-ocean-100' :
                             'bg-n-100 text-n-400',
              ].join(' ')}
            >
              {s < step ? <Check size={12} strokeWidth={2.5} /> : s}
            </div>
            {s < STEPS.length && (
              <div className={`flex-1 h-0.5 transition-colors ${s < step ? 'bg-ocean-700' : 'bg-n-200'}`} />
            )}
          </div>
        ))}
      </div>

      <div className="bg-white rounded-lg border border-n-200 shadow-sm p-6">
        {error && (
          <div className="mb-4 px-3 py-2 rounded-sm bg-[var(--error-light)] text-[var(--error)] text-sm font-body">
            {error}
          </div>
        )}

        {/* Passo 1 — Tipo de negocio */}
        {step === 1 && (
          <div>
            <h2 className="font-display font-bold text-xl text-n-900 mb-1">{t('onboarding.step1Title')}</h2>
            <p className="text-sm font-body text-n-500 mb-6">{t('onboarding.step1Subtitle')}</p>
            <div className="grid grid-cols-2 gap-3">
              {Object.entries(TYPE_CONFIG).map(([type, { icon: Icon }]) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setData({ ...data, operator_type: type })}
                  className={[
                    'flex flex-col items-center gap-3 p-4 rounded-md border-2 transition-all text-left',
                    data.operator_type === type
                      ? 'border-ocean-700 bg-ocean-50'
                      : 'border-n-200 hover:border-n-300 hover:bg-n-50',
                  ].join(' ')}
                >
                  <Icon
                    size={28}
                    strokeWidth={1.75}
                    className={data.operator_type === type ? 'text-ocean-700' : 'text-n-400'}
                  />
                  <div>
                    <p className={`text-sm font-display font-semibold ${data.operator_type === type ? 'text-ocean-700' : 'text-n-700'}`}>
                      {t(`onboarding.operatorTypes.${type}`)}
                    </p>
                    <p className="text-xs font-body text-n-500 mt-0.5 leading-relaxed">
                      {t(`onboarding.operatorDescriptions.${type}`)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Passo 2 — Dados do negocio */}
        {step === 2 && (
          <div>
            <h2 className="font-display font-bold text-xl text-n-900 mb-1">{t('onboarding.step2Title')}</h2>
            <p className="text-sm font-body text-n-500 mb-6">{t('onboarding.step2Subtitle')}</p>
            <div className="space-y-4">
              <Input label={t('onboarding.businessName')} value={data.name} onChange={set('name')} required placeholder={t('onboarding.businessNamePlaceholder')} />
              <div className="grid grid-cols-2 gap-3">
                <Input label={t('onboarding.phone')} value={data.phone} onChange={set('phone')} placeholder="+238 900 0000" type="tel" />
                <Input label={t('onboarding.whatsapp')} value={data.whatsapp} onChange={set('whatsapp')} placeholder="+238 900 0000" type="tel" />
              </div>
              <Select label={t('onboarding.island')} value={data.island_id} onChange={set('island_id')}>
                <option value="">{t('onboarding.selectIsland')}</option>
                {islands.map((i) => (
                  <option key={i.id} value={i.id}>{i.name}</option>
                ))}
              </Select>
              <Input label={t('onboarding.address')} value={data.address} onChange={set('address')} placeholder={t('onboarding.addressPlaceholder')} />
            </div>
          </div>
        )}

        {/* Passo 3 — Identidade */}
        {step === 3 && (
          <div>
            <h2 className="font-display font-bold text-xl text-n-900 mb-1">{t('onboarding.step3Title')}</h2>
            <p className="text-sm font-body text-n-500 mb-6">{t('onboarding.step3Subtitle')}</p>
            <div className="space-y-4">
              <Textarea
                label={t('onboarding.description')}
                value={data.description}
                onChange={set('description')}
                placeholder={t('onboarding.descriptionPlaceholder')}
                rows={4}
              />
              <div>
                <label className="text-xs font-body font-bold uppercase tracking-wide text-n-600 block mb-1">
                  {t('onboarding.logo')} <span className="text-n-400 normal-case font-normal">{t('common.optional')}</span>
                </label>
                <input ref={logoInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleLogoUpload} />
                <div
                  onClick={() => logoInputRef.current?.click()}
                  className="border-2 border-dashed border-n-200 rounded-md p-6 flex flex-col items-center gap-3 text-center bg-n-50 hover:border-ocean-300 transition-colors cursor-pointer"
                >
                  {logoPreview ? (
                    <img src={logoPreview} alt={t('onboarding.logoPreviewAlt')} className="h-16 object-contain rounded" />
                  ) : (
                    <ImageIcon size={28} strokeWidth={1.25} className="text-n-300" />
                  )}
                  <div>
                    <p className="text-sm font-body text-n-600 font-semibold">
                      {uploadingLogo ? t('common.loading') : logoPreview ? t('onboarding.changeLogo') : t('onboarding.uploadLogo')}
                    </p>
                    <p className="text-xs font-body text-n-400 mt-0.5">{t('onboarding.logoHint')}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Passo 4 — Configuracoes */}
        {step === 4 && (
          <div>
            <h2 className="font-display font-bold text-xl text-n-900 mb-1">{t('onboarding.step4Title')}</h2>
            <p className="text-sm font-body text-n-500 mb-6">{t('onboarding.step4Subtitle')}</p>
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Select label={t('onboarding.language')} value={data.language} onChange={set('language')}>
                  <option value="pt">{t('accountOptions.language.pt')}</option>
                  <option value="en">{t('accountOptions.language.en')}</option>
                </Select>
                <Select label={t('onboarding.currency')} value={data.currency} onChange={set('currency')}>
                  {['EUR', 'CVE'].map((c) => <option key={c} value={c}>{t(`accountOptions.currency.${c}`)}</option>)}
                </Select>
              </div>
              <Select label={t('onboarding.timezone')} value={data.timezone} onChange={set('timezone')}>
                <option value="Atlantic/Cape_Verde">Atlantic/Cape Verde (UTC-1)</option>
                <option value="Europe/Lisbon">Europe/Lisbon (UTC+0/+1)</option>
                <option value="Europe/London">Europe/London (UTC+0/+1)</option>
              </Select>
              <Input
                label={t('onboarding.bookingSlug')}
                value={data.slug}
                onChange={set('slug')}
                hint={`${t('onboarding.bookingSlugHint')}${data.slug || 'o-seu-negocio'}`}
                placeholder="o-meu-negocio"
              />
            </div>
          </div>
        )}

        {/* Passo 5 — Confirmacao */}
        {step === 5 && (
          <div className="text-center">
            <div className="w-16 h-16 rounded-full bg-ocean-50 flex items-center justify-center mx-auto mb-4">
              <Check size={32} strokeWidth={1.75} className="text-ocean-700" />
            </div>
            <h2 className="font-display font-bold text-xl text-n-900 mb-2">{t('onboarding.step5Title')}</h2>
            <p className="text-sm font-body text-n-500 mb-6">{t('onboarding.step5Subtitle')}</p>
            <div className="bg-n-50 rounded-md p-4 text-left space-y-2 mb-6">
              <SummaryRow label={t('onboarding.summaryType')} value={t(`onboarding.operatorTypes.${data.operator_type}`)} />
              <SummaryRow label={t('onboarding.businessName')} value={data.name} />
              <SummaryRow label={t('onboarding.language')} value={data.language.toUpperCase()} />
              <SummaryRow label={t('onboarding.bookingSlug')} value={`/book/${data.slug}`} />
            </div>
          </div>
        )}

        {/* Navegacao */}
        <div className={`flex mt-8 ${step > 1 ? 'justify-between' : 'justify-end'}`}>
          {step > 1 && (
            <Button variant="ghost" icon={ArrowLeft} onClick={() => setStep(step - 1)} disabled={loading}>
              {t('onboarding.back')}
            </Button>
          )}
          {step < 5 ? (
            <Button
              iconRight={ArrowRight}
              loading={loading}
              disabled={step === 1 && !data.operator_type}
              onClick={() => step === 1 ? setStep(2) : saveStep(step + 1)}
            >
              {t('onboarding.next')}
            </Button>
          ) : (
            <Button loading={loading} onClick={finish}>
              {t('onboarding.finish')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function SummaryRow({ label, value }) {
  return (
    <div className="flex justify-between text-sm">
      <span className="font-body text-n-500">{label}</span>
      <span className="font-body font-semibold text-n-800">{value}</span>
    </div>
  );
}
