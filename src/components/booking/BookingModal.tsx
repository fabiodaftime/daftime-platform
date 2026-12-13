// Modale de prise de RDV (cal.com) partagée par les landings.
// - montée uniquement à l'ouverture (pas d'overlay permanent → scroll mobile intact) ;
// - toujours claire (surface coton) : le calendrier cal.com s'affiche en clair, même ouvert depuis un écran nuit ;
// - spinner de chargement pendant que cal.com charge ;
// - FILET DE SÉCURITÉ : lien « ouvrir dans le navigateur » (plein onglet) toujours présent, et
//   bannière proactive si on détecte un navigateur in-app (Insta/FB) où l'iframe peut coincer.
import { X } from 'lucide-react';
import { resolveBooking } from '@/lib/config';
import { isInAppBrowser } from '@/lib/inApp';

export function BookingModal({ open, onClose, advisor }: { open: boolean; onClose: () => void; advisor?: string }) {
  if (!open) return null;
  const inApp = isInAppBrowser();
  const booking = resolveBooking(advisor); // event cal.com selon le canal (ex. « fred »)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-nuit/70" onClick={onClose}>
      <div
        className="sur-coton relative bg-card border border-marine shadow-2xl w-full max-w-3xl h-[80vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          aria-label="Fermer"
          className="absolute top-3 right-3 z-20 w-9 h-9 bg-background border flex items-center justify-center hover:bg-muted"
        >
          <X className="w-4 h-4" />
        </button>

        {inApp && (
          <a
            href={booking.fullUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 flex items-center justify-center gap-1.5 text-xs font-medium py-2 px-12 bg-warn/10 text-warn border-b border-warn/30"
          >
            📱 Le calendrier ne s'affiche pas ? Appuie ici pour l'ouvrir →
          </a>
        )}

        <div className="relative flex-1">
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-6 h-6 border-2 border-muted border-t-primary rounded-full animate-spin" />
          </div>
          <iframe src={booking.url} title="Prendre rendez-vous" className="relative w-full h-full border-0" />
        </div>

        <a
          href={booking.fullUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 text-center text-xs py-2 border-t bg-muted/40 text-muted-foreground hover:text-primary"
        >
          Le calendrier ne s'affiche pas ? <span className="text-primary font-medium">Ouvrir dans ton navigateur →</span>
        </a>
      </div>
    </div>
  );
}
