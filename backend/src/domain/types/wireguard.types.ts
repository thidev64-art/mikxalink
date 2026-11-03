export type WireguardServiceStatus = 'active' | 'not_configured' | 'unavailable' | 'error';
export type WireguardPeerStatus = 'active' | 'disabled' | 'revoked';

export interface WireguardServerConfig {
  interfaceName: string; // ex: "wg0"
  listenPort: number; // ex: 51820
  endpoint: string; // ex: "vpn.tikwifi.local:51820"
  publicKey: string; // Clé publique X25519 Base64
  subnet: string; // ex: "10.8.0.0/24"
  serverIp: string; // ex: "10.8.0.1/24"
  dns: string[]; // ex: ["1.1.1.1"]
  mtu: number; // ex: 1420
  status: WireguardServiceStatus;
  updatedAt: string;
}

export interface WireguardPeer {
  id: string; // ex: "WGP-d65b1d5b"
  name: string; // ex: "MikroTik-Cotonou-Central"
  publicKey: string;
  allowedIps: string[]; // ex: ["10.8.0.2/32"]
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
  privateKey?: string; // Éphémère, uniquement à la création
  publicKey: string;
  address: string;
  dns: string;
  serverPublicKey: string;
  serverEndpoint: string;
  allowedIps: string;
  configText: string;
}

export interface WireguardVpnLog {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  eventType: 'handshake' | 'peer_connect' | 'peer_disconnect' | 'config_change' | 'security_alert';
  peerId?: string | null;
  peerName?: string | null;
  message: string;
  details?: Record<string, unknown>;
}

