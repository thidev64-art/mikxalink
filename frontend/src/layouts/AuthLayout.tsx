import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { ClerkMissingBanner } from '@/components/common/ClerkMissingBanner';
import { ArrowLeftIcon, NetworkOnlineIcon } from '@/components/icons';

export function AuthLayout(): React.JSX.Element {
  return (
    <div className="h-full min-h-0 overflow-y-auto bg-tikwifi-gray-bg flex flex-col justify-between font-sans antialiased">
      <ClerkMissingBanner />

      <div className="flex-1 flex flex-col justify-center py-10 sm:px-6 lg:px-8">
        <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
          <Link
            to="/"
            className="inline-flex flex-col items-center group focus:outline-none"
            aria-label="Retour à la page d'accueil TikWiFi"
          >
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-400 text-neutral-950 shadow-md group-hover:scale-[1.03] transition-transform">
              <NetworkOnlineIcon className="h-8 w-8 stroke-[2.5]" />
            </div>
            <h2 className="mt-5 text-2xl font-black tracking-tight text-neutral-900">
              TikWiFi
            </h2>
          </Link>
          <p className="mt-1 text-sm text-tikwifi-gray-text font-medium">
            Plateforme de Gestion & Automatisation Wi-Fi Hotspot
          </p>
        </div>

        <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4 sm:px-0">
          <div className="bg-white py-8 px-6 shadow-card border border-tikwifi-gray-border rounded-2xl sm:px-10">
            <Outlet />
          </div>
          <div className="mt-4 text-center">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-500 hover:text-neutral-900 transition-colors"
            >
              <ArrowLeftIcon className="w-3.5 h-3.5" />
              <span>Retour à l&apos;accueil TikWiFi</span>
            </Link>
          </div>
        </div>
      </div>

      <footer className="py-5 text-center text-xs text-neutral-400">
        TikWiFi &copy; {new Date().getFullYear()} — Tous droits réservés.
      </footer>
    </div>
  );
}
