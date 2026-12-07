import { useEffect, useState } from 'react';
import { AppLoading } from '@/components/layout/AppLoading';
import { useAuth } from '@/hooks/useAuth';
import { Navigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import AdminHome from './AdminHome';
import Landing from './Landing';
import NoAccess from './NoAccess';

const STAFF_ROLES = ['admin', 'manager', 'collaborateur', 'super_admin'];

const Index = () => {
  const { user, loading } = useAuth();
  const [checking, setChecking] = useState(true);
  const [clientId, setClientId] = useState<string | null>(null);
  const [staff, setStaff] = useState(false);

  useEffect(() => {
    if (!user) { setChecking(false); return; }
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from('user_roles' as any).select('role, client_id').eq('user_id', user.id);
      const roles = (data as any[]) ?? [];
      const isStaff = roles.some((r) => STAFF_ROLES.includes(r.role));
      if (!cancelled) setStaff(isStaff);
      if (!isStaff) {
        const c = roles.find((r) => r.role === 'client' && r.client_id);
        if (!cancelled && c) setClientId(c.client_id);
      }
      if (!cancelled) setChecking(false);
    })();
    return () => { cancelled = true; };
  }, [user]);

  if (loading || (user && checking)) return <AppLoading nav={!!user} />;

  if (!user) return <Landing />;
  if (clientId) return <Navigate to={`/client/${clientId}`} replace />;
  // Ni équipe ni client d'un dossier (ex. ancien accès « société » de l'application historique) : pas l'accueil de l'équipe.
  if (!staff) return <NoAccess />;
  return <AdminHome />;
};

export default Index;
