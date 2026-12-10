import React from 'react';

export interface GaugeProps {
  value: number; // 0 to 100
  label?: string;
  sublabel?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'semicircle' | 'circle';
  color?: 'orange' | 'yellow' | 'black' | 'cobalt' | 'navy' | 'cyan' | 'success' | 'danger';
  className?: string;
}

/**
 * Jauge semi-circulaire & circulaire de précision (harmonisées da4bd12f + Finexy Orange/Noir/Jaune).
 */
export function Gauge({
  value,
  label,
  sublabel,
  size = 'md',
  variant = 'semicircle',
  color = 'orange',
  className = '',
}: GaugeProps): React.JSX.Element {
  const clampedValue = Math.min(Math.max(value, 0), 100);

  const colorHex: Record<NonNullable<GaugeProps['color']>, string> = {
    orange: '#F07824',
    cobalt: '#F07824',
    yellow: '#FFC247',
    cyan: '#FFC247',
    black: '#171717',
    navy: '#171717',
    success: '#16A34A',
    danger: '#DC2626',
  };
  const strokeColor = colorHex[color];

  const dimensions = {
    sm: { width: 140, height: variant === 'semicircle' ? 82 : 140, strokeWidth: 11, radius: 46 },
    md: { width: 196, height: variant === 'semicircle' ? 114 : 196, strokeWidth: 13, radius: 68 },
    lg: { width: 244, height: variant === 'semicircle' ? 142 : 244, strokeWidth: 15, radius: 86 },
  }[size];

  if (variant === 'semicircle') {
    const { width, height, strokeWidth, radius } = dimensions;
    const cx = width / 2;
    const cy = height;
    const circumference = Math.PI * radius;
    const strokeDashoffset = circumference - (clampedValue / 100) * circumference;

    return (
      <div className={`flex flex-col items-center justify-center ${className}`}>
        <div className="relative" style={{ width, height }}>
          <svg width={width} height={height} className="overflow-visible">
            <path
              d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
              fill="none"
              stroke="#ECEEF2"
              strokeWidth={strokeWidth}
              strokeLinecap="round"
            />
            <path
              d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
              fill="none"
              stroke={strokeColor}
              strokeWidth={strokeWidth}
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
              className="transition-all duration-700 ease-out"
            />
          </svg>
          <div className="absolute inset-x-0 bottom-0.5 flex flex-col items-center text-center">
            <span className="font-display text-2xl font-bold tracking-tight text-[#171717] tabular-nums">
              {clampedValue}%
            </span>
            {label && (
              <span className="text-[11px] font-medium text-[#6B7280]">
                {label}
              </span>
            )}
          </div>
        </div>
        {sublabel && <span className="mt-2 text-xs text-[#6B7280]">{sublabel}</span>}
      </div>
    );
  }

  const { width, height, strokeWidth, radius } = dimensions;
  const cx = width / 2;
  const cy = height / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (clampedValue / 100) * circumference;

  return (
    <div className={`flex flex-col items-center justify-center ${className}`}>
      <div className="relative flex items-center justify-center" style={{ width, height }}>
        <svg width={width} height={height} className="-rotate-90 transform overflow-visible">
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke="#ECEEF2"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            className="transition-all duration-700 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-display text-2xl font-bold tracking-tight text-[#171717] tabular-nums">
            {clampedValue}%
          </span>
          {label && <span className="text-xs font-medium text-[#6B7280]">{label}</span>}
        </div>
      </div>
      {sublabel && <span className="mt-2 text-xs text-[#6B7280]">{sublabel}</span>}
    </div>
  );
}
