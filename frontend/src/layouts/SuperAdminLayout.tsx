import React, { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { AppNavbar } from '@/components/common/AppNavbar';
import { AppSidebar } from '@/components/common/AppSidebar';
import { ClerkMissingBanner } from '@/components/common/ClerkMissingBanner';
import { ToastProvider } from '@/components/ui/Toast';

export function SuperAdminLayout(): React.JSX.Element {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  return (
    <ToastProvider>
      <div className="h-screen w-screen overflow-hidden flex flex-row bg-tikwifi-gray-bg font-sans text-neutral-900 antialiased">
        {/* Sidebar Super Admin 100vh fixe */}
        <AppSidebar
          role="super_admin"
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
        />

        {/* Colonne droite : Navbar fixe + Contenu scrollable */}
        <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden">
          <ClerkMissingBanner />
          <AppNavbar
            onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
            isSidebarOpen={isSidebarOpen}
            title="Console Technique & Infrastructure"
          />

          <main className="flex-1 overflow-y-auto min-h-0 p-4 sm:p-6 lg:p-8 bg-tikwifi-gray-bg">
            <div className="max-w-7xl mx-auto space-y-6">
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}

