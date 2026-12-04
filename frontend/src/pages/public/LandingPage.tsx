import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthUser } from '@/hooks/useAuthUser';
import {
  publicBuyService,
  PublicPlanDto,
  PublicZoneDto,
} from '@/services/publicBuyService';
import { LandingNavbar } from '@/components/landing/LandingNavbar';
import { LandingHero } from '@/components/landing/LandingHero';
import { LandingPlansSection } from '@/components/landing/LandingPlansSection';
import { LandingHowItWorksSection } from '@/components/landing/LandingHowItWorksSection';
import { LandingPlatformSection } from '@/components/landing/LandingPlatformSection';
import { LandingSecuritySection } from '@/components/landing/LandingSecuritySection';
import { LandingFaqAndFooter } from '@/components/landing/LandingFaqAndFooter';

export function LandingPage(): React.JSX.Element {
  const { isLoaded, isSignedIn, role, user } = useAuthUser();

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);

  const [zones, setZones] = useState<PublicZoneDto[]>([]);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [plans, setPlans] = useState<PublicPlanDto[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [activeOrderRef, setActiveOrderRef] = useState<string | null>(null);

  const dashboardPath = useMemo(() => {
    if (role === 'super_admin') return '/super-admin/dashboard';
    if (role === 'admin') return '/admin/dashboard';
    if (role === 'vendor') return '/vendor/dashboard';
    return '/unassigned';
  }, [role]);

  const loadPublicCatalog = useCallback(async (zoneIdFilter: string | null = null) => {
    setLoadingPlans(true);
    setPlansError(null);

    try {
      const savedCtx = publicBuyService.getContext();
      if (savedCtx.activeOrderReference) {
        setActiveOrderRef(savedCtx.activeOrderReference);
      }

      const [zonesResult, plansResult] = await Promise.allSettled([
        publicBuyService.listPublicZones(),
        publicBuyService.listPublicPlans(zoneIdFilter ? { zoneId: zoneIdFilter } : undefined),
      ]);

      if (zonesResult.status === 'fulfilled') {
        setZones(zonesResult.value);
        if (!zoneIdFilter && zonesResult.value.length === 1) {
          setSelectedZoneId(zonesResult.value[0].id);
        }
      }

      if (plansResult.status === 'fulfilled') {
        setPlans(plansResult.value);
      } else {
        const reason = plansResult.reason;
        setPlansError(
          reason instanceof Error
            ? reason.message
            : 'Impossible de charger les forfaits Wi-Fi disponibles.'
        );
      }
    } catch (err: unknown) {
      setPlansError(
        err instanceof Error
          ? err.message
          : 'Impossible de charger les forfaits Wi-Fi disponibles.'
      );
    } finally {
      setLoadingPlans(false);
    }
  }, []);

  useEffect(() => {
    loadPublicCatalog(null);
  }, [loadPublicCatalog]);

  const handleSelectZone = useCallback(
    (zone: PublicZoneDto | null) => {
      const nextZoneId = zone?.id ?? null;
      setSelectedZoneId(nextZoneId);
      if (zone) {
        publicBuyService.setHotspotContext({
          zoneId: zone.id,
          zoneName: zone.name,
        });
      }
      loadPublicCatalog(nextZoneId);
    },
    [loadPublicCatalog]
  );

  const handleNavigateSection = useCallback((sectionId: string) => {
    if (sectionId === 'top') {
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setScrolled(e.currentTarget.scrollTop > 20);
  }, []);

  const showSignedInState = isLoaded && isSignedIn;

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      className="h-full min-h-0 overflow-y-auto overflow-x-hidden scroll-smooth bg-[#0B0B0D] text-tikwifi-black antialiased selection:bg-tikwifi-yellow selection:text-tikwifi-black"
    >
      <LandingNavbar
        scrolled={scrolled}
        isSignedIn={showSignedInState}
        dashboardPath={dashboardPath}
        userDisplayName={user?.fullName ?? user?.email}
        onNavigateSection={handleNavigateSection}
      />

      <main>
        <LandingHero
          isSignedIn={showSignedInState}
          dashboardPath={dashboardPath}
          plans={plans}
          zones={zones}
          plansLoading={loadingPlans}
          onNavigateSection={handleNavigateSection}
        />

        <LandingPlansSection
          plans={plans}
          zones={zones}
          selectedZoneId={selectedZoneId}
          loading={loadingPlans}
          error={plansError}
          activeOrderRef={activeOrderRef}
          onSelectZone={handleSelectZone}
          onRetry={() => loadPublicCatalog(selectedZoneId)}
        />

        <LandingHowItWorksSection />

        <LandingPlatformSection />

        <LandingSecuritySection />

        <LandingFaqAndFooter
          isSignedIn={showSignedInState}
          dashboardPath={dashboardPath}
          onNavigateSection={handleNavigateSection}
        />
      </main>
    </div>
  );
}

export default LandingPage;

