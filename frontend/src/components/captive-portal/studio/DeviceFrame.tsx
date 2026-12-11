import React, { useEffect, useRef, useState } from 'react';

export type StudioDevice = 'mobile' | 'tablet' | 'desktop';

const SIZES: Record<StudioDevice, { width: number; height: number; bezel: number; radius: number }> = {
  mobile: { width: 390, height: 844, bezel: 12, radius: 56 },
  tablet: { width: 820, height: 1180, bezel: 18, radius: 40 },
  desktop: { width: 1280, height: 800, bezel: 0, radius: 12 },
};

function StatusIcons({ dark }: { dark?: boolean }): React.JSX.Element {
  const c = dark ? '#ffffff' : '#111111';
  return (
    <span className="flex items-center gap-1.5" aria-hidden="true">
      {/* Réseau */}
      <svg width="17" height="11" viewBox="0 0 17 11">
        <rect x="0" y="7" width="3" height="4" rx="1" fill={c} />
        <rect x="4.5" y="5" width="3" height="6" rx="1" fill={c} />
        <rect x="9" y="2.5" width="3" height="8.5" rx="1" fill={c} />
        <rect x="13.5" y="0" width="3" height="11" rx="1" fill={c} opacity="0.35" />
      </svg>
      {/* Wi-Fi */}
      <svg width="15" height="11" viewBox="0 0 15 11">
        <path d="M7.5 2.2c2.2 0 4.2.85 5.7 2.25l1.1-1.15A9.6 9.6 0 0 0 7.5.6 9.6 9.6 0 0 0 .7 3.3l1.1 1.15A8 8 0 0 1 7.5 2.2Z" fill={c} />
        <path d="M7.5 5.3c1.35 0 2.6.5 3.55 1.35l1.1-1.15A6.7 6.7 0 0 0 7.5 3.7a6.7 6.7 0 0 0-4.65 1.8l1.1 1.15A5.1 5.1 0 0 1 7.5 5.3Z" fill={c} />
        <path d="M7.5 8.4c.5 0 .95.18 1.3.48L7.5 10.3 6.2 8.88c.35-.3.8-.48 1.3-.48Z" fill={c} />
      </svg>
      {/* Batterie */}
      <svg width="25" height="12" viewBox="0 0 25 12">
        <rect x="0.5" y="0.5" width="21" height="11" rx="3" fill="none" stroke={c} opacity="0.4" />
        <rect x="2" y="2" width="15" height="8" rx="1.6" fill={c} />
        <rect x="22.6" y="4" width="1.6" height="4" rx="0.8" fill={c} opacity="0.4" />
      </svg>
    </span>
  );
}

/**
 * Appareil simulé mis à l'échelle pour tenir dans le panneau : le portail est rendu à la taille réelle
 * de l'écran (390 px pour un téléphone), comme sur l'appareil du client.
 */
export function DeviceFrame({
  device,
  networkName,
  children,
}: {
  device: StudioDevice;
  networkName: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const size = SIZES[device];
  const outerW = size.width + size.bezel * 2;
  const chromeH = device === 'desktop' ? 40 : 0;
  const outerH = size.height + size.bezel * 2 + chromeH;

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setScale(Math.max(0.2, Math.min(1, (width - 24) / outerW, (height - 24) / outerH)));
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [outerW, outerH]);

  const time = '12:07';

  return (
    <div ref={hostRef} className="w-full h-full flex items-center justify-center overflow-hidden">
      <div style={{ width: outerW * scale, height: outerH * scale }}>
        <div
          style={{
            width: outerW,
            height: outerH,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            borderRadius: size.radius,
            padding: size.bezel,
          }}
          className={
            device === 'desktop'
              ? 'bg-white border border-neutral-300 shadow-xl overflow-hidden flex flex-col'
              : 'bg-[#0b0b0c] shadow-[0_30px_60px_-20px_rgba(0,0,0,0.45)] ring-1 ring-neutral-700/60 relative'
          }
        >
          {device === 'desktop' ? (
            <>
              <div className="h-10 shrink-0 flex items-center gap-3 px-4 bg-neutral-100 border-b border-neutral-200">
                <span className="flex gap-1.5" aria-hidden="true">
                  <span className="w-3 h-3 rounded-full bg-[#ff5f57]" />
                  <span className="w-3 h-3 rounded-full bg-[#febc2e]" />
                  <span className="w-3 h-3 rounded-full bg-[#28c840]" />
                </span>
                <span className="flex-1 max-w-[520px] mx-auto h-6 rounded-md bg-white border border-neutral-200 text-[12px] text-neutral-500 flex items-center px-3">
                  http://{networkName.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'hotspot'}.local/login
                </span>
              </div>
              <div className="flex-1 min-h-0">{children}</div>
            </>
          ) : (
            <div
              className="w-full h-full bg-white overflow-hidden flex flex-col relative"
              style={{ borderRadius: size.radius - size.bezel }}
            >
              {/* Barre d'état */}
              <div className="h-[50px] shrink-0 flex items-end justify-between px-8 pb-2 bg-white text-[15px] font-semibold text-neutral-900">
                <span>{time}</span>
                {device === 'mobile' && (
                  <span
                    className="absolute left-1/2 -translate-x-1/2 top-[11px] w-[120px] h-[34px] rounded-full bg-black"
                    aria-hidden="true"
                  />
                )}
                <StatusIcons />
              </div>
              {/* Feuille de connexion Wi-Fi du système (comme sur le téléphone du client) */}
              <div className="h-[44px] shrink-0 flex items-center gap-3 px-4 bg-neutral-50 border-b border-neutral-200">
                <span className="text-[15px] text-blue-600">Annuler</span>
                <span className="flex-1 text-center text-[14px] font-semibold text-neutral-900 truncate">
                  {networkName}
                </span>
                <span className="text-[15px] text-neutral-300">OK</span>
              </div>
              <div className="flex-1 min-h-0">{children}</div>
              {device === 'mobile' && (
                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 w-[134px] h-[5px] rounded-full bg-neutral-900/80 pointer-events-none" />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
