import { apiClient } from './apiClient';

export interface WifiZoneItem {
  id: string;
  name: string;
  description?: string | null;
  routerIds: string[];
  status: 'active' | 'inactive';
  createdAt: string;
  updatedAt: string;
}

export interface PointOfSaleItem {
  id: string;
  name: string;
  zoneId: string;
  assignedVendorId?: string | null;
  location: {
    address: string;
    city: string;
    neighborhood?: string | null;
    notes?: string | null;
  };
  status: 'active' | 'suspended' | 'closed';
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
  pointOfSaleIds?: string[];
  status: 'active' | 'suspended' | 'inactive';
  activationStatus?: 'pending_activation' | 'active' | 'suspended';
  invitation?: VendorInvitationRecord | null;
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
      pointOfSaleIds?: string[];
      status?: 'active' | 'suspended' | 'inactive';
    }
  ): Promise<VendorItem> {
    return apiClient.patch<VendorItem>(`/vendors/${id}`, payload);
  },
};
