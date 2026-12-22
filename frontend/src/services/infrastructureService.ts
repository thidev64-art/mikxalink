import { apiClient } from './apiClient';

export type CommercialEntityType = 'wifi_zone' | 'point_of_sale' | 'vendor' | 'router';

export interface DependencySampleItem {
  id: string;
  name?: string;
  status?: string;
}

export interface DependencyDetail {
  type: string;
  label: string;
  count: number;
  blockingForArchive: boolean;
  blockingForDelete: boolean;
  sampleIds?: string[];
  items?: DependencySampleItem[];
}

export interface EntityDependenciesReport {
  entityId: string;
  entityType: CommercialEntityType;
  entityName: string;
  currentStatus: string;
  canArchive: boolean;
  canDelete: boolean;
  hasHistoricalData: boolean;
  archiveBlockReasons: string[];
  deleteBlockReasons: string[];
  recommendedAction: 'delete' | 'archive' | 'resolve_dependencies';
  dependencies: DependencyDetail[];
}

export interface CommercialAssignmentHistoryEntry {
  vendorId: string | null;
  vendorName?: string | null;
  pointOfSaleId: string;
  pointOfSaleName?: string | null;
  action: 'assigned' | 'replaced' | 'unassigned';
  previousVendorId?: string | null;
  previousVendorName?: string | null;
  reason?: string | null;
  actorId: string;
  changedAt: string;
}

export interface WifiZoneItem {
  id: string;
  name: string;
  description?: string | null;
  routerIds: string[];
  status: 'active' | 'inactive' | 'archived';
  /** Frais MoneyFusion ajoutés au prix payé par le client en ligne (absent = oui). */
  customerPaysOnlineFees?: boolean;
  archivedAt?: string | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PointOfSaleItem {
  id: string;
  name: string;
  zoneId: string;
  assignedVendorId?: string | null;
  assignmentHistory?: CommercialAssignmentHistoryEntry[];
  location: {
    address: string;
    city: string;
    neighborhood?: string | null;
    notes?: string | null;
  };
  status: 'active' | 'suspended' | 'closed' | 'archived';
  archivedAt?: string | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VendorInvitationRecord {
  token: string;
  expiresAt: string;
  sentAt: string;
  usedAt?: string | null;
}

export interface VendorItem {
  id: string;
  userId?: string | null;
  businessName: string;
  contactName: string;
  fullName?: string;
  phone: string;
  email?: string | null;
  assignedPointOfSaleId?: string | null;
  pointOfSaleIds?: string[];
  assignmentHistory?: CommercialAssignmentHistoryEntry[];
  status: 'active' | 'suspended' | 'inactive' | 'archived';
  activationStatus?: 'pending_activation' | 'active' | 'suspended';
  invitation?: VendorInvitationRecord | null;
  archivedAt?: string | null;
  archivedBy?: string | null;
  archiveReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VerifyInvitationResponse {
  valid: boolean;
  reason?: 'not_found' | 'already_used' | 'expired' | 'suspended' | 'revoked';
  vendor?: {
    id: string;
    fullName: string;
    businessName: string | null;
    email: string | null;
    phone: string;
  };
  expiresAt?: string;
}

export const infrastructureService = {
  // Zones Wi-Fi
  async listWifiZones(): Promise<WifiZoneItem[]> {
    return apiClient.get<WifiZoneItem[]>('/wifi-zones');
  },

  async createWifiZone(payload: { name: string; description?: string; routerIds?: string[] }): Promise<WifiZoneItem> {
    return apiClient.post<WifiZoneItem>('/wifi-zones', payload);
  },

  async updateWifiZone(
    id: string,
    payload: {
      name?: string;
      description?: string | null;
      routerIds?: string[];
      status?: 'active' | 'inactive';
      customerPaysOnlineFees?: boolean;
    }
  ): Promise<WifiZoneItem> {
    return apiClient.patch<WifiZoneItem>(`/wifi-zones/${id}`, payload);
  },

  async getWifiZoneDependencies(id: string): Promise<EntityDependenciesReport> {
    return apiClient.get<EntityDependenciesReport>(`/wifi-zones/${id}/dependencies`);
  },

  async archiveWifiZone(id: string, reason?: string): Promise<WifiZoneItem> {
    return apiClient.post<WifiZoneItem>(`/wifi-zones/${id}/archive`, reason ? { reason } : {});
  },

  async deleteWifiZone(id: string): Promise<{ deleted: boolean; id: string }> {
    return apiClient.delete<{ deleted: boolean; id: string }>(`/wifi-zones/${id}`);
  },

  // Points de Vente
  async listPointsOfSale(): Promise<PointOfSaleItem[]> {
    return apiClient.get<PointOfSaleItem[]>('/points-of-sale');
  },

  async createPointOfSale(payload: {
    name: string;
    zoneId: string;
    assignedVendorId?: string | null;
    location: { address: string; city: string; neighborhood?: string; notes?: string };
  }): Promise<PointOfSaleItem> {
    return apiClient.post<PointOfSaleItem>('/points-of-sale', payload);
  },

  async updatePointOfSale(
    id: string,
    payload: {
      name?: string;
      zoneId?: string;
      assignedVendorId?: string | null;
      location?: { address: string; city: string; neighborhood?: string; notes?: string };
      status?: 'active' | 'suspended' | 'closed';
    }
  ): Promise<PointOfSaleItem> {
    return apiClient.patch<PointOfSaleItem>(`/points-of-sale/${id}`, payload);
  },

  async getPointOfSaleDependencies(id: string): Promise<EntityDependenciesReport> {
    return apiClient.get<EntityDependenciesReport>(`/points-of-sale/${id}/dependencies`);
  },

  async assignVendorToPos(
    id: string,
    payload: { vendorId: string; reason?: string }
  ): Promise<PointOfSaleItem> {
    return apiClient.post<PointOfSaleItem>(`/points-of-sale/${id}/assign-vendor`, payload);
  },

  async replaceVendorOnPos(
    id: string,
    payload: { vendorId: string; reason?: string }
  ): Promise<PointOfSaleItem> {
    return apiClient.post<PointOfSaleItem>(`/points-of-sale/${id}/replace-vendor`, payload);
  },

  async unassignVendorFromPos(
    id: string,
    payload?: { reason?: string }
  ): Promise<PointOfSaleItem> {
    return apiClient.post<PointOfSaleItem>(`/points-of-sale/${id}/unassign-vendor`, payload || {});
  },

  async archivePointOfSale(id: string, reason?: string): Promise<PointOfSaleItem> {
    return apiClient.post<PointOfSaleItem>(
      `/points-of-sale/${id}/archive`,
      reason ? { reason } : {}
    );
  },

  async deletePointOfSale(id: string): Promise<{ deleted: boolean; id: string }> {
    return apiClient.delete<{ deleted: boolean; id: string }>(`/points-of-sale/${id}`);
  },

  // Vendeurs
  async listVendors(): Promise<VendorItem[]> {
    return apiClient.get<VendorItem[]>('/vendors');
  },

  async getVendor(id: string = 'me'): Promise<VendorItem> {
    return apiClient.get<VendorItem>(`/vendors/${id}`);
  },

  async createVendor(payload: {
    userId?: string | null;
    fullName?: string;
    businessName: string;
    contactName: string;
    phone: string;
    email?: string | null;
    assignedPointOfSaleId?: string | null;
    pointOfSaleIds?: string[];
  }): Promise<VendorItem> {
    return apiClient.post<VendorItem>('/vendors', payload);
  },

  async inviteVendor(id: string): Promise<VendorItem> {
    return apiClient.post<VendorItem>(`/vendors/${id}/invite`);
  },

  async revokeVendorInvitation(id: string): Promise<VendorItem> {
    return apiClient.post<VendorItem>(`/vendors/${id}/revoke-invitation`);
  },

  async updateVendorStatus(
    id: string,
    payload: { status?: 'active' | 'suspended' | 'inactive'; activationStatus?: 'pending_activation' | 'active' | 'suspended' }
  ): Promise<VendorItem> {
    return apiClient.patch<VendorItem>(`/vendors/${id}/status`, payload);
  },

  async verifyInvitation(token: string): Promise<VerifyInvitationResponse> {
    return apiClient.get<VerifyInvitationResponse>(`/vendors/invitations/verify?token=${encodeURIComponent(token)}`);
  },

  async acceptInvitation(token: string): Promise<VendorItem> {
    return apiClient.post<VendorItem>('/vendors/invitations/accept', { token });
  },

  async updateVendor(
    id: string,
    payload: {
      businessName?: string;
      contactName?: string;
      phone?: string;
      email?: string | null;
      assignedPointOfSaleId?: string | null;
      pointOfSaleIds?: string[];
      status?: 'active' | 'suspended' | 'inactive';
    }
  ): Promise<VendorItem> {
    return apiClient.patch<VendorItem>(`/vendors/${id}`, payload);
  },

  async getVendorDependencies(id: string): Promise<EntityDependenciesReport> {
    return apiClient.get<EntityDependenciesReport>(`/vendors/${id}/dependencies`);
  },

  async archiveVendor(id: string, reason?: string): Promise<VendorItem> {
    return apiClient.post<VendorItem>(`/vendors/${id}/archive`, reason ? { reason } : {});
  },

  async deleteVendor(id: string): Promise<{ deleted: boolean; id: string }> {
    return apiClient.delete<{ deleted: boolean; id: string }>(`/vendors/${id}`);
  },
};
