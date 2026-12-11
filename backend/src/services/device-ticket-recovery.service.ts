import { IRouterRepository, ITicketRepository } from '../repositories/interfaces/repository.interfaces';
import { TicketEntity } from '../domain/types';
import { BadRequestError, NotFoundError, ServiceUnavailableError } from '../errors/AppError';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import {
  IMikrotikClientFactory,
  MikrotikCommandRejectedError,
  buildMikrotikConnectionConfig,
} from '../network/mikrotik';

const MAC_REGEX = /^[0-9A-F]{2}([:-][0-9A-F]{2}){5}$/i;
const IPV4_REGEX = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const RECOVERABLE_STATUSES = new Set(['active', 'sold']);

export interface DeviceReconnectInput {
  routerId: string;
  mac: string;
  ip: string;
}

export interface DeviceReconnectResult {
  /** Toujours vrai en cas de succès : l'appareil est connecté par le routeur, le code n'est jamais renvoyé. */
  connected: true;
  planName: string | null;
  expiresAt: string | null;
}

/**
 * « Retrouver mon ticket » sur le même téléphone, y compris pour un ticket acheté chez un vendeur.
 *
 * Le routeur relève l'adresse MAC de l'appareil à la première connexion (synchronisation des usages).
 * Depuis le portail captif, l'appareil envoie sa MAC et son IP (variables du Hotspot) : on retrouve
 * le ticket encore valable utilisé par cette MAC sur ce routeur, on vérifie que le routeur voit bien
 * cet appareil à cette adresse, puis le routeur le connecte lui-même. Le code du ticket ne quitte
 * jamais le serveur.
 */
export class DeviceTicketRecoveryService {
  constructor(
    private readonly ticketRepo: ITicketRepository,
    private readonly routerRepo: IRouterRepository,
    private readonly mikrotikFactory: IMikrotikClientFactory,
    private readonly now: () => Date = () => new Date(),
    private readonly masterKeyHexOverride?: string
  ) {}

  static normalizeMac(mac: string): string {
    return String(mac || '').trim().replace(/-/g, ':').toUpperCase();
  }

  async reconnect(input: DeviceReconnectInput): Promise<DeviceReconnectResult> {
    const mac = DeviceTicketRecoveryService.normalizeMac(input.mac);
    const ip = String(input.ip || '').trim();
    if (!MAC_REGEX.test(mac) || !IPV4_REGEX.test(ip) || mac === '00:00:00:00:00:00') {
      throw new BadRequestError(
        "Impossible d'identifier votre appareil. Ouvrez cette page depuis le portail Wi-Fi, puis réessayez."
      );
    }

    const router = await this.routerRepo.findById(input.routerId);
    if (!router) throw new NotFoundError('Point d’accès Wi-Fi introuvable.');

    const ticket = await this.findTicketForDevice(router.id, mac);
    if (!ticket) {
      throw new NotFoundError(
        'Aucun ticket encore valable n’a été utilisé par ce téléphone sur ce Wi-Fi. ' +
          'Si vous venez de vous connecter pour la première fois, réessayez dans une dizaine de minutes, ' +
          'ou saisissez le code inscrit sur votre ticket.'
      );
    }

    const client = this.mikrotikFactory.createClient(
      buildMikrotikConnectionConfig(router, RouterCryptoUtil.decryptCredentials(router.credentialsEncrypted, this.masterKeyHexOverride))
    );
    if (!client.findHotspotHostByMac || !client.loginHotspotDevice) {
      throw new ServiceUnavailableError('La reconnexion automatique n’est pas disponible sur ce routeur.');
    }

    let host: Awaited<ReturnType<NonNullable<typeof client.findHotspotHostByMac>>>;
    try {
      host = await client.findHotspotHostByMac(mac);
    } catch {
      throw new ServiceUnavailableError('Le routeur ne répond pas pour le moment. Réessayez dans un instant.');
    }
    // Protection : seul un appareil réellement présent sur ce Hotspot, à cette adresse, peut être connecté
    if (!host || host.address !== ip) {
      throw new BadRequestError(
        'Votre téléphone n’est pas reconnu sur ce Wi-Fi. Restez connecté au réseau Wi-Fi, puis réessayez.'
      );
    }

    const planName = ticket.planSnapshot?.planName ?? null;
    const expiresAt = ticket.expiresAt ? new Date(ticket.expiresAt).toISOString() : null;
    if (host.authorized) {
      return { connected: true, planName, expiresAt };
    }

    try {
      await client.loginHotspotDevice({
        username: ticket.code,
        password: ticket.password || ticket.code,
        macAddress: mac,
        ipAddress: ip,
      });
    } catch (err) {
      if (err instanceof MikrotikCommandRejectedError) {
        throw new BadRequestError(
          'Votre ticket a été retrouvé, mais le routeur refuse la connexion : il est probablement épuisé ou expiré.'
        );
      }
      throw new ServiceUnavailableError('Le routeur ne répond pas pour le moment. Réessayez dans un instant.');
    }
    return { connected: true, planName, expiresAt };
  }

  private async findTicketForDevice(routerId: string, mac: string): Promise<TicketEntity | null> {
    if (!this.ticketRepo.findByMacAddress) return null;
    const now = this.now().getTime();
    const candidates = (await this.ticketRepo.findByMacAddress(mac, 20)).filter((t) => {
      if (!RECOVERABLE_STATUSES.has(t.status)) return false;
      if (t.expiresAt && new Date(t.expiresAt).getTime() <= now) return false;
      return [t.firstLoginRouterId, t.provisionedRouterId, t.targetRouterId].includes(routerId);
    });
    candidates.sort(
      (a, b) => new Date(b.firstLoginAt || 0).getTime() - new Date(a.firstLoginAt || 0).getTime()
    );
    return candidates[0] || null;
  }
}
