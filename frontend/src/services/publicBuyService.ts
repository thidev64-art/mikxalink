/**
 * Service public d'achat de tickets Wi-Fi (Mission 05.14-A).
 *
 * Règles de sécurité appliquées :
 * - Aucun jeton secret (`orderSecretToken`) ni identifiant de ticket (`code`, `password`)
 *   n'est jamais placé dans une URL ou dans `console.log`.
 * - Aucun usage de `window.localStorage` pour les secrets de commande ou identifiants.
 * - Conservation temporaire en mémoire vive (`memoryStore`) doublée d'une sauvegarde
 *   éphémère d'onglet (`window.sessionStorage`) pour survivre à un rafraîchissement
 *   accidentel (`F5`) sans persistance permanente.
 * - Les identifiants de ticket (`PublicDeliveredTicketCredentialsDto`) ne sont JAMAIS
 *   stockés dans `sessionStorage` ni `localStorage` : ils résident uniquement dans
 *   l'état React du composant de livraison après confirmation `completed` + `synced`.
 */

import { ApiError } from './apiClient';
import { resolveApiBaseUrl, type ApiUrlEnv } from './apiUrl';

export interface PublicPlanDto {
  id: string;
  name: string;
  description: string | null;
  priceAmountXOF: number;
  currency: 'XOF';
  durationMinutes: number;
  timeAccountingMode: 'calendar_validity' | 'accumulated_uptime';
  calendarExpiryAfterFirstLoginMinutes: number | null;
  rateLimit: string | null;
  dataLimitBytes: number | null;
  lockToMacOnFirstLogin: boolean;
  sharedUsers: number;
  /** Montant payé en ligne, calculé par le serveur (minimum MoneyFusion + frais Mobile Money). */
  onlinePayment?: PublicPlanOnlinePaymentDto;
}

export interface PublicPlanOnlinePaymentDto {
  amountXOF: number;
  feeXOF: number;
  walletTopUpXOF: number;
}

/** Frais Mobile Money par défaut (%), si le serveur n'a pas fourni le montant. */
export const ONLINE_PAYMENT_FEE_PERCENT = 3;

/** Montant à payer en ligne pour un forfait : celui du serveur, sinon le même calcul que lui. */
export function onlinePaymentForPlan(
  plan: Pick<PublicPlanDto, 'priceAmountXOF' | 'onlinePayment'>
): PublicPlanOnlinePaymentDto {
  if (plan.onlinePayment && plan.onlinePayment.amountXOF > 0) return plan.onlinePayment;
  const base = Math.max(plan.priceAmountXOF, ONLINE_MIN_PAYMENT_XOF);
  const amountXOF = Math.ceil(base / (1 - ONLINE_PAYMENT_FEE_PERCENT / 100) - 1e-9);
  return { amountXOF, feeXOF: amountXOF - base, walletTopUpXOF: base - plan.priceAmountXOF };
}

export interface PublicZoneDto {
  id: string;
  name: string;
  description: string | null;
  status: 'active';
}

export interface PublicRouterDto {
  id: string;
  name: string;
  model: string | null;
  status: string;
  isOnline: boolean;
}

export interface PublicHotspotInfoDto {
  router: PublicRouterDto | null;
  zone: PublicZoneDto | null;
  plans: PublicPlanDto[];
}

export type PublicOrderStatus =
  | 'pending_payment'
  | 'payment_processing'
  | 'paid'
  | 'ticket_provisioning'
  | 'completed'
  | 'expired'
  | 'cancelled'
  | 'failed';

export type PublicOrderTicketDeliveryStatus =
  | 'unpaid'
  | 'provisioning_pending'
  | 'delivered'
  | 'expired'
  | 'cancelled'
  | 'failed';

export interface PublicHotspotLoginFormDto {
  method: 'POST';
  actionUrl: string;
  usernameField: 'username';
  passwordField: 'password';
}

export interface PublicDeliveredTicketCredentialsDto {
  code: string;
  username: string;
  password: string;
  voucherMode?: 'vc' | 'up';
  planName: string;
  durationMinutes: number;
  timeAccountingMode: string;
  rateLimit: string | null;
  dataLimitBytes: number | null;
  hotspotLoginUrl: string | null;
  hotspotLoginForm: PublicHotspotLoginFormDto | null;
  instructions: string;
  orderReference?: string;
  amountXOF?: number;
  currency?: 'XOF';
  paidAt?: string | null;
  completedAt?: string | null;
  routerName?: string | null;
  zoneName?: string | null;
  /** Solde du client touché par cette commande (recharge ou achat payé avec le solde). */
  wallet?: PublicOrderWalletDto | null;
}

export interface PublicOrderWalletDto {
  balanceXOF: number;
  creditedXOF: number;
  debitedXOF: number;
  /** Code solde (seulement sur une commande qui a rechargé le solde). */
  pin: string | null;
}

/** Minimum accepté par MoneyFusion : sous ce montant, la différence va sur le solde du client. */
export const ONLINE_MIN_PAYMENT_XOF = 200;

export interface CreatePublicOrderInput {
  planId: string;
  routerId?: string;
  zoneId?: string;
  phoneNumber: string;
  idempotencyKey: string;
  linkLoginOnly?: string;
}

export interface PublicOrderCreatedDto {
  orderReference: string;
  orderSecretToken: string;
  status: PublicOrderStatus;
  amountXOF: number;
  /** Montant à payer chez MoneyFusion (prix relevé au minimum de paiement). */
  paymentAmountXOF?: number;
  /** Part du paiement versée sur le solde du client. */
  walletTopUpXOF?: number;
  /** Frais Mobile Money inclus dans paymentAmountXOF. */
  paymentFeeXOF?: number;
  currency: 'XOF';
  planName: string;
  durationMinutes: number;
  expiresAt: string;
  createdAt: string;
}

export interface InitiateOrderPaymentResponseDto {
  orderReference: string;
  paymentReference: string;
  provider: string;
  providerTransactionId: string | null;
  checkoutUrl: string | null;
  status: string;
  amountXOF: number;
  paymentAmountXOF?: number;
  currency: 'XOF';
  expiresAt: string;
}

export interface PublicOrderStatusDto {
  orderReference: string;
  status: PublicOrderStatus;
  amountXOF: number;
  currency: 'XOF';
  planName: string;
  durationMinutes: number;
  timeAccountingMode: string;
  expiresAt: string;
  createdAt: string;
  paidAt: string | null;
  completedAt?: string | null;
  ticketReady?: boolean;
  ticketDeliveryStatus?: PublicOrderTicketDeliveryStatus;
  ticketCode: string | null;
  ticketPassword?: string | null;
  hotspotLoginUrl: string | null;
  ticket?: PublicDeliveredTicketCredentialsDto | null;
}

export interface PublicOrderTicketDeliveryDto {
  orderReference: string;
  orderStatus: PublicOrderStatus;
  ready: boolean;
  deliveryStatus: PublicOrderTicketDeliveryStatus;
  message: string;
  paidAt: string | null;
  completedAt: string | null;
  ticket: PublicDeliveredTicketCredentialsDto | null;
}

export interface WebhookProcessedResponseDto {
  success: boolean;
  orderReference?: string;
  status: string;
  message: string;
}

export interface EphemeralOrderSession {
  orderReference: string;
  orderSecretToken: string;
  planId: string;
  planName: string;
  amountXOF: number;
  paymentAmountXOF?: number;
  walletTopUpXOF?: number;
  paymentFeeXOF?: number;
  durationMinutes: number;
  phoneNumber: string;
  expiresAt: string;
  createdAt: string;
  routerId?: string;
  zoneId?: string;
  linkLoginOnly?: string | null;
  paymentSession?: InitiateOrderPaymentResponseDto | null;
}

export interface EphemeralBuyContext {
  selectedPlanId: string | null;
  routerId: string | null;
  zoneId: string | null;
  zoneName: string | null;
  routerName: string | null;
  linkLoginOnly: string | null;
  activeOrderReference: string | null;
  /** Achat lancé depuis un portail captif Mikxalink : le retour au Wi-Fi passe par ce portail (connexion CHAP). */
  fromMikxalinkPortal?: boolean;
}

const SESSION_CONTEXT_KEY = 'tikwifi_ephemeral_buy_ctx_v1';
const SESSION_ORDERS_KEY = 'tikwifi_ephemeral_orders_v1';

// Stockage primaire en mémoire vive (RAM du module)
let memoryContext: EphemeralBuyContext = {
  selectedPlanId: null,
  routerId: null,
  zoneId: null,
  zoneName: null,
  routerName: null,
  linkLoginOnly: null,
  activeOrderReference: null,
};

const memoryOrders = new Map<string, EphemeralOrderSession>();

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Navigation privée stricte ou environnement sans sessionStorage
  }
  return null;
}

function hydrateFromSessionStorage(): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;

  try {
    const rawCtx = storage.getItem(SESSION_CONTEXT_KEY);
    if (rawCtx) {
      const parsedCtx = JSON.parse(rawCtx) as Partial<EphemeralBuyContext>;
      memoryContext = {
        selectedPlanId: parsedCtx.selectedPlanId ?? memoryContext.selectedPlanId,
        routerId: parsedCtx.routerId ?? memoryContext.routerId,
        zoneId: parsedCtx.zoneId ?? memoryContext.zoneId,
        zoneName: parsedCtx.zoneName ?? memoryContext.zoneName,
        routerName: parsedCtx.routerName ?? memoryContext.routerName,
        linkLoginOnly:
          sanitizeHotspotLoginUrl(parsedCtx.linkLoginOnly) ?? memoryContext.linkLoginOnly,
        activeOrderReference: parsedCtx.activeOrderReference ?? memoryContext.activeOrderReference,
        fromMikxalinkPortal: parsedCtx.fromMikxalinkPortal ?? memoryContext.fromMikxalinkPortal,
      };
    }

    const rawOrders = storage.getItem(SESSION_ORDERS_KEY);
    if (rawOrders) {
      const parsedOrders = JSON.parse(rawOrders) as Record<string, EphemeralOrderSession>;
      for (const [ref, session] of Object.entries(parsedOrders)) {
        if (ref && session && session.orderSecretToken && !memoryOrders.has(ref)) {
          memoryOrders.set(ref, session);
        }
      }
    }
  } catch {
    // Ignorer toute corruption JSON éventuelle
  }
}

function persistToSessionStorage(): void {
  const storage = getSafeSessionStorage();
  if (!storage) return;

  try {
    storage.setItem(SESSION_CONTEXT_KEY, JSON.stringify(memoryContext));
    const serializedOrders: Record<string, EphemeralOrderSession> = {};
    for (const [ref, session] of memoryOrders.entries()) {
      serializedOrders[ref] = session;
    }
    storage.setItem(SESSION_ORDERS_KEY, JSON.stringify(serializedOrders));
  } catch {
    // Ignorer en cas de quota dépassé
  }
}

// Hydratation initiale au chargement du module
hydrateFromSessionStorage();

export function getPublicApiBaseUrl(envOverride?: ApiUrlEnv): string {
  const hasImportMetaEnv = typeof import.meta !== 'undefined' && Boolean(import.meta.env);
  const runtimeEnv: ApiUrlEnv = envOverride ?? {
    PROD: hasImportMetaEnv ? Boolean(import.meta.env.PROD) : false,
    VITE_API_URL: hasImportMetaEnv ? import.meta.env.VITE_API_URL : undefined,
  };
  return resolveApiBaseUrl(runtimeEnv);
}

async function publicRequest<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${getPublicApiBaseUrl()}${cleanEndpoint}`;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers as Record<string, string>),
  };

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
      cache: 'no-store',
    });
  } catch (networkErr: unknown) {
    const details = networkErr instanceof Error ? networkErr.message : 'Erreur réseau';
    throw new ApiError(
      'Impossible de contacter le serveur MIKXALINK. Vérifiez votre connexion et réessayez.',
      0,
      'NETWORK_UNAVAILABLE',
      details
    );
  }

  let payload: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  } else {
    try {
      payload = await response.text();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const typed = payload as {
      error?: { message?: string; code?: string; details?: unknown };
      message?: string;
    } | null;

    const errorMessage =
      typed?.error?.message ||
      typed?.message ||
      `Erreur HTTP ${response.status}`;
    const errorCode = typed?.error?.code || `HTTP_${response.status}`;
    throw new ApiError(errorMessage, response.status, errorCode, typed?.error?.details);
  }

  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }

  return payload as T;
}

/**
 * Valide et nettoie une URL `link-login-only` transmise par le portail captif MikroTik (Mission 05.14-A.1).
 * - Autorise exclusivement `http:` et `https:`.
 * - Rejette toute URL contenant des identifiants dans l'autorité (`user:pass@host`).
 * - Supprime toute query string (`?...`) et tout fragment (`#...`) pour garantir qu'aucun
 *   username ou password ne figure jamais dans l'URL.
 * - Retourne `null` si absente ou invalide (ne jamais inventer d'URL).
 */
export function sanitizeHotspotLoginUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > 256 || trimmed.includes('\\')) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

/**
 * Formate une durée en minutes en libellé français clair (ex: "2 heures", "1 jour", "30 min").
 */
export function formatPlanDuration(durationMinutes: number): string {
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return 'Durée illimitée';
  }
  if (durationMinutes < 60) {
    return `${durationMinutes} min`;
  }
  if (durationMinutes % 1440 === 0) {
    const days = durationMinutes / 1440;
    return days === 1 ? '24 heures (1 jour)' : `${days} jours`;
  }
  if (durationMinutes % 60 === 0) {
    const hours = durationMinutes / 60;
    return hours === 1 ? '1 heure' : `${hours} heures`;
  }
  const hours = Math.floor(durationMinutes / 60);
  const mins = durationMinutes % 60;
  return `${hours}h ${mins}min`;
}

/**
 * Formate un volume de données en octets (ex: "1 Go", "500 Mo").
 */
export function formatDataLimit(bytes: number | null | undefined): string | null {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) {
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} Go`;
  }
  const mb = Math.round(bytes / (1024 * 1024));
  return `${mb} Mo`;
}

/**
 * Formate un prix en FCFA selon la convention d'Afrique de l'Ouest / Centrale.
 */
export function formatPriceXOF(amountXOF: number): string {
  return `${Number(amountXOF || 0).toLocaleString('fr-FR')} FCFA`;
}

/**
 * Génère une clé d'idempotence cryptographiquement aléatoire (>= 16 caractères).
 */
export function generateIdempotencyKey(prefix = 'idem_buy'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `${prefix}_${Date.now()}_${hex}`;
  }
  const fallback = `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  return `${prefix}_${Date.now()}_${fallback}`.slice(0, 64);
}

export const publicBuyService = {
  // =========================================================================
  // 1. GESTION DU CONTEXTE ÉPHÉMÈRE DE SESSION (SANS LOCALSTORAGE NI URL)
  // =========================================================================

  getContext(): EphemeralBuyContext {
    hydrateFromSessionStorage();
    return { ...memoryContext };
  },

  setHotspotContext(params: {
    routerId?: string | null;
    zoneId?: string | null;
    zoneName?: string | null;
    routerName?: string | null;
    linkLoginOnly?: string | null;
    fromMikxalinkPortal?: boolean;
  }): EphemeralBuyContext {
    hydrateFromSessionStorage();
    if (params.routerId !== undefined) memoryContext.routerId = params.routerId || null;
    if (params.zoneId !== undefined) memoryContext.zoneId = params.zoneId || null;
    if (params.zoneName !== undefined) memoryContext.zoneName = params.zoneName || null;
    if (params.routerName !== undefined) memoryContext.routerName = params.routerName || null;
    if (params.linkLoginOnly !== undefined) {
      memoryContext.linkLoginOnly = sanitizeHotspotLoginUrl(params.linkLoginOnly);
    }
    if (params.fromMikxalinkPortal !== undefined) {
      memoryContext.fromMikxalinkPortal = params.fromMikxalinkPortal;
    }
    persistToSessionStorage();
    return { ...memoryContext };
  },

  captureHotspotContextFromSearch(search: string): EphemeralBuyContext {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const routerId = params.get('routerId')?.trim() || undefined;
    const zoneId = params.get('zoneId')?.trim() || undefined;
    const rawLinkLogin =
      params.get('link-login-only')?.trim() ||
      params.get('linkLoginOnly')?.trim() ||
      params.get('loginUrl')?.trim() ||
      undefined;

    return this.setHotspotContext({
      ...(routerId ? { routerId } : {}),
      ...(zoneId ? { zoneId } : {}),
      ...(rawLinkLogin !== undefined ? { linkLoginOnly: rawLinkLogin } : {}),
      ...(params.get('mx-portal') === '1' ? { fromMikxalinkPortal: true } : {}),
    });
  },

  selectPlan(planId: string): void {
    hydrateFromSessionStorage();
    memoryContext.selectedPlanId = planId;
    persistToSessionStorage();
  },

  getSelectedPlanId(): string | null {
    hydrateFromSessionStorage();
    return memoryContext.selectedPlanId;
  },

  saveOrderSession(session: EphemeralOrderSession): void {
    hydrateFromSessionStorage();
    memoryOrders.set(session.orderReference, session);
    memoryContext.activeOrderReference = session.orderReference;
    persistToSessionStorage();
  },

  updateOrderPaymentSession(
    orderReference: string,
    paymentSession: InitiateOrderPaymentResponseDto
  ): void {
    hydrateFromSessionStorage();
    const existing = memoryOrders.get(orderReference);
    if (existing) {
      memoryOrders.set(orderReference, {
        ...existing,
        paymentSession,
      });
      persistToSessionStorage();
    }
  },

  getOrderSession(orderReference?: string | null): EphemeralOrderSession | null {
    hydrateFromSessionStorage();
    const targetRef = orderReference || memoryContext.activeOrderReference;
    if (!targetRef) return null;
    return memoryOrders.get(targetRef) || null;
  },

  getOrderToken(orderReference: string): string | null {
    hydrateFromSessionStorage();
    return memoryOrders.get(orderReference)?.orderSecretToken || null;
  },

  setOrderToken(orderReference: string, secretToken: string): void {
    hydrateFromSessionStorage();
    const cleanToken = secretToken.trim();
    const existing = memoryOrders.get(orderReference);
    if (existing) {
      memoryOrders.set(orderReference, {
        ...existing,
        orderSecretToken: cleanToken,
      });
    } else {
      memoryOrders.set(orderReference, {
        orderReference,
        orderSecretToken: cleanToken,
        planId: '',
        planName: 'Forfait Wi-Fi',
        amountXOF: 0,
        durationMinutes: 0,
        phoneNumber: '',
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        createdAt: new Date().toISOString(),
      });
    }
    memoryContext.activeOrderReference = orderReference;
    persistToSessionStorage();
  },

  clearOrderSession(orderReference?: string): void {
    hydrateFromSessionStorage();
    if (orderReference) {
      memoryOrders.delete(orderReference);
      if (memoryContext.activeOrderReference === orderReference) {
        memoryContext.activeOrderReference = null;
      }
    } else {
      memoryOrders.clear();
      memoryContext.activeOrderReference = null;
    }
    persistToSessionStorage();
  },

  resetAllForTests(): void {
    memoryContext = {
      selectedPlanId: null,
      routerId: null,
      zoneId: null,
      zoneName: null,
      routerName: null,
      linkLoginOnly: null,
      activeOrderReference: null,
    };
    memoryOrders.clear();
    const storage = getSafeSessionStorage();
    if (storage) {
      storage.removeItem(SESSION_CONTEXT_KEY);
      storage.removeItem(SESSION_ORDERS_KEY);
    }
  },

  // =========================================================================
  // 2. APPELS API PUBLICS (CONTRATS BACKEND EXACTS 05.13-B / C1 / C2 / C3)
  // =========================================================================

  /**
   * GET /api/v1/public/zones
   */
  async listPublicZones(): Promise<PublicZoneDto[]> {
    return publicRequest<PublicZoneDto[]>('/public/zones', {
      method: 'GET',
    });
  },

  /**
   * GET /api/v1/public/zones/:id
   */
  async getPublicZoneById(zoneId: string): Promise<PublicZoneDto> {
    return publicRequest<PublicZoneDto>(`/public/zones/${encodeURIComponent(zoneId)}`, {
      method: 'GET',
    });
  },

  /**
   * GET /api/v1/public/plans
   */
  async listPublicPlans(params?: {
    routerId?: string | null;
    zoneId?: string | null;
  }): Promise<PublicPlanDto[]> {
    const search = new URLSearchParams();
    if (params?.routerId) search.set('routerId', params.routerId);
    if (params?.zoneId) search.set('zoneId', params.zoneId);
    const qs = search.toString();
    return publicRequest<PublicPlanDto[]>(`/public/plans${qs ? `?${qs}` : ''}`, {
      method: 'GET',
    });
  },

  /**
   * GET /api/v1/public/plans/:id
   */
  async getPublicPlanById(planId: string): Promise<PublicPlanDto> {
    return publicRequest<PublicPlanDto>(`/public/plans/${encodeURIComponent(planId)}`, {
      method: 'GET',
    });
  },

  /**
   * GET /api/v1/public/hotspot/info
   */
  async getHotspotInfo(params: {
    routerId?: string | null;
    zoneId?: string | null;
  }): Promise<PublicHotspotInfoDto> {
    const search = new URLSearchParams();
    if (params.routerId) search.set('routerId', params.routerId);
    if (params.zoneId) search.set('zoneId', params.zoneId);
    return publicRequest<PublicHotspotInfoDto>(`/public/hotspot/info?${search.toString()}`, {
      method: 'GET',
    });
  },

  /**
   * POST /api/v1/public/orders
   * Crée une commande publique et mémorise immédiatement le jeton en session éphémère.
   */
  async createOrder(input: CreatePublicOrderInput): Promise<PublicOrderCreatedDto> {
    const payload: Record<string, string> = {
      planId: input.planId,
      phoneNumber: input.phoneNumber.trim(),
      idempotencyKey: input.idempotencyKey,
    };
    if (input.routerId) payload.routerId = input.routerId;
    if (input.zoneId) payload.zoneId = input.zoneId;

    const sanitizedLink = sanitizeHotspotLoginUrl(
      input.linkLoginOnly ?? memoryContext.linkLoginOnly
    );
    if (sanitizedLink) {
      payload.linkLoginOnly = sanitizedLink;
    }

    const created = await publicRequest<PublicOrderCreatedDto>('/public/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    this.saveOrderSession({
      orderReference: created.orderReference,
      orderSecretToken: created.orderSecretToken,
      planId: input.planId,
      planName: created.planName,
      amountXOF: created.amountXOF,
      paymentAmountXOF: created.paymentAmountXOF,
      walletTopUpXOF: created.walletTopUpXOF,
      paymentFeeXOF: created.paymentFeeXOF,
      durationMinutes: created.durationMinutes,
      phoneNumber: input.phoneNumber.trim(),
      expiresAt: created.expiresAt,
      createdAt: created.createdAt,
      routerId: input.routerId,
      zoneId: input.zoneId,
      linkLoginOnly: sanitizedLink,
      paymentSession: null,
    });

    return created;
  },

  /**
   * POST /api/v1/public/orders/recover
   * Restaure la session d'une commande à partir de la référence (CMD-...) et du numéro de téléphone
   * utilisés à l'achat (utile lorsqu'un téléphone ferme l'onglet du portail captif après paiement).
   */
  async recoverOrder(
    orderReference: string,
    phoneNumber: string
  ): Promise<PublicOrderCreatedDto> {
    const cleanRef = orderReference.trim().toUpperCase();
    const cleanPhone = phoneNumber.replace(/\s+/g, '').trim();

    const recovered = await publicRequest<PublicOrderCreatedDto>('/public/orders/recover', {
      method: 'POST',
      body: JSON.stringify({
        orderReference: cleanRef,
        phoneNumber: cleanPhone,
      }),
    });

    this.saveOrderSession({
      orderReference: recovered.orderReference,
      orderSecretToken: recovered.orderSecretToken,
      planId: '',
      planName: recovered.planName,
      amountXOF: recovered.amountXOF,
      durationMinutes: recovered.durationMinutes,
      phoneNumber: cleanPhone,
      expiresAt: recovered.expiresAt,
      createdAt: recovered.createdAt,
      paymentSession: null,
    });

    return recovered;
  },

  /**
   * POST /api/v1/public/orders/:reference/pay
   * Transmet le secret exclusivement via l'en-tête HTTP `X-Order-Token`.
   */
  async initiatePayment(
    orderReference: string,
    secretToken: string,
    returnUrl?: string
  ): Promise<InitiateOrderPaymentResponseDto> {
    const body: Record<string, string> = {};
    if (returnUrl) {
      body.returnUrl = returnUrl;
    }

    const result = await publicRequest<InitiateOrderPaymentResponseDto>(
      `/public/orders/${encodeURIComponent(orderReference)}/pay`,
      {
        method: 'POST',
        headers: {
          'X-Order-Token': secretToken,
        },
        body: JSON.stringify(body),
      }
    );

    this.updateOrderPaymentSession(orderReference, result);
    return result;
  },

  /**
   * GET /api/v1/public/payments/test-mode
   * Vérifie auprès du backend si le mode de paiement simulé est explicitement activé.
   * Retourne toujours `{ enabled: false }` en cas d'indisponibilité ou en production.
   */
  async getPaymentTestModeStatus(): Promise<{ enabled: boolean }> {
    try {
      const res = await publicRequest<{ enabled?: boolean }>('/public/payments/test-mode', {
        method: 'GET',
      });
      return { enabled: res?.enabled === true };
    } catch {
      return { enabled: false };
    }
  },

  /**
   * POST /api/v1/public/orders/:reference/pay-with-balance
   * Paie la commande avec le solde du client (code solde à 4 chiffres), sans passer par MoneyFusion.
   */
  async payWithBalance(
    orderReference: string,
    secretToken: string,
    pin: string
  ): Promise<{ orderReference: string; balanceXOF: number }> {
    return publicRequest<{ orderReference: string; balanceXOF: number }>(
      `/public/orders/${encodeURIComponent(orderReference)}/pay-with-balance`,
      {
        method: 'POST',
        headers: { 'X-Order-Token': secretToken },
        body: JSON.stringify({ pin }),
      }
    );
  },

  /**
   * POST /api/v1/public/orders/:reference/pay/simulate
   * Déclenche côté serveur (local/staging autorisé uniquement) la simulation d'un événement de paiement.
   */
  async simulateDevelopmentPayment(
    orderReference: string,
    secretToken: string,
    status: 'confirmed' | 'pending' | 'failed' = 'confirmed'
  ): Promise<WebhookProcessedResponseDto> {
    return publicRequest<WebhookProcessedResponseDto>(
      `/public/orders/${encodeURIComponent(orderReference)}/pay/simulate`,
      {
        method: 'POST',
        headers: {
          'X-Order-Token': secretToken,
        },
        body: JSON.stringify({ status }),
      }
    );
  },

  /**
   * GET /api/v1/public/orders/:reference/status
   * Transmet le secret exclusivement via l'en-tête HTTP `X-Order-Token`.
   */
  async getOrderStatus(
    orderReference: string,
    secretToken: string
  ): Promise<PublicOrderStatusDto> {
    return publicRequest<PublicOrderStatusDto>(
      `/public/orders/${encodeURIComponent(orderReference)}/status`,
      {
        method: 'GET',
        headers: {
          'X-Order-Token': secretToken,
        },
      }
    );
  },

  /**
   * GET /api/v1/public/orders/:reference/ticket
   * Transmet le secret exclusivement via l'en-tête HTTP `X-Order-Token`.
   */
  async getOrderTicket(
    orderReference: string,
    secretToken: string
  ): Promise<PublicOrderTicketDeliveryDto> {
    return publicRequest<PublicOrderTicketDeliveryDto>(
      `/public/orders/${encodeURIComponent(orderReference)}/ticket`,
      {
        method: 'GET',
        headers: {
          'X-Order-Token': secretToken,
        },
      }
    );
  },
};

