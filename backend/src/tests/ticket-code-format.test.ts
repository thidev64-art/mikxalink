import { describe, it, expect, beforeEach } from 'vitest';
import {
  generateTicketCode,
  TICKET_CODE_CHARSET_VALUES,
} from '../domain/utils/id-generator';
import type { TicketCodeCharset, PlanEntity, RouterEntity, WifiZoneEntity } from '../domain/types';
import {
  createTicketBatchSchema,
  generateTicketsSchema,
} from '../domain/schemas/batch.schema';
import { routerOnlineTicketConfigSchema } from '../domain/schemas/infrastructure.schema';
import { BatchService } from '../services/batch.service';
import { TicketService } from '../services/ticket.service';
import { RouterService } from '../services/router.service';
import { OrderFulfillmentService } from '../services/order-fulfillment.service';
import {
  InMemoryPlanRepository,
  InMemoryRouterRepository,
  InMemoryWifiZoneRepository,
  InMemoryTicketBatchRepository,
  InMemoryBatchAssignmentRepository,
  InMemoryPointOfSaleRepository,
  InMemoryVendorRepository,
  InMemoryCommissionRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTicketRepository,
  InMemorySaleRepository,
  InMemoryOrderRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { InMemoryMikrotikClientFactory } from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';

const MASTER_KEY_HEX =
  'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

const ADMIN_CONTEXT = {
  actorId: 'admin_test_format',
  actorRole: 'admin' as const,
  ipAddress: '127.0.0.1',
  userAgent: 'Vitest',
};

describe('Contrôle complet du format des codes tickets (longueur & 7 combinaisons de caractères)', () => {
  describe('1. generateTicketCode() — toutes les combinaisons & longueurs', () => {
    const cases: Array<{
      charset: TicketCodeCharset;
      allowedPattern: RegExp;
      requiredPatterns: RegExp[];
    }> = [
      {
        charset: 'digits',
        allowedPattern: /^[0-9]+$/,
        requiredPatterns: [/[0-9]/],
      },
      {
        charset: 'lowercase',
        allowedPattern: /^[abcdefghjkmnpqrstuvwxyz]+$/,
        requiredPatterns: [/[a-z]/],
      },
      {
        charset: 'uppercase',
        allowedPattern: /^[ABCDEFGHJKLMNPQRSTUVWXYZ]+$/,
        requiredPatterns: [/[A-Z]/],
      },
      {
        charset: 'letters_mixed',
        allowedPattern: /^[abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ]+$/,
        requiredPatterns: [/[a-z]/, /[A-Z]/],
      },
      {
        charset: 'alphanumeric_lower',
        allowedPattern: /^[23456789abcdefghjkmnpqrstuvwxyz]+$/,
        requiredPatterns: [/[2-9]/, /[a-z]/],
      },
      {
        charset: 'alphanumeric_upper',
        allowedPattern: /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]+$/,
        requiredPatterns: [/[2-9]/, /[A-Z]/],
      },
      {
        charset: 'alphanumeric_mixed',
        allowedPattern: /^[23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ]+$/,
        requiredPatterns: [/[2-9]/, /[a-z]/, /[A-Z]/],
      },
    ];

    it('couvre exactement les 7 combinaisons attendues', () => {
      expect(TICKET_CODE_CHARSET_VALUES).toHaveLength(7);
      expect(cases.map((c) => c.charset)).toEqual(TICKET_CODE_CHARSET_VALUES);
    });

    for (const testCase of cases) {
      it(`génère des codes conformes pour "${testCase.charset}" (longueurs 4, 8, 12, 16)`, () => {
        for (const length of [4, 8, 12, 16]) {
          for (let i = 0; i < 30; i++) {
            const code = generateTicketCode(length, '', testCase.charset);
            expect(code).toHaveLength(length);
            expect(code).toMatch(testCase.allowedPattern);
            for (const req of testCase.requiredPatterns) {
              expect(code).toMatch(req);
            }
          }
        }
      });
    }

    it('préserve la casse exacte du préfixe (minuscules, majuscules ou mixte)', () => {
      const lowerPrefixed = generateTicketCode(6, 'wifi-', 'digits');
      expect(lowerPrefixed.startsWith('wifi-')).toBe(true);
      expect(lowerPrefixed.slice(5)).toMatch(/^[0-9]{6}$/);

      const mixedPrefixed = generateTicketCode(5, 'Tik-', 'lowercase');
      expect(mixedPrefixed.startsWith('Tik-')).toBe(true);
      expect(mixedPrefixed.slice(4)).toMatch(/^[a-z]{5}$/);
    });
  });

  describe('2. Validation Zod des schémas (lots physiques & tickets en ligne)', () => {
    it('accepte toutes les combinaisons codeCharset et les longueurs jusqu’à 16 sur createTicketBatchSchema', () => {
      for (const charset of TICKET_CODE_CHARSET_VALUES) {
        const parsed = createTicketBatchSchema.parse({
          planId: 'plan_1',
          pointOfSaleId: 'pos_1',
          quantity: 10,
          codeLength: 14,
          codeCharset: charset,
          ticketPrefix: 'lot-',
          commissionRule: {
            ruleType: 'percentage',
            ruleValue: 10,
            expectedCommissionAmountXOF: 200,
            triggerEvent: 'on_settlement',
            description: 'Commission test 10%',
          },
        });
        expect(parsed.codeCharset).toBe(charset);
        expect(parsed.codeLength).toBe(14);
        expect(parsed.ticketPrefix).toBe('lot-');
      }
    });

    it('rejette un codeCharset inconnu sur createTicketBatchSchema, generateTicketsSchema et routerOnlineTicketConfigSchema', () => {
      expect(() =>
        createTicketBatchSchema.parse({
          planId: 'plan_1',
          quantity: 10,
          codeCharset: 'emoji_only',
        })
      ).toThrow();

      expect(() =>
        generateTicketsSchema.parse({
          codeCharset: 'symbols',
        })
      ).toThrow();

      expect(() =>
        routerOnlineTicketConfigSchema.parse({
          codeCharset: 'invalid_charset',
        })
      ).toThrow();
    });

    it('accepte les longueurs 4..16 et préserve la casse du préfixe sur routerOnlineTicketConfigSchema', () => {
      const parsed = routerOnlineTicketConfigSchema.parse({
        voucherMode: 'vc',
        codeLength: 16,
        codeCharset: 'alphanumeric_mixed',
        ticketPrefix: 'web-',
      });
      expect(parsed.codeLength).toBe(16);
      expect(parsed.codeCharset).toBe('alphanumeric_mixed');
      expect(parsed.ticketPrefix).toBe('web-');
    });
  });

  describe('3. Intégration de bout en bout (Lots physiques + Tickets en ligne en mémoire)', () => {
    let planRepo: InMemoryPlanRepository;
    let routerRepo: InMemoryRouterRepository;
    let zoneRepo: InMemoryWifiZoneRepository;
    let batchRepo: InMemoryTicketBatchRepository;
    let assignmentRepo: InMemoryBatchAssignmentRepository;
    let posRepo: InMemoryPointOfSaleRepository;
    let vendorRepo: InMemoryVendorRepository;
    let commissionRepo: InMemoryCommissionRepository;
    let auditLogRepo: InMemoryAuditLogRepository;
    let uniqueLockRepo: InMemoryUniqueLockRepository;
    let ticketRepo: InMemoryTicketRepository;
    let saleRepo: InMemorySaleRepository;
    let orderRepo: InMemoryOrderRepository;
    let txRunner: InMemoryTransactionRunner;
    let mikrotikFactory: InMemoryMikrotikClientFactory;

    let batchService: BatchService;
    let ticketService: TicketService;
    let routerService: RouterService;
    let fulfillmentService: OrderFulfillmentService;

    let zone: WifiZoneEntity;
    let router: RouterEntity;
    let plan: PlanEntity;
    let posId: string;

    beforeEach(async () => {
      planRepo = new InMemoryPlanRepository();
      routerRepo = new InMemoryRouterRepository();
      zoneRepo = new InMemoryWifiZoneRepository();
      batchRepo = new InMemoryTicketBatchRepository();
      assignmentRepo = new InMemoryBatchAssignmentRepository();
      posRepo = new InMemoryPointOfSaleRepository();
      vendorRepo = new InMemoryVendorRepository();
      commissionRepo = new InMemoryCommissionRepository();
      auditLogRepo = new InMemoryAuditLogRepository();
      uniqueLockRepo = new InMemoryUniqueLockRepository();
      ticketRepo = new InMemoryTicketRepository();
      saleRepo = new InMemorySaleRepository();
      orderRepo = new InMemoryOrderRepository();

      txRunner = new InMemoryTransactionRunner([
        batchRepo,
        assignmentRepo,
        commissionRepo,
        ticketRepo,
        saleRepo,
        orderRepo,
        uniqueLockRepo,
        auditLogRepo,
      ]);

      mikrotikFactory = new InMemoryMikrotikClientFactory();

      routerService = new RouterService(
        routerRepo,
        auditLogRepo,
        uniqueLockRepo,
        zoneRepo,
        mikrotikFactory,
        MASTER_KEY_HEX
      );

      ticketService = new TicketService(
        ticketRepo,
        batchRepo,
        planRepo,
        uniqueLockRepo,
        auditLogRepo,
        saleRepo,
        txRunner,
        vendorRepo,
        routerRepo,
        posRepo,
        zoneRepo,
        mikrotikFactory,
        MASTER_KEY_HEX
      );

      batchService = new BatchService(
        batchRepo,
        assignmentRepo,
        planRepo,
        posRepo,
        vendorRepo,
        commissionRepo,
        auditLogRepo,
        uniqueLockRepo,
        txRunner,
        ticketRepo,
        ticketService,
        undefined,
        routerRepo,
        zoneRepo
      );

      fulfillmentService = new OrderFulfillmentService(
        orderRepo,
        ticketRepo,
        uniqueLockRepo,
        auditLogRepo,
        ticketService,
        saleRepo,
        txRunner,
        undefined,
        routerRepo
      );

      zone = await zoneRepo.create({
        name: 'Zone Format Test',
        description: 'Tests format tickets',
        routerIds: [],
        status: 'active',
      });

      const encrypted = RouterCryptoUtil.encryptCredentials(
        { username: 'admin-api', password: 'SecretPassword#2026' },
        MASTER_KEY_HEX
      );

      router = await routerRepo.create({
        name: 'RTR-FORMAT',
        ipAddress: '10.200.2.10',
        apiPort: 8728,
        rosVersion: 'v7',
        status: 'online',
        lastSeenAt: new Date(),
        credentialsEncrypted: encrypted,
        zoneIds: [zone.id],
        model: 'RB750Gr3',
        uptimeSeconds: 1000,
        macAddress: null,
        notes: null,
      });

      await zoneRepo.update(zone.id, { routerIds: [router.id] });
      const pos = await posRepo.create({
        name: 'Kiosque Format Test',
        zoneId: zone.id,
        assignedVendorId: null,
        location: {
          address: 'Avenue Test 1',
          city: 'Lomé',
        },
        status: 'active',
      });
      posId = pos.id;
      mikrotikFactory
        .getOrCreateSimulator(router.id, 'v7')
        .setExpectedCredentials('admin-api', 'SecretPassword#2026');

      plan = await planRepo.create({
        name: 'Pass 200 FCFA',
        description: 'Forfait 24h à 200 FCFA',
        priceAmountXOF: 200,
        currency: 'XOF',
        durationMinutes: 1440,
        timeAccountingMode: 'calendar_validity',
        calendarExpiryAfterFirstLoginMinutes: null,
        rateLimit: '3M/1M',
        mikrotikProfile: 'default',
        dataLimitBytes: null,
        expirationMode: 'remove',
        lockToMacOnFirstLogin: true,
        sharedUsers: 1,
        availableOnline: true,
        availablePhysical: true,
        routerId: router.id,
        zoneId: zone.id,
        status: 'active',
        createdBy: ADMIN_CONTEXT.actorId,
      });
    });

    it('génère les tickets d’un lot physique en respectant codeLength, codeCharset et préfixe persistés', async () => {
      const batch = await batchService.createBatch(
        {
          planId: plan.id,
          pointOfSaleId: posId,
          routerId: router.id,
          zoneId: zone.id,
          quantity: 12,
          voucherMode: 'vc',
          codeLength: 10,
          codeCharset: 'digits',
          ticketPrefix: 'pin-',
          commissionRule: {
            ruleType: 'percentage',
            ruleValue: 10,
            expectedCommissionAmountXOF: 240,
            triggerEvent: 'on_settlement',
            description: 'Commission lot 10%',
          },
        },
        ADMIN_CONTEXT
      );

      expect(batch.batchGenerationOptions).toEqual({
        voucherMode: 'vc',
        codeLength: 10,
        codeCharset: 'digits',
        ticketPrefix: 'pin-',
      });

      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        ADMIN_CONTEXT,
        { skipAutoSync: true }
      );

      expect(tickets).toHaveLength(12);
      for (const ticket of tickets) {
        expect(ticket.code.startsWith('pin-')).toBe(true);
        expect(ticket.code.slice(4)).toMatch(/^[0-9]{10}$/);
        expect(ticket.password).toBe(ticket.code);
      }
    });

    it('génère un lot physique en minuscules + majuscules + chiffres (alphanumeric_mixed)', async () => {
      const batch = await batchService.createBatch(
        {
          planId: plan.id,
          pointOfSaleId: posId,
          routerId: router.id,
          zoneId: zone.id,
          quantity: 8,
          voucherMode: 'vc',
          codeLength: 9,
          codeCharset: 'alphanumeric_mixed',
          ticketPrefix: '',
          commissionRule: {
            ruleType: 'percentage',
            ruleValue: 10,
            expectedCommissionAmountXOF: 160,
            triggerEvent: 'on_settlement',
            description: 'Commission lot mixte 10%',
          },
        },
        ADMIN_CONTEXT
      );

      const tickets = await ticketService.generateTicketsForBatch(
        batch.id,
        ADMIN_CONTEXT,
        { skipAutoSync: true }
      );

      expect(tickets).toHaveLength(8);
      for (const ticket of tickets) {
        expect(ticket.code).toHaveLength(9);
        expect(ticket.code).toMatch(/[0-9]/);
        expect(ticket.code).toMatch(/[a-z]/);
        expect(ticket.code).toMatch(/[A-Z]/);
      }
    });

    it('génère un ticket en ligne payé selon le codeCharset et la longueur configurés sur le routeur MikroTik', async () => {
      await routerService.updateOnlineTicketConfig(
        router.id,
        {
          voucherMode: 'vc',
          codeLength: 7,
          codeCharset: 'lowercase',
          ticketPrefix: 'net-',
          hotspotLoginUrl: 'http://10.5.50.1/login',
        },
        ADMIN_CONTEXT
      );

      const effective = await routerService.getOnlineTicketConfig(router.id, ADMIN_CONTEXT);
      expect(effective.config.codeCharset).toBe('lowercase');
      expect(effective.config.codeLength).toBe(7);
      expect(effective.config.ticketPrefix).toBe('net-');

      const order = await orderRepo.create({
        orderReference: 'ORD-FORMAT-0001',
        orderSecretTokenHash: 'hash_test_format_0001',
        planId: plan.id,
        planSnapshot: {
          planId: plan.id,
          name: plan.name,
          priceAmountXOF: plan.priceAmountXOF,
          currency: plan.currency,
          durationMinutes: plan.durationMinutes,
          rateLimit: plan.rateLimit,
          mikrotikProfile: plan.mikrotikProfile,
          dataLimitBytes: plan.dataLimitBytes,
          sharedUsers: plan.sharedUsers,
          timeAccountingMode: plan.timeAccountingMode,
          calendarExpiryAfterFirstLoginMinutes: plan.calendarExpiryAfterFirstLoginMinutes,
          expirationMode: plan.expirationMode,
          lockToMacOnFirstLogin: plan.lockToMacOnFirstLogin,
        },
        routerId: router.id,
        zoneId: zone.id,
        amountXOF: 200,
        currency: 'XOF',
        phoneNumber: '+22890123456',
        customerName: 'Client Test',
        status: 'paid',
        paymentId: 'pay_test_001',
        paymentProvider: 'simulated',
        paymentReference: 'PAY-FORMAT-0001',
        paidAt: new Date(),
        ticketId: null,
        saleId: null,
        expiresAt: new Date(Date.now() + 3600_000),
        metadata: null,
      });

      const fulfilled = await fulfillmentService.fulfillPaidOrder(order.id);
      expect(fulfilled.status).toBe('completed');
      expect(fulfilled.ticket).toBeDefined();
      expect(fulfilled.ticket!.code.startsWith('net-')).toBe(true);
      expect(fulfilled.ticket!.code.slice(4)).toMatch(/^[abcdefghjkmnpqrstuvwxyz]{7}$/);
    });
  });
});
