// Prise de RDV cal.com INLINE dans la page (pas de modale, pas de redirection).
// Iframe cal.com brute, montée à l'approche du viewport ; la confirmation est
// captée via le postMessage « bookingSuccessful » émis par cal.com → conversion
// Meta « Schedule » sur le VRAI rendez-vous pris. Pas d'embed.js (son listener
// global casse avec une iframe qu'il n'a pas créée).
import { useEffect, useRef, useState } from 'react';
import type { Cal } from './config';
import { isInAppBrowser } from '@/lib/inApp';
import { trackSchedule } from '@/lib/tracking';

export function CalEmbed({
  cal, page, onBooked, preloadDesktop = false,
}: {
  cal: Cal;
  page: string;
  onBooked?: () => void;
  /** Ordinateur : charge le calendrier en tâche de fond 2,5 s après l'arrivée, pour qu'il
   *  soit prêt quand le bouton y fait défiler (page courte Émirats). */
  preloadDesktop?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const inApp = isInAppBrowser();

  const onBookedRef = useRef(onBooked);
  onBookedRef.current = onBooked;

  // Montage paresseux : rien n'est chargé tant que la section n'approche pas.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const desktop = preloadDesktop && window.matchMedia('(min-width: 768px)').matches;
    const t = desktop ? window.setTimeout(() => setVisible(true), 2500) : undefined;
    if (!('IntersectionObserver' in window)) { setVisible(true); return; }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) { setVisible(true); observer.disconnect(); }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(host);
    return () => { observer.disconnect(); if (t) window.clearTimeout(t); };
  }, [preloadDesktop]);

  // Confirmation de réservation → conversion (no-op tant que le pixel n'est pas chargé).
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!(ev.origin || '').toLowerCase().endsWith('cal.com')) return;
      const data = ev.data;
      const asText = typeof data === 'string' ? data : data && typeof data === 'object' ? JSON.stringify(data) : '';
      if (!asText.includes('bookingSuccessful')) return;
      trackSchedule({ source: 'cal.com', page });
      onBookedRef.current?.();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [page]);

  return (
    <div ref={hostRef} className="overflow-hidden rounded-2xl border bg-card">
      {inApp && (
        <a
          href={cal.fullUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-1.5 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800"
        >
          📱 Le calendrier ne s’affiche pas ? Appuie ici pour l’ouvrir →
        </a>
      )}
      <div className="relative h-[680px] overscroll-contain sm:h-[720px]">
        {!loaded && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted border-t-primary" />
            <p className="text-sm text-muted-foreground">Chargement du calendrier…</p>
          </div>
        )}
        {visible && (
          <iframe
            src={cal.url}
            title="Réserver 20 minutes avec Daftime"
            loading="lazy"
            onLoad={() => setLoaded(true)}
            className="relative h-full w-full border-0"
          />
        )}
      </div>
      <a
        href={cal.fullUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="block border-t bg-muted/40 py-2.5 text-center text-xs text-muted-foreground hover:text-primary"
      >
        Le calendrier ne s’affiche pas ?{' '}
        <span className="font-medium text-primary">Ouvrir dans ton navigateur →</span>
      </a>
    </div>
  );
}
