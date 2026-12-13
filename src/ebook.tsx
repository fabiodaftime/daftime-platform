// Point d'entrée des landings « e-book » (/ebook/10-chiffres, /ebook/tresorerie).
//
// Même principe que `restauration.tsx` : pas de react-router, pas de client Supabase, pas d'auth.
// L'e-book est déduit du chemin ; le formulaire passe par un simple fetch vers l'edge function ebook-intake.
import { createRoot } from 'react-dom/client';
import LandingEbook from './pages/LandingEbook';
import './index.css';

createRoot(document.getElementById('root')!).render(<LandingEbook />);
