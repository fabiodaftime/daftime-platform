// Point d'entrée dédié aux landings Hong Kong (trois angles, un gabarit).
//
// Même principe que `portugal.tsx` : pas de react-router, pas de Supabase, pas
// d'auth — React + les composants de la page, rien d'autre (FCP mobile).
// Une seule entrée HTML (hong-kong/index.html) répond aux trois URLs ; l'angle
// est déduit du chemin, comme `consultation.tsx` déduit /merci.
import { createRoot } from 'react-dom/client';
import LandingHongKong from './pages/LandingHongKong';
import LandingHongKongEmirats from './pages/LandingHongKongEmirats';
import { type Angle, PAGE_PATH, SITE_URL } from './landing-hong-kong/config';
import './index.css';

const path = window.location.pathname.replace(/\/+$/, '');
const angle: Angle = /\/emirats$/.test(path) ? 'emirats' : /\/portugal$/.test(path) ? 'portugal' : 'structure';

// Le HTML statique porte la canonical de /hong-kong ; on la fait suivre l'angle servi.
document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.setAttribute('href', SITE_URL + PAGE_PATH[angle]);

// L'angle Émirats a sa page courte (6 déc. 2026) ; les deux autres gardent le gabarit long.
createRoot(document.getElementById('root')!).render(
  angle === 'emirats' ? <LandingHongKongEmirats /> : <LandingHongKong angle={angle} />,
);
