import { apiClient } from './apiClient';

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
  category: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  isMainLoginFile: boolean;
  isText: boolean;
  lastModifiedAt: string | Date;
}

export type PortalPublicationStatus = 'in_progress' | 'succeeded' | 'failed';

export interface HotspotPortalDraftEntity {
  id: string;
  routerId: string;
  routerName: string;
  routerIdentity: string | null;
  rosVersion: string;
  hotspotDirectory: string;
  sourceBackupId: string;
  sourceBackupVersion: number;
  status: 'draft' | 'modified' | 'ready_for_review';
  visualConfig: VisualPortalConfig;
  files: HotspotDraftFileRecord[];
  storagePath: string;
  isDirty: boolean;
  lastSynchronizedMode: 'visual' | 'code' | 'initial';
  lastSavedByUserId: string;
  hasMainLoginFile?: boolean;
  warnings?: string[];
  lastPublicationId?: string | null;
  lastPublishedAt?: string | null;
  lastPublishedByUserId?: string | null;
  lastPublishedPackageHash?: string | null;
  lastPublicationStatus?: PortalPublicationStatus | null;
  createdAt: string;
  updatedAt: string;
}

export interface HotspotPublishedFileRecord {
  relativePath: string;
  fullRouterPath: string;
  action: 'created' | 'updated' | 'unchanged' | 'restored' | 'removed';
  sizeBytes: number;
  sha256: string;
  verified: boolean;
  transportUsed: string | null;
  errorMessage: string | null;
}

export interface HotspotPortalPublicationEntity {
  id: string;
  routerId: string;
  routerName: string;
  routerIdentity: string | null;
  rosVersion: 'v6' | 'v7';
  hotspotDirectory: string;
  serverProfileName: string;
  operation: 'publish' | 'restore';
  status: PortalPublicationStatus;
  sourceDraftId: string | null;
  sourceBackupId: string | null;
  preOperationBackupId: string | null;
  preOperationBackupVersion: number | null;
  packageHash: string;
  filesPlannedCount: number;
  filesUploadedCount: number;
  filesVerifiedCount: number;
  filesRemovedOnRollbackCount: number;
  totalBytesTransferred: number;
  files: HotspotPublishedFileRecord[];
  warnings: string[];
  errorMessage: string | null;
  rollbackStatus: 'not_needed' | 'rolled_back' | 'rollback_failed';
  rollbackMessage: string | null;
  actorId: string;
  actorRole: string;
  notes: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface CaptivePortalPublicationSummaryDto {
  routerId: string;
  currentDraftPackageHash: string | null;
  isDraftDirty: boolean;
  isSyncedWithPublished: boolean;
  isPublishingNow: boolean;
  effectiveState:
    | 'no_draft'
    | 'draft_unsaved'
    | 'draft_saved'
    | 'publishing'
    | 'published'
    | 'failed';
  lastPublication: HotspotPortalPublicationEntity | null;
  history: HotspotPortalPublicationEntity[];
}

export interface PublishPreflightFileDiff {
  relativePath: string;
  fullRouterPath: string;
  action: 'create' | 'update' | 'unchanged';
  localSizeBytes: number;
  remoteSizeBytes: number | null;
  localSha256: string;
  requiresFtpOnV6: boolean;
}

export interface CaptivePortalPublishPreflightDto {
  router: {
    id: string;
    name: string;
    identity: string;
    rosVersion: 'v6' | 'v7';
    rawVersion: string;
    model: string | null;
    latencyMs: number;
  };
  hotspot: {
    directory: string;
    serverProfileName: string;
    hotspotServerName: string | null;
    directoryExists: boolean;
  };
  draft: {
    id: string;
    isDirty: boolean;
    sourceBackupId: string;
    sourceBackupVersion: number;
    updatedAt: string;
    packageHash: string;
  };
  validation: {
    isValid: boolean;
    errors: string[];
    warnings: string[];
    totalFiles: number;
    totalBytes: number;
  };
  diff: {
    toCreateCount: number;
    toUpdateCount: number;
    unchangedCount: number;
    preservedRemoteFilesCount: number;
    files: PublishPreflightFileDiff[];
    preservedRemoteFiles: string[];
  };
  concurrency: {
    isLocked: boolean;
  };
  lastPublication: HotspotPortalPublicationEntity | null;
}

export interface DraftFileContentResponse {
  relativePath: string;
  content: string;
  mimeType: string;
}

export const captivePortalEditorService = {
  /**
   * Récupère ou initialise automatiquement le brouillon de travail du routeur.
   */
  async getDraft(routerId: string, autoTemplate = false): Promise<HotspotPortalDraftEntity> {
    const params = autoTemplate ? '?autoTemplate=true' : '';
    return apiClient.get<HotspotPortalDraftEntity>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/draft${params}`
    );
  },

  /**
   * Initialise ou réinitialise explicitement le brouillon depuis une sauvegarde spécifique ou le modèle TikWiFi.
   */
  async initDraft(
    routerId: string,
    backupId?: string,
    useTemplate = false
  ): Promise<HotspotPortalDraftEntity> {
    return apiClient.post<HotspotPortalDraftEntity>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/draft/init`,
      { backupId, useTemplate }
    );
  },

  /**
   * Met à jour la personnalisation visuelle et synchronise les fichiers du brouillon.
   */
  async updateVisualConfig(
    routerId: string,
    config: Partial<VisualPortalConfig>
  ): Promise<HotspotPortalDraftEntity> {
    return apiClient.put<HotspotPortalDraftEntity>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/draft/visual`,
      config
    );
  },

  /**
   * Lit le contenu textuel d'un fichier du brouillon pour l'éditeur de code avancé.
   */
  async getDraftFileContent(
    routerId: string,
    relativePath: string
  ): Promise<DraftFileContentResponse> {
    const q = new URLSearchParams({ path: relativePath });
    return apiClient.get<DraftFileContentResponse>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/draft/files/content?${q.toString()}`
    );
  },

  /**
   * Sauvegarde le contenu d'un fichier édité dans l'éditeur de code avancé.
   */
  async saveDraftFileContent(
    routerId: string,
    relativePath: string,
    content: string
  ): Promise<HotspotPortalDraftEntity> {
    return apiClient.put<HotspotPortalDraftEntity>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/draft/files/content`,
      { path: relativePath, content }
    );
  },

  /**
   * Crée un nouveau fichier dans le répertoire du brouillon.
   */
  async createDraftFile(
    routerId: string,
    relativePath: string,
    initialContent: string
  ): Promise<HotspotPortalDraftEntity> {
    return apiClient.post<HotspotPortalDraftEntity>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/draft/files`,
      { path: relativePath, initialContent }
    );
  },

  /**
   * Sauvegarde formellement l'état du brouillon.
   */
  async saveDraftState(routerId: string): Promise<HotspotPortalDraftEntity> {
    return apiClient.post<HotspotPortalDraftEntity>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/draft/save`
    );
  },

  /**
   * Réinitialise le brouillon depuis la sauvegarde d'origine.
   */
  async resetDraft(routerId: string): Promise<HotspotPortalDraftEntity> {
    return apiClient.post<HotspotPortalDraftEntity>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/draft/reset`
    );
  },

  /**
   * Récupère le HTML complet simulé avec variables RouterOS pour l'injecter dans un iframe sécurisé (srcDoc).
   */
  async getPreviewHtml(
    routerId: string,
    options?: { simError?: boolean; simUser?: string }
  ): Promise<string> {
    const params = new URLSearchParams();
    if (options?.simError) params.append('simError', 'true');
    if (options?.simUser) params.append('simUser', options.simUser);
    params.append('_t', Date.now().toString());

    return apiClient.get<string>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/draft/preview?${params.toString()}`
    );
  },

  /**
   * Récupère l'état consolidé (brouillon vs publié) et l'historique des publications/restaurations.
   */
  async getPublicationStatus(routerId: string): Promise<CaptivePortalPublicationSummaryDto> {
    return apiClient.get<CaptivePortalPublicationSummaryDto>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/publications`
    );
  },

  /**
   * Vérifie l'accessibilité du MikroTik cible, inspecte les fichiers Hotspot et prépare le résumé avant confirmation.
   */
  async getPublishPreflight(routerId: string): Promise<CaptivePortalPublishPreflightDto> {
    return apiClient.get<CaptivePortalPublishPreflightDto>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/publish/preflight`
    );
  },

  /**
   * Publie explicitement le portail captif sur le MikroTik cible après sauvegarde préalable.
   */
  async publishToRouter(
    routerId: string,
    payload: { confirmed: true; expectedPackageHash?: string; notes?: string }
  ): Promise<HotspotPortalPublicationEntity> {
    return apiClient.post<HotspotPortalPublicationEntity>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/publish`,
      payload
    );
  },

  /**
   * Restaure explicitement une sauvegarde versionnée sur le routeur MikroTik physique.
   */
  async restoreBackup(
    routerId: string,
    backupId: string,
    payload: { confirmed: true; notes?: string }
  ): Promise<HotspotPortalPublicationEntity> {
    return apiClient.post<HotspotPortalPublicationEntity>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/backups/${encodeURIComponent(backupId)}/restore`,
      payload
    );
  },
};
