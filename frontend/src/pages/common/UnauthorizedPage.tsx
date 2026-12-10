import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ArrowLeftIcon } from '@/components/icons';
import { Link } from 'react-router-dom';

export function UnauthorizedPage(): React.JSX.Element {
  return (
    <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 text-center bg-surface-canvas">
      <div className="max-w-md w-full rounded-[28px] bg-white border border-surface-border shadow-bento p-8 sm:p-10 flex flex-col items-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 border border-rose-200/70 mb-6">
          <ShieldAlert className="h-8 w-8" />
        </div>

        <div className="mb-3">
          <Badge variant="error" size="md">Erreur 403 — Accès Interdit</Badge>
        </div>

        <h1 className="font-display text-2xl font-extrabold tracking-tight text-ink-primary sm:text-3xl">
          Privilèges Insuffisants
        </h1>

        <p className="mt-2.5 text-sm text-ink-secondary leading-relaxed">
          Vous êtes connecté mais votre profil ne dispose pas des droits nécessaires pour accéder à cette section. Les accès aux ressources d&apos;administration sont strictement réservés aux rôles autorisés MIKXALINK.
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link to="/admin/dashboard">
            <Button variant="primary" size="md" leftIcon={<ArrowLeftIcon className="h-4 w-4" />} className="rounded-full">
              Retour à l&apos;accueil
            </Button>
          </Link>
          <Link to="/login">
            <Button variant="outline" size="md" className="rounded-full">
              Changer de compte
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
