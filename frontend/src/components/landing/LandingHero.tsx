import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Wifi,
  ArrowRight,
  ShieldCheck,
  Router,
  Smartphone,
  CreditCard,
  Ticket,
  Clock,
  Layers,
  MapPin,
  LayoutDashboard,
  Lock,
  CheckCircle2,
  Server,
} from 'lucide-react';
import {
  PublicPlanDto,
  PublicZoneDto,
  formatPlanDuration,
  formatPriceXOF,
  formatDataLimit,
} from '@/services/publicBuyService';
import { cn } from '@/lib/utils';

export interface LandingHeroProps {
  isSignedIn: boolean;
  dashboardPath: string;
  plans: PublicPlanDto[];
  zones: PublicZoneDto[];
  plansLoading: boolean;
  onNavigateSection: (sectionId: string) => void;
}

export function LandingHero({
  isSignedIn,
  dashboardPath,
  plans,
  zones,
  plansLoading,
  onNavigateSection,
}: LandingHeroProps): React.JSX.Element {
  const [previewTab, setPreviewTab] = useState<'client' | 'operator'>('client');

  // Sélection d'un forfait réel en aperçu (le moins cher disponible si chargé)
  const featuredPlan =
    plans.length > 0
      ? [...plans].sort((a, b) => a.priceAmountXOF - b.priceAmountXOF)[0]
      : null;

  return (
    <section
      id="top"
      className="relative overflow-hidden bg-[#0B0B0D] text-white pt-10 pb-20 sm:pt-16 sm:pb-24 lg:pt-20 lg:pb-28"
    >
      {/* Arrière-plan architectural subtil : grille fine + aura ambre maîtrisée */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(circle at 18% 20%, rgba(251, 191, 36, 0.14), transparent 45%), radial-gradient(circle at 85% 30%, rgba(16, 185, 129, 0.08), transparent 42%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.14]"
        style={{
          backgroundImage:
            'radial-gradient(rgba(255,255,255,0.28) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-center">
          {/* Colonne gauche : Message éditorial hybride & CTA */}
          <div className="lg:col-span-7 space-y-7">
            {/* Eyebrow badge */}
            <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/[0.06] border border-white/10 text-xs font-medium text-neutral-200">
              <span className="flex h-2 w-2 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-tikwifi-yellow opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-tikwifi-yellow" />
              </span>
              <span>Plateforme Wi-Fi Hotspot • Vente en ligne & Pilotage MikroTik</span>
            </div>

            {/* Titre principal */}
            <div className="space-y-4">
              <h1 className="font-display font-extrabold text-4xl sm:text-5xl lg:text-[56px] tracking-tight leading-[1.06] text-white">
                Connectez vos clients.{' '}
                <span className="text-tikwifi-yellow">Pilotez vos Wi-Fi Zones</span>{' '}
                sans vous déplacer.
              </h1>

              <p className="text-base sm:text-lg text-neutral-300/90 leading-relaxed max-w-2xl">
                TikWiFi réunit en une seule plateforme l&apos;achat instantané de pass Wi-Fi par paiement
                mobile et la gestion complète de votre réseau MikroTik — tickets à distance, lots
                vendeurs, portails captifs et comptabilité vérifiée.
              </p>
            </div>

            {/* Double CTA clair (Grand Public + Espace Pro) */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5 pt-1">
              <Link
                to="/buy"
                className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-2xl bg-tikwifi-yellow hover:bg-amber-400 text-tikwifi-black font-bold text-sm sm:text-base shadow-[0_8px_30px_rgba(251,191,36,0.28)] transition-all active:scale-[0.98]"
              >
                <Wifi className="w-4 h-4 stroke-[2.5]" />
                <span>Acheter un pass Wi-Fi</span>
                <ArrowRight className="w-4 h-4" />
              </Link>

              <Link
                to={isSignedIn ? dashboardPath : '/login'}
                className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-white border border-white/15 font-semibold text-sm sm:text-base transition-all active:scale-[0.98]"
              >
                <LayoutDashboard className="w-4 h-4 text-tikwifi-yellow" />
                <span>{isSignedIn ? 'Ouvrir mon tableau de bord' : 'Accéder à l’espace Pro'}</span>
              </Link>
            </div>

            {/* Liens rapides contextuels */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-neutral-400 pt-1">
              <button
                type="button"
                onClick={() => onNavigateSection('forfaits')}
                className="inline-flex items-center gap-1.5 text-neutral-300 hover:text-tikwifi-yellow transition-colors font-medium cursor-pointer"
              >
                <span>Voir les forfaits en FCFA</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <Link
                to="/points-de-vente"
                className="inline-flex items-center gap-1.5 text-neutral-400 hover:text-white transition-colors"
              >
                <MapPin className="w-3.5 h-3.5 text-neutral-500" />
                <span>Points de vente & assistance locale</span>
              </Link>
              <Link
                to="/accept-invitation"
                className="inline-flex items-center gap-1.5 text-neutral-400 hover:text-white transition-colors"
              >
                <Ticket className="w-3.5 h-3.5 text-neutral-500" />
                <span>Activer une invitation vendeur</span>
              </Link>
            </div>

            {/* Bandeau factuel des piliers techniques (aucune statistique fictive) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-white/10">
              {[
                { icon: Router, label: 'RouterOS 6 & 7', sub: 'Compatibilité MikroTik' },
                { icon: Smartphone, label: 'Mobile-First', sub: 'Sans compte client' },
                { icon: ShieldCheck, label: 'Vérifié Serveur', sub: 'Anti-double débit' },
                { icon: Lock, label: '4 Espaces RBAC', sub: 'Isolation stricte' },
              ].map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <div
                    key={pillar.label}
                    className="rounded-xl bg-white/[0.03] border border-white/[0.07] px-3 py-2.5"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                      <Icon className="w-3.5 h-3.5 text-tikwifi-yellow shrink-0" />
                      <span className="truncate">{pillar.label}</span>
                    </div>
                    <p className="text-[11px] text-neutral-400 mt-0.5 truncate">{pillar.sub}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Colonne droite : Carte interactive hybride (Client Wi-Fi / Opérateur MikroTik) */}
          <div className="lg:col-span-5">
            <div className="relative rounded-3xl bg-gradient-to-b from-white/[0.09] to-white/[0.03] p-[1px] shadow-[0_24px_80px_rgba(0,0,0,0.6)]">
              <div className="rounded-[23px] bg-[#131317] p-5 sm:p-6 space-y-5">
                {/* Sélecteur d'aperçu */}
                <div className="flex items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label="Aperçu des parcours TikWiFi"
                    className="inline-flex p-1 rounded-xl bg-black/50 border border-white/10 w-full"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={previewTab === 'client'}
                      onClick={() => setPreviewTab('client')}
                      className={cn(
                        'flex-1 px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5',
                        previewTab === 'client'
                          ? 'bg-tikwifi-yellow text-tikwifi-black shadow-sm'
                          : 'text-neutral-400 hover:text-white'
                      )}
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>Parcours Client</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={previewTab === 'operator'}
                      onClick={() => setPreviewTab('operator')}
                      className={cn(
                        'flex-1 px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5',
                        previewTab === 'operator'
                          ? 'bg-tikwifi-yellow text-tikwifi-black shadow-sm'
                          : 'text-neutral-400 hover:text-white'
                      )}
                    >
                      <Router className="w-3.5 h-3.5" />
                      <span>Console Opérateur</span>
                    </button>
                  </div>
                </div>

                {previewTab === 'client' ? (
                  <div className="space-y-4">
                    {/* En-tête aperçu Client */}
                    <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/10">
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-tikwifi-yellow">
                          Achat direct en ligne
                        </span>
                        <h2 className="text-base font-bold text-white mt-0.5">
                          Pass Wi-Fi activé automatiquement
                        </h2>
                      </div>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        Temps réel
                      </span>
                    </div>

                    {/* Aperçu d'un forfait réel si disponible */}
                    {plansLoading ? (
                      <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 animate-pulse space-y-2.5">
                        <div className="flex justify-between">
                          <div className="h-4 w-28 bg-white/10 rounded" />
                          <div className="h-5 w-20 bg-tikwifi-yellow/20 rounded-lg" />
                        </div>
                        <div className="h-3 w-44 bg-white/10 rounded" />
                      </div>
                    ) : featuredPlan ? (
                      <div className="rounded-2xl bg-gradient-to-br from-tikwifi-yellow/15 via-white/[0.04] to-transparent border border-tikwifi-yellow/30 p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-tikwifi-yellow">
                              Offre disponible en direct
                            </span>
                            <p className="text-base font-bold text-white truncate mt-0.5">
                              {featuredPlan.name}
                            </p>
                          </div>
                          <span className="shrink-0 px-2.5 py-1 rounded-xl bg-tikwifi-yellow text-tikwifi-black text-sm font-black">
                            {formatPriceXOF(featuredPlan.priceAmountXOF)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-xs text-neutral-300">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-tikwifi-yellow" />
                            {formatPlanDuration(featuredPlan.durationMinutes)}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                            {formatDataLimit(featuredPlan.dataLimitBytes) ?? 'Volume illimité'}
                          </span>
                          {zones.length > 0 && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-neutral-400" />
                              {zones.length === 1
                                ? zones[0].name
                                : `${zones.length} zones actives`}
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-4 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-white">
                          <Wifi className="w-4 h-4 text-tikwifi-yellow" />
                          <span>Catalogue synchronisé en temps réel</span>
                        </div>
                        <p className="text-xs text-neutral-400 leading-relaxed">
                          Les forfaits ouverts à la vente en ligne s&apos;affichent automatiquement
                          selon votre zone Wi-Fi, avec tarification en FCFA.
                        </p>
                      </div>
                    )}

                    {/* Étapes visuelles du flux client */}
                    <div className="space-y-2.5">
                      {[
                        {
                          step: '01',
                          icon: Layers,
                          title: 'Sélection de la zone & du forfait',
                          desc: 'Sans création de compte obligatoire',
                        },
                        {
                          step: '02',
                          icon: CreditCard,
                          title: 'Paiement mobile sécurisé',
                          desc: 'Confirmation cryptographique côté serveur',
                        },
                        {
                          step: '03',
                          icon: Ticket,
                          title: 'Ticket créé & prêt sur le Hotspot',
                          desc: 'Code délivré une seule fois après synchro MikroTik',
                        },
                      ].map((item) => {
                        const Icon = item.icon;
                        return (
                          <div
                            key={item.step}
                            className="flex items-center gap-3 rounded-xl bg-white/[0.03] border border-white/[0.07] px-3.5 py-2.5"
                          >
                            <div className="w-8 h-8 rounded-lg bg-white/[0.07] text-tikwifi-yellow flex items-center justify-center shrink-0">
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-white">{item.title}</p>
                              <p className="text-[11px] text-neutral-400">{item.desc}</p>
                            </div>
                            <span className="text-[10px] font-mono font-bold text-neutral-500">
                              {item.step}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    <Link
                      to="/buy"
                      className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-white text-tikwifi-black hover:bg-neutral-100 font-bold text-xs transition-colors"
                    >
                      <span>Ouvrir le catalogue public</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* En-tête aperçu Opérateur */}
                    <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/10">
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-tikwifi-yellow">
                          Architecture Réseau & Gestion
                        </span>
                        <h2 className="text-base font-bold text-white mt-0.5">
                          Zéro déplacement sur vos routeurs
                        </h2>
                      </div>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-tikwifi-yellow/15 text-tikwifi-yellow border border-tikwifi-yellow/25 shrink-0">
                        MikroTik
                      </span>
                    </div>

                    {/* Schéma propre du pipeline backend -> routeur */}
                    <div className="rounded-2xl bg-black/40 border border-white/10 p-4 space-y-3">
                      <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400">
                        <span>PIPELINE DE PROVISIONNEMENT</span>
                        <span className="text-emerald-400">IDEMPOTENT</span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-xl bg-white/[0.05] border border-white/10 p-2.5">
                          <LayoutDashboard className="w-4 h-4 text-tikwifi-yellow mx-auto mb-1.5" />
                          <p className="text-[11px] font-bold text-white">Dashboard</p>
                          <p className="text-[10px] text-neutral-400">Lots & Forfaits</p>
                        </div>
                        <div className="rounded-xl bg-tikwifi-yellow/10 border border-tikwifi-yellow/30 p-2.5">
                          <Server className="w-4 h-4 text-tikwifi-yellow mx-auto mb-1.5" />
                          <p className="text-[11px] font-bold text-white">Tunnel VPN</p>
                          <p className="text-[10px] text-amber-200/80">Gateway / WG</p>
                        </div>
                        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-2.5">
                          <Router className="w-4 h-4 text-emerald-400 mx-auto mb-1.5" />
                          <p className="text-[11px] font-bold text-white">MikroTik</p>
                          <p className="text-[10px] text-emerald-200/80">ROS v6 & v7</p>
                        </div>
                      </div>
                    </div>

                    {/* Liste des capacités clés */}
                    <div className="space-y-2">
                      {[
                        'Génération & révocation à distance des tickets Hotspot',
                        'Éditeur visuel & publication directe des portails captifs',
                        'Suivi des lots vendeurs, encaissements & commissions',
                        'Chiffrement AES-256-GCM des identifiants routeurs',
                      ].map((capability) => (
                        <div
                          key={capability}
                          className="flex items-start gap-2.5 text-xs text-neutral-200"
                        >
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                          <span>{capability}</span>
                        </div>
                      ))}
                    </div>

                    <Link
                      to={isSignedIn ? dashboardPath : '/login'}
                      className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-tikwifi-yellow text-tikwifi-black hover:bg-amber-400 font-bold text-xs transition-colors"
                    >
                      <span>{isSignedIn ? 'Ouvrir mon espace' : 'Se connecter à l’espace Pro'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

