import { Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { AppLoading } from '@/components/layout/AppLoading';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requireSuperAdmin?: boolean;
  /** Réservé à l'équipe Daftime (tous rôles d'équipe). Les données restent filtrées par dossier côté base. */
  requireStaff?: boolean;
}

export function ProtectedRoute({ children, requireSuperAdmin = false, requireStaff = false }: ProtectedRouteProps) {
  const { user, loading, isSuperAdmin, isStaff } = useAuth();

  if (loading) return <AppLoading />;

  if (!user) {
    return <Navigate to="/auth" replace />;
  }

  if (requireSuperAdmin && !isSuperAdmin) {
    return <Navigate to="/" replace />;
  }

  if (requireStaff && !isStaff) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
}
