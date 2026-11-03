import React from 'react';
import { useAuthUser } from '@/hooks/useAuthUser';
import { useApiHealth } from '@/hooks/useApiHealth';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { StatusIndicator } from '@/components/ui/StatusIndicator';
import { IconButton } from '@/components/ui/IconButton';
import { Dropdown } from '@/components/ui/Dropdown';
import {
  MenuIcon,
  CloseIcon,
  NotificationIcon,
  NetworkOnlineIcon,
} from '@/components/icons';
import { LogOut, ArrowRightLeft, User as UserIcon } from 'lucide-react';

export interface AppNavbarProps {
  onToggleSidebar?: () => void;
  isSidebarOpen?: boolean;
  breadcrumbs?: Array<{ label: string; href?: string }>;
  title?: string;
}

export function AppNavbar({
  onToggleSidebar,
  isSidebarOpen,
  title,
}: AppNavbarProps): React.JSX.Element {
  const { user, isSuperAdmin, role, signOut, isSignedIn } = useAuthUser();
  const { status: healthStatus } = useApiHealth(20000);

  const getApiIndicator = () => {
    switch (healthStatus) {
      case 'online':
        return <StatusIndicator status="online" label="API Opérationnelle" ping size="sm" />;
      case 'offline':
        return <StatusIndicator status="offline" label="API Déconnectée" size="sm" />;
      default:
        return <StatusIndicator status="pending" label="Test API..." ping size="sm" />;
    }
  };

  const getRoleBadge = () => {
    if (role === 'super_admin') {
      return <Badge variant="yellow" size="sm">Super Admin</Badge>;
    }
    if (role === 'vendor') {
      return <Badge variant="black" size="sm">Vendeur</Badge>;
    }
    return <Badge variant="outline" size="sm">Admin Ops</Badge>;
  };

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
              ? 'Basculer vers Espace Commercial (Admin)'
              : 'Basculer vers Espace Technique (Super Admin)',
            icon: ArrowRightLeft,
            onClick: () => {
              window.location.href = window.location.pathname.startsWith('/super-admin')
                ? '/admin/dashboard'
                : '/super-admin/dashboard';
            },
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
    <header className="h-16 shrink-0 border-b border-tikwifi-gray-border bg-white flex items-center justify-between px-4 sm:px-6 z-20">
      {/* Côté gauche : Bascule mobile & Titre contextuel */}
      <div className="flex items-center gap-3 sm:gap-4 min-w-0">
        {onToggleSidebar && (
          <button
            onClick={onToggleSidebar}
            className="rounded-lg p-2 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 lg:hidden focus:outline-none shrink-0"
            aria-label="Ouvrir le menu de navigation"
          >
            {isSidebarOpen ? <CloseIcon className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}
          </button>
        )}

        {/* Logo mobile uniquement */}
        <div className="flex items-center gap-2 lg:hidden shrink-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-400 text-neutral-950 font-bold">
            <NetworkOnlineIcon className="h-4 w-4" />
          </div>
          <span className="font-bold text-neutral-900 text-sm">TikWiFi</span>
        </div>

        {/* Titre contextuel de l'espace */}
        {title && (
          <div className="hidden sm:block truncate">
            <h2 className="text-sm font-bold text-neutral-900 truncate">{title}</h2>
          </div>
        )}
      </div>

      {/* Côté droit : Statut API, Cloche notifications, Profil & Déconnexion */}
      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
        {/* Indicateur de santé API en temps réel */}
        <div className="hidden md:flex items-center gap-2 rounded-full border border-tikwifi-gray-border bg-neutral-50/80 px-3 py-1">
          {getApiIndicator()}
        </div>

        {/* Notifications */}
        <div className="relative">
          <IconButton
            icon={NotificationIcon}
            variant="ghost"
            size="sm"
            ariaLabel="Notifications"
            className="text-neutral-500 hover:text-neutral-900"
          />
          <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-white" />
        </div>

        {/* Profil utilisateur ou état de session */}
        {isSignedIn && user ? (
          <div className="flex items-center gap-2.5 pl-2 sm:pl-3 border-l border-tikwifi-gray-border">
            <div className="hidden lg:flex flex-col text-right">
              <span className="text-xs font-bold text-neutral-900 leading-tight">
                {user.fullName}
              </span>
              <span className="text-[10px] text-tikwifi-gray-text">{user.email || 'Sans email'}</span>
            </div>

            {getRoleBadge()}

            {/* Menu profil déroulant */}
            <Dropdown
              trigger={
                <div className="flex items-center gap-1 cursor-pointer">
                  <Avatar
                    name={user.fullName}
                    src={user.imageUrl}
                    size="sm"
                    status="online"
                  />
                </div>
              }
              items={profileMenuItems}
              align="right"
            />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Badge variant="outline" size="sm">
              Non authentifié
            </Badge>
          </div>
        )}
      </div>
    </header>
  );
}
