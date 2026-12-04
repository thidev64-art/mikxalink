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
    <section id="plateforme" className="bg-[#F5F5F5] py-20 sm:py-24 border-b border-neutral-200/80">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        {/* En-tête */}
        <div className="max-w-3xl space-y-3">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-tikwifi-black text-tikwifi-yellow">
            <Sparkles className="w-3.5 h-3.5" />
            Plateforme Pro Tout-en-Un
          </span>
          <h2 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-tikwifi-black">
            Toute votre activité Wi-Fi Hotspot dans une interface centralisée
          </h2>
          <p className="text-sm sm:text-base text-neutral-600 leading-relaxed">
            Finis les déplacements jusqu&apos;aux bornes, les fichiers Excel dispersés et les écarts de
            caisse. Chaque module métier est directement connecté à vos routeurs et à votre base
            Firestore.
          </p>
        </div>

        {/* Bento Grid Asymétrique */}
        <div className="grid grid-cols-1 md:grid-cols-6 lg:grid-cols-12 gap-5">
          {/* Carte 1 (Vedette sombre) : Provisionnement MikroTik à distance */}
          <div className="md:col-span-6 lg:col-span-7 rounded-3xl bg-[#121215] text-white p-7 sm:p-8 border border-neutral-800 shadow-lg flex flex-col justify-between gap-6 relative overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 -right-24 w-64 h-64 rounded-full bg-tikwifi-yellow/15 blur-3xl"
            />
            <div className="relative space-y-4">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-tikwifi-yellow text-tikwifi-black">
                <Router className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                    Création & synchronisation de tickets à distance
                  </h3>
                </div>
                <p className="text-sm text-neutral-300 leading-relaxed max-w-xl">
                  Provisionnez vos profils et utilisateurs Hotspot sur RouterOS 6 et RouterOS 7 sans
                  jamais vous déplacer. Si un routeur perd Internet en cours de lot, la reprise
                  idempotente complète uniquement les tickets restants — sans aucun doublon.
                </p>
              </div>
            </div>

            <div className="relative grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
              {[
                'Révocation prioritaire des tickets retournés',
                'Séparation statut commercial vs état routeur',
                'Détection de conflit sur utilisateurs existants',
                'Impression propre des planches de coupons',
              ].map((item) => (
                <div
                  key={item}
                  className="flex items-center gap-2 text-xs text-neutral-200 bg-white/[0.05] border border-white/[0.08] rounded-xl px-3 py-2"
                >
                  <Check className="w-3.5 h-3.5 text-tikwifi-yellow shrink-0" />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Carte 2 : Éditeur & publication de portails captifs */}
          <div className="md:col-span-6 lg:col-span-5 rounded-3xl bg-white p-7 sm:p-8 border border-neutral-200/90 shadow-card hover:shadow-card-hover transition-shadow flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center">
                <Palette className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h3 className="font-display text-xl font-extrabold tracking-tight text-tikwifi-black">
                  Éditeur & publication de portails captifs
                </h3>
                <p className="text-sm text-neutral-600 leading-relaxed">
                  Explorez les fichiers Hotspot de vos routeurs, personnalisez vos pages{' '}
                  <code className="font-mono text-xs bg-neutral-100 px-1.5 py-0.5 rounded text-neutral-800">
                    login.html
                  </code>{' '}
                  et{' '}
                  <code className="font-mono text-xs bg-neutral-100 px-1.5 py-0.5 rounded text-neutral-800">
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
                    className="px-2.5 py-1 rounded-lg bg-neutral-100 text-neutral-700 text-[11px] font-semibold border border-neutral-200/70"
                  >
                    {tag}
                  </span>
                )
              )}
            </div>
          </div>

          {/* Carte 3 : Comptabilité, retours & commissions */}
          <div className="md:col-span-3 lg:col-span-4 rounded-3xl bg-white p-7 border border-neutral-200/90 shadow-card hover:shadow-card-hover transition-shadow space-y-4">
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 border border-emerald-200/70 flex items-center justify-center">
              <Calculator className="w-5 h-5" />
            </div>
            <h3 className="font-display text-lg font-extrabold text-tikwifi-black">
              Comptabilité & réconciliation exacte
            </h3>
            <p className="text-sm text-neutral-600 leading-relaxed">
              Suivi des encaissements, retours nominatifs de tickets invendus (y compris après
              paiement), avoirs vendeurs, écarts validés et liquidation des commissions sans double
              comptage.
            </p>
          </div>

          {/* Carte 4 : Espace Vendeur Mobile-First */}
          <div className="md:col-span-3 lg:col-span-4 rounded-3xl bg-white p-7 border border-neutral-200/90 shadow-card hover:shadow-card-hover transition-shadow space-y-4">
            <div className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-700 border border-amber-200/70 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <h3 className="font-display text-lg font-extrabold text-tikwifi-black">
              Espace vendeur isolé & mobile-first
            </h3>
            <p className="text-sm text-neutral-600 leading-relaxed">
              Chaque partenaire active son compte sur invitation et consulte uniquement ses points
              de vente, ses lots attribués, l&apos;état de ses tickets, ses écarts et ses commissions.
            </p>
          </div>

          {/* Carte 5 : Achat en ligne & Walled Garden */}
          <div className="md:col-span-3 lg:col-span-4 rounded-3xl bg-white p-7 border border-neutral-200/90 shadow-card hover:shadow-card-hover transition-shadow space-y-4">
            <div className="w-11 h-11 rounded-2xl bg-neutral-100 text-tikwifi-black border border-neutral-200 flex items-center justify-center">
              <Globe className="w-5 h-5" />
            </div>
            <h3 className="font-display text-lg font-extrabold text-tikwifi-black">
              Achat en ligne & Walled Garden
            </h3>
            <p className="text-sm text-neutral-600 leading-relaxed">
              Parcours d&apos;achat public ultra-léger indépendant du SDK d&apos;authentification, pensé pour
              fonctionner derrière un portail captif avec gestion maîtrisée du Walled Garden.
            </p>
          </div>

          {/* Carte 6 (Large bande inférieure) : Supervision réseau & Passerelle VPN */}
          <div className="md:col-span-6 lg:col-span-12 rounded-3xl bg-white p-6 sm:p-7 border border-neutral-200/90 shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="flex items-start gap-4 max-w-3xl">
              <div className="w-12 h-12 rounded-2xl bg-tikwifi-black text-tikwifi-yellow flex items-center justify-center shrink-0">
                <Activity className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-lg sm:text-xl font-extrabold text-tikwifi-black">
                  Supervision des routeurs, tunnel WireGuard & Gateway Agent
                </h3>
                <p className="text-sm text-neutral-600 leading-relaxed">
                  Vérifiez la disponibilité de vos routeurs, suivez les sessions actives et les
                  incidents, sans jamais exposer les interfaces d&apos;administration MikroTik sur
                  Internet public.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {['WireGuard VPN', 'Gateway Hub mTLS', 'Alertes Incidents', 'Journal d’Audit'].map(
                (badge) => (
                  <span
                    key={badge}
                    className="px-3 py-1.5 rounded-xl bg-neutral-100 border border-neutral-200 text-xs font-bold text-tikwifi-black"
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
