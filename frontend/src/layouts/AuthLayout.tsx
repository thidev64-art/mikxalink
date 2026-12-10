import React from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { ClerkMissingBanner } from '@/components/common/ClerkMissingBanner';
import { ArrowLeftIcon } from '@/components/icons';
import { MikxaLinkLogo } from '@/components/brand/MikxaLinkLogo';
import { ShieldCheck, Wifi, Activity } from 'lucide-react';

export function AuthLayout(): React.JSX.Element {
  const location = useLocation();
  return (
    <div className="h-full min-h-0 overflow-y-auto overflow-x-hidden bg-[#F1F2F4] flex flex-col font-sans antialiased text-[#171717]">
      <ClerkMissingBanner />

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* Panneau identitaire gauche Obsidienne MIKXALINK (Desktop) */}
        <div className="hidden lg:flex lg:col-span-5 relative overflow-hidden bg-[#0B0B0E] text-white p-10 xl:p-14 flex-col justify-between">
          <div className="relative z-10">
            <Link to="/" className="inline-flex items-center group focus:outline-none">
              <MikxaLinkLogo
                size="lg"
                theme="dark"
                subtitle="Hotspot Cloud Platform"
              />
            </Link>

            <div className="mt-14 space-y-4">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1 text-xs font-medium text-[#F5B841]">
                <Wifi className="h-3.5 w-3.5 text-[#E86A1C]" />
                Infrastructure MikroTik &amp; Orchestration
              </span>
              <h1 className="font-display text-3xl xl:text-4xl font-semibold tracking-[-0.03em] leading-[1.14] text-white">
                Pilotez vos réseaux Wi-Fi et vos ventes en temps réel.
              </h1>
              <p className="text-sm text-neutral-400 leading-relaxed max-w-md">
                Supervision distante sécurisée via relais mTLS, suivi automatisé des tickets vendeurs et encaissements Mobile Money unifiés.
              </p>
            </div>
          </div>

          <div className="relative z-10 space-y-3 pt-8 border-t border-white/10">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-[18px] bg-white/[0.05] border border-white/10 p-4">
                <ShieldCheck className="h-5 w-5 text-[#E86A1C] mb-2" />
                <div className="text-xs font-semibold text-white">Accès Cloisonné</div>
                <div className="text-[11px] text-neutral-400 mt-0.5">RBAC strict Admin &amp; Vendeur</div>
              </div>
              <div className="rounded-[18px] bg-white/[0.05] border border-white/10 p-4">
                <Activity className="h-5 w-5 text-[#F5B841] mb-2" />
                <div className="text-xs font-semibold text-white">Sync MikroTik</div>
                <div className="text-[11px] text-neutral-400 mt-0.5">Tickets &amp; sessions temps réel</div>
              </div>
            </div>
            <p className="text-[11px] text-neutral-500 pt-2">
              MIKXALINK &copy; {new Date().getFullYear()} — Plateforme d&apos;Automatisation Wi-Fi &amp; MikroTik.
            </p>
          </div>
        </div>

        {/* Colonne droite : Formulaire d'authentification centré sur toile gris clair */}
        <div className="lg:col-span-7 flex flex-col justify-center py-8 sm:py-10 px-3 sm:px-8">
          <div className="w-full max-w-[440px] mx-auto">
            <div className="text-center lg:hidden mb-6">
              <Link to="/" className="inline-flex flex-col items-center group">
                <MikxaLinkLogo layout="vertical" size="lg" theme="light" />
              </Link>
              <p className="mt-2 text-xs text-[#525866]">
                Gestion &amp; Automatisation Wi-Fi Hotspot
              </p>
            </div>

            <div className="rounded-[24px] bg-white p-4 sm:p-7 shadow-bento border border-[#E4E7EC] overflow-hidden">
              <div key={location.pathname} className="animate-page-enter">
                <Outlet />
              </div>
            </div>

            <div className="mt-5 text-center">
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#525866] hover:text-[#0B0B0E] transition-colors"
              >
                <ArrowLeftIcon className="w-3.5 h-3.5" />
                <span>Retour à l&apos;accueil MIKXALINK</span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
