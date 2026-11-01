import {
  ITicketBatchRepository,
  ICommissionRepository,
  IVendorRepository,
  ITicketRepository,
  IAuditLogRepository,
  PaginatedResult,
} from '../repositories/interfaces/repository.interfaces';
import {
  TicketBatchEntity,
  TicketBatchStatus,
  AuditLogEntity,
} from '../domain/types';
import {
  DashboardOverviewResponse,
  DashboardFinancialsResponse,
  DashboardBatchesResponse,
  DashboardDiscrepanciesResponse,
  DashboardBatchesQueryInput,
  DashboardDiscrepanciesQueryInput,
  BatchAnomalyDetail,
  DiscrepancyItemDetail,
  VendorDueAmount,
} from '../domain/schemas/dashboard.schema';
import { ExecutionContext } from './interfaces/context.interface';
import { ForbiddenError } from '../errors/AppError';

export interface DashboardServiceOptions {
  paginationPageSize?: number;
}

export class DashboardService {
  private pageSize: number;

  constructor(
    private batchRepo: ITicketBatchRepository,
    private commissionRepo: ICommissionRepository,
    private vendorRepo?: IVendorRepository,
    private ticketRepo?: ITicketRepository,
    private auditLogRepo?: IAuditLogRepository,
    options?: DashboardServiceOptions
  ) {
    this.pageSize = options?.paginationPageSize ?? 500;
  }

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError(
        'Seul le Super Admin est autorisé à consulter les données de supervision administrative'
      );
    }
  }

  /**
   * Charge l'intégralité d'une collection de manière contrôlée et paginée,
   * garantissant qu'aucune entité n'est omise même si la collection dépasse 1 000 documents.
   */
  private async loadAllEntities<T extends { id: string }>(
    repo: {
      findAll(limit?: number): Promise<T[]>;
      findPaginated?(options: { pageSize: number; cursor?: string }): Promise<PaginatedResult<T>>;
    },
    pageSize = 500
  ): Promise<T[]> {
    if (typeof repo.findPaginated === 'function') {
      const all: T[] = [];
      let cursor: string | undefined = undefined;
      let hasMore = true;

      while (hasMore) {
        const page = await repo.findPaginated({ pageSize, cursor });
        all.push(...page.items);
        hasMore = page.hasMore;
        cursor = page.nextCursor || undefined;
      }

      return all;
    }

    return repo.findAll();
  }

  /**
   * Analyse et extrait toutes les anomalies comptables et d'intégrité d'un lot.
   */
  private detectBatchAnomalies(batch: TicketBatchEntity): BatchAnomalyDetail[] {
    const anomalies: BatchAnomalyDetail[] = [];

    // 1. Solde restant dû négatif
    if (batch.dueAmountXOF < 0) {
      anomalies.push({
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        vendorId: batch.assignedVendorId,
        status: batch.status,
        anomalyType: 'negative_due_amount',
        description: `Le solde restant dû est négatif (${batch.dueAmountXOF} FCFA) sans compensation valide`,
      });
    }

    // 2. Sur-encaissement (total collecté net des avoirs + écart > valeur faciale)
    const netCollected = batch.collectedAmountXOF - (batch.refundDueAmountXOF || 0);
    if (netCollected + (batch.discrepancyAmountXOF || 0) > batch.totalNominalValueXOF) {
      anomalies.push({
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        vendorId: batch.assignedVendorId,
        status: batch.status,
        anomalyType: 'overpayment',
        description: `Le cumul net encaissé (${netCollected} FCFA) et des écarts (${batch.discrepancyAmountXOF || 0} FCFA) excède la valeur nominale (${batch.totalNominalValueXOF} FCFA)`,
      });
    }

    // 3. Lot fermé ou soldé avec des déclarations d'écarts encore en attente
    const pendingDiscrepancies = (batch.discrepancyDeclarations || []).filter(
      (d) => d.status === 'pending'
    );
    if (
      (batch.status === 'closed' || batch.status === 'settled') &&
      pendingDiscrepancies.length > 0
    ) {
      anomalies.push({
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        vendorId: batch.assignedVendorId,
        status: batch.status,
        anomalyType: 'closed_with_pending_discrepancy',
        description: `Le lot a été clôturé ou soldé avec ${pendingDiscrepancies.length} déclaration(s) d'écart en attente`,
      });
    }

    // 4. Lot clôturé ou soldé avec un solde restant dû non nul
    if ((batch.status === 'closed' || batch.status === 'settled') && batch.dueAmountXOF > 0) {
      anomalies.push({
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        vendorId: batch.assignedVendorId,
        status: batch.status,
        anomalyType: 'unsettled_debt_on_closed',
        description: `Le lot est au statut "${batch.status}" mais présente encore un solde restant dû impayé (${batch.dueAmountXOF} FCFA)`,
      });
    }

    // 5. Lot soldé avec un avoir vendeur impayé
    const refundPending = (batch.refundDueAmountXOF || 0) - (batch.refundPaidAmountXOF || 0);
    if (batch.status === 'settled' && refundPending > 0) {
      anomalies.push({
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        vendorId: batch.assignedVendorId,
        status: batch.status,
        anomalyType: 'pending_refund_on_settled',
        description: `Le lot est marqué "settled" mais un avoir vendeur de ${refundPending} FCFA n'a pas été remboursé`,
      });
    }

    // 6. Remboursements effectués supérieurs aux avoirs dus
    if ((batch.refundPaidAmountXOF || 0) > (batch.refundDueAmountXOF || 0)) {
      anomalies.push({
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        vendorId: batch.assignedVendorId,
        status: batch.status,
        anomalyType: 'refund_paid_exceeds_due',
        description: `Le montant remboursé (${batch.refundPaidAmountXOF} FCFA) dépasse l'avoir total dû (${batch.refundDueAmountXOF} FCFA)`,
      });
    }

    // 7. Incohérence des compteurs de tickets (vendus + désactivés > quantité)
    if ((batch.ticketsSoldKnownCount || 0) + (batch.ticketsDisabledCount || 0) > batch.quantity) {
      anomalies.push({
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        vendorId: batch.assignedVendorId,
        status: batch.status,
        anomalyType: 'stock_overflow',
        description: `La somme des tickets vendus (${batch.ticketsSoldKnownCount || 0}) et désactivés (${batch.ticketsDisabledCount || 0}) dépasse la quantité totale (${batch.quantity})`,
      });
    }

    return anomalies;
  }

  /**
   * GET /api/v1/admin/dashboard/overview
   * Synthèse globale des opérations, stocks, finances et alertes pour le Super Admin.
   */
  async getOverview(context: ExecutionContext): Promise<DashboardOverviewResponse> {
    this.requireSuperAdmin(context);

    const [batches, commissions] = await Promise.all([
      this.loadAllEntities(this.batchRepo, this.pageSize),
      this.loadAllEntities(this.commissionRepo, this.pageSize),
    ]);

    // 1. Synthèse des lots par statut
    const batchesByStatus: Record<TicketBatchStatus, number> = {
      draft: 0,
      generated: 0,
      assigned: 0,
      in_reconciliation: 0,
      closed: 0,
      settled: 0,
      cancelled: 0,
    };

    let totalNominalValueXOF = 0;
    let totalCollectedAmountXOF = 0;
    let totalDueAmountXOF = 0;
    let totalRefundDueAmountXOF = 0;
    let totalRefundPaidAmountXOF = 0;

    let totalTicketsGenerated = 0;
    let totalTicketsDisabled = 0;
    let totalTicketsReturned = 0;
    let totalTicketsUsed = 0;

    let pendingDiscrepanciesCount = 0;
    let batchesWithAnomaliesCount = 0;

    for (const batch of batches) {
      if (batchesByStatus[batch.status] !== undefined) {
        batchesByStatus[batch.status]++;
      }

      totalNominalValueXOF += batch.totalNominalValueXOF || 0;
      totalCollectedAmountXOF += batch.collectedAmountXOF || 0;

      // Le reste à recouvrer concerne les lots en circulation dans le réseau de vente
      if (
        batch.status === 'assigned' ||
        batch.status === 'in_reconciliation' ||
        (batch.assignedVendorId && batch.status !== 'cancelled' && batch.status !== 'closed' && batch.status !== 'settled')
      ) {
        totalDueAmountXOF += Math.max(0, batch.dueAmountXOF || 0);
      }

      totalRefundDueAmountXOF += batch.refundDueAmountXOF || 0;
      totalRefundPaidAmountXOF += batch.refundPaidAmountXOF || 0;

      totalTicketsGenerated += batch.ticketsGeneratedCount || 0;
      totalTicketsDisabled += batch.ticketsDisabledCount || 0;

      // Tickets retournés enregistrés dans l'historique
      const returnedInBatch = (batch.returnHistory || []).reduce(
        (sum, r) => sum + (r.returnedCount || 0),
        0
      );
      totalTicketsReturned += returnedInBatch;

      // Tickets utilisés (vendus connus, ou actifs + épuisés sans double comptage)
      const usedInBatch = Math.max(
        batch.ticketsSoldKnownCount || 0,
        (batch.ticketsActiveCount || 0) + (batch.ticketsExhaustedCount || 0)
      );
      totalTicketsUsed += usedInBatch;

      // Litiges en attente
      const pendingInBatch = (batch.discrepancyDeclarations || []).filter(
        (d) => d.status === 'pending'
      ).length;
      pendingDiscrepanciesCount += pendingInBatch;

      // Détection anomalies
      const batchAnomalies = this.detectBatchAnomalies(batch);
      if (batchAnomalies.length > 0) {
        batchesWithAnomaliesCount++;
      }
    }

    // Tickets en ligne directs (Mode A) sans scan général de collection
    if (this.ticketRepo) {
      try {
        if (typeof this.ticketRepo.countByOriginType === 'function') {
          const onlineCount = await this.ticketRepo.countByOriginType('online_direct');
          totalTicketsGenerated += onlineCount;
        }
      } catch (_) {}
    }

    // Tickets disponibles : générés - désactivés - utilisés (pour les lots non clôturés/soldés)
    const availableTickets = Math.max(
      0,
      totalTicketsGenerated - totalTicketsDisabled - totalTicketsUsed
    );

    // 2. Synthèse des commissions
    let totalCommissionsEarnedXOF = 0;
    let totalCommissionsPaidXOF = 0;
    let totalCommissionsPendingXOF = 0;

    for (const comm of commissions) {
      totalCommissionsEarnedXOF += comm.amountXOF || 0;
      totalCommissionsPaidXOF += comm.paidAmountXOF || 0;
      totalCommissionsPendingXOF += comm.remainingAmountXOF || 0;
    }

    const totalRefundPendingXOF = Math.max(
      0,
      totalRefundDueAmountXOF - totalRefundPaidAmountXOF
    );

    return {
      batches: {
        total: batches.length,
        byStatus: batchesByStatus,
      },
      tickets: {
        totalGenerated: totalTicketsGenerated,
        available: availableTickets,
        used: totalTicketsUsed, // Transparent : 0 en attente de synchronisation MikroTik en conditions réelles
        disabled: totalTicketsDisabled,
        returned: totalTicketsReturned,
      },
      financials: {
        totalNominalValueXOF,
        totalCollectedAmountXOF,
        totalDueAmountXOF,
        totalRefundDueAmountXOF,
        totalRefundPaidAmountXOF,
        totalRefundPendingXOF,
        totalCommissionsEarnedXOF,
        totalCommissionsPaidXOF,
        totalCommissionsPendingXOF,
      },
      alerts: {
        pendingDiscrepanciesCount,
        batchesWithAnomaliesCount,
      },
    };
  }

  /**
   * GET /api/v1/admin/dashboard/financials
   * Détail financier approfondi : encaissements, créances par vendeur, avoirs et commissions.
   */
  async getFinancials(context: ExecutionContext): Promise<DashboardFinancialsResponse> {
    this.requireSuperAdmin(context);

    const [batches, commissions] = await Promise.all([
      this.loadAllEntities(this.batchRepo, this.pageSize),
      this.loadAllEntities(this.commissionRepo, this.pageSize),
    ]);

    let totalCollectedAmountXOF = 0;
    let collectionsCount = 0;
    let fullyPaidBatchesCount = 0;
    let partiallyPaidBatchesCount = 0;
    let unpaidBatchesCount = 0;

    let totalDueAmountXOF = 0;
    const dueByVendorMap = new Map<
      string,
      { batchCount: number; totalDueAmountXOF: number }
    >();

    let totalRefundDueAmountXOF = 0;
    let totalRefundPaidAmountXOF = 0;
    let refundsCount = 0;
    let batchesWithPendingRefundsCount = 0;

    let approvedDiscrepancyAmountXOF = 0;

    for (const batch of batches) {
      totalCollectedAmountXOF += batch.collectedAmountXOF || 0;
      collectionsCount += (batch.collectionHistory || []).length;

      const isDistributed =
        batch.status === 'assigned' ||
        batch.status === 'in_reconciliation' ||
        batch.status === 'closed' ||
        batch.status === 'settled';

      if (isDistributed) {
        if (batch.collectedAmountXOF > 0 && batch.dueAmountXOF === 0) {
          fullyPaidBatchesCount++;
        } else if (batch.collectedAmountXOF > 0 && batch.dueAmountXOF > 0) {
          partiallyPaidBatchesCount++;
        } else if (batch.collectedAmountXOF === 0 && (batch.status === 'assigned' || batch.status === 'in_reconciliation')) {
          unpaidBatchesCount++;
        }
      }

      // Créances vendeurs actives
      if (
        (batch.status === 'assigned' || batch.status === 'in_reconciliation') &&
        batch.dueAmountXOF > 0
      ) {
        totalDueAmountXOF += batch.dueAmountXOF;

        if (batch.assignedVendorId) {
          const current = dueByVendorMap.get(batch.assignedVendorId) || {
            batchCount: 0,
            totalDueAmountXOF: 0,
          };
          current.batchCount++;
          current.totalDueAmountXOF += batch.dueAmountXOF;
          dueByVendorMap.set(batch.assignedVendorId, current);
        }
      }

      totalRefundDueAmountXOF += batch.refundDueAmountXOF || 0;
      totalRefundPaidAmountXOF += batch.refundPaidAmountXOF || 0;
      refundsCount += (batch.refundHistory || []).length;

      const pendingRefund =
        (batch.refundDueAmountXOF || 0) - (batch.refundPaidAmountXOF || 0);
      if (pendingRefund > 0) {
        batchesWithPendingRefundsCount++;
      }

      approvedDiscrepancyAmountXOF += batch.discrepancyAmountXOF || 0;
    }

    // Enrichissement optionnel des noms des vendeurs
    const dueAmountByVendor: VendorDueAmount[] = [];
    for (const [vendorId, data] of dueByVendorMap.entries()) {
      let vendorName: string | undefined;
      if (this.vendorRepo) {
        try {
          const vendor = await this.vendorRepo.findById(vendorId);
          if (vendor) vendorName = vendor.fullName;
        } catch (_) {}
      }

      dueAmountByVendor.push({
        vendorId,
        vendorName,
        batchCount: data.batchCount,
        totalDueAmountXOF: data.totalDueAmountXOF,
      });
    }

    // Tri des créances par montant décroissant
    dueAmountByVendor.sort((a, b) => b.totalDueAmountXOF - a.totalDueAmountXOF);

    // Synthèse commissions
    let totalCommissionsAmountXOF = 0;
    let totalCommissionsPaidXOF = 0;
    let totalCommissionsPendingXOF = 0;

    const commissionsByStatus = {
      pending_closure: 0,
      payable: 0,
      partially_paid: 0,
      paid_out: 0,
      cancelled: 0,
    };

    for (const comm of commissions) {
      totalCommissionsAmountXOF += comm.amountXOF || 0;
      totalCommissionsPaidXOF += comm.paidAmountXOF || 0;
      totalCommissionsPendingXOF += comm.remainingAmountXOF || 0;

      if (commissionsByStatus[comm.status] !== undefined) {
        commissionsByStatus[comm.status]++;
      }
    }

    const totalRefundPendingXOF = Math.max(
      0,
      totalRefundDueAmountXOF - totalRefundPaidAmountXOF
    );

    return {
      collections: {
        totalCollectedAmountXOF,
        collectionsCount,
        fullyPaidBatchesCount,
        partiallyPaidBatchesCount,
        unpaidBatchesCount,
      },
      receivables: {
        totalDueAmountXOF,
        dueAmountByVendor,
      },
      refunds: {
        totalRefundDueAmountXOF,
        totalRefundPaidAmountXOF,
        totalRefundPendingXOF,
        refundsCount,
        batchesWithPendingRefundsCount,
      },
      commissions: {
        totalCommissionsAmountXOF,
        totalCommissionsPaidXOF,
        totalCommissionsPendingXOF,
        byStatus: commissionsByStatus,
        commissionsCount: commissions.length,
      },
      discrepancies: {
        approvedDiscrepancyAmountXOF,
      },
    };
  }

  /**
   * GET /api/v1/admin/dashboard/batches
   * Supervision des lots physiques, stocks et audit des anomalies.
   */
  async getBatchesSupervision(
    context: ExecutionContext,
    filters?: DashboardBatchesQueryInput
  ): Promise<DashboardBatchesResponse> {
    this.requireSuperAdmin(context);

    let batches = await this.loadAllEntities(this.batchRepo, this.pageSize);

    // Décomptes globaux sur l'ensemble des lots
    const byStatus: Record<TicketBatchStatus, number> = {
      draft: 0,
      generated: 0,
      assigned: 0,
      in_reconciliation: 0,
      closed: 0,
      settled: 0,
      cancelled: 0,
    };

    let totalQuantity = 0;
    let totalGenerated = 0;
    let totalDisabled = 0;
    let totalReturned = 0;

    const allAnomalies: BatchAnomalyDetail[] = [];

    for (const batch of batches) {
      if (byStatus[batch.status] !== undefined) {
        byStatus[batch.status]++;
      }

      totalQuantity += batch.quantity || 0;
      totalGenerated += batch.ticketsGeneratedCount || 0;
      totalDisabled += batch.ticketsDisabledCount || 0;

      const returnedCount = (batch.returnHistory || []).reduce(
        (sum, r) => sum + (r.returnedCount || 0),
        0
      );
      totalReturned += returnedCount;

      const anomalies = this.detectBatchAnomalies(batch);
      if (anomalies.length > 0) {
        allAnomalies.push(...anomalies);
      }
    }

    // Filtrage des anomalies si des filtres sont spécifiés
    let filteredAnomalies = allAnomalies;
    if (filters?.status) {
      filteredAnomalies = filteredAnomalies.filter((a) => a.status === filters.status);
    }
    if (filters?.vendorId) {
      filteredAnomalies = filteredAnomalies.filter((a) => a.vendorId === filters.vendorId);
    }
    if (filters?.hasAnomalies !== undefined) {
      if (filters.hasAnomalies === false) {
        filteredAnomalies = [];
      }
    }

    return {
      summary: {
        totalBatches: batches.length,
        byStatus,
        tickets: {
          totalQuantity,
          totalGenerated,
          totalDisabled,
          totalReturned,
        },
        anomaliesCount: allAnomalies.length,
      },
      anomalies: filteredAnomalies,
    };
  }

  /**
   * GET /api/v1/admin/dashboard/discrepancies
   * Supervision centralisée des déclarations d'écarts et litiges sur les lots.
   */
  async getDiscrepanciesSupervision(
    context: ExecutionContext,
    filters?: DashboardDiscrepanciesQueryInput
  ): Promise<DashboardDiscrepanciesResponse> {
    this.requireSuperAdmin(context);

    let batches = await this.loadAllEntities(this.batchRepo, this.pageSize);

    if (filters?.batchId) {
      batches = batches.filter((b) => b.id === filters.batchId);
    }
    if (filters?.vendorId) {
      batches = batches.filter((b) => b.assignedVendorId === filters.vendorId);
    }

    const allItems: DiscrepancyItemDetail[] = [];

    let totalDeclarations = 0;
    let pendingCount = 0;
    let approvedCount = 0;
    let rejectedCount = 0;
    let pendingAmountXOF = 0;
    let approvedAmountXOF = 0;

    for (const batch of batches) {
      for (const decl of batch.discrepancyDeclarations || []) {
        totalDeclarations++;

        if (decl.status === 'pending') {
          pendingCount++;
          pendingAmountXOF += decl.amountXOF || 0;
        } else if (decl.status === 'approved') {
          approvedCount++;
          approvedAmountXOF += decl.amountXOF || 0;
        } else if (decl.status === 'rejected') {
          rejectedCount++;
        }

        if (!filters?.status || decl.status === filters.status) {
          allItems.push({
            declarationId: decl.declarationId,
            batchId: batch.id,
            batchNumber: batch.batchNumber,
            vendorId: batch.assignedVendorId,
            amountXOF: decl.amountXOF,
            reason: decl.reason,
            declaredByUserId: decl.declaredByUserId,
            declaredByRole: decl.declaredByRole,
            declaredAt: decl.declaredAt,
            status: decl.status,
            reviewedByUserId: decl.reviewedByUserId || null,
            reviewedAt: decl.reviewedAt || null,
            reviewNotes: decl.reviewNotes || null,
          });
        }
      }
    }

    // Tri antéchronologique (les déclarations les plus récentes d'abord)
    allItems.sort((a, b) => new Date(b.declaredAt).getTime() - new Date(a.declaredAt).getTime());

    return {
      summary: {
        totalDeclarations,
        pendingCount,
        approvedCount,
        rejectedCount,
        pendingAmountXOF,
        approvedAmountXOF,
      },
      items: allItems,
    };
  }
  /**
   * Consultation du journal d audit temps reel pour le Super Admin & Admin.
   */
  async getAuditLogs(context: ExecutionContext, limit = 50): Promise<AuditLogEntity[]> {
    this.requireSuperAdmin(context);
    if (!this.auditLogRepo) {
      return [];
    }
    return this.auditLogRepo.findRecent(limit);
  }
}
