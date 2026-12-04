import { apiClient } from './apiClient';

export type HotspotFileCategory =
  | 'directory'
  | 'html'
  | 'css'
  | 'javascript'
  | 'image'
  | 'font'
  | 'text'
  | 'other';

export interface CaptivePortalRouterSummary {
  id: string;
  name: string;
  model: string | null;
  rosVersion: 'v6' | 'v7';
  status: string;
  zoneIds: string[];
  zoneNames: string[];
  lastSeenAt: string | null;
}

export interface MikrotikHotspotFileEntry {
  id?: string;
  name: string;
  relativePath: string;
  baseName: string;
  parentPath: string | null;
  type: 'file' | 'directory';
  category: HotspotFileCategory;
  mimeType: string;
  sizeBytes: number;
  creationTime: string | null;
  isMainLoginFile: boolean;
  isTextPreviewable: boolean;
  isAllowedResource: boolean;
  apiRetrievable: boolean;
  apiLimitationReason?: string | null;
}

export interface HotspotTreeNode {
  name: string;
  relativePath: string;
  type: 'directory' | 'file';
  category: HotspotFileCategory;
  sizeBytes: number;
  isMainLoginFile: boolean;
  isTextPreviewable: boolean;
  apiRetrievable: boolean;
  children?: HotspotTreeNode[];
}

export interface ExploreHotspotFilesResult {
  router: {
    id: string;
    name: string;
    identity: string;
    rosVersion: 'v6' | 'v7';
    rawVersion: string;
    model: string | null;
    status: string;
    zoneIds: string[];
    latencyMs: number;
  };
  hotspot: {
    directory: string;
    serverProfileName: string;
    hotspotServerName: string | null;
    exists: boolean;
    hasMainLoginFile: boolean;
    mainLoginFilePath: string | null;
  };
  summary: {
    totalDirectories: number;
    totalFiles: number;
    totalSizeBytes: number;
    htmlCount: number;
    cssCount: number;
    jsCount: number;
    imageCount: number;
    otherCount: number;
    apiLimitedCount: number;
  };
  entries: MikrotikHotspotFileEntry[];
  tree: HotspotTreeNode[];
  exploredAt: string;
}

export interface HotspotFileTextPreview {
  routerId: string;
  hotspotDirectory: string;
  relativePath: string;
  name: string;
  category: HotspotFileCategory;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  isMainLoginFile: boolean;
  contentText: string;
  base64Content?: string | null;
}

export interface HotspotPortalBackupFileRecord {
  relativePath: string;
  originalRouterPath: string;
  baseName: string;
  category: HotspotFileCategory;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  isMainLoginFile: boolean;
  storageRelativePath: string | null;
  status: 'saved' | 'skipped_api_limit' | 'failed';
  errorMessage: string | null;
}

export interface HotspotPortalBackupItem {
  id: string;
  routerId: string;
  routerName: string;
  routerIdentity: string | null;
  rosVersion: 'v6' | 'v7';
  zoneId: string | null;
  hotspotDirectory: string;
  serverProfileName: string;
  version: number;
  status: 'in_progress' | 'completed' | 'completed_with_warnings' | 'failed';
  totalFilesDiscovered: number;
  filesSavedCount: number;
  filesSkippedCount: number;
  filesFailedCount: number;
  totalBytesSaved: number;
  hasMainLoginFile: boolean;
  storagePath: string;
  files: HotspotPortalBackupFileRecord[];
  warnings: string[];
  errorMessage: string | null;
  retrievedByUserId: string;
  retrievedAt: string;
  createdAt: string;
  updatedAt: string;
}

export const captivePortalService = {
  async listRouters(): Promise<CaptivePortalRouterSummary[]> {
    return apiClient.get<CaptivePortalRouterSummary[]>('/admin/captive-portals/routers');
  },

  async exploreRouterFiles(routerId: string): Promise<ExploreHotspotFilesResult> {
    return apiClient.get<ExploreHotspotFilesResult>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/files`
    );
  },

  async previewLiveRouterFile(
    routerId: string,
    relativePath: string
  ): Promise<HotspotFileTextPreview> {
    const params = new URLSearchParams({ path: relativePath });
    return apiClient.get<HotspotFileTextPreview>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/files/preview?${params.toString()}`
    );
  },

  async downloadLiveRouterFile(
    routerId: string,
    relativePath: string,
    fallbackFileName?: string
  ): Promise<void> {
    const params = new URLSearchParams({ path: relativePath });
    const { blob, fileName } = await apiClient.downloadBlob(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/files/download?${params.toString()}`
    );

    const downloadName = fileName || fallbackFileName || relativePath.split('/').pop() || 'fichier';
    const blobUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = downloadName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(blobUrl);
  },

  async retrieveAndBackupPortal(routerId: string): Promise<HotspotPortalBackupItem> {
    return apiClient.post<HotspotPortalBackupItem>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/retrieve`,
      {}
    );
  },

  async listRouterBackups(routerId: string): Promise<HotspotPortalBackupItem[]> {
    return apiClient.get<HotspotPortalBackupItem[]>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/backups`
    );
  },

  async getBackupDetails(
    routerId: string,
    backupId: string
  ): Promise<HotspotPortalBackupItem> {
    return apiClient.get<HotspotPortalBackupItem>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/backups/${encodeURIComponent(backupId)}`
    );
  },

  async previewBackupFile(
    routerId: string,
    backupId: string,
    relativePath: string
  ): Promise<HotspotFileTextPreview> {
    const params = new URLSearchParams({ path: relativePath });
    return apiClient.get<HotspotFileTextPreview>(
      `/admin/captive-portals/routers/${encodeURIComponent(routerId)}/backups/${encodeURIComponent(backupId)}/files/preview?${params.toString()}`
    );
  },
};
