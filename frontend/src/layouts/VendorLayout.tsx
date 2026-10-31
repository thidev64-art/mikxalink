import React, { useState } from 'react';
import { Outlet, NavLink } from 'react-router-dom';
import { Navbar } from '@/components/common/Navbar';
import { ClerkMissingBanner } from '@/components/common/ClerkMissingBanner';
import { ToastProvider } from '@/components/ui/Toast';
import {
  DashboardIcon,
  PosIcon,
  BatchIcon,
  TicketIcon,
  CommissionIcon,
  ProfileIcon,
  NetworkOnlineIcon,
} from '@/components/icons';
import { AlertCircle, ShieldCheck } from 'lucide-react';

const vendorNavItems = [
  { name: 'Tableau de bord', href: '/vendor/dashboard', icon: DashboardIcon },
  { name: 'Mes Points de Vente', href: '/vendor/points-of-sale', icon: PosIcon },
  { name: 'Mes Lots', href: '/vendor/batches', icon: BatchIcon },
  { name: 'Mes Tickets', href: '/vendor/tickets', icon: TicketIcon },
  { name: 'Mes Commissions', href: '/vendor/commissions', icon: CommissionIcon },
  { name: 'Déclarer un Écart', href: '/vendor/discrepancies', icon: AlertCircle },
  { name: 'Mon Profil', href: '/vendor/profile', icon: ProfileIcon },
];

export function VendorLayout(): React.JSX.Element {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  return (
    <ToastProvider>
      <div className="min-h-screen bg-tikwifi-gray-bg flex flex-col font-sans text-neutral-900 antialiased">
        <ClerkMissingBanner />
        <Navbar
          onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
          isSidebarOpen={isSidebarOpen}
        />

        <div className="flex flex-1 overflow-hidden">
          {/* Sidebar Vendeur */}
          <aside
            className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-tikwifi-gray-border bg-white transition-transform duration-200 ease-in-out lg:static lg:translate-x-0 ${
              isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
            }`}
          >
            {/* Mobile Header */}
            <div className="flex h-16 items-center gap-3 px-5 border-b border-tikwifi-gray-border lg:hidden">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-neutral-900 text-amber-400 font-bold">
                <NetworkOnlineIcon className="h-4 w-4" />
              </div>
              <span className="font-bold text-neutral-900">Espace Vendeur</span>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              <div className="px-3 text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-2">
                Menu Vendeur
              </div>
              {vendorNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.href}
                    to={item.href}
                    onClick={() => setIsSidebarOpen(false)}
                    className={({ isActive }) =>
                      `group flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-all ${
                        isActive
                          ? 'bg-amber-400/20 text-neutral-950 font-bold border-l-4 border-amber-400 pl-2.5'
                          : 'text-neutral-600 hover:bg-neutral-100/70 hover:text-neutral-900'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4 text-neutral-400 group-hover:text-neutral-700" />
                    <span>{item.name}</span>
                  </NavLink>
                );
              })}
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-tikwifi-gray-border bg-neutral-50/70">
              <div className="flex items-center gap-2.5 text-xs text-neutral-500">
                <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                <div className="truncate">
                  <span className="font-semibold text-neutral-800 block">Session Vendeur</span>
                  <span className="text-[11px] text-neutral-500">Isolation Tenant Active</span>
                </div>
              </div>
            </div>
          </aside>

          <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
            <div className="max-w-7xl mx-auto">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
