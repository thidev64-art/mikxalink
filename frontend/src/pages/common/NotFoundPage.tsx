import { HelpCircle, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="min-h-[80vh] flex flex-col items-center justify-center p-6 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100 text-slate-500 mb-6">
        <HelpCircle className="h-9 w-9" />
      </div>

      <span className="text-xs font-bold uppercase tracking-wider text-slate-500 bg-slate-100 px-3 py-1 rounded-full border border-slate-200 mb-3">
        Erreur 404
      </span>

      <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
        Page Introuvable
      </h1>

      <p className="mt-2 text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
        La ressource que vous recherchez n'existe pas ou a été déplacée. Vérifiez l'adresse saisie dans votre navigateur.
      </p>

      <div className="mt-8">
        <Link to="/admin/dashboard">
          <Button variant="primary" size="md" className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            <span>Retour à l'administration</span>
          </Button>
        </Link>
      </div>
    </div>
  );
}
