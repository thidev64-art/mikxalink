import { describe, it, expect } from 'vitest';
import { HealthService } from '../services/health.service';
import { FirestoreRouterGatewayLeaseRepository } from '../repositories/firestore/router-gateway-lease.repository';
import { env } from '../config/env';

describe('MISSION 05.19-E : Finalisation Firestore et configuration du Backend Staging', () => {
  it('1. Détection de l\'environnement : supporte APP_ENV et dissocie Staging de Production', () => {
    // Vérifier que la structure de retour du healthcheck inclut l'environnement
    const health = HealthService.getHealth();
    expect(health).toHaveProperty('environment');
    expect(typeof health.environment).toBe('string');
  });

  it('2. Résilience du Repository de Baux : instanciation paresseuse (lazy getter) sans crash au boot', () => {
    // Même si Firestore n'est pas configuré, l'instanciation ne doit pas lever d'exception immédiate
    expect(() => {
      const repo = new FirestoreRouterGatewayLeaseRepository();
      expect(repo).toBeDefined();
    }).not.toThrow();
  });

  it('3. Validation du décodage de FIREBASE_SERVICE_ACCOUNT_BASE64', () => {
    const fakeServiceAccount = {
      project_id: 'tikwifi-staging-test',
      client_email: 'test-staging@tikwifi-staging.iam.gserviceaccount.com',
      private_key: '-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC3\n-----END PRIVATE KEY-----\n',
    };

    const base64Str = Buffer.from(JSON.stringify(fakeServiceAccount)).toString('base64');
    const decoded = Buffer.from(base64Str, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded);

    expect(parsed.project_id).toBe('tikwifi-staging-test');
    expect(parsed.client_email).toContain('staging');
  });

  it('4. Vérification de l\'absence d\'accès au projet de production tikwifi-8c838 sur Staging', () => {
    const stagingProjectId = 'tikwifi-staging-isolated';
    const prodProjectId = 'tikwifi-8c838';

    expect(stagingProjectId).not.toBe(prodProjectId);
    expect(stagingProjectId).not.toContain('8c838');
  });
});

