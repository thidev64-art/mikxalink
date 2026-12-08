import crypto from 'crypto';
import {
  IPaymentGateway,
  InitiatePaymentInput,
  InitiatePaymentResult,
  WebhookVerificationResult,
  PaymentStatusCheckResult,
} from '../interfaces/payment-gateway.interface';
import { AppError, BadRequestError } from '../../errors/AppError';

export interface MoneyFusionGatewayConfig {
  /** URL API MoneyFusion générée depuis le tableau de bord ("API de paiement") */
  apiUrl?: string;
  /** URL de base de vérification du statut (défaut : https://pay.moneyfusion.net/paiementNotif) */
  statusBaseUrl?: string;
  /** Timeout HTTP maximal en millisecondes (défaut : 15000 ms) */
  timeoutMs?: number;
  /** Implémentation fetch injectable pour les tests unitaires / d'intégration */
  fetchFn?: typeof fetch;
}

interface MoneyFusionInitResponse {
  statut?: boolean;
  token?: string;
  message?: string;
  url?: string;
}

export interface MoneyFusionStatusData {
  _id?: string;
  tokenPay?: string;
  numeroSend?: string;
  nomclient?: string;
  personal_Info?: Array<Record<string, unknown>> | Record<string, unknown>;
  numeroTransaction?: string;
  Montant?: number | string;
  frais?: number | string;
  statut?: string;
  moyen?: string;
  return_url?: string;
  createdAt?: string;
}

interface MoneyFusionStatusApiResponse {
  statut?: boolean;
  data?: MoneyFusionStatusData;
  message?: string;
}

const DEFAULT_STATUS_BASE_URL = 'https://pay.moneyfusion.net/paiementNotif';
const DEFAULT_TIMEOUT_MS = 15000;

const VALID_WEBHOOK_EVENTS = new Set([
  'payin.session.pending',
  'payin.session.completed',
  'payin.session.cancelled',
]);

const extractPersonalInfoRefs = (
  personalInfo: unknown
): { orderReference: string | null; paymentReference: string | null } => {
  const entries = Array.isArray(personalInfo)
    ? personalInfo
    : personalInfo && typeof personalInfo === 'object'
      ? [personalInfo]
      : [];

  let orderReference: string | null = null;
  let paymentReference: string | null = null;

  for (const item of entries) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (!orderReference && typeof record.orderReference === 'string' && record.orderReference.trim()) {
      orderReference = record.orderReference.trim();
    }
    if (!paymentReference && typeof record.paymentReference === 'string' && record.paymentReference.trim()) {
      paymentReference = record.paymentReference.trim();
    }
  }

  return { orderReference, paymentReference };
};

const isValidHttpUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);
    if (process.env.NODE_ENV === 'production') {
      return parsed.protocol === 'https:';
    }
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

/**
 * Adaptateur officiel MoneyFusion (FusionPay Web API — https://docs.moneyfusion.net/en/webapi).
 *
 * Garanties de sécurité :
 * - Aucune URL API ni secret n'est codé en dur : tout provient de la configuration serveur.
 * - Le montant envoyé (`totalPrice` et `article`) provient exclusivement de la commande validée côté serveur.
 * - La référence de commande TikWiFi est transmise dans `personal_Info`.
 * - Chaque notification webhook reçue est vérifiée serveur-à-serveur via `GET <statusBaseUrl>/<tokenPay>`
 *   avant d'accepter un changement d'état, neutralisant toute tentative de webhook forgé.
 */
export class MoneyFusionPaymentGateway implements IPaymentGateway {
  readonly providerName = 'moneyfusion';
  private readonly apiUrl: string;
  private readonly statusBaseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config?: MoneyFusionGatewayConfig) {
    this.apiUrl = (config?.apiUrl ?? process.env.MONEYFUSION_API_URL ?? '').trim();
    this.statusBaseUrl = (
      config?.statusBaseUrl ??
      process.env.MONEYFUSION_STATUS_URL ??
      DEFAULT_STATUS_BASE_URL
    )
      .trim()
      .replace(/\/+$/, '');
    this.timeoutMs = config?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchFn = config?.fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  /**
   * Initialise une session de paiement MoneyFusion via POST sur MONEYFUSION_API_URL.
   */
  async initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentResult> {
    if (!this.apiUrl || !isValidHttpUrl(this.apiUrl)) {
      throw new AppError(
        503,
        'PAYMENT_GATEWAY_NOT_CONFIGURED',
        'Passerelle MoneyFusion non configurée : MONEYFUSION_API_URL manquante ou invalide'
      );
    }

    if (!Number.isInteger(input.amountXOF) || input.amountXOF <= 0) {
      throw new BadRequestError('Le montant de paiement doit être un entier positif en XOF');
    }

    const paymentReference = `PAY-${new Date().getFullYear()}-${crypto
      .randomBytes(4)
      .toString('hex')
      .toUpperCase()}`;

    const planNameRaw =
      typeof input.metadata?.planName === 'string' ? input.metadata.planName.trim() : '';
    const articleName = planNameRaw
      ? planNameRaw.slice(0, 80)
      : `Pass Wi-Fi ${input.orderReference}`;

    const customerNameRaw =
      typeof input.metadata?.customerName === 'string' ? input.metadata.customerName.trim() : '';
    const customerName = customerNameRaw
      ? customerNameRaw.slice(0, 80)
      : `Client TikWiFi ${input.phoneNumber}`;

    const payload: Record<string, unknown> = {
      totalPrice: input.amountXOF,
      article: [{ [articleName]: input.amountXOF }],
      personal_Info: [
        {
          orderReference: input.orderReference,
          paymentReference,
        },
      ],
      numeroSend: input.phoneNumber,
      nomclient: customerName,
    };

    if (input.returnUrl) {
      payload.return_url = input.returnUrl;
    }
    if (input.callbackUrl) {
      payload.webhook_url = input.callbackUrl;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchFn(this.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      throw new AppError(
        502,
        'PAYMENT_GATEWAY_UNREACHABLE',
        isAbort
          ? 'Délai dépassé lors de la communication avec MoneyFusion'
          : 'Impossible de joindre le service de paiement MoneyFusion'
      );
    } finally {
      clearTimeout(timer);
    }

    let body: MoneyFusionInitResponse;
    try {
      body = (await response.json()) as MoneyFusionInitResponse;
    } catch {
      throw new AppError(
        502,
        'PAYMENT_GATEWAY_ERROR',
        `Réponse illisible du service MoneyFusion (HTTP ${response.status})`
      );
    }

    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const checkoutUrl = typeof body.url === 'string' ? body.url.trim() : '';

    if (!response.ok || body.statut !== true || !token || !checkoutUrl || !isValidHttpUrl(checkoutUrl)) {
      const providerMsg =
        typeof body.message === 'string' && body.message.trim()
          ? body.message.trim()
          : `HTTP ${response.status}`;
      throw new AppError(
        502,
        'PAYMENT_GATEWAY_REJECTED',
        `Initialisation MoneyFusion refusée : ${providerMsg}`
      );
    }

    return {
      paymentId: token,
      paymentReference,
      providerTransactionId: token,
      checkoutUrl,
      status: 'pending',
      rawResponse: {
        statut: body.statut,
        message: body.message ?? null,
        token,
        url: checkoutUrl,
      },
    };
  }

  /**
   * Interroge MoneyFusion pour récupérer l'état autoritaire d'une transaction par son tokenPay.
   */
  private async fetchTransactionStatus(tokenPay: string): Promise<
    | { ok: true; data: MoneyFusionStatusData; raw: MoneyFusionStatusApiResponse }
    | { ok: false; reason: string }
  > {
    const cleanToken = tokenPay.trim();
    if (!cleanToken) {
      return { ok: false, reason: 'Token de transaction MoneyFusion vide' };
    }

    if (!isValidHttpUrl(this.statusBaseUrl)) {
      return { ok: false, reason: 'MONEYFUSION_STATUS_URL invalide' };
    }

    const endpoint = `${this.statusBaseUrl}/${encodeURIComponent(cleanToken)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await this.fetchFn(endpoint, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        reason: isAbort
          ? 'Délai dépassé lors de la vérification du statut MoneyFusion'
          : 'Impossible de vérifier la transaction auprès de MoneyFusion',
      };
    } finally {
      clearTimeout(timer);
    }

    let json: MoneyFusionStatusApiResponse;
    try {
      json = (await response.json()) as MoneyFusionStatusApiResponse;
    } catch {
      return {
        ok: false,
        reason: `Réponse de vérification MoneyFusion invalide (HTTP ${response.status})`,
      };
    }

    if (!response.ok || json.statut !== true || !json.data || typeof json.data !== 'object') {
      return {
        ok: false,
        reason:
          typeof json.message === 'string' && json.message.trim()
            ? `Vérification MoneyFusion refusée : ${json.message.trim()}`
            : 'Transaction inconnue ou introuvable auprès de MoneyFusion',
      };
    }

    if (
      typeof json.data.tokenPay === 'string' &&
      json.data.tokenPay.trim() &&
      json.data.tokenPay.trim() !== cleanToken
    ) {
      return {
        ok: false,
        reason: 'Incohérence de tokenPay lors de la vérification serveur MoneyFusion',
      };
    }

    return { ok: true, data: json.data, raw: json };
  }

  /**
   * Vérifie le statut d'un paiement directement auprès de l'API MoneyFusion (`GET /paiementNotif/<token>`).
   */
  async checkPaymentStatus(providerTransactionId: string): Promise<PaymentStatusCheckResult> {
    const result = await this.fetchTransactionStatus(providerTransactionId);
    if (!result.ok) {
      throw new AppError(502, 'PAYMENT_STATUS_CHECK_FAILED', result.reason);
    }

    const data = result.data;
    const rawStatut = typeof data.statut === 'string' ? data.statut.trim().toLowerCase() : '';
    let status: PaymentStatusCheckResult['status'] = 'pending';
    if (rawStatut === 'paid') {
      status = 'confirmed';
    } else if (
      rawStatut === 'failure' ||
      rawStatut === 'failed' ||
      rawStatut === 'no paid' ||
      rawStatut === 'cancelled'
    ) {
      status = 'failed';
    }

    const amountNum = Number(data.Montant);
    const amountXOF = Number.isFinite(amountNum) ? Math.round(amountNum) : 0;
    const rawFrais = data.frais !== undefined && data.frais !== null ? Number(data.frais) : 0;
    const hasPositiveFee = Number.isFinite(rawFrais) && rawFrais > 0;
    const grossAmountXOF =
      Number.isFinite(amountNum) && hasPositiveFee ? Math.round(amountNum + rawFrais) : null;
    const refs = extractPersonalInfoRefs(data.personal_Info);
    const createdAt =
      typeof data.createdAt === 'string' && !Number.isNaN(Date.parse(data.createdAt))
        ? new Date(data.createdAt)
        : null;

    return {
      status,
      amountXOF,
      grossAmountXOF,
      orderReference: refs.orderReference,
      paymentReference: refs.paymentReference,
      providerStatus: rawStatut || null,
      confirmedAt: status === 'confirmed' ? createdAt || new Date() : null,
      rawResponse: data as unknown as Record<string, unknown>,
    };
  }

  /**
   * Vérifie et normalise une notification webhook MoneyFusion.
   * La décision repose sur la confirmation serveur-à-serveur auprès de MoneyFusion (`fetchTransactionStatus`),
   * jamais sur les seules données non signées du webhook entrant.
   */
  async verifyWebhook(
    _headers: Record<string, string | string[] | undefined>,
    payload: unknown,
    rawBody?: Buffer | string
  ): Promise<WebhookVerificationResult> {
    let body: Record<string, unknown> = {};
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      body = payload as Record<string, unknown>;
    } else if (rawBody !== undefined && rawBody !== null) {
      try {
        const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          body = parsed as Record<string, unknown>;
        }
      } catch {
        // Ignoré : traité ci-dessous par la validation des champs
      }
    }

    const reject = (
      failureReason: string,
      partial?: Partial<WebhookVerificationResult>
    ): WebhookVerificationResult => ({
      isValid: false,
      orderReference: '',
      providerTransactionId: '',
      amountXOF: 0,
      currency: 'XOF',
      status: 'failed',
      rawPayload: body,
      failureReason,
      ...partial,
    });

    const tokenPay = typeof body.tokenPay === 'string' ? body.tokenPay.trim() : '';
    if (!tokenPay) {
      return reject('Token MoneyFusion (tokenPay) manquant dans la notification webhook');
    }

    const event = typeof body.event === 'string' ? body.event.trim() : '';
    if (!VALID_WEBHOOK_EVENTS.has(event)) {
      return reject(`Événement webhook MoneyFusion non reconnu : "${event || 'inconnu'}"`, {
        providerTransactionId: tokenPay,
      });
    }

    // Vérification autoritaire serveur-à-serveur auprès de MoneyFusion
    const statusCheck = await this.fetchTransactionStatus(tokenPay);
    if (!statusCheck.ok) {
      return reject(statusCheck.reason, {
        providerTransactionId: tokenPay,
      });
    }

    const serverData = statusCheck.data;
    const serverRefs = extractPersonalInfoRefs(serverData.personal_Info);
    const payloadRefs = extractPersonalInfoRefs(body.personal_Info);

    if (
      serverRefs.orderReference &&
      payloadRefs.orderReference &&
      serverRefs.orderReference !== payloadRefs.orderReference
    ) {
      return reject(
        'Discordance de référence de commande entre le webhook et le serveur MoneyFusion',
        { providerTransactionId: tokenPay }
      );
    }

    const orderReference = serverRefs.orderReference || payloadRefs.orderReference || '';
    if (!orderReference) {
      return reject('Référence de commande absente de personal_Info MoneyFusion', {
        providerTransactionId: tokenPay,
      });
    }

    const paymentReference = serverRefs.paymentReference || payloadRefs.paymentReference || null;

    // Montant et frais issus de la vérification serveur MoneyFusion
    const serverMontant = Number(serverData.Montant);
    if (!Number.isFinite(serverMontant) || serverMontant <= 0) {
      return reject('Montant invalide retourné par MoneyFusion', {
        orderReference,
        providerTransactionId: tokenPay,
      });
    }

    const amountXOF = Math.round(serverMontant);
    if (body.Montant !== undefined && body.Montant !== null) {
      const payloadMontant = Number(body.Montant);
      if (!Number.isFinite(payloadMontant) || Math.round(payloadMontant) !== amountXOF) {
        return reject('Montant du webhook discordant avec le serveur MoneyFusion', {
          orderReference,
          providerTransactionId: tokenPay,
          amountXOF,
        });
      }
    }

    const serverFrais =
      serverData.frais !== undefined && serverData.frais !== null ? Number(serverData.frais) : 0;
    const hasPositiveFee = Number.isFinite(serverFrais) && serverFrais > 0;
    const grossAmountXOF = hasPositiveFee ? Math.round(serverMontant + serverFrais) : null;

    // Concordance stricte entre l'événement reçu et le statut réel côté MoneyFusion
    const serverStatut =
      typeof serverData.statut === 'string' ? serverData.statut.trim().toLowerCase() : '';

    let mappedStatus: WebhookVerificationResult['status'];
    let failureReason: string | undefined;

    if (event === 'payin.session.completed') {
      if (serverStatut !== 'paid') {
        return reject(
          `Statut MoneyFusion non confirmé côté serveur (${serverStatut || 'inconnu'}) pour un événement completed`,
          {
            orderReference,
            providerTransactionId: tokenPay,
            amountXOF,
            grossAmountXOF,
          }
        );
      }
      mappedStatus = 'confirmed';
    } else if (event === 'payin.session.cancelled') {
      if (serverStatut === 'paid') {
        return reject(
          'Notification d\'annulation rejetée : la transaction est marquée payée sur MoneyFusion',
          {
            orderReference,
            providerTransactionId: tokenPay,
            amountXOF,
            grossAmountXOF,
          }
        );
      }
      if (
        serverStatut !== 'failure' &&
        serverStatut !== 'failed' &&
        serverStatut !== 'no paid' &&
        serverStatut !== 'cancelled'
      ) {
        return reject(
          `Statut MoneyFusion incohérent (${serverStatut || 'inconnu'}) pour une annulation`,
          {
            orderReference,
            providerTransactionId: tokenPay,
            amountXOF,
            grossAmountXOF,
          }
        );
      }
      mappedStatus = 'cancelled';
      failureReason = `Paiement annulé ou non abouti sur MoneyFusion (${serverStatut})`;
    } else {
      // payin.session.pending
      if (serverStatut !== 'pending' && serverStatut !== 'paid') {
        return reject(
          `Statut MoneyFusion incohérent (${serverStatut || 'inconnu'}) pour un événement pending`,
          {
            orderReference,
            providerTransactionId: tokenPay,
            amountXOF,
            grossAmountXOF,
          }
        );
      }
      mappedStatus = 'pending';
    }

    const rawCreatedAt =
      (typeof serverData.createdAt === 'string' && serverData.createdAt) ||
      (typeof body.createdAt === 'string' && body.createdAt) ||
      null;
    const eventTimestamp =
      rawCreatedAt && !Number.isNaN(Date.parse(rawCreatedAt)) ? new Date(rawCreatedAt) : new Date();

    return {
      isValid: true,
      orderReference,
      providerTransactionId: tokenPay,
      amountXOF,
      grossAmountXOF,
      currency: 'XOF',
      status: mappedStatus,
      failureReason,
      eventId: `${tokenPay}:${event}`,
      eventTimestamp,
      skipTimestampWindow: true,
      paymentReference,
      rawPayload: body,
    };
  }
}

