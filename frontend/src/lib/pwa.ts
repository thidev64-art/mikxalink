import { apiClient } from '@/services/apiClient';

/**
 * Application installable (PWA) et notifications push sur l'appareil.
 * La clé publique VAPID vient du serveur ; aucune clé secrète n'est présente dans l'application.
 */

export type PushState =
  | 'unsupported' // navigateur sans push (ou iPhone hors application installée)
  | 'disabled-server' // clés non configurées côté serveur
  | 'denied' // permission refusée dans le navigateur
  | 'off'
  | 'on';

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!registrationPromise) {
    registrationPromise =
      typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null)
        : Promise.resolve(null);
  }
  return registrationPromise;
}

export function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) && !(window as any).MSStream;
}

export function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
}

function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

let configCache: { enabled: boolean; publicKey: string | null } | null = null;
async function getConfig() {
  if (!configCache) {
    configCache = await apiClient.get<{ enabled: boolean; publicKey: string | null }>('/notifications/push/config');
  }
  return configCache;
}

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const config = await getConfig().catch(() => null);
  if (!config?.enabled || !config.publicKey) return 'disabled-server';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registerServiceWorker();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const config = await getConfig();
  if (!config.enabled || !config.publicKey) return 'disabled-server';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await registerServiceWorker();
  if (!reg) return 'unsupported';
  await navigator.serviceWorker.ready;
  const key = urlBase64ToUint8Array(config.publicKey);
  let sub = await reg.pushManager.getSubscription();
  // Abonnement fait avec une autre clé (serveur reconfiguré) : le refaire
  const current = sub?.options?.applicationServerKey;
  if (sub && current) {
    const a = new Uint8Array(current);
    if (a.length !== key.length || a.some((b, i) => b !== key[i])) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
  }
  const json = sub.toJSON();
  await apiClient.post('/notifications/push/subscriptions', { endpoint: json.endpoint, keys: json.keys });
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const reg = await registerServiceWorker();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await apiClient.post('/notifications/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
    await sub.unsubscribe();
  }
  return 'off';
}

export async function sendTestPush(): Promise<{ sent: number }> {
  return apiClient.post<{ sent: number; removed: number }>('/notifications/push/test', {});
}

// ---------------------------------------------------------------- Installation
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferredInstall: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e as InstallPromptEvent;
    installListeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    installListeners.forEach((l) => l());
  });
}

export function canPromptInstall(): boolean {
  return deferredInstall !== null;
}

export function onInstallAvailabilityChange(listener: () => void): () => void {
  installListeners.add(listener);
  return () => installListeners.delete(listener);
}

export async function promptInstall(): Promise<boolean> {
  if (!deferredInstall) return false;
  const e = deferredInstall;
  deferredInstall = null;
  await e.prompt();
  const choice = await e.userChoice;
  installListeners.forEach((l) => l());
  return choice.outcome === 'accepted';
}
