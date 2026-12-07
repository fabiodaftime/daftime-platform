// Accessibilité (charte, règle 14) : une ligne de tableau cliquable doit aussi s'ouvrir au clavier.
import type { KeyboardEvent } from 'react';

/** Props d'une ligne cliquable : Tab pour l'atteindre, Entrée ou Espace pour l'ouvrir. Rien si l'action est absente. */
export function rowAction(fn: (() => void) | undefined, opts?: { expanded?: boolean }) {
  if (!fn) return {};
  return {
    onClick: fn,
    tabIndex: 0,
    'aria-expanded': opts?.expanded,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return; // un bouton dans la ligne garde son propre clavier
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); }
    },
  };
}
