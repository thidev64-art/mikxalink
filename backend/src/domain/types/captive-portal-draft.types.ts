import { HotspotFileCategory } from '../../network/mikrotik';
import { RouterOSVersion } from './index';

export type PortalActionButtonType = 'buy_online' | 'has_ticket' | 'find_vendor' | 'custom';
export type PortalActionButtonStyle = 'primary' | 'secondary' | 'outline';

export interface PortalActionButton {
  id: string;
  type: PortalActionButtonType;
  label: string;
  enabled: boolean;
  order: number;
  destination: string;
  style: PortalActionButtonStyle;
}

export interface VisualPortalColors {
  primary: string;
  secondary: string;
  background: string;
  cardBackground: string;
  textColor: string;
  buttonPrimaryBg: string;
  buttonPrimaryText: string;
  buttonHoverBg: string;
}

export interface VisualPortalTypography {
  fontFamily: string;
  headingSize: string;
  bodySize: string;
}

export interface VisualPortalLayout {
  borderRadius: string;
  spacing: string;
  alignment: 'left' | 'center' | 'right';
}

export interface VisualPortalConfig {
  brandName: string;
  networkSsid: string;
  title: string;
  subtitle: string;
  welcomeText: string;
  logoUrl: string | null;
  backgroundImageUrl: string | null;
  selectedZoneId?: string | null;
  colors: VisualPortalColors;
  typography: VisualPortalTypography;
  layout: VisualPortalLayout;
  buttons: PortalActionButton[];
}

export interface HotspotDraftFileRecord {
  relativePath: string;
  baseName: string;
  category: HotspotFileCategory;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  isMainLoginFile: boolean;
  isText: boolean;
  lastModifiedAt: Date;
}

export type PortalDraftStatus = 'draft' | 'modified' | 'ready_for_review';

export type PortalPublicationStatus = 'in_progress' | 'succeeded' | 'failed';

export interface HotspotPortalDraftEntity {
  id: string;
  routerId: string;
  routerName: string;
  routerIdentity: string | null;
  rosVersion: RouterOSVersion;
  hotspotDirectory: string;
  sourceBackupId: string;
  sourceBackupVersion: number;
  status: PortalDraftStatus;
  visualConfig: VisualPortalConfig;
  files: HotspotDraftFileRecord[];
  storagePath: string;
  isDirty: boolean;
  lastSynchronizedMode: 'visual' | 'code' | 'initial';
  lastSavedByUserId: string;
  hasMainLoginFile?: boolean;
  warnings?: string[];
  lastPublicationId?: string | null;
  lastPublishedAt?: Date | null;
  lastPublishedByUserId?: string | null;
  lastPublishedPackageHash?: string | null;
  lastPublicationStatus?: PortalPublicationStatus | null;
  createdAt: Date;
  updatedAt: Date;
}

export const DEFAULT_VISUAL_PORTAL_CONFIG: VisualPortalConfig = {
  brandName: 'TikWiFi Hotspot',
  networkSsid: 'TikWiFi_HighSpeed',
  title: 'Bienvenue sur le réseau Wi-Fi',
  subtitle: 'Connexion Internet rapide et sécurisée',
  welcomeText: 'Choisissez une option ci-dessous pour activer ou acheter votre accès Internet.',
  logoUrl: null,
  backgroundImageUrl: null,
  colors: {
    primary: '#F59E0B',
    secondary: '#1F2937',
    background: '#0F172A',
    cardBackground: '#1E293B',
    textColor: '#F8FAFC',
    buttonPrimaryBg: '#F59E0B',
    buttonPrimaryText: '#000000',
    buttonHoverBg: '#D97706',
  },
  typography: {
    fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
    headingSize: '1.75rem',
    bodySize: '0.95rem',
  },
  layout: {
    borderRadius: '12px',
    spacing: '1.25rem',
    alignment: 'center',
  },
  buttons: [
    {
      id: 'btn-buy-online',
      type: 'buy_online',
      label: 'Acheter un ticket',
      enabled: true,
      order: 1,
      destination: '/buy',
      style: 'primary',
    },
    {
      id: 'btn-has-ticket',
      type: 'has_ticket',
      label: "J'ai déjà un ticket",
      enabled: true,
      order: 2,
      destination: '#login-section',
      style: 'secondary',
    },
    {
      id: 'btn-find-vendor',
      type: 'find_vendor',
      label: 'Trouver un vendeur',
      enabled: true,
      order: 3,
      destination: '/points-de-vente',
      style: 'outline',
    },
  ],
};

