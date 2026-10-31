import { Outlet } from 'react-router-dom';
import { Wifi } from 'lucide-react';
import { ClerkMissingBanner } from '@/components/common/ClerkMissingBanner';

export function AuthLayout() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      <ClerkMissingBanner />

      <div className="flex-1 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
        <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-brand-600 text-white shadow-md">
            <Wifi className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-2xl font-bold tracking-tight text-slate-900">
            TikWiFi
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Plateforme de Gestion & Automatisation Wi-Fi Hotspot
          </p>
        </div>

        <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md px-4 sm:px-0">
          <div className="bg-white py-8 px-4 shadow-sm border border-slate-200 rounded-xl sm:px-10">
            <Outlet />
          </div>
        </div>
      </div>

      <footer className="py-4 text-center text-xs text-slate-400">
        TikWiFi &copy; {new Date().getFullYear()} — Tous droits réservés.
      </footer>
    </div>
  );
}
