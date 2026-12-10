import React, { useId } from 'react';
import { cn } from '@/lib/utils';

export type MikxaLinkSymbolVariant = 'rich' | 'rich-dark' | 'mono-black' | 'mono-white';

export interface MikxaLinkSymbolProps {
  size?: number;
  variant?: MikxaLinkSymbolVariant;
  className?: string;
}

/**
 * Symbole officiel MIKXALINK :
 * Reconstruction vectorielle SVG fidèle au dossier obsidienne verre fumé (3 feuillets blancs en éventail
 * + pochette avant asymétrique dépolie), avec déclinaison monochrome en espace négatif pur.
 */
export function MikxaLinkSymbol({
  size = 36,
  variant = 'rich',
  className,
}: MikxaLinkSymbolProps): React.JSX.Element {
  const rawId = useId().replace(/:/g, '');
  const id = `mx${rawId}`;

  if (variant === 'mono-black' || variant === 'mono-white') {
    const ink = variant === 'mono-white' ? '#FFFFFF' : '#0B0B0E';
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 256 256"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={cn('shrink-0 select-none', className)}
      >
        <defs>
          <mask id={`${id}-sm`}>
            <rect width="256" height="256" fill="black" />
            <g transform="rotate(8 164 134)">
              <rect x="128" y="68" width="74" height="114" rx="10" fill="white" />
            </g>
            <rect x="96" y="57" width="80" height="122" rx="10" fill="white" stroke="black" strokeWidth="7" />
            <g transform="rotate(-8.5 104 122)">
              <rect x="61" y="54" width="82" height="124" rx="11" fill="white" stroke="black" strokeWidth="7" />
            </g>
            <path
              fill="black"
              stroke="black"
              strokeWidth="14"
              strokeLinejoin="round"
              d="M 54 86 L 103 86 C 118 86 123 114 140 114 L 202 114 C 214 114 220 121 219 133 L 210 192 C 208 203 200 209 189 209 L 67 209 C 56 209 48 203 46 192 L 37 104 C 36 93 43 86 54 86 Z"
            />
          </mask>
          <mask id={`${id}-bm`}>
            <rect width="256" height="256" fill="black" />
            <rect x="49" y="52" width="158" height="150" rx="19" fill="white" />
            <rect x="56" y="59" width="144" height="136" rx="13" fill="black" />
            <g transform="rotate(8 164 134)">
              <rect x="128" y="68" width="74" height="114" rx="10" fill="black" stroke="black" strokeWidth="8" />
            </g>
            <rect x="96" y="57" width="80" height="122" rx="10" fill="black" stroke="black" strokeWidth="8" />
            <g transform="rotate(-8.5 104 122)">
              <rect x="61" y="54" width="82" height="124" rx="11" fill="black" stroke="black" strokeWidth="8" />
            </g>
            <path
              fill="black"
              stroke="black"
              strokeWidth="10"
              strokeLinejoin="round"
              d="M 54 86 L 103 86 C 118 86 123 114 140 114 L 202 114 C 214 114 220 121 219 133 L 210 192 C 208 203 200 209 189 209 L 67 209 C 56 209 48 203 46 192 L 37 104 C 36 93 43 86 54 86 Z"
            />
          </mask>
        </defs>
        <rect width="256" height="256" fill={ink} mask={`url(#${id}-bm)`} />
        <rect width="256" height="256" fill={ink} mask={`url(#${id}-sm)`} />
        <path
          fill={ink}
          d="M 54 86 L 103 86 C 118 86 123 114 140 114 L 202 114 C 214 114 220 121 219 133 L 210 192 C 208 203 200 209 189 209 L 67 209 C 56 209 48 203 46 192 L 37 104 C 36 93 43 86 54 86 Z"
        />
      </svg>
    );
  }

  const frontPath =
    'M 54 86 L 103 86 C 118 86 123 114 140 114 L 202 114 C 214 114 220 121 219 133 L 210 192 C 208 203 200 209 189 209 L 67 209 C 56 209 48 203 46 192 L 37 104 C 36 93 43 86 54 86 Z';

  return (
    <svg
      width={size}
      height={size}
      viewBox="24 36 208 190"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('shrink-0 select-none overflow-visible', className)}
    >
      <defs>
        <linearGradient id={`${id}-back`} x1="128" y1="50" x2="128" y2="206" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2D2D33" />
          <stop offset="28%" stopColor="#19191D" />
          <stop offset="100%" stopColor="#0B0B0E" />
        </linearGradient>
        <linearGradient id={`${id}-s1`} x1="62" y1="54" x2="146" y2="176" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#F1F2F5" />
        </linearGradient>
        <linearGradient id={`${id}-s2`} x1="98" y1="58" x2="176" y2="176" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F6F7F9" />
          <stop offset="100%" stopColor="#E8EAEE" />
        </linearGradient>
        <linearGradient id={`${id}-s3`} x1="130" y1="68" x2="204" y2="178" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ECEEF2" />
          <stop offset="100%" stopColor="#DFE2E8" />
        </linearGradient>
        <linearGradient id={`${id}-gf`} x1="128" y1="84" x2="128" y2="210" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2B2B31" stopOpacity="0.62" />
          <stop offset="32%" stopColor="#222227" stopOpacity="0.54" />
          <stop offset="68%" stopColor="#151519" stopOpacity="0.86" />
          <stop offset="100%" stopColor="#0C0C0F" stopOpacity="0.97" />
        </linearGradient>
        <linearGradient id={`${id}-gs`} x1="36" y1="148" x2="220" y2="148" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0B0B0E" stopOpacity="0.72" />
          <stop offset="22%" stopColor="#18181C" stopOpacity="0.06" />
          <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.08" />
          <stop offset="78%" stopColor="#18181C" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#0B0B0E" stopOpacity="0.72" />
        </linearGradient>
        <linearGradient id={`${id}-rim`} x1="128" y1="84" x2="128" y2="209" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.58" />
          <stop offset="32%" stopColor="#FFFFFF" stopOpacity="0.24" />
          <stop offset="72%" stopColor="#FFFFFF" stopOpacity="0.05" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-brim`} x1="128" y1="50" x2="128" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity={variant === 'rich-dark' ? '0.38' : '0.26'} />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <filter id={`${id}-fr`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
        <clipPath id={`${id}-fc`}>
          <path d={frontPath} />
        </clipPath>
        <g id={`${id}-sh`}>
          <g transform="rotate(8 164 134)">
            <rect x="128" y="68" width="74" height="114" rx="10" fill={`url(#${id}-s3)`} stroke="#000" strokeOpacity="0.06" strokeWidth="1" />
            <rect x="140" y="84" width="38" height="6" rx="3" fill="#C9CDD6" />
            <rect x="140" y="98" width="48" height="4.5" rx="2.25" fill="#D5D9E1" />
            <rect x="140" y="109" width="42" height="4.5" rx="2.25" fill="#D5D9E1" />
          </g>
          <g>
            <rect x="96" y="57" width="80" height="122" rx="10" fill={`url(#${id}-s2)`} stroke="#000" strokeOpacity="0.06" strokeWidth="1" />
            <rect x="109" y="74" width="42" height="6.5" rx="3.25" fill="#C9CDD6" />
            <rect x="109" y="90" width="54" height="5" rx="2.5" fill="#D4D8E0" />
            <rect x="109" y="102" width="48" height="5" rx="2.5" fill="#D4D8E0" />
            <rect x="109" y="114" width="52" height="5" rx="2.5" fill="#D4D8E0" />
          </g>
          <g transform="rotate(-8.5 104 122)">
            <rect x="61" y="54" width="82" height="124" rx="11" fill={`url(#${id}-s1)`} stroke="#000" strokeOpacity="0.07" strokeWidth="1" />
            <rect x="74" y="71" width="48" height="7" rx="3.5" fill="#CFD3DC" />
            <rect x="74" y="88" width="56" height="5.5" rx="2.75" fill="#DDE0E7" />
            <rect x="74" y="101" width="52" height="5.5" rx="2.75" fill="#DDE0E7" />
            <rect x="74" y="114" width="56" height="5.5" rx="2.75" fill="#DDE0E7" />
            <rect x="74" y="127" width="46" height="5.5" rx="2.75" fill="#DDE0E7" />
          </g>
        </g>
      </defs>

      {/* Dos du dossier */}
      <rect x="49" y="52" width="158" height="150" rx="19" fill={`url(#${id}-back)`} />
      <rect
        x="49.75"
        y="52.75"
        width="156.5"
        height="148.5"
        rx="18.25"
        fill="none"
        stroke={variant === 'rich-dark' ? '#FFFFFF' : `url(#${id}-brim)`}
        strokeOpacity={variant === 'rich-dark' ? '0.22' : '1'}
        strokeWidth="1.6"
      />

      {/* 3 feuillets nets */}
      <use href={`#${id}-sh`} />

      {/* Effet verre fumé dépoli */}
      <g clipPath={`url(#${id}-fc)`}>
        <use href={`#${id}-sh`} filter={`url(#${id}-fr)`} opacity="0.72" />
        <path d={frontPath} fill={`url(#${id}-gf)`} />
        <path d={frontPath} fill={`url(#${id}-gs)`} />
      </g>

      {/* Reflet spéculaire net sur l'arête supérieure */}
      <path d={frontPath} fill="none" stroke={`url(#${id}-rim)`} strokeWidth="1.7" />
    </svg>
  );
}

export interface MikxaLinkLogoProps {
  layout?: 'horizontal' | 'vertical' | 'symbol';
  theme?: 'light' | 'dark' | 'mono-black' | 'mono-white';
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  subtitle?: string;
  className?: string;
}

const SIZE_MAP = {
  xs: { sym: 26, text: 'text-[15px]', gap: 'gap-2' },
  sm: { sym: 32, text: 'text-[17px]', gap: 'gap-2.5' },
  md: { sym: 38, text: 'text-[19px]', gap: 'gap-2.5' },
  lg: { sym: 48, text: 'text-[24px]', gap: 'gap-3' },
  xl: { sym: 64, text: 'text-[30px]', gap: 'gap-3.5' },
};

/**
 * Verrouillage officiel MIKXALINK : Symbole dossier obsidienne + logotype Fraunces Sharp Display.
 */
export function MikxaLinkLogo({
  layout = 'horizontal',
  theme = 'light',
  size = 'md',
  subtitle,
  className,
}: MikxaLinkLogoProps): React.JSX.Element {
  const cfg = SIZE_MAP[size];
  const symVariant: MikxaLinkSymbolVariant =
    theme === 'mono-black'
      ? 'mono-black'
      : theme === 'mono-white'
        ? 'mono-white'
        : theme === 'dark'
          ? 'rich-dark'
          : 'rich';

  const isLightText = theme === 'dark' || theme === 'mono-white';

  if (layout === 'symbol') {
    return (
      <span className={cn('inline-flex items-center justify-center', className)}>
        <MikxaLinkSymbol size={cfg.sym} variant={symVariant} />
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex items-center select-none',
        layout === 'vertical' ? 'flex-col text-center gap-2' : cfg.gap,
        className
      )}
    >
      <MikxaLinkSymbol
        size={cfg.sym}
        variant={symVariant}
        className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.04]"
      />
      <span className={cn('flex flex-col leading-none', layout === 'vertical' && 'items-center')}>
        <span
          className={cn(
            'font-brand tracking-[-0.025em] leading-none',
            cfg.text,
            isLightText ? 'text-white' : 'text-[#0B0B0E]'
          )}
        >
          MIKXALINK
        </span>
        {subtitle && (
          <span
            className={cn(
              'mt-1 text-[9.5px] font-sans font-semibold uppercase tracking-[0.16em]',
              isLightText ? 'text-[#F5B841]' : 'text-[#525866]'
            )}
          >
            {subtitle}
          </span>
        )}
      </span>
    </span>
  );
}
