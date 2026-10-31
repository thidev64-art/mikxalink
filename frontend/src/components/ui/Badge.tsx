import React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'yellow' | 'black' | 'default' | 'success' | 'warning' | 'error' | 'outline';
  size?: 'sm' | 'md';
}

export function Badge({ className, variant = 'default', size = 'sm', children, ...props }: BadgeProps) {
  const variants = {
    // Jaune principal TikWiFi pour statut actif / vedette (comme sur la réf Pinterest)
    yellow: 'bg-tikwifi-yellow text-tikwifi-black border-amber-300 font-bold shadow-xs',
    // Noir profond TikWiFi pour statut premium / admin
    black: 'bg-tikwifi-black text-white border-neutral-800 font-semibold',
    // Fond neutre gris
    default: 'bg-tikwifi-gray-bg text-tikwifi-black border-tikwifi-gray-border font-medium',
    // Succès vert
    success: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-medium',
    // Avertissement ambre
    warning: 'bg-amber-50 text-amber-800 border-amber-200 font-medium',
    // Erreur rouge
    error: 'bg-rose-50 text-rose-700 border-rose-200 font-medium',
    // Contour transparent
    outline: 'bg-transparent text-tikwifi-black border-tikwifi-gray-border font-medium',
  };

  const sizes = {
    sm: 'px-2 py-0.5 text-[11px]',
    md: 'px-2.5 py-1 text-xs',
  };

  return (
    <div
      className={cn(
        'inline-flex items-center rounded-full border transition-colors select-none tracking-tight',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
