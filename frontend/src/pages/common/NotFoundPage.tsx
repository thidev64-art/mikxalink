import React from 'react';
import { HelpCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ArrowLeftIcon } from '@/components/icons';
import { Link } from 'react-router-dom';

export function NotFoundPage(): React.JSX.Element {
  return (
    <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 text-center bg-surface-canvas">
      <div className="max-w-md w-full rounded-[28px] bg-white border border-surface-border shadow-bento p-8 sm:p-10 flex flex-col items-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FFF4EB] text-[#F07824] border border-[#FBC9A2] mb-6">
          <HelpCircle className="h-8 w-8" />
        </div>

        <div className="mb-3">
          <Badge variant="info" size="md">Erreur 404</Badge>
        </div>

        <h1 className="font-display text-2xl font-extrabold tracking-tight text-ink-primary sm:text-3xl">
          Page Introuvable
        </h1>

        <p className="mt-2.5 text-sm text-ink-secondary leading-relaxed">
          La ressource que vous recherchez n&apos;existe pas ou a été déplacée. Vérifiez l&apos;adresse URL saisie dans votre navigateur.
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link to="/admin/dashboard">
            <Button variant="primary" size="md" leftIcon={<ArrowLeftIcon className="h-4 w-4" />} className="rounded-full">
              Retour à l&apos;administration
            </Button>
          </Link>
          <Link to="/">
            <Button variant="outline" size="md" className="rounded-full">
              Accueil public
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
