import { z } from 'zod';
import { planSnapshotSchema } from './batch.schema';

export const ticketStatusEnum = z.enum([
  'available',
  'assigned',
  'sold',
  'active',
  'exhausted',
  'expired',
  'disabled',
]);

export const createTicketSchema = z
  .object({
    code: z
      .string()
      .min(4, 'Le code ticket doit comporter au moins 4 caractères')
      .max(32)
      .regex(/^[a-zA-Z0-9_-]+$/, 'Le code ticket ne doit contenir que des caractères alphanumériques'),
    password: z
      .string()
      .min(4, 'Le mot de passe doit comporter au moins 4 caractères')
      .max(32),
    planId: z.string().min(1, 'L\'identifiant du forfait est obligatoire'),
    planSnapshot: planSnapshotSchema,
    originType: z.enum(['physical_batch', 'online_direct']),
    batchId: z.string().nullable().optional(),
    originPointOfSaleId: z.string().nullable().optional(),
    status: ticketStatusEnum.default('available'),
  })
  .refine(
    (data) => {
      if (data.originType === 'physical_batch') {
        return Boolean(data.batchId && data.originPointOfSaleId);
      }
      return true;
    },
    {
      message:
        'Un ticket physique issu d\'un lot doit obligatoirement avoir un batchId et un originPointOfSaleId',
      path: ['originPointOfSaleId'],
    }
  );

export const recordFirstLoginSchema = z.object({
  routerId: z.string().min(1, 'L\'identifiant du routeur est obligatoire'),
  macAddress: z.string().max(32).nullable().optional(),
  loginTimestamp: z.date().default(() => new Date()),
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
export type RecordFirstLoginInput = z.infer<typeof recordFirstLoginSchema>;
