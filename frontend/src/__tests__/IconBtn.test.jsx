import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Pencil } from 'lucide-react';
import { IconBtn, DELETE_HOVER, EDIT_HOVER } from '../components/shared/IconBtn';

/* Cor de repouso do botao so com icone: text-n-500 por omissao, salvo se alguem trouxer uma cor propria */
function fichas(props = {}) {
  render(<IconBtn icon={Pencil} label="x" onClick={() => {}} {...props} />);
  return screen.getByRole('button', { name: 'x' }).className.split(/\s+/);
}

describe('IconBtn: cor de repouso', () => {
  it('sem hover nem className fica cinzento', () => {
    expect(fichas()).toContain('text-n-500');
  });

  it('className nulo ou falso nao rebenta', () => {
    expect(fichas({ className: null })).toContain('text-n-500');
  });

  it('hover nulo ou falso nao rebenta', () => {
    expect(fichas({ hover: false })).toContain('text-n-500');
  });

  it('className so com tamanho continua a receber o cinzento', () => {
    for (const c of ['text-xs', 'text-sm', 'text-base', 'text-lg', 'text-left', 'text-center', 'text-right', 'text-[13px]', 'text-[0.8rem]']) {
      expect(fichas({ className: c }), c).toContain('text-n-500');
      document.body.innerHTML = '';
    }
  });

  it('uma cor propria no className substitui o cinzento', () => {
    const f = fichas({ className: 'text-[var(--success)]' });
    expect(f).toContain('text-[var(--success)]');
    expect(f).not.toContain('text-n-500');
  });

  it('DELETE_HOVER traz o vermelho e nao o cinzento; EDIT_HOVER mantem o cinzento', () => {
    const d = fichas({ hover: DELETE_HOVER });
    expect(d).toContain('text-[var(--error)]');
    expect(d).not.toContain('text-n-500');
    document.body.innerHTML = '';
    expect(fichas({ hover: EDIT_HOVER })).toContain('text-n-500');
  });
});
