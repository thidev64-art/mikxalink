import React from 'react';
import {
  ShieldCheck,
  Lock,
  Server,
  KeyRound,
  LayoutDashboard,
  Store,
  Smartphone,
  Sliders,
  CheckCircle2,
} from 'lucide-react';

const WORKSPACES = [
  {
    role: 'Super Admin',
    tag: 'Propriétaire & Infrastructure',
    icon: Sliders,
    description:
      'Contrôle complet : routeurs MikroTik, WireGuard, audits de sécurité, journaux système, incidents et gouvernance globale.',
  },
  {
    role: 'Admin Opérateur',
    tag: 'Exploitation Commerciale',
    icon: LayoutDashboard,
    description:
      'Gestion des zones Wi-Fi, forfaits, points de vente, vendeurs, génération de lots, encaissements, réconciliation et portails captifs.',
  },
  {
    role: 'Vendeur Partenaire',
    tag: 'Cloisonnement Strict',
    icon: Store,
    description:
      'Accès mobile-first limité exclusivement à ses propres lots, son stock de tickets, ses déclarations d’écarts et ses commissions.',
  },
  {
    role: 'Client & Portail Captif',
    tag: 'Sans Compte Requis',
    icon: Smartphone,
    description:
      'Parcours d’achat rapide en FCFA, livraison sécurisée du code ticket par jeton éphémère et connexion directe au Hotspot.',
  },
];

const SECURITY_PILLARS = [
  {
    title: 'Contrôle des droits exclusivement côté serveur',
    description:
      'Chaque requête API est vérifiée via jeton Clerk et contrôle RBAC strict. Aucun rôle privilégié n’est accordé sans email vérifié.',
  },
  {
    title: 'Identifiants routeurs chiffrés (AES-256-GCM)',
    description:
      'Les mots de passe MikroTik ne transitent jamais vers le navigateur et restent protégés côté serveur.',
  },
  {
    title: 'Transactions atomiques & idempotence financière',
    description:
      'Encaissements, webhooks de paiement, livraisons de tickets et remboursements sont verrouillés contre tout double traitement.',
  },
  {
    title: 'Traçabilité complète des opérations sensibles',
    description:
      'Chaque génération, synchronisation, retour d’invendus ou validation d’écart conserve l’acteur, la date et le résultat vérifié.',
  },
];

export function LandingSecuritySection(): React.JSX.Element {
  return (
    <section
      id="securite"
      className="relative overflow-hidden bg-[#0E0E11] text-white py-20 sm:py-24"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(circle at 80% 15%, rgba(251, 191, 36, 0.10), transparent 40%)',
        }}
      />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-14">
        {/* En-tête */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
              <ShieldCheck className="w-3.5 h-3.5" />
              Sécurité & Cloisonnement Natif
            </span>
            <h2 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-white">
              Quatre espaces étanches, une architecture pensée pour la production
            </h2>
            <p className="text-sm sm:text-base text-neutral-400 leading-relaxed">
              TikWiFi protège simultanément vos équipements réseau, vos recettes financières et les
              données de vos vendeurs comme de vos clients.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono text-neutral-400 bg-white/[0.04] border border-white/10 rounded-xl px-4 py-2.5 self-start lg:self-auto">
            <Lock className="w-4 h-4 text-tikwifi-yellow shrink-0" />
            <span>Zero-Trust Routeur • RBAC Serveur • Firestore Atomique</span>
          </div>
        </div>

        {/* Contenu principal : 4 Espaces (gauche) + Piliers sécurité (droite) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Grille des 4 espaces */}
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {WORKSPACES.map((space) => {
              const Icon = space.icon;
              return (
                <div
                  key={space.role}
                  className="rounded-2xl bg-white/[0.04] border border-white/[0.09] hover:border-tikwifi-yellow/40 p-5 sm:p-6 transition-colors space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-10 h-10 rounded-xl bg-tikwifi-yellow/15 text-tikwifi-yellow border border-tikwifi-yellow/25 flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 bg-white/[0.05] px-2.5 py-1 rounded-full">
                      {space.tag}
                    </span>
                  </div>
                  <h3 className="font-display text-base font-extrabold text-white">{space.role}</h3>
                  <p className="text-xs sm:text-sm text-neutral-400 leading-relaxed">
                    {space.description}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Panneau Piliers Sécurité */}
          <div className="lg:col-span-5 rounded-3xl bg-gradient-to-b from-white/[0.07] to-white/[0.03] border border-white/10 p-6 sm:p-7 space-y-5">
            <div className="flex items-center gap-3 pb-4 border-b border-white/10">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display text-base font-extrabold text-white">
                  Garanties techniques vérifiées
                </h3>
                <p className="text-xs text-neutral-400">
                  Appliquées sur l&apos;ensemble de l&apos;API REST `/api/v1`
                </p>
              </div>
            </div>

            <div className="space-y-4">
              {SECURITY_PILLARS.map((pillar) => (
                <div key={pillar.title} className="flex items-start gap-3">
                  <CheckCircle2 className="w-4 h-4 text-tikwifi-yellow shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="text-sm font-bold text-white">{pillar.title}</p>
                    <p className="text-xs text-neutral-400 leading-relaxed">{pillar.description}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-white/10 flex items-center gap-2 text-xs text-neutral-300">
              <Server className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Aucune donnée fictive ni repli silencieux en mémoire en production.</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

