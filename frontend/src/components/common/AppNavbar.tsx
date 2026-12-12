import React, { useState, useRef, useEffect } from 'react';
import { NavLink, Link, useNavigate } from 'react-router-dom';
import { useAuthUser } from '@/hooks/useAuthUser';
import { useApiHealth } from '@/hooks/useApiHealth';
import { useNotifications } from '@/hooks/useNotifications';
import { useAnimatedUnmount } from '@/hooks/useAnimatedUnmount';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Dropdown } from '@/components/ui/Dropdown';
import { NotificationItemCard } from '@/components/ui/NotificationItem';
import { DevicePushSettings } from '@/components/common/DevicePushSettings';
import {
  MenuIcon,
  CloseIcon,
  NotificationIcon,
} from '@/components/icons';
import { MikxaLinkLogo } from '@/components/brand/MikxaLinkLogo';
import {
  LogOut,
  ArrowRightLeft,
  User as UserIcon,
  Check,
  ChevronDown,
  Search,
} from 'lucide-react';
import type { UserRole } from '@/types/auth';
import { cn } from '@/lib/utils';

export interface AppNavbarProps {
  role?: UserRole;
  onToggleSidebar?: () => void;
  isSidebarOpen?: boolean;
  breadcrumbs?: Array<{ label: string; href?: string }>;
  title?: string;
}

interface TopNavItem {
  label: string;
  href: string;
}

const ADMIN_TOP_NAV: TopNavItem[] = [
  { label: "Vue d'ensemble", href: '/admin/dashboard' },
  { label: 'Ventes', href: '/admin/sales' },
  { label: 'Lots', href: '/admin/batches' },
  { label: 'Tickets', href: '/admin/tickets' },
  { label: 'Routeurs', href: '/admin/routers' },
  { label: 'Caisse', href: '/admin/vendor-cash' },
  { label: 'Finances', href: '/admin/accounting' },
];

const SUPER_ADMIN_TOP_NAV: TopNavItem[] = [
  { label: 'Santé', href: '/super-admin/dashboard' },
  { label: 'API', href: '/super-admin/api-endpoints' },
  { label: 'Services', href: '/super-admin/services' },
  { label: 'Sécurité', href: '/super-admin/security' },
  { label: 'Logs', href: '/super-admin/logs' },
  { label: 'Paramètres', href: '/super-admin/settings' },
];

const VENDOR_TOP_NAV: TopNavItem[] = [
  { label: 'Accueil', href: '/vendor/dashboard' },
  { label: 'Mes Tickets', href: '/vendor/tickets' },
  { label: 'Mes Lots', href: '/vendor/batches' },
  { label: 'Point de vente', href: '/vendor/points-of-sale' },
  { label: 'À verser', href: '/vendor/cash' },
  { label: 'Commissions', href: '/vendor/commissions' },
];

/**
 * Barre supérieure flottante Finexy (`e691f8a6`) :
 * - Flotte directement sur la toile gris clair `#F1F2F4`
 * - Gauche : Logo circulaire Orange `#F07824` + wordmark Noir `#171717`
 * - Centre : Pilule blanche flottante avec onglet actif Noir `#171717`
 * - Droite : Pilule blanche d'utilitaires (statut API, cloche notifications) + Pilule profil utilisateur
 */
export function AppNavbar({
  role,
  onToggleSidebar,
  isSidebarOpen,
}: AppNavbarProps): React.JSX.Element {
  const navigate = useNavigate();
  const { user, isSuperAdmin, role: authRole, signOut, isSignedIn } = useAuthUser();
  const { status: healthStatus } = useApiHealth(60000);
  const { notifications, unreadCount, markAsRead, markAllAsRead } = useNotifications(180_000);
  const [isNotifOpen, setIsNotifOpen] = useState<boolean>(false);
  const { shouldRender: shouldRenderNotif, isVisible: isNotifVisible } = useAnimatedUnmount(isNotifOpen, 200);
  const notifRef = useRef<HTMLDivElement>(null);

  const effectiveSpace = role || authRole;
  const topNavItems =
    effectiveSpace === 'super_admin'
      ? SUPER_ADMIN_TOP_NAV
      : effectiveSpace === 'vendor'
        ? VENDOR_TOP_NAV
        : ADMIN_TOP_NAV;

  const homePath =
    effectiveSpace === 'super_admin'
      ? '/super-admin/dashboard'
      : effectiveSpace === 'vendor'
        ? '/vendor/dashboard'
        : '/admin/dashboard';

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setIsNotifOpen(false);
      }
    }
    function handleEsc(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsNotifOpen(false);
    }
    if (isNotifOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleEsc);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [isNotifOpen]);

  const roleBadgeLabel =
    authRole === 'super_admin' ? 'Super Admin' : authRole === 'vendor' ? 'Vendeur' : 'Admin Ops';

  const profileMenuItems = [
    {
      id: 'profile-info',
      label: user ? `${user.fullName} (${user.email || 'Sans email'})` : 'Profil Utilisateur',
      icon: UserIcon,
      disabled: true,
    },
    ...(isSuperAdmin
      ? [
          {
            id: 'switch-space',
            label: window.location.pathname.startsWith('/super-admin')
              ? 'Basculer vers Espace Commercial'
              : 'Basculer vers Console Technique',
            icon: ArrowRightLeft,
            onClick: () => {
              navigate(
                window.location.pathname.startsWith('/super-admin')
                  ? '/admin/dashboard'
                  : '/super-admin/dashboard'
              );
            },
          },
        ]
      : []),
    ...(authRole === 'vendor'
      ? [
          {
            id: 'vendor-profile',
            label: 'Mon Profil Vendeur',
            icon: UserIcon,
            onClick: () => navigate('/vendor/profile'),
          },
        ]
      : []),
    {
      id: 'divider-1',
      label: '',
      divider: true,
    },
    {
      id: 'logout',
      label: 'Se déconnecter',
      icon: LogOut,
      danger: true,
      onClick: signOut,
    },
  ];

  return (
    <header className="no-print h-[72px] shrink-0 bg-[#E4E7EC] flex items-center justify-between gap-3 px-4 sm:px-5 lg:px-5 z-30">
      {/* Îlot Gauche : Hamburger mobile + Logo Finexy Orange & Noir */}
      <div className="flex items-center gap-3 shrink-0">
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E8EAED] bg-white text-[#171717] hover:bg-[#F5F6F8] lg:hidden focus:outline-none shrink-0 cursor-pointer transition-colors"
            aria-label="Ouvrir le menu de navigation"
          >
            {isSidebarOpen ? <CloseIcon className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}
          </button>
        )}

        <Link to={homePath} className="flex items-center group focus:outline-none">
          <MikxaLinkLogo size="md" theme="light" />
        </Link>
      </div>

      {/* Îlot Central : Pilule blanche de navigation principale (exact Finexy) */}
      <nav
        aria-label="Navigation principale"
        className="hidden lg:flex items-center gap-0.5 xl:gap-1 rounded-full bg-white p-1.5 border border-[#E8EAED] shadow-2xs"
      >
        {topNavItems.map((item) => (
          <NavLink
            key={item.href}
            to={item.href}
            className={({ isActive }) =>
              cn(
                'px-3 xl:px-4 py-1.5 rounded-full text-[12.5px] xl:text-[13px] transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] whitespace-nowrap',
                isActive
                  ? 'bg-[#171717] text-white font-semibold shadow-[0_4px_12px_-4px_rgba(23,23,23,0.4)]'
                  : 'text-[#52525B] font-medium hover:text-[#171717] hover:bg-[#F5F6F8]'
              )
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>

      {/* Îlots Droite : Pilule Utilitaires + Pilule Profil Utilisateur */}
      <div className="flex items-center gap-2.5 shrink-0">
        {/* Pilule Utilitaires blanche */}
        <div className="flex items-center gap-1 rounded-full bg-white px-2 py-1.5 border border-[#E8EAED] shadow-2xs">
          {/* Indicateur API discret & précis */}
          <div
            title={
              healthStatus === 'online'
                ? 'API MIKXALINK en ligne'
                : healthStatus === 'offline'
                  ? 'API MIKXALINK hors ligne'
                  : 'Vérification de la connexion API...'
            }
            className="hidden sm:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium text-[#52525B]"
          >
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                healthStatus === 'online'
                  ? 'bg-emerald-500'
                  : healthStatus === 'offline'
                    ? 'bg-rose-500'
                    : 'bg-[#FFC247] animate-pulse'
              )}
            />
            <span>{healthStatus === 'online' ? 'API' : healthStatus === 'offline' ? 'Hors ligne' : '...'}</span>
          </div>

          {/* Raccourci recherche rapide (ouvre le tiroir sur mobile ou focus menu) */}
          {effectiveSpace === 'admin' && (
            <button
              type="button"
              onClick={() => navigate('/admin/tickets')}
              title="Rechercher un ticket"
              aria-label="Rechercher un ticket"
              className="hidden sm:flex h-8 w-8 items-center justify-center rounded-full text-[#52525B] hover:bg-[#F1F2F4] hover:text-[#171717] transition-colors cursor-pointer"
            >
              <Search className="h-[16px] w-[16px]" />
            </button>
          )}

          {/* Cloche de notifications circulaire */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setIsNotifOpen((prev) => !prev)}
              className="relative flex h-8 w-8 items-center justify-center rounded-full text-[#52525B] hover:bg-[#F1F2F4] hover:text-[#171717] focus:outline-none transition-colors cursor-pointer"
              aria-label="Notifications"
            >
              <NotificationIcon className="h-[17px] w-[17px]" />
              {unreadCount > 0 && (
                <span className="absolute top-0.5 right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#F07824] px-1 text-[9px] font-bold text-white ring-2 ring-white tabular-nums">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {shouldRenderNotif && (
              <div
                className={cn(
                  'absolute right-0 mt-3 w-[calc(100vw-2rem)] max-w-sm sm:w-96 origin-top-right rounded-[24px] border border-[#E8EAED] bg-white shadow-[0_24px_60px_-14px_rgba(23,23,23,0.22)] z-50 overflow-hidden transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
                  isNotifVisible
                    ? 'opacity-100 translate-y-0 scale-100'
                    : 'opacity-0 -translate-y-2 scale-[0.96] pointer-events-none'
                )}
              >
                <div className="px-5 py-4 border-b border-[#F1F2F4] bg-white flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-[14px] font-semibold text-[#171717]">
                      Notifications
                    </span>
                    {unreadCount > 0 && (
                      <Badge variant="orange" size="sm">
                        {unreadCount} non lue{unreadCount > 1 ? 's' : ''}
                      </Badge>
                    )}
                  </div>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => markAllAsRead()}
                      className="rounded-full bg-[#FFF4EB] hover:bg-[#FFE4CE] px-2.5 py-1 text-[11px] font-semibold text-[#F07824] flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                      Tout lire
                    </button>
                  )}
                </div>

                <div className="max-h-80 overflow-y-auto no-scrollbar divide-y divide-[#F1F2F4]">
                  {notifications.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#9CA3AF]">
                      Aucune notification pour le moment.
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <NotificationItemCard
                        key={n.id}
                        notification={n}
                        onClick={() => {
                          if (!n.isRead) markAsRead(n.id);
                          if (n.link) {
                            navigate(n.link);
                            setIsNotifOpen(false);
                          }
                        }}
                      />
                    ))
                  )}
                </div>
                <DevicePushSettings />
              </div>
            )}
          </div>

          {isSuperAdmin && (
            <button
              type="button"
              onClick={() =>
                navigate(
                  window.location.pathname.startsWith('/super-admin')
                    ? '/admin/dashboard'
                    : '/super-admin/dashboard'
                )
              }
              title={
                window.location.pathname.startsWith('/super-admin')
                  ? 'Basculer vers Espace Commercial'
                  : 'Basculer vers Console Technique'
              }
              className="hidden md:flex h-8 w-8 items-center justify-center rounded-full text-[#52525B] hover:bg-[#F1F2F4] hover:text-[#171717] transition-colors cursor-pointer"
            >
              <ArrowRightLeft className="h-[15px] w-[15px]" />
            </button>
          )}
        </div>

        {/* Pilule Profil Utilisateur blanche (exact Finexy) */}
        {isSignedIn && user ? (
          <Dropdown
            trigger={
              <div className="flex items-center gap-2.5 rounded-full border border-[#E8EAED] bg-white pl-1.5 pr-3 py-1.5 hover:border-[#D5D9E0] transition-colors shadow-2xs">
                <Avatar name={user.fullName} src={user.imageUrl} size="sm" status="online" />
                <div className="hidden sm:flex flex-col text-left min-w-0 max-w-[145px]">
                  <span className="text-[12.5px] font-semibold text-[#171717] leading-tight truncate">
                    {user.fullName}
                  </span>
                  <span className="text-[10.5px] text-[#6B7280] truncate">
                    {user.email || roleBadgeLabel}
                  </span>
                </div>
                <ChevronDown className="hidden sm:block h-3.5 w-3.5 text-[#9CA3AF] shrink-0" />
              </div>
            }
            items={profileMenuItems}
            align="right"
          />
        ) : (
          <div className="rounded-full border border-[#E8EAED] bg-white px-3.5 py-2 text-xs font-medium text-[#6B7280]">
            Non authentifié
          </div>
        )}
      </div>
    </header>
  );
}
