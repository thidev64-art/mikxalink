/**
 * MIKXALINK Official Design Tokens (Mode Clair & Mode Sombre)
 *
 * Palette officielle :
 * - Obsidienne profond : #0B0B0E / #16161A (profondeur, textes principaux, pilules actives)
 * - Cuivre Signal      : #E86A1C (accent signature, actions primaires, carte KPI héroïque)
 * - Or Champagne       : #F5B841 (accents secondaires mesurés, télémétrie sur fond sombre)
 * - Blanc pur          : #FFFFFF (cartes Bento, panneaux, modales, pilules flottantes)
 * - Gris architectural : #E4E7EC (cadre applicatif) & #F7F8FA (conteneur parent détaché)
 */
export const MIKXALINK_TOKENS = {
  brand: {
    name: 'MIKXALINK',
    tagline: "Plateforme d'automatisation et d'orchestration Wi-Fi & MikroTik",
  },
  colors: {
    brand: {
      obsidian: '#0B0B0E',
      carbon: '#16161A',
      copper: '#E86A1C',
      copperHover: '#CC5711',
      copperSoft: '#FFF4EC',
      copperBorder: '#F6C8A8',
      gold: '#F5B841',
      goldSoft: '#FFF9EA',
      goldBorder: '#F9DC96',
      // Aliases rétrocompatibles
      orange: '#E86A1C',
      orangeHover: '#CC5711',
      orangeSoft: '#FFF4EC',
      orangeBorder: '#F6C8A8',
      yellow: '#F5B841',
      yellowSoft: '#FFF9EA',
      yellowBorder: '#F9DC96',
      black: '#0B0B0E',
      blackDeep: '#070709',
      blackElevated: '#16161A',
    },
    surface: {
      frame: '#E4E7EC',
      canvas: '#F7F8FA',
      secondary: '#E4E7EC',
      card: '#FFFFFF',
      inner: '#F3F4F6',
      subtle: '#F8F9FB',
      border: '#E4E7EC',
      borderStrong: '#D0D5DD',
    },
    dark: {
      frame: '#09090B',
      canvas: '#111114',
      card: '#18181C',
      inner: '#202026',
      border: 'rgba(255,255,255,0.10)',
      inkPrimary: '#F7F8FA',
      inkSecondary: '#A1A7B3',
    },
    ink: {
      primary: '#0B0B0E',
      secondary: '#525866',
      muted: '#8A92A0',
    },
    semantic: {
      success: '#15803D',
      successSoft: '#ECFDF3',
      warning: '#F5B841',
      warningSoft: '#FFF9EA',
      danger: '#DC2626',
      dangerSoft: '#FEF2F2',
    },
  },
  radii: {
    workspace: '30px',
    outerCard: '22px',
    innerCard: '16px',
    modal: '26px',
    control: '14px',
    pill: '9999px',
  },
  typography: {
    brand: 'Fraunces, Georgia, serif',
    display: 'Outfit, "Plus Jakarta Sans", system-ui, sans-serif',
    sans: '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif',
    mono: '"JetBrains Mono", ui-monospace, monospace',
  },
  layout: {
    railCollapsedPx: 64,
    railExpandedPx: 236,
    topbarHeightPx: 72,
    maxContentWidthPx: 1440,
  },
} as const;

// Alias rétrocompatible
export const TIKWIFI_TOKENS = MIKXALINK_TOKENS;
