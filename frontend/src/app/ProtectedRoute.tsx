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
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-slate-50">
        <Spinner size="lg" />
        <span className="mt-4 text-sm font-medium text-slate-500">
          Vérification de la session sécurisée...
        </span>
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
