import { useState, useEffect, useRef, useCallback } from 'react';
import { MessageCircle, RotateCcw, Check } from 'lucide-react';
import {
  listMessageTemplates, saveMessageTemplate, previewMessageTemplate, getMessagingChannel,
} from '../../services/messagingService';
import { useToast } from '../../store/toastStore';
import Badge from '../ui/Badge';
import { Textarea } from '../ui/Input';
import Button from '../ui/Button';
import LoadingSpinner from '../shared/LoadingSpinner';
import { useT } from '../../i18n';
import { mensagemErro } from '../../utils/mensagemErro';

/* Estilo Mare: cartao de pagina, caixa interna, titulo de cartao e figuras (so e usado dentro da app, em Definicoes) */
const CARTAO = 'bg-white rounded-[18px] border border-mare-card p-[22px] min-w-0';
const TITULO = 'font-display text-lg font-semibold text-ocean-900';
const NUM = 'font-mono tabular-nums';

/* Editor dos textos das mensagens de WhatsApp (confirmação, lembrete, pedido de avaliação).
   O operador escreve o texto com variáveis ({nome_cliente}, {data}...) e vê, ao lado,
   exactamente o que o cliente recebe: a pré-visualização vem do servidor, a mesma lógica
   que gera as mensagens reais. O servidor recusa variáveis que não existem. */

const GATILHOS = [
  {
    id: 'booking_confirmed',
    titulo: 'messaging.triggers.bookingConfirmedTitle',
    quando: 'messaging.triggers.bookingConfirmedWhen',
  },
  {
    id: 'reminder_d1',
    titulo: 'messaging.triggers.reminderTitle',
    quando: 'messaging.triggers.reminderWhen',
  },
  {
    id: 'review_request',
    titulo: 'messaging.triggers.reviewTitle',
    quando: 'messaging.triggers.reviewWhen',
  },
];

const IDIOMAS = [
  { id: 'pt', label: 'messaging.langs.pt' },
  { id: 'en', label: 'messaging.langs.en' },
];

const VARIAVEIS = [
  { nome: 'nome_cliente', ajuda: 'messaging.varHelp.nome_cliente' },
  { nome: 'nome_tour', ajuda: 'messaging.varHelp.nome_tour' },
  { nome: 'data', ajuda: 'messaging.varHelp.data' },
  { nome: 'hora', ajuda: 'messaging.varHelp.hora' },
  { nome: 'guia', ajuda: 'messaging.varHelp.guia' },
  { nome: 'ponto_encontro', ajuda: 'messaging.varHelp.ponto_encontro' },
  { nome: 'operador', ajuda: 'messaging.varHelp.operador' },
  { nome: 'link_avaliacao', ajuda: 'messaging.varHelp.link_avaliacao' },
];

const MAX = 1000;

function TemplateCard({ gatilho, dados, onGuardado }) {
  const t = useT();
  const toast = useToast();
  const textareaRef = useRef(null);
  const pedidoRef = useRef(0);

  const [idioma, setIdioma] = useState('pt');
  const [rascunhos, setRascunhos] = useState(() => ({
    pt: dados.pt.body, en: dados.en.body,
  }));
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState('');
  const [previa, setPrevia] = useState({ text: '', unknown: [] });

  const servidor = dados[idioma];
  const texto = rascunhos[idioma];
  /* o servidor guarda o texto aparado: comparar aparado para um espaco no fim nao deixar "por guardar" */
  const alterado = texto.trim() !== servidor.body.trim();
  const igualAoPadrao = texto === servidor.default_body;
  const desconhecidas = previa.unknown;

  // Pré-visualização com pequena espera, ignorando respostas antigas.
  useEffect(() => {
    const id = ++pedidoRef.current;
    const t = setTimeout(() => {
      previewMessageTemplate(texto, idioma)
        .then((r) => {
          if (id === pedidoRef.current) setPrevia({ text: r.text, unknown: r.unknown_variables || [] });
        })
        .catch(() => {});
    }, 350);
    return () => clearTimeout(t);
  }, [texto, idioma]);

  const editar = useCallback((valor) => {
    setErro('');
    setRascunhos((r) => ({ ...r, [idioma]: valor }));
  }, [idioma]);

  function inserirVariavel(nome) {
    const el = textareaRef.current;
    const marca = `{${nome}}`;
    if (!el) { editar(texto + marca); return; }
    const ini = el.selectionStart ?? texto.length;
    const fim = el.selectionEnd ?? texto.length;
    const novo = texto.slice(0, ini) + marca + texto.slice(fim);
    editar(novo);
    // devolve o foco e põe o cursor a seguir à variável
    requestAnimationFrame(() => {
      el.focus();
      const pos = ini + marca.length;
      el.setSelectionRange(pos, pos);
    });
  }

  async function guardar() {
    setAGuardar(true);
    setErro('');
    try {
      const r = await saveMessageTemplate(gatilho.id, idioma, texto);
      onGuardado(gatilho.id, idioma, { body: r.body, custom: r.custom });
      setRascunhos((x) => ({ ...x, [idioma]: r.body }));
      toast.success(t('messaging.saved'));
    } catch (err) {
      setErro(mensagemErro(err, t, t('messaging.saveError')));
    } finally {
      setAGuardar(false);
    }
  }

  async function repor() {
    setAGuardar(true);
    setErro('');
    try {
      const r = await saveMessageTemplate(gatilho.id, idioma, '');
      onGuardado(gatilho.id, idioma, { body: r.body, custom: false });
      setRascunhos((x) => ({ ...x, [idioma]: r.body }));
      toast.success(t('messaging.restored'));
    } catch (err) {
      setErro(mensagemErro(err, t, t('messaging.restoreError')));
    } finally {
      setAGuardar(false);
    }
  }

  const estado = alterado
    ? { texto: t('messaging.status.unsaved'), variant: 'pending' }
    : servidor.custom
      ? { texto: t('messaging.status.custom'), variant: 'info' }
      : { texto: t('messaging.status.original'), variant: 'default' };

  const vazio = texto.trim() === '';
  const semLink = gatilho.id === 'review_request' && !/\{\{?\s*link_avaliacao\s*\}?\}/i.test(texto);
  const bloqueado = vazio || desconhecidas.length > 0 || semLink || texto.length > MAX;

  return (
    <section className={CARTAO}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 className={TITULO}>{t(gatilho.titulo)}</h2>
          <p className="text-[13px] font-body text-n-600 mt-0.5">{t(gatilho.quando)}</p>
        </div>
        <Badge variant={estado.variant}>{estado.texto}</Badge>
      </div>

      <div className="flex gap-1 mb-3 bg-mare-head p-1 rounded-[14px] w-fit max-w-full">
        {IDIOMAS.map((i) => (
          <button
            key={i.id} type="button" onClick={() => { setIdioma(i.id); setErro(''); }}
            className={`px-3 py-1.5 min-h-11 md:min-h-0 rounded-[10px] text-xs font-display font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500 ${idioma === i.id ? 'bg-white text-ocean-700 shadow-sm' : 'text-n-600 hover:text-n-800'}`}
          >
            {t(i.label)}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <Textarea
            ref={textareaRef}
            value={texto}
            onChange={(e) => editar(e.target.value)}
            rows={9}
            aria-label={`${t(gatilho.titulo)} (${idioma.toUpperCase()})`}
            className="!resize-y"
          />
          <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs font-body text-n-600">
            <span>{t('messaging.clickVariable')}</span>
            <span className={`${NUM} ${texto.length > MAX ? 'text-[var(--error)] font-semibold' : ''}`}>{texto.length}/{MAX}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {VARIAVEIS.map((v) => (
              <button
                key={v.nome} type="button" title={t(v.ajuda)} onClick={() => inserirVariavel(v.nome)}
                className="inline-flex items-center px-2.5 py-1 min-h-11 md:min-h-0 rounded-[10px] bg-ocean-50 hover:bg-ocean-100 text-ocean-700 text-[11px] font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500"
              >
                {`{${v.nome}}`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-[11px] font-body font-semibold uppercase tracking-wide text-n-600 flex items-center gap-1.5">
            <MessageCircle size={12} strokeWidth={1.75} /> {t('messaging.previewTitle')}
          </p>
          <div className="rounded-[14px] rounded-tl-sm bg-turquoise-50 border border-turquoise-100 px-4 py-3 text-sm font-body text-n-900 whitespace-pre-wrap min-h-[8rem] break-words">
            {previa.text || <span className="text-n-600">{t('messaging.previewEmpty')}</span>}
          </div>
        </div>
      </div>

      {desconhecidas.length > 0 && (
        <p className="text-xs font-body text-[var(--error)] mt-3">
          {t('messaging.unknownVariable', { vars: desconhecidas.join(', ') })}
        </p>
      )}
      {semLink && !vazio && (
        <p className="text-xs font-body text-[var(--error)] mt-3">{t('messaging.missingLink')}</p>
      )}
      {erro && <p className="text-xs font-body text-[var(--error)] mt-3">{erro}</p>}

      <div className="flex flex-wrap items-center gap-2 mt-4">
        <Button icon={Check} loading={aGuardar} disabled={!alterado || bloqueado} onClick={guardar}>
          {t('messaging.save')}
        </Button>
        {(servidor.custom || !igualAoPadrao) && (
          <Button variant="secondary" icon={RotateCcw} disabled={aGuardar} onClick={repor}>
            {t('messaging.restore')}
          </Button>
        )}
      </div>
    </section>
  );
}

const ESTADO_MODELO = {
  approved: { texto: 'messaging.metaStatus.approved', variant: 'confirmed' },
  pending: { texto: 'messaging.metaStatus.pending', variant: 'pending' },
  rejected: { texto: 'messaging.metaStatus.rejected', variant: 'cancelled' },
  paused: { texto: 'messaging.metaStatus.paused', variant: 'cancelled' },
  disabled: { texto: 'messaging.metaStatus.disabled', variant: 'cancelled' },
};
const NOME_GATILHO = { booking_confirmed: 'messaging.triggerShort.booking_confirmed', reminder_d1: 'messaging.triggerShort.reminder_d1', review_request: 'messaging.triggerShort.review_request' };

/* Que canal esta a enviar as mensagens (wa.me manual ou Cloud API automatica) e como estao os modelos da Meta. */
function CanalCartao() {
  const t = useT();
  const [canal, setCanal] = useState(null);
  useEffect(() => { getMessagingChannel().then(setCanal).catch(() => setCanal(null)); }, []);
  if (!canal) return null;
  const automatico = canal.canal === 'cloud_api';
  return (
    <section className={CARTAO}>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <h2 className={TITULO}>{t('messaging.channelTitle')}</h2>
        <Badge variant={automatico ? 'confirmed' : 'default'}>
          {automatico ? t('messaging.channelAuto') : t('messaging.channelManual')}
        </Badge>
        {automatico && canal.quality_rating && (
          <span className="text-xs font-body text-n-600">{t('messaging.quality')} <strong>{canal.quality_rating}</strong></span>
        )}
        {canal.cloud_status === 'suspended' && (
          <Badge variant="cancelled">{t('messaging.suspended')}</Badge>
        )}
      </div>
      <p className="text-sm font-body text-n-700">
        {automatico
          ? t('messaging.autoText')
          : t('messaging.manualText')}
      </p>
      {canal.modelos.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5">
          {canal.modelos.map((m) => {
            const e = ESTADO_MODELO[m.meta_status] || ESTADO_MODELO.pending;
            return (
              <li key={`${m.trigger}:${m.locale}`} className="flex flex-wrap items-center gap-2 text-sm font-body text-n-700">
                <span>{NOME_GATILHO[m.trigger] ? t(NOME_GATILHO[m.trigger]) : m.trigger} ({m.locale.toUpperCase()})</span>
                <Badge variant={e.variant}>{t(e.texto)}</Badge>
                {m.meta_reason && <span className="text-xs text-n-600">{m.meta_reason}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function TemplatesEditor() {
  const t = useT();
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState('');

  useEffect(() => {
    listMessageTemplates()
      .then(setLista)
      .catch((err) => setErro(mensagemErro(err, t, t('messaging.loadError'))));
  }, []);

  function aoGuardar(trigger, locale, novo) {
    setLista((atual) => atual.map((t) => (t.trigger === trigger && t.locale === locale ? { ...t, ...novo } : t)));
  }

  if (erro) return <p className="text-sm font-body text-[var(--error)]">{erro}</p>;
  if (!lista) return <div className="flex justify-center py-12"><LoadingSpinner size={24} /></div>;

  return (
    <div className="space-y-4 max-w-5xl">
      <CanalCartao />
      <div className="text-sm font-body text-n-700">
        <p>
          {t('messaging.introBefore')} <strong>WhatsApp</strong> {t('messaging.introAfter')}
        </p>
        <p className="mt-1 text-n-600">
          {t('messaging.introNote')}
        </p>
      </div>
      {GATILHOS.map((g) => {
        const pt = lista.find((t) => t.trigger === g.id && t.locale === 'pt');
        const en = lista.find((t) => t.trigger === g.id && t.locale === 'en');
        if (!pt || !en) return null;
        // key com o texto guardado: ao repor/guardar o cartao recomeça com o estado do servidor
        return <TemplateCard key={g.id} gatilho={g} dados={{ pt, en }} onGuardado={aoGuardar} />;
      })}
    </div>
  );
}
