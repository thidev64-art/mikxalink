import crypto from 'crypto';
import webpush from 'web-push';
import { NotificationEntity, PushSubscriptionEntity, UserRole } from '../domain/types';
import { IPushSubscriptionRepository } from '../repositories/interfaces/repository.interfaces';
import { BadRequestError } from '../errors/AppError';

/**
 * Notifications push (Web Push) : chaque notification créée dans l'application est aussi envoyée
 * aux appareils abonnés de ses destinataires, même application fermée.
 *
 * - La clé privée VAPID reste sur le serveur ; le navigateur ne reçoit que la clé publique.
 * - Le serveur n'envoie qu'aux services push des navigateurs (Google, Mozilla, Apple, Microsoft) :
 *   une adresse fournie par un client ne peut pas servir à faire appeler un autre serveur.
 * - Quota Firestore : les abonnements sont gardés en mémoire (relus au plus toutes les 10 min) ;
 *   un envoi ne coûte aucune lecture.
 */

const ALLOWED_PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];
const MAX_SUBSCRIPTIONS = 2000;
const MAX_DEVICES_PER_USER = 10;
const CACHE_TTL_MS = 10 * 60 * 1000;
const ADMIN_RECIPIENT_ROLES = new Set(['admin', 'all_admins', 'super_admin']);

export interface PushPayload {
  title: string;
  body: string;
  link: string | null;
  tag: string;
}

export type PushSender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: { TTL: number; urgency: 'normal' | 'high' }
) => Promise<void>;

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  return ALLOWED_PUSH_HOSTS.some((re) => re.test(url.hostname.toLowerCase()));
}

export function pushSubscriptionId(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 40);
}

/** Même règle que la liste des notifications dans l'application (dépôt Firestore findForUser). */
export function isRecipient(
  n: Pick<NotificationEntity, 'recipientRole' | 'recipientUserId' | 'metadata'>,
  sub: Pick<PushSubscriptionEntity, 'userId' | 'role' | 'vendorId'>
): boolean {
  if (n.recipientUserId && n.recipientUserId === sub.userId) return true;
  if (sub.role === 'vendor') {
    const vendorId = (n.metadata as Record<string, unknown> | null)?.vendorId;
    return Boolean(sub.vendorId && vendorId && vendorId === sub.vendorId);
  }
  if (sub.role === 'admin' || sub.role === 'super_admin') {
    return ADMIN_RECIPIENT_ROLES.has(String(n.recipientRole));
  }
  return false;
}

export class PushNotificationService {
  private cache: { subs: Map<string, PushSubscriptionEntity>; loadedAtMs: number } | null = null;
  private loading: Promise<Map<string, PushSubscriptionEntity>> | null = null;
  private readonly sender: PushSender | null;

  constructor(
    private readonly repo: IPushSubscriptionRepository,
    private readonly config: PushConfig | null,
    sender?: PushSender,
    private readonly nowMs: () => number = Date.now
  ) {
    if (sender) {
      this.sender = sender;
    } else if (config) {
      this.sender = async (sub, payload, options) => {
        await webpush.sendNotification(sub, payload, {
          ...options,
          timeout: 10_000,
          vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
        });
      };
    } else {
      this.sender = null;
    }
  }

  isEnabled(): boolean {
    return Boolean(this.config && this.sender);
  }

  getPublicKey(): string | null {
    return this.config?.publicKey ?? null;
  }

  private async loadSubscriptions(): Promise<Map<string, PushSubscriptionEntity>> {
    if (this.cache && this.nowMs() - this.cache.loadedAtMs < CACHE_TTL_MS) return this.cache.subs;
    if (!this.loading) {
      this.loading = this.repo
        .findAll(MAX_SUBSCRIPTIONS)
        .then((list) => {
          const subs = new Map(list.map((s) => [s.id, s]));
          this.cache = { subs, loadedAtMs: this.nowMs() };
          return subs;
        })
        .finally(() => {
          this.loading = null;
        });
    }
    return this.loading;
  }

  async subscribe(
    user: { userId: string; role: UserRole; vendorId: string | null },
    input: { endpoint: string; keys: { p256dh: string; auth: string }; userAgent?: string | null }
  ): Promise<{ deviceCount: number }> {
    if (!this.isEnabled()) {
      throw new BadRequestError('Les notifications push ne sont pas activées sur ce serveur.');
    }
    if (!['super_admin', 'admin', 'vendor'].includes(user.role)) {
      throw new BadRequestError('Les notifications push sont réservées aux administrateurs et aux vendeurs.');
    }
    if (!isAllowedPushEndpoint(input.endpoint)) {
      throw new BadRequestError('Adresse de notification refusée : utilisez Chrome, Edge, Firefox ou Safari à jour.');
    }
    const subs = await this.loadSubscriptions();
    const id = pushSubscriptionId(input.endpoint);
    const mine = Array.from(subs.values())
      .filter((s) => s.userId === user.userId && s.id !== id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    // Au-delà de 10 appareils, le plus ancien est remplacé
    for (const old of mine.slice(0, Math.max(0, mine.length - (MAX_DEVICES_PER_USER - 1)))) {
      await this.repo.deleteById(old.id);
      subs.delete(old.id);
    }
    const entity: PushSubscriptionEntity = {
      id,
      userId: user.userId,
      role: user.role,
      vendorId: user.vendorId,
      endpoint: input.endpoint,
      keys: { p256dh: input.keys.p256dh, auth: input.keys.auth },
      userAgent: input.userAgent ? String(input.userAgent).slice(0, 200) : null,
      createdAt: subs.get(id)?.createdAt ?? new Date(this.nowMs()),
      lastSuccessAt: subs.get(id)?.lastSuccessAt ?? null,
    };
    await this.repo.upsert(entity);
    subs.set(id, entity);
    return { deviceCount: Array.from(subs.values()).filter((s) => s.userId === user.userId).length };
  }

  async unsubscribe(user: { userId: string }, endpoint: string): Promise<void> {
    const subs = await this.loadSubscriptions();
    const id = pushSubscriptionId(endpoint);
    const existing = subs.get(id);
    if (!existing || existing.userId !== user.userId) return; // jamais l'appareil d'un autre
    await this.repo.deleteById(id);
    subs.delete(id);
  }

  /** Appelé pour chaque nouvelle notification ; ne lève jamais d'erreur. */
  async notify(n: NotificationEntity): Promise<{ sent: number; removed: number }> {
    if (!this.isEnabled()) return { sent: 0, removed: 0 };
    try {
      const subs = await this.loadSubscriptions();
      const targets = Array.from(subs.values()).filter((s) => isRecipient(n, s));
      return await this.sendTo(targets, {
        title: n.title,
        body: n.message,
        link: n.link ?? null,
        tag: n.type,
      }, n.priority === 'high' || n.priority === 'urgent' ? 'high' : 'normal');
    } catch {
      return { sent: 0, removed: 0 };
    }
  }

  async sendTest(user: { userId: string }): Promise<{ sent: number; removed: number }> {
    if (!this.isEnabled()) {
      throw new BadRequestError('Les notifications push ne sont pas activées sur ce serveur.');
    }
    const subs = await this.loadSubscriptions();
    const targets = Array.from(subs.values()).filter((s) => s.userId === user.userId);
    return this.sendTo(
      targets,
      {
        title: 'Mikxalink',
        body: 'Les notifications fonctionnent sur cet appareil.',
        link: null,
        tag: 'test',
      },
      'normal'
    );
  }

  private async sendTo(
    targets: PushSubscriptionEntity[],
    payload: PushPayload,
    urgency: 'normal' | 'high'
  ): Promise<{ sent: number; removed: number }> {
    let sent = 0;
    let removed = 0;
    const body = JSON.stringify(payload);
    await Promise.all(
      targets.map(async (sub) => {
        try {
          await this.sender!({ endpoint: sub.endpoint, keys: sub.keys }, body, { TTL: 24 * 3600, urgency });
          sent++;
        } catch (err: any) {
          // 404 / 410 : l'appareil s'est désabonné (application désinstallée, permission retirée)
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            removed++;
            this.cache?.subs.delete(sub.id);
            await this.repo.deleteById(sub.id).catch(() => undefined);
          }
        }
      })
    );
    return { sent, removed };
  }
}

let defaultInstance: PushNotificationService | null = null;
export function setDefaultPushNotificationService(service: PushNotificationService | null): void {
  defaultInstance = service;
}
export function getDefaultPushNotificationService(): PushNotificationService | null {
  return defaultInstance;
}
