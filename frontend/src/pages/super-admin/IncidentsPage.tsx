import React from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { CheckCircle2 } from 'lucide-react';

export function IncidentsPage(): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Alertes & Gestion des Incidents"
        description="Registre des anomalies réseau, conflits de synchronisation et alertes de sécurité"
        breadcrumbs={[
          { label: 'Accueil', href: '/super-admin/dashboard' },
          { label: 'Sécurité & Diagnostic' },
          { label: 'Alertes & Incidents' },
        ]}
      />

      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6 shadow-card flex items-start gap-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 shrink-0">
          <CheckCircle2 className="h-6 w-6" />
        </div>
        <div>
          <h3 className="text-base font-bold text-neutral-900">Aucun Incident Actif en Cours</h3>
          <p className="mt-1 text-xs text-neutral-600 leading-relaxed">
            L'infrastructure TikWiFi fonctionne nominalement. Les protections de concurrence (P-03) et de révocation des sessions actives (P-05) sont actives sur l'ensemble des routeurs.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <CardTitle className="text-sm font-bold uppercase tracking-wider text-neutral-500">
              Historique des Correctifs Majeurs (Audit 04.6-E)
            </CardTitle>
            <CardDescription className="text-xs">
              Vulnérabilités traitées dans les missions 04.6-F1 et 04.6-F2
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-100 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-neutral-900">P-01 & P-03 : Course critique & Verrou batch_sync</span>
                <Badge variant="success" size="sm">Résolu (F1)</Badge>
              </div>
              <p className="text-[11px] text-tikwifi-gray-text">
                Protection exclusive avec rollback immédiat en cas de désactivation pendant la synchronisation.
              </p>
            </div>

            <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-100 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-neutral-900">P-04 : Normalisation des durées RouterOS</span>
                <Badge variant="success" size="sm">Résolu (F2)</Badge>
              </div>
              <p className="text-[11px] text-tikwifi-gray-text">
                Comparaison numérique des durées évitant les faux conflits (120m vs 2h vs 02:00:00).
              </p>
            </div>

            <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-100 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-neutral-900">P-05 : Révocation active des sessions</span>
                <Badge variant="success" size="sm">Résolu (F2)</Badge>
              </div>
              <p className="text-[11px] text-tikwifi-gray-text">
                Suppression effective sous /ip/hotspot/active pour déconnexion immédiate des utilisateurs retournés.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <CardTitle className="text-sm font-bold uppercase tracking-wider text-neutral-500">
              Surveillance Proactive
            </CardTitle>
            <CardDescription className="text-xs">
              Métriques de surveillance continue
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span>Sonde Healthcheck</span>
              <span className="font-bold text-emerald-600">Interrogation toutes les 20s</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span>Détection Déconnexion Routeurs</span>
              <span className="font-bold text-neutral-900">Timeout 5000ms</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span>Compteur Tentatives Sync</span>
              <span className="font-bold text-neutral-900">syncAttempts tracé dans Firestore</span>
            </div>
            <div className="flex justify-between py-2">
              <span>Isolement Multi-tenant</span>
              <span className="font-bold text-emerald-600">Garanti par le backend Express</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
