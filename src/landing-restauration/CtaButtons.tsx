// Les deux actions de la page, toujours dans le même ordre et avec les mêmes
// libellés : prendre rendez-vous, ou envoyer ses documents. Chaque bouton amène
// à sa section (pas de modale, pas de redirection).
// Forme : les boutons de la charte. Le rendez-vous est le bouton principal (aplat
// bleu marine, pastille bleu ciel) ; les documents, le bouton contour, flèche vers le bas.
import { BoutonCharte } from '@/components/brand/charte';
import { trackLead } from '@/lib/tracking';
import { PAGE_KEY } from './config';
import { CTA } from './content';

export const BOOKING_ANCHOR = 'reserver';
export const DOCS_ANCHOR = 'documents';

function scrollTo(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
}

/** Convention du repo : « Lead » = intention (clic CTA). La source dit quelle action et où. */
export const goBooking = (placement: string) => {
  trackLead(`${PAGE_KEY}_rdv_${placement}`);
  scrollTo(BOOKING_ANCHOR);
};
export const goDocuments = (placement: string) => {
  trackLead(`${PAGE_KEY}_docs_${placement}`);
  scrollTo(DOCS_ANCHOR);
};

export function CtaButtons({
  placement,
  compact = false,
  header = false,
  only,
}: {
  /** Où se trouvent ces boutons (entete, hero, options, offre, apres_faq, sticky). */
  placement: string;
  /** Gardé pour les appels existants : la couleur vient de la surface (nuit, ciel, coton) où les boutons sont posés. */
  onDark?: boolean;
  /** Barre collante mobile : deux boutons côte à côte, moins hauts, sans pastille (ils tiennent sur 375 px). */
  compact?: boolean;
  /** En-tête collant (ordinateur) : deux petits boutons, libellés complets. */
  header?: boolean;
  /** N'afficher qu'une des deux actions (bloc « deux façons de démarrer »). */
  only?: 'booking' | 'documents';
}) {
  // En-tête : sous 768 px les deux libellés complets ne tiennent pas avec leur pastille, on la retire.
  const shape = header
    ? 'max-md:px-3.5 max-md:[&_.pastille]:hidden'
    : compact
      ? 'min-h-12 min-w-0 flex-1 justify-center px-2 text-center text-[14px] [&_.pastille]:hidden'
      : 'min-h-14 w-full sm:min-h-12 sm:w-auto';
  return (
    <div className={header ? 'flex gap-2' : compact ? 'flex gap-2.5' : 'flex flex-col gap-3 sm:flex-row sm:flex-wrap'}>
      {only !== 'documents' && (
        <BoutonCharte onClick={() => goBooking(placement)} petit={header} className={shape}>
          {compact ? CTA.bookingShort : CTA.booking}
        </BoutonCharte>
      )}
      {only !== 'booking' && (
        <BoutonCharte onClick={() => goDocuments(placement)} variante="contour" fleche="bas" petit={header} className={shape}>
          {compact ? CTA.documentsShort : CTA.documents}
        </BoutonCharte>
      )}
    </div>
  );
}
