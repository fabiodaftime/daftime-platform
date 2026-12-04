// Hauteur « jusqu'au bas de l'écran » : un bloc de travail (rapport, assistant) s'arrête au bas de la fenêtre au
// lieu d'avoir une hauteur fixe qui déborde ou laisse un vide selon ce qu'il y a au-dessus de lui.
// La hauteur va du haut du bloc au bas de la fenêtre, moins la marge de bas de page de ses conteneurs : la page
// n'a alors rien à faire défiler tant que le reste tient à l'écran.
import { useLayoutEffect, useState, type RefObject } from 'react';

export interface FitOptions {
  /** Désactive le calage (la hauteur revient à celle des classes CSS). */
  enabled?: boolean;
  /** Largeur d'écran à partir de laquelle le bloc est calé (en dessous, les blocs sont empilés : hauteur CSS). */
  minWidth?: number;
  /** Bloc collant : position, en px, où il se fige sous l'en-tête. Sa hauteur suit alors le défilement, pour
   *  toujours finir au bas de l'écran. Sans cette valeur, la hauteur est celle du haut de page et ne bouge plus. */
  stickyTop?: number;
  /** Hauteur plancher, en px : sur un écran bas, le bloc garde une taille lisible et la page défile un peu. */
  min?: number;
}

/** Position du haut du bloc dans la page, telle que la mise en page la donne : sans les décalages d'animation
 *  (l'écran arrive en glissant de quelques pixels, ce qui fausserait une mesure prise à ce moment-là). */
function pageTop(el: HTMLElement): number {
  let y = 0;
  for (let n: HTMLElement | null = el; n;) {
    const parent = n.offsetParent as HTMLElement | null;
    y += n.offsetTop + (parent ? parent.clientTop : 0);
    n = parent;
  }
  return y;
}

export function useFitHeight(ref: RefObject<HTMLElement>, { enabled = true, minWidth = 0, stickyTop, min = 520 }: FitOptions = {}): number | null {
  const [height, setHeight] = useState<number | null>(null);
  // Avant le premier affichage (useLayoutEffect) : le bloc apparaît tout de suite à la bonne hauteur, sans saut.
  useLayoutEffect(() => {
    if (!enabled) { setHeight(null); return; }
    const wide = window.matchMedia(`(min-width: ${minWidth}px)`);
    let raf = 0;
    const apply = () => {
      const el = ref.current;
      if (!el || !wide.matches) { setHeight(null); return; }
      if (document.fullscreenElement) return; // plein écran : on ne touche à rien, la mesure reprend à la sortie
      // Marge sous le bloc : celle que ses conteneurs ajoutent en bas de page.
      let tail = 0;
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        const cs = getComputedStyle(n);
        tail += (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0) + (parseFloat(cs.marginBottom) || 0);
      }
      const top = stickyTop != null ? Math.max(pageTop(el) - window.scrollY, stickyTop) : pageTop(el);
      setHeight(Math.max(min, Math.floor(window.innerHeight - top - Math.min(Math.max(tail, 16), 96))));
    };
    const measure = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(apply); };
    apply();
    const settle = window.setTimeout(apply, 600); // une fois l'écran en place (polices, contenu chargé)
    // Ce qui est au-dessus peut changer de hauteur (bandeau, note repliable) : on remesure quand la page bouge.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(document.body);
    if (stickyTop != null) window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    document.addEventListener('fullscreenchange', measure);
    wide.addEventListener('change', measure);
    return () => {
      cancelAnimationFrame(raf); window.clearTimeout(settle); ro?.disconnect();
      window.removeEventListener('scroll', measure); window.removeEventListener('resize', measure);
      document.removeEventListener('fullscreenchange', measure); wide.removeEventListener('change', measure);
    };
  }, [ref, enabled, minWidth, stickyTop, min]);
  return height;
}
