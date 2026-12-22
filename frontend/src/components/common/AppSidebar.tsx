import React, { useMemo, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  DashboardIcon,
  FinanceIcon,
  BatchIcon,
  TicketIcon,
  CommissionIcon,
  RouterIcon,
  WifiZoneIcon,
  PosIcon,
  PlanIcon,
  VendorIcon,
  SettingsIcon,
} from '@/components/icons';
import { MikxaLinkLogo } from '@/components/brand/MikxaLinkLogo';
import {
  ShieldCheck,
  Server,
  Database,
  Activity,
  AlertTriangle,
  AlertCircle,
  User,
  ArrowRightLeft,
  FolderSearch,
  Palette,
  ReceiptText,
  BarChart3,
  Users,
  Search,
  ChevronRight,
  ChevronLeft,
  LogOut,
  X,
  Wallet,
  Banknote,
} from 'lucide-react';
import { useAuthUser } from '@/hooks/useAuthUser';
import { useAnimatedUnmount } from '@/hooks/useAnimatedUnmount';
import type { UserRole } from '@/types/auth';
import { cn } from '@/lib/utils';

export interface AppSidebarProps {
  role?: UserRole;
  isOpen?: boolean;
  onClose?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const superAdminSections: NavSection[] = [
  {
    title: 'Supervision',
    items: [
      { name: 'Santé & Diagnostic', href: '/super-admin/dashboard', icon: DashboardIcon },
      { name: 'API & Endpoints', href: '/super-admin/api-endpoints', icon: Server },
      { name: 'Services', href: '/super-admin/services', icon: Database },
      { name: 'WireGuard VPN', href: '/super-admin/wireguard', icon: RouterIcon },
    ],
  },
  {
    title: 'Sécurité',
    items: [
      { name: 'Équipe & rôles', href: '/super-admin/team', icon: Users },
      { name: 'Audits Sécurité', href: '/super-admin/security', icon: ShieldCheck },
      { name: 'Logs Applicatifs', href: '/super-admin/logs', icon: Activity },
      { name: 'Incidents', href: '/super-admin/incidents', icon: AlertTriangle },
      { name: 'Paramètres', href: '/super-admin/settings', icon: SettingsIcon },
    ],
  },
];

export const adminSections: NavSection[] = [
  {
    title: 'Commercial',
    items: [
      { name: 'Tableau de Bord', href: '/admin/dashboard', icon: DashboardIcon },
      { name: 'Statistiques', href: '/admin/statistics', icon: BarChart3 },
      { name: 'Ventes & Transactions', href: '/admin/sales', icon: ReceiptText },
      { name: 'Clients', href: '/admin/customers', icon: Users },
      { name: 'Caisse des vendeurs', href: '/admin/vendor-cash', icon: Wallet },
      { name: 'Trésorerie', href: '/admin/accounting', icon: FinanceIcon },
      { name: 'Retraits en ligne', href: '/admin/online-payouts', icon: Banknote },
      { name: 'Commissions', href: '/admin/commissions', icon: CommissionIcon },
    ],
  },
  {
    title: 'Distribution',
    items: [
      { name: 'Lots de Tickets', href: '/admin/batches', icon: BatchIcon },
      { name: 'Tickets', href: '/admin/tickets', icon: TicketIcon },
      { name: 'Tickets en Ligne', href: '/admin/online-tickets', icon: TicketIcon },
      { name: 'Forfaits Hotspot', href: '/admin/plans', icon: PlanIcon },
      { name: 'Écarts Vendeurs', href: '/admin/discrepancies', icon: AlertCircle },
    ],
  },
  {
    title: 'Réseau & Partenaires',
    items: [
      { name: 'Routeurs MikroTik', href: '/admin/routers', icon: RouterIcon },
      { name: 'Wallet Garden', href: '/admin/walled-garden', icon: ShieldCheck },
      { name: 'Zones Wi-Fi', href: '/admin/wifi-zones', icon: WifiZoneIcon },
      { name: 'Points de Vente', href: '/admin/points-of-sale', icon: PosIcon },
      { name: 'Vendeurs', href: '/admin/vendors', icon: VendorIcon },
    ],
  },
  {
    title: 'Portails & Audit',
    items: [
      { name: 'Fichiers Portail', href: '/admin/captive-portals/files', icon: FolderSearch },
      { name: 'Éditeur Portail', href: '/admin/captive-portals/editor', icon: Palette },
      { name: "Journal d'Audit", href: '/admin/audit-logs', icon: Activity },
    ],
  },
];

export const vendorSections: NavSection[] = [
  {
    title: 'Mon Activité',
    items: [
      { name: 'Accueil', href: '/vendor/dashboard', icon: DashboardIcon },
      { name: 'Mes Tickets', href: '/vendor/tickets', icon: TicketIcon },
      { name: 'Mes Lots', href: '/vendor/batches', icon: BatchIcon },
      { name: 'Point de Vente', href: '/vendor/points-of-sale', icon: PosIcon },
      { name: 'Argent à verser', href: '/vendor/cash', icon: Wallet },
      { name: 'Mes Commissions', href: '/vendor/commissions', icon: CommissionIcon },
    ],
  },
  {
    title: 'Compte',
    items: [
      { name: 'Déclarer un Écart', href: '/vendor/discrepancies', icon: AlertCircle },
      { name: 'Mon Profil', href: '/vendor/profile', icon: User },
    ],
  },
];

/** Sections du menu pour un espace (réutilisées par le menu mobile iOS). */
export function getNavSections(role: UserRole): NavSection[] {
  return role === 'super_admin' ? superAdminSections : role === 'vendor' ? vendorSections : adminSections;
}

/**
 * Rail latéral flottant blanc Finexy (`e691f8a6`) :
 * - En mode rail (`collapsed=true`, défaut Finexy) : pilules blanches flottantes sur `#F1F2F4`,
 *   élément actif en cercle Noir `#171717` avec icône blanche
 * - En mode déplié (`collapsed=false`) : panneau blanc flottant `236px` arrondi `22px` avec recherche client et libellés complets
 * - Mobile (`< lg`) : tiroir blanc épuré avec fermeture rapide
 */
export function AppSidebar({
  role = 'admin',
  isOpen = false,
  onClose,
  collapsed = true,
  onToggleCollapse,
}: AppSidebarProps): React.JSX.Element {
  const { isSuperAdmin, signOut } = useAuthUser();
  const location = useLocation();
  const navigate = useNavigate();
  const [navSearch, setNavSearch] = useState('');
  const { shouldRender: shouldRenderOverlay, isVisible: isOverlayVisible } = useAnimatedUnmount(isOpen, 240);

  const sections =
    role === 'super_admin'
      ? superAdminSections
      : role === 'vendor'
        ? vendorSections
        : adminSections;

  const filteredSections = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return sections;
    return sections
      .map((section) => ({
        ...section,
        items: section.items.filter(
          (item) =>
            item.name.toLowerCase().includes(q) || section.title.toLowerCase().includes(q)
        ),
      }))
      .filter((section) => section.items.length > 0);
  }, [sections, navSearch]);

  const isInSuperAdmin = location.pathname.startsWith('/super-admin');

  return (
    <>
      {/* Overlay mobile avec fondu fluide entrée/sortie */}
      {shouldRenderOverlay && (
        <div
          onClick={onClose}
          className={cn(
            'fixed inset-0 z-40 bg-[#171717]/40 backdrop-blur-[4px] lg:hidden transition-opacity duration-250 ease-out',
            isOverlayVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          )}
        />
      )}

      {/* Conteneur Sidebar Desktop (flottant sur #E4E7EC) & Tiroir Mobile */}
      <aside
        className={cn(
          'no-print fixed inset-y-0 left-0 z-50 flex flex-col shrink-0 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]',
          'lg:static lg:h-full lg:bg-transparent lg:translate-x-0 lg:pl-5 lg:pr-0 lg:pb-5 lg:pt-1',
          collapsed ? 'w-[272px] lg:w-[74px]' : 'w-[272px] lg:w-[248px]',
          isOpen
            ? 'translate-x-0 bg-[#E4E7EC] p-3 shadow-modal'
            : '-translate-x-full bg-[#E4E7EC] p-3 lg:p-0 lg:pl-5 lg:pr-0 lg:pb-5 lg:pt-1'
        )}
      >
        {/* En-tête mobile du tiroir */}
        <div className="flex items-center justify-between px-2 pb-3 lg:hidden">
          <MikxaLinkLogo size="sm" theme="light" />
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer le menu"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white border border-[#E8EAED] text-[#52525B] hover:text-[#171717] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Pilule centrale de navigation (sans aucune barre de scroll visible) */}
        <div
          className={cn(
            'flex-1 min-h-0 flex flex-col bg-white border border-[#E8EAED] shadow-2xs overflow-hidden',
            collapsed
              ? 'rounded-[24px] lg:rounded-[28px] lg:w-[54px]'
              : 'rounded-[24px]'
          )}
        >
          {/* En-tête de bascule intégré dans la pilule principale (gain d'espace vertical) */}
          {onToggleCollapse && (
            <div
              className={cn(
                'hidden lg:flex items-center shrink-0 border-b border-[#F1F2F4]',
                collapsed ? 'justify-center py-2' : 'justify-between px-3.5 py-2.5'
              )}
            >
              {!collapsed && (
                <span className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#6B7280]">
                  Navigation
                </span>
              )}
              <button
                type="button"
                onClick={onToggleCollapse}
                title={collapsed ? 'Déplier les libellés du menu' : 'Replier en rail compact'}
                aria-label={collapsed ? 'Déplier le menu' : 'Replier le menu'}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#52525B] hover:bg-[#F1F2F4] hover:text-[#171717] transition-colors cursor-pointer"
              >
                {collapsed ? (
                  <ChevronRight className="h-4 w-4" />
                ) : (
                  <ChevronLeft className="h-4 w-4" />
                )}
              </button>
            </div>
          )}

          {/* Recherche rapide (visible en mode déplié ou sur mobile) */}
          <div className={cn('px-3 pt-3 pb-1.5 shrink-0', collapsed && 'lg:hidden')}>
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#9CA3AF]" />
              <input
                type="text"
                value={navSearch}
                onChange={(e) => setNavSearch(e.target.value)}
                placeholder="Filtrer le menu..."
                className="w-full rounded-full border border-[#E8EAED] bg-[#F5F6F8] pl-8 pr-7 py-1.5 text-xs text-[#171717] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#171717] focus:bg-white transition-colors"
              />
              {navSearch && (
                <button
                  type="button"
                  onClick={() => setNavSearch('')}
                  className="absolute right-2.5 text-[#9CA3AF] hover:text-[#171717] cursor-pointer"
                  aria-label="Effacer le filtre"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Liste des routes — défilement fluide molette/tactile, barre 100% invisible */}
          <div
            className={cn(
              'no-scrollbar flex-1 overflow-y-auto py-2 space-y-3.5',
              collapsed ? 'px-2.5 lg:px-0 lg:py-2 lg:space-y-1.5' : 'px-2.5'
            )}
          >
            {filteredSections.map((section, sectionIdx) => (
              <div key={section.title}>
                <h4
                  className={cn(
                    'px-2.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-[#9CA3AF] mb-1.5',
                    collapsed && 'lg:hidden'
                  )}
                >
                  {section.title}
                </h4>
                {collapsed && sectionIdx > 0 && (
                  <div className="hidden lg:block mx-auto my-1.5 h-px w-5 bg-[#ECEEF2]" />
                )}
                <ul className={cn('space-y-0.5', collapsed && 'lg:flex lg:flex-col lg:items-center lg:space-y-1')}>
                  {section.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <li key={item.href} className={cn(collapsed && 'lg:w-auto', 'w-full')}>
                        <NavLink
                          to={item.href}
                          onClick={onClose}
                          title={item.name}
                          className={({ isActive }) =>
                            cn(
                              'group flex items-center text-[13px] transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96]',
                              collapsed
                                ? 'justify-between px-3 py-2 rounded-full lg:justify-center lg:px-0 lg:h-9 lg:w-9'
                                : 'justify-between px-3 py-2 rounded-full',
                              isActive
                                ? 'bg-[#171717] text-white font-semibold shadow-[0_4px_12px_-4px_rgba(23,23,23,0.45)]'
                                : 'text-[#52525B] font-medium hover:bg-[#F1F2F4] hover:text-[#171717]'
                            )
                          }
                        >
                          {({ isActive }) => (
                            <>
                              <div className="flex items-center gap-2.5 min-w-0">
                                <Icon
                                  className={cn(
                                    'h-[16.5px] w-[16.5px] shrink-0 transition-colors',
                                    isActive
                                      ? 'text-white stroke-[2.15]'
                                      : 'text-[#6B7280] group-hover:text-[#171717]'
                                  )}
                                />
                                <span className={cn('truncate', collapsed && 'lg:hidden')}>
                                  {item.name}
                                </span>
                              </div>
                              {isActive && !collapsed && (
                                <span className="h-1.5 w-1.5 rounded-full bg-[#F07824] shrink-0" />
                              )}
                            </>
                          )}
                        </NavLink>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </div>

        {/* Pilule inférieure flottante : Bascule Super Admin + Déconnexion */}
        <div
          className={cn(
            'mt-2.5 bg-white border border-[#E8EAED] shadow-2xs shrink-0 flex flex-col gap-1',
            collapsed
              ? 'rounded-[22px] p-2 lg:rounded-full lg:p-1.5 lg:w-[54px] lg:items-center'
              : 'rounded-[22px] p-2'
          )}
        >
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => {
                onClose?.();
                navigate(isInSuperAdmin ? '/admin/dashboard' : '/super-admin/dashboard');
              }}
              title={
                isInSuperAdmin ? 'Basculer vers Espace Commercial' : 'Basculer vers Console Technique'
              }
              className={cn(
                'flex items-center gap-2.5 rounded-full text-xs font-medium text-[#52525B] hover:bg-[#F1F2F4] hover:text-[#171717] transition-colors cursor-pointer',
                collapsed ? 'px-3 py-2 lg:h-9 lg:w-9 lg:p-0 lg:justify-center' : 'px-3 py-2 w-full'
              )}
            >
              <ArrowRightLeft className="h-4 w-4 text-[#F07824] shrink-0" />
              <span className={cn('truncate', collapsed && 'lg:hidden')}>
                {isInSuperAdmin ? 'Espace Commercial' : 'Console Technique'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onClose?.();
              signOut();
            }}
            title="Se déconnecter"
            className={cn(
              'flex items-center gap-2.5 rounded-full text-xs font-medium text-[#6B7280] hover:bg-rose-50 hover:text-rose-600 transition-colors cursor-pointer',
              collapsed ? 'px-3 py-2 lg:h-9 lg:w-9 lg:p-0 lg:justify-center' : 'px-3 py-2 w-full'
            )}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            <span className={cn('truncate', collapsed && 'lg:hidden')}>Déconnexion</span>
          </button>
        </div>
      </aside>
    </>
  );
}
