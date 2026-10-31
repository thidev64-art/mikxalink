import { z } from 'zod';

export const userRoleEnum = z.enum(['super_admin', 'admin', 'vendor', 'client', 'system']);

export const createAuditLogSchema = z.object({
  action: z.string().min(1).max(100),
  actorId: z.string().min(1),
  actorRole: userRoleEnum,
  targetEntity: z.string().min(1).max(50),
  targetId: z.string().min(1),
  changes: z
    .object({
      before: z.record(z.unknown()).optional(),
      after: z.record(z.unknown()).optional(),
    })
    .default({}),
  ipAddress: z.string().nullable().optional(),
  userAgent: z.string().nullable().optional(),
});

export const idempotencyOperationTypeEnum = z.enum([
  'payment_confirmation',
  'ticket_generation',
  'batch_creation',
  'commission_payout',
]);

export const idempotencyStatusEnum = z.enum(['in_progress', 'completed', 'failed']);

export const createIdempotencyRecordSchema = z.object({
  key: z.string().min(8).max(128),
  operationType: idempotencyOperationTypeEnum,
  resourceId: z.string().nullable().optional(),
  expiresInSeconds: z.number().int().positive().default(86400), // 24h par défaut
});

export type CreateAuditLogInput = z.infer<typeof createAuditLogSchema>;
export type CreateIdempotencyRecordInput = z.infer<typeof createIdempotencyRecordSchema>;
