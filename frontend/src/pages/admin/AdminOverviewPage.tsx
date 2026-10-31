import { useApiHealth } from '@/hooks/useApiHealth';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router-dom';
import {
  Activity,
  Layers,
  MapPin,
  Store,
  Users,
  Receipt,
  Router,
  RefreshCw,
  ArrowRight,
  Database,
  Lock,
} from 'lucide-react';
import { apiClient } from '@/services/apiClient';

const adminModules = [
  {
    title: 'Lots de Tickets',
    description: 'Gestion des lots physiques, attribution vendeurs, génération et réconciliation.',
    href: '/admin/batches',
    icon: Layers,
    color: 'text-blue-600 bg-blue-50',
  },
  {
    title: 'Routeurs MikroTik',
    description: 'Parc d\'équipements Hotspot RouterOS v6/v7, identifiants AES-256-GCM et synchronisation.',
    href: '/admin/routers',
    icon: Router,
    color: 'text-indigo-600 bg-indigo-50',
  },
  {
    title: 'Forfaits Hotspot',
    description: 'Catalogue des forfaits (durées, profils MikroTik, quotas data et tarifs FCFA).',
    href: '/admin/plans',
    icon: Receipt,
    color: 'text-emerald-600 bg-emerald-50',
  },
  {
    title: 'Points de Vente',
    description: 'Réseau de vente physique rattaché aux zones Wi-Fi avec isolation par vendeur.',
    href: '/admin/points-of-sale',
    icon: Store,
    color: 'text-amber-600 bg-amber-50',
  },
  {
    title: 'Zones Wi-Fi',
    description: 'Couverture géographique multi-tenant reliant les routeurs aux points de vente.',
    href: '/admin/wifi-zones',
    icon: MapPin,
    color: 'text-purple-600 bg-purple-50',
  },
  {
    title: 'Équipe Vendeurs',
    description: 'Gestion des comptes vendeurs, affectations points de vente et taux de commission.',
    href: '/admin/vendors',
    icon: Users,
    color: 'text-rose-600 bg-rose-50',
  },
];

export function AdminOverviewPage() {
  const { status, data: healthData, error: healthError, lastCheckedAt, checkNow } = useApiHealth();

  return (
    <div className="space-y-8">
      {/* En-tête de bienvenue */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Console d'Administration TikWiFi
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Fondations du frontend connectées à l'API REST Backend v2.15
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={checkNow}
          className="self-start sm:self-auto gap-2"
        >
          <RefreshCw className="h-4 w-4" />
          <span>Vérifier le Backend</span>
        </Button>
      </div>

      {/* Carte d'état de connectivité Backend réel */}
      <Card className="border-l-4 border-l-brand-600">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-brand-600" />
              <CardTitle>État de l'Infrastructure Backend</CardTitle>
            </div>
            {status === 'online' ? (
              <Badge variant="success">API Opérationnelle</Badge>
            ) : status === 'offline' ? (
              <Badge variant="error">API Non Joignable</Badge>
            ) : (
              <Badge variant="warning">Vérification en cours...</Badge>
            )}
          </div>
          <CardDescription>
            Point de terminaison : <code className="font-mono text-xs text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">{apiClient.getBaseUrl()}</code>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
            {/* Service Backend */}
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">
                Serveur Express REST
              </span>
              <span className="text-base font-semibold text-slate-900 mt-1 block">
                {status === 'online' ? 'Connecté (v2.15)' : 'Indisponible'}
              </span>
              <span className="text-xs text-slate-500 mt-0.5 block truncate">
                {lastCheckedAt ? `Dernier test : ${lastCheckedAt.toLocaleTimeString('fr-FR')}` : 'En attente...'}
              </span>
            </div>

            {/* Service Base de Données */}
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5 text-slate-400" />
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  Base de Données
                </span>
              </div>
              <span className="text-base font-semibold text-slate-900 mt-1 block">
                {healthData?.services?.firebase?.status === 'connected'
                  ? 'Firestore Actif'
                  : 'Firestore (Mock/Local)'}
              </span>
              <span className="text-xs text-slate-500 mt-0.5 block truncate">
                Projet : {healthData?.services?.firebase?.projectId || 'tikwifi-8c838'}
              </span>
            </div>

            {/* Service Authentification */}
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-slate-400" />
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                  Auth Clerk
                </span>
              </div>
              <span className="text-base font-semibold text-slate-900 mt-1 block">
                {healthData?.services?.clerk?.status === 'ready'
                  ? 'Clerk Configuré'
                  : 'En attente de clés'}
              </span>
              <span className="text-xs text-slate-500 mt-0.5 block truncate">
                {healthData?.services?.clerk?.message || 'Contrôle RBAC actif'}
              </span>
            </div>
          </div>

          {healthError && (
            <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              <strong>Alerte de connexion :</strong> {healthError}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Grille des modules d'administration */}
      <div>
        <h2 className="text-lg font-semibold text-slate-900 mb-4">
          Modules Opérationnels Prêts pour l'Intégration
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {adminModules.map((module) => {
            const Icon = module.icon;
            return (
              <Card key={module.href} className="hover:shadow-md transition-shadow flex flex-col justify-between">
                <CardHeader>
                  <div className="flex items-center gap-3">
                    <div className={`p-2.5 rounded-lg ${module.color}`}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <CardTitle className="text-base">{module.title}</CardTitle>
                  </div>
                  <CardDescription className="mt-2 line-clamp-2">
                    {module.description}
                  </CardDescription>
                </CardHeader>
                <div className="p-6 pt-0">
                  <Link
                    to={module.href}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600 hover:text-brand-800 transition-colors"
                  >
                    <span>Explorer le module</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </Card>
            );
          })}
        </div>
      </div>
    </div>
  );
}
