import { apiClient } from './apiClient';

export type WireguardServiceStatus = 'active' | 'not_configured' | 'unavailable' | 'error';
export type WireguardPeerStatus = 'active' | 'disabled' | 'revoked';

export interface WireguardServerConfig {
  interfaceName: string;
  listenPort: number;
  endpoint: string;
  publicKey: string;
  subnet: string;
  serverIp: string;
  dns: string[];
  mtu: number;
  status: WireguardServiceStatus;
  updatedAt: string;
}

export interface WireguardPeer {
  id: string;
  name: string;
  publicKey: string;
  allowedIps: string[];
  endpoint?: string | null;
  presharedKeyConfigured: boolean;
  latestHandshakeAt: string | null;
  transferRxBytes: number;
  transferTxBytes: number;
  status: WireguardPeerStatus;
  routerId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WireguardPeerClientConfig {
  peerId: string;
  peerName: string;
  privateKey?: string;
  publicKey: string;
  address: string;
  dns: string;
  serverPublicKey: string;
  serverEndpoint: string;
  allowedIps: string;
  configText: string;
}

export interface WireguardOverview {
  status: WireguardServiceStatus;
  hostSupported: boolean;
  systemPlatform: string;
  config: WireguardServerConfig;
  stats: {
    totalPeers: number;
    activePeers: number;
    disabledPeers: number;
    revokedPeers: number;
    totalBytesRx: number;
    totalBytesTx: number;
  };
}

export interface WireguardVpnLog {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  eventType: string;
  peerId?: string | null;
  peerName?: string | null;
  message: string;
}

export const wireguardService = {
  async getOverview(): Promise<WireguardOverview> {
    return apiClient.get<WireguardOverview>('/admin/wireguard/status');
  },

  async updateConfig(payload: {
    interfaceName: string;
    listenPort: number;
    endpoint: string;
    subnet: string;
    mtu: number;
    dns: string[];
  }): Promise<WireguardServerConfig> {
    return apiClient.post<WireguardServerConfig>('/admin/wireguard/config', payload);
  },

  async listPeers(status?: WireguardPeerStatus): Promise<WireguardPeer[]> {
    const qs = status ? `?status=${status}` : '';
    return apiClient.get<WireguardPeer[]>(`/admin/wireguard/peers${qs}`);
  },

  async getPeerById(id: string): Promise<WireguardPeer> {
    return apiClient.get<WireguardPeer>(`/admin/wireguard/peers/${id}`);
  },

  async createPeer(payload: {
    name: string;
    routerId?: string | null;
    presharedKey?: boolean;
    allowedIps?: string[];
  }): Promise<{ peer: WireguardPeer; clientConfig: WireguardPeerClientConfig }> {
    return apiClient.post<{ peer: WireguardPeer; clientConfig: WireguardPeerClientConfig }>(
      '/admin/wireguard/peers',
      payload
    );
  },

  async updatePeerStatus(id: string, status: WireguardPeerStatus): Promise<WireguardPeer> {
    return apiClient.patch<WireguardPeer>(`/admin/wireguard/peers/${id}/status`, { status });
  },

  async deletePeer(id: string): Promise<{ success: boolean; message: string }> {
    return apiClient.delete<{ success: boolean; message: string }>(`/admin/wireguard/peers/${id}`);
  },

  async getVpnLogs(limit = 50): Promise<WireguardVpnLog[]> {
    return apiClient.get<WireguardVpnLog[]>(`/admin/wireguard/logs?limit=${limit}`);
  },
};

