import React from 'react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { PageHeader } from '@/components/ui/PageHeader';
import { Link } from 'react-router-dom';
import { ArrowLeftIcon } from '@/components/icons';
import { CheckCircle2, Globe } from 'lucide-react';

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
}: AdminPlaceholderPageProps): React.JSX.Element {
  return (
    <div className="space-y-6">
      {/* En-tête officiel avec PageHeader */}
      <PageHeader
        title={title}
        description={subtitle}
        breadcrumbs={[
          { label: 'Accueil', href: '/admin/dashboard' },
          { label: category },
          { label: title },
        ]}
        actions={
          <Link to="/admin/dashboard">
            <Button variant="outline" size="sm" leftIcon={<ArrowLeftIcon className="h-4 w-4" />}>
              Vue d'ensemble
            </Button>
          </Link>
        }
      />

      {/* Contenu principal */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-bold text-neutral-900">
                  Statut du Module
                </CardTitle>
                <Badge variant="yellow" size="sm">
                  Backend Prêt & Audité
                </Badge>
              </div>
              <CardDescription className="text-xs text-tikwifi-gray-text">
                Fondation frontend en place. Les vues de formulaires, filtres avancés et actions MikroTik
                spécifiques seront branchées selon les contrats d'API ci-contre.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="rounded-2xl border border-dashed border-neutral-300 bg-neutral-50/70 p-10 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 mb-4">
                  <Globe className="h-7 w-7" />
                </div>
                <h3 className="text-base font-bold text-neutral-900">
                  Prêt pour l'Intégration Interface Utilisateur
                </h3>
                <p className="text-xs text-tikwifi-gray-text mt-2 max-w-md mx-auto leading-relaxed">
                  Toutes les routes API, les collections Firestore, les vérifications de permissions RBAC et la résilience MikroTik sont 100% opérationnelles sur le serveur Express.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Panneau latéral : Endpoints REST disponibles */}
        <div>
          <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-neutral-400">
                  Contrats API REST Câblés
                </CardTitle>
                <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Actifs
                </span>
              </div>
              <CardDescription className="text-xs text-tikwifi-gray-text">
                Endpoints backend disponibles sous <code className="text-neutral-900 font-mono">/api/v1</code>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5 pt-1">
              {endpoints.map((ep, i) => (
                <div
                  key={i}
                  className="p-2.5 rounded-xl bg-neutral-50 border border-neutral-200/80 text-xs font-mono flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 truncate">
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                        ep.method === 'GET'
                          ? 'bg-[#FFF4EB] text-[#C2550E]'
                          : ep.method === 'POST'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {ep.method}
                    </span>
                    <span className="text-neutral-800 truncate font-mono text-[11px]">{ep.path}</span>
                  </div>
                  <span className="text-[10px] font-sans text-neutral-400 shrink-0 font-medium">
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
