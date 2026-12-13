// Vocabulaire graphique de la charte Daftime (page « Étiquettes & boutons »), partagé par les landings et la plateforme.
// Les formes vivent dans index.css (.etiquette, .btn-charte, .pastille) : ces composants ne font que les assembler.
//   - Étiquette de section : un carré au dégradé signature qui porte le symbole, et un libellé mono en capitales.
//   - Bouton principal : aplat bleu marine, toujours accompagné de sa pastille bleu ciel et d'une flèche.
//     Un seul par écran ; « secondaire » et « contour » pour les actions de soutien.
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, Loader2, type LucideIcon } from 'lucide-react';
import { DaftimeSymbole } from './Logo';

export function Etiquette({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span className={`etiquette ${className}`}>
      <span className="etiquette-carre"><DaftimeSymbole /></span>
      <span className="etiquette-libelle">{children}</span>
    </span>
  );
}

export type Fleche = 'avance' | 'droite' | 'bas' | 'attente';
const FLECHES: Record<Fleche, LucideIcon> = {
  avance: ArrowUpRight, droite: ArrowRight, bas: ArrowDown, attente: Loader2,
};

/** La pastille bleu ciel et sa flèche : « on avance ». */
export function Pastille({ fleche = 'avance', className = '' }: { fleche?: Fleche; className?: string }) {
  const Icon = FLECHES[fleche];
  return <span className={`pastille ${className}`}><Icon aria-hidden className={fleche === 'attente' ? 'animate-spin motion-reduce:animate-none' : ''} /></span>;
}

export type BoutonVariante = 'principal' | 'secondaire' | 'contour';
const VARIANTES: Record<BoutonVariante, string> = {
  principal: 'btn-charte',
  secondaire: 'btn-charte btn-charte--secondaire',
  contour: 'btn-charte btn-charte--contour',
};
/** Classes du bouton de la charte, pour un élément qui n'est ni <button> ni <a> (ex. <summary>). */
export const boutonCharte = (variante: BoutonVariante = 'principal', petit = false) => `${VARIANTES[variante]}${petit ? ' btn-charte--petit' : ''}`;

type Commun = { variante?: BoutonVariante; fleche?: Fleche; petit?: boolean; children: ReactNode };

export function BoutonCharte({ variante = 'principal', fleche = 'avance', petit = false, className = '', children, ...rest }: Commun & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={`${boutonCharte(variante, petit)} ${className}`}>
      <span>{children}</span>
      <Pastille fleche={fleche} />
    </button>
  );
}

export function LienCharte({ variante = 'principal', fleche = 'avance', petit = false, className = '', children, ...rest }: Commun & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a {...rest} className={`${boutonCharte(variante, petit)} ${className}`}>
      <span>{children}</span>
      <Pastille fleche={fleche} />
    </a>
  );
}
