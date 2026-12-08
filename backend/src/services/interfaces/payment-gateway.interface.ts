/**
 * Interface d'abstraction découplée pour les passerelles de paiement (Mobile Money, etc.)
 * Prépare l'intégration future du prestataire (ex: MoneyFusion dans la mission 05.13-C2).
 */

export interface InitiatePaymentInput {
  orderReference: string;
  amountXOF: number;
  currency?: 'XOF';
  phoneNumber: string;
  clientIp?: string | null;
  callbackUrl?: string;
  returnUrl?: string;
  metadata?: Record<string, unknown>;
}

export interface InitiatePaymentResult {
  paymentId: string;
  paymentReference: string;
  providerTransactionId: string | null;
  checkoutUrl?: string | null;
  status: 'pending' | 'processing' | 'confirmed' | 'failed';
  rawResponse?: Record<string, unknown>;
}

export interface WebhookVerificationResult {
  isValid: boolean;
  orderReference: string;
  providerTransactionId: string;
  amountXOF: number;
  /** Montant brut incluant les frais prestataire lorsque le webhook rapporte un net + frais */
  grossAmountXOF?: number | null;
  currency: string;
  status: 'pending' | 'confirmed' | 'failed' | 'cancelled';
  rawPayload: Record<string, unknown>;
  failureReason?: string;
  /** Identifiant unique de l'événement fourni par le prestataire (anti-rejeu), si disponible */
  eventId?: string | null;
  /** Horodatage de l'événement (anti-rejeu temporel) */
  eventTimestamp?: Date | null;
  /** Désactive la fenêtre courte d'horodatage pour les passerelles vérifiées serveur-à-serveur (ex: MoneyFusion) */
  skipTimestampWindow?: boolean;
  /** Référence de paiement TikWiFi éventuellement renvoyée par le prestataire */
  paymentReference?: string | null;
}

export interface PaymentStatusCheckResult {
  status: 'pending' | 'processing' | 'confirmed' | 'failed';
  amountXOF: number;
  grossAmountXOF?: number | null;
  orderReference?: string | null;
  paymentReference?: string | null;
  providerStatus?: string | null;
  confirmedAt?: Date | null;
  rawResponse?: Record<string, unknown>;
}

export interface IPaymentGateway {
  readonly providerName: string;
  initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentResult>;
  /**
   * Vérifie l'authenticité d'une notification.
   * @param rawBody Octets EXACTS reçus sur le réseau. La signature DOIT être calculée sur ce corps
   *                brut et jamais sur une re-sérialisation du JSON parsé.
   */
  verifyWebhook(
    headers: Record<string, string | string[] | undefined>,
    payload: unknown,
    rawBody?: Buffer | string
  ): Promise<WebhookVerificationResult>;
  checkPaymentStatus(providerTransactionId: string): Promise<PaymentStatusCheckResult>;
}
