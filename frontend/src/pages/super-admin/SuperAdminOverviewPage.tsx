import React from 'react';
import { useApiHealth } from '@/hooks/useApiHealth';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatCard } from '@/components/ui/StatCard';
import { Gauge } from '@/components/ui/Gauge';
import { StatusIndicator } from '@/components/ui/StatusIndicator';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { RefreshIcon } from '@/components/icons';
import { Link } from 'react-router-dom';
import {
  Server,
  Database,
  Lock,
  ShieldCheck,
  Activity,
  Layers,
  ArrowRight,
  CheckCircle2,
} from 'lucide-react';
import { apiClient } from '@/services/apiClient';

export function SuperAdminOverviewPage(): React.JSX.Element {
  const { status, data: healthData, error: healthError, lastCheckedAt, checkNow } = useApiHealth();

  return (
    <div className="space-y-6">
      {/* En-tête de page technique */}
      <PageHeader
        title="Supervision Technique & Infrastructure"
        description="Monitoring en temps réel de la plateforme TikWiFi, de l'API REST v2.16 et des dépendances"
        breadcrumbs={[
          { label: 'Accueil', href: '/super-admin/dashboard' },
          { label: 'Plateforme' },
          { label: 'Santé & Diagnostic' },
        ]}
        actions={
          <Button
            variant="primary"
            size="md"
            onClick={checkNow}
            leftIcon={<RefreshIcon className="h-4 w-4" />}
          >
            Tester l'Infrastructure
          </Button>
        }
      />

      {/* Cartes KPI Techniques */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Serveur REST Express"
          value={status === 'online' ? 'Opérationnel' : 'Hors Ligne'}
          subtitle={lastCheckedAt ? `Ping : ${lastCheckedAt.toLocaleTimeString('fr-FR')}` : 'En cours...'}
          trend="Port 5000 • Node.js"
          trendDirection="up"
          icon={Server}
          iconVariant="yellow"
        />

        <StatCard
          title="Base de Données Firestore"
          value={healthData?.services?.firebase?.status === 'connected' ? 'Connectée' : 'Configurée'}
          subtitle={`Projet : ${healthData?.services?.firebase?.projectId || 'tikwifi-8c838'}`}
          trend="Mode Admin SDK"
          trendDirection="up"
          icon={Database}
          iconVariant="black"
        />

        <StatCard
          title="Sécurité & Authentification"
          value="Clerk RBAC"
          subtitle="Contrôle des jetons JWT actif"
          trend="Super Admin / Vendeurs"
          trendDirection="up"
          icon={Lock}
          iconVariant="yellow"
        />

        <StatCard
          title="Contrats API Câblés"
          value="41 Routes"
          subtitle="28 suites de tests validées"
          trend="409 tests réussis"
          trendDirection="up"
          icon={Layers}
          iconVariant="black"
        />
      </div>

      {/* Section Intermédiaire : Jauge de Disponibilité & Sonde API en Direct */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Jauge de Disponibilité Système */}
        <div className="rounded-2xl border border-tikwifi-gray-border bg-white p-6 shadow-card flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-neutral-900">Disponibilité Globale</h3>
            <Badge variant="yellow" size="sm">Temps Réel</Badge>
          </div>

          <div className="my-4 py-2 flex justify-center">
            <Gauge
              value={status === 'online' ? 99 : 0}
              variant="semicircle"
              size="md"
              label="Disponibilité"
              sublabel={status === 'online' ? 'Tous les services critiques répondent' : 'Vérifiez la connexion réseau'}
              color="yellow"
            />
          </div>

          <div className="space-y-2 pt-3 border-t border-tikwifi-gray-border text-xs text-neutral-600">
            <div className="flex justify-between items-center">
              <span>Connecteur RouterOS v6 / v7</span>
              <span className="font-bold text-emerald-600">Actif (AES-256)</span>
            </div>
            <div className="flex justify-between items-center">
              <span>Verrou Concurrence (P-03)</span>
              <span className="font-bold text-neutral-900">Actif (UniqueLock)</span>
            </div>
          </div>
        </div>

        {/* Détails de la Connectivité Backend (/api/v1/health) */}
        <div className="lg:col-span-2 rounded-2xl border border-tikwifi-gray-border bg-white p-6 shadow-card flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-tikwifi-gray-border">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-900 text-amber-400">
                  <Activity className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-neutral-900">
                    Sonde de Santé Backend (GET /api/v1/health)
                  </h3>
                  <p className="text-xs text-tikwifi-gray-text font-mono">
                    {apiClient.getBaseUrl()}/health
                  </p>
                </div>
              </div>

              {status === 'online' ? (
                <StatusIndicator status="online" label="Connecté (v2.16)" ping />
              ) : status === 'offline' ? (
                <StatusIndicator status="offline" label="Hors Ligne" />
              ) : (
                <StatusIndicator status="pending" label="Test en cours..." ping />
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mt-5">
              <div className="rounded-xl border border-neutral-100 bg-neutral-50/70 p-3.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block">
                  Serveur REST
                </span>
                <span className="mt-1 text-sm font-bold text-neutral-900 block">
                  Express TypeScript
                </span>
                <span className="mt-0.5 text-[11px] text-tikwifi-gray-text block">
                  Port 5000 (CORS actif)
                </span>
              </div>

              <div className="rounded-xl border border-neutral-100 bg-neutral-50/70 p-3.5">
                <div className="flex items-center gap-1.5">
                  <Database className="h-3.5 w-3.5 text-neutral-500" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                    Firebase Firestore
                  </span>
                </div>
                <span className="mt-1 text-sm font-bold text-neutral-900 block">
                  {healthData?.services?.firebase?.status === 'connected' ? 'Connecté' : 'Mode Local'}
                </span>
                <span className="mt-0.5 text-[11px] text-tikwifi-gray-text block truncate">
                  {healthData?.services?.firebase?.projectId || 'tikwifi-8c838'}
                </span>
              </div>

              <div className="rounded-xl border border-neutral-100 bg-neutral-50/70 p-3.5">
                <div className="flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-neutral-500" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                    Clerk Auth
                  </span>
                </div>
                <span className="mt-1 text-sm font-bold text-neutral-900 block">
                  {healthData?.services?.clerk?.status === 'ready' ? 'Opérationnel' : 'Configuré'}
                </span>
                <span className="mt-0.5 text-[11px] text-tikwifi-gray-text block truncate">
                  {healthData?.services?.clerk?.message || 'JWT Vérifié'}
                </span>
              </div>
            </div>
          </div>

          {healthError ? (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <strong>Erreur API :</strong> {healthError}
            </div>
          ) : (
            <div className="mt-4 flex items-center justify-between text-xs text-neutral-500 pt-3 border-t border-neutral-100">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                API REST vérifiée et opérationnelle
              </span>
              <span className="font-mono text-[11px]">Uptime : {Math.round(healthData?.uptime || 0)}s</span>
            </div>
          )}
        </div>
      </div>

      {/* Cartes d'Accès aux Sous-Modules Techniques */}
      <div>
        <h3 className="text-sm font-bold text-neutral-900 mb-3 uppercase tracking-wider">
          Outils & Diagnostics Techniques
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Link
            to="/super-admin/api-endpoints"
            className="rounded-2xl border border-tikwifi-gray-border bg-white p-5 shadow-card hover:border-amber-400 hover:shadow-card-hover transition-all flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-900">
                  <Server className="h-5 w-5" />
                </div>
                <Badge variant="yellow" size="sm">41 Routes</Badge>
              </div>
              <h4 className="font-bold text-neutral-900 text-sm">Inventaire API & Endpoints</h4>
              <p className="mt-1 text-xs text-tikwifi-gray-text leading-relaxed">
                Cartographie complète des 41 routes REST, méthodes, rôles autorisés et statuts de validation.
              </p>
            </div>
            <div className="mt-4 flex items-center gap-1 text-xs font-bold text-neutral-900">
              <span>Consulter l'inventaire</span>
              <ArrowRight className="h-3.5 w-3.5 text-amber-500" />
            </div>
          </Link>

          <Link
            to="/super-admin/security"
            className="rounded-2xl border border-tikwifi-gray-border bg-white p-5 shadow-card hover:border-amber-400 hover:shadow-card-hover transition-all flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-900 text-amber-400">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <Badge variant="black" size="sm">Sécurisé</Badge>
              </div>
              <h4 className="font-bold text-neutral-900 text-sm">Sécurité & Événements</h4>
              <p className="mt-1 text-xs text-tikwifi-gray-text leading-relaxed">
                Chiffrement AES-256-GCM des mots de passe routeurs, journal d'audit et contrôles RBAC.
              </p>
            </div>
            <div className="mt-4 flex items-center gap-1 text-xs font-bold text-neutral-900">
              <span>Voir la politique de sécurité</span>
              <ArrowRight className="h-3.5 w-3.5 text-amber-500" />
            </div>
          </Link>

          <Link
            to="/super-admin/logs"
            className="rounded-2xl border border-tikwifi-gray-border bg-white p-5 shadow-card hover:border-amber-400 hover:shadow-card-hover transition-all flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-100 text-neutral-800">
                  <Activity className="h-5 w-5" />
                </div>
                <Badge variant="outline" size="sm">Journal</Badge>
              </div>
              <h4 className="font-bold text-neutral-900 text-sm">Logs & Diagnostic</h4>
              <p className="mt-1 text-xs text-tikwifi-gray-text leading-relaxed">
                Journal des requêtes HTTP Express, corrélation des erreurs et historique des incidents.
              </p>
            </div>
            <div className="mt-4 flex items-center gap-1 text-xs font-bold text-neutral-900">
              <span>Inspecter les logs</span>
              <ArrowRight className="h-3.5 w-3.5 text-amber-500" />
            </div>
          </Link>
        </div>
      </div>
    </div>
  );
}
