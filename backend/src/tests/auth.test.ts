import { describe, it, expect, vi } from 'vitest';
import express, { Request, Response } from 'express';
import request from 'supertest';
import { requireAuth, requireRole, AuthenticatedUser } from '../middlewares/auth';
import { errorHandler } from '../middlewares/errorHandler';
import * as clerkConfig from '../config/clerk';

describe('Authentication & Authorization Middlewares (Clerk & RBAC)', () => {
  describe('Clerk non configuré (comportement strict)', () => {
    const appWithoutClerk = express();
    appWithoutClerk.use(express.json());

    appWithoutClerk.get('/api/v1/protected', requireAuth(), (req: Request, res: Response) => {
      res.status(200).json({ success: true, user: req.authenticatedUser });
    });

    appWithoutClerk.use(errorHandler);

    it('doit refuser l\'accès avec un statut 503 explicite lorsque Clerk n\'est pas configuré', async () => {
      const isClerkSpy = vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(false);
      try {
        const response = await request(appWithoutClerk).get('/api/v1/protected');

        expect(response.status).toBe(503);
        expect(response.body).toEqual({
          success: false,
          error: expect.objectContaining({
            code: 'SERVICE_UNAVAILABLE',
            message: expect.stringContaining('Service d\'authentification non configuré'),
          }),
        });
        // Vérifier l'absence de fuite d'informations sensibles
        expect(JSON.stringify(response.body)).not.toContain('sk_');
        expect(JSON.stringify(response.body)).not.toContain('pk_');
        expect(JSON.stringify(response.body)).not.toContain('private_key');
      } finally {
        isClerkSpy.mockRestore();
      }
    });

    it('doit refuser l\'accès avec un statut 401 Unauthorized sans jeton lorsque Clerk est configuré', async () => {
      const isClerkSpy = vi.spyOn(clerkConfig, 'isClerkConfigured').mockReturnValue(true);
      try {
        const response = await request(appWithoutClerk).get('/api/v1/protected');
        expect(response.status).toBe(401);
        expect(response.body.success).toBe(false);
        expect(response.body.error.code).toBe('UNAUTHORIZED');
      } finally {
        isClerkSpy.mockRestore();
      }
    });
  });

  describe('Contrôle d\'accès par rôle (RBAC - requireRole)', () => {
    const rbacApp = express();
    rbacApp.use(express.json());

    // Middleware de simulation d'utilisateur authentifié pour tester le contrôle RBAC
    const mockAuthAs = (user: AuthenticatedUser) => {
      return (req: Request, _res: Response, next: () => void) => {
        req.authenticatedUser = user;
        next();
      };
    };

    // Route réservée au Super Admin
    rbacApp.get(
      '/api/v1/admin/routers',
      mockAuthAs({
        userId: 'user_admin_123',
        sessionId: 'sess_123',
        role: 'super_admin',
        claims: { role: 'super_admin' },
      }),
      requireRole(['super_admin']),
      (_req: Request, res: Response) => {
        res.status(200).json({ success: true, message: 'Bienvenue Super Admin' });
      }
    );

    // Route réservée aux vendeurs
    rbacApp.get(
      '/api/v1/vendor/batches',
      mockAuthAs({
        userId: 'user_vendor_456',
        sessionId: 'sess_456',
        role: 'vendor',
        claims: { role: 'vendor' },
      }),
      requireRole(['vendor']),
      (_req: Request, res: Response) => {
        res.status(200).json({ success: true, message: 'Stock vendeur disponible' });
      }
    );

    // Route Super Admin testée avec un utilisateur Vendeur (tentative d'accès interdit)
    rbacApp.get(
      '/api/v1/admin/forbidden-for-vendor',
      mockAuthAs({
        userId: 'user_vendor_456',
        sessionId: 'sess_456',
        role: 'vendor',
        claims: { role: 'vendor' },
      }),
      requireRole(['super_admin']),
      (_req: Request, res: Response) => {
        res.status(200).json({ success: true });
      }
    );

    // Route sans authentification préalable (erreur 401)
    rbacApp.get('/api/v1/unauthenticated-route', requireRole(['super_admin']), (_req: Request, res: Response) => {
      res.status(200).json({ success: true });
    });

    rbacApp.use(errorHandler);

    it('doit autoriser l\'accès Super Admin sur une route protégée admin (200 OK)', async () => {
      const response = await request(rbacApp).get('/api/v1/admin/routers');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.message).toBe('Bienvenue Super Admin');
    });

    it('doit autoriser l\'accès Vendeur sur une route réservée vendeur (200 OK)', async () => {
      const response = await request(rbacApp).get('/api/v1/vendor/batches');
      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });

    it('doit interdire l\'accès avec un statut 403 Forbidden lorsqu\'un vendeur tente d\'accéder à une route Super Admin', async () => {
      const response = await request(rbacApp).get('/api/v1/admin/forbidden-for-vendor');
      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        success: false,
        error: expect.objectContaining({
          code: 'FORBIDDEN',
          message: expect.stringContaining('Accès interdit : rôle requis (super_admin), rôle actuel (vendor)'),
        }),
      });
    });

    it('doit rejeter avec un statut 401 Unauthorized si requireRole est invoqué sans utilisateur authentifié', async () => {
      const response = await request(rbacApp).get('/api/v1/unauthenticated-route');
      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        success: false,
        error: expect.objectContaining({
          code: 'UNAUTHORIZED',
          message: 'Authentification requise',
        }),
      });
    });
  });
});
