import { z } from 'zod';
import { sanitizeHotspotLoginUrl } from '../../utils/url-validator';

// ROUTERS
export const routerStatusEnum = z.enum(['online', 'offline', 'unreachable', 'maintenance', 'archived'], {
  errorMap: () => ({
    message: 'Statut de routeur invalide (attendu : online, offline, unreachable, maintenance, archived)',
  }),
});

export const routerOSVersionEnum = z.enum(['v6', 'v7'], {
  errorMap: () => ({
    message: 'Version RouterOS non prise en charge : seules les versions "v6" et "v7" sont acceptées',
  }),
});

export const routerConnectionModeEnum = z.enum(['mtls-relay', 'gateway', 'direct'], {
  errorMap: () => ({
    message:
      'Mode de connexion routeur invalide : valeurs supportées "mtls-relay", "gateway" ou "direct"',
  }),
});

export const routerOnlineTicketVoucherModeEnum = z.enum(['vc', 'up'], {
  errorMap: () => ({
    message:
      'Mode de ticket en ligne invalide : valeurs supportées "vc" (Voucher / code unique) ou "up" (Identifiant + Mot de passe)',
  }),
});

export const routerOnlineTicketCharsetEnum = z.enum(
  [
    'digits',
    'lowercase',
    'uppercase',
    'letters_mixed',
    'alphanumeric_lower',
    'alphanumeric_upper',
    'alphanumeric_mixed',
  ],
  {
    errorMap: () => ({
      message:
        'Jeu de caractères invalide : valeurs supportées digits, lowercase, uppercase, letters_mixed, alphanumeric_lower, alphanumeric_upper ou alphanumeric_mixed',
    }),
  }
);

const optionalSanitizedHotspotLoginUrlSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((val) => {
    if (val === undefined || val === null) return null;
    const trimmed = val.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine((val) => val === null || sanitizeHotspotLoginUrl(val) !== null, {
    message:
      "L'URL de connexion automatique du portail captif doit être une adresse HTTP/HTTPS valide sans identifiants (ex: http://10.5.50.1/login)",
  })
  .transform((val) => (val === null ? null : sanitizeHotspotLoginUrl(val)));

export const routerOnlineTicketConfigSchema = z
  .object({
    voucherMode: routerOnlineTicketVoucherModeEnum.default('vc'),
    codeLength: z
      .number({ invalid_type_error: 'La longueur du code doit être un entier' })
      .int('La longueur du code doit être un entier')
      .min(4, 'La longueur du code doit comporter au moins 4 caractères')
      .max(16, 'La longueur du code ne peut pas dépasser 16 caractères')
      .optional()
      .default(8),
    codeCharset: routerOnlineTicketCharsetEnum.optional(),
    ticketPrefix: z
      .string()
      .trim()
      .max(12, 'Le préfixe du code ne peut pas dépasser 12 caractères')
      .regex(
        /^[A-Za-z0-9_-]*$/,
        'Le préfixe ne peut contenir que des lettres, chiffres, tirets (-) ou underscores (_)'
      )
      .optional()
      .default('ONL-'),
    hotspotLoginUrl: optionalSanitizedHotspotLoginUrlSchema,
  })
  .strict();

export type UpdateRouterOnlineTicketConfigInput = z.input<typeof routerOnlineTicketConfigSchema>;
export type RouterOnlineTicketConfigValidated = z.output<typeof routerOnlineTicketConfigSchema>;

const ipv4Regex =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const hostnameRegex =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

export const routerHostOrIpSchema = z
  .string()
  .trim()
  .min(1, 'L\'adresse IP ou hôte est obligatoire')
  .max(255, 'L\'adresse IP ou hôte ne peut pas dépasser 255 caractères')
  .refine(
    (val) => {
      if (val.includes('://') || val.includes('/') || /\s/.test(val)) {
        return false;
      }
      // Si ça ressemble à une adresse IPv4 purement numérique (4 blocs séparés par des points), vérifier chaque octet <= 255
      if (/^\d+\.\d+\.\d+\.\d+$/.test(val)) {
        return ipv4Regex.test(val);
      }
      return ipv4Regex.test(val) || hostnameRegex.test(val);
    },
    {
      message: 'Adresse IP ou nom d\'hôte du routeur invalide',
    }
  );

export const routerCredentialsInputSchema = z.object({
  username: z
    .string()
    .trim()
    .min(1, 'Le nom d\'utilisateur RouterOS est obligatoire')
    .max(64, 'Le nom d\'utilisateur RouterOS ne peut pas dépasser 64 caractères'),
  password: z
    .string()
    .min(1, 'Le mot de passe RouterOS est obligatoire')
    .max(128, 'Le mot de passe RouterOS ne peut pas dépasser 128 caractères'),
});

export const createRouterSchema = z.object({
  name: z.string().trim().min(2).max(100),
  ipAddress: routerHostOrIpSchema,
  apiPort: z
    .number()
    .int('Le port API doit être un entier')
    .min(1, 'Le port API doit être compris entre 1 et 65535')
    .max(65535, 'Le port API doit être compris entre 1 et 65535')
    .default(8728),
  rosVersion: routerOSVersionEnum.default('v7'),
  status: routerStatusEnum.optional().default('offline'),
  lastSeenAt: z.date().nullable().optional().default(null),
  zoneIds: z.array(z.string().min(1)).default([]),
  credentialsEncrypted: z.string().min(1, 'Les identifiants chiffrés sont obligatoires'),
  connectionMode: routerConnectionModeEnum.optional(),
  agentId: z.string().trim().min(1).max(128).nullable().optional(),
  allowDirectTcp: z.boolean().optional(),
  onlineTicketConfig: routerOnlineTicketConfigSchema.nullable().optional(),
  macAddress: z.string().max(32).nullable().optional().default(null),
  model: z.string().max(64).nullable().optional().default(null),
  uptimeSeconds: z.number().int().nonnegative().nullable().optional().default(null),
  notes: z.string().max(500).nullable().optional().default(null),
  archivedAt: z.date().nullable().optional().default(null),
  archivedBy: z.string().max(128).nullable().optional().default(null),
  archiveReason: z.string().max(500).nullable().optional().default(null),
});

export const updateRouterSchema = createRouterSchema.partial();

export const createRouterInputSchema = z
  .object({
    name: z.string().trim().min(2, 'Le nom du routeur doit comporter au moins 2 caractères').max(100),
    ipAddress: routerHostOrIpSchema,
    apiPort: z
      .number({ invalid_type_error: 'Le port API doit être un entier' })
      .int('Le port API doit être un entier')
      .min(1, 'Le port API doit être compris entre 1 et 65535')
      .max(65535, 'Le port API doit être compris entre 1 et 65535')
      .default(8728),
    rosVersion: routerOSVersionEnum.default('v7'),
    zoneIds: z.array(z.string().trim().min(1)).optional().default([]),
    credentials: routerCredentialsInputSchema.optional(),
    username: z.string().trim().min(1).max(64).optional(),
    password: z.string().min(1).max(128).optional(),
    connectionMode: routerConnectionModeEnum.optional(),
    agentId: z.string().trim().min(1).max(128).nullable().optional(),
    allowDirectTcp: z.boolean().optional(),
    onlineTicketConfig: routerOnlineTicketConfigSchema.nullable().optional(),
    macAddress: z.string().trim().max(32).nullable().optional().default(null),
    model: z.string().trim().max(64).nullable().optional().default(null),
    notes: z.string().trim().max(500).nullable().optional().default(null),
  })
  .refine(
    (data) =>
      Boolean(
        (data.credentials && data.credentials.username && data.credentials.password) ||
          (data.username && data.password)
      ),
    {
      message:
        'Les identifiants d\'administration du routeur (credentials: { username, password } ou username + password) sont obligatoires',
      path: ['credentials'],
    }
  )
  .refine(
    (data) => !(data.connectionMode === 'mtls-relay' && data.allowDirectTcp === true),
    {
      message:
        'Un routeur en mode "mtls-relay" ne peut pas activer allowDirectTcp=true (aucun repli TCP direct autorisé)',
      path: ['allowDirectTcp'],
    }
  )
  .refine(
    (data) => !(data.connectionMode === 'gateway' && data.allowDirectTcp === true),
    {
      message:
        'Un routeur en mode "gateway" ne peut pas activer allowDirectTcp=true (aucun repli TCP direct autorisé)',
      path: ['allowDirectTcp'],
    }
  )
  .refine(
    (data) => !(data.connectionMode === 'direct' && data.allowDirectTcp === false),
    {
      message: 'Configuration contradictoire : connectionMode="direct" incompatible avec allowDirectTcp=false',
      path: ['allowDirectTcp'],
    }
  );

export const updateRouterInputSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    ipAddress: routerHostOrIpSchema.optional(),
    apiPort: z
      .number({ invalid_type_error: 'Le port API doit être un entier' })
      .int('Le port API doit être un entier')
      .min(1)
      .max(65535)
      .optional(),
    rosVersion: routerOSVersionEnum.optional(),
    status: routerStatusEnum.optional(),
    zoneIds: z.array(z.string().trim().min(1)).optional(),
    credentials: routerCredentialsInputSchema.optional(),
    username: z.string().trim().min(1).max(64).optional(),
    password: z.string().min(1).max(128).optional(),
    connectionMode: routerConnectionModeEnum.optional(),
    agentId: z.string().trim().min(1).max(128).nullable().optional(),
    allowDirectTcp: z.boolean().optional(),
    onlineTicketConfig: routerOnlineTicketConfigSchema.nullable().optional(),
    macAddress: z.string().trim().max(32).nullable().optional(),
    model: z.string().trim().max(64).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine(
    (data) => {
      if (data.username !== undefined || data.password !== undefined) {
        return Boolean(data.username && data.password);
      }
      return true;
    },
    {
      message:
        'Pour modifier les identifiants du routeur, le nom d\'utilisateur (username) et le mot de passe (password) doivent être fournis ensemble',
      path: ['credentials'],
    }
  )
  .refine(
    (data) => !(data.connectionMode === 'mtls-relay' && data.allowDirectTcp === true),
    {
      message:
        'Un routeur en mode "mtls-relay" ne peut pas activer allowDirectTcp=true (aucun repli TCP direct autorisé)',
      path: ['allowDirectTcp'],
    }
  )
  .refine(
    (data) => !(data.connectionMode === 'gateway' && data.allowDirectTcp === true),
    {
      message:
        'Un routeur en mode "gateway" ne peut pas activer allowDirectTcp=true (aucun repli TCP direct autorisé)',
      path: ['allowDirectTcp'],
    }
  )
  .refine(
    (data) => !(data.connectionMode === 'direct' && data.allowDirectTcp === false),
    {
      message: 'Configuration contradictoire : connectionMode="direct" incompatible avec allowDirectTcp=false',
      path: ['allowDirectTcp'],
    }
  );

export const listRoutersQuerySchema = z.object({
  page: z.coerce
    .number({ invalid_type_error: 'Le numéro de page doit être un entier' })
    .int('Le numéro de page doit être un entier')
    .min(1, 'Le numéro de page doit être supérieur ou égal à 1')
    .optional()
    .default(1),
  limit: z.coerce
    .number({ invalid_type_error: 'La limite par page doit être un entier' })
    .int('La limite par page doit être un entier')
    .min(1, 'La limite par page doit être d\'au moins 1')
    .max(200, 'La limite par page ne peut pas dépasser 200 routeurs')
    .optional()
    .default(50),
  status: routerStatusEnum.optional(),
  rosVersion: routerOSVersionEnum.optional(),
  zoneId: z.string().trim().min(1).optional(),
});

export type CreateRouterInput = z.input<typeof createRouterInputSchema>;
export type UpdateRouterInput = z.input<typeof updateRouterInputSchema>;
export type ListRoutersQueryInput = z.input<typeof listRoutersQuerySchema>;

export const routerTrafficQuerySchema = z.object({
  interface: z
    .string({ required_error: "Le nom de l'interface est requis" })
    .trim()
    .min(1, "Le nom de l'interface réseau ne peut pas être vide"),
});
export type RouterTrafficQueryInput = z.infer<typeof routerTrafficQuerySchema>;

const optionalBooleanQueryParam = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .transform((val) => (typeof val === 'boolean' ? val : val === 'true'))
  .optional();

/**
 * Paramètres de lecture de l'état Walled Garden d'un routeur.
 * N'autorise aucune destination réseau arbitraire : uniquement des indicateurs booléens contrôlés.
 */
export const walledGardenStateQuerySchema = z
  .object({
    includeFontsCdn: optionalBooleanQueryParam,
    includeMoneyFusion: optionalBooleanQueryParam,
    includeHttpsIpRules: optionalBooleanQueryParam,
  })
  .strict();

export type WalledGardenStateQueryInput = z.infer<typeof walledGardenStateQuerySchema>;

/**
 * Paramètres de synchronisation automatique du Walled Garden d'un routeur.
 * Rejette strictement toute tentative d'injection d'hôte ou d'IP arbitraire (`.strict()`).
 */
export const syncWalledGardenInputSchema = z
  .object({
    includeFontsCdn: z.boolean().optional(),
    includeMoneyFusion: z.boolean().optional(),
    includeHttpsIpRules: z.boolean().optional(),
  })
  .strict();

export type SyncWalledGardenInput = z.infer<typeof syncWalledGardenInputSchema>;

// ARCHIVING & ASSIGNMENT METADATA
export const commercialAssignmentHistoryEntrySchema = z.object({
  vendorId: z.string().nullable(),
  vendorName: z.string().nullable().optional(),
  pointOfSaleId: z.string().min(1),
  pointOfSaleName: z.string().nullable().optional(),
  action: z.enum(['assigned', 'replaced', 'unassigned']),
  previousVendorId: z.string().nullable().optional(),
  previousVendorName: z.string().nullable().optional(),
  reason: z.string().max(500).nullable().optional(),
  actorId: z.string().min(1),
  changedAt: z.union([z.date(), z.string()]),
});

export const archiveEntitySchema = z.object({
  reason: z.string().trim().max(500, 'La raison ne peut pas dépasser 500 caractères').optional(),
});

export const assignVendorToPosSchema = z.object({
  vendorId: z.string({ required_error: 'L\'identifiant du vendeur est obligatoire' }).trim().min(1, 'L\'identifiant du vendeur est obligatoire'),
  reason: z.string().trim().max(300).optional(),
});

export const replaceVendorOnPosSchema = z.object({
  vendorId: z.string({ required_error: 'L\'identifiant du nouveau vendeur est obligatoire' }).trim().min(1, 'L\'identifiant du nouveau vendeur est obligatoire'),
  reason: z.string().trim().max(300).optional(),
});

export const unassignVendorFromPosSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

// WIFI ZONES
export const wifiZoneStatusEnum = z.enum(['active', 'inactive', 'archived']);

export const createWifiZoneSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(500).nullable().optional(),
  routerIds: z.array(z.string()).default([]),
  status: wifiZoneStatusEnum.default('active'),
  customerPaysOnlineFees: z.boolean().optional(),
  archivedAt: z.date().nullable().optional(),
  archivedBy: z.string().max(128).nullable().optional(),
  archiveReason: z.string().max(500).nullable().optional(),
});

export const updateWifiZoneSchema = createWifiZoneSchema.partial();

// POINTS OF SALE
export const pointOfSaleStatusEnum = z.enum(['active', 'suspended', 'closed', 'archived']);

export const createPointOfSaleSchema = z.object({
  name: z.string().min(2).max(100),
  zoneId: z.string().min(1, 'L\'identifiant de la zone Wi-Fi est obligatoire'),
  assignedVendorId: z
    .string()
    .nullable()
    .optional()
    .transform((val) => (val && val.trim() !== '' ? val.trim() : null)),
  location: z.object({
    address: z.string().min(1, 'L\'adresse physique est obligatoire').max(200),
    city: z.string().min(1, 'La ville est obligatoire').max(100),
    neighborhood: z.string().max(100).nullable().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
  }),
  status: pointOfSaleStatusEnum.default('active'),
  assignmentHistory: z.array(commercialAssignmentHistoryEntrySchema).optional(),
  archivedAt: z.date().nullable().optional(),
  archivedBy: z.string().max(128).nullable().optional(),
  archiveReason: z.string().max(500).nullable().optional(),
});

export const updatePointOfSaleSchema = createPointOfSaleSchema.partial();

// VENDORS
export const vendorStatusEnum = z.enum(['active', 'suspended', 'inactive', 'archived']);
export const vendorActivationStatusEnum = z.enum(['pending_activation', 'active', 'suspended']);

export const vendorInvitationSchema = z.object({
  token: z.string().min(16),
  expiresAt: z.string(),
  sentAt: z.string(),
  usedAt: z.string().nullable().optional().default(null),
  revokedAt: z.string().nullable().optional().default(null),
});

export const createVendorSchema = z
  .object({
    userId: z.string().nullable().optional().default(null),
    fullName: z.string().min(2, 'Le nom complet doit comporter au moins 2 caractères').max(100).optional(),
    businessName: z.string().min(1).max(100).optional(),
    contactName: z.string().min(1).max(100).optional(),
    phone: z
      .string()
      .min(8, 'Le numéro de téléphone est trop court')
      .max(20)
      .regex(/^\+?[0-9\s-]+$/, 'Format de numéro de téléphone invalide'),
    email: z
      .string({ required_error: "L'adresse email est requise pour envoyer l'invitation" })
      .email('Format email invalide')
      .nullable()
      .optional()
      .or(z.literal(''))
      .transform((val) => (val && val.trim() !== '' ? val.trim() : null)),
    assignedPointOfSaleId: z
      .string()
      .nullable()
      .optional()
      .transform((val) => (val && val.trim() !== '' ? val.trim() : null)),
    pointOfSaleIds: z.array(z.string().trim().min(1)).default([]),
    status: vendorStatusEnum.default('active'),
    activationStatus: vendorActivationStatusEnum.default('pending_activation'),
    assignmentHistory: z.array(commercialAssignmentHistoryEntrySchema).optional(),
    archivedAt: z.date().nullable().optional(),
    archivedBy: z.string().max(128).nullable().optional(),
    archiveReason: z.string().max(500).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    const uniquePosIds = Array.from(new Set((data.pointOfSaleIds || []).filter((id) => id.trim() !== '')));
    if (uniquePosIds.length > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Un vendeur ne peut être affecté qu\'à un seul point de vente à la fois',
        path: ['pointOfSaleIds'],
      });
    }
    if (
      data.assignedPointOfSaleId &&
      uniquePosIds.length === 1 &&
      uniquePosIds[0] !== data.assignedPointOfSaleId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Incohérence entre assignedPointOfSaleId et pointOfSaleIds',
        path: ['assignedPointOfSaleId'],
      });
    }
  })
  .transform((data) => {
    const resolvedFullName =
      (data.fullName && data.fullName.trim()) ||
      (data.contactName && data.contactName.trim()) ||
      (data.businessName && data.businessName.trim()) ||
      'Vendeur Partenaire';

    const uniquePosIds = Array.from(new Set((data.pointOfSaleIds || []).filter((id) => id.trim() !== '')));
    const resolvedPosId =
      data.assignedPointOfSaleId ?? (uniquePosIds.length === 1 ? uniquePosIds[0] : null);

    return {
      ...data,
      fullName: resolvedFullName,
      businessName: data.businessName?.trim() || resolvedFullName,
      contactName: data.contactName?.trim() || resolvedFullName,
      email: data.email ?? null,
      userId: data.userId ?? null,
      assignedPointOfSaleId: resolvedPosId,
      pointOfSaleIds: resolvedPosId ? [resolvedPosId] : [],
      activationStatus: data.activationStatus ?? (data.userId ? 'active' : 'pending_activation'),
    };
  });

export const updateVendorSchema = z
  .object({
    fullName: z.string().min(2).max(100).optional(),
    businessName: z.string().min(1).max(100).optional(),
    contactName: z.string().min(1).max(100).optional(),
    phone: z
      .string()
      .min(8)
      .max(20)
      .regex(/^\+?[0-9\s-]+$/)
      .optional(),
    email: z
      .string()
      .email()
      .nullable()
      .optional()
      .or(z.literal(''))
      .transform((val) => (val && val.trim() !== '' ? val.trim() : null)),
    assignedPointOfSaleId: z
      .string()
      .nullable()
      .optional()
      .transform((val) => (val === undefined ? undefined : val && val.trim() !== '' ? val.trim() : null)),
    pointOfSaleIds: z.array(z.string().trim().min(1)).optional(),
    status: vendorStatusEnum.optional(),
    activationStatus: vendorActivationStatusEnum.optional(),
    invitation: vendorInvitationSchema.nullable().optional(),
    assignmentHistory: z.array(commercialAssignmentHistoryEntrySchema).optional(),
    archivedAt: z.date().nullable().optional(),
    archivedBy: z.string().max(128).nullable().optional(),
    archiveReason: z.string().max(500).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.pointOfSaleIds !== undefined) {
      const uniquePosIds = Array.from(new Set(data.pointOfSaleIds.filter((id) => id.trim() !== '')));
      if (uniquePosIds.length > 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Un vendeur ne peut être affecté qu\'à un seul point de vente à la fois',
          path: ['pointOfSaleIds'],
        });
      }
      if (
        data.assignedPointOfSaleId !== undefined &&
        data.assignedPointOfSaleId !== null &&
        uniquePosIds.length === 1 &&
        uniquePosIds[0] !== data.assignedPointOfSaleId
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Incohérence entre assignedPointOfSaleId et pointOfSaleIds',
          path: ['assignedPointOfSaleId'],
        });
      }
    }
  });

export const acceptVendorInvitationSchema = z.object({
  token: z.string().min(16, "Le jeton d'invitation est invalide"),
});

export const verifyInvitationQuerySchema = z.object({
  token: z.string().min(16, "Le jeton d'invitation est invalide"),
});

export const updateVendorStatusSchema = z.object({
  status: vendorStatusEnum.optional(),
  activationStatus: vendorActivationStatusEnum.optional(),
});
