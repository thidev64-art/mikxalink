import React from 'react';
import { HelpCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ArrowLeftIcon } from '@/components/icons';
import { Link } from 'react-router-dom';

export function NotFoundPage(): React.JSX.Element {
  return (
    <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-neutral-100 text-neutral-500 mb-6 shadow-card">
        <HelpCircle className="h-8 w-8" />
      </div>

      <div className="mb-3">
        <Badge variant="outline" size="md">Erreur 404</Badge>
      </div>

      <h1 className="text-2xl font-black tracking-tight text-neutral-900 sm:text-3xl">
        Page Introuvable
      </h1>

      <p className="mt-2 text-sm text-tikwifi-gray-text max-w-md mx-auto leading-relaxed">
        La ressource que vous recherchez n'existe pas ou a été déplacée. Vérifiez l'adresse URL saisie dans votre navigateur.
      </p>

      <div className="mt-8">
        <Link to="/admin/dashboard">
          <Button variant="primary" size="md" leftIcon={<ArrowLeftIcon className="h-4 w-4" />}>
            Retour à l'administration
          </Button>
        </Link>
      </div>
    </div>
  );
}
