import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import express, { Express } from 'express';
import { VendorCashService } from '../services/vendor-cash.service';
import { NotificationService } from '../services/notification.service';
import { createVendorCashRouter } from '../routes/vendor-cash.routes';
import { errorHandler } from '../middlewares/errorHandler';
import {
  InMemoryTicketBatchRepository,
  InMemoryTicketRepository,
  InMemoryVendorRepository,
  InMemoryVendorCashRepository,
  InMemoryAuditLogRepository,
  InMemoryUniqueLockRepository,
  InMemoryTransactionRunner,
  InMemoryNotificationRepository,
} from './mocks/in-memory-repositories';
import { TicketBatchEntity, TicketStatus } from '../domain/types';
import { ExecutionContext } from '../services/interfaces/context.interface';

const admin: ExecutionContext = { actorId: 'usr_admin', actorRole: 'admin' } as ExecutionContext;
const DAY = 24 * 60 * 60 * 1000;

describe('Caisse des vendeurs — dette d’après le routeur, versements, plafond et alertes', () => {
  let batchRepo: InMemoryTicketBatchRepository;
  let ticketRepo: InMemoryTicketRepository;
  let vendorRepo: InMemoryVendorRepository;
  let cashRepo: InMemoryVendorCashRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let lockRepo: InMemoryUniqueLockRepository;
  let notifRepo: InMemoryNotificationRepository;
  let service: VendorCashService;
  let vendorId: string;

  const makeBatch = async (
    id: string,
    opts: { price: number; quantity: number; assignedDaysAgo: number; collected?: number; status?: string }
  ): Promise<TicketBatchEntity> => {
    const total = opts.price * opts.quantity;
    const collected = opts.collected || 0;
    return batchRepo.create(
      {
        batchNumber: `LOT-${id}`,
        planId: 'PLAN-1',
        planSnapshot: { planName: `Forfait ${opts.price}`, priceAmountXOF: opts.price } as any,
        pointOfSaleId: 'POS-1',
        quantity: opts.quantity,
        totalNominalValueXOF: total,
        commissionRuleSnapshot: { ruleType: 'percentage', ruleValue: 0 } as any,
        collectedAmountXOF: collected,
        dueAmountXOF: total - collected,
        commissionEarnedXOF: 0,
        commissionPaidXOF: 0,
        discrepancyAmountXOF: 0,
        ticketsGeneratedCount: opts.quantity,
        ticketsSoldKnownCount: 0,
        ticketsActiveCount: 0,
        ticketsExhaustedCount: 0,
        ticketsDisabledCount: 0,
        status: (opts.status || 'assigned') as any,
        generatedByUserId: 'usr_admin',
        assignedVendorId: vendorId,
        assignedAt: new Date(Date.now() - opts.assignedDaysAgo * DAY),
        reconciledByUserId: null,
        reconciledAt: null,
        closedByUserId: null,
        closedAt: null,
        settledByUserId: null,
        settledAt: null,
        refundDueAmountXOF: 0,
        refundPaidAmountXOF: 0,
        collectionHistory: [],
        returnHistory: [],
        refundHistory: [],
        discrepancyDeclarations: [],
      } as any,
      id
    );
  };

  const addTickets = async (batchId: string, status: TicketStatus, count: number) => {
    for (let i = 0; i < count; i++) {
      await ticketRepo.create({ code: `${batchId}-${status}-${i}`, batchId, status } as any);
    }
  };

  beforeEach(async () => {
    batchRepo = new InMemoryTicketBatchRepository();
    ticketRepo = new InMemoryTicketRepository();
    vendorRepo = new InMemoryVendorRepository();
    cashRepo = new InMemoryVendorCashRepository();
    auditRepo = new InMemoryAuditLogRepository();
    lockRepo = new InMemoryUniqueLockRepository();
    notifRepo = new InMemoryNotificationRepository();
    service = new VendorCashService(
      batchRepo,
      ticketRepo,
      vendorRepo,
      cashRepo,
      auditRepo,
      lockRepo,
      new InMemoryTransactionRunner(),
      new NotificationService(notifRepo)
    );
    const vendor = await vendorRepo.create({
      userId: 'usr_dev_vendor',
      fullName: 'Maman Merveille',
      phone: '+22990000000',
      email: null,
      pointOfSaleIds: ['POS-1'],
      status: 'active',
      activationStatus: 'active',
    } as any);
    vendorId = vendor.id;
  });

  it('calcule la dette à partir des tickets utilisés sur le routeur, pas de la valeur du lot', async () => {
    await makeBatch('A', { price: 200, quantity: 50, assignedDaysAgo: 2 });
    await addTickets('A', 'active', 10);
    await addTickets('A', 'expired', 5);
    await addTickets('A', 'available', 35);

    const { summary } = await service.getVendorDetail(vendorId, admin);
    expect(summary.soldCount).toBe(15);
    expect(summary.unsoldCount).toBe(35);
    expect(summary.soldValueXOF).toBe(3000);
    expect(summary.owedNowXOF).toBe(3000);
    expect(summary.remainingPayableXOF).toBe(10_000);
    expect(summary.level).toBe('a_verser');
  });

  it('passe en retard après le délai sans versement, et au plafond au-delà du montant fixé', async () => {
    await makeBatch('A', { price: 1000, quantity: 20, assignedDaysAgo: 5 });
    await addTickets('A', 'active', 4);
    let { summary } = await service.getVendorDetail(vendorId, admin);
    expect(summary.daysSinceLastRemittance).toBe(5);
    expect(summary.level).toBe('en_retard');

    await addTickets('A', 'exhausted', 8); // 12 000 F vendus, plafond 10 000 F
    ({ summary } = await service.getVendorDetail(vendorId, admin));
    expect(summary.owedNowXOF).toBe(12_000);
    expect(summary.level).toBe('plafond_depasse');
  });

  it('répartit un versement : d’abord les tickets vendus du lot le plus ancien, puis une avance', async () => {
    await makeBatch('OLD', { price: 100, quantity: 30, assignedDaysAgo: 10 });
    await makeBatch('NEW', { price: 500, quantity: 10, assignedDaysAgo: 1 });
    await addTickets('OLD', 'active', 20); // 2 000 F dus
    await addTickets('NEW', 'active', 2); // 1 000 F dus

    const { remittance, summary } = await service.recordRemittance(
      vendorId,
      { amountXOF: 3500, notes: 'Remis en main propre', idempotencyKey: 'abc12345' },
      admin
    );

    expect(remittance.allocations).toEqual([
      { batchId: 'OLD', batchNumber: 'LOT-OLD', amountXOF: 2500 },
      { batchId: 'NEW', batchNumber: 'LOT-NEW', amountXOF: 1000 },
    ]);
    const oldBatch = await batchRepo.findById('OLD');
    expect(oldBatch!.collectedAmountXOF).toBe(2500);
    expect(oldBatch!.dueAmountXOF).toBe(500);
    expect(oldBatch!.status).toBe('in_reconciliation');
    expect(oldBatch!.collectionHistory).toHaveLength(1);
    expect(summary.owedNowXOF).toBe(0);
    expect(summary.advanceXOF).toBe(500);
    expect(summary.level).toBe('a_jour');
    expect(summary.lastRemittanceAt).not.toBeNull();

    // Le vendeur est prévenu
    const notifs = await notifRepo.findAll();
    expect(notifs.some((n) => n.title === 'Versement enregistré')).toBe(true);
  });

  it('ne compte jamais deux fois le même versement (double clic) et refuse un montant différent', async () => {
    await makeBatch('A', { price: 100, quantity: 50, assignedDaysAgo: 1 });
    await addTickets('A', 'active', 10);

    const input = { amountXOF: 1000, idempotencyKey: 'click-0001' };
    await service.recordRemittance(vendorId, input, admin);
    await service.recordRemittance(vendorId, input, admin);
    expect((await batchRepo.findById('A'))!.collectedAmountXOF).toBe(1000);
    expect(await cashRepo.listRemittancesByVendor(vendorId)).toHaveLength(1);

    await expect(
      service.recordRemittance(vendorId, { amountXOF: 900, idempotencyKey: 'click-0001' }, admin)
    ).rejects.toThrow(/autre montant/);
  });

  it('refuse un versement supérieur à la valeur des tickets confiés, sans rien modifier', async () => {
    await makeBatch('A', { price: 100, quantity: 10, assignedDaysAgo: 1 });
    await addTickets('A', 'active', 3);

    await expect(
      service.recordRemittance(vendorId, { amountXOF: 1500, idempotencyKey: 'trop-0001' }, admin)
    ).rejects.toThrow(/Montant maximal accepté : 1\s000 F/);
    const batch = await batchRepo.findById('A');
    expect(batch!.collectedAmountXOF).toBe(0);
    expect(batch!.collectionHistory).toHaveLength(0);
    expect(await cashRepo.listRemittancesByVendor(vendorId)).toHaveLength(0);
  });

  it('bloque un nouveau lot au-dessus du plafond seulement si l’administrateur l’a activé', async () => {
    await makeBatch('A', { price: 1000, quantity: 20, assignedDaysAgo: 1 });
    await addTickets('A', 'active', 12);

    await expect(service.assertVendorCanReceiveNewBatch(vendorId)).resolves.toBeUndefined();

    await service.updateSettings(
      { debtCeilingXOF: 10_000, maxDaysWithoutRemittance: 3, blockNewBatchesOverCeiling: true },
      admin
    );
    await expect(service.assertVendorCanReceiveNewBatch(vendorId)).rejects.toThrow(/Nouveau lot refusé/);

    await service.recordRemittance(vendorId, { amountXOF: 5000, idempotencyKey: 'paye-0001' }, admin);
    await expect(service.assertVendorCanReceiveNewBatch(vendorId)).resolves.toBeUndefined();
  });

  it('alerte l’administration et le vendeur une seule fois par jour', async () => {
    await makeBatch('A', { price: 1000, quantity: 20, assignedDaysAgo: 1 });
    await addTickets('A', 'active', 11);

    const first = await service.runAlerts();
    const second = await service.runAlerts();
    expect(first.alerted).toBe(1);
    expect(second.alerted).toBe(1);

    const notifs = (await notifRepo.findAll()).filter((n) => n.type === 'vendor_cash_alert');
    expect(notifs).toHaveLength(2);
    expect(notifs.map((n) => n.recipientRole).sort()).toEqual(['all_admins', 'vendor']);
    expect(notifs.find((n) => n.recipientRole === 'all_admins')!.title).toBe('Maman Merveille doit 11 000 F'.replace(' 000', ' 000'));
  });

  it('n’alerte pas un vendeur à jour', async () => {
    await makeBatch('A', { price: 100, quantity: 10, assignedDaysAgo: 30 });
    await addTickets('A', 'available', 10);
    const report = await service.runAlerts();
    expect(report.alerted).toBe(0);
  });

  describe('routes', () => {
    let app: Express;

    beforeEach(() => {
      app = express();
      app.use(express.json());
      app.use('/api/v1/vendor-cash', createVendorCashRouter(service, vendorRepo));
      app.use(errorHandler);
    });

    it('le vendeur voit sa propre caisse mais pas celle des autres', async () => {
      await makeBatch('A', { price: 100, quantity: 10, assignedDaysAgo: 1 });
      await addTickets('A', 'active', 4);

      const me = await request(app)
        .get('/api/v1/vendor-cash/me')
        .set('Authorization', 'Bearer dev_vendor:amina.vendor@tikwifi.local');
      expect(me.status).toBe(200);
      expect(me.body.data.summary.owedNowXOF).toBe(400);

      const all = await request(app)
        .get('/api/v1/vendor-cash')
        .set('Authorization', 'Bearer dev_vendor:amina.vendor@tikwifi.local');
      expect(all.status).toBe(403);

      const pay = await request(app)
        .post(`/api/v1/vendor-cash/${vendorId}/remittances`)
        .set('Authorization', 'Bearer dev_vendor:amina.vendor@tikwifi.local')
        .send({ amountXOF: 400, idempotencyKey: 'vendeur-01' });
      expect(pay.status).toBe(403);
    });

    it('l’administrateur enregistre un versement', async () => {
      await makeBatch('A', { price: 100, quantity: 10, assignedDaysAgo: 1 });
      await addTickets('A', 'active', 4);

      const res = await request(app)
        .post(`/api/v1/vendor-cash/${vendorId}/remittances`)
        .set('Authorization', 'Bearer dev_admin')
        .send({ amountXOF: 400, idempotencyKey: 'admin-0001' });
      expect(res.status).toBe(201);
      expect(res.body.data.summary.owedNowXOF).toBe(0);

      const overview = await request(app).get('/api/v1/vendor-cash').set('Authorization', 'Bearer dev_admin');
      expect(overview.status).toBe(200);
      expect(overview.body.data.vendors[0].collectedAmountXOF).toBe(400);
    });
  });
});
