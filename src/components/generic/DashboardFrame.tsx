// Cadre d'affichage du dashboard (HTML généré) — IDENTIQUE côté admin et côté client.
// - rendu large (remplit la largeur dispo), hauteur généreuse 16:9-friendly
// - vrai "Plein écran" via l'API Fullscreen (présentation client nette)
// - export PDF (impression du HTML) optionnel
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Maximize2, Minimize2, Printer, ExternalLink } from 'lucide-react';
import { useFitHeight, type FitOptions } from '@/hooks/useFitHeight';

// Aperçu piloté (cockpit) : le cadre étant isolé, on lui passe le titre de la page à montrer par message.
const PAGE_SCRIPT = `<script>window.addEventListener('message',function(e){var t=e.data&&e.data.daftimePage;if(typeof t!=='string')return;var n=function(s){return (s||'').trim().toLowerCase()};document.querySelectorAll('.tab').forEach(function(b){if(n(b.textContent)===n(t)&&!b.classList.contains('on'))b.click();});});</script>`;

export function DashboardFrame({ html, showPdf = true, className = '', page, fit }: {
  html: string; showPdf?: boolean; className?: string;
  /** Cale le cadre sur l'écran : il s'arrête au bas de la fenêtre, quoi qu'il y ait au-dessus. Les classes de
   *  hauteur de `className` servent alors de repli (écran étroit, avant la première mesure). */
  fit?: FitOptions;
  /** Titre de la page du rapport à afficher (aperçu à côté d'un éditeur). Absent : le rapport s'ouvre sur sa 1re page. */
  page?: string | null;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const showPage = useCallback(() => { if (page) frameRef.current?.contentWindow?.postMessage({ daftimePage: page }, '*'); }, [page]);
  useEffect(() => { showPage(); }, [showPage]);
  const [full, setFull] = useState(false);
  const fitH = useFitHeight(wrapRef, { ...fit, enabled: !!fit && fit.enabled !== false });

  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFull = useCallback(async () => {
    const el = wrapRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch { /* navigateur sans Fullscreen API → fallback nouvel onglet */
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
      window.open(url, '_blank');
    }
  }, [html]);

  const openTab = useCallback(() => {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000); // l'onglet a chargé la page : on libère la mémoire
  }, [html]);

  const printPdf = useCallback(() => {
    const w = window.open('', '_blank');
    // Fenêtre bloquée (bloqueur de pop-up, webview) : on ouvre le rapport dans un onglet, l'impression s'y fait au clavier.
    if (!w) { openTab(); return; }
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.onload = () => setTimeout(() => { w.focus(); w.print(); }, 500);
  }, [html, openTab]);

  return (
    <div
      ref={wrapRef}
      className={`relative bg-white ${full ? 'h-screen w-screen' : `rounded-xl border overflow-hidden shadow-sm ${className || 'h-[78vh] min-h-[520px]'}`}`}
      style={!full && fitH ? { height: fitH, minHeight: 0 } : undefined}
    >
      <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1">
        {showPdf && (
          <Button variant="secondary" size="sm" onClick={printPdf} className="shadow-sm bg-card/90 text-foreground backdrop-blur hover:bg-card">
            <Printer className="w-4 h-4 mr-1.5" /> PDF
          </Button>
        )}
        <Button variant="secondary" size="sm" onClick={openTab} className="shadow-sm bg-card/90 text-foreground backdrop-blur hover:bg-card" title="Ouvrir dans un onglet" aria-label="Ouvrir dans un onglet">
          <ExternalLink className="w-4 h-4" />
        </Button>
        <Button variant="secondary" size="sm" onClick={toggleFull} className="shadow-sm bg-card/90 text-foreground backdrop-blur hover:bg-card">
          {full ? <><Minimize2 className="w-4 h-4 mr-1.5" /> Quitter</> : <><Maximize2 className="w-4 h-4 mr-1.5" /> Plein écran</>}
        </Button>
      </div>
      <iframe ref={frameRef} title="dashboard" srcDoc={page === undefined ? html : html + PAGE_SCRIPT} onLoad={showPage} sandbox="allow-scripts" className="w-full h-full bg-white border-0" />
    </div>
  );
}
