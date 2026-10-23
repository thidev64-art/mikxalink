import { z } from 'zod';

export const planRateLimitRegex = /^\d+[kKmMgG]\/\d+[kKmMgG]$/;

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
  availableOnline: z.boolean().default(true),
  availablePhysical: z.boolean().default(true),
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

export type CreatePlanInput = z.infer<typeof createPlanSchema>;
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;
