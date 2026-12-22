import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import express, { Request, Response } from 'express';
import request from 'supertest';

// Clerk simulé : le jeton « Bearer user:<email> » représente un compte à l'e-mail vérifié, sans rôle Clerk
vi.mock('@clerk/express', () => ({
  clerkMiddleware: vi.fn(() => (_req: any, _res: any, next: any) => next()),
  getAuth: vi.fn((req: any) => {
    const h = String(req.headers['authorization'] || '');
    const m = h.match(/^Bearer user:(.+)$/);
    if (!m) return { userId: null, sessionId: null, sessionClaims: null };
    return {
      userId: `usr_${m[1].replace(/[^a-z0-9]/gi, '_')}`,
      sessionId: 'sess_1',
      sessionClaims: { email: m[1], email_verified: true },
    };
  }),
}));

import { requireAuth } from '../middlewares/auth';
import { errorHandler } from '../middlewares/errorHandler';
import * as clerkConfig from '../config/clerk';
import { env } from '../config/env';
import {
  InMemoryStaffRoleRepository,
  StaffRoleService,
  setStaffRoleRepository,
} from '../services/staff-role.service';
import { ExecutionContext } from '../services/interfaces/context.interface';
import { InMemoryAuditLogRepository, InMemoryVendorRepository } from './mocks/in-memory-repositories';

const FOUNDER = 'fondateur@example.com';
const superCtx = (email = FOUNDER): ExecutionContext => ({ actorId: 'usr_super', actorRole: 'super_admin', actorEmail: email });
const adminCtx: ExecutionContext = { actorId: 'usr_admin', actorRole: 'admin', actorEmail: 'ops@example.com' };

describe('Équipe d’administration : nommer des admins (super admin uniquement)', () => {
  const previousSupers = env.SUPER_ADMIN_EMAILS;
  const previousAdmins = env.ADMIN_EMAILS;
  let repo: InMemoryStaffRoleRepository;
  let audit: InMemoryAuditLogRepository;
  let service: StaffRoleService;
  const changed: string[] = [];

  beforeEach(() => {
    (env as any).SUPER_ADMIN_EMAILS = FOUNDER;
    (env as any).ADMIN_EMAILS = '';
    repo = new InMemoryStaffRoleRepository();
    audit = new InMemoryAuditLogRepository();
    changed.length = 0;
    service = new StaffRoleService(repo, audit, async (e) => {
      changed.push(e);
    });
    setStaffRoleRepository(repo);
  });

  afterAll(() => {
    (env as any).SUPER_ADMIN_EMAILS = previousSupers;
    (env as any).ADMIN_EMAILS = previousAdmins;
    setStaffRoleRepository(null);
  });

  it('un super admin nomme un admin opérationnel puis un super admin, avec une trace d’audit', async () => {
    const a = await service.grant({ email: '  Ops@Example.com ', role: 'admin' }, superCtx());
    expect(a).toMatchObject({ email: 'ops@example.com', role: 'admin', locked: false });
    await service.grant({ email: 'chef@example.com', role: 'super_admin' }, superCtx());

    const list = await service.list(superCtx());
    expect(list.map((m) => [m.email, m.role, m.locked])).toEqual([
      [FOUNDER, 'super_admin', true],
      ['chef@example.com', 'super_admin', false],
      ['ops@example.com', 'admin', false],
    ]);
    const logs = await audit.findRecent(10);
    expect(logs.map((l) => l.action).sort()).toEqual(['staff_role.grant', 'staff_role.grant']);
    expect(changed).toEqual(['ops@example.com', 'chef@example.com']);
  });

  it('un admin opérationnel ne peut ni voir ni nommer ni retirer', async () => {
    await expect(service.list(adminCtx)).rejects.toThrow(/super admin/);
    await expect(service.grant({ email: 'x@example.com', role: 'admin' }, adminCtx)).rejects.toThrow(/super admin/);
    await expect(service.revoke('x@example.com', adminCtx)).rejects.toThrow(/super admin/);
  });

  it('les comptes fondateurs et son propre compte sont protégés', async () => {
    await expect(service.grant({ email: FOUNDER, role: 'admin' }, superCtx('autre@example.com'))).rejects.toThrow(
      /fondateur/
    );
    await expect(service.revoke(FOUNDER, superCtx('autre@example.com'))).rejects.toThrow(/fondateur/);
    await expect(
      service.grant({ email: 'moi@example.com', role: 'admin' }, superCtx('moi@example.com'))
    ).rejects.toThrow(/propre rôle/);
  });

  it('refuse une adresse invalide ou un rôle inconnu', async () => {
    await expect(service.grant({ email: 'pas-un-email', role: 'admin' }, superCtx())).rejects.toThrow();
    await expect(service.grant({ email: 'a@example.com', role: 'vendor' }, superCtx())).rejects.toThrow();
  });

  it('le contrôle d’accès applique le rôle nommé, et le retrait coupe l’accès tout de suite', async () => {
    const isClerkSpy = vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);
    try {
      const app = express();
      app.get('/whoami', requireAuth(new InMemoryVendorRepository()), (req: Request, res: Response) => {
        res.json({ role: req.authenticatedUser?.role });
      });
      app.use(errorHandler);
      const as = (email: string) => request(app).get('/whoami').set('Authorization', `Bearer user:${email}`);

      expect((await as('ops@example.com')).body.role).toBe('client');
      await service.grant({ email: 'ops@example.com', role: 'admin' }, superCtx());
      expect((await as('ops@example.com')).body.role).toBe('admin');
      await service.grant({ email: 'ops@example.com', role: 'super_admin' }, superCtx());
      expect((await as('ops@example.com')).body.role).toBe('super_admin');
      await service.revoke('ops@example.com', superCtx());
      expect((await as('ops@example.com')).body.role).toBe('client');
      // Le fondateur reste super admin par la configuration
      expect((await as(FOUNDER)).body.role).toBe('super_admin');
    } finally {
      isClerkSpy.mockRestore();
    }
  });
});
