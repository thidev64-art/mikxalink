import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import {
  isDevAuthBypassAllowed,
  requireAuth,
  requireRole,
  invalidateIdentityCache,
} from '../middlewares/auth';
import { createAuthRouter } from '../routes/auth.routes';
import { errorHandler } from '../middlewares/errorHandler';
import * as clerkConfig from '../config/clerk';
import { InMemoryVendorRepository } from './mocks/in-memory-repositories';

// Mock strict de @clerk/express : n'accepte JAMAIS les jetons `Bearer dev_*`
let mockClerkUserId: string | null = null;
let mockClerkEmail: string | null = null;
let mockClerkClaims: Record<string, unknown> = {};

vi.mock('@clerk/express', () => ({
  clerkMiddleware: () => (_req: any, _res: any, next: any) => next(),
  getAuth: (req: any) => {
    const authHeader = req.headers['authorization'];
    if (!authHeader || authHeader !== 'Bearer valid_clerk_jwt') {
      return null;
    }
    if (!mockClerkUserId) return null;
    return {
      userId: mockClerkUserId,
      sessionId: 'sess_clerk_verified_06_02',
      sessionClaims: {
        email: mockClerkEmail,
        ...mockClerkClaims,
      },
    };
  },
  createClerkClient: () => ({
    users: {
      updateUserMetadata: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockImplementation((userId: string) =>
        Promise.resolve({
          id: userId,
          primaryEmailAddressId: 'email_primary_06_02',
          emailAddresses: [
            {
              id: 'email_primary_06_02',
              emailAddress: mockClerkEmail,
              verification: {
                status: mockClerkClaims.email_verified === false ? 'unverified' : 'verified',
              },
            },
          ],
        })
      ),
    },
  }),
}));

describe('MISSION 06.02 — Correctif P0 : suppression du contournement Bearer dev_ en staging et production', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAppEnv = process.env.APP_ENV;
  const originalAllowLocalBypass = process.env.ALLOW_LOCAL_DEV_AUTH_BYPASS;

  let app: Express;
  let vendorRepo: InMemoryVendorRepository;
  let isClerkSpy: ReturnType<typeof vi.spyOn>;

  const setEnv = (opts: {
    nodeEnv?: string;
    appEnv?: string;
    allowLocalBypass?: string;
  }) => {
    if (opts.nodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = opts.nodeEnv;
    }
    if (opts.appEnv === undefined) {
      delete process.env.APP_ENV;
    } else {
      process.env.APP_ENV = opts.appEnv;
    }
    if (opts.allowLocalBypass === undefined) {
      delete process.env.ALLOW_LOCAL_DEV_AUTH_BYPASS;
    } else {
      process.env.ALLOW_LOCAL_DEV_AUTH_BYPASS = opts.allowLocalBypass;
    }
  };

  beforeEach(() => {
    invalidateIdentityCache();
    mockClerkUserId = null;
    mockClerkEmail = null;
    mockClerkClaims = {};

    isClerkSpy = vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);
    vendorRepo = new InMemoryVendorRepository();

    app = express();
    app.use(express.json());
    app.use('/api/v1/auth', createAuthRouter(vendorRepo));

    app.get(
      '/api/v1/test/super-admin-only',
      requireAuth(vendorRepo),
      requireRole(['super_admin']),
      (req, res) => {
        res.status(200).json({
          success: true,
          userId: req.authenticatedUser?.userId,
          role: req.authenticatedUser?.role,
          email: req.authenticatedUser?.email,
        });
      }
    );

    app.get(
      '/api/v1/test/admin-only',
      requireAuth(vendorRepo),
      requireRole(['super_admin', 'admin']),
      (req, res) => {
        res.status(200).json({
          success: true,
          userId: req.authenticatedUser?.userId,
          role: req.authenticatedUser?.role,
        });
      }
    );

    app.use(errorHandler);
  });

  afterEach(() => {
    isClerkSpy.mockRestore();
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    if (originalAppEnv === undefined) {
      delete process.env.APP_ENV;
    } else {
      process.env.APP_ENV = originalAppEnv;
    }
    if (originalAllowLocalBypass === undefined) {
      delete process.env.ALLOW_LOCAL_DEV_AUTH_BYPASS;
    } else {
      process.env.ALLOW_LOCAL_DEV_AUTH_BYPASS = originalAllowLocalBypass;
    }
  });

  describe('1. Matrice stricte isDevAuthBypassAllowed()', () => {
    it('refuse toujours le contournement en staging (Fly.io : NODE_ENV=production, APP_ENV=staging)', () => {
      setEnv({ nodeEnv: 'production', appEnv: 'staging' });
      expect(isDevAuthBypassAllowed()).toBe(false);

      setEnv({ nodeEnv: 'production', appEnv: 'staging', allowLocalBypass: 'true' });
      expect(isDevAuthBypassAllowed()).toBe(false);
    });

    it('refuse toujours le contournement lorsque APP_ENV=staging ou NODE_ENV=staging, même en mode dev/test', () => {
      setEnv({ nodeEnv: 'development', appEnv: 'staging', allowLocalBypass: 'true' });
      expect(isDevAuthBypassAllowed()).toBe(false);

      setEnv({ nodeEnv: 'test', appEnv: 'staging' });
      expect(isDevAuthBypassAllowed()).toBe(false);

      setEnv({ nodeEnv: 'staging', allowLocalBypass: 'true' });
      expect(isDevAuthBypassAllowed()).toBe(false);
    });

    it('refuse toujours le contournement en production (avec ou sans APP_ENV, même avec opt-in)', () => {
      setEnv({ nodeEnv: 'production', appEnv: 'production' });
      expect(isDevAuthBypassAllowed()).toBe(false);

      setEnv({ nodeEnv: 'production', appEnv: 'production', allowLocalBypass: 'true' });
      expect(isDevAuthBypassAllowed()).toBe(false);

      setEnv({ nodeEnv: 'production', allowLocalBypass: 'true' });
      expect(isDevAuthBypassAllowed()).toBe(false);

      setEnv({ nodeEnv: 'test', appEnv: 'production' });
      expect(isDevAuthBypassAllowed()).toBe(false);
    });

    it('refuse par défaut le contournement en développement local sans opt-in explicite', () => {
      setEnv({ nodeEnv: 'development' });
      expect(isDevAuthBypassAllowed()).toBe(false);

      setEnv({ nodeEnv: 'development', appEnv: 'development', allowLocalBypass: 'false' });
      expect(isDevAuthBypassAllowed()).toBe(false);
    });

    it('autorise le contournement uniquement en tests automatisés ou en dev local avec opt-in explicite', () => {
      setEnv({ nodeEnv: 'test' });
      expect(isDevAuthBypassAllowed()).toBe(true);

      setEnv({ nodeEnv: 'test', appEnv: 'test' });
      expect(isDevAuthBypassAllowed()).toBe(true);

      setEnv({ nodeEnv: 'development', allowLocalBypass: 'true' });
      expect(isDevAuthBypassAllowed()).toBe(true);
    });
  });

  describe('2. Rejet HTTP 401 des jetons Bearer dev_* en environnement Staging', () => {
    it.each([
      'Bearer dev_super_admin',
      'Bearer dev_super_admin:thidev64@gmail.com',
      'Bearer dev_admin',
      'Bearer dev_vendor',
      'Bearer dev_client',
    ])('rejette %s avec HTTP 401 sur staging (NODE_ENV=production, APP_ENV=staging)', async (token) => {
      setEnv({ nodeEnv: 'production', appEnv: 'staging', allowLocalBypass: 'true' });

      const meRes = await request(app).get('/api/v1/auth/me').set('Authorization', token);
      expect(meRes.status).toBe(401);
      expect(meRes.body.success).toBe(false);
      expect(meRes.body.error.code).toBe('UNAUTHORIZED');

      const superRes = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', token);
      expect(superRes.status).toBe(401);
      expect(superRes.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejette également ?auth_token=dev_super_admin en query string sur staging (HTTP 401)', async () => {
      setEnv({ nodeEnv: 'production', appEnv: 'staging' });

      const res = await request(app).get('/api/v1/test/super-admin-only?auth_token=dev_super_admin');
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('3. Rejet HTTP 401 des jetons Bearer dev_* en environnement Production', () => {
    it('rejette Bearer dev_super_admin avec HTTP 401 lorsque APP_ENV=production', async () => {
      setEnv({ nodeEnv: 'production', appEnv: 'production', allowLocalBypass: 'true' });

      const res = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', 'Bearer dev_super_admin');

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejette Bearer dev_super_admin avec HTTP 401 lorsque NODE_ENV=production sans APP_ENV', async () => {
      setEnv({ nodeEnv: 'production' });

      const res = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', 'Bearer dev_super_admin');

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejette ?auth_token=dev_super_admin en production (HTTP 401)', async () => {
      setEnv({ nodeEnv: 'production', appEnv: 'production' });

      const res = await request(app).get('/api/v1/test/super-admin-only?auth_token=dev_super_admin');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });
  });

  describe('4. Préservation complète des véritables comptes Clerk & RBAC en staging et production', () => {
    it.each([
      { label: 'staging', nodeEnv: 'production', appEnv: 'staging' },
      { label: 'production', nodeEnv: 'production', appEnv: 'production' },
    ])(
      'autorise le véritable compte Super Admin Clerk (thidev64@gmail.com vérifié) en $label',
      async ({ nodeEnv, appEnv }) => {
        setEnv({ nodeEnv, appEnv });
        mockClerkUserId = 'user_clerk_real_superadmin';
        mockClerkEmail = 'thidev64@gmail.com';
        mockClerkClaims = { email_verified: true };

        const meRes = await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', 'Bearer valid_clerk_jwt');

        expect(meRes.status).toBe(200);
        expect(meRes.body.success).toBe(true);
        expect(meRes.body.data.role).toBe('super_admin');
        expect(meRes.body.data.isSuperAdmin).toBe(true);
        expect(meRes.body.data.email).toBe('thidev64@gmail.com');

        const superRes = await request(app)
          .get('/api/v1/test/super-admin-only')
          .set('Authorization', 'Bearer valid_clerk_jwt');

        expect(superRes.status).toBe(200);
        expect(superRes.body.role).toBe('super_admin');
      }
    );

    it('préserve le cloisonnement RBAC pour l’Admin Opérateur (passbay42@gmail.com) en staging et production', async () => {
      setEnv({ nodeEnv: 'production', appEnv: 'staging' });
      mockClerkUserId = 'user_clerk_real_admin';
      mockClerkEmail = 'passbay42@gmail.com';
      mockClerkClaims = { email_verified: true };

      const adminRes = await request(app)
        .get('/api/v1/test/admin-only')
        .set('Authorization', 'Bearer valid_clerk_jwt');
      expect(adminRes.status).toBe(200);
      expect(adminRes.body.role).toBe('admin');

      const superRes = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', 'Bearer valid_clerk_jwt');
      expect(superRes.status).toBe(403);
      expect(superRes.body.error.code).toBe('FORBIDDEN');
    });

    it('refuse le rôle super_admin si l’e-mail du compte Clerk n’est pas vérifié', async () => {
      setEnv({ nodeEnv: 'production', appEnv: 'production' });
      mockClerkUserId = 'user_clerk_unverified_sa';
      mockClerkEmail = 'thidev64@gmail.com';
      mockClerkClaims = { email_verified: false };

      const superRes = await request(app)
        .get('/api/v1/test/super-admin-only')
        .set('Authorization', 'Bearer valid_clerk_jwt');

      expect(superRes.status).toBe(403);
      expect(superRes.body.error.code).toBe('FORBIDDEN');
    });
  });
});
