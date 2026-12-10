import React, { useEffect, useRef, useState } from 'react';
import { MOTION_SHOWCASE_CONFIG } from '@/config/landingConfig';
import { useRevealOnScroll } from '@/hooks/useRevealOnScroll';
import { cn } from '@/lib/utils';

/**
 * SECTION 3 — GRANDE ZONE DE MOTION DESIGN (16:9)
 *
 * Diffuse la séquence 3D "THE CENTRAL SYSTEM" (15s, boucle continue muette) :
 *  - Autoplay, muted, loop, playsInline, aucun contrôle vidéo visible
 *  - Version WebM/MP4 1080p sur desktop, MP4 720p allégé sur mobile
 *  - Poster WebP instantané + chargement différé à l'approche du viewport
 *  - Mise en pause automatique hors écran (IntersectionObserver) & respect de prefers-reduced-motion
 */
export function LandingMotionShowcase(): React.JSX.Element {
  const { ref: sectionRef, isVisible } = useRevealOnScroll<HTMLElement>({ threshold: 0.08 });
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [shouldLoadVideo, setShouldLoadVideo] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(max-width: 767px)').matches;
  });

  const hasVideoSource = Boolean(
    MOTION_SHOWCASE_CONFIG.videoMp4Src ||
      MOTION_SHOWCASE_CONFIG.videoWebmSrc ||
      MOTION_SHOWCASE_CONFIG.videoMobileMp4Src
  );

  // Adaptation réactive desktop (1080p) vs mobile (720p léger)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const update = () => setIsMobileViewport(mq.matches);
    update();
    mq.addEventListener?.('change', update);
    return () => mq.removeEventListener?.('change', update);
  }, []);

  // Chargement différé doux dès l'approche du viewport pour préserver la vitesse initiale
  useEffect(() => {
    if (!hasVideoSource || shouldLoadVideo) return;
    const target = containerRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') {
      setShouldLoadVideo(true);
      return;
    }

    const preloadObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShouldLoadVideo(true);
          preloadObserver.disconnect();
        }
      },
      { rootMargin: '320px 0px', threshold: 0.01 }
    );

    preloadObserver.observe(target);
    return () => preloadObserver.disconnect();
  }, [hasVideoSource, shouldLoadVideo]);

  // Lecture fluide uniquement dans le viewport + respect de prefers-reduced-motion
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hasVideoSource || !shouldLoadVideo) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      video.pause();
      return;
    }

    // Garantit les attributs muets exigés par tous les navigateurs pour l'autoplay
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;

    if (typeof IntersectionObserver === 'undefined') {
      void video.play().catch(() => undefined);
      return;
    }

    const playbackObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            void video.play().catch(() => undefined);
          } else {
            video.pause();
          }
        }
      },
      { threshold: 0.2 }
    );

    playbackObserver.observe(video);
    return () => playbackObserver.disconnect();
  }, [hasVideoSource, shouldLoadVideo, isMobileViewport]);

  const useMobileStream = Boolean(isMobileViewport && MOTION_SHOWCASE_CONFIG.videoMobileMp4Src);

  return (
    <section
      id="motion-showcase"
      ref={sectionRef}
      aria-label="Présentation cinématique — The Central System"
      className="relative bg-[#08090A] py-16 sm:py-24 lg:py-28 border-t border-white/[0.06]"
    >
      <div
        className={cn(
          'max-w-[1200px] mx-auto px-5 sm:px-8 space-y-10 landing-reveal',
          isVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'
        )}
      >
        {/* En-tête éditorial sobre */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#E86A1C]">
              The Central System
            </p>
            <h2 className="font-display font-semibold text-3xl sm:text-4xl lg:text-[44px] tracking-[-0.036em] leading-[1.08] text-[#F7F8F8]">
              Plusieurs fonctions critiques.{' '}
              <span className="text-[#8A8F98]">Un seul système central.</span>
            </h2>
          </div>

          <p className="text-sm sm:text-[15px] text-[#8A8F98] leading-relaxed max-w-md">
            Routeurs MikroTik, administration réseau, tunnels VPN, paiements Mobile Money et
            tickets Wi-Fi convergent dans une même plateforme unifiée.
          </p>
        </div>

        {/* Grand châssis cinéma 16:9 — pièce maîtresse sans aucun contrôle vidéo visible */}
        <div
          ref={containerRef}
          className="relative rounded-[24px] sm:rounded-[30px] p-px bg-gradient-to-b from-white/[0.15] via-white/[0.06] to-white/[0.03] shadow-[0_48px_120px_-36px_rgba(0,0,0,0.95)]"
        >
          <div className="relative aspect-video w-full rounded-[23px] sm:rounded-[29px] overflow-hidden bg-[#07080B]">
            {hasVideoSource ? (
              <video
                key={useMobileStream ? 'mobile-720p' : 'desktop-1080p'}
                ref={videoRef}
                autoPlay
                muted
                loop
                playsInline
                controls={false}
                disablePictureInPicture
                preload={shouldLoadVideo ? 'auto' : 'none'}
                poster={MOTION_SHOWCASE_CONFIG.posterSrc ?? undefined}
                aria-label={MOTION_SHOWCASE_CONFIG.ariaLabel}
                className="block h-full w-full object-cover pointer-events-none select-none"
              >
                {shouldLoadVideo && useMobileStream && MOTION_SHOWCASE_CONFIG.videoMobileMp4Src && (
                  <source src={MOTION_SHOWCASE_CONFIG.videoMobileMp4Src} type="video/mp4" />
                )}
                {shouldLoadVideo && !useMobileStream && MOTION_SHOWCASE_CONFIG.videoWebmSrc && (
                  <source src={MOTION_SHOWCASE_CONFIG.videoWebmSrc} type="video/webm" />
                )}
                {shouldLoadVideo && !useMobileStream && MOTION_SHOWCASE_CONFIG.videoMp4Src && (
                  <source src={MOTION_SHOWCASE_CONFIG.videoMp4Src} type="video/mp4" />
                )}
              </video>
            ) : (
              <div
                data-slot="motion-design-video"
                className="relative h-full w-full flex flex-col items-center justify-center p-6 text-center select-none"
              >
                <p className="font-display text-lg font-semibold text-[#F7F8F8]">
                  {MOTION_SHOWCASE_CONFIG.placeholderTitle}
                </p>
                <p className="mt-2 text-xs text-[#8A8F98] max-w-md">
                  {MOTION_SHOWCASE_CONFIG.placeholderSubtitle}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
