import React from 'react';

/* Botoes so com icone: nativos, com 44 px no telemovel; o realce ao passar o rato depende da accao */
const ICONE_BASE = 'inline-flex items-center justify-center min-h-11 min-w-11 md:min-h-9 md:min-w-9 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sand-500';
export const TOGGLE_HOVER_ACTIVE   = 'hover:text-error hover:bg-[var(--error-light)]';
export const TOGGLE_HOVER_INACTIVE = 'hover:text-[var(--success)] hover:bg-[var(--success-light)]';
export const EDIT_HOVER            = 'hover:text-ocean-700 hover:bg-ocean-50';
/* remover: vermelho ja em repouso (decisao do dono); desactivar (TOGGLE_HOVER_ACTIVE) continua cinzento */
export const DELETE_HOVER          = 'text-[var(--error)] hover:bg-[var(--error-light)]';

/* tamanho e alinhamento do texto (text-xs, text-left, text-[13px]...) nao sao cores */
const FICHA_NAO_COR = /^text-(xs|sm|base|lg|xl|[2-9]xl|left|center|right|justify|start|end|ellipsis|clip|wrap|nowrap|balance|pretty|\[\d[^\]]*\])$/;

/* cor de repouso = ficha text-* de cor, sem prefixo de variante (hover:, md:, ...) */
const temCorDeRepouso = (...classes) => classes.some(c => String(c || '').split(/\s+/).some(f => f.startsWith('text-') && !FICHA_NAO_COR.test(f)));

/* title (dica ao passar o rato) e className (sinal por estado, ex.: verde quando activo) sao opcionais */
export function IconBtn({ icon: Icon, label, onClick, hover = '', disabled = false, title, className = '' }) {
  const corBase = temCorDeRepouso(hover, className) ? '' : 'text-n-500';
  return (
    <button type="button" onClick={onClick} aria-label={label} title={title} disabled={disabled} className={`${ICONE_BASE} ${hover || ''} ${className || ''} ${corBase} disabled:opacity-50 disabled:cursor-not-allowed`}>
      <Icon size={16} strokeWidth={1.75} />
    </button>
  );
}
