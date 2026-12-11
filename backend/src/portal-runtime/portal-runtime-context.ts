import { env } from '../config/env';
import { PublicCatalogService } from '../services/public-catalog.service';
import { IRouterRepository } from '../repositories/interfaces/repository.interfaces';
import { PortalRuntimeContext } from './portal-runtime-injector';

/**
 * Construit le contexte des composants Mikxalink d'un routeur : URLs publiques et forfaits en vente.
 * Les forfaits viennent du catalogue public (cache mémoire 60 s) : aucune lecture Firestore par visiteur,
 * seulement au moment de la publication.
 */
export function createPortalRuntimeContextResolver(deps: {
  catalogService: Pick<PublicCatalogService, 'listPublicPlans'>;
  routerRepo: Pick<IRouterRepository, 'findById'>;
  apiBaseUrl?: string | null;
  appBaseUrl?: string | null;
}): (routerId: string) => Promise<PortalRuntimeContext | null> {
  const apiBase = resolveApiBase(deps.apiBaseUrl ?? env.PUBLIC_API_BASE_URL ?? null);
  const appBase = normalizeHttpsBase(deps.appBaseUrl ?? env.PUBLIC_APP_URL ?? null);

  return async (routerId: string) => {
    const router = await deps.routerRepo.findById(routerId);
    if (!router) {
      return null;
    }
    const plans = await deps.catalogService.listPublicPlans({ routerId }).catch(() => []);
    return {
      apiBase,
      appBase,
      routerId,
      zoneId: router.zoneIds && router.zoneIds.length > 0 ? router.zoneIds[0] : null,
      plans: plans.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description ?? null,
        priceAmountXOF: p.priceAmountXOF,
        durationMinutes: p.durationMinutes,
        rateLimit: p.rateLimit ?? null,
      })),
    };
  };
}

function normalizeHttpsBase(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s"'<>]+$/i.test(trimmed) ? trimmed : null;
}

function resolveApiBase(raw: string | null): string | null {
  const base = normalizeHttpsBase(raw);
  if (!base) return null;
  const prefix = env.API_PREFIX.replace(/\/+$/, '');
  return base.endsWith(prefix) ? base : `${base}${prefix}`;
}
