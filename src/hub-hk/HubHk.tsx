// Hub Hong Kong (/hub-hk) : le commercial et le marketing de l'offre « société à Hong Kong », rien d'autre. Même
// connexion et même base que la plateforme Advisory, mais ses propres tables, son propre menu et aucune donnée de
// production. Accès : l'équipe qui suit les leads (la base le vérifie aussi).
import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Megaphone, Split, Target } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { AppLoading } from '@/components/layout/AppLoading';
import { AppShell, type ShellNavItem } from '@/components/layout/AppShell';
import { AdsPanel } from '@/components/ads/AdsPanel';
import { HONG_KONG_ADS } from '@/components/ads/adsHub';
import { Overview } from './Overview';
import { Leads } from './Leads';
import { Acquisition } from './Acquisition';

const NAV: (ShellNavItem & { path: string })[] = [
  { key: 'accueil', label: 'Vue d’ensemble', short: 'Accueil', icon: LayoutDashboard, path: '/hub-hk', group: 'Commercial' },
  { key: 'leads', label: 'Suivi des leads', short: 'Leads', icon: Target, path: '/hub-hk/leads', group: 'Commercial' },
  { key: 'publicites', label: 'Publicités', short: 'Pubs', icon: Megaphone, path: '/hub-hk/publicites', group: 'Marketing' },
  { key: 'acquisition', label: 'Provenance', icon: Split, path: '/hub-hk/acquisition', group: 'Marketing' },
];

export default function HubHk() {
  const { user, loading, roles, isStaff } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // Juste après la connexion, les rôles arrivent un instant après la session : on leur laisse ce temps avant de refuser.
  const [waited, setWaited] = useState(false);
  useEffect(() => { const t = setTimeout(() => setWaited(true), 4000); return () => clearTimeout(t); }, []);

  if (loading) return <AppLoading nav />;
  if (!user) return <Navigate to={`/auth?next=${pathname.replace(/\/+$/, '')}`} replace />;
  if (!isStaff) return roles.length || waited ? <Navigate to="/" replace /> : <AppLoading nav />;

  const active = NAV.find((n) => n.path === pathname.replace(/\/+$/, ''))?.key ?? '';
  return (
    <AppShell title="Hong Kong" search={false} nav={NAV.map(({ path: _p, ...n }) => n)} active={active} onNav={(k) => navigate(NAV.find((n) => n.key === k)!.path)}>
      <div className="space-y-5">
        <Routes>
          <Route index element={<Overview />} />
          <Route path="leads" element={<Leads />} />
          <Route path="publicites" element={<AdsPanel hub={HONG_KONG_ADS} />} />
          <Route path="acquisition" element={<Acquisition />} />
          <Route path="*" element={<Navigate to="/hub-hk" replace />} />
        </Routes>
      </div>
    </AppShell>
  );
}
