import React from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { apiClient } from '@/services/apiClient';
import { Globe, ShieldCheck } from 'lucide-react';

export function SystemSettingsPage(): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Paramètres Système & Plateforme"
        description="Configurations globales de l'environnement TikWiFi, clés d'accès et politiques d'infrastructure"
        breadcrumbs={[
          { label: 'Accueil', href: '/super-admin/dashboard' },
          { label: 'Système & Config' },
          { label: 'Paramètres Plateforme' },
        ]}
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-900">
                <Globe className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-neutral-900">
                  Environnement & Endpoints
                </CardTitle>
                <CardDescription className="text-xs">
                  Variables de connexion client et serveur
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">URL API REST</span>
              <span className="font-mono font-bold text-neutral-900">{apiClient.getBaseUrl()}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Mode d'Exécution</span>
              <span className="font-bold text-neutral-900">development (Localhost)</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-tikwifi-gray-text">Version TikWiFi</span>
              <span className="font-mono text-neutral-900">v1.0 (Frontend) / v2.16 (Backend)</span>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-900 text-amber-400">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-neutral-900">
                  Politiques de Sécurité RBAC
                </CardTitle>
                <CardDescription className="text-xs">
                  Hiérarchie des permissions des 3 profils
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span>Super Admin</span>
              <span className="font-bold text-neutral-900">Accès total Technique & Infrastructure</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span>Admin Opérationnel</span>
              <span className="font-bold text-neutral-900">Gestion commerciale, lots & vendeurs</span>
            </div>
            <div className="flex justify-between py-2">
              <span>Vendeur</span>
              <span className="font-bold text-neutral-900">Isolation stricte points de vente assignés</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
