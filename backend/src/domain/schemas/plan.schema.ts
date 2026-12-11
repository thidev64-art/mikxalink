import { z } from 'zod';

export const planRateLimitRegex = /^\d+[kKmMgG]\/\d+[kKmMgG]$/;

export const planExpirationModeEnum = z.enum([
  'remove',
  'notice',
  'remove_and_record',
  'notice_and_record',
  'none',
], {
  errorMap: () => ({ message: 'Mode d\'expiration invalide' }),
});

export const basePlanSchema = z.object({
  name: z.string().min(2, 'Le nom du forfait doit comporter au moins 2 caractères').max(100),
  description: z.string().max(500).nullable().optional(),
  priceAmountXOF: z
    .number({ invalid_type_error: 'Le prix doit être un nombre' })
    .int('Le prix en FCFA doit être un entier')
    .positive('Le prix doit être strictement positif'),
  currency: z.literal('XOF').default('XOF'),
  timeAccountingMode: z.enum(['calendar_validity', 'accumulated_uptime'], {
    errorMap: () => ({
      message: 'Le mode de décompte doit être calendar_validity ou accumulated_uptime',
    }),
  }),
  durationMinutes: z
    .number()
    .int('La durée en minutes doit être un entier')
    .positive('La durée doit être supérieure à 0 minute'),
  calendarExpiryAfterFirstLoginMinutes: z
    .number()
    .int('La limite d\'expiration doit être un entier')
    .positive('La limite d\'expiration doit être supérieure à 0')
    .nullable()
    .optional(),
  rateLimit: z
    .string()
    .regex(
      planRateLimitRegex,
      'Le débit doit respecter le format MikroTik rx/tx (ex: 2M/1M, 512k/256k)'
    ),
  mikrotikProfile: z
    .string()
    .min(1, 'Le profil MikroTik associé est obligatoire')
    .max(64),
  dataLimitBytes: z
    .number({ invalid_type_error: 'La limite de données doit être un nombre' })
    .int('La limite de données doit être un entier')
    .positive('La limite de données doit être strictement positive')
    .nullable()
    .optional()
    .default(null),
  expirationMode: planExpirationModeEnum.default('remove'),
  lockToMacOnFirstLogin: z.boolean().default(true),
  sharedUsers: z
    .number({ invalid_type_error: 'Le nombre d\'utilisateurs partagés doit être un nombre' })
    .int('Le nombre d\'utilisateurs partagés doit être un entier')
    .positive('Le nombre d\'utilisateurs partagés doit être au moins 1')
    .default(1),
  availableOnline: z.boolean().default(true),
  availablePhysical: z.boolean().default(true),
  zoneId: z
    .string()
    .trim()
    .min(1, 'La zone Wi-Fi ne peut pas être vide')
    .nullable()
    .optional(),
  routerId: z
    .string()
    .trim()
    .min(1, 'Le routeur MikroTik cible ne peut pas être vide')
    .nullable()
    .optional(),
  profileSynced: z.boolean().optional(),
  lastProfileSyncedAt: z.coerce.date().nullable().optional(),
  lastProfileSyncError: z.string().nullable().optional(),
  status: z.enum(['active', 'inactive', 'archived']).default('active'),
});

export const createPlanSchema = basePlanSchema
  .refine(
    (data) => data.availableOnline || data.availablePhysical,
    {
      message: 'Le forfait doit être disponible au moins pour la vente en ligne ou la vente physique',
      path: ['availableOnline'],
    }
  )
  .refine(
    (data) => {
      if (
        data.timeAccountingMode === 'accumulated_uptime' &&
        data.calendarExpiryAfterFirstLoginMinutes
      ) {
        return data.calendarExpiryAfterFirstLoginMinutes >= data.durationMinutes;
      }
      return true;
    },
    {
      message:
        'La limite calendaire maximale doit être supérieure ou égale au temps cumulé alloué',
      path: ['calendarExpiryAfterFirstLoginMinutes'],
    }
  );

export const updatePlanSchema = basePlanSchema.partial();

/**
 * Forfait importé de Mikhmon : son profil reste géré par Mikhmon sur le routeur (jamais modifié).
 * On accepte donc ce que le routeur contient réellement : débit vide ou au format long RouterOS
 * (rafales, priorité), prix 0, nom court. Il se vend comme un forfait Mikxalink (en ligne et par lots),
 * les tickets étant créés dans le profil Mikhmon existant avec les conventions de Mikhmon.
 */
export const importedPlanSchema = basePlanSchema.extend({
  name: z.string().trim().min(1).max(100),
  priceAmountXOF: z.number().int().min(0),
  rateLimit: z.string().max(200),
  availableOnline: z.boolean(),
  availablePhysical: z.boolean(),
  status: z.enum(['active', 'inactive']),
});

/** Vérification appliquée à l'enregistrement d'un nouveau forfait. */
export function validatePlanForCreate(data: Record<string, unknown>): void {
  if (data.importSource === 'mikhmon') {
    importedPlanSchema.parse(data);
  } else {
    createPlanSchema.parse(data);
  }
}

export type CreatePlanInput = z.infer<typeof createPlanSchema>;
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;
