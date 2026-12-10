import React from 'react';
import {
  Router,
  Palette,
  Calculator,
  Users,
  Globe,
  Activity,
  Check,
  Sparkles,
} from 'lucide-react';

export function LandingPlatformSection(): React.JSX.Element {
  return (
    <section id="plateforme" className="bg-white py-20 sm:py-24 border-b border-[#E8EAED]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        <div className="max-w-3xl space-y-3">
          <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-semibold bg-[#171717] text-[#FFC247]">
            <Sparkles className="w-3.5 h-3.5" />
            Plateforme Pro Tout-en-Un
          </span>
          <h2 className="font-display font-bold text-3xl sm:text-4xl tracking-[-0.03em] text-[#171717]">
            Toute votre activité Wi-Fi Hotspot dans une interface centralisée
          </h2>
          <p className="text-sm sm:text-base text-[#6B7280] leading-relaxed">
            Finis les déplacements jusqu&apos;aux bornes, les fichiers Excel dispersés et les écarts de
            caisse. Chaque module métier est directement connecté à vos routeurs et à votre base
            Firestore.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-6 lg:grid-cols-12 gap-4">
          {/* Carte 1 (Noir Finexy) : Provisionnement MikroTik à distance */}
          <div className="md:col-span-6 lg:col-span-7 hero-black-card rounded-[24px] p-7 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-[#F07824] text-white">
                <Router className="w-5 h-5" />
              </div>
              <div className="space-y-2">
                <h3 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                  Création &amp; synchronisation de tickets à distance
                </h3>
                <p className="text-sm text-neutral-300 leading-relaxed max-w-xl">
                  Provisionnez vos profils et utilisateurs Hotspot sur RouterOS 6 et RouterOS 7 sans
                  jamais vous déplacer. Si un routeur perd Internet en cours de lot, la reprise
                  idempotente complète uniquement les tickets restants — sans aucun doublon.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
              {[
                'Révocation prioritaire des tickets retournés',
                'Séparation statut commercial vs état routeur',
                'Détection de conflit sur utilisateurs existants',
                'Impression propre des planches de coupons',
              ].map((item) => (
                <div
                  key={item}
                  className="flex items-center gap-2 text-xs text-neutral-200 bg-white/[0.06] border border-white/[0.08] rounded-xl px-3 py-2"
                >
                  <Check className="w-3.5 h-3.5 text-[#FFC247] shrink-0" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Carte 2 : Éditeur & publication de portails captifs */}
          <div className="md:col-span-6 lg:col-span-5 rounded-[24px] bg-[#F5F6F8] p-7 sm:p-8 border border-[#E8EAED] flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="w-11 h-11 rounded-full bg-white border border-[#E8EAED] text-[#F07824] flex items-center justify-center">
                <Palette className="w-5 h-5" />
              </div>
              <div className="space-y-2">
                <h3 className="font-display text-xl font-bold tracking-tight text-[#171717]">
                  Éditeur &amp; publication de portails captifs
                </h3>
                <p className="text-sm text-[#6B7280] leading-relaxed">
                  Explorez les fichiers Hotspot de vos routeurs, personnalisez vos pages{' '}
                  <code className="font-mono text-xs bg-white px-1.5 py-0.5 rounded border border-[#E8EAED] text-[#171717]">
                    login.html
                  </code>{' '}
                  et{' '}
                  <code className="font-mono text-xs bg-white px-1.5 py-0.5 rounded border border-[#E8EAED] text-[#171717]">
                    status.html
                  </code>
                  , prévisualisez et publiez directement à distance.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {['Prévisualisation temps réel', 'Bouton achat intégré', 'Déploiement routeur'].map(
                (tag) => (
                  <span
                    key={tag}
                    className="px-3 py-1 rounded-full bg-white text-[#171717] text-[11px] font-semibold border border-[#E8EAED]"
                  >
                    {tag}
                  </span>
                )
              )}
            </div>
          </div>

          {/* Cartes 3, 4, 5 */}
          {[
            {
              icon: Calculator,
              tone: 'bg-[#ECFDF3] text-[#15803D]',
              title: 'Comptabilité & réconciliation exacte',
              desc: 'Suivi des encaissements, retours nominatifs de tickets invendus (y compris après paiement), avoirs vendeurs, écarts validés et liquidation des commissions sans double comptage.',
            },
            {
              icon: Users,
              tone: 'bg-[#FFF4EB] text-[#F07824]',
              title: 'Espace vendeur isolé & mobile-first',
              desc: "Chaque partenaire active son compte sur invitation et consulte uniquement ses points de vente, ses lots attribués, l'état de ses tickets, ses écarts et ses commissions.",
            },
            {
              icon: Globe,
              tone: 'bg-[#FFF9E8] text-[#8A5B00]',
              title: 'Achat en ligne & Walled Garden',
              desc: "Parcours d'achat public ultra-léger indépendant du SDK d'authentification, pensé pour fonctionner derrière un portail captif avec gestion maîtrisée du Walled Garden.",
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.title}
                className="md:col-span-3 lg:col-span-4 rounded-[22px] bg-[#F5F6F8] p-6 border border-[#E8EAED] space-y-3.5"
              >
                <div className={`w-10 h-10 rounded-full flex items-center justify-center ${card.tone}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="font-display text-base font-bold text-[#171717]">{card.title}</h3>
                <p className="text-[13px] text-[#6B7280] leading-relaxed">{card.desc}</p>
              </div>
            );
          })}

          {/* Carte 6 : Supervision réseau */}
          <div className="md:col-span-6 lg:col-span-12 rounded-[22px] bg-[#F5F6F8] p-6 border border-[#E8EAED] flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="flex items-start gap-4 max-w-3xl">
              <div className="w-11 h-11 rounded-full bg-[#171717] text-[#FFC247] flex items-center justify-center shrink-0">
                <Activity className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-lg font-bold text-[#171717]">
                  Supervision des routeurs, tunnel SSTP / WireGuard &amp; Relais mTLS
                </h3>
                <p className="text-sm text-[#6B7280] leading-relaxed">
                  Vérifiez la disponibilité de vos routeurs, suivez les sessions actives et les
                  incidents, sans jamais exposer les interfaces d&apos;administration MikroTik sur
                  Internet public.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {['Tunnel VPN', 'Relais Hub mTLS', 'Alertes Incidents', 'Journal d’Audit'].map(
                (badge) => (
                  <span
                    key={badge}
                    className="px-3.5 py-1.5 rounded-full bg-white border border-[#E8EAED] text-xs font-semibold text-[#171717]"
                  >
                    {badge}
                  </span>
                )
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
