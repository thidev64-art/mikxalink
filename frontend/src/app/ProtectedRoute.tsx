import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuthUser, isClerkConfigured } from '@/hooks/useAuthUser';
import { Spinner } from '@/components/ui/Spinner';
import type { UserRole } from '@/types/auth';

export interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRoles?: UserRole[];
}

export function ProtectedRoute({ children, allowedRoles }: ProtectedRouteProps) {
  const { isLoaded, isSignedIn, role } = useAuthUser();
  const location = useLocation();

  // Si Clerk n'est pas configuré, autoriser la navigation locale pour permettre le développement
  // et les tests visuels (la bannière d'alerte reste affichée en haut de page)
  if (!isClerkConfigured) {
    return <>{children}</>;
  }

  // Chargement de l'état de session Clerk
  if (!isLoaded) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-surface-canvas">
        <div className="rounded-[22px] border border-surface-border bg-white px-8 py-7 shadow-bento flex flex-col items-center">
          <Spinner size="lg" />
          <span className="mt-4 text-sm font-semibold text-ink-primary">
            Vérification de la session sécurisée...
          </span>
          <span className="mt-1 text-xs text-ink-secondary">
            MIKXALINK Cloud Authentication
          </span>
        </div>
      </div>
    );
  }

  // Utilisateur non connecté -> redirection vers la page de connexion
  if (!isSignedIn) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Contrôle RBAC des rôles autorisés
  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(role)) {
    // Si l'utilisateur est authentifié mais n'a pas encore de rôle assigné ('client')
    if (role === 'client') {
      return <Navigate to="/unassigned" replace />;
    }
    return <Navigate to="/unauthorized" replace />;
  }

  return <>{children}</>;
}
