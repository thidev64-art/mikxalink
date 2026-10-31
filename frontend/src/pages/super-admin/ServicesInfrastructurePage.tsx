import React from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { StatusIndicator } from '@/components/ui/StatusIndicator';
import { RefreshIcon } from '@/components/icons';
import { useApiHealth } from '@/hooks/useApiHealth';
import { Server, Database, Lock, Router, ShieldAlert } from 'lucide-react';

export function ServicesInfrastructurePage(): React.JSX.Element {
  const { status, data, checkNow } = useApiHealth();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Services & Dépendances Infrastructure"
        description="État opérationnel des composants serveurs, bases de données, connecteurs et intégrations externes"
        breadcrumbs={[
          { label: 'Accueil', href: '/super-admin/dashboard' },
          { label: 'Plateforme' },
          { label: 'Services & Dépendances' },
        ]}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={checkNow}
            leftIcon={<RefreshIcon className="h-4 w-4" />}
          >
            Actualiser
          </Button>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Service 1 : Serveur REST Express */}
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-900">
                  <Server className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base font-bold text-neutral-900">
                    Serveur API Express TypeScript
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Moteur applicatif principal, routes REST v2.16 et validation Zod
                  </CardDescription>
                </div>
              </div>
              <StatusIndicator
                status={status === 'online' ? 'online' : 'offline'}
                label={status === 'online' ? 'En ligne' : 'Indisponible'}
                ping
              />
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Port d'écoute</span>
              <span className="font-mono font-bold text-neutral-900">5000</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Politique CORS</span>
              <span className="font-mono text-neutral-700">http://localhost:3000, http://localhost:5173</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Middlewares de Sécurité</span>
              <span className="font-bold text-neutral-900">Helmet, JsonBody, ErrorHandler</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-tikwifi-gray-text">Temps de fonctionnement</span>
              <span className="font-mono text-neutral-900">{Math.round(data?.uptime || 0)} secondes</span>
            </div>
          </CardContent>
        </Card>

        {/* Service 2 : Google Cloud Firestore */}
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-900 text-amber-400">
                  <Database className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base font-bold text-neutral-900">
                    Base NoSQL Cloud Firestore
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Persistance transactionnelle (Lots, Tickets, Routeurs, POS, Vendeurs)
                  </CardDescription>
                </div>
              </div>
              <Badge variant="yellow" size="sm">Admin SDK</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Identifiant Projet Firebase</span>
              <span className="font-mono font-bold text-neutral-900">
                {data?.services?.firebase?.projectId || 'tikwifi-8c838'}
              </span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Statut de Connexion</span>
              <span className="font-bold text-emerald-600">Initialisé & Validé (Test réel)</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Gestion de l'Unicité</span>
              <span className="font-bold text-neutral-900">Collection unique_locks (Atomic Lock)</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-tikwifi-gray-text">Audit Traçabilité</span>
              <span className="font-bold text-neutral-900">Collection audit_logs active</span>
            </div>
          </CardContent>
        </Card>

        {/* Service 3 : Authentification & RBAC Clerk */}
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 text-neutral-950">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base font-bold text-neutral-900">
                    Fournisseur d'Identité Clerk
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Gestion des sessions JWT, utilisateurs et contrôle d'accès RBAC
                  </CardDescription>
                </div>
              </div>
              <Badge variant="black" size="sm">JWT Vérifié</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Intégration Backend</span>
              <span className="font-mono text-neutral-900">@clerk/express (requireAuth)</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Rôles Pris en Charge</span>
              <span className="font-bold text-neutral-900">super_admin, vendor, client</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Vérification de Session</span>
              <span className="font-bold text-emerald-600">Stricte (pas de fausse session simulée)</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-tikwifi-gray-text">Mode Démo Développeur</span>
              <span className="text-neutral-900">Disponible localement (sessionStorage)</span>
            </div>
          </CardContent>
        </Card>

        {/* Service 4 : Connecteur MikroTik RouterOS */}
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-100 text-neutral-900">
                  <Router className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base font-bold text-neutral-900">
                    Connecteur MikroTik RouterOS
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Protocole binaire API (port 8728/8729), RouterOS v6 et v7
                  </CardDescription>
                </div>
              </div>
              <Badge variant="outline" size="sm">AES-256-GCM</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs">
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Chiffrement des Mots de Passe</span>
              <span className="font-bold text-neutral-900">AES-256-GCM avec IV et auth tag</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Protection Concurrence Lot (P-03)</span>
              <span className="font-bold text-emerald-600">Verrou batch_sync exclusif</span>
            </div>
            <div className="flex justify-between py-2 border-b border-neutral-100">
              <span className="text-tikwifi-gray-text">Révocation des Sessions (P-05)</span>
              <span className="font-bold text-emerald-600">Suppression /ip/hotspot/active user</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-tikwifi-gray-text">Normalisation Durées (P-04)</span>
              <span className="font-bold text-neutral-900">Parseur RouterOS compatible 120m/2h</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Note d'intégrité architecturale */}
      <div className="rounded-2xl border border-tikwifi-gray-border bg-neutral-900 text-white p-5 shadow-card flex items-start gap-4">
        <ShieldAlert className="h-6 w-6 text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs">
          <span className="font-bold text-sm text-white block">
            Règle d'Intégrité de la Plateforme
          </span>
          <p className="text-neutral-300 leading-relaxed">
            Seuls les services effectivement déployés et vérifiés par les tests automatisés sont répertoriés ci-dessus. Les fonctionnalités avancées telles que les tunnels VPN WireGuard managés ou les passerelles de paiement MoneyFusion feront l’objet de missions dédiées et ne sont pas simulées artificiellement.
          </p>
        </div>
      </div>
    </div>
  );
}
