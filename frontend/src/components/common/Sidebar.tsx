import { NavLink } from 'react-router-dom';
import { cn } from '@/lib/utils';
import {
  LayoutDashboard,
  MapPin,
  Store,
  Users,
  Receipt,
  Layers,
  Ticket,
  Calculator,
  Percent,
  Router,
  Settings,
  ShieldCheck,
} from 'lucide-react';

export interface SidebarProps {
  isOpen?: boolean;
  onClose?: () => void;
}

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

const navSections: { title: string; items: NavItem[] }[] = [
  {
    title: 'Supervision',
    items: [
      { name: 'Vue d\'ensemble', href: '/admin/dashboard', icon: LayoutDashboard },
      { name: 'Comptabilité & Trésorerie', href: '/admin/accounting', icon: Calculator },
    ],
  },
  {
    title: 'Opérations Commerciales',
    items: [
      { name: 'Lots de Tickets', href: '/admin/batches', icon: Layers },
      { name: 'Tickets Physiques', href: '/admin/tickets', icon: Ticket },
      { name: 'Commissions Vendeurs', href: '/admin/commissions', icon: Percent },
    ],
  },
  {
    title: 'Réseau & Infrastructure',
    items: [
      { name: 'Routeurs MikroTik', href: '/admin/routers', icon: Router },
      { name: 'Zones Wi-Fi', href: '/admin/wifi-zones', icon: MapPin },
      { name: 'Points de Vente', href: '/admin/points-of-sale', icon: Store },
    ],
  },
  {
    title: 'Catalogue & Acteurs',
    items: [
      { name: 'Forfaits Hotspot', href: '/admin/plans', icon: Receipt },
      { name: 'Équipe Vendeurs', href: '/admin/vendors', icon: Users },
      { name: 'Paramètres Système', href: '/admin/settings', icon: Settings },
    ],
  },
];

export function Sidebar({ isOpen, onClose }: SidebarProps) {
  return (
    <>
      {/* Overlay mobile */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-sm lg:hidden transition-opacity"
        />
      )}

      {/* Sidebar container */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white transition-transform duration-200 ease-in-out lg:static lg:translate-x-0',
          isOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        {/* En-tête mobile de la sidebar */}
        <div className="flex h-16 items-center px-6 border-b border-slate-100 lg:hidden">
          <span className="text-base font-bold text-slate-900">Menu Principal</span>
        </div>

        {/* Liste de navigation structurée */}
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {navSections.map((section) => (
            <div key={section.title}>
              <h4 className="px-3 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                {section.title}
              </h4>
              <ul className="space-y-1">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <NavLink
                        to={item.href}
                        onClick={onClose}
                        className={({ isActive }) =>
                          cn(
                            'group flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                            isActive
                              ? 'bg-brand-50 text-brand-700 font-semibold'
                              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                          )
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <div className="flex items-center gap-3">
                              <Icon
                                className={cn(
                                  'h-4 w-4 transition-colors',
                                  isActive
                                    ? 'text-brand-600'
                                    : 'text-slate-400 group-hover:text-slate-600'
                                )}
                              />
                              <span>{item.name}</span>
                            </div>
                            {item.badge && (
                              <span className="rounded-full bg-brand-100 px-2 py-0.5 text-xs font-semibold text-brand-700">
                                {item.badge}
                              </span>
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

        {/* Pied de sidebar : indicateur de sécurité & rôle */}
        <div className="p-4 border-t border-slate-100 bg-slate-50/50">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-emerald-600 flex-shrink-0" />
            <div className="truncate">
              <span className="font-medium text-slate-700 block">Environnement Sécurisé</span>
              <span>TikWiFi v1.0 • Backend v2.15</span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
