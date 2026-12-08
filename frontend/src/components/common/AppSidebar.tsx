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
import {
  ShieldCheck,
  Server,
  Database,
  Activity,
  AlertTriangle,
  AlertCircle,
  User,
  ArrowRightLeft,
  FolderSearch,
  Palette,
  ReceiptText,
  Users,
} from 'lucide-react';
import { useAuthUser } from '@/hooks/useAuthUser';
import type { UserRole } from '@/types/auth';

export interface AppSidebarProps {
  role?: UserRole;
  isOpen?: boolean;
  onClose?: () => void;
}

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

// ---------------------------------------------------------------------------
// 1. Navigation SUPER ADMIN — PROPRIÉTAIRE TECHNIQUE & DEVOPS
// ---------------------------------------------------------------------------
const superAdminSections: NavSection[] = [
  {
    title: 'Supervision Plateforme',
    items: [
      { name: 'Santé & Diagnostic', href: '/super-admin/dashboard', icon: DashboardIcon },
      { name: 'API & Endpoints', href: '/super-admin/api-endpoints', icon: Server },
      { name: 'Services & Dépendances', href: '/super-admin/services', icon: Database },
      { name: 'WireGuard VPN', href: '/super-admin/wireguard', icon: RouterIcon },
    ],
  },
  {
    title: 'Sécurité & Diagnostic',
    items: [
      { name: 'Événements & Sécurité', href: '/super-admin/security', icon: ShieldCheck },
      { name: 'Logs Applicatifs', href: '/super-admin/logs', icon: Activity },
      { name: 'Alertes & Incidents', href: '/super-admin/incidents', icon: AlertTriangle },
    ],
  },
  {
    title: 'Système & Config',
    items: [
      { name: 'Paramètres Plateforme', href: '/super-admin/settings', icon: SettingsIcon },
    ],
  },
];

// ---------------------------------------------------------------------------
// 2. Navigation ADMIN OPÉRATIONNEL — GESTION COMMERCIALE & RÉSEAU
// ---------------------------------------------------------------------------
const adminSections: NavSection[] = [
  {
    title: 'Pilotage Commercial',
    items: [
      { name: 'Tableau de Bord', href: '/admin/dashboard', icon: DashboardIcon },
      { name: 'Ventes & Transactions', href: '/admin/sales', icon: ReceiptText },
      { name: 'Clients', href: '/admin/customers', icon: Users },
      { name: 'Trésorerie & Encaissements', href: '/admin/accounting', icon: FinanceIcon },
      { name: 'Commissions & Retraits', href: '/admin/commissions', icon: CommissionIcon },
    ],
  },
  {
    title: 'Distribution Tickets',
    items: [
      { name: 'Lots de Tickets', href: '/admin/batches', icon: BatchIcon },
      { name: 'Écarts Vendeurs', href: '/admin/discrepancies', icon: AlertCircle },
      { name: 'Gestion des Tickets', href: '/admin/tickets', icon: TicketIcon },
      { name: 'Config Tickets en ligne', href: '/admin/online-tickets', icon: TicketIcon },
      { name: 'Forfaits Hotspot', href: '/admin/plans', icon: PlanIcon },
    ],
  },
  {
    title: 'Réseau de Vente & Équipements',
    items: [
      { name: 'Points de Vente', href: '/admin/points-of-sale', icon: PosIcon },
      { name: 'Zones Wi-Fi', href: '/admin/wifi-zones', icon: WifiZoneIcon },
      { name: 'Équipe Vendeurs', href: '/admin/vendors', icon: VendorIcon },
      { name: 'Routeurs MikroTik (Parc)', href: '/admin/routers', icon: RouterIcon },
      { name: 'Wallet Garden', href: '/admin/walled-garden', icon: ShieldCheck },
    ],
  },
  {
    title: 'Portails Captifs & Audit',
    items: [
      {
        name: 'Explorateur de fichiers',
        href: '/admin/captive-portals/files',
        icon: FolderSearch,
      },
      {
        name: 'Éditeur de portail',
        href: '/admin/captive-portals/editor',
        icon: Palette,
      },
      {
        name: "Journal d'Audit",
        href: '/admin/audit-logs',
        icon: Activity,
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// 3. Navigation VENDEUR — MOBILE-FIRST & ESPACE PERSONNEL
// ---------------------------------------------------------------------------
const vendorSections: NavSection[] = [
  {
    title: 'Activité Commerciale',
    items: [
      { name: 'Accueil', href: '/vendor/dashboard', icon: DashboardIcon },
      { name: 'Mon Point de Vente', href: '/vendor/points-of-sale', icon: PosIcon },
      { name: 'Mes Tickets', href: '/vendor/tickets', icon: TicketIcon },
      { name: 'Mes Commissions', href: '/vendor/commissions', icon: CommissionIcon },
    ],
  },
  {
    title: 'Support & Compte',
    items: [
      { name: 'Déclarer un Écart', href: '/vendor/discrepancies', icon: AlertCircle },
      { name: 'Mon Profil', href: '/vendor/profile', icon: User },
    ],
  },
];

export function AppSidebar({ role = 'admin', isOpen, onClose }: AppSidebarProps): React.JSX.Element {
  const { isSuperAdmin } = useAuthUser();

  // Choix des sections de navigation selon le profil
  const sections =
    role === 'super_admin'
      ? superAdminSections
      : role === 'vendor'
        ? vendorSections
        : adminSections;

  const roleLabel =
    role === 'super_admin'
      ? 'Tech & Infra'
      : role === 'vendor'
        ? 'Vendeur'
        : 'Admin Commercial';

  const roleBadgeStyle =
    role === 'super_admin'
      ? 'bg-neutral-900 text-amber-400 border-neutral-800'
      : role === 'vendor'
        ? 'bg-neutral-100 text-neutral-800 border-neutral-200'
        : 'bg-amber-100 text-amber-900 border-amber-200';

  return (
    <>
      {/* Overlay mobile avec flou doux */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-neutral-950/40 backdrop-blur-xs lg:hidden transition-opacity"
        />
      )}

      {/* Conteneur Sidebar fixe 100vh */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 h-screen flex-col border-r border-tikwifi-gray-border bg-white transition-transform duration-200 ease-in-out lg:static lg:translate-x-0 shrink-0 ${isOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
      >
        {/* En-tête de marque TikWiFi */}
        <div className="flex h-16 shrink-0 items-center justify-between px-5 border-b border-tikwifi-gray-border bg-white">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-400 text-neutral-950 shadow-xs">
              <NetworkOnlineIcon className="h-5 w-5 stroke-[2.5]" />
            </div>
            <div>
              <span className="text-base font-black tracking-tight text-neutral-900 block leading-none">
                TikWiFi
              </span>
              <span className="text-[10px] font-semibold text-neutral-400 tracking-wider">
                HOTSPOT SAAS
              </span>
            </div>
          </div>

          <span
            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${roleBadgeStyle}`}
          >
            {roleLabel}
          </span>
        </div>

        {/* Liste de navigation scrollable de façon indépendante */}
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {sections.map((section) => (
            <div key={section.title}>
              <h4 className="px-3 text-[10px] font-bold uppercase tracking-wider text-neutral-400 mb-2">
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
                          `group flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition-all ${isActive
                            ? 'bg-amber-400/20 text-neutral-950 font-bold border-l-4 border-amber-400 pl-2.5 shadow-2xs'
                            : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <div className="flex items-center gap-2.5">
                              <Icon
                                className={`h-4 w-4 transition-colors ${isActive
                                    ? 'text-neutral-950 stroke-[2.5]'
                                    : 'text-neutral-400 group-hover:text-neutral-700'
                                  }`}
                              />
                              <span>{item.name}</span>
                            </div>
                            {item.badge && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-neutral-900">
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

        {/* Pied de sidebar : Commutateur d'espace rapide & Rôle */}
        <div className="p-3 border-t border-tikwifi-gray-border bg-neutral-50/70 shrink-0 space-y-2">
          {/* Si Super Admin, permettre de basculer facilement entre Espace Technique et Espace Commercial */}
          {isSuperAdmin && (
            <div className="flex items-center gap-1.5 p-1.5 rounded-lg bg-white border border-tikwifi-gray-border text-[11px]">
              <ArrowRightLeft className="h-3.5 w-3.5 text-neutral-500 shrink-0" />
              <div className="flex-1 truncate">
                <span className="text-neutral-500 block text-[9px] uppercase font-bold tracking-wider">
                  Bascule d'espace
                </span>
                <div className="flex items-center gap-2 mt-0.5 font-bold">
                  {window.location.pathname.startsWith('/super-admin') ? (
                    <button
                      onClick={() => (window.location.href = '/admin/dashboard')}
                      className="text-amber-800 hover:text-amber-950 underline cursor-pointer"
                    >
                      Vers Espace Commercial
                    </button>
                  ) : (
                    <button
                      onClick={() => (window.location.href = '/super-admin/dashboard')}
                      className="text-neutral-900 hover:text-amber-800 underline cursor-pointer"
                    >
                      Vers Espace Technique
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 px-1 text-xs text-neutral-500">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            <div className="truncate">
              <span className="text-[11px] text-neutral-500 block">
                TikWiFi SaaS • v2.16
              </span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

