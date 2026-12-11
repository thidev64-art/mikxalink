import { describe, it, expect, vi } from 'vitest';
import {
  PushNotificationService,
  isAllowedPushEndpoint,
  isRecipient,
  setDefaultPushNotificationService,
} from '../services/push-notification.service';
import { NotificationService } from '../services/notification.service';
import type { PushSubscriptionEntity } from '../domain/types';

class MemoryRepo {
  docs = new Map<string, PushSubscriptionEntity>();
  findAll = vi.fn(async () => Array.from(this.docs.values()));
  async upsert(e: PushSubscriptionEntity) {
    this.docs.set(e.id, e);
  }
  async deleteById(id: string) {
    this.docs.delete(id);
  }
  async markSuccess() {}
}
const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
const config = { publicKey: 'P'.repeat(87), privateKey: 'k'.repeat(43), subject: 'https://exemple.test' };

describe('Notifications push', () => {
  it('n’accepte que les services push des navigateurs', () => {
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/QH')).toBe(true);
    expect(isAllowedPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true);
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com.pirate.io/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://169.254.169.254/latest')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com:8443/x')).toBe(false);
  });

  it('cible les mêmes personnes que la liste des notifications', () => {
    const admin = { userId: 'u1', role: 'admin' as const, vendorId: null };
    const vendor = { userId: 'u2', role: 'vendor' as const, vendorId: 'V1' };
    const toAdmins = { recipientRole: 'all_admins', recipientUserId: null, metadata: null } as any;
    const toVendor = { recipientRole: 'vendor', recipientUserId: null, metadata: { vendorId: 'V1' } } as any;
    expect(isRecipient(toAdmins, admin)).toBe(true);
    expect(isRecipient(toAdmins, vendor)).toBe(false);
    expect(isRecipient(toVendor, vendor)).toBe(true);
    expect(isRecipient(toVendor, { ...vendor, vendorId: 'V2' })).toBe(false);
    expect(isRecipient(toVendor, admin)).toBe(false);
    expect(isRecipient({ ...toVendor, metadata: null, recipientUserId: 'u1' }, admin)).toBe(true);
  });

  it('envoie aux appareils concernés, retire les appareils désinstallés, sans relire la base', async () => {
    const repo = new MemoryRepo();
    const sent: Array<{ endpoint: string; payload: any }> = [];
    const sender = vi.fn(async (sub: any, payload: string) => {
      if (sub.endpoint.endsWith('/parti')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    });
    const push = new PushNotificationService(repo as any, config, sender);
    await push.subscribe({ userId: 'a1', role: 'admin', vendorId: null }, { endpoint: 'https://fcm.googleapis.com/fcm/send/a1', keys });
    await push.subscribe({ userId: 'a1', role: 'admin', vendorId: null }, { endpoint: 'https://fcm.googleapis.com/fcm/send/parti', keys });
    await push.subscribe({ userId: 'v1', role: 'vendor', vendorId: 'V1' }, { endpoint: 'https://fcm.googleapis.com/fcm/send/v1', keys });
    await expect(
      push.subscribe({ userId: 'c', role: 'client', vendorId: null }, { endpoint: 'https://fcm.googleapis.com/fcm/send/c', keys })
    ).rejects.toThrow(/réservées/);
    await expect(
      push.subscribe({ userId: 'a1', role: 'admin', vendorId: null }, { endpoint: 'https://evil.test/x', keys })
    ).rejects.toThrow(/refusée/);

    // Le hook de NotificationService déclenche l'envoi
    setDefaultPushNotificationService(push);
    const notifRepo = { findByEventKey: async () => null, create: async (e: any, id: string) => ({ ...e, id, createdAt: new Date(), updatedAt: new Date() }) };
    const notifications = new NotificationService(notifRepo as any);
    await notifications.createNotification({
      recipientRole: 'all_admins',
      title: 'Paiement reçu',
      message: '500 FCFA',
      type: 'payment_confirmed',
      link: '/admin/sales',
    } as any);
    await vi.waitFor(() => expect(repo.docs.size).toBe(2));
    setDefaultPushNotificationService(null);

    expect(sent).toEqual([
      { endpoint: 'https://fcm.googleapis.com/fcm/send/a1', payload: { title: 'Paiement reçu', body: '500 FCFA', link: '/admin/sales', tag: 'payment_confirmed' } },
    ]);
    expect(repo.docs.has(Array.from(repo.docs.keys()).find((k) => repo.docs.get(k)!.endpoint.endsWith('/parti')) ?? 'x')).toBe(false);
    expect(repo.findAll).toHaveBeenCalledTimes(1);

    // On ne peut pas désabonner l'appareil d'un autre
    await push.unsubscribe({ userId: 'a1' }, 'https://fcm.googleapis.com/fcm/send/v1');
    expect(repo.docs.size).toBe(2);
    await push.unsubscribe({ userId: 'v1' }, 'https://fcm.googleapis.com/fcm/send/v1');
    expect(repo.docs.size).toBe(1);
  });

  it('désactivé sans clés VAPID : aucune erreur, aucun envoi', async () => {
    const push = new PushNotificationService(new MemoryRepo() as any, null);
    expect(push.isEnabled()).toBe(false);
    expect(await push.notify({ recipientRole: 'all_admins' } as any)).toEqual({ sent: 0, removed: 0 });
  });
});
