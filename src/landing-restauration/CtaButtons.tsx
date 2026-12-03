// Les deux actions de la page, toujours dans le même ordre et avec les mêmes
// libellés : prendre rendez-vous, ou envoyer ses documents. Chaque bouton amène
// à sa section (pas de modale, pas de redirection).
import { CalendarCheck, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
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
  onDark = false,
  compact = false,
  header = false,
  only,
}: {
  /** Où se trouvent ces boutons (entete, hero, options, offre, apres_faq, sticky). */
  placement: string;
  /** Sur fond navy : bouton principal clair, second bouton en contour blanc. */
  onDark?: boolean;
  /** Barre collante mobile : deux boutons côte à côte, moins hauts. */
  compact?: boolean;
  /** En-tête collant (ordinateur) : deux petits boutons, libellés complets. */
  header?: boolean;
  /** N'afficher qu'une des deux actions (bloc « deux façons de démarrer »). */
  only?: 'booking' | 'documents';
}) {
  const size = header ? 'h-9 px-3.5 text-[13px]' : compact ? 'h-12 px-2 text-[14px]' : 'h-14 px-7 text-base sm:h-12';
  const width = header ? '' : compact ? 'min-w-0 flex-1' : 'w-full sm:w-auto';
  return (
    <div className={header ? 'flex gap-2' : compact ? 'flex gap-2.5' : 'flex flex-col gap-3 sm:flex-row sm:flex-wrap'}>
      {only !== 'documents' && (
        <Button
          onClick={() => goBooking(placement)}
          variant={onDark ? 'secondary' : 'default'}
          className={`${size} ${width} touch-manipulation font-semibold`}
        >
          <CalendarCheck className="mr-2 h-5 w-5 flex-shrink-0" aria-hidden />
          {compact ? CTA.bookingShort : CTA.booking}
        </Button>
      )}
      {only !== 'booking' && (
        <Button
          onClick={() => goDocuments(placement)}
          variant="outline"
          className={`${size} ${width} touch-manipulation font-semibold ${
            onDark ? 'border-white/40 bg-transparent text-primary-foreground hover:bg-white/10 hover:text-primary-foreground' : ''
          }`}
        >
          <Upload className="mr-2 h-5 w-5 flex-shrink-0" aria-hidden />
          {compact ? CTA.documentsShort : CTA.documents}
        </Button>
      )}
    </div>
  );
}
