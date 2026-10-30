import { z } from 'zod';

/**
 * Schéma de validation pour les paramètres d'URL contenant un identifiant entité (:id)
 */
export const idParamSchema = z.object({
  id: z.string().min(1, 'L\'identifiant est obligatoire'),
});

export type IdParamInput = z.infer<typeof idParamSchema>;

