// Le CTA unique de la page. Un seul libellé, une seule action : amener à la
// section de réservation. Aucune autre conversion n'existe sur ces pages.
// Forme : le bouton de la charte (aplat bleu marine, pastille bleu ciel et flèche).
import { BoutonCharte } from '@/components/brand/charte';
import { trackLead } from '@/lib/tracking';
import { CTA_LABEL } from './content';

export const BOOKING_ANCHOR = 'reserver';

export function CtaButton({
  page,
  placement,
  className = '',
}: {
  /** Clé de la page (hk_emirats, hk_portugal, hk_structure) — remontée au tracking. */
  page: string;
  /** Où se trouve ce bouton (hero, offre, apres_faq, final, sticky). */
  placement: string;
  /** Gardé pour les appels existants : la couleur vient de la surface où le bouton est posé. */
  variant?: 'default' | 'secondary';
  className?: string;
}) {
  const go = () => {
    // Convention du repo : « Lead » = intention (clic CTA), « Schedule » = RDV confirmé.
    trackLead(`${page}_${placement}`);
    const target = document.getElementById(BOOKING_ANCHOR);
    if (!target) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <BoutonCharte onClick={go} className={`min-h-14 w-full sm:min-h-12 sm:w-auto ${className}`}>
      {CTA_LABEL}
    </BoutonCharte>
  );
}
