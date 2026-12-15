// Point d'entrée dédié à la landing « restauration » (pubs hospitality).
//
// Même principe que `portugal.tsx` et `hong-kong.tsx` : pas de react-router, pas de
// client Supabase, pas d'auth. React + les composants de la page, rien d'autre (FCP mobile).
// L'envoi de documents passe par un simple fetch vers l'edge function prospect-intake.
// Sert les deux entrées : restauration/index.html (français) et restauration-en/index.html (anglais).
import { createRoot } from 'react-dom/client';
import LandingRestauration from './pages/LandingRestauration';
import './index.css';

createRoot(document.getElementById('root')!).render(<LandingRestauration />);
