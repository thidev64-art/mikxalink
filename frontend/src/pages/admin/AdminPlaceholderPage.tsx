import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Globe } from 'lucide-react';

export interface AdminPlaceholderPageProps {
  title: string;
  subtitle: string;
  category: string;
  endpoints: Array<{ method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; role: string }>;
}

export function AdminPlaceholderPage({
  title,
  subtitle,
  category,
  endpoints,
}: AdminPlaceholderPageProps) {
  return (
    <div className="space-y-6">
      {/* Bouton retour */}
      <div>
        <Link to="/admin/dashboard">
          <Button variant="ghost" size="sm" className="gap-2 text-slate-600">
            <ArrowLeft className="h-4 w-4" />
            <span>Retour à la vue d'ensemble</span>
          </Button>
        </Link>
      </div>

      {/* En-tête de page */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-5">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            {category}
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 mt-1">
            {title}
          </h1>
          <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
        </div>
        <div>
          <Badge variant="success" className="gap-1 px-3 py-1">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Backend Validé & Prêt</span>
          </Badge>
        </div>
      </div>

      {/* Contenu principal */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Statut du Module</CardTitle>
              <CardDescription>
                Fondation frontend en place. L'interface dédiée et ses composants de formulaire/tableau
                seront déployés dans la phase suivante.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/50 p-8 text-center">
                <Globe className="h-10 w-10 text-slate-300 mx-auto mb-3" />
                <h3 className="text-sm font-semibold text-slate-800">
                  Espace réservé pour les composants interactifs
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Toutes les routes API, les entités Firestore, les vérifications RBAC et la résilience réseau
                  sont déjà opérationnelles sur le serveur.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Panneau latéral : Endpoints REST disponibles */}
        <div>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-semibold uppercase tracking-wider text-slate-500">
                Contrats API REST Câblés
              </CardTitle>
              <CardDescription className="text-xs">
                Endpoints backend testés et disponibles sous <code className="text-slate-800">/api/v1</code>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 pt-2">
              {endpoints.map((ep, i) => (
                <div
                  key={i}
                  className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 truncate">
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                        ep.method === 'GET'
                          ? 'bg-blue-100 text-blue-700'
                          : ep.method === 'POST'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-700'
                      }`}
                    >
                      {ep.method}
                    </span>
                    <span className="text-slate-700 truncate">{ep.path}</span>
                  </div>
                  <span className="text-[10px] font-sans text-slate-400 flex-shrink-0">
                    {ep.role}
                  </span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
