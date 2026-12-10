import React from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { ShieldCheck, Lock, KeyRound, CheckCircle2, Layers } from 'lucide-react';

export function SecurityAuditsPage(): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Sécurité, Cryptographie & Audit"
        description="Garanties de protection des données, chiffrement des secrets et traçabilité des opérations"
        breadcrumbs={[
          { label: 'Accueil', href: '/super-admin/dashboard' },
          { label: 'Plateforme' },
          { label: 'Sécurité & Audit' },
        ]}
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Règle 1 : Chiffrement des identifiants routeurs */}
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-900">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-neutral-900">
                  Chiffrement AES-256-GCM des Secrets
                </CardTitle>
                <CardDescription className="text-xs">
                  Protection des identifiants API MikroTik au repos
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <p className="leading-relaxed">
              Les mots de passe d'administration des routeurs RouterOS ne sont jamais enregistrés en clair dans la base Firestore. Ils sont chiffrés avec l'algorithme militaire <strong>AES-256-GCM</strong> avec vecteur d'initialisation (IV) unique et tag d'authentification.
            </p>
            <div className="rounded-xl bg-neutral-50 p-3 border border-neutral-200/80 space-y-1 font-mono text-[11px]">
              <div className="flex justify-between">
                <span>Algorithme :</span>
                <span className="font-bold text-neutral-900">AES-256-GCM</span>
              </div>
              <div className="flex justify-between">
                <span>Exposition DTO :</span>
                <span className="font-bold text-emerald-600">Exclusion stricte (password: undefined)</span>
              </div>
              <div className="flex justify-between">
                <span>Journal d'audit :</span>
                <span className="font-bold text-emerald-600">Secrets masqués</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Règle 2 : Contrôle d'accès RBAC Strict */}
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-navy text-[#FFC247]">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-neutral-900">
                  Contrôle d'Accès Côté Serveur (RBAC)
                </CardTitle>
                <CardDescription className="text-xs">
                  Vérification stricte par middleware Express
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <p className="leading-relaxed">
              Les permissions ne reposent pas sur de simples masquages d'interface. Le middleware backend <code>requireRole(['super_admin', 'vendor'])</code> rejette systématiquement les requêtes non autorisées avec un code <strong>403 Forbidden</strong>.
            </p>
            <div className="rounded-xl bg-neutral-50 p-3 border border-neutral-200/80 space-y-1 font-mono text-[11px]">
              <div className="flex justify-between">
                <span>Super Admin :</span>
                <span className="font-bold text-neutral-900">Accès total plate-forme & infra</span>
              </div>
              <div className="flex justify-between">
                <span>Vendeur :</span>
                <span className="font-bold text-neutral-900">Isolation par point de vente</span>
              </div>
              <div className="flex justify-between">
                <span>Contrôle JWT :</span>
                <span className="font-bold text-emerald-600">Signature vérifiée par Clerk</span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Règle 3 : Traçabilité & Audit Logs */}
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-900">
                <Layers className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-neutral-900">
                  Traçabilité Immuable des Opérations
                </CardTitle>
                <CardDescription className="text-xs">
                  Journal d'audit dans la collection audit_logs
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <p className="leading-relaxed">
              Toutes les actions sensibles (création de lot, attribution vendeur, synchronisation MikroTik, retour d'invendus, réconciliation financière) sont enregistrées dans un journal d'audit immuable avec identifiant de l'auteur, rôle et horodatage.
            </p>
            <div className="flex items-center gap-2 pt-1 text-emerald-700 font-bold">
              <CheckCircle2 className="h-4 w-4" />
              <span>Conforme aux exigences d'intégrité financière (Missions 04.4 et 04.5)</span>
            </div>
          </CardContent>
        </Card>

        {/* Règle 4 : Verrouillage Atomique contre les Concurrences */}
        <Card className="rounded-2xl border-tikwifi-gray-border shadow-card">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FFF4EB] text-[#171717]">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-neutral-900">
                  Verrous Atomiques d'Exclusivité (P-03)
                </CardTitle>
                <CardDescription className="text-xs">
                  Prévention des doublons MikroTik en environnement multi-requêtes
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 pt-0 text-xs text-neutral-700">
            <p className="leading-relaxed">
              La synchronisation d'un lot vers RouterOS utilise un verrou exclusif <code>batch_sync_&#123;batchId&#125;</code> dans Firestore. Deux requêtes simultanées ne peuvent jamais provoquer de doublons d'utilisateurs ou corrompre les compteurs de tentatives.
            </p>
            <div className="flex items-center gap-2 pt-1 text-emerald-700 font-bold">
              <CheckCircle2 className="h-4 w-4" />
              <span>Testé et validé par la suite de tests mikrotik-sync-concurrency-04-6f1.test.ts</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
