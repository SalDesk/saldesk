/* Pecas de desenho partilhadas pelas mares (MareDoDia, MareNoites) */
export const LARGURA = 760;
export const ALTURA = 210;
export const TOPO = 8;
export const BASE = 190;

/* Curva suave: segmentos cubicos com tangentes horizontais (nunca passa dos pontos) */
export function caminhoSuave(pontos) {
  return pontos.reduce((d, p, i) => {
    if (i === 0) return `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    const q = pontos[i - 1];
    const meio = (q.x + p.x) / 2;
    return `${d} C${meio.toFixed(1)} ${q.y.toFixed(1)} ${meio.toFixed(1)} ${p.y.toFixed(1)} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  }, '');
}

export function Numero({ valor, rotulo, destaque }) {
  return (
    <div className="flex flex-col">
      <span className={`font-display font-bold text-[22px] leading-tight tabular-nums ${destaque ? 'text-sand-500' : 'text-white'}`}>{valor}</span>
      <span className="text-xs font-body text-ocean-200">{rotulo}</span>
    </div>
  );
}

/* Entrada da curva da esquerda para a direita; nada se mexe com movimento reduzido */
export function desenhaAoEntrar(el) {
  if (!el || typeof el.animate !== 'function') return;
  let reduzido = false;
  try { reduzido = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { /* sem matchMedia */ }
  if (reduzido) return;
  el.animate(
    [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
    { duration: 900, easing: 'ease-out' },
  );
}
