import {
  FirestoreAuditLogRepository,
  FirestorePlanRepository,
  FirestoreRouterOnboardingSessionRepository,
  FirestoreRouterRepository,
  FirestoreUniqueLockRepository,
  FirestoreWifiZoneRepository,
} from '../repositories/firestore';
import {
  getDefaultMikrotikClientFactory,
  getDefaultVpsProvisioningClient,
} from '../network/mikrotik';
import { RouterOnboardingService } from './router-onboarding.service';

let singletonService: RouterOnboardingService | null = null;

/**
 * Instance singleton par défaut de l'orchestrateur d'onboarding Mikxalink.
 * Réutilise la fabrique MikroTik et le client de contrôle mTLS existants.
 */
export function getDefaultRouterOnboardingService(): RouterOnboardingService {
  if (!singletonService) {
    singletonService = new RouterOnboardingService(
      new FirestoreRouterRepository(),
      new FirestoreRouterOnboardingSessionRepository(),
      new FirestoreAuditLogRepository(),
      getDefaultVpsProvisioningClient(),
      getDefaultMikrotikClientFactory(),
      new FirestoreUniqueLockRepository(),
      new FirestoreWifiZoneRepository(),
      new FirestorePlanRepository()
    );
  }
  return singletonService;
}
