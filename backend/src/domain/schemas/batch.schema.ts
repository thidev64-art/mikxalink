import { z } from 'zod';

export const batchStatusEnum = z.enum([
  'draft',
  'generated',
  'assigned',
  'in_reconciliation',
  'closed',
  'settled',
  'cancelled',
]);

export const ticketCodeCharsetEnum = z.enum(
  [
    'digits',
    'lowercase',
    'uppercase',
    'letters_mixed',
    'alphanumeric_lower',
    'alphanumeric_upper',
    'alphanumeric_mixed',
  ],
  {
    errorMap: () => ({
      message:
        'Type de caractères invalide (valeurs supportées : digits, lowercase, uppercase, letters_mixed, alphanumeric_lower, alphanumeric_upper, alphanumeric_mixed)',
    }),
  }
);

export const commissionRuleSchema = z.object({
  ruleType: z.enum(['fixed_per_batch', 'percentage', 'fixed_per_ticket'], {
    errorMap: () => ({ message: 'Type de règle de commission invalide' }),
  }),
  ruleValue: z
    .number()
    .nonnegative('La valeur de la règle de commission ne peut pas être négative'),
  expectedCommissionAmountXOF: z
    .number()
    .int('Le montant de commission attendu doit être un entier')
    .nonnegative('Le montant de commission attendu ne peut pas être négatif'),
  triggerEvent: z.enum(['on_settlement', 'per_ticket_consumed', 'hybrid'], {
    errorMap: () => ({ message: 'Événement déclencheur de commission invalide' }),
  }),
  description: z.string().min(1).max(255),
});

import { planExpirationModeEnum } from './plan.schema';

export const planSnapshotSchema = z.object({
  planId: z.string().min(1),
  planName: z.string().min(1),
  priceAmountXOF: z.number().int().positive(),
  timeAccountingMode: z.enum(['calendar_validity', 'accumulated_uptime']),
  durationMinutes: z.number().int().positive(),
  calendarExpiryAfterFirstLoginMinutes: z.number().int().positive().nullable().optional(),
  rateLimit: z.string().min(1),
  mikrotikProfile: z.string().min(1),
  dataLimitBytes: z.number().int().positive().nullable().optional(),
  expirationMode: planExpirationModeEnum.optional().default('remove'),
  lockToMacOnFirstLogin: z.boolean().optional().default(true),
  sharedUsers: z.number().int().positive().optional().default(1),
  zoneId: z.string().nullable().optional(),
  routerId: z.string().nullable().optional(),
});

export const createTicketBatchSchema = z.object({
  planId: z.string().min(1, 'L\'identifiant du forfait est obligatoire'),
  pointOfSaleId: z
    .string({ required_error: 'Le rattachement à un point de vente est obligatoire' })
    .min(1, 'Le rattachement à un point de vente est obligatoire'),
  zoneId: z
    .string()
    .trim()
    .min(1, 'L\'identifiant de la zone Wi-Fi ne peut pas être vide')
    .nullable()
    .optional(),
  targetRouterId: z
    .string()
    .trim()
    .min(1, 'L\'identifiant du routeur MikroTik cible ne peut pas être vide')
    .nullable()
    .optional(),
  routerId: z
    .string()
    .trim()
    .min(1, 'L\'identifiant du routeur MikroTik cible ne peut pas être vide')
    .nullable()
    .optional(),
  quantity: z
    .number({ invalid_type_error: 'La quantité doit être un nombre' })
    .int('La quantité doit être un nombre entier')
    .positive('La quantité doit être strictement positive')
    .max(1000, 'Un lot ne peut pas dépasser 1000 tickets par génération'),
  commissionRule: commissionRuleSchema,
  assignedVendorId: z.string().nullable().optional(),
  codeLength: z
    .number()
    .int('La longueur du code doit être un nombre entier')
    .min(3, 'La longueur minimale du code est de 3 caractères')
    .max(16, 'La longueur maximale du code est de 16 caractères')
    .optional()
    .default(6),
  codeCharset: ticketCodeCharsetEnum.optional(),
  ticketPrefix: z
    .string()
    .max(10, 'Le préfixe ne peut excéder 10 caractères')
    .regex(/^[a-zA-Z0-9_-]*$/, 'Le préfixe ne doit contenir que des caractères alphanumériques')
    .nullable()
    .optional()
    .default(null),
  voucherMode: z.enum(['vc', 'up']).optional().default('vc'),
});

export const assignBatchSchema = z.object({
  pointOfSaleId: z.string().min(1, 'Le point de vente est obligatoire'),
  vendorId: z.string().min(1, 'Le vendeur est obligatoire'),
  notes: z.string().max(500).nullable().optional(),
});

export const recordBatchCollectionSchema = z.object({
  collectedAmountXOF: z
    .number({ invalid_type_error: 'Le montant encaissé doit être un nombre' })
    .int('Le montant encaissé doit être un entier')
    .positive('Le montant encaissé doit être strictement positif'),
  paymentReference: z.string().trim().min(1, 'La référence de paiement est obligatoire').max(100),
  paymentMethod: z.string().trim().max(50).optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const closeBatchSchema = z.object({
  batchId: z.string().min(1, 'L\'identifiant du lot est obligatoire'),
  approvedDiscrepancyAmountXOF: z
    .number({ invalid_type_error: 'Le montant d\'écart doit être un nombre' })
    .int('Le montant d\'écart doit être un entier')
    .nonnegative('Le montant d\'écart ne peut pas être négatif')
    .default(0),
  discrepancyReason: z.string().max(500).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const reconcileBatchBodySchema = z.object({
  approvedDiscrepancyAmountXOF: z
    .number({ invalid_type_error: 'Le montant d\'écart doit être un nombre' })
    .int('Le montant d\'écart doit être un entier')
    .nonnegative('Le montant d\'écart ne peut pas être négatif')
    .optional()
    .default(0),
  discrepancyReason: z.string().max(500).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const recordCommissionPayoutSchema = z.object({
  amountXOF: z
    .number()
    .int('Le montant versé doit être un entier')
    .positive('Le montant versé doit être strictement positif'),
  payoutPaymentId: z.string().min(1, 'La référence de transaction de versement est obligatoire'),
  notes: z.string().max(500).nullable().optional(),
});

export const declareDiscrepancySchema = z.object({
  amountXOF: z
    .number({ invalid_type_error: 'Le montant doit être un nombre' })
    .int('Le montant de l\'écart doit être un entier')
    .positive('Le montant de l\'écart doit être strictement positif'),
  reason: z.string().trim().min(1, 'Le motif de l\'écart est obligatoire').max(500),
  category: z.string().trim().max(100).optional(),
  justification: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const resolveDiscrepancySchema = z.object({
  declarationId: z.string().min(1, 'L\'identifiant de la déclaration est obligatoire'),
  decision: z.enum(['in_review', 'approved', 'resolved', 'rejected'], {
    errorMap: () => ({ message: 'La décision doit être "in_review", "approved", "resolved" ou "rejected"' }),
  }),
  notes: z.string().max(500).nullable().optional(),
  reviewNotes: z.string().max(500).nullable().optional(),
});

export const resolveDiscrepancyBodySchema = z.object({
  decision: z.enum(['in_review', 'approved', 'resolved', 'rejected'], {
    errorMap: () => ({ message: 'La décision doit être "in_review", "approved", "resolved" ou "rejected"' }),
  }),
  notes: z.string().max(500).nullable().optional(),
  reviewNotes: z.string().max(500).nullable().optional(),
});

export const batchDiscrepancyParamsSchema = z.object({
  id: z.string().min(1, 'L\'identifiant du lot est obligatoire'),
  discrepancyId: z.string().min(1, 'L\'identifiant de la déclaration d\'écart est obligatoire'),
});

export const recordBatchRefundSchema = z.object({
  amountXOF: z
    .number({ invalid_type_error: 'Le montant doit être un nombre' })
    .int('Le montant du remboursement doit être un entier')
    .positive('Le montant du remboursement doit être strictement positif'),
  refundReference: z.string().trim().min(1, 'La référence du remboursement est obligatoire').max(100),
  reason: z.string().trim().min(1, 'Le motif du remboursement est obligatoire').max(500),
  notes: z.string().max(500).nullable().optional(),
});

export const returnUnsoldTicketsSchema = z
  .object({
    ticketIds: z.array(z.string().min(1)).min(1).max(200).optional(),
    ticketCodes: z.array(z.string().min(1)).min(1).max(200).optional(),
    returnedCount: z
      .number({ invalid_type_error: 'La quantité doit être un nombre' })
      .int('La quantité doit être un nombre entier')
      .positive('La quantité doit être strictement positive')
      .max(200, 'Le nombre de tickets retournés ne peut pas dépasser 200 par opération')
      .optional(),
    reason: z.string().trim().min(1, 'Le motif du retour est obligatoire').max(500),
    returnReference: z.string().trim().max(100).nullable().optional(),
  })
  .refine(
    (data) => Boolean((data.ticketIds && data.ticketIds.length > 0) || (data.ticketCodes && data.ticketCodes.length > 0)),
    {
      message: 'Le retour physique exige l\'identification explicite des tickets concernés via "ticketIds" ou "ticketCodes". Le décompte seul (returnedCount) n\'est pas autorisé.',
      path: ['ticketIds'],
    }
  )
  .refine(
    (data) => {
      if (data.returnedCount === undefined) return true;
      const uniqueCount = data.ticketIds?.length
        ? new Set(data.ticketIds).size
        : data.ticketCodes?.length
        ? new Set(data.ticketCodes.map((c) => c.trim().toUpperCase())).size
        : 0;
      return data.returnedCount === uniqueCount;
    },
    {
      message: 'Le paramètre returnedCount doit correspondre exactement au nombre de tickets uniques identifiés',
      path: ['returnedCount'],
    }
  );

export type CreateTicketBatchInput = z.infer<typeof createTicketBatchSchema>;
export type AssignBatchInput = z.infer<typeof assignBatchSchema>;
export type RecordBatchCollectionInput = z.infer<typeof recordBatchCollectionSchema>;
export type CloseBatchInput = z.infer<typeof closeBatchSchema>;
export type ReconcileBatchBodyInput = z.infer<typeof reconcileBatchBodySchema>;
export type RecordCommissionPayoutInput = z.infer<typeof recordCommissionPayoutSchema>;
export type DeclareDiscrepancyInput = z.infer<typeof declareDiscrepancySchema>;
export type ResolveDiscrepancyInput = z.infer<typeof resolveDiscrepancySchema>;
export type ResolveDiscrepancyBodyInput = z.infer<typeof resolveDiscrepancyBodySchema>;
export type BatchDiscrepancyParamsInput = z.infer<typeof batchDiscrepancyParamsSchema>;
export type RecordBatchRefundInput = z.infer<typeof recordBatchRefundSchema>;
export type ReturnUnsoldTicketsInput = z.infer<typeof returnUnsoldTicketsSchema>;

export const generateTicketsSchema = z.object({
  codeLength: z.number().int('La longueur du code doit être un nombre entier').min(3, 'La longueur minimale du code est de 3 caractères').max(16, 'La longueur maximale du code est de 16 caractères').optional(),
  codeCharset: ticketCodeCharsetEnum.optional(),
  ticketPrefix: z.string().max(10, 'Le préfixe ne peut excéder 10 caractères').regex(/^[a-zA-Z0-9_-]*$/, 'Le préfixe ne doit contenir que des caractères alphanumériques').nullable().optional(),
  voucherMode: z.enum(['vc', 'up'], { errorMap: () => ({ message: 'Le mode doit être vc ou up' }) }).optional(),
  targetRouterId: z.string().trim().min(1).optional(),
  skipAutoSync: z.boolean().optional(),
}).optional();

export type GenerateTicketsSchemaInput = z.infer<typeof generateTicketsSchema>;

export const synchronizeBatchTicketsSchema = z
  .object({
    targetRouterId: z.string().trim().min(1, 'L\'identifiant du routeur cible ne peut pas être vide').optional(),
  })
  .optional();

export type SynchronizeBatchTicketsInput = z.infer<typeof synchronizeBatchTicketsSchema>;

export const listBatchTicketsQuerySchema = z.object({
  page: z.coerce
    .number({ invalid_type_error: 'Le numéro de page doit être un entier' })
    .int('Le numéro de page doit être un entier')
    .min(1, 'Le numéro de page doit être supérieur ou égal à 1')
    .optional()
    .default(1),
  limit: z.coerce
    .number({ invalid_type_error: 'La limite par page doit être un entier' })
    .int('La limite par page doit être un entier')
    .min(1, 'La limite par page doit être d\'au moins 1')
    .max(1000, 'La limite par page ne peut pas dépasser 1000 tickets')
    .optional()
    .default(50),
  status: z
    .enum(['available', 'assigned', 'sold', 'active', 'exhausted', 'expired', 'disabled'], {
      errorMap: () => ({ message: 'Statut de ticket invalide pour le filtrage' }),
    })
    .optional(),
});

export type ListBatchTicketsQueryInput = z.input<typeof listBatchTicketsQuerySchema>;
