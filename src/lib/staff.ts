// Helpers de la plateforme staff (localisations + routage des dashboards legacy).

export const LOCATIONS = [
  { key: 'dubai', label: 'Dubaï', flag: '🇦🇪' },
  { key: 'france', label: 'France', flag: '🇫🇷' },
  { key: 'portugal', label: 'Portugal', flag: '🇵🇹' },
  { key: 'hong_kong', label: 'Hong Kong', flag: '🇭🇰' },
] as const;

export type LocationKey = (typeof LOCATIONS)[number]['key'];

// Catégorie d'un dossier (colonne clients.category). Indépendante de l'implantation : un dossier de test à
// Hong Kong reste un dossier de Hong Kong. Seuls les dossiers « production » comptent dans le suivi mensuel.
export const CLIENT_CATEGORIES = [
  { key: 'production', label: 'Production', tone: 'bg-emerald-100 text-emerald-700' },
  { key: 'test', label: 'Test & fictifs', tone: 'bg-slate-200 text-slate-700' },
  { key: 'ponctuel', label: 'Ponctuel', tone: 'bg-indigo-100 text-indigo-700' },
  { key: 'a_categoriser', label: 'À classer', tone: 'bg-amber-100 text-amber-700' },
  // Phase 58 : dossier ouvert pour le dashboard test d'un prospect ; il passe en production quand le prospect signe.
  { key: 'essai', label: 'Essai prospect', tone: 'bg-sky-100 text-sky-700' },
  { key: 'perdu', label: 'Prospect perdu', tone: 'bg-muted text-muted-foreground' },
] as const;
export type ClientCategory = (typeof CLIENT_CATEGORIES)[number]['key'];
export const categoryOf = (c: { category?: string | null }): ClientCategory =>
  (CLIENT_CATEGORIES.find((x) => x.key === c.category)?.key ?? 'production');

export const locationLabel = (key?: string | null) =>
  LOCATIONS.find((l) => l.key === key)?.label ?? 'Dubaï';

// Mapping layout_type (legacy) → préfixe de route du dashboard sur-mesure.
const LEGACY_ROUTES: Record<string, string> = {
  bocuse: '/dashboard-bocuse',
  labarile: '/dashboard-labarile',
  richissime: '/dashboard-richissime',
  cwp_pl_2025: '/dashboard-cwp-pl-2025',
  nowmade: '/dashboard-nowmade',
  prime_circle: '/dashboard-prime-circle',
  prime_circle_agency: '/dashboard-prime-circle-agency',
  digit: '/dashboard-digit',
  prime_circle_group: '/dashboard-pc-group',
  nexus_test: '/dashboard-nexus',
  hotel_x: '/dashboard-hotel-x',
  skalis: '/dashboard-skalis',
  ampfora: '/dashboard-ampfora',
};

export function legacyDashboardRoute(layoutType: string | null | undefined, companyId: string): string {
  return `${LEGACY_ROUTES[layoutType ?? ''] ?? '/dashboard'}/${companyId}`;
}
