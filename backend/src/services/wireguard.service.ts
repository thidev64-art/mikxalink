import * as crypto from 'node:crypto';
import * as os from 'node:os';
import {
  WireguardServerConfig,
  WireguardPeer,
  WireguardPeerClientConfig,
  WireguardServiceStatus,
  WireguardPeerStatus,
  WireguardVpnLog,
} from '../domain/types/wireguard.types';
import {
  WireguardServerConfigInput,
  CreateWireguardPeerInput,
} from '../domain/schemas/wireguard.schema';
import { IAuditLogRepository } from '../repositories/interfaces/repository.interfaces';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError, NotFoundError, ConflictError } from '../errors/AppError';
import { generateEntityId } from '../domain/utils/id-generator';

export interface WireguardServiceOverview {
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

export class WireguardService {
  private config: WireguardServerConfig;
  private peers: Map<string, WireguardPeer> = new Map();
  private vpnLogs: WireguardVpnLog[] = [];

  constructor(private auditLogRepo: IAuditLogRepository) {
    // Clé publique serveur X25519 par défaut
    const serverPair = this.generateKeyPair();

    // Détection réelle de la plateforme hôte :
    // WireGuard n'est pas configuré tant qu'un serveur dédié Linux avec wg n'est pas initialisé
    const isLinuxHost = process.platform === 'linux';

    this.config = {
      interfaceName: 'wg0',
      listenPort: 51820,
      endpoint: 'vpn.tikwifi.local:51820',
      publicKey: serverPair.publicKey,
      subnet: '10.8.0.0/24',
      serverIp: '10.8.0.1/24',
      dns: ['1.1.1.1', '8.8.8.8'],
      mtu: 1420,
      // Reflète fidèlement la réalité : "not_configured" ou "unavailable"
      status: isLinuxHost ? 'not_configured' : 'unavailable',
      updatedAt: new Date().toISOString(),
    };

    this.logEvent('info', 'config_change', 'Module WireGuard initialisé en mode sécurisé', {
      platform: process.platform,
      status: this.config.status,
    });
  }

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul le Super Admin a accès à l\'administration WireGuard VPN');
    }
  }

  /**
   * Génère une paire de clés standard X25519 (Curve25519) 32 octets base64
   */
  private generateKeyPair(): { publicKey: string; privateKey: string } {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
    const rawPub = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
    const rawPriv = privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32).toString('base64');
    return { publicKey: rawPub, privateKey: rawPriv };
  }

  private logEvent(
    level: 'info' | 'warn' | 'error',
    eventType: WireguardVpnLog['eventType'],
    message: string,
    details?: Record<string, unknown>,
    peer?: WireguardPeer
  ): void {
    const entry: WireguardVpnLog = {
      id: generateEntityId('VPNLOG'),
      timestamp: new Date().toISOString(),
      level,
      eventType,
      message,
      peerId: peer?.id ?? null,
      peerName: peer?.name ?? null,
      details,
    };
    this.vpnLogs.unshift(entry);
    if (this.vpnLogs.length > 500) {
      this.vpnLogs.pop();
    }
  }

  /**
   * Retourne l'état complet du service et les compteurs réels
   */
  async getOverview(context: ExecutionContext): Promise<WireguardServiceOverview> {
    this.requireSuperAdmin(context);

    const peerList = Array.from(this.peers.values());
    const activePeers = peerList.filter((p) => p.status === 'active');
    const disabledPeers = peerList.filter((p) => p.status === 'disabled');
    const revokedPeers = peerList.filter((p) => p.status === 'revoked');

    const totalBytesRx = peerList.reduce((acc, p) => acc + (p.transferRxBytes || 0), 0);
    const totalBytesTx = peerList.reduce((acc, p) => acc + (p.transferTxBytes || 0), 0);

    return {
      status: this.config.status,
      hostSupported: process.platform === 'linux',
      systemPlatform: `${os.type()} ${os.release()} (${process.platform})`,
      config: { ...this.config },
      stats: {
        totalPeers: peerList.length,
        activePeers: activePeers.length,
        disabledPeers: disabledPeers.length,
        revokedPeers: revokedPeers.length,
        totalBytesRx,
        totalBytesTx,
      },
    };
  }

  /**
   * Enregistre une configuration VPN
   */
  async updateConfig(
    input: WireguardServerConfigInput,
    context: ExecutionContext
  ): Promise<WireguardServerConfig> {
    this.requireSuperAdmin(context);

    this.config = {
      ...this.config,
      interfaceName: input.interfaceName,
      listenPort: input.listenPort,
      endpoint: input.endpoint,
      subnet: input.subnet,
      serverIp: input.subnet.replace(/\.0\/\d+$/, '.1/24'),
      dns: input.dns,
      mtu: input.mtu,
      status: process.platform === 'linux' ? 'not_configured' : 'unavailable',
      updatedAt: new Date().toISOString(),
    };

    await this.auditLogRepo.createLog({
      action: 'wireguard.config_update',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wireguard_config',
      targetId: 'server',
      changes: {
        after: {
          endpoint: input.endpoint,
          listenPort: input.listenPort,
          subnet: input.subnet,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    this.logEvent('info', 'config_change', `Configuration VPN mise à jour par ${context.actorId}`, {
      endpoint: input.endpoint,
      listenPort: input.listenPort,
    });

    return { ...this.config };
  }

  /**
   * Liste l'ensemble des pairs configurés
   */
  async listPeers(context: ExecutionContext, statusFilter?: WireguardPeerStatus): Promise<WireguardPeer[]> {
    this.requireSuperAdmin(context);
    let list = Array.from(this.peers.values());
    if (statusFilter) {
      list = list.filter((p) => p.status === statusFilter);
    }
    return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  /**
   * Récupère un pair par son identifiant
   */
  async getPeerById(id: string, context: ExecutionContext): Promise<WireguardPeer> {
    this.requireSuperAdmin(context);
    const peer = this.peers.get(id);
    if (!peer) {
      throw new NotFoundError(`Pair VPN introuvable avec l'identifiant ${id}`);
    }
    return { ...peer };
  }

  /**
   * Ajoute un nouveau pair VPN avec génération de clés X25519 et allocation IP
   */
  async createPeer(
    input: CreateWireguardPeerInput,
    context: ExecutionContext
  ): Promise<{ peer: WireguardPeer; clientConfig: WireguardPeerClientConfig }> {
    this.requireSuperAdmin(context);

    // Vérifier l'unicité du nom
    const existing = Array.from(this.peers.values()).find(
      (p) => p.name.toLowerCase() === input.name.trim().toLowerCase()
    );
    if (existing) {
      throw new ConflictError(`Un pair VPN porte déjà le nom "${input.name}"`);
    }

    const peerId = generateEntityId('WGP');
    const { publicKey, privateKey } = this.generateKeyPair();

    // Allocation de l'adresse IP suivante dans le sous-réseau (ex: 10.8.0.2, 10.8.0.3, ...)
    const allocatedIpNumber = this.peers.size + 2;
    const baseSubnetPrefix = this.config.subnet.split('.').slice(0, 3).join('.');
    const allocatedIp = `${baseSubnetPrefix}.${allocatedIpNumber}/32`;

    const now = new Date().toISOString();
    const newPeer: WireguardPeer = {
      id: peerId,
      name: input.name.trim(),
      publicKey,
      allowedIps: input.allowedIps && input.allowedIps.length > 0 ? input.allowedIps : [allocatedIp],
      endpoint: null,
      presharedKeyConfigured: Boolean(input.presharedKey),
      latestHandshakeAt: null,
      transferRxBytes: 0,
      transferTxBytes: 0,
      status: 'active',
      routerId: input.routerId || null,
      createdAt: now,
      updatedAt: now,
    };

    this.peers.set(peerId, newPeer);

    // Génération de la configuration client (MikroTik / WireGuard)
    const clientConfigText = [
      `# TikWiFi WireGuard VPN Client Configuration`,
      `# Peer Name: ${newPeer.name} (${newPeer.id})`,
      `# Generated at: ${now}`,
      ``,
      `[Interface]`,
      `PrivateKey = ${privateKey}`,
      `Address = ${allocatedIp}`,
      `DNS = ${this.config.dns.join(', ')}`,
      `MTU = ${this.config.mtu}`,
      ``,
      `[Peer]`,
      `PublicKey = ${this.config.publicKey}`,
      `Endpoint = ${this.config.endpoint}`,
      `AllowedIPs = ${this.config.subnet}`,
      `PersistentKeepalive = 25`,
    ].join('\n');

    const clientConfig: WireguardPeerClientConfig = {
      peerId: newPeer.id,
      peerName: newPeer.name,
      privateKey, // Uniquement renvoyé lors de la création pour affichage sécurisé
      publicKey: newPeer.publicKey,
      address: allocatedIp,
      dns: this.config.dns.join(', '),
      serverPublicKey: this.config.publicKey,
      serverEndpoint: this.config.endpoint,
      allowedIps: this.config.subnet,
      configText: clientConfigText,
    };

    await this.auditLogRepo.createLog({
      action: 'wireguard.peer_create',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wireguard_peers',
      targetId: peerId,
      changes: {
        after: {
          name: newPeer.name,
          allocatedIp,
          publicKey: newPeer.publicKey,
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    this.logEvent('info', 'peer_connect', `Nouveau pair créé : ${newPeer.name} (${allocatedIp})`, {
      peerId,
      allocatedIp,
    }, newPeer);

    return { peer: newPeer, clientConfig };
  }

  /**
   * Met à jour le statut d'un pair (active, disabled, revoked)
   */
  async updatePeerStatus(
    id: string,
    status: WireguardPeerStatus,
    context: ExecutionContext
  ): Promise<WireguardPeer> {
    this.requireSuperAdmin(context);

    const peer = this.peers.get(id);
    if (!peer) {
      throw new NotFoundError(`Pair VPN introuvable avec l'identifiant ${id}`);
    }

    const previousStatus = peer.status;
    peer.status = status;
    peer.updatedAt = new Date().toISOString();
    this.peers.set(id, peer);

    await this.auditLogRepo.createLog({
      action: 'wireguard.peer_status',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wireguard_peers',
      targetId: id,
      changes: {
        before: { status: previousStatus },
        after: { status },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    this.logEvent(
      status === 'revoked' ? 'warn' : 'info',
      status === 'revoked' ? 'security_alert' : 'peer_disconnect',
      `Statut du pair ${peer.name} modifié : ${previousStatus} -> ${status}`,
      { previousStatus, status },
      peer
    );

    return { ...peer };
  }

  /**
   * Révoque et supprime un pair
   */
  async deletePeer(id: string, context: ExecutionContext): Promise<boolean> {
    this.requireSuperAdmin(context);

    const peer = this.peers.get(id);
    if (!peer) {
      throw new NotFoundError(`Pair VPN introuvable avec l'identifiant ${id}`);
    }

    this.peers.delete(id);

    await this.auditLogRepo.createLog({
      action: 'wireguard.peer_delete',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'wireguard_peers',
      targetId: id,
      changes: {
        before: { name: peer.name },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    this.logEvent('warn', 'security_alert', `Pair révoqué et supprimé : ${peer.name}`, { id }, peer);

    return true;
  }

  /**
   * Retourne les logs et événements VPN
   */
  async getVpnLogs(context: ExecutionContext, limit = 50): Promise<WireguardVpnLog[]> {
    this.requireSuperAdmin(context);
    return this.vpnLogs.slice(0, limit);
  }
}
