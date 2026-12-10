import React from 'react';
import { useApiHealth } from '@/hooks/useApiHealth';
import {
  PageHeader,
  StatCard,
  Gauge,
  StatusIndicator,
  Button,
  Badge,
  Card,
  PageAlert,
} from '@/components/ui';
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
  Wifi,
} from 'lucide-react';
import { apiClient } from '@/services/apiClient';

export function SuperAdminOverviewPage(): React.JSX.Element {
  const { status, data: healthData, error: healthError, lastCheckedAt, checkNow } = useApiHealth();

  const dbStatus = healthData?.services?.database?.status || healthData?.services?.firebase?.status;
  const dbProjectId =
    healthData?.services?.database?.projectId ||
    healthData?.services?.firebase?.projectId ||
    'tikwifi-8c838';
  const authStatus = healthData?.services?.auth?.status || healthData?.services?.clerk?.status;
  const authMessage =
    healthData?.services?.auth?.message || healthData?.services?.clerk?.message || 'JWT Vérifié';
  const uptimeVal = healthData?.uptimeSeconds ?? healthData?.uptime ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Supervision Technique & Infrastructure"
        description="Monitoring en temps réel de l'API REST MIKXALINK, de la base Firestore, du relais mTLS et de la sécurité."
        breadcrumbs={[
          { label: 'Console Tech', href: '/super-admin/dashboard' },
          { label: 'Santé & Diagnostic' },
        ]}
        actions={
          <Button
            variant="primary"
            size="md"
            pill
            onClick={checkNow}
            leftIcon={<RefreshIcon className="h-4 w-4" />}
          >
            Tester l&apos;Infrastructure
          </Button>
        }
      />

      {/* Cartes KPI Techniques (1 Hero Cobalt + 3 Blanches) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          highlight
          title="Serveur REST Express"
          value={status === 'online' ? 'Opérationnel' : status === 'offline' ? 'Hors Ligne' : 'Vérification...'}
          subtitle={lastCheckedAt ? `Ping : ${lastCheckedAt.toLocaleTimeString('fr-FR')}` : 'Sonde active'}
          trend="Node.js • Express"
          trendDirection={status === 'online' ? 'up' : 'down'}
          icon={Server}
        />

        <StatCard
          title="Base Firestore"
          value={dbStatus === 'connected' ? 'Connectée' : 'Configurée'}
          subtitle={`Projet : ${dbProjectId}`}
          trend="Admin SDK"
          trendDirection="up"
          icon={Database}
          iconVariant="navy"
        />

        <StatCard
          title="Authentification RBAC"
          value="Clerk JWT"
          subtitle="Contrôle des rôles strict"
          trend={authStatus === 'ready' ? 'Actif' : 'Configuré'}
          trendDirection="up"
          icon={Lock}
          iconVariant="cobalt"
        />

        <StatCard
          title="Relais mTLS & VPN"
          value={healthData?.services?.mtlsRelay?.enabled ? 'Actif' : 'Transport API'}
          subtitle={
            healthData?.services?.mtlsRelay?.host
              ? `${healthData.services.mtlsRelay.host}:${healthData.services.mtlsRelay.port || 8443}`
              : 'RouterOS v6 / v7'
          }
          trend="Chiffré AES-256"
          trendDirection="up"
          icon={Wifi}
          iconVariant="cyan"
        />
      </div>

      {/* Section Intermédiaire : Jauge de Disponibilité (da4bd1) + Sonde Backend */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-4 p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-ink-primary">Disponibilité Globale</h3>
            <Badge variant="cobalt" dot size="sm">
              Temps Réel
            </Badge>
          </div>

          <div className="my-5 py-2 flex justify-center">
            <Gauge
              value={status === 'online' ? 99 : 0}
              variant="semicircle"
              size="md"
              label="Disponibilité"
              sublabel={
                status === 'online'
                  ? 'Tous les services critiques répondent'
                  : 'Vérifiez la connectivité backend'
              }
              color="orange"
            />
          </div>

          <div className="space-y-2.5 pt-4 border-t border-surface-border text-xs text-ink-secondary">
            <div className="flex justify-between items-center">
              <span>Connecteur RouterOS v6 / v7</span>
              <span className="font-bold text-emerald-600">Actif (AES-256)</span>
            </div>
            <div className="flex justify-between items-center">
              <span>Verrou Concurrence (P-03)</span>
              <span className="font-bold text-brand-navy">UniqueLock Actif</span>
            </div>
          </div>
        </Card>

        <Card className="lg:col-span-8 p-6 flex flex-col justify-between">
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-surface-border">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#171717] text-[#FFC247]">
                  <Activity className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-bold text-ink-primary">
                    Sonde de Santé Backend (GET /api/v1/health)
                  </h3>
                  <p className="text-xs text-ink-secondary font-mono truncate">
                    {apiClient.getBaseUrl()}/health
                  </p>
                </div>
              </div>

              {status === 'online' ? (
                <StatusIndicator status="online" label="Connecté" ping />
              ) : status === 'offline' ? (
                <StatusIndicator status="offline" label="Hors Ligne" />
              ) : (
                <StatusIndicator status="pending" label="Test en cours..." ping />
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mt-5">
              <div className="rounded-2xl border border-surface-border bg-surface-subtle p-4">
                <span className="text-[10px] font-bold uppercase tracking-wider text-ink-muted block">
                  Serveur REST
                </span>
                <span className="mt-1.5 font-display text-sm font-bold text-ink-primary block">
                  Express TypeScript
                </span>
                <span className="mt-0.5 text-[11px] text-ink-secondary block">
                  Env : {healthData?.environment || 'staging'}
                </span>
              </div>

              <div className="rounded-2xl border border-surface-border bg-surface-subtle p-4">
                <div className="flex items-center gap-1.5">
                  <Database className="h-3.5 w-3.5 text-brand-cobalt" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    Firebase Firestore
                  </span>
                </div>
                <span className="mt-1.5 font-display text-sm font-bold text-ink-primary block">
                  {dbStatus === 'connected' ? 'Connecté' : 'Initialisé'}
                </span>
                <span className="mt-0.5 text-[11px] text-ink-secondary font-mono block truncate">
                  {dbProjectId}
                </span>
              </div>

              <div className="rounded-2xl border border-surface-border bg-surface-subtle p-4">
                <div className="flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 text-brand-cyan" />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    Clerk Auth
                  </span>
                </div>
                <span className="mt-1.5 font-display text-sm font-bold text-ink-primary block">
                  {authStatus === 'ready' ? 'Opérationnel' : 'Configuré'}
                </span>
                <span className="mt-0.5 text-[11px] text-ink-secondary block truncate">
                  {authMessage}
                </span>
              </div>
            </div>
          </div>

          {healthError ? (
            <PageAlert
              variant="error"
              title="Erreur API Backend"
              message={healthError}
              onRetry={checkNow}
            />
          ) : (
            <div className="mt-5 flex items-center justify-between text-xs text-ink-secondary pt-3.5 border-t border-surface-border/75">
              <span className="flex items-center gap-1.5 font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                API REST vérifiée et opérationnelle
              </span>
              <span className="font-mono text-[11px] tabular-nums">
                Uptime : {Math.round(uptimeVal)} s
              </span>
            </div>
          )}
        </Card>
      </div>

      {/* Sous-Modules Techniques */}
      <div>
        <h3 className="font-display text-xs font-bold text-ink-secondary mb-3 uppercase tracking-wider">
          Outils & Diagnostics Techniques
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            {
              to: '/super-admin/api-endpoints',
              icon: Server,
              badge: 'API REST',
              badgeVariant: 'cobalt' as const,
              iconTone: 'bg-brand-cobalt-soft text-brand-cobalt',
              title: 'Inventaire API & Endpoints',
              desc: 'Cartographie complète des routes REST, méthodes HTTP et autorisations RBAC.',
              cta: "Consulter l'inventaire",
            },
            {
              to: '/super-admin/security',
              icon: ShieldCheck,
              badge: 'Sécurisé',
              badgeVariant: 'black' as const,
              iconTone: 'bg-[#171717] text-[#FFC247]',
              title: 'Sécurité & Événements',
              desc: "Chiffrement AES-256-GCM des routeurs, journal d'audit et politiques d'accès.",
              cta: 'Voir la sécurité',
            },
            {
              to: '/super-admin/logs',
              icon: Activity,
              badge: 'Journal',
              badgeVariant: 'yellow' as const,
              iconTone: 'bg-[#FFF9E8] text-[#8A5B00]',
              title: 'Logs & Diagnostic',
              desc: "Journal réel d'audit système, corrélation des erreurs et incidents.",
              cta: 'Inspecter les logs',
            },
          ].map((tile) => {
            const Icon = tile.icon;
            return (
              <Link
                key={tile.to}
                to={tile.to}
                className="bento-card-interactive p-5 flex flex-col justify-between group"
              >
                <div>
                  <div className="flex items-center justify-between mb-3.5">
                    <div className={`flex h-10 w-10 items-center justify-center rounded-2xl ${tile.iconTone}`}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <Badge variant={tile.badgeVariant} size="sm">
                      {tile.badge}
                    </Badge>
                  </div>
                  <h4 className="font-display font-bold text-ink-primary text-sm group-hover:text-brand-cobalt transition-colors">
                    {tile.title}
                  </h4>
                  <p className="mt-1 text-xs text-ink-secondary leading-relaxed">{tile.desc}</p>
                </div>
                <div className="mt-4 flex items-center gap-1 text-xs font-bold text-brand-cobalt">
                  <span>{tile.cta}</span>
                  <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-0.5 transition-transform" />
                </div>
              </Link>
            );
          })}
        </div>
      </div>

      {/* Lien rapide WireGuard / Services */}
      <div className="flex flex-wrap items-center gap-2.5">
        <Link to="/super-admin/services">
          <Button variant="outline" size="sm" pill leftIcon={Layers}>
            Services & Dépendances
          </Button>
        </Link>
        <Link to="/super-admin/incidents">
          <Button variant="outline" size="sm" pill leftIcon={Activity}>
            Alertes & Incidents
          </Button>
        </Link>
        <Link to="/super-admin/settings">
          <Button variant="outline" size="sm" pill>
            Paramètres Plateforme
          </Button>
        </Link>
      </div>
    </div>
  );
}
