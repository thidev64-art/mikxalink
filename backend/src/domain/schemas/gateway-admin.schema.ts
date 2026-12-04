import { z } from 'zod';

export const createGatewayAgentSchema = z.object({
  name: z.string().trim().min(2, 'Le nom de l\'agent doit comporter au moins 2 caractères').max(100),
  assignedRouterIds: z.array(z.string().trim().min(1)).default([]),
  notes: z.string().trim().max(500).optional(),
});

export const rotateGatewayAgentSecretSchema = z.object({
  notes: z.string().trim().max(500).optional(),
});

export const revokeGatewayAgentSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const executeRouterCommandSchema = z.object({
  commandPath: z.string().trim().min(1, 'commandPath est obligatoire'),
  params: z.record(z.union([z.string(), z.number()])).optional(),
  timeoutMs: z.number().positive().max(60000).optional(),
});

export type CreateGatewayAgentDto = z.infer<typeof createGatewayAgentSchema>;
export type RotateGatewayAgentSecretDto = z.infer<typeof rotateGatewayAgentSecretSchema>;
export type RevokeGatewayAgentDto = z.infer<typeof revokeGatewayAgentSchema>;
export type ExecuteRouterCommandDto = z.infer<typeof executeRouterCommandSchema>;

