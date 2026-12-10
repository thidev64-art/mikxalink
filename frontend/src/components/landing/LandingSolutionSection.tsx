import React from 'react';
import {
  Router,
  Store,
  CreditCard,
  Ticket,
  ShieldCheck,
  Activity,
  Printer,
  Smartphone,
  Check,
  ArrowRight,
} from 'lucide-react';
import { useRevealOnScroll } from '@/hooks/useRevealOnScroll';
import { cn } from '@/lib/utils';

/**
 * SECTION 4 — PRÉSENTATION DE LA SOLUTION
 * Compositions architecturales variées (split asymétrique, diptyque hairline, bandeau flux)
 * présentant les fonctionnalités réellement disponibles sur la plateforme.
 */
export function LandingSolutionSection(): React.JSX.Element {
  const { ref, isVisible } = useRevealOnScroll<HTMLElement>({ threshold: 0.06 });

  return (
    <section
      id="solution"
      ref={ref}
      className="relative bg-[#08090A] py-20 sm:py-28 border-t border-white/[0.06]"
    >
      <div
        className={cn(
          'max-w-[1200px] mx-auto px-5 sm:px-8 space-y-16 sm:space-y-20 landing-reveal',
          isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'
        )}
      >
        {/* Chapitre éditorial */}
        <div className="max-w-3xl space-y-4">
          <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#E86A1C]">
            01 — La solution
          </p>
          <h2 className="font-display font-semibold text-3xl sm:text-4xl lg:text-[46px] tracking-[-0.038em] leading-[1.07] text-[#F7F8F8]">
            Une seule plateforme pour piloter le réseau{' '}
            <span className="text-[#8A8F98]">et encaisser chaque accès.</span>
          </h2>
          <p className="text-[15px] sm:text-[17px] text-[#8A8F98] leading-[1.65] max-w-2xl">
            Fini les déplacements sur site, les fichiers dispersés et les écarts de caisse.
            Chaque brique technique et commerciale fonctionne ensemble dans un flux unifié.
          </p>
        </div>

        {/* COMPOSITION A : Split asymétrique — Gestion centralisée routeurs & points de vente */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-5 space-y-6">
            <div className="space-y-3">
              <span className="inline-flex items-center gap-2 text-xs font-mono text-[#C8CCD4]">
                <Router className="w-3.5 h-3.5 text-[#E86A1C]" />
                <span>Gestion centralisée &amp; Exploitation</span>
              </span>
              <h3 className="font-display font-semibold text-2xl sm:text-[28px] tracking-[-0.03em] leading-[1.15] text-[#F7F8F8]">
                Tous vos routeurs MikroTik et points de vente dans un cockpit unique.
              </h3>
              <p className="text-sm sm:text-[15px] text-[#8A8F98] leading-relaxed">
                Organisez vos zones Wi-Fi, connectez vos routeurs RouterOS 6 et 7 à distance sans
                IP publique, et déléguez la vente physique à vos partenaires dans un espace
                strictement cloisonné.
              </p>
            </div>

            <div className="space-y-3 pt-2 border-t border-white/[0.07]">
              {[
                {
                  title: 'Administration distante sans IP publique',
                  desc: 'Connexion via relais sécurisé mTLS / tunnel VPN, même derrière 4G, box FAI ou Starlink.',
                },
                {
                  title: 'Structure par Zones & Points de vente',
                  desc: 'Chaque vendeur partenaire dispose de son espace dédié pour ses stocks, retours et commissions.',
                },
                {
                  title: 'Révocation & reprise idempotente',
                  desc: 'En cas de coupure réseau, la synchronisation reprend exactement là où elle s’est arrêtée.',
                },
              ].map((item) => (
                <div key={item.title} className="flex items-start gap-3">
                  <span className="mt-1 w-4 h-4 rounded-full bg-[#E86A1C]/15 border border-[#E86A1C]/40 flex items-center justify-center shrink-0">
                    <Check className="w-2.5 h-2.5 text-[#E86A1C]" />
                  </span>
                  <div className="space-y-0.5">
                    <p className="text-[13.5px] font-medium text-[#F7F8F8]">{item.title}</p>
                    <p className="text-xs text-[#7C828E] leading-relaxed">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Visuel topologique original */}
          <div className="lg:col-span-7">
            <div className="landing-hairline-card rounded-[22px] p-5 sm:p-7 space-y-5">
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
                <span className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#8A8F98]">
                  Topologie d&apos;exploitation centralisée
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  mTLS · AES-256-GCM
                </span>
              </div>

              {/* Couche 1 : Console Centrale */}
              <div className="rounded-xl bg-[#0B0C10] border border-white/[0.09] p-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#E86A1C]/15 border border-[#E86A1C]/35 text-[#E86A1C] flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#F7F8F8]">Console Centrale &amp; API</p>
                    <p className="text-[11px] text-[#7C828E]">
                      Forfaits · Profils · Lots · Contrôle RBAC serveur
                    </p>
                  </div>
                </div>
                <span className="hidden sm:inline-block px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.07] font-mono text-[10.5px] text-[#C8CCD4]">
                  Source unique
                </span>
              </div>

              {/* Connecteur architectural */}
              <div className="flex items-center justify-center gap-3 text-[10.5px] font-mono text-[#6E7480]">
                <span className="h-px flex-1 bg-white/[0.07]" />
                <span className="px-2.5 py-0.5 rounded-full border border-white/[0.08] bg-[#0B0C10] text-[#9CA3AF]">
                  Relais chiffré &amp; synchronisation atomique
                </span>
                <span className="h-px flex-1 bg-white/[0.07]" />
              </div>

              {/* Couche 2 : Routeurs & Points de vente */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="rounded-xl bg-[#0B0C10] border border-white/[0.07] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F7F8F8]">
                      <Router className="w-3.5 h-3.5 text-[#E86A1C]" />
                      <span>Parc MikroTik</span>
                    </span>
                    <span className="text-[10px] font-mono text-[#6E7480]">ROS v6 / v7</span>
                  </div>
                  <div className="space-y-1.5 text-[11.5px] text-[#8A8F98]">
                    <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                      <span>Hotspot Users &amp; Profiles</span>
                      <span className="font-mono text-[10.5px] text-emerald-400">Sync</span>
                    </div>
                    <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                      <span>Walled Garden Paiement</span>
                      <span className="font-mono text-[10.5px] text-emerald-400">Actif</span>
                    </div>
                    <div className="flex items-center justify-between py-1">
                      <span>Portail Captif HTML</span>
                      <span className="font-mono text-[10.5px] text-[#F5B841]">Versionné</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-[#0B0C10] border border-white/[0.07] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F7F8F8]">
                      <Store className="w-3.5 h-3.5 text-[#F5B841]" />
                      <span>Points de Vente</span>
                    </span>
                    <span className="text-[10px] font-mono text-[#6E7480]">Cloisonné</span>
                  </div>
                  <div className="space-y-1.5 text-[11.5px] text-[#8A8F98]">
                    <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                      <span>Lots de tickets attribués</span>
                      <span className="font-mono text-[10.5px] text-[#C8CCD4]">Traçable</span>
                    </div>
                    <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                      <span>Retours d&apos;invendus &amp; écarts</span>
                      <span className="font-mono text-[10.5px] text-[#C8CCD4]">Contrôlé</span>
                    </div>
                    <div className="flex items-center justify-between py-1">
                      <span>Commissions &amp; avoirs</span>
                      <span className="font-mono text-[10.5px] text-[#F5B841]">Calcul auto</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* COMPOSITION B : Diptyque architectural à bordure centrale 1px (Linear style) */}
        <div className="rounded-[24px] border border-white/[0.08] bg-[#0B0C10] overflow-hidden grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]">
          {/* Panneau Gauche : Paiement Mobile Money & Automatisation des ventes */}
          <div className="p-7 sm:p-10 flex flex-col gap-7">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-mono text-[#E86A1C]">
                <CreditCard className="w-4 h-4" />
                <span>Paiement Mobile Money</span>
              </div>
              <h3 className="font-display font-semibold text-2xl tracking-[-0.028em] text-[#F7F8F8]">
                Encaissement direct et validation cryptographique serveur.
              </h3>
              <p className="text-sm text-[#8A8F98] leading-relaxed">
                Vos clients paient leurs forfaits Wi-Fi en FCFA depuis leur téléphone, sans créer
                de compte. Le serveur vérifie la transaction avec protection anti-doublon avant
                toute émission de ticket.
              </p>
            </div>

            {/* Schéma d'exécution de paiement */}
            <div className="flex-1 rounded-xl bg-[#08090A] border border-white/[0.07] p-4 flex flex-col justify-between">
              {[
                { label: 'Initiation commande publique', meta: 'Clé d’idempotence unique', status: 'PRÊT' },
                { label: 'Règlement Mobile Money', meta: 'Passerelle sécurisée FCFA', status: 'VÉRIFIÉ' },
                { label: 'Émission atomique du ticket', meta: 'Création immédiate sur MikroTik', status: 'ACTIF' },
              ].map((step, i) => (
                <div
                  key={step.label}
                  className={cn(
                    'flex items-center justify-between gap-3 py-2.5',
                    i > 0 && 'border-t border-white/[0.05]'
                  )}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#E5E7EB] truncate">{step.label}</p>
                    <p className="text-[11px] text-[#7C828E] truncate">{step.meta}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-emerald-400">
                    {step.status}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Panneau Droit : Génération & Distribution automatisées des tickets */}
          <div className="p-7 sm:p-10 flex flex-col gap-7">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-mono text-[#F5B841]">
                <Ticket className="w-4 h-4" />
                <span>Génération &amp; Distribution de Tickets</span>
              </div>
              <h3 className="font-display font-semibold text-2xl tracking-[-0.028em] text-[#F7F8F8]">
                Tickets digitaux instantanés et lots physiques imprimables.
              </h3>
              <p className="text-sm text-[#8A8F98] leading-relaxed">
                Générez des codes uniques ou des identifiants Login + Mot de passe à la volée pour
                l&apos;achat en ligne, ou créez des lots ciblés avec planches prêtes à imprimer
                pour vos points de vente.
              </p>
            </div>

            {/* Deux formats de distribution équilibrés verticalement */}
            <div className="flex-1 flex flex-col gap-3">
              <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#08090A] border border-white/[0.07] p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#F7F8F8]">
                      <Smartphone className="w-3.5 h-3.5 text-[#E86A1C]" />
                      <span>Reçu numérique PNG</span>
                    </div>
                    <p className="text-[11.5px] text-[#8A8F98] leading-relaxed">
                      Téléchargeable hors ligne derrière le portail captif, avec code prêt à saisir
                      et référence de reprise.
                    </p>
                  </div>
                  <span className="text-[10px] font-mono text-[#7C828E]">MODE EN LIGNE</span>
                </div>

                <div className="rounded-xl bg-[#08090A] border border-white/[0.07] p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#F7F8F8]">
                      <Printer className="w-3.5 h-3.5 text-[#F5B841]" />
                      <span>Planches de coupons</span>
                    </div>
                    <p className="text-[11.5px] text-[#8A8F98] leading-relaxed">
                      Mise en page découpable propre avec numéro de lot, forfait, tarif FCFA et
                      point de vente d&apos;origine.
                    </p>
                  </div>
                  <span className="text-[10px] font-mono text-[#7C828E]">LOTS VENDEURS</span>
                </div>
              </div>

              <div className="rounded-lg bg-[#08090A] border border-white/[0.06] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#8A8F98]">
                <span>Formats pris en charge : Voucher unique · Login + Passe</span>
                <span className="text-[#F5B841]">Traçabilité par lot</span>
              </div>
            </div>
          </div>
        </div>

        {/* COMPOSITION C : Bandeau horizontal éditorial — Suivi des activités & ventes */}
        <div className="rounded-[22px] border border-white/[0.08] bg-gradient-to-r from-[#0F1014] via-[#0C0D11] to-[#0F1014] p-7 sm:p-9 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-5 space-y-2.5">
            <div className="inline-flex items-center gap-2 text-xs font-mono text-[#C8CCD4]">
              <Activity className="w-3.5 h-3.5 text-[#E86A1C]" />
              <span>Suivi des activités &amp; Réconciliation</span>
            </div>
            <h3 className="font-display font-semibold text-xl sm:text-2xl tracking-[-0.025em] text-[#F7F8F8]">
              Chaque connexion observée met à jour votre comptabilité.
            </h3>
            <p className="text-sm text-[#8A8F98] leading-relaxed">
              Dès la première connexion d&apos;un ticket sur le Hotspot, la vente est enregistrée,
              le stock du vendeur s&apos;actualise et la réconciliation calcule automatiquement les
              montants dus et les commissions.
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { step: '01', title: 'Attribution', sub: 'Lot affecté à un point de vente' },
              { step: '02', title: '1re connexion', sub: 'Détectée sur le routeur MikroTik' },
              { step: '03', title: 'Vente validée', sub: 'Stock et caisse actualisés' },
              { step: '04', title: 'Réconciliation', sub: 'Invendus, écarts & commissions' },
            ].map((item, idx) => (
              <div
                key={item.step}
                className="relative rounded-xl bg-[#08090A] border border-white/[0.07] p-3.5 space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10.5px] text-[#E86A1C]">{item.step}</span>
                  {idx < 3 && (
                    <ArrowRight className="hidden sm:block w-3.5 h-3.5 text-white/40" />
                  )}
                </div>
                <p className="text-xs font-semibold text-[#F7F8F8]">{item.title}</p>
                <p className="text-[11px] text-[#8A8F98] leading-snug">{item.sub}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
