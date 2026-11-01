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

export interface VendorItem {
  id: string;
  userId: string;
  businessName: string;
  contactName: string;
  phone: string;
  email?: string | null;
  pointOfSaleIds?: string[];
  status: 'active' | 'suspended' | 'inactive';
  createdAt: string;
  updatedAt: string;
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
    userId: string;
    businessName: string;
    contactName: string;
    phone: string;
    email?: string;
  }): Promise<VendorItem> {
    return apiClient.post<VendorItem>('/vendors', payload);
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
