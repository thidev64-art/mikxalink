import { z } from 'zod';
import { commissionRuleSchema } from './batch.schema';

export const commissionStatusEnum = z.enum([
  'pending_closure',
  'payable',
  'partially_paid',
  'paid_out',
  'cancelled',
]);

export const commissionTriggerEnum = z.enum([
  'batch_closure',
  'tickets_consumed',
  'manual_approval',
]);

export const createCommissionRecordSchema = z.object({
  commissionReference: z.string().min(1),
  vendorId: z.string().min(1, 'L\'identifiant du vendeur est obligatoire'),
  pointOfSaleId: z.string().min(1, 'L\'identifiant du point de vente est obligatoire'),
  batchId: z.string().min(1, 'L\'identifiant du lot est obligatoire'),
  nominalBatchValueXOF: z
    .number()
    .int('La valeur nominale du lot doit être un entier')
    .positive('La valeur nominale du lot doit être positive'),
  amountXOF: z
    .number()
    .int('Le montant de commission doit être un entier')
    .positive('Le montant de commission doit être supérieur à 0'),
  ruleSnapshot: commissionRuleSchema,
  status: commissionStatusEnum.default('pending_closure'),
  triggerEvent: commissionTriggerEnum.default('batch_closure'),
  notes: z.string().max(500).nullable().optional(),
});

export const payoutCommissionSchema = z.object({
  commissionId: z.string().min(1),
  amountXOF: z
    .number()
    .int('Le montant du versement doit être un entier')
    .positive('Le montant du versement doit être supérieur à 0'),
  payoutPaymentId: z.string().min(1, 'L\'identifiant de la transaction de versement est obligatoire'),
  notes: z.string().max(500).nullable().optional(),
});

export const payoutCommissionBodySchema = z.object({
  amountXOF: z
    .number({ invalid_type_error: 'Le montant du versement doit être un nombre' })
    .int('Le montant du versement doit être un entier')
    .positive('Le montant du versement doit être strictement positif'),
  payoutPaymentId: z.string().trim().min(1, 'La référence de paiement du versement est obligatoire').max(100),
  notes: z.string().max(500).nullable().optional(),
});

export const validateClosureSchema = z.object({
  batchId: z.string().min(1),
  approvedDiscrepancyAmountXOF: z.number().int().nonnegative().default(0),
  discrepancyReason: z.string().max(500).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export type CreateCommissionRecordInput = z.infer<typeof createCommissionRecordSchema>;
export type PayoutCommissionInput = z.infer<typeof payoutCommissionSchema>;
export type PayoutCommissionBodyInput = z.infer<typeof payoutCommissionBodySchema>;
export type ValidateClosureInput = z.infer<typeof validateClosureSchema>;
