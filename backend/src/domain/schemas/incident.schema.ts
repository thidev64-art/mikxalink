import { z } from 'zod';

export const incidentCategoryEnum = z.enum([
  'discrepancy',
  'network',
  'mikrotik',
  'vpn',
  'security',
  'sync',
]);

export const incidentSeverityEnum = z.enum(['low', 'medium', 'high', 'critical']);

export const incidentStatusEnum = z.enum(['open', 'investigating', 'resolved', 'closed']);

export const createIncidentInputSchema = z.object({
  title: z.string().trim().min(3, 'Le titre de l\'incident doit comporter au moins 3 caractères').max(150),
  description: z.string().trim().min(5, 'La description doit comporter au moins 5 caractères').max(2000),
  category: incidentCategoryEnum,
  severity: incidentSeverityEnum.default('medium'),
  source: z.string().trim().min(1).default('manual'),
});

export const assignIncidentInputSchema = z.object({
  assignedTo: z.string().trim().min(1, 'L\'identifiant ou nom du responsable est obligatoire'),
});

export const updateIncidentStatusInputSchema = z.object({
  status: incidentStatusEnum,
  resolutionNotes: z.string().trim().max(2000).optional(),
});

export const closeIncidentInputSchema = z.object({
  resolutionNotes: z.string().trim().min(3, 'Une note de clôture est requise').max(2000),
});

export const listIncidentsQuerySchema = z.object({
  status: incidentStatusEnum.optional(),
  category: incidentCategoryEnum.optional(),
  severity: incidentSeverityEnum.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

