import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthUser } from '@/hooks/useAuthUser';
import { useApiHealth } from '@/hooks/useApiHealth';
import { useNotifications } from '@/hooks/useNotifications';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { StatusIndicator } from '@/components/ui/StatusIndicator';
import { Dropdown } from '@/components/ui/Dropdown';
import {
  MenuIcon,
  CloseIcon,
  NotificationIcon,
  NetworkOnlineIcon,
} from '@/components/icons';
import {
  LogOut,
  ArrowRightLeft,
  User as UserIcon,
  Check,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
} from 'lucide-react';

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
  const navigate = useNavigate();
  const { user, isSuperAdmin, role, signOut, isSignedIn } = useAuthUser();
  const { status: healthStatus } = useApiHealth(20000);
  const { notifications, unreadCount, markAsRead, markAllAsRead } = useNotifications(15000);
  const [isNotifOpen, setIsNotifOpen] = useState<boolean>(false);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setIsNotifOpen(false);
      }
    }
    if (isNotifOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isNotifOpen]);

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
        <div className="relative" ref={notifRef}>
          <button
            onClick={() => setIsNotifOpen(!isNotifOpen)}
            className="relative rounded-lg p-2 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 focus:outline-none transition-colors"
            aria-label="Notifications"
          >
            <NotificationIcon className="h-5 w-5" />
            {unreadCount > 0 ? (
              <span className="absolute -top-1 -right-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-black text-slate-950 ring-2 ring-white">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            ) : null}
          </button>

          {isNotifOpen && (
            <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl border border-slate-200 bg-white shadow-2xl z-50 overflow-hidden animate-in fade-in">
              <div className="p-3.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900 uppercase tracking-wider">Notifications</span>
                  {unreadCount > 0 && (
                    <Badge variant="yellow" size="sm">
                      {unreadCount} non lue{unreadCount > 1 ? 's' : ''}
                    </Badge>
                  )}
                </div>
                {unreadCount > 0 && (
                  <button
                    onClick={() => markAllAsRead()}
                    className="text-[11px] font-bold text-amber-700 hover:text-amber-900 flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Tout marquer lu
                  </button>
                )}
              </div>

              <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                {notifications.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    Aucune notification pour le moment.
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => {
                        if (!n.isRead) markAsRead(n.id);
                        if (n.link) {
                          navigate(n.link);
                          setIsNotifOpen(false);
                        }
                      }}
                      className={`p-3.5 hover:bg-slate-50 transition-colors cursor-pointer flex gap-3 ${
                        !n.isRead ? 'bg-amber-50/40' : ''
                      }`}
                    >
                      <div className="shrink-0 mt-0.5">
                        {n.type === 'discrepancy_declared' ||
                        n.type === 'discrepancy_rejected' ||
                        n.type === 'router_unreachable' ||
                        n.type === 'walled_garden_sync_failed' ||
                        n.type === 'payment_failed' ||
                        n.type === 'withdrawal_rejected' ||
                        n.type === 'ticket_revoked' ||
                        n.type === 'ticket_expired' ? (
                          <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-900 flex items-center justify-center">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                          </div>
                        ) : n.type === 'discrepancy_resolved' ||
                          n.type === 'payment_confirmed' ||
                          n.type === 'withdrawal_paid' ||
                          n.type === 'withdrawal_approved' ||
                          n.type === 'batch_assigned' ||
                          n.type === 'ticket_first_used' ? (
                          <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-900 flex items-center justify-center">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          </div>
                        ) : n.type === 'discrepancy_in_review' || n.type === 'withdrawal_requested' ? (
                          <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-900 flex items-center justify-center">
                            <Clock className="w-3.5 h-3.5 text-blue-600" />
                          </div>
                        ) : (
                          <div className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
                            <Info className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <p className={`text-xs ${!n.isRead ? 'font-bold text-slate-900' : 'font-semibold text-slate-700'}`}>
                            {n.title}
                          </p>
                          {!n.isRead && (
                            <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5 leading-relaxed">
                          {n.message}
                        </p>
                        <span className="text-[10px] text-slate-400 font-medium mt-1 block">
                          {new Date(n.createdAt).toLocaleDateString('fr-FR', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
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
