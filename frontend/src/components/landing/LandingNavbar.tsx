import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu, X, ArrowRight } from 'lucide-react';
import { LandingBrandMark } from '@/components/landing/LandingBrandMark';
import { LANDING_BRAND } from '@/config/landingConfig';
import { useAnimatedUnmount } from '@/hooks/useAnimatedUnmount';
import { cn } from '@/lib/utils';

export interface LandingNavItem {
  id: string;
  label: string;
}

const NAV_ITEMS: LandingNavItem[] = [
  { id: 'solution', label: 'Solution' },
  { id: 'parcours', label: 'Fonctionnement' },
  { id: 'plateforme', label: 'Plateforme' },
  { id: 'forfaits', label: 'Forfaits' },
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
  const { shouldRender: renderMobileMenu, isVisible: showMobileMenu } = useAnimatedUnmount(
    mobileMenuOpen,
    220
  );

  const handleAnchorClick = (sectionId: string) => {
    setMobileMenuOpen(false);
    onNavigateSection(sectionId);
  };

  return (
    <header
      className={cn(
        'sticky top-0 z-40 transition-all duration-300',
        scrolled
          ? 'bg-[#08090A]/85 backdrop-blur-xl border-b border-white/[0.07]'
          : 'bg-transparent border-b border-transparent'
      )}
    >
      <div className="max-w-[1200px] mx-auto px-5 sm:px-8">
        <div className="h-16 flex items-center justify-between gap-6">
          {/* Identité de marque modulaire */}
          <button
            type="button"
            onClick={() => handleAnchorClick('top')}
            className="flex items-center text-left focus:outline-none cursor-pointer transition-opacity hover:opacity-90"
            aria-label={`Retour en haut — ${LANDING_BRAND.name}`}
          >
            <LandingBrandMark size="sm" />
          </button>

          {/* Liens de navigation épurés (Desktop) */}
          <nav
            aria-label="Navigation principale"
            className="hidden md:flex items-center gap-1"
          >
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleAnchorClick(item.id)}
                className="px-3.5 py-1.5 rounded-lg text-[13px] font-medium text-[#8A8F98] hover:text-[#F7F8F8] hover:bg-white/[0.04] transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Accès connexion + CTA principal (Desktop) */}
          <div className="hidden md:flex items-center gap-2.5">
            {isSignedIn ? (
              <Link
                to={dashboardPath}
                title={userDisplayName ? `Connecté : ${userDisplayName}` : 'Accéder à mon espace'}
                className="px-3.5 py-1.5 rounded-lg text-[13px] font-medium text-[#C8CCD4] hover:text-white hover:bg-white/[0.05] transition-colors"
              >
                Mon espace
              </Link>
            ) : (
              <Link
                to="/login"
                className="px-3.5 py-1.5 rounded-lg text-[13px] font-medium text-[#C8CCD4] hover:text-white hover:bg-white/[0.05] transition-colors"
              >
                Connexion
              </Link>
            )}

            <Link
              to="/buy"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-[13px] font-semibold bg-[#F7F8F8] hover:bg-white text-[#08090A] transition-all active:scale-[0.98]"
            >
              <span>Acheter un pass</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* Actions Mobile */}
          <div className="flex md:hidden items-center gap-2">
            <Link
              to="/buy"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#F7F8F8] text-[#08090A]"
            >
              <span>Pass Wi-Fi</span>
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
              className="p-2 rounded-lg text-[#C8CCD4] hover:text-white bg-white/[0.04] border border-white/[0.08] transition-colors cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* Menu Mobile avec transition fluide */}
      {renderMobileMenu && (
        <div
          className={cn(
            'md:hidden border-t border-white/[0.08] bg-[#0B0C0F]/95 backdrop-blur-xl px-5 pt-4 pb-6 space-y-4 transition-all duration-200',
            showMobileMenu ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-2 pointer-events-none'
          )}
        >
          <nav aria-label="Navigation mobile" className="flex flex-col space-y-1">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleAnchorClick(item.id)}
                className="w-full text-left px-3 py-2.5 rounded-xl text-sm font-medium text-[#D0D4DC] hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="pt-3 border-t border-white/[0.08] flex flex-col gap-2.5">
            <Link
              to="/buy"
              onClick={() => setMobileMenuOpen(false)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full text-sm font-semibold bg-[#E86A1C] text-white"
            >
              <span>Acheter un pass Wi-Fi</span>
              <ArrowRight className="w-4 h-4" />
            </Link>

            <Link
              to={isSignedIn ? dashboardPath : '/login'}
              onClick={() => setMobileMenuOpen(false)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full text-sm font-medium text-[#E5E7EB] bg-white/[0.05] border border-white/[0.10]"
            >
              <span>{isSignedIn ? 'Accéder à mon espace' : 'Connexion espace opérateur'}</span>
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
