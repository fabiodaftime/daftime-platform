// Fabrique le PDF de l'analyse dans le navigateur du patron : les quatre feuilles A4 de la version papier, avec
// ses chiffres du moment. Rien ne part vers un serveur ; les deux bibliothèques ne sont chargées qu'au clic.
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { ProspectAdjusted, PublicProspect } from '../../supabase/functions/_shared/prospects';
import { AnalyseDocument } from './AnalyseDocument';

/** Nom de fichier lisible : « Analyse-Casa-Andorinha.pdf ». */
export function pdfFileName(restaurant: string): string {
  const slug = restaurant.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `Analyse-${slug || 'Daftime'}.pdf`;
}

const loaded = (img: HTMLImageElement) =>
  img.complete ? Promise.resolve() : new Promise<void>((done) => { img.onload = () => done(); img.onerror = () => done(); });

/**
 * html2canvas mesure la ligne de base de chaque police avec un petit bloc (une image et un mot) qu'il pose
 * directement dans <body>. Avec « img { display: block } » (remise à zéro de Tailwind) cette mesure est fausse et
 * les titres descendent de quelques pixels. Le temps de la fabrication, on rend à cette image-là son affichage en
 * ligne, sans toucher à la page ni aux feuilles photographiées.
 */
function straighten(): () => void {
  const style = document.createElement('style');
  style.textContent = 'body > div:not(#root):not(.ana-pdf) > img { display: inline !important; }';
  document.head.appendChild(style);
  return () => style.remove();
}

/** Rend vrai quand le fichier a été proposé au téléchargement, faux si la fabrication a échoué. */
export async function downloadAnalysisPdf(prospect: PublicProspect, adjusted: ProspectAdjusted | null, url: string): Promise<boolean> {
  const host = document.createElement('div');
  host.className = 'v2 ana-pdf';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;left:-10000px;top:0;width:210mm;pointer-events:none;';
  document.body.appendChild(host);
  const root = createRoot(host);
  const restore = straighten();
  try {
    const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
    flushSync(() => root.render(<AnalyseDocument prospect={prospect} adjusted={adjusted} mode="papier" url={url} />));
    await document.fonts?.ready;
    await Promise.all(Array.from(host.querySelectorAll('img')).map(loaded));

    const pages = Array.from(host.querySelectorAll<HTMLElement>('.ana-page'));
    if (pages.length === 0) return false;
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    for (let i = 0; i < pages.length; i += 1) {
      const canvas = await html2canvas(pages[i], { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
      if (i > 0) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 210, 297);
      // Un PDF ouvert sur son téléphone ne peut pas scanner son propre QR code : chaque bloc à scanner est aussi un lien.
      const sheet = pages[i].getBoundingClientRect();
      const mm = 210 / sheet.width;
      pages[i].querySelectorAll<HTMLElement>('.ana-scan').forEach((block) => {
        const r = block.getBoundingClientRect();
        pdf.link((r.left - sheet.left) * mm, (r.top - sheet.top) * mm, r.width * mm, r.height * mm, { url });
      });
    }
    pdf.save(pdfFileName(prospect.restaurant));
    return true;
  } catch (e) {
    console.error('Analyse en PDF :', e);
    return false;
  } finally {
    restore();
    root.unmount();
    host.remove();
  }
}
