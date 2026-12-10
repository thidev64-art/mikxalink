import { z } from 'zod';

export const startRouterOnboardingInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Le nom du routeur doit comporter au moins 2 caractères')
      .max(100, 'Le nom du routeur ne peut pas dépasser 100 caractères'),
    zoneIds: z.array(z.string().trim().min(1)).default([]),
    rosVersion: z.enum(['auto', 'v6', 'v7']).optional().default('auto'),
    model: z.string().trim().max(64).nullable().optional().default(null),
    notes: z.string().trim().max(500).nullable().optional().default(null),
  })
  .strict();

export const routerBootstrapTokenParamSchema = z.object({
  token: z
    .string()
    .trim()
    .min(24, 'Jeton d’enrôlement invalide')
    .max(128, 'Jeton d’enrôlement invalide')
    .regex(/^[A-Za-z0-9_-]+$/, 'Format de jeton d’enrôlement invalide'),
});

export const routerOnboardingScriptQuerySchema = z.object({
  rosVersion: z.enum(['auto', 'v6', 'v7']).optional(),
});

export type StartRouterOnboardingInput = z.input<typeof startRouterOnboardingInputSchema>;
export type StartRouterOnboardingValidated = z.output<typeof startRouterOnboardingInputSchema>;
