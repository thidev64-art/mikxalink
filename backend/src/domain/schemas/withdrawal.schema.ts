import { z } from 'zod';

export const mobileMoneyOperatorEnum = z.enum([
  'mtn_momo',
  'moov_money',
  'celtiis_cash',
  'wave',
  'other',
], {
  errorMap: () => ({ message: 'Opérateur Mobile Money non reconnu' }),
});

export const withdrawalStatusEnum = z.enum([
  'pending',
  'approved',
  'rejected',
  'paid',
]);

export const requestWithdrawalSchema = z.object({
  amountXOF: z
    .number({ invalid_type_error: 'Le montant doit être un nombre entier' })
    .int('Le montant doit être un nombre entier')
    .min(100, 'Le montant minimum de retrait est de 100 FCFA'),
  operator: mobileMoneyOperatorEnum,
  beneficiaryPhone: z
    .string({ required_error: 'Le numéro de téléphone du bénéficiaire est obligatoire' })
    .trim()
    .min(8, 'Le numéro de téléphone doit comporter au moins 8 caractères')
    .max(20, 'Le numéro de téléphone ne peut dépasser 20 caractères'),
  beneficiaryName: z
    .string({ required_error: 'Le nom du bénéficiaire est obligatoire' })
    .trim()
    .min(2, 'Le nom du bénéficiaire doit comporter au moins 2 caractères')
    .max(100, 'Le nom du bénéficiaire ne peut dépasser 100 caractères'),
});

export type RequestWithdrawalInput = z.infer<typeof requestWithdrawalSchema>;

export const approveWithdrawalSchema = z.object({
  notes: z.string().trim().max(500).optional(),
});

export type ApproveWithdrawalInput = z.infer<typeof approveWithdrawalSchema>;

export const rejectWithdrawalSchema = z.object({
  reason: z
    .string({ required_error: 'Le motif de rejet est obligatoire' })
    .trim()
    .min(3, 'Le motif de rejet doit comporter au moins 3 caractères')
    .max(500, 'Le motif de rejet ne peut dépasser 500 caractères'),
});

export type RejectWithdrawalInput = z.infer<typeof rejectWithdrawalSchema>;

export const confirmWithdrawalPayoutSchema = z.object({
  transactionReference: z
    .string({ required_error: 'La référence de la transaction est obligatoire' })
    .trim()
    .min(3, 'La référence de transaction doit comporter au moins 3 caractères')
    .max(100, 'La référence de transaction ne peut dépasser 100 caractères'),
  notes: z.string().trim().max(500).optional(),
});

export type ConfirmWithdrawalPayoutInput = z.infer<typeof confirmWithdrawalPayoutSchema>;

export const listWithdrawalsQuerySchema = z.object({
  status: withdrawalStatusEnum.optional(),
  vendorId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  page: z.coerce.number().int().min(1).default(1),
});

export type ListWithdrawalsQueryInput = z.infer<typeof listWithdrawalsQuerySchema>;

