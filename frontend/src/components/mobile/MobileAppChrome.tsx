import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Ticket,
  Layers,
  Wallet,
  User,
  Router,
  ReceiptText,
  Activity,
  ShieldCheck,
  Server,
  LayoutGrid,
  ArrowRightLeft,
  LogOut,
  Search,
  X,
} from 'lucide-react';
import { useAuthUser } from '@/hooks/useAuthUser';
import { useNotifications } from '@/hooks/useNotifications';
import { NotificationIcon } from '@/components/icons';
import { Avatar } from '@/components/ui/Avatar';
import { NotificationItemCard } from '@/components/ui/NotificationItem';
import { DevicePushSettings } from '@/components/common/DevicePushSettings';
import { getNavSections } from '@/components/common/AppSidebar';
import { IOSSheet, IOSGroup, IOSRow } from './IOSSheet';
import type { UserRole } from '@/types/auth';
import { cn } from '@/lib/utils';

interface TabItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const TABS: Record<'admin' | 'super_admin' | 'vendor', TabItem[]> = {
  admin: [
    { label: 'Accueil', href: '/admin/dashboard', icon: LayoutDashboard },
    { label: 'Routeurs', href: '/admin/routers', icon: Router },
    { label: 'Lots', href: '/admin/batches', icon: Layers },
    { label: 'Ventes', href: '/admin/sales', icon: ReceiptText },
  ],
  super_admin: [
    { label: 'Santé', href: '/super-admin/dashboard', icon: LayoutDashboard },
    { label: 'API', href: '/super-admin/api-endpoints', icon: Server },
    { label: 'Sécurité', href: '/super-admin/security', icon: ShieldCheck },
    { label: 'Logs', href: '/super-admin/logs', icon: Activity },
  ],
  vendor: [
    { label: 'Accueil', href: '/vendor/dashboard', icon: LayoutDashboard },
    { label: 'Tickets', href: '/vendor/tickets', icon: Ticket },
    { label: 'Lots', href: '/vendor/batches', icon: Layers },
    { label: 'Gains', href: '/vendor/commissions', icon: Wallet },
  ],
};

/** Couleurs des pastilles d'icônes du menu, à la manière de l'app Réglages. */
const ICON_COLORS = ['#F07824', '#007AFF', '#34C759', '#5856D6', '#FF9500', '#FF2D55', '#30B0C7', '#AF52DE', '#8E8E93'];

/** Identifiant du conteneur qui défile (WorkspaceCanvas). */
export const APP_SCROLL_ID = 'app-main';

function useScrolled(threshold = 36): boolean {
  const location = useLocation();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const el = document.getElementById(APP_SCROLL_ID);
    if (!el) return;
    const onScroll = () => setScrolled(el.scrollTop > threshold);
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [location.pathname, threshold]);
  return scrolled;
}

/** Habillage « application iOS 26 » du téléphone : en-tête, barre d'onglets en verre et feuilles. */
export function MobileAppChrome({ role }: { role: UserRole }): React.JSX.Element {
  const space: 'admin' | 'super_admin' | 'vendor' =
    role === 'super_admin' ? 'super_admin' : role === 'vendor' ? 'vendor' : 'admin';
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isSuperAdmin, signOut, role: authRole } = useAuthUser();
  const { notifications, unreadCount, markAsRead, markAllAsRead } = useNotifications(180_000);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [menuQuery, setMenuQuery] = useState('');
  const scrolled = useScrolled();

  const sections = useMemo(() => getNavSections(space), [space]);
  const tabs = TABS[space];

  // Titre de la page courante (lien du menu le plus précis)
  const pageTitle = useMemo(() => {
    let best = { len: 0, name: 'Mikxalink' };
    for (const s of sections)
      for (const i of s.items)
        if (location.pathname.startsWith(i.href) && i.href.length > best.len) best = { len: i.href.length, name: i.name };
    return best.name;
  }, [sections, location.pathname]);

  const activeTab = tabs.findIndex((t) => location.pathname.startsWith(t.href));

  // Fermer les feuilles quand on change de page
  useEffect(() => {
    setMenuOpen(false);
    setNotifOpen(false);
  }, [location.pathname]);

  const filtered = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    if (!q) return sections;
    return sections
      .map((s) => ({ ...s, items: s.items.filter((i) => i.name.toLowerCase().includes(q)) }))
      .filter((s) => s.items.length > 0);
  }, [sections, menuQuery]);

  const inSuper = location.pathname.startsWith('/super-admin');
  const roleLabel = authRole === 'super_admin' ? 'Super admin' : authRole === 'vendor' ? 'Vendeur' : 'Admin opérationnel';
  let colorIdx = 0;

  return (
    <>
      {/* ===== En-tête iOS 26 : boutons de verre flottants + titre qui apparaît au défilement ===== */}
      <header className="no-print ios-app fixed inset-x-0 top-0 z-40 lg:hidden pointer-events-none">
        <div
          aria-hidden="true"
          className={cn(
            'ios-topfade absolute inset-x-0 top-0 h-[calc(env(safe-area-inset-top)+76px)] transition-opacity duration-300',
            scrolled ? 'opacity-100' : 'opacity-0'
          )}
        />
        <div className="relative flex items-center justify-between gap-3 px-4 pt-[calc(env(safe-area-inset-top)+10px)]">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Mon compte et menu"
            className="ios-glass pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full active:scale-90 transition-transform"
          >
            {user ? (
              <Avatar name={user.fullName} src={user.imageUrl} size="sm" />
            ) : (
              <User className="h-5 w-5 text-black" />
            )}
          </button>

          <p
            className={cn(
              'min-w-0 flex-1 truncate text-center text-[17px] font-semibold tracking-[-0.02em] text-black transition-all duration-300',
              scrolled ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1'
            )}
          >
            {pageTitle}
          </p>

          <button
            type="button"
            onClick={() => setNotifOpen(true)}
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} non lue(s)` : 'Notifications'}
            className="ios-glass pointer-events-auto relative flex h-11 w-11 items-center justify-center rounded-full text-black active:scale-90 transition-transform"
          >
            <NotificationIcon className="h-[21px] w-[21px]" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#FF3B30] px-1 text-[11px] font-semibold text-white tabular-nums">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* ===== Barre d'onglets iOS 26 « Liquid Glass » ===== */}
      <nav
        aria-label="Onglets"
        className="no-print ios-app fixed inset-x-0 bottom-0 z-40 lg:hidden flex items-end gap-2.5 px-4 pb-[calc(env(safe-area-inset-bottom)+10px)] pointer-events-none"
      >
        <div
          aria-hidden="true"
          className="ios-bottomfade pointer-events-none absolute inset-x-0 bottom-0 h-[calc(env(safe-area-inset-bottom)+96px)]"
        />
        <TabCapsule tabs={tabs} activeIndex={activeTab} />
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label="Tout le menu"
          className={cn(
            'ios-glass pointer-events-auto relative flex h-[62px] w-[62px] shrink-0 items-center justify-center rounded-full active:scale-90 transition-transform',
            activeTab < 0 ? 'text-[#F07824]' : 'text-black'
          )}
        >
          <LayoutGrid className="h-[24px] w-[24px]" strokeWidth={1.9} />
        </button>
      </nav>

      {/* ===== Feuille Menu (compte + toutes les pages) ===== */}
      <IOSSheet open={menuOpen} onClose={() => setMenuOpen(false)} title="Menu">
        {user && (
          <IOSGroup>
            <div className="flex items-center gap-3.5 px-4 py-3.5">
              <Avatar name={user.fullName} src={user.imageUrl} size="lg" />
              <div className="min-w-0">
                <p className="truncate text-[20px] font-semibold tracking-[-0.02em] text-black">{user.fullName}</p>
                <p className="truncate text-[14px] text-[#8E8E93]">{user.email}</p>
                <p className="text-[13px] font-medium text-[#F07824]">{roleLabel}</p>
              </div>
            </div>
          </IOSGroup>
        )}

        <label className="mb-5 flex items-center gap-2 rounded-[12px] bg-[#767680]/[0.12] px-3 py-2">
          <Search className="h-[17px] w-[17px] text-[#8E8E93]" />
          <input
            type="search"
            value={menuQuery}
            onChange={(e) => setMenuQuery(e.target.value)}
            placeholder="Rechercher"
            className="min-w-0 flex-1 bg-transparent text-[17px] text-black placeholder:text-[#8E8E93] focus:outline-none"
          />
          {menuQuery && (
            <button type="button" onClick={() => setMenuQuery('')} aria-label="Effacer">
              <X className="h-4 w-4 text-[#8E8E93]" />
            </button>
          )}
        </label>

        {filtered.map((section) => (
          <IOSGroup key={section.title} header={section.title}>
            {section.items.map((item) => {
              const color = ICON_COLORS[colorIdx++ % ICON_COLORS.length];
              const isActive = location.pathname.startsWith(item.href);
              return (
                <IOSRow
                  key={item.href}
                  icon={item.icon as React.ComponentType<{ className?: string }>}
                  iconBg={color}
                  label={item.name}
                  active={isActive}
                  onClick={() => navigate(item.href)}
                />
              );
            })}
          </IOSGroup>
        ))}
        {filtered.length === 0 && <p className="py-8 text-center text-[15px] text-[#8E8E93]">Aucun résultat</p>}

        <IOSGroup>
          {isSuperAdmin && (
            <IOSRow
              icon={ArrowRightLeft}
              iconBg="#1C1C1E"
              label={inSuper ? 'Espace commercial' : 'Console technique'}
              onClick={() => navigate(inSuper ? '/admin/dashboard' : '/super-admin/dashboard')}
            />
          )}
          <IOSRow icon={LogOut} iconBg="#FF3B30" label="Se déconnecter" danger onClick={() => signOut()} />
        </IOSGroup>
      </IOSSheet>

      {/* ===== Feuille Notifications ===== */}
      <IOSSheet
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        title="Notifications"
        trailing={
          unreadCount > 0 ? (
            <button
              type="button"
              onClick={() => markAllAsRead()}
              className="text-[17px] font-normal text-[#F07824] active:opacity-50"
            >
              Tout lire
            </button>
          ) : null
        }
      >
        {notifications.length === 0 ? (
          <p className="py-16 text-center text-[15px] text-[#8E8E93]">Aucune notification pour le moment.</p>
        ) : (
          <IOSGroup>
            <div className="divide-y divide-[#C6C6C8]/60">
              {notifications.map((n) => (
                <NotificationItemCard
                  key={n.id}
                  notification={n}
                  onClick={() => {
                    if (!n.isRead) markAsRead(n.id);
                    if (n.link) navigate(n.link);
                  }}
                />
              ))}
            </div>
          </IOSGroup>
        )}
        <IOSGroup>
          <DevicePushSettings />
        </IOSGroup>
      </IOSSheet>
    </>
  );
}

/** Capsule d'onglets en verre, avec la « lentille » qui glisse sous l'onglet actif. */
function TabCapsule({ tabs, activeIndex }: { tabs: TabItem[]; activeIndex: number }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [lens, setLens] = useState<{ x: number; w: number } | null>(null);
  const [pressed, setPressed] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const wrap = wrapRef.current;
      if (!wrap || activeIndex < 0) return setLens(null);
      const el = wrap.querySelectorAll<HTMLElement>('[data-tab]')[activeIndex];
      if (el) setLens({ x: el.offsetLeft, w: el.offsetWidth });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [activeIndex, tabs.length]);

  return (
    <div
      ref={wrapRef}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      className="ios-glass pointer-events-auto relative flex h-[62px] min-w-0 flex-1 items-stretch rounded-full p-1"
    >
      {lens && (
        <span
          aria-hidden="true"
          className={cn(
            'ios-lens absolute top-1 bottom-1 rounded-full transition-[transform,width] duration-[450ms] ease-[cubic-bezier(0.34,1.36,0.64,1)]',
            pressed && 'ios-lens-pressed'
          )}
          style={{ width: lens.w, transform: `translateX(${lens.x - 4}px)`, left: 4 }}
        />
      )}
      {tabs.map((t, i) => {
        const Icon = t.icon;
        const isActive = i === activeIndex;
        return (
          <NavLink
            key={t.href}
            to={t.href}
            data-tab
            className={cn(
              'relative z-[1] flex min-w-0 flex-1 flex-col items-center justify-center gap-[3px] rounded-full transition-colors duration-200 active:scale-[0.92]',
              isActive ? 'text-[#F07824]' : 'text-black'
            )}
          >
            <Icon className="h-[23px] w-[23px]" strokeWidth={isActive ? 2.2 : 1.8} />
            <span className={cn('max-w-full truncate px-1 text-[10px] leading-none tracking-[0.01em]', isActive ? 'font-semibold' : 'font-medium')}>
              {t.label}
            </span>
          </NavLink>
        );
      })}
    </div>
  );
}
