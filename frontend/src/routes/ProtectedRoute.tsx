import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { LoadingState } from '../components/ui/LoadingState';

export function ProtectedRoute() {
  const { isAuthenticated, isLoading, passwordChanged } = useAuth();
  const location = useLocation();
  if (isLoading) return <div className="flex min-h-screen items-center justify-center bg-slate-50"><LoadingState label="Restoring your workspace" /></div>;
  if (!isAuthenticated) return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash, passwordChanged }} />;
  return <Outlet />;
}
