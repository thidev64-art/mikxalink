import { z } from 'zod';
import { isValidReturnUrl } from '../../utils/url-validator';

/**
 * Schéma de validation pour l'initialisation du paiement d'une commande publique.
 * Le client n'a aucun droit d'envoyer un montant, une devise ou un tarif :
 * ceux-ci sont exclusivement lus depuis Firestore.
 *
 * Mission 05.13-C2.1 :
 * - `returnUrl` est restreinte aux chemins relatifs et aux hôtes de confiance (anti Open Redirect).
 * - `callbackUrl` n'est PLUS acceptée du client : l'URL de notification est construite
 *   exclusivement côté serveur (anti SSRF). Le mode `.strict()` rejette toute tentative.
 */
export const initiateOrderPaymentSchema = z
  .object({
    returnUrl: z
      .string({ invalid_type_error: "L'URL de retour doit être une chaîne" })
      .trim()
      .refine(isValidReturnUrl, {
        message: "L'URL de redirection (returnUrl) n'est pas autorisée",
      })
      .optional(),
  })
  .strict(); // Rejette formellement tout montant, callbackUrl ou tentative d'altération

export type InitiateOrderPaymentInput = z.infer<typeof initiateOrderPaymentSchema>;

/**
 * DTO retourné après l'initialisation d'un paiement de commande.
 */
export interface InitiateOrderPaymentResponseDto {
  orderReference: string;
  paymentReference: string;
  provider: string;
  providerTransactionId: string | null;
  checkoutUrl: string | null;
  status: string;
  amountXOF: number;
  /** Montant demandé chez MoneyFusion (prix relevé au minimum de paiement). */
  paymentAmountXOF?: number;
  currency: 'XOF';
  expiresAt: string;
}

/**
 * Schéma pour la charge utile des notifications webhook des prestataires de paiement.
 */
export const orderPaymentWebhookSchema = z.object({
  orderReference: z
    .string({ required_error: 'La référence de commande est requise' })
    .trim()
    .min(3, 'Référence de commande invalide')
    .max(64),
  providerTransactionId: z
    .string({ required_error: 'L\'identifiant de transaction du fournisseur est requis' })
    .trim()
    .min(3)
    .max(128),
  amountXOF: z
    .number({ required_error: 'Le montant est requis' })
    .int('Le montant doit être un entier')
    .positive('Le montant doit être supérieur à zéro'),
  currency: z.string({ required_error: 'La devise est requise' }).default('XOF'),
  status: z.enum(['confirmed', 'failed', 'cancelled'], {
    required_error: 'Le statut de paiement est requis',
  }),
  failureReason: z.string().optional(),
  eventId: z.string().optional(),
  timestamp: z.union([z.number(), z.string()]).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export type OrderPaymentWebhookInput = z.infer<typeof orderPaymentWebhookSchema>;

/**
 * Réponse renvoyée au prestataire de paiement suite au traitement d'un webhook.
 */
export interface WebhookProcessedResponseDto {
  success: boolean;
  orderReference?: string;
  status: string;
  message: string;
}

