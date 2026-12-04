import crypto from 'crypto';
import {
  IPaymentGateway,
  InitiatePaymentInput,
  InitiatePaymentResult,
  WebhookVerificationResult,
  PaymentStatusCheckResult,
} from '../interfaces/payment-gateway.interface';
import { ForbiddenError } from '../../errors/AppError';
import { isProductionEnvironment } from '../../config/env';

export interface SimulatedGatewayConfig {
  webhookSecret?: string;
}

/**
 * Secret de repli UNIQUEMENT pour les environnements 'development' et 'test'.
 * Il n'est jamais utilisable en production : le simulateur refuse de s'y instancier.
 * En développement, définir PAYMENT_SIMULATOR_WEBHOOK_SECRET pour isoler le secret local.
 */
const DEV_FALLBACK_SECRET = 'sim_webhook_secret_tikwifi_2026_dev_testing_key_hex';

const HEX_SHA256 = /^[0-9a-f]{64}$/i;

/**
 * Adaptateur de passerelle de paiement simulé (Sandbox / Mock).
 * Réservé exclusivement aux tests unitaires, d'intégration et au développement local.
 * FORMELLEMENT INTERDIT en environnement de production.
 */
export class SimulatedPaymentGateway implements IPaymentGateway {
  readonly providerName = 'simulator';
  private webhookSecret: string;

  constructor(config?: SimulatedGatewayConfig) {
    if (isProductionEnvironment()) {
      throw new ForbiddenError(
        'Le simulateur de paiement est strictement interdit en environnement de production'
      );
    }
    this.webhookSecret =
      config?.webhookSecret || process.env.PAYMENT_SIMULATOR_WEBHOOK_SECRET || DEV_FALLBACK_SECRET;
  }

  /**
   * Initialise un paiement simulé.
   */
  async initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentResult> {
    if (isProductionEnvironment()) {
      throw new ForbiddenError(
        'Le simulateur de paiement est strictement interdit en environnement de production'
      );
    }

    const providerTransactionId = `SIM-TXN-${Date.now()}-${crypto
      .randomBytes(4)
      .toString('hex')
      .toUpperCase()}`;

    const checkoutUrl = `https://pay.tikwifi.local/simulate/${providerTransactionId}?ref=${encodeURIComponent(
      input.orderReference
    )}&amount=${input.amountXOF}`;

    return {
      paymentId: providerTransactionId,
      paymentReference: `PAY-${new Date().getFullYear()}-${crypto
        .randomBytes(4)
        .toString('hex')
        .toUpperCase()}`,
      providerTransactionId,
      checkoutUrl,
      status: 'pending',
      rawResponse: {
        provider: 'simulator',
        simulatedAt: new Date().toISOString(),
      },
    };
  }

  /**
   * Vérifie cryptographiquement l'authenticité d'une notification webhook entrante.
   *
   * Garanties (Mission 05.13-C2.1) :
   * - La signature HMAC-SHA256 est calculée sur le CORPS HTTP BRUT (octets exacts reçus),
   *   jamais sur une re-sérialisation du JSON parsé.
   * - Si le corps brut n'est pas disponible, la notification est refusée.
   * - Comparaison à temps constant via `crypto.timingSafeEqual`.
   * - Le contenu métier est relu depuis le corps brut signé (et non depuis l'objet parsé
   *   par Express), ce qui garantit que les données utilisées sont exactement celles signées.
   */
  async verifyWebhook(
    headers: Record<string, string | string[] | undefined>,
    payload: unknown,
    rawBody?: Buffer | string
  ): Promise<WebhookVerificationResult> {
    const reject = (failureReason: string): WebhookVerificationResult => ({
      isValid: false,
      orderReference: '',
      providerTransactionId: '',
      amountXOF: 0,
      currency: 'XOF',
      status: 'failed',
      rawPayload:
        payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {},
      failureReason,
    });

    if (isProductionEnvironment()) {
      return reject('Le simulateur de paiement est strictement interdit en production');
    }

    const rawSig = headers['x-tikwifi-signature'];
    const sigString = Array.isArray(rawSig) ? rawSig[0] : rawSig;

    if (!sigString || typeof sigString !== 'string') {
      return reject('En-tête de signature webhook manquant (X-TikWiFi-Signature)');
    }

    if (rawBody === undefined || rawBody === null || rawBody.length === 0) {
      return reject(
        'Corps HTTP brut indisponible : impossible de vérifier la signature cryptographique'
      );
    }

    const rawBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');

    // Format attendu : sha256=<64 hex>
    const normalizedSig = sigString.trim().startsWith('sha256=')
      ? sigString.trim().slice(7)
      : sigString.trim();

    if (!HEX_SHA256.test(normalizedSig)) {
      return reject('Signature cryptographique invalide ou falsifiée');
    }

    const expected = crypto.createHmac('sha256', this.webhookSecret).update(rawBuffer).digest();
    const provided = Buffer.from(normalizedSig, 'hex');

    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      return reject('Signature cryptographique invalide ou falsifiée');
    }

    // Relecture du contenu à partir des octets signés
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBuffer.toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return reject('Payload webhook invalide');
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return reject('Payload webhook invalide (JSON illisible)');
    }

    const orderReference = typeof body.orderReference === 'string' ? body.orderReference : '';
    const providerTransactionId =
      typeof body.providerTransactionId === 'string' ? body.providerTransactionId : '';
    const amountXOF = typeof body.amountXOF === 'number' ? body.amountXOF : NaN;
    const currency = typeof body.currency === 'string' ? body.currency : 'XOF';
    const status =
      body.status === 'confirmed'
        ? 'confirmed'
        : body.status === 'pending'
          ? 'pending'
          : 'failed';
    const failureReason = body.failureReason ? String(body.failureReason) : undefined;
    const eventId = typeof body.eventId === 'string' && body.eventId.trim() ? body.eventId : null;
    const paymentReference =
      typeof body.paymentReference === 'string' && body.paymentReference.trim()
        ? body.paymentReference
        : null;

    let eventTimestamp: Date | null = null;
    if (typeof body.timestamp === 'number' && Number.isFinite(body.timestamp)) {
      eventTimestamp = new Date(body.timestamp);
    } else if (typeof body.timestamp === 'string' && body.timestamp.trim()) {
      const d = new Date(body.timestamp);
      eventTimestamp = Number.isNaN(d.getTime()) ? null : d;
    }

    if (!orderReference || !providerTransactionId || !Number.isInteger(amountXOF)) {
      return {
        ...reject('Champs obligatoires manquants dans le payload du webhook'),
        orderReference,
        providerTransactionId,
        rawPayload: body,
      };
    }

    return {
      isValid: true,
      orderReference,
      providerTransactionId,
      amountXOF,
      currency,
      status,
      failureReason,
      eventId,
      eventTimestamp,
      paymentReference,
      rawPayload: body,
    };
  }

  /**
   * Vérifie le statut d'un paiement simulé auprès du prestataire.
   */
  async checkPaymentStatus(
    providerTransactionId: string
  ): Promise<PaymentStatusCheckResult> {
    return {
      status: 'confirmed',
      amountXOF: 0,
      confirmedAt: new Date(),
      rawResponse: { providerTransactionId, provider: 'simulator' },
    };
  }

  /**
   * Utilitaire de test/simulation : signe des OCTETS BRUTS.
   * Si un objet est fourni, il est sérialisé une seule fois ; l'appelant DOIT alors envoyer
   * exactement cette sérialisation (voir `buildSignedRequest`).
   */
  generateSignature(payload: unknown, secretOverride?: string): string {
    const secret = secretOverride || this.webhookSecret;
    const body =
      Buffer.isBuffer(payload) || typeof payload === 'string' ? payload : JSON.stringify(payload);
    return crypto.createHmac('sha256', secret).update(body).digest('hex');
  }

  /**
   * Utilitaire de test/simulation : produit le corps brut exact et sa signature.
   */
  buildSignedRequest(payload: Record<string, unknown>): { rawBody: string; signature: string } {
    const rawBody = JSON.stringify(payload);
    return { rawBody, signature: `sha256=${this.generateSignature(rawBody)}` };
  }
}
