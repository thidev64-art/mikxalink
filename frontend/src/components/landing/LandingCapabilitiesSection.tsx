import React, { useState } from 'react';
import {
  Globe,
  Store,
  ShieldCheck,
  Lock,
  Layers,
  Router,
  Check,
  FileCode,
} from 'lucide-react';
import { useRevealOnScroll } from '@/hooks/useRevealOnScroll';
import { cn } from '@/lib/utils';

type DistributionChannel = 'online' | 'vendors';

/**
 * SECTION 6 — FONCTIONNALITÉS ET AVANTAGES
 * Compositions variées sans grille répétitive :
 *  1. Sélecteur interactif 2 colonnes (Vente en ligne vs Réseau de vendeurs)
 *  2. Composition inversée (Aperçu éditeur portail captif à gauche, éditorial à droite)
 *  3. Matrice ouverte de 4 piliers techniques séparés par filets 1px
 */
export function LandingCapabilitiesSection(): React.JSX.Element {
  const [channel, setChannel] = useState<DistributionChannel>('online');
  const { ref, isVisible } = useRevealOnScroll<HTMLElement>({ threshold: 0.06 });

  return (
    <section
      id="plateforme"
      ref={ref}
      className="relative bg-[#08090A] py-20 sm:py-28 border-t border-white/[0.06]"
    >
      <div
        className={cn(
          'max-w-[1200px] mx-auto px-5 sm:px-8 space-y-20 sm:space-y-28 landing-reveal',
          isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'
        )}
      >
        {/* ------------------------------------------------------------------
            COMPOSITION 1 : Grand chapitre éditorial + démonstration interactive 2 colonnes
           ------------------------------------------------------------------ */}
        <div className="space-y-10">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#E86A1C]">
                03 — Fonctionnalités &amp; Avantages
              </p>
              <h2 className="font-display font-semibold text-3xl sm:text-4xl lg:text-[44px] tracking-[-0.036em] leading-[1.08] text-[#F7F8F8]">
                Deux canaux de vente étanches,{' '}
                <span className="text-[#8A8F98]">une maîtrise financière totale.</span>
              </h2>
            </div>

            {/* Détail interactif : bascule entre les deux canaux */}
            <div
              role="tablist"
              aria-label="Canaux de commercialisation"
              className="inline-flex p-1 rounded-full bg-[#111217] border border-white/[0.09] self-start lg:self-auto"
            >
              <button
                type="button"
                role="tab"
                aria-selected={channel === 'online'}
                onClick={() => setChannel('online')}
                className={cn(
                  'inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition-all cursor-pointer',
                  channel === 'online'
                    ? 'bg-[#F7F8F8] text-[#08090A]'
                    : 'text-[#8A8F98] hover:text-white'
                )}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Achat en ligne</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={channel === 'vendors'}
                onClick={() => setChannel('vendors')}
                className={cn(
                  'inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition-all cursor-pointer',
                  channel === 'vendors'
                    ? 'bg-[#F7F8F8] text-[#08090A]'
                    : 'text-[#8A8F98] hover:text-white'
                )}
              >
                <Store className="w-3.5 h-3.5" />
                <span>Vendeurs physiques</span>
              </button>
            </div>
          </div>

          <div
            key={channel}
            className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center animate-tab-enter"
          >
            <div className="lg:col-span-5 space-y-5">
              <h3 className="font-display text-2xl font-semibold tracking-[-0.025em] text-[#F7F8F8]">
                {channel === 'online'
                  ? 'Vente autonome 24h/24 directement derrière votre portail captif.'
                  : 'Distribution structurée par lots sans mélange de stocks ni crédit flou.'}
              </h3>
              <p className="text-sm sm:text-[15px] text-[#8A8F98] leading-relaxed">
                {channel === 'online'
                  ? "Le parcours d'achat public est pensé pour fonctionner avec un Walled Garden maîtrisé : vos utilisateurs règlent par Mobile Money même sans accès Internet préalable et reçoivent leur code dès la confirmation serveur."
                  : "Attribuez des lots ciblés à chaque point de vente, imprimez vos planches de tickets et suivez les utilisations réelles sur le Hotspot. Les invendus retournés sont révoqués en priorité sur le routeur."}
              </p>

              <ul className="space-y-2.5 pt-2">
                {(channel === 'online'
                  ? [
                      'Parcours mobile-first sans création de compte client',
                      'Synchronisation Walled Garden sans altérer les règles tierces',
                      'Reprise automatique de commande en cas de fermeture d’onglet',
                    ]
                  : [
                      'Activation vendeur par lien ou jeton d’invitation sécurisé',
                      'Traçabilité immuable de chaque coupon par point de vente',
                      'Réconciliation claire des encaissements, écarts et commissions',
                    ]
                ).map((point) => (
                  <li key={point} className="flex items-start gap-2.5 text-[13px] text-[#C8CCD4]">
                    <Check className="w-4 h-4 text-[#E86A1C] shrink-0 mt-0.5" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Panneau d'interface fonctionnelle correspondant au canal */}
            <div className="lg:col-span-7">
              <div className="landing-hairline-card rounded-[22px] p-5 sm:p-7 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
                  <span className="font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.11em] text-[#8A8F98]">
                    {channel === 'online'
                      ? 'Pipeline · Canal en ligne (/buy)'
                      : 'Pipeline · Canal points de vente'}
                  </span>
                  <span className="font-mono text-[10px] sm:text-[10.5px] text-[#F5B841] whitespace-nowrap">
                    {channel === 'online' ? 'WALLED GARDEN PRÊT' : 'CLOISONNEMENT VENDEUR'}
                  </span>
                </div>

                {channel === 'online' ? (
                  <div className="space-y-3">
                    {[
                      {
                        k: 'Catalogue public filtré par zone',
                        v: 'Tarifs FCFA lus en direct depuis la console',
                        tag: 'GET /public/plans',
                      },
                      {
                        k: 'Règlement Mobile Money idempotent',
                        v: 'Vérification serveur avant création Hotspot',
                        tag: 'ANTI-DOUBLON',
                      },
                      {
                        k: 'Livraison & sauvegarde locale du ticket',
                        v: 'Reçu PNG généré hors ligne sans CDN externe',
                        tag: 'REÇU OFFICIEL',
                      },
                    ].map((row) => (
                      <div
                        key={row.k}
                        className="rounded-xl bg-[#0B0C10] border border-white/[0.07] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div>
                          <p className="text-xs sm:text-[13px] font-semibold text-[#F7F8F8]">{row.k}</p>
                          <p className="text-[11.5px] text-[#7C828E] mt-0.5">{row.v}</p>
                        </div>
                        <span className="self-start sm:self-center shrink-0 font-mono text-[10px] px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-[#C8CCD4]">
                          {row.tag}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {[
                      {
                        k: 'Génération de lot à distance',
                        v: 'Création sur MikroTik + planche d’impression découpable',
                        tag: 'LOT PHYSIQUE',
                      },
                      {
                        k: 'Suivi naturel des stocks vendeur',
                        v: 'Détection automatique à la première connexion Wi-Fi',
                        tag: 'SYNC HOTSPOT',
                      },
                      {
                        k: 'Retours d’invendus & réconciliation',
                        v: 'Révocation routeur + calcul exact des commissions dues',
                        tag: 'ZÉRO DOUBLE COMPTAGE',
                      },
                    ].map((row) => (
                      <div
                        key={row.k}
                        className="rounded-xl bg-[#0B0C10] border border-white/[0.07] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div>
                          <p className="text-xs sm:text-[13px] font-semibold text-[#F7F8F8]">{row.k}</p>
                          <p className="text-[11.5px] text-[#7C828E] mt-0.5">{row.v}</p>
                        </div>
                        <span className="self-start sm:self-center shrink-0 font-mono text-[10px] px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-[#F5B841]">
                          {row.tag}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ------------------------------------------------------------------
            COMPOSITION 2 : Split inversé — Aperçu éditeur de portail captif à gauche
           ------------------------------------------------------------------ */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center pt-10 border-t border-white/[0.06]">
          {/* Illustration fonctionnelle d'interface à gauche */}
          <div className="lg:col-span-7 order-2 lg:order-1">
            <div className="landing-hairline-card rounded-[22px] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.07] bg-[#101116] flex items-center justify-between text-[11px] font-mono text-[#7C828E]">
                <span className="inline-flex items-center gap-2">
                  <FileCode className="w-3.5 h-3.5 text-[#E86A1C]" />
                  <span>Éditeur de Portail Captif Hotspot</span>
                </span>
                <span className="text-emerald-400">Sauvegarde versionnée</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07]">
                {/* Explorateur de fichiers Hotspot */}
                <div className="sm:col-span-4 bg-[#0B0C10] p-4 space-y-2">
                  <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-[#5C616C] pb-1">
                    /hotspot
                  </p>
                  {[
                    { name: 'login.html', active: true },
                    { name: 'status.html', active: false },
                    { name: 'logout.html', active: false },
                    { name: 'portal.js', active: false },
                    { name: 'style.css', active: false },
                  ].map((f) => (
                    <div
                      key={f.name}
                      className={cn(
                        'flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-mono',
                        f.active
                          ? 'bg-white/[0.07] text-white'
                          : 'text-[#7C828E]'
                      )}
                    >
                      <FileCode
                        className={cn('w-3.5 h-3.5', f.active ? 'text-[#E86A1C]' : 'text-[#525763]')}
                      />
                      <span>{f.name}</span>
                    </div>
                  ))}
                </div>

                {/* Aperçu code & publication */}
                <div className="sm:col-span-8 bg-[#08090A] p-4 sm:p-5 space-y-4">
                  <div className="font-mono text-[11px] leading-relaxed text-[#9CA3AF] space-y-1">
                    <p className="text-[#5C616C]">&lt;!-- Bouton d&apos;achat intégré au portail --&gt;</p>
                    <p>
                      <span className="text-[#E86A1C]">&lt;a</span>{' '}
                      <span className="text-[#F5B841]">href</span>=
                      <span className="text-emerald-400">&quot;/buy?zone=$(identity)&quot;</span>
                      <span className="text-[#E86A1C]">&gt;</span>
                    </p>
                    <p className="pl-4 text-[#F7F8F8]">Acheter un forfait Mobile Money</p>
                    <p>
                      <span className="text-[#E86A1C]">&lt;/a&gt;</span>
                    </p>
                  </div>

                  <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-[#7C828E]">
                      Récupération en lecture seule · Publication distante sur MikroTik
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-[#E86A1C]/15 border border-[#E86A1C]/35 text-[#FF9B5A] font-medium">
                      Déployer sur le routeur
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Texte éditorial à droite */}
          <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#F5B841]">
              Personnalisation &amp; Déploiement
            </p>
            <h3 className="font-display font-semibold text-2xl sm:text-3xl tracking-[-0.03em] leading-[1.12] text-[#F7F8F8]">
              Votre portail captif, édité et publié sans FTP ni Winbox.
            </h3>
            <p className="text-sm sm:text-[15px] text-[#8A8F98] leading-relaxed">
              Explorez les fichiers Hotspot actifs de vos routeurs, conservez des sauvegardes
              horodatées, personnalisez l&apos;apparence de votre page de connexion et déployez
              directement à distance avec un bouton d&apos;achat Mobile Money prêt à l&apos;emploi.
            </p>
          </div>
        </div>

        {/* ------------------------------------------------------------------
            COMPOSITION 3 : Matrice typographique 4 colonnes ouvertes (zéro carte répétitive)
           ------------------------------------------------------------------ */}
        <div className="pt-12 border-t border-white/[0.08]">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 lg:gap-10">
            {[
              {
                icon: Router,
                title: 'Compatible RouterOS 6 & 7',
                desc: 'Conçu pour l’écosystème MikroTik avec relais mTLS et tunnel chiffré, sans exposer votre administration sur Internet.',
              },
              {
                icon: Lock,
                title: 'Sécurité Zero-Trust',
                desc: 'Identifiants routeurs chiffrés en AES-256-GCM côté serveur et contrôle d’accès RBAC vérifié sur chaque requête API.',
              },
              {
                icon: ShieldCheck,
                title: 'Idempotence financière',
                desc: 'Transactions atomiques sur les paiements, délivrances et remboursements : aucun double débit ni ticket dupliqué.',
              },
              {
                icon: Layers,
                title: '4 espaces étanches',
                desc: 'Super Admin, Admin Opérateur, Vendeur Partenaire et Client Public : chacun accède uniquement à son périmètre.',
              },
            ].map((pillar) => {
              const Icon = pillar.icon;
              return (
                <div key={pillar.title} className="space-y-3">
                  <Icon className="w-5 h-5 text-[#E86A1C]" />
                  <h3 className="font-display text-[15px] font-semibold text-[#F7F8F8] tracking-[-0.015em]">
                    {pillar.title}
                  </h3>
                  <p className="text-[13px] text-[#8A8F98] leading-relaxed">{pillar.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
