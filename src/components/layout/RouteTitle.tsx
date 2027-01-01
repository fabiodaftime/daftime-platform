// Titre d'onglet par page. Sans lui, toute l'application affichait le titre de la landing pub
// (« Ta vraie marge e-commerce ») — illisible quand plusieurs dossiers sont ouverts en onglets.
// Les landings gardent le titre d'index.html (SEO / partage), on ne le remplace que hors landing.
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const BASE = 'Daftime Advisory';
const LANDING_TITLE = typeof document !== 'undefined' ? document.title : BASE;

const RULES: [RegExp, string | null][] = [
  [/^\/ecommerce/, null],
  [/^\/admin\/clients\/[^/]+/, 'Dossier'],
  [/^\/admin\/clients/, 'Portefeuille'],
  [/^\/admin\/users/, 'Utilisateurs'],
  [/^\/admin\/advisors/, 'Conseillers'],
  [/^\/admin\/activities/, 'Activités'],
  [/^\/admin\//, 'Administration'],
  [/^\/client\//, 'Mon espace'],
  [/^\/dashboard/, 'Rapport'],
  [/^\/hub-hk\/leads/, 'Leads · Hub Hong Kong'],
  [/^\/hub-hk\/acquisition/, 'Provenance · Hub Hong Kong'],
  [/^\/hub-hk\/publicites/, 'Publicités · Hub Hong Kong'],
  [/^\/hub-hk/, 'Hub Hong Kong'],
  [/^\/profile/, 'Mon profil'],
  [/^\/bienvenue/, 'Bienvenue'],
  [/^\/auth\/reset-password/, 'Mot de passe oublié'],
  [/^\/auth\/update-password/, 'Nouveau mot de passe'],
  [/^\/auth/, 'Connexion'],
  [/^\/mentions-legales/, 'Mentions légales'],
  [/^\/confidentialite/, 'Confidentialité'],
  [/^\/desinscription/, 'Désinscription'],
  [/^\/shopify/, 'Connexion Shopify'],
  [/^\/$/, 'Accueil'],
];

// Vues de l'accueil de l'équipe (« /?view=… ») : chacune son titre d'onglet.
const VIEW_TITLES: Record<string, string> = {
  production: 'Production', clients: 'Portefeuille', calls: 'Calls clients', commercial: 'Suivi des leads',
  prospection: 'Prospection', publicites: 'Publicités', sequences: 'Séquences de mails', checklists: 'Checklists documents',
};

export function RouteTitle() {
  const { pathname, search } = useLocation();
  const view = pathname === '/' ? new URLSearchParams(search).get('view') : null;
  useEffect(() => {
    const rule = RULES.find(([re]) => re.test(pathname));
    if (rule && rule[1] === null) { document.title = LANDING_TITLE; return; }
    const label = (view && VIEW_TITLES[view]) || (rule ? rule[1] : null);
    document.title = label ? `${label} · ${BASE}` : BASE;
  }, [pathname, view]);
  return null;
}

/** Titre d'onglet propre à une page (nom du dossier, vue ouverte) : posé après celui de RouteTitle, qui ne change
 *  qu'au changement d'adresse ou de vue de l'accueil. Les morceaux vides sont ignorés. */
export function usePageTitle(...parts: (string | null | undefined | false)[]) {
  const title = parts.filter(Boolean).join(' · ');
  useEffect(() => { if (title) document.title = `${title} · ${BASE}`; }, [title]);
}
