import React from 'react';
import { NavLink } from 'react-router-dom';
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
  NetworkOnlineIcon,
} from '@/components/icons';
import { ShieldCheck } from 'lucide-react';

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
      { name: "Vue d'ensemble", href: '/admin/dashboard', icon: DashboardIcon },
      { name: 'Comptabilité & Trésorerie', href: '/admin/accounting', icon: FinanceIcon },
    ],
  },
  {
    title: 'Opérations Commerciales',
    items: [
      { name: 'Lots de Tickets', href: '/admin/batches', icon: BatchIcon },
      { name: 'Tickets Physiques', href: '/admin/tickets', icon: TicketIcon },
      { name: 'Commissions Vendeurs', href: '/admin/commissions', icon: CommissionIcon },
    ],
  },
  {
    title: 'Réseau & Infrastructure',
    items: [
      { name: 'Routeurs MikroTik', href: '/admin/routers', icon: RouterIcon },
      { name: 'Zones Wi-Fi', href: '/admin/wifi-zones', icon: WifiZoneIcon },
      { name: 'Points de Vente', href: '/admin/points-of-sale', icon: PosIcon },
    ],
  },
  {
    title: 'Catalogue & Acteurs',
    items: [
      { name: 'Forfaits Hotspot', href: '/admin/plans', icon: PlanIcon },
      { name: 'Équipe Vendeurs', href: '/admin/vendors', icon: VendorIcon },
      { name: 'Paramètres Système', href: '/admin/settings', icon: SettingsIcon },
    ],
  },
];

export function Sidebar({ isOpen, onClose }: SidebarProps): React.JSX.Element {
  return (
    <>
      {/* Overlay mobile */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-neutral-950/40 backdrop-blur-xs lg:hidden transition-opacity"
        />
      )}

      {/* Sidebar container */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-tikwifi-gray-border bg-white transition-transform duration-200 ease-in-out lg:static lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand header */}
        <div className="flex h-16 items-center gap-3 px-5 border-b border-tikwifi-gray-border">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400 text-neutral-950 font-black shadow-xs">
            <NetworkOnlineIcon className="h-5 w-5 stroke-[2.5]" />
          </div>
          <div>
            <span className="text-base font-black tracking-tight text-neutral-900">
              TikWiFi
            </span>
            <span className="ml-1.5 rounded bg-neutral-900 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-400">
              Admin
            </span>
          </div>
        </div>

        {/* Navigation list */}
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {navSections.map((section) => (
            <div key={section.title}>
              <h4 className="px-3 text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-2">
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
                          `group flex items-center justify-between rounded-xl px-3 py-2 text-sm font-medium transition-all ${
                            isActive
                              ? 'bg-amber-400/20 text-neutral-950 font-bold border-l-4 border-amber-400 pl-2.5'
                              : 'text-neutral-600 hover:bg-neutral-100/70 hover:text-neutral-900'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <div className="flex items-center gap-2.5">
                              <Icon
                                className={`h-4 w-4 transition-colors ${
                                  isActive
                                    ? 'text-neutral-950 stroke-[2.5]'
                                    : 'text-neutral-400 group-hover:text-neutral-700'
                                }`}
                              />
                              <span>{item.name}</span>
                            </div>
                            {item.badge && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-neutral-900">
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

        {/* Footer info */}
        <div className="p-4 border-t border-tikwifi-gray-border bg-neutral-50/70">
          <div className="flex items-center gap-2.5 text-xs text-neutral-500">
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
            <div className="truncate">
              <span className="font-semibold text-neutral-800 block">Environnement Sécurisé</span>
              <span className="text-[11px] text-neutral-500">TikWiFi v1.0 • Backend v2.16</span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
