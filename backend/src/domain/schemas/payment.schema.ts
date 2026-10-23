import { z } from 'zod';

export const paymentProviderEnum = z.enum(['moneyfusion', 'cash', 'manual_admin']);
export const paymentStatusEnum = z.enum([
  'pending',
  'confirmed',
  'failed',
  'cancelled',
  'refunded',
]);
export const paymentPayerTypeEnum = z.enum(['client', 'vendor', 'system']);
export const paymentRelatedEntityTypeEnum = z.enum(['sale', 'batch', 'commission']);

export const createPaymentSchema = z.object({
  paymentReference: z.string().min(1),
  provider: paymentProviderEnum,
  providerTransactionId: z.string().nullable().optional(),
  amountXOF: z
    .number({ invalid_type_error: 'Le montant doit être un nombre' })
    .int('Le montant en FCFA doit être un nombre entier')
    .positive('Le montant doit être strictement supérieur à 0'),
  currency: z.literal('XOF').default('XOF'),
  idempotencyKey: z
    .string()
    .min(8, 'La clé d\'idempotence doit comporter au moins 8 caractères')
    .max(128),
  status: paymentStatusEnum.default('pending'),
  payerType: paymentPayerTypeEnum,
  payerPhone: z.string().nullable().optional(),
  payerUserId: z.string().nullable().optional(),
  relatedEntityType: paymentRelatedEntityTypeEnum,
  relatedEntityId: z.string().min(1, 'L\'identifiant de l\'entité liée est obligatoire'),
  metadata: z.record(z.unknown()).default({}),
});

export const confirmPaymentSchema = z.object({
  paymentId: z.string().min(1),
  providerTransactionId: z.string().min(1, 'L\'identifiant de transaction du prestataire est requis'),
  verifiedBy: z.enum(['server_webhook', 'admin_manual', 'system']),
  confirmedAmountXOF: z.number().int().positive(),
  metadata: z.record(z.unknown()).optional(),
});

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
export type ConfirmPaymentInput = z.infer<typeof confirmPaymentSchema>;
