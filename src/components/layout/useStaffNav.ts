// Menu de l'équipe Daftime : le même sur toutes les pages internes (accueil, production, clients, commercial,
// configuration), pour qu'on ne perde jamais ses repères en changeant d'écran. Les vues de l'accueil vivent sur
// « / » (paramètre `view`) ; les écrans de configuration ont leur propre adresse.
//
// Les droits suivent ceux des routes (App.tsx) : configuration = super admin, envois de documents = équipe qui voit
// tous les dossiers. Une entrée absente du menu reste de toute façon refusée par la page.
import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Boxes, Briefcase, ClipboardList, FileText, Headset, Home, ListChecks, Megaphone, Mic, Settings, Target, Upload, Users } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import type { ShellNavItem } from './AppShell';

export type StaffView = 'accueil' | 'production' | 'clients' | 'calls' | 'commercial' | 'publicites' | 'checklists';
export const STAFF_VIEWS: StaffView[] = ['accueil', 'production', 'clients', 'calls', 'commercial', 'publicites', 'checklists'];

type Entry = ShellNavItem & { path: string; match?: (pathname: string) => boolean; need?: 'super' | 'all' };

const ENTRIES: Entry[] = [
  { key: 'accueil', label: 'Accueil', icon: Home, path: '/', group: 'Pilotage' },
  { key: 'production', label: 'Production', icon: ClipboardList, path: '/?view=production', group: 'Pilotage' },
  { key: 'clients', label: 'Clients', icon: Briefcase, path: '/?view=clients', group: 'Pilotage', match: (p) => p.startsWith('/admin/clients') },
  { key: 'calls', label: 'Calls clients', short: 'Calls', icon: Mic, path: '/?view=calls', group: 'Pilotage' },
  { key: 'commercial', label: 'Suivi des leads', short: 'Leads', icon: Target, path: '/?view=commercial', group: 'Commercial' },
  { key: 'publicites', label: 'Publicités', short: 'Pubs', icon: Megaphone, path: '/?view=publicites', group: 'Commercial' },
  { key: 'prospects', label: 'Envois de documents', short: 'Envois', icon: FileText, path: '/admin/prospects', group: 'Commercial', need: 'all' },
  { key: 'checklists', label: 'Checklists documents', short: 'Checklists', icon: ListChecks, path: '/?view=checklists', group: 'Commercial' },
  { key: 'users', label: 'Utilisateurs', icon: Users, path: '/admin/users', group: 'Configuration', need: 'super' },
  { key: 'advisors', label: 'Conseillers', icon: Headset, path: '/admin/advisors', group: 'Configuration', need: 'super' },
  { key: 'activities', label: 'Activités & templates', short: 'Activités', icon: Boxes, path: '/admin/activities', group: 'Configuration', need: 'super', match: (p) => p.startsWith('/admin/activities') },
  { key: 'imports', label: 'Imports', icon: Upload, path: '/admin/csv-import', group: 'Configuration', need: 'super' },
  { key: 'legacy', label: 'Outils legacy', short: 'Legacy', icon: Settings, path: '/admin/data-sources', group: 'Configuration', need: 'super' },
];

export function useStaffNav(): { nav: ShellNavItem[]; active: string; onNav: (key: string) => void } {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { isSuperAdmin, seesAllClients } = useAuth();

  const entries = useMemo(
    () => ENTRIES.filter((e) => !e.need || (e.need === 'super' ? isSuperAdmin : seesAllClients)),
    [isSuperAdmin, seesAllClients],
  );
  const nav = useMemo<ShellNavItem[]>(() => entries.map(({ path: _p, match: _m, need: _n, ...item }) => item), [entries]);

  let active = 'accueil';
  if (pathname === '/') {
    const v = new URLSearchParams(search).get('view');
    active = STAFF_VIEWS.includes(v as StaffView) ? (v as string) : 'accueil';
  } else {
    active = ENTRIES.find((e) => (e.match ? e.match(pathname) : e.path === pathname))?.key ?? '';
  }
  const onNav = (key: string) => { const e = ENTRIES.find((x) => x.key === key); if (e) navigate(e.path); };
  return { nav, active, onNav };
}
