import React from 'react';

export interface GaugeProps {
  value: number; // 0 to 100
  label?: string;
  sublabel?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'semicircle' | 'circle';
  color?: 'yellow' | 'black' | 'success' | 'danger';
  className?: string;
}

export function Gauge({
  value,
  label,
  sublabel,
  size = 'md',
  variant = 'semicircle',
  color = 'yellow',
  className = '',
}: GaugeProps): React.JSX.Element {
  const clampedValue = Math.min(Math.max(value, 0), 100);

  const colorHex = {
    yellow: '#FBBF24',
    black: '#171717',
    success: '#10B981',
    danger: '#EF4444',
  }[color];

  const dimensions = {
    sm: { width: 140, height: variant === 'semicircle' ? 80 : 140, strokeWidth: 10, radius: 45 },
    md: { width: 190, height: variant === 'semicircle' ? 110 : 190, strokeWidth: 12, radius: 65 },
    lg: { width: 240, height: variant === 'semicircle' ? 140 : 240, strokeWidth: 14, radius: 85 },
  }[size];

  if (variant === 'semicircle') {
    // Semicircle arc: 180 degrees
    const { width, height, strokeWidth, radius } = dimensions;
    const cx = width / 2;
    const cy = height;
    const circumference = Math.PI * radius;
    const strokeDashoffset = circumference - (clampedValue / 100) * circumference;

    return (
      <div className={`flex flex-col items-center justify-center ${className}`}>
        <div className="relative" style={{ width, height }}>
          <svg width={width} height={height} className="overflow-visible">
            {/* Background track */}
            <path
              d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
              fill="none"
              stroke="#F3F4F6"
              strokeWidth={strokeWidth}
              strokeLinecap="round"
            />
            {/* Value fill */}
            <path
              d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
              fill="none"
              stroke={colorHex}
              strokeWidth={strokeWidth}
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
              className="transition-all duration-700 ease-out"
            />
          </svg>
          <div className="absolute inset-x-0 bottom-1 flex flex-col items-center text-center">
            <span className="text-2xl font-black tracking-tight text-neutral-900">
              {clampedValue}%
            </span>
            {label && (
              <span className="text-xs font-semibold uppercase tracking-wider text-tikwifi-gray-text">
                {label}
              </span>
            )}
          </div>
        </div>
        {sublabel && (
          <span className="mt-2 text-xs text-tikwifi-gray-text">{sublabel}</span>
        )}
      </div>
    );
  }

  // Circular variant (360 degrees)
  const { width, height, strokeWidth, radius } = dimensions;
  const cx = width / 2;
  const cy = height / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (clampedValue / 100) * circumference;

  return (
    <div className={`flex flex-col items-center justify-center ${className}`}>
      <div className="relative flex items-center justify-center" style={{ width, height }}>
        <svg width={width} height={height} className="-rotate-90 transform overflow-visible">
          {/* Background track */}
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke="#F3F4F6"
            strokeWidth={strokeWidth}
          />
          {/* Value fill */}
          <circle
            cx={cx}
            cy={cy}
            r={radius}
            fill="none"
            stroke={colorHex}
            strokeWidth={strokeWidth}
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            strokeLinecap="round"
            className="transition-all duration-700 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-2xl font-black tracking-tight text-neutral-900">
            {clampedValue}%
          </span>
          {label && (
            <span className="text-xs font-medium text-tikwifi-gray-text">{label}</span>
          )}
        </div>
      </div>
      {sublabel && (
        <span className="mt-2 text-xs text-tikwifi-gray-text">{sublabel}</span>
      )}
    </div>
  );
}

