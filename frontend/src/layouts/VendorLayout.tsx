import { useState } from 'react';
import { Outlet, NavLink } from 'react-router-dom';
import { Navbar } from '@/components/common/Navbar';
import { ClerkMissingBanner } from '@/components/common/ClerkMissingBanner';
import { cn } from '@/lib/utils';
import { Store, Layers, Ticket, AlertCircle, Percent, User, LayoutDashboard } from 'lucide-react';

const vendorNavItems = [
  { name: 'Tableau de bord', href: '/vendor/dashboard', icon: LayoutDashboard },
  { name: 'Mes Points de Vente', href: '/vendor/points-of-sale', icon: Store },
  { name: 'Mes Lots', href: '/vendor/batches', icon: Layers },
  { name: 'Mes Tickets', href: '/vendor/tickets', icon: Ticket },
  { name: 'Mes Commissions', href: '/vendor/commissions', icon: Percent },
  { name: 'Déclarer un Écart', href: '/vendor/discrepancies', icon: AlertCircle },
  { name: 'Mon Profil', href: '/vendor/profile', icon: User },
];

export function VendorLayout() {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <ClerkMissingBanner />
      <Navbar
        onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
        isSidebarOpen={isSidebarOpen}
      />

      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar Vendeur */}
        <aside
          className={cn(
            'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-200 ease-in-out lg:static lg:translate-x-0',
            isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
          )}
        >
          <div className="flex h-16 items-center px-6 border-b border-slate-100 lg:hidden">
            <span className="text-base font-bold text-slate-900">Espace Vendeur</span>
          </div>

          <div className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
            <div className="px-3 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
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
                    cn(
                      'group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-brand-50 text-brand-700 font-semibold'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    )
                  }
                >
                  <Icon className="h-4 w-4 text-slate-400 group-hover:text-slate-600" />
                  <span>{item.name}</span>
                </NavLink>
              );
            })}
          </div>
        </aside>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="max-w-7xl mx-auto">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
