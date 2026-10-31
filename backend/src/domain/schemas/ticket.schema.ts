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

export const recordTicketFirstLoginSchema = z
  .object({
    ticketId: z.string().trim().min(1).optional(),
    ticketCode: z.string().trim().min(1).optional(),
    routerId: z.string().trim().min(1, 'L\'identifiant du routeur est obligatoire'),
    macAddress: z.string().trim().max(32).nullable().optional().default(null),
    clientIp: z.string().trim().max(64).nullable().optional().default(null),
    observedAt: z.coerce.date().optional().default(() => new Date()),
  })
  .refine((data) => Boolean(data.ticketId || data.ticketCode), {
    message: 'L\'identifiant du ticket (ticketId) ou son code (ticketCode) est obligatoire',
    path: ['ticketId'],
  });

export const recordTicketSessionUpdateSchema = z
  .object({
    ticketId: z.string().trim().min(1).optional(),
    ticketCode: z.string().trim().min(1).optional(),
    routerId: z.string().trim().min(1).nullable().optional().default(null),
    macAddress: z.string().trim().max(32).nullable().optional().default(null),
    consumedUptimeSeconds: z
      .number()
      .int('Le temps consommé en secondes doit être un entier')
      .nonnegative('Le temps consommé ne peut pas être négatif')
      .optional(),
    observedAt: z.coerce.date().optional().default(() => new Date()),
  })
  .refine((data) => Boolean(data.ticketId || data.ticketCode), {
    message: 'L\'identifiant du ticket (ticketId) ou son code (ticketCode) est obligatoire',
    path: ['ticketId'],
  });

export const expireOrExhaustTicketSchema = z
  .object({
    ticketId: z.string().trim().min(1).optional(),
    ticketCode: z.string().trim().min(1).optional(),
    consumedUptimeSeconds: z
      .number()
      .int('Le temps consommé en secondes doit être un entier')
      .nonnegative('Le temps consommé ne peut pas être négatif')
      .optional(),
    evaluatedAt: z.coerce.date().optional().default(() => new Date()),
  })
  .refine((data) => Boolean(data.ticketId || data.ticketCode), {
    message: 'L\'identifiant du ticket (ticketId) ou son code (ticketCode) est obligatoire',
    path: ['ticketId'],
  });

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
export type RecordFirstLoginInput = z.infer<typeof recordFirstLoginSchema>;
export type RecordTicketFirstLoginInput = z.input<typeof recordTicketFirstLoginSchema>;
export type RecordTicketSessionUpdateInput = z.input<typeof recordTicketSessionUpdateSchema>;
export type ExpireOrExhaustTicketInput = z.input<typeof expireOrExhaustTicketSchema>;
