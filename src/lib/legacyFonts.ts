// Polices des anciens rapports sur mesure (Bebas Neue, Montserrat, Playfair Display) : chargées seulement quand l'un
// d'eux s'ouvre. La plateforme ne télécharge plus que Geist / Geist Mono (et Poppins, police des pages publiques).
const HREF = 'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Montserrat:wght@300;400;500;600;700&family=Playfair+Display:wght@400;500;600;700&display=swap';

export function loadLegacyFonts(): void {
  if (typeof document === 'undefined' || document.querySelector('link[data-legacy-fonts]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = HREF;
  link.dataset.legacyFonts = '';
  document.head.appendChild(link);
}
