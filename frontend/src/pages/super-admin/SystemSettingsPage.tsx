import React, { useState, useEffect, useCallback } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { apiClient } from '@/services/apiClient';
import { dashboardService, DashboardSystemConfig } from '@/services/dashboardService';
import { healthService } from '@/services/healthService';
import type { HealthCheckResponse } from '@/types/api';
import { Globe, ShieldCheck, Server, CreditCard, RefreshCw } from 'lucide-react';

export function SystemSettingsPage(): React.JSX.Element {
  const [config, setConfig] = useState<DashboardSystemConfig | null>(null);
  const [health, setHealth] = useState<HealthCheckResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRuntimeState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sysCfg, healthData] = await Promise.all([
        dashboardService.getSystemConfig(),
        healthService.checkHealth().catch(() => null),
      ]);
      setConfig(sysCfg);
      setHealth(healthData);
    } catch (err: any) {
      setError(err?.message || 'Impossible de charger la configuration système réelle.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRuntimeState();
  }, [loadRuntimeState]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <PageHeader
          title="Paramètres Système & Plateforme"
          description="État réel en lecture seule de l'environnement TikWiFi, du relais mTLS, de la passerelle paiement et de la sécurité (aucun secret exposé)"
          breadcrumbs={[
            { label: 'Accueil', href: '/super-admin/dashboard' },
            { label: 'Système & Config' },
            { label: 'Paramètres Plateforme' },
          ]}
        />
        <Button variant="outline" size="sm" onClick={loadRuntimeState} disabled={loading} className="self-start sm:self-auto">
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-900">
                <Globe className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-neutral-900">
                  Environnement & Endpoints Réels
                </CardTitle>
                <CardDescription className="text-xs">
                  Variables d&apos;exécution lues directement depuis le serveur backend
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <div className="flex justify-between py-2 border-b border-neutral-100 gap-2">
              <span className="text-tikwifi-gray-text">URL API REST</span>
              <span className="font-mono font-bold text-neutral-900 truncate">{apiClient.getBaseUrl()}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100 gap-2">
              <span className="text-tikwifi-gray-text">Environnement Serveur</span>
              <Badge variant={config?.environment === 'production' ? 'error' : 'yellow'} size="sm">
                {loading ? 'Chargement...' : config?.environment || health?.environment || 'Inconnu'}
              </Badge>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100 gap-2">
              <span className="text-tikwifi-gray-text">Runtime Node.js</span>
              <span className="font-mono text-neutral-900">{config?.nodeVersion || health?.system?.nodeVersion || 'N/A'}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100 gap-2">
              <span className="text-tikwifi-gray-text">URL Publique Portail</span>
              <span className="font-mono text-neutral-900 truncate">{config?.publicAppUrl || 'Non définie'}</span>
            </div>
            <div className="flex justify-between py-2 gap-2">
              <span className="text-tikwifi-gray-text">Projet Firestore</span>
              <span className="font-mono text-neutral-900">{config?.security.firebaseProjectId || 'Non renseigné'}</span>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-100 text-blue-900">
                <Server className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-neutral-900">
                  Transport MikroTik (Relais mTLS & SSTP)
                </CardTitle>
                <CardDescription className="text-xs">
                  État de la liaison sécurisée Fly.io → VPS Relais mTLS → MikroTik
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Statut Relais mTLS</span>
              <Badge
                variant={
                  config?.mtlsRelay.status === 'configured'
                    ? 'success'
                    : config?.mtlsRelay.status === 'incomplete'
                      ? 'error'
                      : 'warning'
                }
                size="sm"
              >
                {config?.mtlsRelay.status === 'configured'
                  ? 'ACTIF & CHIFFRÉ'
                  : config?.mtlsRelay.status === 'incomplete'
                    ? 'CERTIFICATS INCOMPLETS'
                    : 'DÉSACTIVÉ'}
              </Badge>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Point d&apos;accès Relais</span>
              <span className="font-mono font-bold text-neutral-900">
                {config ? `${config.mtlsRelay.host}:${config.mtlsRelay.port}` : 'N/A'}
              </span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Certificats mTLS (CA / Client / Clé)</span>
              <span className="font-semibold text-neutral-900">
                {config?.mtlsRelay.certsConfigured ? 'Présents en mémoire serveur' : 'Absents'}
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-tikwifi-gray-text">Chiffrement AES-256-GCM Routeurs</span>
              <Badge variant={config?.security.routerMasterKeyConfigured ? 'success' : 'error'} size="sm">
                {config?.security.routerMasterKeyConfigured ? 'Clé maître active' : 'Non configurée'}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-900">
                <CreditCard className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-neutral-900">
                  Passerelle de Paiement en Ligne
                </CardTitle>
                <CardDescription className="text-xs">
                  Configuration active des paiements Mobile Money (valeurs secrètes masquées)
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Prestataire actif</span>
              <Badge variant={config?.payment.provider === 'moneyfusion' ? 'success' : 'warning'} size="sm">
                {config?.payment.provider?.toUpperCase() || 'INCONNU'}
              </Badge>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">API MoneyFusion</span>
              <span className="font-semibold text-neutral-900">
                {config?.payment.moneyFusionConfigured ? 'Configurée (secret protégé)' : 'Non configurée'}
              </span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Mode Paiement Simulé (Test)</span>
              <Badge variant={config?.payment.paymentTestModeEnabled ? 'warning' : 'success'} size="sm">
                {config?.payment.paymentTestModeEnabled ? 'ACTIVÉ (TEST)' : 'DÉSACTIVÉ (RÉEL)'}
              </Badge>
            </div>
            <div className="flex justify-between py-2 gap-2">
              <span className="text-tikwifi-gray-text">Domaine Webhook</span>
              <span className="font-mono text-neutral-900 truncate">{config?.webhookBaseUrl || 'Automatique'}</span>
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
                  Politiques de Sécurité & RBAC
                </CardTitle>
                <CardDescription className="text-xs">
                  Services d&apos;identité et séparation des rôles
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span>Authentification Clerk</span>
              <Badge variant={config?.security.clerkConfigured ? 'success' : 'error'} size="sm">
                {config?.security.clerkConfigured ? 'Prêt' : 'Non configuré'}
              </Badge>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span>Base Firestore</span>
              <Badge variant={config?.security.firebaseConfigured ? 'success' : 'error'} size="sm">
                {config?.security.firebaseConfigured ? 'Connectée' : 'Déconnectée'}
              </Badge>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span>Super Admin / Admin</span>
              <span className="font-bold text-neutral-900">Contrôle total & audit immuable</span>
            </div>
            <div className="flex justify-between py-2">
              <span>Vendeur</span>
              <span className="font-bold text-neutral-900">Isolation stricte POS & portefeuille</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
