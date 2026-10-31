import { z } from 'zod';

export const createSaleSchema = z
  .object({
    saleNumber: z.string().min(1),
    saleType: z.enum(['online_direct', 'vendor_batch_cash']),
    buyerType: z.enum(['client', 'vendor']),
    buyerUserId: z.string().nullable().optional(),
    buyerPhone: z.string().nullable().optional(),
    pointOfSaleId: z.string().nullable().optional(),
    batchId: z.string().nullable().optional(),
    ticketId: z.string().nullable().optional(),
    nominalAmountXOF: z
      .number()
      .int('Le montant nominal en FCFA doit être un entier')
      .positive('Le montant nominal doit être positif'),
    netAmountXOF: z
      .number()
      .int('Le montant net en FCFA doit être un entier')
      .positive('Le montant net doit être positif'),
    currency: z.literal('XOF').default('XOF'),
    paymentId: z.string().min(1).nullable().optional().default(null),
  })
  .refine(
    (data) => {
      if (data.saleType === 'online_direct') {
        return Boolean(data.ticketId);
      }
      return true;
    },
    {
      message: 'Une vente directe en ligne (Mode A) doit être associée à un ticketId',
      path: ['ticketId'],
    }
  )
  .refine(
    (data) => {
      if (data.saleType === 'online_direct') {
        return Boolean(data.paymentId);
      }
      return true;
    },
    {
      message: 'Une vente directe en ligne (Mode A) doit être associée à un paymentId',
      path: ['paymentId'],
    }
  )
  .refine(
    (data) => {
      if (data.saleType === 'vendor_batch_cash') {
        return Boolean(data.batchId && data.pointOfSaleId);
      }
      return true;
    },
    {
      message:
        'Un encaissement de vente de lot physique (Mode B) doit être associé à un batchId et un pointOfSaleId',
      path: ['batchId'],
    }
  )
  .refine(
    (data) => {
      if (data.saleType === 'vendor_batch_cash') {
        return Boolean(data.ticketId);
      }
      return true;
    },
    {
      message:
        'Une vente physique automatique (Mode B) doit obligatoirement être associée à un ticketId',
      path: ['ticketId'],
    }
  )
  .refine(
    (data) => data.netAmountXOF <= data.nominalAmountXOF,
    {
      message: 'Le montant net perçu ne peut pas être supérieur à la valeur nominale',
      path: ['netAmountXOF'],
    }
  );

export type CreateSaleInput = z.infer<typeof createSaleSchema>;
