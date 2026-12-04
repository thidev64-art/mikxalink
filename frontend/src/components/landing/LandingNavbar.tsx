import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Wifi,
  Menu,
  X,
  ArrowRight,
  LayoutDashboard,
  LogIn,
  ShoppingCart,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export interface LandingNavItem {
  id: string;
  label: string;
}

const NAV_ITEMS: LandingNavItem[] = [
  { id: 'forfaits', label: 'Forfaits Wi-Fi' },
  { id: 'fonctionnement', label: 'Comment ça marche' },
  { id: 'plateforme', label: 'Plateforme Pro' },
  { id: 'securite', label: 'Sécurité' },
  { id: 'faq', label: 'FAQ' },
];

export interface LandingNavbarProps {
  scrolled: boolean;
  isSignedIn: boolean;
  dashboardPath: string;
  userDisplayName?: string | null;
  onNavigateSection: (sectionId: string) => void;
}

export function LandingNavbar({
  scrolled,
  isSignedIn,
  dashboardPath,
  userDisplayName,
  onNavigateSection,
}: LandingNavbarProps): React.JSX.Element {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleAnchorClick = (sectionId: string) => {
    setMobileMenuOpen(false);
    onNavigateSection(sectionId);
  };

  return (
    <header
      className={cn(
        'sticky top-0 z-40 transition-all duration-300 border-b',
        scrolled
          ? 'bg-[#0B0B0D]/90 backdrop-blur-xl border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.28)]'
          : 'bg-[#0B0B0D]/60 backdrop-blur-md border-white/[0.06]'
      )}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="h-16 sm:h-[72px] flex items-center justify-between gap-4">
          {/* Marque TikWiFi */}
          <button
            type="button"
            onClick={() => handleAnchorClick('top')}
            className="flex items-center gap-3 text-left group focus:outline-none cursor-pointer"
            aria-label="Retour en haut de la page TikWiFi"
          >
            <div className="relative w-10 h-10 rounded-xl bg-tikwifi-yellow text-tikwifi-black flex items-center justify-center shadow-[0_0_24px_rgba(251,191,36,0.3)] group-hover:scale-[1.03] transition-transform">
              <Wifi className="w-5 h-5 stroke-[2.5]" />
            </div>
            <div className="flex flex-col">
              <div className="flex items-center gap-2">
                <span className="font-display font-extrabold text-lg tracking-tight text-white leading-none">
                  TikWiFi
                </span>
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Hotspot
                </span>
              </div>
              <span className="text-[11px] text-neutral-400 font-medium hidden sm:block mt-0.5">
                Accès Wi-Fi & Gestion MikroTik
              </span>
            </div>
          </button>

          {/* Navigation Desktop */}
          <nav
            aria-label="Navigation principale"
            className="hidden lg:flex items-center gap-1 bg-white/[0.04] border border-white/[0.08] rounded-full px-1.5 py-1"
          >
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleAnchorClick(item.id)}
                className="px-3.5 py-1.5 rounded-full text-xs font-medium text-neutral-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Actions Desktop */}
          <div className="hidden md:flex items-center gap-2.5">
            <Link
              to="/buy"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-neutral-200 hover:text-white bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 transition-all"
            >
              <ShoppingCart className="w-3.5 h-3.5 text-tikwifi-yellow" />
              <span>Acheter un pass</span>
            </Link>

            {isSignedIn ? (
              <Link
                to={dashboardPath}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-tikwifi-yellow hover:bg-amber-400 text-tikwifi-black shadow-[0_4px_20px_rgba(251,191,36,0.28)] transition-all"
                title={userDisplayName ? `Connecté : ${userDisplayName}` : 'Accéder à mon espace'}
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>Accéder à mon espace</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            ) : (
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-tikwifi-yellow hover:bg-amber-400 text-tikwifi-black shadow-[0_4px_20px_rgba(251,191,36,0.28)] transition-all"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Se connecter</span>
              </Link>
            )}
          </div>

          {/* Bouton Menu Mobile */}
          <div className="flex md:hidden items-center gap-2">
            <Link
              to="/buy"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-tikwifi-yellow text-tikwifi-black"
            >
              <span>Pass Wi-Fi</span>
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
              className="p-2 rounded-xl text-neutral-300 hover:text-white bg-white/[0.06] border border-white/10 transition-colors cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Menu Mobile Déroulant */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-white/10 bg-[#0F0F12] px-4 pt-3 pb-5 space-y-4">
          <nav aria-label="Navigation mobile" className="flex flex-col space-y-1">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleAnchorClick(item.id)}
                className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-neutral-200 hover:text-white hover:bg-white/[0.07] transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="pt-3 border-t border-white/10 flex flex-col gap-2.5">
            <Link
              to="/buy"
              onClick={() => setMobileMenuOpen(false)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-white/[0.08] text-white border border-white/10"
            >
              <ShoppingCart className="w-4 h-4 text-tikwifi-yellow" />
              <span>Acheter un pass Wi-Fi</span>
            </Link>

            {isSignedIn ? (
              <Link
                to={dashboardPath}
                onClick={() => setMobileMenuOpen(false)}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold bg-tikwifi-yellow text-tikwifi-black"
              >
                <LayoutDashboard className="w-4 h-4" />
                <span>Accéder à mon espace</span>
              </Link>
            ) : (
              <Link
                to="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-bold bg-tikwifi-yellow text-tikwifi-black"
              >
                <LogIn className="w-4 h-4" />
                <span>Connexion Espace Pro</span>
              </Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
