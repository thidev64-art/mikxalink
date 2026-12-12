import { z } from 'zod';
import {
  BatchCollectionRecord,
  TicketBatchEntity,
  TicketStatus,
  VendorCashBatchLine,
  VendorCashLevel,
  VendorCashSettings,
  VendorCashSummary,
  VendorEntity,
  VendorRemittanceAllocation,
  VendorRemittanceEntity,
} from '../domain/types';
import {
  IAuditLogRepository,
  ITicketBatchRepository,
  ITicketRepository,
  ITransactionRunner,
  IUniqueLockRepository,
  IVendorCashRepository,
  IVendorRepository,
} from '../repositories/interfaces/repository.interfaces';
import { ExecutionContext } from './interfaces/context.interface';
import { NotificationService } from './notification.service';
import { calculateBatchBalances } from '../domain/utils/accounting.utils';
import { generateEntityId } from '../domain/utils/id-generator';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  InternalServerError,
  NotFoundError,
} from '../errors/AppError';

/** Un ticket dans l'un de ces statuts a servi sur le routeur : il a donc été vendu. */
export const SOLD_TICKET_STATUSES: TicketStatus[] = ['sold', 'active', 'exhausted', 'expired'];
/** Tickets encore en stock chez le vendeur. */
export const UNSOLD_TICKET_STATUSES: TicketStatus[] = ['available', 'assigned'];
/** Lots sur lesquels le vendeur peut encore verser de l'argent. */
const OPEN_BATCH_STATUSES = new Set(['assigned', 'in_reconciliation']);

const DAY_MS = 24 * 60 * 60 * 1000;

export const updateVendorCashSettingsSchema = z
  .object({
    debtCeilingXOF: z.number().int().min(0).max(100_000_000),
    maxDaysWithoutRemittance: z.number().int().min(1).max(365),
    blockNewBatchesOverCeiling: z.boolean(),
  })
  .strict();

export const recordVendorRemittanceSchema = z
  .object({
    amountXOF: z.number().int().positive().max(100_000_000),
    notes: z.string().trim().max(300).optional().nullable(),
    // Clé fournie par l'écran : un double clic n'enregistre jamais deux fois le même versement
    idempotencyKey: z
      .string()
      .trim()
      .min(8)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/),
  })
  .strict();

export type UpdateVendorCashSettingsInput = z.infer<typeof updateVendorCashSettingsSchema>;
export type RecordVendorRemittanceInput = z.infer<typeof recordVendorRemittanceSchema>;

export interface VendorCashOverview {
  settings: VendorCashSettings;
  vendors: VendorCashSummary[];
  totals: {
    owedNowXOF: number;
    collectedAmountXOF: number;
    soldValueXOF: number;
    vendorsInAlert: number;
  };
}

export interface VendorCashDetail {
  settings: VendorCashSettings;
  summary: VendorCashSummary;
  remittances: VendorRemittanceEntity[];
}

const toDate = (value: unknown): Date | null => {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value as string);
  return Number.isNaN(d.getTime()) ? null : d;
};

const formatXOF = (amount: number): string => `${amount.toLocaleString('fr-FR')} F`;

const approvedDiscrepancyOf = (batch: TicketBatchEntity): number =>
  (batch.discrepancyDeclarations || [])
    .filter((d) => d.status === 'approved')
    .reduce((s, d) => s + d.amountXOF, 0);

const unitPriceOf = (batch: TicketBatchEntity): number =>
  batch.planSnapshot?.priceAmountXOF ||
  (batch.quantity > 0 ? Math.round(batch.totalNominalValueXOF / batch.quantity) : 0);

/**
 * Caisse des vendeurs.
 *
 * Principe : un ticket utilisé sur le routeur a forcément été vendu. L'argent attendu d'un vendeur
 * est donc la valeur de ses tickets utilisés, moins ce qu'il a déjà versé. Le calcul ne dépend
 * jamais de ce que le vendeur déclare.
 *
 * Les versements sont répartis sur les lots ouverts du vendeur (le plus ancien d'abord) et
 * réutilisent la comptabilité existante des lots (collectionHistory, collectedAmountXOF, dueAmountXOF).
 */
export class VendorCashService {
  constructor(
    private readonly batchRepo: ITicketBatchRepository,
    private readonly ticketRepo: ITicketRepository,
    private readonly vendorRepo: IVendorRepository,
    private readonly cashRepo: IVendorCashRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly uniqueLockRepo: IUniqueLockRepository,
    private readonly transactionRunner?: ITransactionRunner,
    private readonly notificationService?: NotificationService
  ) {
    const runner = this.transactionRunner as unknown as { register?: (r: unknown) => void } | undefined;
    if (runner && typeof runner.register === 'function') {
      for (const repo of [this.batchRepo, this.cashRepo, this.uniqueLockRepo, this.auditLogRepo]) {
        if (repo && typeof (repo as { snapshot?: unknown }).snapshot === 'function') runner.register(repo);
      }
    }
  }

  private requireAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul un administrateur peut gérer la caisse des vendeurs');
    }
  }

  private async executeTx<T>(operation: (tx?: unknown) => Promise<T>): Promise<T> {
    if (this.transactionRunner) return this.transactionRunner.runTransaction(operation);
    if (process.env.NODE_ENV === 'production') {
      throw new InternalServerError('TransactionRunner requis pour enregistrer un versement');
    }
    return operation(undefined);
  }

  // ---------------------------------------------------------------------------
  // Réglages
  // ---------------------------------------------------------------------------

  async getSettings(): Promise<VendorCashSettings> {
    return this.cashRepo.getSettings();
  }

  async updateSettings(
    input: UpdateVendorCashSettingsInput,
    context: ExecutionContext
  ): Promise<VendorCashSettings> {
    this.requireAdmin(context);
    const validated = updateVendorCashSettingsSchema.parse(input);
    const before = await this.cashRepo.getSettings();
    const saved = await this.cashRepo.saveSettings({
      ...validated,
      updatedAt: new Date(),
      updatedByUserId: context.actorId,
    });
    await this.auditLogRepo.createLog({
      action: 'vendor_cash.settings_updated',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'app_settings',
      targetId: 'vendor_cash',
      changes: {
        before: {
          debtCeilingXOF: before.debtCeilingXOF,
          maxDaysWithoutRemittance: before.maxDaysWithoutRemittance,
          blockNewBatchesOverCeiling: before.blockNewBatchesOverCeiling,
        },
        after: { ...validated },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });
    return saved;
  }

  // ---------------------------------------------------------------------------
  // Calcul de la dette
  // ---------------------------------------------------------------------------

  private async countTickets(batchId: string, statuses: TicketStatus[]): Promise<number> {
    if (typeof this.ticketRepo.countByBatchIdAndStatuses === 'function') {
      return this.ticketRepo.countByBatchIdAndStatuses(batchId, statuses);
    }
    const set = new Set<string>(statuses);
    const tickets = await this.ticketRepo.findByBatchId(batchId, 5000);
    return tickets.filter((t) => set.has(t.status)).length;
  }

  private async buildBatchLine(batch: TicketBatchEntity): Promise<VendorCashBatchLine> {
    const [soldCount, unsoldCount] = await Promise.all([
      this.countTickets(batch.id, SOLD_TICKET_STATUSES),
      this.countTickets(batch.id, UNSOLD_TICKET_STATUSES),
    ]);
    const unitPriceXOF = unitPriceOf(batch);
    const soldValueXOF = soldCount * unitPriceXOF;
    const collectedAmountXOF = batch.collectedAmountXOF || 0;
    const approvedDiscrepancyXOF = approvedDiscrepancyOf(batch);
    return {
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      status: batch.status,
      planName: batch.planSnapshot?.planName || 'Forfait',
      unitPriceXOF,
      quantity: batch.quantity,
      soldCount,
      unsoldCount,
      soldValueXOF,
      collectedAmountXOF,
      approvedDiscrepancyXOF,
      owedNowXOF: Math.max(0, soldValueXOF - collectedAmountXOF - approvedDiscrepancyXOF),
      remainingPayableXOF: Math.max(0, batch.dueAmountXOF || 0),
      assignedAt: toDate(batch.assignedAt || batch.createdAt)?.toISOString() ?? null,
    };
  }

  private levelFor(
    owedNowXOF: number,
    daysSinceLastRemittance: number | null,
    settings: VendorCashSettings
  ): VendorCashLevel {
    if (owedNowXOF <= 0) return 'a_jour';
    if (settings.debtCeilingXOF > 0 && owedNowXOF >= settings.debtCeilingXOF) return 'plafond_depasse';
    if (daysSinceLastRemittance !== null && daysSinceLastRemittance > settings.maxDaysWithoutRemittance) {
      return 'en_retard';
    }
    return 'a_verser';
  }

  async computeVendorSummary(
    vendor: VendorEntity,
    settings: VendorCashSettings,
    now: Date = new Date()
  ): Promise<VendorCashSummary> {
    const allBatches = await this.batchRepo.findByVendorId(vendor.id);
    const openBatches = allBatches
      .filter((b) => OPEN_BATCH_STATUSES.has(b.status))
      .sort(
        (a, b) =>
          (toDate(a.assignedAt || a.createdAt)?.getTime() ?? 0) -
          (toDate(b.assignedAt || b.createdAt)?.getTime() ?? 0)
      );

    const lines: VendorCashBatchLine[] = [];
    for (const batch of openBatches) {
      lines.push(await this.buildBatchLine(batch));
    }

    // Dernier versement, tous lots confondus (y compris les lots déjà clos)
    let lastRemittance: Date | null = null;
    for (const batch of allBatches) {
      for (const c of batch.collectionHistory || []) {
        const at = toDate(c.collectedAt);
        if (at && (!lastRemittance || at > lastRemittance)) lastRemittance = at;
      }
    }

    const sum = (pick: (l: VendorCashBatchLine) => number) => lines.reduce((s, l) => s + pick(l), 0);
    const soldValueXOF = sum((l) => l.soldValueXOF);
    const collectedAmountXOF = sum((l) => l.collectedAmountXOF);
    const discrepancyXOF = sum((l) => l.approvedDiscrepancyXOF);
    const net = soldValueXOF - collectedAmountXOF - discrepancyXOF;
    const owedNowXOF = Math.max(0, net);

    const oldestOpen = lines.length > 0 ? toDate(lines[0].assignedAt) : null;
    const reference = lastRemittance && (!oldestOpen || lastRemittance > oldestOpen) ? lastRemittance : oldestOpen;
    const daysSinceLastRemittance = reference
      ? Math.max(0, Math.floor((now.getTime() - reference.getTime()) / DAY_MS))
      : null;

    return {
      vendorId: vendor.id,
      vendorName: vendor.fullName,
      vendorPhone: vendor.phone || null,
      vendorStatus: vendor.status,
      pointOfSaleIds: vendor.pointOfSaleIds || [],
      openBatchesCount: lines.length,
      soldCount: sum((l) => l.soldCount),
      unsoldCount: sum((l) => l.unsoldCount),
      soldValueXOF,
      collectedAmountXOF,
      owedNowXOF,
      advanceXOF: Math.max(0, -net),
      remainingPayableXOF: sum((l) => l.remainingPayableXOF),
      lastRemittanceAt: lastRemittance ? lastRemittance.toISOString() : null,
      daysSinceLastRemittance,
      level: this.levelFor(owedNowXOF, daysSinceLastRemittance, settings),
      batches: lines,
    };
  }

  async getOverview(context: ExecutionContext, now: Date = new Date()): Promise<VendorCashOverview> {
    this.requireAdmin(context);
    const settings = await this.cashRepo.getSettings();
    const vendors = await this.vendorRepo.findAll(500);
    const summaries: VendorCashSummary[] = [];
    for (const vendor of vendors) {
      const summary = await this.computeVendorSummary(vendor, settings, now);
      // Un vendeur archivé sans lot ouvert n'a plus rien à afficher
      if (vendor.status === 'archived' && summary.openBatchesCount === 0) continue;
      summaries.push(summary);
    }
    summaries.sort((a, b) => b.owedNowXOF - a.owedNowXOF || a.vendorName.localeCompare(b.vendorName));
    return {
      settings,
      vendors: summaries,
      totals: {
        owedNowXOF: summaries.reduce((s, v) => s + v.owedNowXOF, 0),
        collectedAmountXOF: summaries.reduce((s, v) => s + v.collectedAmountXOF, 0),
        soldValueXOF: summaries.reduce((s, v) => s + v.soldValueXOF, 0),
        vendorsInAlert: summaries.filter((v) => v.level === 'plafond_depasse' || v.level === 'en_retard')
          .length,
      },
    };
  }

  async getVendorDetail(vendorId: string, context: ExecutionContext): Promise<VendorCashDetail> {
    this.requireAdmin(context);
    const vendor = await this.vendorRepo.findById(vendorId);
    if (!vendor) throw new NotFoundError('Vendeur introuvable');
    const settings = await this.cashRepo.getSettings();
    return {
      settings,
      summary: await this.computeVendorSummary(vendor, settings),
      remittances: await this.cashRepo.listRemittancesByVendor(vendor.id, 50),
    };
  }

  /** Espace vendeur : sa propre caisse, en lecture seule. */
  async getMyCash(context: ExecutionContext): Promise<VendorCashDetail> {
    const vendor = await this.vendorRepo.findByUserId(context.actorId);
    if (!vendor) throw new NotFoundError('Profil vendeur introuvable pour ce compte');
    const settings = await this.cashRepo.getSettings();
    return {
      settings,
      summary: await this.computeVendorSummary(vendor, settings),
      remittances: await this.cashRepo.listRemittancesByVendor(vendor.id, 30),
    };
  }

  // ---------------------------------------------------------------------------
  // Versements
  // ---------------------------------------------------------------------------

  async recordRemittance(
    vendorId: string,
    input: RecordVendorRemittanceInput,
    context: ExecutionContext
  ): Promise<{ remittance: VendorRemittanceEntity; summary: VendorCashSummary }> {
    this.requireAdmin(context);
    const validated = recordVendorRemittanceSchema.parse(input);
    const vendor = await this.vendorRepo.findById(vendorId);
    if (!vendor) throw new NotFoundError('Vendeur introuvable');

    const remittanceId = `VRS-${validated.idempotencyKey.toUpperCase()}`;

    // Ventes connues (requêtes de comptage, hors transaction) : elles fixent seulement l'ordre de répartition.
    const settings = await this.cashRepo.getSettings();
    const before = await this.computeVendorSummary(vendor, settings);
    const soldValueByBatch = new Map(before.batches.map((l) => [l.batchId, l.soldValueXOF]));

    const result = await this.executeTx(async (tx) => {
      // 1. Lectures (toutes avant la moindre écriture)
      const existing = await this.cashRepo.findRemittanceById(remittanceId, tx);
      if (existing) {
        if (existing.vendorId === vendor.id && existing.amountXOF === validated.amountXOF) {
          return { remittance: existing, replay: true };
        }
        throw new ConflictError('Ce versement a déjà été enregistré avec un autre montant');
      }

      const batches: TicketBatchEntity[] = [];
      for (const line of before.batches) {
        const fresh = await this.batchRepo.findById(line.batchId, tx);
        if (fresh && fresh.assignedVendorId === vendor.id && OPEN_BATCH_STATUSES.has(fresh.status)) {
          batches.push(fresh);
        }
      }
      if (batches.length === 0) {
        throw new BadRequestError(
          `${vendor.fullName} n'a aucun lot ouvert : il n'y a rien sur quoi enregistrer ce versement`
        );
      }

      // 2. Répartition : d'abord l'argent des tickets déjà vendus (lot le plus ancien d'abord),
      //    puis, s'il reste, un versement d'avance sur les tickets pas encore vendus.
      const allocated = new Map<string, number>();
      let remaining = validated.amountXOF;
      const room = (b: TicketBatchEntity) => Math.max(0, (b.dueAmountXOF || 0) - (allocated.get(b.id) || 0));
      for (const b of batches) {
        if (remaining <= 0) break;
        const owed = Math.max(
          0,
          (soldValueByBatch.get(b.id) || 0) - (b.collectedAmountXOF || 0) - approvedDiscrepancyOf(b)
        );
        const part = Math.min(remaining, owed, room(b));
        if (part > 0) {
          allocated.set(b.id, (allocated.get(b.id) || 0) + part);
          remaining -= part;
        }
      }
      for (const b of batches) {
        if (remaining <= 0) break;
        const part = Math.min(remaining, room(b));
        if (part > 0) {
          allocated.set(b.id, (allocated.get(b.id) || 0) + part);
          remaining -= part;
        }
      }
      if (remaining > 0) {
        const max = validated.amountXOF - remaining;
        throw new BadRequestError(
          `Ce versement dépasse la valeur des tickets confiés à ${vendor.fullName}. Montant maximal accepté : ${formatXOF(max)}`
        );
      }

      const lockOk = await this.uniqueLockRepo.acquireLock('payment_reference', remittanceId, vendor.id, tx);
      if (!lockOk) {
        throw new ConflictError('Ce versement a déjà été enregistré');
      }

      // 3. Écritures
      const now = new Date();
      const allocations: VendorRemittanceAllocation[] = [];
      for (const b of batches) {
        const amount = allocated.get(b.id) || 0;
        if (amount <= 0) continue;
        const newCollected = (b.collectedAmountXOF || 0) + amount;
        const balances = calculateBatchBalances({
          totalNominalValueXOF: b.totalNominalValueXOF,
          collectedAmountXOF: newCollected,
          returnedValueXOF: (b.returnHistory || []).reduce((s, r) => s + r.returnedValueXOF, 0),
          approvedDiscrepancyXOF: approvedDiscrepancyOf(b),
        });
        const record: BatchCollectionRecord = {
          collectionId: generateEntityId('COL'),
          paymentReference: `${remittanceId}-${b.batchNumber}`.toUpperCase(),
          amountXOF: amount,
          collectedAt: now,
          collectedByUserId: context.actorId,
          notes: validated.notes ? `Versement ${remittanceId} : ${validated.notes}` : `Versement ${remittanceId}`,
        };
        await this.batchRepo.update(
          b.id,
          {
            collectedAmountXOF: newCollected,
            dueAmountXOF: balances.dueAmountXOF,
            refundDueAmountXOF: balances.refundDueAmountXOF,
            status: b.status === 'assigned' ? 'in_reconciliation' : b.status,
            collectionHistory: [...(b.collectionHistory || []), record],
          },
          tx,
          b
        );
        allocations.push({ batchId: b.id, batchNumber: b.batchNumber, amountXOF: amount });
      }

      const remittance = await this.cashRepo.createRemittance(
        {
          vendorId: vendor.id,
          vendorName: vendor.fullName,
          amountXOF: validated.amountXOF,
          reference: remittanceId,
          allocations,
          notes: validated.notes || null,
          recordedByUserId: context.actorId,
          recordedByRole: context.actorRole,
          recordedAt: now,
        },
        remittanceId,
        tx
      );

      await this.auditLogRepo.createLog(
        {
          action: 'vendor_cash.remittance_recorded',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'vendor_remittances',
          targetId: remittanceId,
          changes: {
            before: { owedNowXOF: before.owedNowXOF },
            after: { vendorId: vendor.id, amountXOF: validated.amountXOF, allocations },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );

      return { remittance, replay: false };
    });

    const summary = await this.computeVendorSummary(vendor, settings);

    if (!result.replay && this.notificationService && vendor.userId) {
      try {
        await this.notificationService.createNotification({
          recipientRole: 'vendor',
          recipientUserId: vendor.userId,
          type: 'vendor_cash_alert',
          priority: 'normal',
          title: 'Versement enregistré',
          message:
            summary.owedNowXOF > 0
              ? `Votre versement de ${formatXOF(validated.amountXOF)} a été enregistré. Il vous reste ${formatXOF(summary.owedNowXOF)} à verser.`
              : `Votre versement de ${formatXOF(validated.amountXOF)} a été enregistré. Vous êtes à jour.`,
          link: '/vendor/cash',
          eventKey: `vendor_cash:${remittanceId}:recorded`,
          metadata: { vendorId: vendor.id, remittanceId, amountXOF: validated.amountXOF },
        });
      } catch {
        // Le versement est enregistré : une notification manquée ne doit pas le faire échouer
      }
    }

    return { remittance: result.remittance, summary };
  }

  // ---------------------------------------------------------------------------
  // Plafond : nouveaux lots
  // ---------------------------------------------------------------------------

  /**
   * Refuse un nouveau lot pour un vendeur qui a dépassé le plafond, si l'administrateur l'a demandé.
   */
  async assertVendorCanReceiveNewBatch(vendorId: string | null | undefined): Promise<void> {
    if (!vendorId) return;
    const settings = await this.cashRepo.getSettings();
    if (!settings.blockNewBatchesOverCeiling || settings.debtCeilingXOF <= 0) return;
    const vendor = await this.vendorRepo.findById(vendorId);
    if (!vendor) return;
    const summary = await this.computeVendorSummary(vendor, settings);
    if (summary.owedNowXOF >= settings.debtCeilingXOF) {
      throw new BadRequestError(
        `Nouveau lot refusé : ${vendor.fullName} doit encore verser ${formatXOF(summary.owedNowXOF)} (plafond : ${formatXOF(settings.debtCeilingXOF)}). Enregistrez d'abord son versement dans « Caisse des vendeurs ».`
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Alertes
  // ---------------------------------------------------------------------------

  /**
   * Envoie au plus une alerte par jour et par vendeur en retard ou au-dessus du plafond,
   * à l'administration et au vendeur lui-même.
   */
  async runAlerts(now: Date = new Date()): Promise<{ checked: number; alerted: number }> {
    if (!this.notificationService) return { checked: 0, alerted: 0 };
    const settings = await this.cashRepo.getSettings();
    const vendors = await this.vendorRepo.findAll(500);
    const day = now.toISOString().slice(0, 10);
    let checked = 0;
    let alerted = 0;

    for (const vendor of vendors) {
      if (vendor.status === 'archived') continue;
      const summary = await this.computeVendorSummary(vendor, settings, now);
      checked++;
      if (summary.level !== 'plafond_depasse' && summary.level !== 'en_retard') continue;

      const amount = formatXOF(summary.owedNowXOF);
      const since =
        summary.daysSinceLastRemittance !== null
          ? summary.lastRemittanceAt
            ? `dernier versement il y a ${summary.daysSinceLastRemittance} jour(s)`
            : `aucun versement depuis ${summary.daysSinceLastRemittance} jour(s)`
          : '';
      const reason =
        summary.level === 'plafond_depasse'
          ? `dépasse le plafond de ${formatXOF(settings.debtCeilingXOF)}`
          : `n'a pas versé depuis plus de ${settings.maxDaysWithoutRemittance} jour(s)`;

      await this.notificationService.createNotification({
        recipientRole: 'all_admins',
        type: 'vendor_cash_alert',
        priority: summary.level === 'plafond_depasse' ? 'urgent' : 'high',
        title: `${vendor.fullName} doit ${amount}`,
        message: `${vendor.fullName} a vendu des tickets pour ${formatXOF(summary.soldValueXOF)} et doit encore ${amount} : il ${reason}${since ? ` (${since})` : ''}.`,
        link: `/admin/vendor-cash?vendorId=${encodeURIComponent(vendor.id)}`,
        eventKey: `vendor_cash:${vendor.id}:${summary.level}:admin:${day}`,
        metadata: { vendorId: vendor.id, owedNowXOF: summary.owedNowXOF, level: summary.level },
      });

      if (vendor.userId) {
        await this.notificationService.createNotification({
          recipientRole: 'vendor',
          recipientUserId: vendor.userId,
          type: 'vendor_cash_alert',
          priority: 'high',
          title: `Argent à verser : ${amount}`,
          message: `Vos tickets vendus représentent ${amount} qui n'ont pas encore été versés. Merci de faire votre versement au plus vite.`,
          link: '/vendor/cash',
          eventKey: `vendor_cash:${vendor.id}:${summary.level}:vendor:${day}`,
          metadata: { vendorId: vendor.id, owedNowXOF: summary.owedNowXOF, level: summary.level },
        });
      }
      alerted++;
    }

    return { checked, alerted };
  }
}
