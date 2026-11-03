import { z } from 'zod';

export const wireguardServiceStatusEnum = z.enum([
  'active',
  'not_configured',
  'unavailable',
  'error',
]);

export const wireguardPeerStatusEnum = z.enum(['active', 'disabled', 'revoked']);

export const wireguardServerConfigInputSchema = z.object({
  interfaceName: z.string().trim().min(2).max(32).default('wg0'),
  listenPort: z
    .number({ invalid_type_error: 'Le port d\'écoute doit être un entier' })
    .int()
    .min(1)
    .max(65535)
    .default(51820),
  endpoint: z
    .string()
    .trim()
    .min(3, "L'hôte ou endpoint public VPN est obligatoire")
    .max(255),
  subnet: z
    .string()
    .trim()
    .regex(/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}\/\d{1,2}$/, 'Le sous-réseau VPN doit être au format CIDR (ex: 10.8.0.0/24)')
    .default('10.8.0.0/24'),
  mtu: z.number().int().min(1280).max(1500).default(1420),
  dns: z.array(z.string()).default(['1.1.1.1', '8.8.8.8']),
});

export const createWireguardPeerInputSchema = z.object({
  name: z.string().trim().min(2, 'Le nom du pair VPN doit comporter au moins 2 caractères').max(100),
  routerId: z.string().trim().nullable().optional().default(null),
  presharedKey: z.boolean().optional().default(false),
  allowedIps: z.array(z.string()).optional(),
});

export const updateWireguardPeerStatusSchema = z.object({
  status: wireguardPeerStatusEnum,
});

export type WireguardServerConfigInput = z.infer<typeof wireguardServerConfigInputSchema>;
export type CreateWireguardPeerInput = z.infer<typeof createWireguardPeerInputSchema>;
export type UpdateWireguardPeerStatusInput = z.infer<typeof updateWireguardPeerStatusSchema>;

