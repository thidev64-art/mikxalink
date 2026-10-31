import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router-dom';

export function UnauthorizedPage() {
  return (
    <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-100 text-rose-600 mb-6 shadow-sm">
        <ShieldAlert className="h-9 w-9" />
      </div>

      <span className="text-xs font-bold uppercase tracking-wider text-rose-600 bg-rose-50 px-3 py-1 rounded-full border border-rose-200 mb-3">
        Erreur 403 — Accès Interdit
      </span>

      <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
        Privilèges Insuffisants
      </h1>

      <p className="mt-2 text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
        Vous êtes connecté mais votre compte ne dispose pas des droits nécessaires pour accéder à cette section.
        Les accès aux ressources d'administration sont strictement réservés aux Super Administrateurs TikWiFi.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link to="/admin/dashboard">
          <Button variant="primary" size="md" className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            <span>Retour à l'accueil</span>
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
