import { useAuthUser } from '@/hooks/useAuthUser';
import { useApiHealth } from '@/hooks/useApiHealth';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { LogOut, Wifi, Menu, X, Activity } from 'lucide-react';

export interface NavbarProps {
  onToggleSidebar?: () => void;
  isSidebarOpen?: boolean;
}

export function Navbar({ onToggleSidebar, isSidebarOpen }: NavbarProps) {
  const { user, isSuperAdmin, isVendor, signOut, isSignedIn } = useAuthUser();
  const { status: healthStatus } = useApiHealth(20000);

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6">
      {/* Côté gauche : Logo et bascule mobile */}
      <div className="flex items-center gap-3">
        {onToggleSidebar && (
          <button
            onClick={onToggleSidebar}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800 lg:hidden focus:outline-none"
            aria-label="Ouvrir le menu de navigation"
          >
            {isSidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        )}

        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-white shadow-sm">
            <Wifi className="h-5 w-5" />
          </div>
          <div>
            <span className="text-lg font-bold tracking-tight text-slate-900">TikWiFi</span>
            <span className="hidden sm:inline-block ml-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Admin
            </span>
          </div>
        </div>
      </div>

      {/* Côté droit : Statut API, Profil et Déconnexion */}
      <div className="flex items-center gap-3">
        {/* Indicateur de connectivité API Backend réelle */}
        <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-slate-200 bg-slate-50 text-xs text-slate-600">
          <Activity className="h-3.5 w-3.5 text-slate-400" />
          <span>API :</span>
          {healthStatus === 'online' && (
            <span className="flex items-center gap-1 font-medium text-emerald-600">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              Connectée
            </span>
          )}
          {healthStatus === 'offline' && (
            <span className="flex items-center gap-1 font-medium text-rose-600">
              <span className="h-2 w-2 rounded-full bg-rose-500" />
              Hors ligne
            </span>
          )}
          {healthStatus === 'checking' && (
            <span className="flex items-center gap-1 text-slate-400">
              <span className="h-2 w-2 rounded-full bg-slate-300 animate-ping" />
              Test...
            </span>
          )}
        </div>

        {/* Profil utilisateur ou état de session */}
        {isSignedIn && user ? (
          <div className="flex items-center gap-3 pl-2 border-l border-slate-200">
            <div className="hidden md:flex flex-col text-right">
              <span className="text-sm font-medium text-slate-900 leading-tight">{user.fullName}</span>
              <span className="text-xs text-slate-500">{user.email || 'Sans email'}</span>
            </div>

            {isSuperAdmin && <Badge variant="success">Super Admin</Badge>}
            {isVendor && <Badge variant="info">Vendeur</Badge>}

            {user.imageUrl ? (
              <img
                src={user.imageUrl}
                alt={user.fullName}
                className="h-8 w-8 rounded-full border border-slate-200 object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-brand-700 font-semibold text-xs">
                {user.fullName.charAt(0).toUpperCase()}
              </div>
            )}

            <Button
              variant="ghost"
              size="sm"
              onClick={signOut}
              title="Se déconnecter"
              className="text-slate-500 hover:text-rose-600 hover:bg-rose-50"
            >
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Badge variant="outline">Non authentifié</Badge>
          </div>
        )}
      </div>
    </header>
  );
}
