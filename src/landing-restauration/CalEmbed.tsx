// Prise de RDV cal.com INLINE dans la page (pas de modale, pas de redirection).
// Iframe cal.com brute, montée 2,5 s après l'arrivée (ou dès que la section approche) pour
// être prête quand un bouton y fait défiler ; la confirmation est
// captée via le postMessage « bookingSuccessful » émis par cal.com → conversion
// Meta « Schedule » sur le VRAI rendez-vous pris. Pas d'embed.js (son listener
// global casse avec une iframe qu'il n'a pas créée).
import { useEffect, useRef, useState } from 'react';
import { withLeadContext, type Cal } from './config';
import { isInAppBrowser } from '@/lib/inApp';
import { trackSchedule } from '@/lib/tracking';

export function CalEmbed({ cal, page, onBooked }: { cal: Cal; page: string; onBooked?: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const inApp = isInAppBrowser();

  const onBookedRef = useRef(onBooked);
  onBookedRef.current = onBooked;

  // Montage différé : le calendrier se charge en tâche de fond 2,5 s après l'arrivée, sur tous
  // les appareils (6 déc. 2026 : arriver sur un calendrier encore en chargement fait perdre des
  // rendez-vous), ou plus tôt si la section approche de l'écran.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const t = window.setTimeout(() => setVisible(true), 2500);
    if (!('IntersectionObserver' in window)) { setVisible(true); return () => window.clearTimeout(t); }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) { setVisible(true); observer.disconnect(); }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(host);
    return () => { observer.disconnect(); window.clearTimeout(t); };
  }, []);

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
          href={withLeadContext(cal.fullUrl)}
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
            src={withLeadContext(cal.url)}
            title="Prendre rendez-vous avec Daftime Advisory (30 minutes)"
            loading="lazy"
            onLoad={() => setLoaded(true)}
            className="relative h-full w-full border-0"
          />
        )}
      </div>
      <a
        href={withLeadContext(cal.fullUrl)}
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
