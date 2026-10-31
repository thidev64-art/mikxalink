import React from 'react';
import { useAuthUser } from '@/hooks/useAuthUser';
import { useApiHealth } from '@/hooks/useApiHealth';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { StatusIndicator } from '@/components/ui/StatusIndicator';
import { IconButton } from '@/components/ui/IconButton';
import {
  MenuIcon,
  CloseIcon,
  SearchIcon,
  NotificationIcon,
  NetworkOnlineIcon,
} from '@/components/icons';
import { LogOut } from 'lucide-react';

export interface NavbarProps {
  onToggleSidebar?: () => void;
  isSidebarOpen?: boolean;
}

export function Navbar({ onToggleSidebar, isSidebarOpen }: NavbarProps): React.JSX.Element {
  const { user, isSuperAdmin, isVendor, signOut, isSignedIn } = useAuthUser();
  const { status: healthStatus } = useApiHealth(20000);

  const getApiIndicator = () => {
    switch (healthStatus) {
      case 'online':
        return <StatusIndicator status="online" text="API Opérationnelle" ping size="sm" />;
      case 'offline':
        return <StatusIndicator status="offline" text="API Déconnectée" size="sm" />;
      default:
        return <StatusIndicator status="pending" text="Contrôle..." ping size="sm" />;
    }
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-tikwifi-gray-border bg-white/95 px-4 backdrop-blur sm:px-6">
      {/* Côté gauche : Logo mobile & barre de recherche rapide */}
      <div className="flex items-center gap-4">
        {onToggleSidebar && (
          <button
            onClick={onToggleSidebar}
            className="rounded-lg p-2 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 lg:hidden focus:outline-none"
            aria-label="Ouvrir le menu de navigation"
          >
            {isSidebarOpen ? <CloseIcon className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}
          </button>
        )}

        {/* Logo mobile uniquement */}
        <div className="flex items-center gap-2 lg:hidden">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-400 text-neutral-950 font-bold">
            <NetworkOnlineIcon className="h-4 w-4" />
          </div>
          <span className="font-bold text-neutral-900">TikWiFi</span>
        </div>

        {/* Barre de recherche (desktop) style Pinterest NexaVerse / NeuroDash */}
        <div className="hidden md:flex items-center gap-2 rounded-xl bg-neutral-100/80 px-3 py-1.5 border border-transparent focus-within:border-amber-400 focus-within:bg-white focus-within:ring-2 focus-within:ring-amber-400/20 transition-all w-72">
          <SearchIcon className="h-4 w-4 text-neutral-400" />
          <input
            type="text"
            placeholder="Rechercher lot, ticket, routeur..."
            className="w-full bg-transparent text-xs text-neutral-800 placeholder-neutral-400 outline-none"
          />
          <kbd className="hidden lg:inline-block rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-neutral-400">
            ⌘K
          </kbd>
        </div>
      </div>

      {/* Côté droit : Statut API, Cloche notifications, Profil & Déconnexion */}
      <div className="flex items-center gap-3">
        {/* Indicateur de santé API en temps réel */}
        <div className="hidden sm:flex items-center gap-2 rounded-full border border-tikwifi-gray-border bg-neutral-50 px-3 py-1">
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
          <div className="flex items-center gap-3 pl-2 border-l border-tikwifi-gray-border">
            <div className="hidden md:flex flex-col text-right">
              <span className="text-xs font-bold text-neutral-900 leading-tight">
                {user.fullName}
              </span>
              <span className="text-[11px] text-tikwifi-gray-text">{user.email || 'Sans email'}</span>
            </div>

            {isSuperAdmin && (
              <Badge variant="yellow" size="sm">
                Super Admin
              </Badge>
            )}
            {isVendor && (
              <Badge variant="black" size="sm">
                Vendeur
              </Badge>
            )}

            <Avatar
              name={user.fullName}
              src={user.imageUrl}
              size="sm"
              status="online"
            />

            <IconButton
              icon={LogOut}
              variant="ghost"
              size="sm"
              ariaLabel="Se déconnecter"
              onClick={signOut}
              className="text-neutral-400 hover:text-red-600 hover:bg-red-50"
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
