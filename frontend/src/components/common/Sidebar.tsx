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
} from '@/components/icons';
import { ShieldCheck } from 'lucide-react';
import { MikxaLinkLogo } from '@/components/brand/MikxaLinkLogo';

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
      { name: 'Statistiques', href: '/admin/statistics', icon: FinanceIcon },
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
          className="fixed inset-0 z-40 bg-[#171717]/40 backdrop-blur-[4px] lg:hidden animate-backdrop-in"
        />
      )}

      {/* Sidebar container */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-[#E8EAED] bg-white transition-transform duration-200 ease-in-out lg:static lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand header */}
        <div className="flex h-16 items-center justify-between gap-2 px-5 border-b border-[#E4E7EC]">
          <MikxaLinkLogo size="sm" theme="light" />
          <span className="rounded-full bg-[#0B0B0E] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#F5B841]">
            Admin
          </span>
        </div>

        {/* Navigation list */}
        <div className="no-scrollbar flex-1 overflow-y-auto px-3 py-4 space-y-6">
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
                              ? 'bg-brand-cobalt text-white font-bold shadow-cobalt'
                              : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <div className="flex items-center gap-2.5">
                              <Icon
                                className={`h-4 w-4 transition-colors ${
                                  isActive
                                    ? 'text-white stroke-[2.2]'
                                    : 'text-ink-muted group-hover:text-ink-primary'
                                }`}
                              />
                              <span>{item.name}</span>
                            </div>
                            {item.badge && (
                              <span className="rounded-full bg-[#FFF4EB] px-2 py-0.5 text-[11px] font-bold text-brand-cobalt">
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
              <span className="text-[11px] text-neutral-500">MIKXALINK v1.0 • MikroTik Core</span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
