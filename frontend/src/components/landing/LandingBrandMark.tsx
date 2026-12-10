import React from 'react';
import { MikxaLinkLogo } from '@/components/brand/MikxaLinkLogo';
import { LANDING_BRAND } from '@/config/landingConfig';
import { cn } from '@/lib/utils';

export interface LandingBrandMarkProps {
  size?: 'xs' | 'sm' | 'md';
  showTagline?: boolean;
  className?: string;
}

/**
 * Point d'intégration unique du logo et du nom sur la landing page.
 * Pour adopter une future identité définitive, il suffit de remplacer
 * ce composant ou `LANDING_BRAND` dans `src/config/landingConfig.ts`.
 */
export function LandingBrandMark({
  size = 'sm',
  showTagline = false,
  className,
}: LandingBrandMarkProps): React.JSX.Element {
  return (
    <MikxaLinkLogo
      size={size}
      theme="dark"
      subtitle={showTagline ? LANDING_BRAND.tagline : undefined}
      className={cn('select-none', className)}
    />
  );
}

