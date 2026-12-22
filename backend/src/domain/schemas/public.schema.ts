import { z } from 'zod';

/**
 * Schéma de validation pour le filtrage du catalogue public des forfaits
 */
export const publicPlansQuerySchema = z.object({
  routerId: z
    .string()
    .trim()
    .min(1, 'L\'identifiant routeur ne peut pas être vide')
    .max(64)
    .optional(),
  zoneId: z
    .string()
    .trim()
    .min(1, 'L\'identifiant zone ne peut pas être vide')
    .max(64)
    .optional(),
});

/**
 * Schéma de validation pour les requêtes d'information sur un point d'accès Hotspot public
 */
export const publicHotspotInfoQuerySchema = z
  .object({
    routerId: z
      .string()
      .trim()
      .min(1, 'L\'identifiant routeur ne peut pas être vide')
      .max(64)
      .optional(),
    zoneId: z
      .string()
      .trim()
      .min(1, 'L\'identifiant zone ne peut pas être vide')
      .max(64)
      .optional(),
  })
  .refine((data) => Boolean(data.routerId || data.zoneId), {
    message: 'Au moins un identifiant de routeur (routerId) ou de zone (zoneId) doit être fourni',
  });

export type PublicPlansQueryInput = z.infer<typeof publicPlansQuerySchema>;
export type PublicHotspotInfoQueryInput = z.infer<typeof publicHotspotInfoQuerySchema>;

/**
 * DTO public épuré pour un forfait Wi-Fi disponible à la vente en ligne.
 * Strictement dépourvu d'informations réseau sensibles ou de configuration interne (ex: mikrotikProfile).
 */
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
  zoneId?: string | null;
  routerId?: string | null;
  /** Montant payé en ligne : prix relevé au minimum MoneyFusion, plus les frais Mobile Money. */
  onlinePayment?: { amountXOF: number; feeXOF: number; walletTopUpXOF: number };
}

/**
 * DTO public pour une zone de couverture Wi-Fi.
 * Ne divulgue ni les routeurs internes ni les points de vente physiques ou vendeurs.
 */
export interface PublicZoneDto {
  id: string;
  name: string;
  description: string | null;
  status: 'active';
}

/**
 * DTO public pour un point d'accès Hotspot MikroTik.
 * Ne divulgue aucune adresse IP, port API, secret chiffré, ni adresse MAC.
 */
export interface PublicRouterDto {
  id: string;
  name: string;
  model: string | null;
  status: string;
  isOnline: boolean;
}

/**
 * DTO consolidé pour l'accueil d'un visiteur sur un point d'accès Hotspot
 */
export interface PublicHotspotInfoDto {
  router: PublicRouterDto | null;
  zone: PublicZoneDto | null;
  plans: PublicPlanDto[];
}

