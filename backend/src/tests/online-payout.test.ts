import { beforeEach, describe, expect, it } from 'vitest';
import {
  InMemoryAuditLogRepository,
  InMemoryOnlinePayoutBeneficiaryRepository,
  InMemoryOnlinePayoutLedgerRepository,
  InMemoryOnlinePayoutRepository,
  InMemoryPaymentRepository,
  InMemoryTransactionRunner,
} from './mocks/in-memory-repositories';
import { OnlinePayoutService, estimatePayoutFeeXOF } from '../services/online-payout.service';
import {
  IMoneyFusionPayoutClient,
  PayoutCheckResult,
  PayoutSubmitResult,
} from '../services/gateways/moneyfusion-payout.client';
import { ExecutionContext } from '../services/interfaces/context.interface';

class FakePayoutClient implements IMoneyFusionPayoutClient {
  configured = true;
  nextSubmit: PayoutSubmitResult = { ok: true, token: 'TOK-1', message: 'Retrait soumis avec succès' };
  statusByToken = new Map<string, PayoutCheckResult>();
  submitted: Array<{ phone: string; amountXOF: number; withdrawMode: string; countryCode: string }> = [];

  isConfigured() {
    return this.configured;
  }
  async submit(input: { countryCode: string; phone: string; amountXOF: number; withdrawMode: string }) {
    this.submitted.push(input);
    return this.nextSubmit;
  }
  async checkStatus(token: string) {
    return this.statusByToken.get(token) ?? { status: 'pending' as const, message: null };
  }
}

const superAdmin: ExecutionContext = { actorId: 'U-SUPER', actorRole: 'super_admin', actorEmail: 'super@x' };
const admin: ExecutionContext = { actorId: 'U-OPS', actorRole: 'admin', actorEmail: 'ops@x' };
const vendor: ExecutionContext = { actorId: 'U-VEN', actorRole: 'vendor' };

describe('Retrait des revenus en ligne (MoneyFusion → Mobile Money)', () => {
  let paymentRepo: InMemoryPaymentRepository;
  let payoutRepo: InMemoryOnlinePayoutRepository;
  let ledgerRepo: InMemoryOnlinePayoutLedgerRepository;
  let beneficiaryRepo: InMemoryOnlinePayoutBeneficiaryRepository;
  let client: FakePayoutClient;
  let service: OnlinePayoutService;

  async function addConfirmedPayment(id: string, amountXOF: number, netReceivedXOF?: number) {
    await paymentRepo.create(
      {
        paymentReference: `PAY-${id}`,
        provider: 'moneyfusion',
        providerTransactionId: `MF-${id}`,
        amountXOF,
        currency: 'XOF',
        idempotencyKey: `idem-${id}`,
        status: 'confirmed',
        payerType: 'client',
        payerPhone: '90112233',
        payerUserId: null,
        confirmedAt: new Date(),
        verifiedBy: 'server_webhook',
        relatedEntityType: 'order',
        relatedEntityId: `ORD-${id}`,
        metadata: {},
        ...(netReceivedXOF !== undefined ? { netReceivedXOF } : {}),
      } as any,
      id
    );
  }

  beforeEach(async () => {
    paymentRepo = new InMemoryPaymentRepository();
    payoutRepo = new InMemoryOnlinePayoutRepository();
    ledgerRepo = new InMemoryOnlinePayoutLedgerRepository();
    beneficiaryRepo = new InMemoryOnlinePayoutBeneficiaryRepository();
    const txRunner = new InMemoryTransactionRunner([payoutRepo as any, ledgerRepo as any]);
    client = new FakePayoutClient();
    service = new OnlinePayoutService(
      beneficiaryRepo,
      payoutRepo,
      ledgerRepo,
      paymentRepo,
      new InMemoryAuditLogRepository(),
      txRunner,
      client,
      null
    );
    // 10 000 F reçus nets (nouvelles ventes) + une ancienne vente de 500 F estimée à 485 F (3 %)
    await addConfirmedPayment('P1', 10310, 10000);
    await addConfirmedPayment('P2', 500);
  });

  it('1. Le disponible est le net reçu des ventes en ligne (anciennes ventes estimées à −3 %)', async () => {
    const summary = await service.getSummary(admin);
    expect(summary.totalReceivedXOF).toBe(10485);
    expect(summary.availableXOF).toBe(10485);
    expect(summary.feePercent).toBe(2.5);
    expect(estimatePayoutFeeXOF(1000)).toBe(25);
  });

  it("2. Seul le super admin autorise un numéro ; l'admin ne peut retirer que vers un numéro autorisé", async () => {
    await expect(
      service.addBeneficiary({ label: 'Ops', phoneNumber: '91000000', withdrawMode: 't-money-togo' }, admin)
    ).rejects.toThrow(/super admin/);
    const papa = await service.addBeneficiary(
      { label: 'Papa — T-Money', phoneNumber: '+228 90 11 22 33', withdrawMode: 't-money-togo' },
      superAdmin
    );
    expect(papa.phoneNumber).toBe('90112233');

    await expect(
      service.requestPayout({ beneficiaryId: 'OPB-inconnu', amountXOF: 1000, idempotencyKey: 'idem-aaaa-1' }, admin)
    ).rejects.toThrow(/pas autorisé/);
    await expect(
      service.requestPayout({ beneficiaryId: papa.id, amountXOF: 1000, idempotencyKey: 'idem-aaaa-2' }, vendor)
    ).rejects.toThrow(/administrateur/);

    const payout = await service.requestPayout(
      { beneficiaryId: papa.id, amountXOF: 1000, idempotencyKey: 'idem-aaaa-3' },
      admin
    );
    expect(payout.status).toBe('pending');
    expect(payout.estimatedFeeXOF).toBe(25);
    expect(payout.debitedXOF).toBe(1025);
    expect(client.submitted[0]).toMatchObject({
      countryCode: 'tg',
      phone: '90112233',
      amountXOF: 1000,
      withdrawMode: 't-money-togo',
    });
    expect((await service.getSummary(admin)).availableXOF).toBe(10485 - 1025);
  });

  it('3. Un double clic (même clé) ne retire qu’une fois ; le disponible ne peut pas être dépassé', async () => {
    const papa = await service.addBeneficiary(
      { label: 'Papa', phoneNumber: '90112233', withdrawMode: 'moov-togo' },
      superAdmin
    );
    const a = await service.requestPayout({ beneficiaryId: papa.id, amountXOF: 5000, idempotencyKey: 'idem-double' }, admin);
    const b = await service.requestPayout({ beneficiaryId: papa.id, amountXOF: 5000, idempotencyKey: 'idem-double' }, admin);
    expect(b.id).toBe(a.id);
    expect(client.submitted).toHaveLength(1);

    // Reste 10 485 − 5 125 = 5 360 F : 5 300 F + 133 F de frais = 5 433 F, refusé
    await expect(
      service.requestPayout({ beneficiaryId: papa.id, amountXOF: 5300, idempotencyKey: 'idem-trop' }, admin)
    ).rejects.toThrow(/Disponible insuffisant/);
    expect(client.submitted).toHaveLength(1);
  });

  it("4. Échec chez MoneyFusion : le montant redevient disponible ; succès : le retrait est clos", async () => {
    const papa = await service.addBeneficiary(
      { label: 'Papa', phoneNumber: '90112233', withdrawMode: 't-money-togo' },
      superAdmin
    );
    client.nextSubmit = { ok: false, ambiguous: false, message: 'Solde insuffisant' };
    const refused = await service.requestPayout(
      { beneficiaryId: papa.id, amountXOF: 2000, idempotencyKey: 'idem-refus' },
      admin
    );
    expect(refused.status).toBe('failed');
    expect((await service.getSummary(admin)).availableXOF).toBe(10485);

    client.nextSubmit = { ok: true, token: 'TOK-OK', message: null };
    const ok = await service.requestPayout({ beneficiaryId: papa.id, amountXOF: 2000, idempotencyKey: 'idem-ok-1' }, admin);
    expect(ok.status).toBe('pending');

    // Le webhook (non signé) ne fait que déclencher une revérification
    client.statusByToken.set('TOK-OK', { status: 'success', message: null });
    await service.handleProviderWebhook('TOK-OK');
    expect((await payoutRepo.findById(ok.id))?.status).toBe('success');
    expect((await service.getSummary(admin)).availableXOF).toBe(10485 - 2050);

    // Un retrait en attente qui échoue ensuite libère son montant
    client.nextSubmit = { ok: true, token: 'TOK-KO', message: null };
    const ko = await service.requestPayout({ beneficiaryId: papa.id, amountXOF: 1000, idempotencyKey: 'idem-ko-1' }, admin);
    client.statusByToken.set('TOK-KO', { status: 'failed', message: 'Numéro invalide' });
    await service.listPayouts(admin);
    expect((await payoutRepo.findById(ko.id))?.status).toBe('failed');
    expect((await service.getSummary(admin)).availableXOF).toBe(10485 - 2050);
  });

  it('5. Réponse perdue : le retrait reste « à vérifier » et réservé jusqu’à la décision du super admin', async () => {
    const papa = await service.addBeneficiary(
      { label: 'Papa', phoneNumber: '90112233', withdrawMode: 't-money-togo' },
      superAdmin
    );
    client.nextSubmit = { ok: false, ambiguous: true, message: 'Réponse de MoneyFusion non reçue' };
    const lost = await service.requestPayout(
      { beneficiaryId: papa.id, amountXOF: 1000, idempotencyKey: 'idem-perdu' },
      admin
    );
    expect(lost.status).toBe('unknown');
    expect((await service.getSummary(admin)).availableXOF).toBe(10485 - 1025);

    await expect(service.resolveUnknownPayout(lost.id, 'failed', admin)).rejects.toThrow(/super admin/);
    await service.resolveUnknownPayout(lost.id, 'failed', superAdmin);
    expect((await service.getSummary(admin)).availableXOF).toBe(10485);
  });

  it('6. Limite du jour et clé de retrait absente', async () => {
    const papa = await service.addBeneficiary(
      { label: 'Papa', phoneNumber: '90112233', withdrawMode: 't-money-togo' },
      superAdmin
    );
    const previous = process.env.ONLINE_PAYOUT_DAILY_LIMIT_XOF;
    process.env.ONLINE_PAYOUT_DAILY_LIMIT_XOF = '3000';
    try {
      await service.requestPayout({ beneficiaryId: papa.id, amountXOF: 2000, idempotencyKey: 'idem-jour-1' }, admin);
      await expect(
        service.requestPayout({ beneficiaryId: papa.id, amountXOF: 1500, idempotencyKey: 'idem-jour-2' }, admin)
      ).rejects.toThrow(/Limite de retrait du jour/);
    } finally {
      if (previous === undefined) delete process.env.ONLINE_PAYOUT_DAILY_LIMIT_XOF;
      else process.env.ONLINE_PAYOUT_DAILY_LIMIT_XOF = previous;
    }

    client.configured = false;
    await expect(
      service.requestPayout({ beneficiaryId: papa.id, amountXOF: 500, idempotencyKey: 'idem-sans-cle' }, admin)
    ).rejects.toThrow(/clé de retrait/);
  });
});
