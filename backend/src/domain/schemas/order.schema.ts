import { z } from 'zod';
import { PublicOrderStatus } from '../types';
import { sanitizeHotspotLoginUrl } from '../../utils/url-validator';

/**
 * Schéma de validation pour la création d'une commande publique de forfait Wi-Fi (visiteur non authentifié).
 * Tout champ tarifaire fourni par le client est délibérément exclu : le prix est exclusivement
 * relu depuis la base Firestore par le service métier.
 */
export const createPublicOrderSchema = z
  .object({
    planId: z
      .string({ required_error: 'L\'identifiant du forfait (planId) est requis' })
      .trim()
      .min(1, 'L\'identifiant du forfait ne peut pas être vide')
      .max(64, 'L\'identifiant du forfait est trop long'),
    routerId: z
      .string()
      .trim()
      .min(1, 'L\'identifiant du routeur ne peut pas être vide')
      .max(64, 'L\'identifiant du routeur est trop long')
      .optional(),
    zoneId: z
      .string()
      .trim()
      .min(1, 'L\'identifiant de la zone ne peut pas être vide')
      .max(64, 'L\'identifiant de la zone est trop long')
      .optional(),
    phoneNumber: z
      .string({ required_error: 'Le numéro de téléphone du client est requis' })
      .trim()
      .regex(
        /^\+?[0-9]{8,15}$/,
        'Le numéro de téléphone doit comporter entre 8 et 15 chiffres (ex: +22997000000 ou 0102030405)'
      ),
    idempotencyKey: z
      .string({ required_error: 'La clé d\'idempotence (idempotencyKey) est requise' })
      .trim()
      .min(16, 'La clé d\'idempotence doit comporter au moins 16 caractères')
      .max(128, 'La clé d\'idempotence ne peut pas dépasser 128 caractères'),
    linkLoginOnly: z
      .string()
      .trim()
      .max(256, "L'URL de connexion Hotspot (linkLoginOnly) est trop longue")
      .refine((val) => sanitizeHotspotLoginUrl(val) !== null, {
        message: "L'URL de connexion Hotspot (linkLoginOnly) est invalide ou non sécurisée",
      })
      .optional(),
  })
  .strict(); // Rejette formellement tout champ additionnel non autorisé (y compris les tentatives d'injection de prix)

export type CreatePublicOrderInput = z.infer<typeof createPublicOrderSchema>;

/**
 * Schéma pour la consultation de statut de commande
 */
export const orderStatusQuerySchema = z.object({
  token: z
    .string()
    .trim()
    .min(16, 'Le jeton secret doit comporter au moins 16 caractères')
    .max(128)
    .optional(),
});

export const orderReferenceParamSchema = z.object({
  reference: z
    .string({ required_error: 'La référence de commande est requise' })
    .trim()
    .min(3, 'La référence de commande est invalide')
    .max(64, 'La référence de commande est trop longue'),
});

export const recoverPublicOrderSchema = z
  .object({
    orderReference: z
      .string({ required_error: 'La référence de commande est requise' })
      .trim()
      .min(3, 'La référence de commande est invalide')
      .max(64, 'La référence de commande est trop longue')
      .transform((val) => val.toUpperCase()),
    phoneNumber: z
      .string({ required_error: 'Le numéro de téléphone utilisé lors de la commande est requis' })
      .transform((val) => val.replace(/\s+/g, '').trim())
      .refine((val) => /^\+?[0-9]{8,15}$/.test(val), {
        message:
          'Le numéro de téléphone doit comporter entre 8 et 15 chiffres (ex: +22890112233 ou 90112233)',
      }),
  })
  .strict();

export type RecoverPublicOrderInput = z.infer<typeof recoverPublicOrderSchema>;

export type OrderStatusQueryInput = z.infer<typeof orderStatusQuerySchema>;

/**
 * DTO retourné lors de la création d'une commande publique.
 * Contient le jeton secret en clair (fourni une seule fois au client pour possession future).
 */
export interface PublicOrderCreatedDto {
  orderReference: string;
  orderSecretToken: string;
  status: PublicOrderStatus;
  amountXOF: number;
  currency: 'XOF';
  planName: string;
  durationMinutes: number;
  expiresAt: string; // ISO string
  createdAt: string; // ISO string
}

/**
 * Statut de livraison du ticket associé à une commande publique (Mission 05.13-C3).
 */
export type PublicOrderTicketDeliveryStatus =
  | 'unpaid'
  | 'provisioning_pending'
  | 'delivered'
  | 'expired'
  | 'cancelled'
  | 'failed';

/**
 * Descripteur structuré pour la connexion au portail captif Hotspot par formulaire HTTP POST
 * (Mission 05.13-C3.1 : aucun identifiant username/password n'est jamais injecté dans l'URL).
 */
export interface PublicHotspotLoginFormDto {
  method: 'POST';
  actionUrl: string;
  usernameField: 'username';
  passwordField: 'password';
}

/**
 * Identifiants publics du ticket Hotspot livré au client uniquement lorsque
 * la commande est au statut 'completed' et que le ticket est 'synced' sur MikroTik.
 */
export interface PublicDeliveredTicketCredentialsDto {
  code: string;
  username: string;
  password: string;
  /** Mode de ticket appliqué par le routeur : 'vc' (Voucher / code unique) ou 'up' (Identifiant + Mot de passe) */
  voucherMode?: 'vc' | 'up';
  planName: string;
  durationMinutes: number;
  timeAccountingMode: string;
  rateLimit: string | null;
  dataLimitBytes: number | null;
  hotspotLoginUrl: string | null;
  hotspotLoginForm: PublicHotspotLoginFormDto | null;
  instructions: string;
  /** Métadonnées enrichies pour l'affichage et le téléchargement du reçu officiel */
  orderReference?: string;
  amountXOF?: number;
  currency?: 'XOF';
  paidAt?: string | null;
  completedAt?: string | null;
  routerName?: string | null;
  zoneName?: string | null;
}

/**
 * DTO retourné lors de la consultation du statut d'une commande.
 * Strictement épuré de tout secret, hash, ou identifiant interne système.
 */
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

/**
 * DTO retourné par l'endpoint dédié GET /api/v1/public/orders/:reference/ticket (Mission 05.13-C3).
 */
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
