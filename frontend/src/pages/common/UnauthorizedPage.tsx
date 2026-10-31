import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ArrowLeftIcon } from '@/components/icons';
import { Link } from 'react-router-dom';

export function UnauthorizedPage(): React.JSX.Element {
  return (
    <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-red-100 text-red-600 mb-6 shadow-card">
        <ShieldAlert className="h-8 w-8" />
      </div>

      <div className="mb-3">
        <Badge variant="error" size="md">Erreur 403 — Accès Interdit</Badge>
      </div>

      <h1 className="text-2xl font-black tracking-tight text-neutral-900 sm:text-3xl">
        Privilèges Insuffisants
      </h1>

      <p className="mt-2 text-sm text-tikwifi-gray-text max-w-md mx-auto leading-relaxed">
        Vous êtes connecté mais votre profil ne dispose pas des droits nécessaires pour accéder à cette section. Les accès aux ressources d'administration sont strictement réservés aux Super Administrateurs TikWiFi.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link to="/admin/dashboard">
          <Button variant="primary" size="md" leftIcon={<ArrowLeftIcon className="h-4 w-4" />}>
            Retour à l'accueil
          </Button>
        </Link>
        <Link to="/login">
          <Button variant="outline" size="md">
            Changer de compte
          </Button>
        </Link>
      </div>
    </div>
  );
}
