// Ouverture d'une landing sur une de ses sections quand le lien porte son ancre (ex. « …/restauration#reserver »,
// bouton des mails de séquence : phase 73). L'ancre native ne suffit pas : la section n'existe qu'après le premier
// rendu de React, le navigateur a déjà cherché l'ancre et n'a rien trouvé.
import { useEffect } from 'react';

export function useOpenOnAnchor(id: string) {
  useEffect(() => {
    if (window.location.hash !== `#${id}`) return;
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }, [id]);
}
