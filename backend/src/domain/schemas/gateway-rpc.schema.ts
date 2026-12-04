import { z } from 'zod';

export const GATEWAY_PROTOCOL_VERSION = 'v1' as const;
export const MAX_GATEWAY_MESSAGE_SIZE_BYTES = 1024 * 1024; // 1 Mo max

/**
 * 1. Schémas de données spécifiques aux messages RPC
 */

export const agentHelloPayloadSchema = z.object({
  version: z.string().trim().min(1, 'La version de l\'agent est requise').max(50),
  os: z.string().trim().min(1).max(50),
  hostname: z.string().trim().max(100).optional(),
  localIps: z.array(z.string().trim().max(50)).default([]),
  claimedRouterIds: z.array(z.string().trim().min(1).max(100)).default([]),
});

export const agentHeartbeatPayloadSchema = z.object({
  uptimeSeconds: z.number().int().nonnegative(),
  memoryUsageMb: z.number().nonnegative().optional(),
  routersStatus: z
    .record(
      z.object({
        isOnline: z.boolean(),
        latencyMs: z.number().nonnegative().optional(),
      })
    )
    .optional(),
});

export const executeCommandPayloadSchema = z.object({
  routerId: z.string().trim().min(1, 'routerId requis').max(100),
  commandPath: z.string().trim().min(1, 'commandPath requis').max(200),
  params: z.record(z.union([z.string(), z.number()])).optional(),
});

export const routerOSSentenceSchema = z.object({
  replyType: z.enum(['!re', '!done', '!trap', '!fatal']),
  attributes: z.record(z.string()),
  rawAttributesBase64: z.record(z.string()).optional(),
});

export interface RouterOSRawSentenceDto {
  replyType: '!re' | '!done' | '!trap' | '!fatal';
  attributes: Record<string, string>;
  rawAttributes?: Record<string, Buffer>;
  rawAttributesBase64?: Record<string, string>;
}

export function serializeRouterOSSentence(sentence: RouterOSRawSentenceDto): z.infer<typeof routerOSSentenceSchema> {
  const serialized: z.infer<typeof routerOSSentenceSchema> = {
    replyType: sentence.replyType,
    attributes: { ...sentence.attributes },
  };

  if (sentence.rawAttributes && Object.keys(sentence.rawAttributes).length > 0) {
    serialized.rawAttributesBase64 = {};
    for (const [key, buffer] of Object.entries(sentence.rawAttributes)) {
      serialized.rawAttributesBase64[key] = buffer.toString('base64');
    }
  } else if (sentence.rawAttributesBase64) {
    serialized.rawAttributesBase64 = { ...sentence.rawAttributesBase64 };
  }

  return serialized;
}

export function deserializeRouterOSSentence(serialized: z.infer<typeof routerOSSentenceSchema>): RouterOSRawSentenceDto {
  const sentence: RouterOSRawSentenceDto = {
    replyType: serialized.replyType,
    attributes: { ...serialized.attributes },
  };

  if (serialized.rawAttributesBase64 && Object.keys(serialized.rawAttributesBase64).length > 0) {
    sentence.rawAttributes = {};
    for (const [key, b64] of Object.entries(serialized.rawAttributesBase64)) {
      sentence.rawAttributes[key] = Buffer.from(b64, 'base64');
    }
  }

  return sentence;
}

export const commandResultPayloadSchema = z.object({
  routerId: z.string().trim().min(1).max(100),
  commandPath: z.string().trim().min(1).max(200),
  success: z.boolean(),
  sentences: z.array(routerOSSentenceSchema).optional(),
  errorCode: z.string().trim().max(50).optional(),
  errorMessage: z.string().trim().max(500).optional(),
});

export const agentStatusPayloadSchema = z.object({
  routerId: z.string().trim().min(1).max(100),
  isOnline: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

export const agentErrorPayloadSchema = z.object({
  code: z.string().trim().min(1).max(50),
  message: z.string().trim().min(1).max(500),
  details: z.unknown().optional(),
});

/**
 * 2. Enveloppe stricte unifiée du protocole Gateway RPC
 */

export const gatewayRpcEnvelopeBaseSchema = z.object({
  protocolVersion: z.literal(GATEWAY_PROTOCOL_VERSION),
  messageId: z.string().uuid('messageId doit être un UUID v4 valide'),
  correlationId: z.string().uuid('correlationId doit être un UUID v4 valide').optional(),
  agentId: z.string().trim().min(1, 'agentId requis').max(100),
  timestamp: z.string().datetime('timestamp doit être au format ISO8601 UTC valide'),
});

export const gatewayRpcMessageSchema = z.discriminatedUnion('type', [
  gatewayRpcEnvelopeBaseSchema.extend({
    type: z.literal('agent_hello'),
    payload: agentHelloPayloadSchema,
  }),
  gatewayRpcEnvelopeBaseSchema.extend({
    type: z.literal('agent_heartbeat'),
    payload: agentHeartbeatPayloadSchema,
  }),
  gatewayRpcEnvelopeBaseSchema.extend({
    type: z.literal('execute_command'),
    payload: executeCommandPayloadSchema,
  }),
  gatewayRpcEnvelopeBaseSchema.extend({
    type: z.literal('command_result'),
    payload: commandResultPayloadSchema,
  }),
  gatewayRpcEnvelopeBaseSchema.extend({
    type: z.literal('agent_status'),
    payload: agentStatusPayloadSchema,
  }),
  gatewayRpcEnvelopeBaseSchema.extend({
    type: z.literal('agent_error'),
    payload: agentErrorPayloadSchema,
  }),
]);

export type GatewayRpcMessage = z.infer<typeof gatewayRpcMessageSchema>;
export type AgentHelloPayload = z.infer<typeof agentHelloPayloadSchema>;
export type AgentHeartbeatPayload = z.infer<typeof agentHeartbeatPayloadSchema>;
export type ExecuteCommandPayload = z.infer<typeof executeCommandPayloadSchema>;
export type CommandResultPayload = z.infer<typeof commandResultPayloadSchema>;
export type AgentStatusPayload = z.infer<typeof agentStatusPayloadSchema>;
export type AgentErrorPayload = z.infer<typeof agentErrorPayloadSchema>;
