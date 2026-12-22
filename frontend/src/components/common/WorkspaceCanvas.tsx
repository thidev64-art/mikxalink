import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { APP_SCROLL_ID } from '@/components/mobile/MobileAppChrome';

export interface WorkspaceCanvasProps {
  children: React.ReactNode;
  maxWidthClass?: string;
  className?: string;
}

/**
 * Grand conteneur parent détaché de la sidebar et de la barre supérieure.
 *
 * Embarque la transition fluide de navigation à chaque changement de route :
 * - Remise en haut propre avant le fondu entrant
 * - Fine ligne de progression orange -> jaune qui balaie le bord supérieur
 * - Apparition douce (.animate-page-enter) sans coupure brutale ni flash
 */
export function WorkspaceCanvas({
  children,
  maxWidthClass = 'max-w-[1440px]',
  className,
}: WorkspaceCanvasProps): React.JSX.Element {
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
  }, [location.pathname]);

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col lg:pl-4 lg:pr-5 lg:pb-5 lg:pt-1">
      <div
        className={cn(
          'relative flex-1 min-h-0 w-full flex flex-col overflow-hidden bg-[#F2F2F7]',
          // Sur ordinateur : la toile arrondie flottante ; sur téléphone : plein écran comme une app
          'lg:rounded-[30px] lg:bg-[#F7F8FA] lg:border lg:border-[#D8DDE5]/85 lg:ring-1 lg:ring-inset lg:ring-white/90',
          'lg:shadow-[0_12px_36px_-16px_rgba(23,23,23,0.14),0_2px_6px_-2px_rgba(23,23,23,0.05)]',
          className
        )}
      >
        {/* Fine barre de transition visuelle au changement de page */}
        <div
          key={`bar-${location.pathname}`}
          aria-hidden="true"
          className="no-print pointer-events-none absolute top-0 inset-x-0 z-20 hidden lg:block h-[2px] bg-gradient-to-r from-[#F07824] via-[#FFC247] to-[#F07824] animate-route-bar"
        />

        <main
          ref={mainRef}
          id={APP_SCROLL_ID}
          className="no-scrollbar flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 pt-[calc(env(safe-area-inset-top)+64px)] pb-[calc(env(safe-area-inset-bottom)+104px)] sm:px-6 lg:px-7 lg:pt-6 lg:pb-8"
        >
          <div
            key={location.pathname}
            className={cn(maxWidthClass, 'mx-auto space-y-5 animate-page-enter')}
          >
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
