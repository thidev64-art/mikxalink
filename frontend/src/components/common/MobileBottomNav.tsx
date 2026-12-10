import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Ticket,
  Layers,
  Wallet,
  User,
  Router,
  ReceiptText,
  Menu,
  Activity,
  ShieldCheck,
  Server,
} from 'lucide-react';
import type { UserRole } from '@/types/auth';
import { cn } from '@/lib/utils';

interface MobileNavItem {
  label: string;
  href?: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
}

export interface MobileBottomNavProps {
  role: UserRole;
  onOpenMenu: () => void;
}

/**
 * Dock mobile flottant Noir `#171717` + pilule active Orange `#F07824` (harmonisé Finexy + bb674889).
 */
export function MobileBottomNav({ role, onOpenMenu }: MobileBottomNavProps): React.JSX.Element {
  const items: MobileNavItem[] =
    role === 'vendor'
      ? [
          { label: 'Accueil', href: '/vendor/dashboard', icon: LayoutDashboard },
          { label: 'Tickets', href: '/vendor/tickets', icon: Ticket },
          { label: 'Lots', href: '/vendor/batches', icon: Layers },
          { label: 'Gains', href: '/vendor/commissions', icon: Wallet },
          { label: 'Profil', href: '/vendor/profile', icon: User },
        ]
      : role === 'super_admin'
        ? [
            { label: 'Santé', href: '/super-admin/dashboard', icon: LayoutDashboard },
            { label: 'API', href: '/super-admin/api-endpoints', icon: Server },
            { label: 'Sécurité', href: '/super-admin/security', icon: ShieldCheck },
            { label: 'Logs', href: '/super-admin/logs', icon: Activity },
            { label: 'Menu', icon: Menu, onClick: onOpenMenu },
          ]
        : [
            { label: 'Accueil', href: '/admin/dashboard', icon: LayoutDashboard },
            { label: 'Routeurs', href: '/admin/routers', icon: Router },
            { label: 'Lots', href: '/admin/batches', icon: Layers },
            { label: 'Ventes', href: '/admin/sales', icon: ReceiptText },
            { label: 'Menu', icon: Menu, onClick: onOpenMenu },
          ];

  return (
    <nav
      aria-label="Navigation rapide mobile"
      className="no-print fixed bottom-3 inset-x-3 z-30 lg:hidden flex justify-center pointer-events-none"
    >
      <div className="pointer-events-auto flex items-center justify-around gap-1 w-full max-w-md rounded-full bg-[#171717]/95 backdrop-blur-md px-2 py-1.5 shadow-floating border border-white/10">
        {items.map((item) => {
          const Icon = item.icon;
          if (!item.href) {
            return (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className="flex flex-col items-center justify-center gap-0.5 px-3 py-1.5 rounded-full text-neutral-400 hover:text-white transition-colors cursor-pointer"
              >
                <Icon className="h-4 w-4" />
                <span className="text-[10px] font-semibold">{item.label}</span>
              </button>
            );
          }

          return (
            <NavLink
              key={item.href}
              to={item.href}
              className={({ isActive }) =>
                cn(
                  'flex items-center justify-center gap-1.5 rounded-full transition-all duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94]',
                  isActive
                    ? 'bg-[#F07824] text-white px-3.5 py-2 shadow-orange'
                    : 'flex-col gap-0.5 px-2.5 py-1.5 text-neutral-400 hover:text-white'
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className={cn('text-[10px] font-semibold', isActive && 'text-[11px] font-bold')}>
                    {item.label}
                  </span>
                </>
              )}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
