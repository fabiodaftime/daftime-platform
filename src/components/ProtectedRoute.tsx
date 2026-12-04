import { Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { AppLoading } from '@/components/layout/AppLoading';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requireSuperAdmin?: boolean;
  /** Réservé à l'équipe Daftime (tous rôles d'équipe). Les données restent filtrées par dossier côté base. */
  requireStaff?: boolean;
  /** Réservé à l'équipe qui voit tous les dossiers (admin, manager, super admin) : pas aux collaborateurs. */
  requireAllClients?: boolean;
}

export function ProtectedRoute({ children, requireSuperAdmin = false, requireStaff = false, requireAllClients = false }: ProtectedRouteProps) {
  const { user, loading, isSuperAdmin, isStaff, seesAllClients } = useAuth();

  if (loading) return <AppLoading nav />;

  if (!user) {
    return <Navigate to="/auth" replace />;
  }

  if (requireSuperAdmin && !isSuperAdmin) {
    return <Navigate to="/" replace />;
  }

  if (requireStaff && !isStaff) {
    return <Navigate to="/" replace />;
  }

  if (requireAllClients && !seesAllClients) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}
