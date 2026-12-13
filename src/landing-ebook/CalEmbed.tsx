// Calendrier cal.com intégré, proposé après le téléchargement à ceux qui veulent être rappelés.
// Même mécanique que la landing restauration (iframe brute, confirmation captée par postMessage → Meta
// « Schedule »), avec l'origine du lead « ebook-… » transmise à cal.com pour le suivi commercial.
// Règle Fabio : un rendez-vous se prend dans le calendrier intégré, jamais sur une page cal.com à part
// (sauf repli quand l'iframe ne s'affiche pas, dans le navigateur d'Instagram ou de Facebook).
import { useEffect, useState } from 'react';
import { isInAppBrowser } from '@/lib/inApp';
import { trackSchedule } from '@/lib/tracking';
import { CAL, withLeadContext, type EbookKey, type Market } from './config';

export function CalEmbed({ ebook, market }: { ebook: EbookKey; market: Market | null }) {
  const [loaded, setLoaded] = useState(false);
  const inApp = isInAppBrowser();
  const page = `ebook-${ebook}`;

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!(ev.origin || '').toLowerCase().endsWith('cal.com')) return;
      const data = ev.data;
      const asText = typeof data === 'string' ? data : data && typeof data === 'object' ? JSON.stringify(data) : '';
      if (asText.includes('bookingSuccessful')) trackSchedule({ source: 'cal.com', page });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [page]);

  const full = withLeadContext(CAL.fullUrl, ebook, market);
  return (
    <div className="overflow-hidden rounded-xl border border-[#e4ddd3] bg-white">
      {inApp && (
        <a href={full} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800">
          Le calendrier ne s’affiche pas ? Appuie ici pour l’ouvrir
        </a>
      )}
      <div className="relative h-[640px] overscroll-contain">
        {!loaded && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#e4ddd3] border-t-[#0F2B3C]" />
            <p className="text-sm text-[#5B6469]">Chargement du calendrier…</p>
          </div>
        )}
        <iframe
          src={withLeadContext(CAL.url, ebook, market)}
          title="Choisir un créneau de 30 minutes avec Daftime"
          onLoad={() => setLoaded(true)}
          className="relative h-full w-full border-0"
        />
      </div>
      <a href={full} target="_blank" rel="noopener noreferrer" className="block border-t border-[#e4ddd3] bg-[#f6f1ee] py-2.5 text-center text-xs text-[#5B6469] hover:text-[#0F2B3C]">
        Le calendrier ne s’affiche pas ? <span className="font-medium text-[#0F2B3C]">Ouvrir dans ton navigateur</span>
      </a>
    </div>
  );
}
