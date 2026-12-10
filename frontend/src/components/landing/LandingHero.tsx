import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Router,
  CreditCard,
  Globe,
  Layers,
  Ticket,
  ShieldCheck,
  Check,
  Wifi,
  MapPin,
  Clock,
  Server,
  Sliders,
} from 'lucide-react';
import {
  PublicPlanDto,
  PublicZoneDto,
  formatPlanDuration,
  formatPriceXOF,
  formatDataLimit,
} from '@/services/publicBuyService';
import { LANDING_BRAND } from '@/config/landingConfig';
import { cn } from '@/lib/utils';

type HeroPreviewMode = 'orchestration' | 'checkout' | 'portal';

export interface LandingHeroProps {
  isSignedIn: boolean;
  dashboardPath: string;
  plans: PublicPlanDto[];
  zones: PublicZoneDto[];
  plansLoading: boolean;
  onNavigateSection: (sectionId: string) => void;
}

const PREVIEW_TABS: Array<{
  id: HeroPreviewMode;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'orchestration', label: 'Orchestration MikroTik', shortLabel: 'MikroTik', icon: Router },
  { id: 'checkout', label: 'Vente Mobile Money', shortLabel: 'Mobile Money', icon: CreditCard },
  { id: 'portal', label: 'Portail Captif', shortLabel: 'Portail', icon: Globe },
];

export function LandingHero({
  isSignedIn,
  dashboardPath,
  plans,
  zones,
  plansLoading,
  onNavigateSection,
}: LandingHeroProps): React.JSX.Element {
  const [previewMode, setPreviewMode] = useState<HeroPreviewMode>('orchestration');

  const featuredPlan =
    plans.length > 0
      ? [...plans].sort((a, b) => a.priceAmountXOF - b.priceAmountXOF)[0]
      : null;

  return (
    <section id="top" className="relative overflow-hidden bg-[#08090A] pt-14 pb-16 sm:pt-20 sm:pb-20 lg:pt-24 lg:pb-24">
      {/* Trame architecturale discrète + halo zénithal maîtrisé */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 landing-grid-bg opacity-80"
        style={{
          maskImage: 'radial-gradient(ellipse 78% 58% at 50% 0%, black 18%, transparent 100%)',
          WebkitMaskImage: 'radial-gradient(ellipse 78% 58% at 50% 0%, black 18%, transparent 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[920px] h-[420px]"
        style={{
          background:
            'radial-gradient(ellipse 58% 52% at 50% 0%, rgba(232, 106, 28, 0.13) 0%, rgba(245, 184, 65, 0.04) 44%, transparent 76%)',
        }}
      />

      <div className="relative max-w-[1200px] mx-auto px-5 sm:px-8">
        {/* Bloc éditorial Hero — précision typographique façon Linear */}
        <div className="max-w-[880px] space-y-6">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono uppercase tracking-[0.13em] text-[#9CA3AF]">
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              <span className="h-1.5 w-1.5 rounded-full bg-[#E86A1C]" />
              <span>{LANDING_BRAND.shortDescriptor}</span>
            </span>
            <span className="text-white/20" aria-hidden="true">/</span>
            <span className="text-[#C8CCD4] whitespace-nowrap">RouterOS 6 &amp; 7</span>
          </div>

          <h1 className="font-display font-semibold text-[38px] sm:text-[54px] lg:text-[66px] tracking-[-0.042em] leading-[1.03] text-[#F7F8F8]">
            Automatisez la gestion et la vente{' '}
            <span className="text-[#969DA9]">de vos accès Wi-Fi.</span>
          </h1>

          <p className="text-[16px] sm:text-[18px] text-[#8A8F98] leading-[1.65] max-w-[630px]">
            Connectez vos routeurs MikroTik sans déplacement, encaissez vos forfaits par Mobile
            Money et délivrez chaque ticket automatiquement — sur votre portail captif comme dans
            vos points de vente.
          </p>

          {/* CTA principal + CTA secondaire */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2">
            <Link
              to={isSignedIn ? dashboardPath : '/login'}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-[#E86A1C] hover:bg-[#F07B30] text-white font-semibold text-[14px] transition-all active:scale-[0.98]"
            >
              <span>{isSignedIn ? 'Ouvrir mon espace opérateur' : 'Accéder à la plateforme'}</span>
              <ArrowRight className="w-4 h-4" />
            </Link>

            <Link
              to="/buy"
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.11] text-[#F7F8F8] font-medium text-[14px] transition-colors"
            >
              <span>Acheter un pass Wi-Fi</span>
            </Link>
          </div>

          {/* Raccourcis discrets et utiles */}
          <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-5 gap-y-2 pt-1 text-[12.5px] text-[#8A8F98]">
            <button
              type="button"
              onClick={() => onNavigateSection('motion-showcase')}
              className="hover:text-[#F7F8F8] transition-colors cursor-pointer"
            >
              Voir l&apos;aperçu produit ↓
            </button>
            <span className="hidden sm:inline text-white/20" aria-hidden="true">•</span>
            <button
              type="button"
              onClick={() => onNavigateSection('forfaits')}
              className="hover:text-[#F7F8F8] transition-colors cursor-pointer"
            >
              Catalogue en FCFA
            </button>
            <span className="hidden sm:inline text-white/20" aria-hidden="true">•</span>
            <Link to="/points-de-vente" className="hover:text-[#F7F8F8] transition-colors">
              Points de vente physiques
            </Link>
            <span className="hidden sm:inline text-white/20" aria-hidden="true">•</span>
            <Link to="/accept-invitation" className="hover:text-[#F7F8F8] transition-colors">
              Activer une invitation vendeur
            </Link>
          </div>
        </div>

        {/* Composition visuelle produit interactive (Product-as-Hero) */}
        <div className="mt-12 sm:mt-16 relative">
          {/* Ligne spéculaire fine en bordure haute du châssis */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-px left-10 right-10 h-px bg-gradient-to-r from-transparent via-[#E86A1C]/50 to-transparent"
          />

          <div className="rounded-[20px] sm:rounded-[24px] bg-[#0D0E12] border border-white/[0.09] shadow-[0_40px_110px_-30px_rgba(0,0,0,0.92)] overflow-hidden">
            {/* Barre de fenêtre produit */}
            <div className="px-4 sm:px-5 py-3 border-b border-white/[0.07] bg-[#101116] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
                  <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
                  <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
                  <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
                </div>
                <span className="text-[11px] font-mono text-[#6E7480] truncate">
                  {LANDING_BRAND.name.toLowerCase()} /{' '}
                  <span className="text-[#C8CCD4]">
                    {previewMode === 'orchestration'
                      ? 'infrastructure / routers-sync'
                      : previewMode === 'checkout'
                        ? 'commerce / mobile-money-flow'
                        : 'hotspot / captive-portal'}
                  </span>
                </span>
              </div>

              {/* Sélecteur d'interface réel */}
              <div
                role="tablist"
                aria-label="Aperçu interactif de l'interface"
                className="inline-flex items-center p-0.5 rounded-lg bg-[#08090A] border border-white/[0.08]"
              >
                {PREVIEW_TABS.map((tab) => {
                  const Icon = tab.icon;
                  const active = previewMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setPreviewMode(tab.id)}
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-[6px] text-[11.5px] font-medium transition-all cursor-pointer',
                        active
                          ? 'bg-white/[0.10] text-white'
                          : 'text-[#7C828E] hover:text-[#D0D4DC]'
                      )}
                    >
                      <Icon className={cn('w-3.5 h-3.5', active ? 'text-[#E86A1C]' : '')} />
                      <span className="hidden sm:inline">{tab.label}</span>
                      <span className="sm:hidden">{tab.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Corps du cockpit applicatif */}
            <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[370px]">
              {/* Colonne gauche : Navigation réelle de l'application */}
              <aside className="hidden lg:flex lg:col-span-3 flex-col justify-between border-r border-white/[0.07] bg-[#0B0C10] p-4">
                <div className="space-y-4">
                  <div className="flex items-center justify-between px-2">
                    <span className="text-[10.5px] font-mono uppercase tracking-[0.12em] text-[#5C616C]">
                      Modules actifs
                    </span>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  </div>

                  <div className="space-y-0.5">
                    {[
                      { label: 'Routeurs MikroTik', icon: Router, active: previewMode === 'orchestration' },
                      { label: 'Zones & Points de vente', icon: MapPin, active: false },
                      { label: 'Forfaits Hotspot', icon: Layers, active: previewMode === 'checkout' },
                      { label: 'Ventes Mobile Money', icon: CreditCard, active: previewMode === 'checkout' },
                      { label: 'Lots & Tickets Wi-Fi', icon: Ticket, active: false },
                      { label: 'Portails Captifs', icon: Globe, active: previewMode === 'portal' },
                      { label: 'Walled Garden', icon: ShieldCheck, active: previewMode === 'portal' },
                    ].map((item) => {
                      const Icon = item.icon;
                      return (
                        <div
                          key={item.label}
                          className={cn(
                            'flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12.5px] transition-colors',
                            item.active
                              ? 'bg-white/[0.07] text-[#F7F8F8] font-medium'
                              : 'text-[#6E7480]'
                          )}
                        >
                          <Icon className={cn('w-3.5 h-3.5 shrink-0', item.active ? 'text-[#E86A1C]' : 'text-[#525763]')} />
                          <span className="truncate">{item.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-4 border-t border-white/[0.06] px-2 space-y-1">
                  <p className="text-[10.5px] font-mono text-[#6E7480]">TRANSPORT SÉCURISÉ</p>
                  <p className="text-[11.5px] text-[#C8CCD4] flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span>Relais mTLS · Sans IP publique</span>
                  </p>
                </div>
              </aside>

              {/* Colonne droite : Panneau interactif détaillé (hauteur stable desktop pour 0px layout shift) */}
              <div
                key={previewMode}
                className="lg:col-span-9 p-5 sm:p-7 lg:min-h-[456px] flex flex-col justify-between animate-tab-enter"
              >
                {previewMode === 'orchestration' && (
                  <div className="flex-1 flex flex-col justify-between gap-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.06]">
                      <div>
                        <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#E86A1C]">
                          Architecture réseau managée
                        </p>
                        <h2 className="font-display text-lg font-semibold text-[#F7F8F8] mt-0.5">
                          Synchronisation idempotente de bout en bout
                        </h2>
                      </div>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-[11px] font-mono text-[#C8CCD4] self-start sm:self-auto">
                        RouterOS v6 / v7
                      </span>
                    </div>

                    {/* Chaîne de flux réelle */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {[
                        {
                          tag: '01 · CONSOLE CLOUD',
                          title: 'Forfaits & Lots',
                          desc: 'Création des profils débit, durées et lots attribués par point de vente.',
                          accent: 'text-[#F7F8F8]',
                        },
                        {
                          tag: '02 · TUNNEL CHIFFRÉ',
                          title: 'Relais mTLS / VPN',
                          desc: 'Accès aux routeurs derrière 4G, Starlink ou CGNAT sans exposition publique.',
                          accent: 'text-[#E86A1C]',
                        },
                        {
                          tag: '03 · BORNES HOTSPOT',
                          title: 'Routeurs MikroTik',
                          desc: 'Provisionnement atomique des utilisateurs, Walled Garden et révocation.',
                          accent: 'text-[#F5B841]',
                        },
                      ].map((node) => (
                        <div
                          key={node.tag}
                          className="rounded-xl bg-white/[0.025] border border-white/[0.07] p-4 space-y-2"
                        >
                          <p className="text-[10px] font-mono tracking-[0.1em] text-[#6E7480]">
                            {node.tag}
                          </p>
                          <p className={cn('font-display text-sm font-semibold', node.accent)}>
                            {node.title}
                          </p>
                          <p className="text-xs text-[#8A8F98] leading-relaxed">{node.desc}</p>
                        </div>
                      ))}
                    </div>

                    {/* Aperçu technique RouterOS / Sync (inspiration Mikroot) */}
                    <div className="rounded-xl bg-[#08090A] border border-white/[0.07] p-4 font-mono text-[11px] sm:text-[11.5px] space-y-2 overflow-x-auto">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[#7C828E] pb-2 border-b border-white/[0.06]">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <Server className="w-3.5 h-3.5 text-[#E86A1C]" />
                          <span>journal-orchestration.log</span>
                        </span>
                        <span className="text-[10px] text-emerald-400 whitespace-nowrap">
                          SYNCHRONISATION ATOMIQUE
                        </span>
                      </div>
                      <div className="space-y-1.5 text-[#9CA3AF]">
                        <p>
                          <span className="text-[#5C616C]">router.relay</span>{' '}
                          <span className="text-emerald-400">CONNECTED</span>{' '}
                          <span className="text-[#D0D4DC]">tunnel=mtls-relay</span>{' '}
                          <span className="text-[#6E7480]">credentials=aes-256-gcm</span>
                        </p>
                        <p>
                          <span className="text-[#5C616C]">hotspot.profile</span>{' '}
                          <span className="text-[#F5B841]">SYNCED</span>{' '}
                          <span className="text-[#D0D4DC]">rate-limit &amp; session-timeout appliqués</span>
                        </p>
                        <p>
                          <span className="text-[#5C616C]">walled.garden</span>{' '}
                          <span className="text-emerald-400">VERIFIED</span>{' '}
                          <span className="text-[#D0D4DC]">règles paiement &amp; portail actives (règles tierces préservées)</span>
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {previewMode === 'checkout' && (
                  <div className="flex-1 flex flex-col justify-between gap-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.06]">
                      <div>
                        <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#E86A1C]">
                          Encaissement &amp; délivrance automatique
                        </p>
                        <h2 className="font-display text-lg font-semibold text-[#F7F8F8] mt-0.5">
                          Paiement Mobile Money → Ticket prêt sur le Hotspot
                        </h2>
                      </div>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-mono text-emerald-400 self-start sm:self-auto">
                        Idempotence serveur
                      </span>
                    </div>

                    <div className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
                      {/* Offre réelle synchronisée (ou structure neutre si aucune offre publiée) */}
                      <div className="md:col-span-7 rounded-xl bg-white/[0.025] border border-white/[0.08] p-5 flex flex-col justify-between space-y-5">
                        {plansLoading ? (
                          <div className="space-y-3 animate-pulse">
                            <div className="h-3 w-28 bg-white/10 rounded" />
                            <div className="h-6 w-44 bg-white/10 rounded" />
                            <div className="h-3 w-56 bg-white/5 rounded" />
                          </div>
                        ) : featuredPlan ? (
                          <>
                            <div className="flex items-start justify-between gap-3">
                              <div className="space-y-1">
                                <span className="text-[10.5px] font-mono uppercase tracking-[0.1em] text-[#F5B841]">
                                  Offre active du catalogue
                                </span>
                                <h3 className="font-display text-xl font-semibold text-[#F7F8F8]">
                                  {featuredPlan.name}
                                </h3>
                              </div>
                              <span className="px-3 py-1 rounded-full bg-[#E86A1C] text-white text-sm font-semibold tabular-nums">
                                {formatPriceXOF(featuredPlan.priceAmountXOF)}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 gap-3 pt-3 border-t border-white/[0.06] text-xs">
                              <div className="flex items-center gap-2 text-[#C8CCD4]">
                                <Clock className="w-3.5 h-3.5 text-[#F5B841]" />
                                <span>{formatPlanDuration(featuredPlan.durationMinutes)}</span>
                              </div>
                              <div className="flex items-center gap-2 text-[#C8CCD4]">
                                <Wifi className="w-3.5 h-3.5 text-[#E86A1C]" />
                                <span>{formatDataLimit(featuredPlan.dataLimitBytes) ?? 'Volume illimité'}</span>
                              </div>
                              {zones.length > 0 && (
                                <div className="col-span-2 flex items-center gap-2 text-[#8A8F98]">
                                  <MapPin className="w-3.5 h-3.5 text-[#6E7480]" />
                                  <span>
                                    {zones.length === 1
                                      ? `Zone active : ${zones[0].name}`
                                      : `${zones.length} zones Wi-Fi synchronisées`}
                                  </span>
                                </div>
                              )}
                            </div>
                          </>
                        ) : (
                          <div className="space-y-2.5">
                            <span className="text-[10.5px] font-mono uppercase tracking-[0.1em] text-[#F5B841]">
                              Catalogue dynamique en FCFA
                            </span>
                            <h3 className="font-display text-lg font-semibold text-[#F7F8F8]">
                              Tarifs publiés par zone Wi-Fi
                            </h3>
                            <p className="text-xs text-[#8A8F98] leading-relaxed">
                              Les forfaits configurés dans votre console apparaissent
                              automatiquement sur le portail d&apos;achat public, sans création de
                              compte client.
                            </p>
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-3 border-t border-white/[0.06] text-[11.5px] text-[#8A8F98]">
                          <span>Règlement Mobile Money vérifié</span>
                          <Link
                            to="/buy"
                            className="inline-flex items-center gap-1 text-[#F7F8F8] hover:text-[#E86A1C] font-medium transition-colors"
                          >
                            <span>Tester /buy</span>
                            <ArrowRight className="w-3 h-3" />
                          </Link>
                        </div>
                      </div>

                      {/* Aperçu reçu ticket */}
                      <div className="md:col-span-5 rounded-xl bg-[#08090A] border border-white/[0.08] p-5 flex flex-col justify-between space-y-4">
                        <div className="flex items-center justify-between">
                          <span className="text-[10.5px] font-mono uppercase tracking-[0.1em] text-[#6E7480]">
                            Délivrance finale
                          </span>
                          <span className="text-[10px] font-mono text-emerald-400">
                            PAYÉ &amp; ACTIVÉ
                          </span>
                        </div>

                        <div className="rounded-lg bg-[#111217] border border-white/[0.08] p-3.5 text-center space-y-1">
                          <span className="text-[9.5px] font-mono uppercase tracking-[0.14em] text-[#6E7480]">
                            Format Voucher ou Compte
                          </span>
                          <p className="font-mono text-base font-bold tracking-[0.22em] text-[#F5B841]">
                            ••••-••••
                          </p>
                          <p className="text-[11px] text-[#8A8F98]">
                            Reçu PNG téléchargeable hors ligne
                          </p>
                        </div>

                        <div className="space-y-1.5 text-[11.5px] text-[#9CA3AF]">
                          <div className="flex items-center gap-2">
                            <Check className="w-3.5 h-3.5 text-[#E86A1C] shrink-0" />
                            <span>Reprise de commande en cas de coupure</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Check className="w-3.5 h-3.5 text-[#E86A1C] shrink-0" />
                            <span>Aucun double débit possible</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {previewMode === 'portal' && (
                  <div className="flex-1 flex flex-col justify-between gap-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-white/[0.06]">
                      <div>
                        <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#E86A1C]">
                          Expérience portail captif intégrée
                        </p>
                        <h2 className="font-display text-lg font-semibold text-[#F7F8F8] mt-0.5">
                          Édition visuelle et déploiement direct sur MikroTik
                        </h2>
                      </div>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-[11px] font-mono text-[#C8CCD4] self-start sm:self-auto">
                        login.html · status.html
                      </span>
                    </div>

                    <div className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
                      <div className="md:col-span-7 flex">
                        <div className="w-full rounded-xl bg-[#08090A] border border-white/[0.07] p-5 flex flex-col justify-between gap-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#7C828E]">
                            <span className="inline-flex items-center gap-1.5">
                              <Sliders className="w-3.5 h-3.5 text-[#E86A1C]" />
                              <span>Configuration du portail Hotspot</span>
                            </span>
                            <span className="text-emerald-400">Sauvegarde versionnée</span>
                          </div>
                          <div className="space-y-2 text-xs">
                            {[
                              { k: 'Bouton achat en ligne', v: 'Lien direct vers /buy (Walled Garden)' },
                              { k: 'Mode de saisie', v: 'Code Voucher unique ou Identifiant + Passe' },
                              { k: 'Publication routeur', v: 'Déploiement distant avec historique de versions' },
                              { k: 'Règles tierces MikroTik', v: 'Préservées à chaque synchronisation' },
                            ].map((row) => (
                              <div
                                key={row.k}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-2 border-t border-white/[0.05]"
                              >
                                <span className="text-[#8A8F98]">{row.k}</span>
                                <span className="text-[#E5E7EB] font-medium">{row.v}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Aperçu mobile portail captif */}
                      <div className="md:col-span-5 flex items-center justify-center">
                        <div className="w-full max-w-[260px] rounded-[22px] bg-[#111217] border border-white/[0.12] p-4 space-y-3.5">
                          <div className="flex items-center justify-between text-[10px] font-mono text-[#6E7480]">
                            <span>WI-FI HOTSPOT</span>
                            <Wifi className="w-3.5 h-3.5 text-[#E86A1C]" />
                          </div>
                          <div className="space-y-1">
                            <p className="font-display text-sm font-semibold text-white">
                              Accès Internet Wi-Fi
                            </p>
                            <p className="text-[11px] text-[#8A8F98]">
                              Entrez votre code ou achetez un forfait instantané.
                            </p>
                          </div>
                          <div className="rounded-lg bg-[#08090A] border border-white/[0.09] px-3 py-2 text-[11px] font-mono text-[#6E7480]">
                            Code ticket...
                          </div>
                          <div className="space-y-1.5">
                            <div className="w-full py-2 rounded-lg bg-[#F7F8F8] text-[#08090A] text-center text-[11px] font-semibold">
                              Se connecter
                            </div>
                            <div className="w-full py-2 rounded-lg bg-[#E86A1C]/15 border border-[#E86A1C]/40 text-[#FF9B5A] text-center text-[11px] font-medium">
                              Acheter un pass Mobile Money
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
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
