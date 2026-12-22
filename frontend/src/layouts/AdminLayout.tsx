import React, { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { AppNavbar } from '@/components/common/AppNavbar';
import { AppSidebar } from '@/components/common/AppSidebar';
import { WorkspaceCanvas } from '@/components/common/WorkspaceCanvas';
import { MobileAppChrome } from '@/components/mobile/MobileAppChrome';
import { useIsMobile } from '@/hooks/useIsMobile';
import { ClerkMissingBanner } from '@/components/common/ClerkMissingBanner';
import { ToastProvider } from '@/components/ui/Toast';

export function AdminLayout(): React.JSX.Element {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const isMobile = useIsMobile();
  // Par défaut en mode rail flottant Finexy (`collapsed = true`), dépliable en 1 clic
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('tikwifi_sidebar_mode');
      return saved ? saved === 'rail' : true;
    } catch {
      return true;
    }
  });

  const handleToggleCollapse = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('tikwifi_sidebar_mode', next ? 'rail' : 'expanded');
      } catch {
        // Ignorer
      }
      return next;
    });
  };

  return (
    <ToastProvider>
      <div className="ios-app h-[100dvh] w-screen overflow-hidden flex flex-col bg-[#F2F2F7] font-sans text-[#171717] antialiased lg:h-screen lg:bg-[#E4E7EC] lg:[font-family:inherit]">
        <ClerkMissingBanner />
        {!isMobile && <AppNavbar
          role="admin"
          onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
          isSidebarOpen={isSidebarOpen}
        />}

        <div className="flex-1 flex min-h-0 overflow-hidden">
          <AppSidebar
            role="admin"
            isOpen={isSidebarOpen}
            onClose={() => setIsSidebarOpen(false)}
            collapsed={isCollapsed}
            onToggleCollapse={handleToggleCollapse}
          />

          <WorkspaceCanvas maxWidthClass="max-w-[1440px]">
            <Outlet />
          </WorkspaceCanvas>
        </div>

        {isMobile && <MobileAppChrome role="admin" />}
      </div>
    </ToastProvider>
  );
}
