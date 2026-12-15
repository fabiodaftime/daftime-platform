// Langue de la landing « restauration ». Une seule page, deux entrées HTML :
//   restauration/index.html      <html lang="fr">  → /restauration      (pubs Meta, en français)
//   restauration-en/index.html   <html lang="en">  → /restauration-en   (flyers imprimés, en anglais)
// C'est l'entrée HTML qui dit la langue : lue une fois, au chargement, avant tout rendu.
// Les textes sont dans content.fr.ts et content.en.ts ; content.ts expose ceux de la langue servie.
export type Lang = 'fr' | 'en';

export const LANG: Lang = document.documentElement.lang.toLowerCase().startsWith('en') ? 'en' : 'fr';
