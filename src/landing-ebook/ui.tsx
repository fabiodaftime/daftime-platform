// Vocabulaire graphique de la charte Daftime (page « Étiquettes & boutons »), partagé par la landing et son formulaire.
//   - Étiquette de section : un petit carré (avec le symbole) et un libellé mono en capitales sur un aplat ciel à 16 %.
//   - Bouton principal : aplat bleu marine, toujours accompagné de sa pastille bleu ciel et d'une flèche.
//   - Bouton tertiaire : contour, même pastille en plus discret.
import type { ReactNode } from 'react';
import { ArrowDown, ArrowUpRight, Loader2 } from 'lucide-react';

/** Le symbole Daftime (tracé officiel du kit de marque), à la couleur du texte courant. */
export function Symbole({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 110 107" className={className} fill="currentColor" aria-hidden>
      <g transform="translate(-317.061 -128)">
        <path d="M317.171 199.119L329.07 171.579L356.616 159.682L344.717 187.223L317.171 199.119Z" />
        <path d="M356.586 128C397.537 136.599 426.122 156.087 426.122 178.757C426.122 208.192 377.936 232.265 317.061 234.093V206.249H359.009C394.142 205.933 422.393 193.951 422.393 179.225C422.393 164.498 394.142 152.516 359.009 152.206L356.586 152.2V128Z" />
      </g>
    </svg>
  );
}

export function Etiquette({ children, clair = false, className = '' }: { children: ReactNode; clair?: boolean; className?: string }) {
  return (
    <p className={`inline-flex items-stretch ${className}`}>
      {/* Le carré reprend en miniature le dégradé signature (bleu ciel, crème, rouille), comme dans la charte. */}
      <span className="flex w-[22px] flex-shrink-0 items-center justify-center text-[#030E15]" style={{ background: 'linear-gradient(180deg, #79A5BE 0%, #CCB6AB 55%, #6E3329 130%)' }}>
        <Symbole className="h-[9px] w-[9px]" />
      </span>
      <span className={`font-mono px-2 py-[6px] text-[11px] leading-none ${clair ? 'bg-[#14374B]/[0.08] text-[#030E15]' : 'bg-[#79A5BE]/[0.16] text-[#F2ECE9]'}`}>
        {children}
      </span>
    </p>
  );
}

type Fleche = 'avance' | 'telecharge' | 'attente';
function Pastille({ fleche, discret = false, petit = false }: { fleche: Fleche; discret?: boolean; petit?: boolean }) {
  const Icon = fleche === 'telecharge' ? ArrowDown : fleche === 'attente' ? Loader2 : ArrowUpRight;
  return (
    <span className={`inline-flex flex-shrink-0 items-center justify-center rounded-[8px] ${petit ? 'h-6 w-8' : 'h-7 w-10'} ${discret ? 'bg-[#14374B] text-[#F2ECE9]' : 'bg-[#79A5BE] text-[#030E15]'}`}>
      <Icon className={`${petit ? 'h-3.5 w-3.5' : 'h-4 w-4'} ${fleche === 'attente' ? 'animate-spin' : ''}`} strokeWidth={2} aria-hidden />
    </span>
  );
}

/** Classes du bouton principal de la charte (à compléter par la hauteur et la largeur). */
export const BTN_PRINCIPAL =
  'inline-flex items-center justify-between gap-4 rounded-[4px] bg-[#14374B] pl-5 pr-3 font-medium text-[#F2ECE9] ' +
  'transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#79A5BE] disabled:opacity-60';
export const BTN_CONTOUR =
  'inline-flex items-center justify-between gap-4 rounded-[4px] border border-[#14374B] pl-4 pr-2.5 font-medium text-[#14374B] ' +
  'transition-colors hover:bg-[#14374B]/[0.07] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#79A5BE] disabled:opacity-60';

export function BoutonLibelle({ children, fleche = 'avance', discret = false, petit = false }: { children: ReactNode; fleche?: Fleche; discret?: boolean; petit?: boolean }) {
  return (
    <>
      <span className="text-left leading-tight">{children}</span>
      <Pastille fleche={fleche} discret={discret} petit={petit} />
    </>
  );
}
