import { z } from 'zod';

// ROUTERS
export const routerStatusEnum = z.enum(['online', 'offline', 'unreachable', 'maintenance']);
export const routerOSVersionEnum = z.enum(['v6', 'v7']);

export const createRouterSchema = z.object({
  name: z.string().min(2).max(100),
  ipAddress: z
    .string()
    .min(1, 'L\'adresse IP ou hôte est obligatoire')
    .max(255),
  apiPort: z
    .number()
    .int('Le port API doit être un entier')
    .min(1)
    .max(65535)
    .default(8728),
  rosVersion: routerOSVersionEnum.default('v7'),
  zoneIds: z.array(z.string()).default([]),
  credentialsEncrypted: z.string().min(1, 'Les identifiants chiffrés sont obligatoires'),
  macAddress: z.string().max(32).nullable().optional(),
  model: z.string().max(64).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const updateRouterSchema = createRouterSchema.partial();

// WIFI ZONES
export const wifiZoneStatusEnum = z.enum(['active', 'inactive']);

export const createWifiZoneSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(500).nullable().optional(),
  routerIds: z.array(z.string()).default([]),
  status: wifiZoneStatusEnum.default('active'),
});

export const updateWifiZoneSchema = createWifiZoneSchema.partial();

// POINTS OF SALE
export const pointOfSaleStatusEnum = z.enum(['active', 'suspended', 'closed']);

export const createPointOfSaleSchema = z.object({
  name: z.string().min(2).max(100),
  zoneId: z.string().min(1, 'L\'identifiant de la zone Wi-Fi est obligatoire'),
  assignedVendorId: z.string().nullable().optional(),
  location: z.object({
    address: z.string().min(1, 'L\'adresse physique est obligatoire').max(200),
    city: z.string().min(1, 'La ville est obligatoire').max(100),
    neighborhood: z.string().max(100).nullable().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    notes: z.string().max(500).nullable().optional(),
  }),
  status: pointOfSaleStatusEnum.default('active'),
});

export const updatePointOfSaleSchema = createPointOfSaleSchema.partial();

// VENDORS
export const vendorStatusEnum = z.enum(['active', 'suspended', 'inactive']);

export const createVendorSchema = z.object({
  userId: z.string().min(1, 'L\'identifiant Clerk est obligatoire'),
  fullName: z.string().min(2).max(100),
  phone: z
    .string()
    .min(8, 'Le numéro de téléphone est trop court')
    .max(20)
    .regex(/^\+?[0-9\s-]+$/, 'Format de numéro de téléphone invalide'),
  email: z.string().email('Format email invalide').nullable().optional(),
  pointOfSaleIds: z.array(z.string()).default([]),
  status: vendorStatusEnum.default('active'),
});

export const updateVendorSchema = createVendorSchema.partial();
