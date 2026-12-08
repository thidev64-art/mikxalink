import { Request, Response, NextFunction } from 'express';
import { VendorService } from '../services/vendor.service';
import { WithdrawalService } from '../services/withdrawal.service';
import { MikrotikTicketUsageSyncService } from '../services/mikrotik-ticket-usage-sync.service';
import {
  IVendorRepository,
  IPointOfSaleRepository,
  ITicketBatchRepository,
  ITicketRepository,
  ICommissionRepository,
  ISaleRepository,
} from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { ForbiddenError, NotFoundError } from '../errors/AppError';
import { TicketBatchEntity, TicketEntity } from '../domain/types';

function isVendorTicketAvailable(t: TicketEntity): boolean {
  return (t.status === 'available' || t.status === 'assigned') && !t.firstLoginAt;
}

function isVendorTicketUsed(t: TicketEntity): boolean {
  if (t.status === 'disabled') return false;
  return (
    Boolean(t.firstLoginAt) ||
    t.status === 'active' ||
    t.status === 'sold' ||
    t.status === 'exhausted'
  );
}

function isVendorTicketExpired(t: TicketEntity): boolean {
  return t.status === 'expired' || t.status === 'exhausted';
}

function isVendorTicketDisabled(t: TicketEntity): boolean {
  return t.status === 'disabled';
}

function toIsoSafe(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export class VendorController {
  constructor(
    private vendorService: VendorService,
    private vendorRepo: IVendorRepository,
    private posRepo?: IPointOfSaleRepository,
    private batchRepo?: ITicketBatchRepository,
    private ticketRepo?: ITicketRepository,
    private commissionRepo?: ICommissionRepository,
    private withdrawalService?: WithdrawalService,
    private usageSyncService?: MikrotikTicketUsageSyncService,
    private saleRepo?: ISaleRepository
  ) {}

  listVendors = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);

      if (context.actorRole === 'super_admin' || context.actorRole === 'admin') {
        const vendors = await this.vendorService.listAllVendors(context);
        res.status(200).json({
          success: true,
          data: vendors,
        });
        return;
      }

      if (context.actorRole === 'vendor') {
        const vendor = await this.vendorRepo.findByUserId(context.actorId);
        if (!vendor) {
          res.status(200).json({
            success: true,
            data: [],
          });
          return;
        }

        res.status(200).json({
          success: true,
          data: [vendor],
        });
        return;
      }

      throw new ForbiddenError('Accès non autorisé pour consulter les comptes vendeurs');
    } catch (error) {
      next(error);
    }
  };

  getVendorById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;

      if (id === 'me') {
        const vendor = await this.vendorRepo.findByUserId(context.actorId);
        if (!vendor) {
          throw new NotFoundError('Profil vendeur introuvable pour cet utilisateur');
        }
        res.status(200).json({
          success: true,
          data: vendor,
        });
        return;
      }

      const vendor = await this.vendorService.getVendorById(id, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  createVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorService.createVendor(req.body, context);
      res.status(201).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  updateVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const vendor = await this.vendorService.updateVendor(id, req.body, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  inviteVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const vendor = await this.vendorService.inviteVendor(id, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  verifyInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = req.query.token as string;
      const result = await this.vendorService.verifyInvitation(token);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  acceptInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const { token } = req.body;
      const vendor = await this.vendorService.acceptInvitation(token, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  revokeInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const vendor = await this.vendorService.revokeInvitation(id, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  updateStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const vendor = await this.vendorService.updateStatus(id, req.body, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PAGE 1 — ACCUEIL VENDEUR
   * Indicateurs commerciaux clés, suivi réel d'utilisation MikroTik, solde retraits et activités récentes
   */
  getVendorDashboard = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor) {
        throw new NotFoundError('Profil vendeur introuvable pour ce compte');
      }

      // Dissociation lectures de page vs synchronisation MikroTik :
      // la sync n'est exécutée ici que sur demande explicite (?sync=true), sinon lecture en mémoire de la dernière sync.
      let lastUsageSyncAt: string | null = this.usageSyncService?.getMostRecentSyncAt() ?? null;
      if (this.usageSyncService && req.query.sync === 'true') {
        try {
          const syncReport = await this.usageSyncService.syncRoutersForVendor(vendor.id, {
            force: true,
            minIntervalMs: 30_000,
            timeoutMs: 4_000,
          });
          lastUsageSyncAt = syncReport.syncedAt;
        } catch {
          // Ne jamais bloquer l'espace vendeur en cas de routeur injoignable
        }
      }

      // Lots attribués au vendeur (exclut brouillons/annulés)
      const allVendorBatches = this.batchRepo ? await this.batchRepo.findByVendorId(vendor.id) : [];
      const batches = allVendorBatches.filter(
        (b) => b.status !== 'draft' && b.status !== 'cancelled'
      );
      const batchById = new Map<string, TicketBatchEntity>();
      batches.forEach((b) => batchById.set(b.id, b));

      // Collecter tous les tickets des lots attribués
      const allTickets: TicketEntity[] = [];
      if (this.ticketRepo) {
        for (const batch of batches) {
          const tickets = await this.ticketRepo.findByBatchId(
            batch.id,
            Math.max(batch.quantity || 100, 1000)
          );
          allTickets.push(...tickets);
        }
      }

      const ticketsTotalCount = allTickets.length;
      const availableTickets = allTickets.filter(isVendorTicketAvailable);
      const usedTickets = allTickets.filter(isVendorTicketUsed);
      const ticketsAvailableCount = availableTickets.length;
      const ticketsUsedCount = usedTickets.length;
      const ticketsActiveCount = allTickets.filter((t) => t.status === 'active').length;
      const ticketsOnlineNowCount = allTickets.filter((t) => Boolean(t.isSessionActive)).length;
      const ticketsExpiredCount = allTickets.filter(isVendorTicketExpired).length;
      const ticketsDisabledCount = allTickets.filter(isVendorTicketDisabled).length;

      const availableStockValueXOF = availableTickets.reduce(
        (sum, t) => sum + (t.planSnapshot?.priceAmountXOF || 0),
        0
      );
      const usedTicketsNominalValueXOF = usedTickets.reduce(
        (sum, t) => sum + (t.planSnapshot?.priceAmountXOF || 0),
        0
      );

      // Ventes réellement enregistrées en base par lot du vendeur (requêtes ciblées sans findAll(1000))
      let registeredSalesCount = 0;
      let registeredRevenueXOF = 0;
      if (this.saleRepo && batches.length > 0) {
        try {
          if (typeof this.saleRepo.findByBatchId === 'function') {
            const perBatchSales = await Promise.all(
              batches.slice(0, 50).map((b) => this.saleRepo!.findByBatchId!(b.id))
            );
            const vendorSales = perBatchSales.flat();
            registeredSalesCount = vendorSales.length;
            registeredRevenueXOF = vendorSales.reduce(
              (sum, s) => sum + (s.netAmountXOF || s.nominalAmountXOF || 0),
              0
            );
          } else {
            const allSales = await this.saleRepo.findAll(200);
            const batchIdSet = new Set(batches.map((b) => b.id));
            const vendorSales = allSales.filter((s) => s.batchId && batchIdSet.has(s.batchId));
            registeredSalesCount = vendorSales.length;
            registeredRevenueXOF = vendorSales.reduce(
              (sum, s) => sum + (s.netAmountXOF || s.nominalAmountXOF || 0),
              0
            );
          }
        } catch {
          registeredSalesCount = 0;
          registeredRevenueXOF = 0;
        }
      }

      // Solde financier réel (commissions validées / clôturées uniquement — jamais crédité sur simple login)
      const balance = this.withdrawalService
        ? await this.withdrawalService.getVendorBalance(vendor.id)
        : {
            totalEarnedXOF: 0,
            totalPaidXOF: 0,
            remainingCommissionXOF: 0,
            activeWithdrawalsXOF: 0,
            availableToWithdrawXOF: 0,
          };

      // Gains du jour (commissions générées aujourd'hui)
      const commissions = this.commissionRepo
        ? await this.commissionRepo.findByVendorId(vendor.id)
        : [];
      const todayPrefix = new Date().toISOString().split('T')[0];
      const todayEarningsXOF = commissions
        .filter((c) => c.createdAt && new Date(c.createdAt).toISOString().startsWith(todayPrefix))
        .reduce((sum, c) => sum + (c.amountXOF || 0), 0);

      // Activités récentes réelles (attributions, utilisations détectées, commissions, retraits)
      const withdrawals = this.withdrawalService
        ? await this.withdrawalService.listMyWithdrawals(context)
        : [];

      const activities: Array<{
        id: string;
        type: string;
        title: string;
        description: string;
        amountXOF?: number;
        timestamp: string;
      }> = [];

      // Attributions récentes de lots
      const assignedBatches = [...batches]
        .filter((b) => b.assignedAt || b.createdAt)
        .sort(
          (a, b) =>
            new Date(b.assignedAt || b.createdAt).getTime() -
            new Date(a.assignedAt || a.createdAt).getTime()
        )
        .slice(0, 5);
      for (const b of assignedBatches) {
        activities.push({
          id: `assign-${b.id}`,
          type: 'batch_assigned',
          title: `Stock attribué — Lot ${b.batchNumber}`,
          description: `${b.ticketsGeneratedCount || b.quantity} ticket(s) « ${b.planSnapshot?.planName || 'Forfait Wi-Fi'} »`,
          amountXOF: b.totalNominalValueXOF,
          timestamp: new Date(b.assignedAt || b.createdAt).toISOString(),
        });
      }

      // Utilisations récentes détectées sur MikroTik (sans exposer le code complet du ticket)
      const recentlyUsed = [...usedTickets]
        .filter((t) => Boolean(t.firstLoginAt))
        .sort(
          (a, b) =>
            new Date(b.firstLoginAt as Date).getTime() - new Date(a.firstLoginAt as Date).getTime()
        )
        .slice(0, 5);
      for (const t of recentlyUsed) {
        const b = t.batchId ? batchById.get(t.batchId) : undefined;
        activities.push({
          id: `use-${t.id}`,
          type: 'ticket_used',
          title: 'Ticket utilisé sur MikroTik',
          description: `Forfait ${t.planSnapshot?.planName || 'Wi-Fi'}${b ? ` • Lot ${b.batchNumber}` : ''}`,
          amountXOF: t.planSnapshot?.priceAmountXOF || 0,
          timestamp: new Date(t.firstLoginAt as Date).toISOString(),
        });
      }

      // Commissions récentes
      for (const c of commissions.slice(0, 5)) {
        activities.push({
          id: c.id,
          type: 'commission_earned',
          title: 'Commission acquise',
          description: `Lot ${c.batchId} (${c.ruleSnapshot?.ruleType === 'percentage' ? `${c.ruleSnapshot.ruleValue}%` : 'forfaitaire'})`,
          amountXOF: c.amountXOF,
          timestamp: new Date(c.createdAt).toISOString(),
        });
      }

      // Retraits récents
      for (const w of withdrawals.slice(0, 5)) {
        activities.push({
          id: w.id,
          type: `withdrawal_${w.status}`,
          title: `Demande de retrait (${w.status})`,
          description: `Mobile Money ${w.operator} vers ${w.beneficiaryPhone}`,
          amountXOF: w.amountXOF,
          timestamp: new Date(w.createdAt).toISOString(),
        });
      }

      activities.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

      res.status(200).json({
        success: true,
        data: {
          commissionsAvailableXOF: balance.availableToWithdrawXOF,
          commissionsPendingXOF: balance.activeWithdrawalsXOF,
          commissionsPaidXOF: balance.totalPaidXOF,
          totalEarnedXOF: balance.totalEarnedXOF,
          ticketsTotalCount,
          ticketsAvailableCount,
          ticketsUsedCount,
          ticketsActiveCount,
          ticketsOnlineNowCount,
          ticketsSoldKnownCount: ticketsUsedCount,
          ticketsExpiredCount,
          ticketsDisabledCount,
          availableStockValueXOF,
          usedTicketsNominalValueXOF,
          registeredSalesCount,
          registeredRevenueXOF,
          todayEarningsXOF,
          lastUsageSyncAt,
          vendor: {
            id: vendor.id,
            fullName: vendor.fullName,
            phone: vendor.phone,
            status: vendor.status,
            pointOfSaleIds: vendor.pointOfSaleIds || [],
          },
          recentActivities: activities.slice(0, 12),
        },
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PAGE 2 — MON POINT DE VENTE
   * Informations du point de vente assigné et récapitulatif des lots & stocks
   */
  getMyPointOfSale = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor) {
        throw new NotFoundError('Profil vendeur introuvable');
      }

      if (!this.posRepo) {
        throw new NotFoundError('Gestion des points de vente indisponible');
      }

      const assignedPosList = await this.posRepo.findByVendorId(vendor.id);
      const vendorPosIds = vendor.pointOfSaleIds || [];
      for (const posId of vendorPosIds) {
        if (!assignedPosList.some((p) => p.id === posId)) {
          const directPos = await this.posRepo.findById(posId);
          if (directPos) assignedPosList.push(directPos);
        }
      }

      const batches = this.batchRepo ? await this.batchRepo.findByVendorId(vendor.id) : [];

      const result = await Promise.all(
        assignedPosList.map(async (pos) => {
          const posBatches = batches.filter((b) => b.pointOfSaleId === pos.id);
          let ticketsAvailable = 0;
          let ticketsSold = 0;

          if (this.ticketRepo) {
            for (const batch of posBatches) {
              const tickets = await this.ticketRepo.findByBatchId(batch.id, Math.max(batch.quantity || 100, 1000));
              ticketsAvailable += tickets.filter(isVendorTicketAvailable).length;
              ticketsSold += tickets.filter(isVendorTicketUsed).length;
            }
          }

          return {
            id: pos.id,
            name: pos.name,
            location: pos.location,
            contactPhone: vendor.phone,
            status: pos.status,
            zoneId: pos.zoneId,
            batchesCount: posBatches.length,
            ticketsAvailableCount: ticketsAvailable,
            ticketsSoldCount: ticketsSold,
            batches: posBatches.map((b) => ({
              id: b.id,
              batchNumber: b.batchNumber,
              planName: b.planSnapshot?.planName || 'Forfait Wi-Fi',
              quantity: b.quantity,
              status: b.status,
              unitPriceXOF: b.planSnapshot?.priceAmountXOF || 0,
              totalNominalValueXOF: b.totalNominalValueXOF,
            })),
          };
        })
      );

      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PAGE 3 — MES TICKETS (Gestion complète du stock vendeur, filtres cohérents & historique d'attributions)
   */
  getMyTickets = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor) {
        throw new NotFoundError('Profil vendeur introuvable');
      }

      if (!this.batchRepo || !this.ticketRepo) {
        res.status(200).json({
          success: true,
          data: {
            items: [],
            total: 0,
            page: 1,
            totalPages: 0,
            summary: {
              totalCount: 0,
              availableCount: 0,
              usedCount: 0,
              activeCount: 0,
              onlineNowCount: 0,
              expiredCount: 0,
              disabledCount: 0,
              availableStockValueXOF: 0,
              usedNominalValueXOF: 0,
            },
            attributions: [],
            lastUsageSyncAt: null,
          },
        });
        return;
      }

      // Dissociation lectures de page vs synchronisation MikroTik :
      // exécuté uniquement sur demande explicite (?sync=true), le scheduler gérant l'actualisation en tâche de fond.
      let lastUsageSyncAt: string | null = this.usageSyncService?.getMostRecentSyncAt() ?? null;
      if (this.usageSyncService && req.query.sync === 'true') {
        try {
          const syncReport = await this.usageSyncService.syncRoutersForVendor(vendor.id, {
            force: true,
            minIntervalMs: 30_000,
            timeoutMs: 4_000,
          });
          lastUsageSyncAt = syncReport.syncedAt;
        } catch {
          // Ne jamais bloquer l'affichage du stock si un routeur est temporairement hors ligne
        }
      }

      // Cloisonnement strict : uniquement les lots attribués à ce vendeur
      const allVendorBatches = (await this.batchRepo.findByVendorId(vendor.id)).filter(
        (b) => b.status !== 'draft' && b.status !== 'cancelled'
      );

      const batchById = new Map<string, TicketBatchEntity>();
      const ticketsByBatchId = new Map<string, TicketEntity[]>();
      const allVendorTickets: TicketEntity[] = [];

      for (const batch of allVendorBatches) {
        batchById.set(batch.id, batch);
        const batchTickets = await this.ticketRepo.findByBatchId(
          batch.id,
          Math.max(batch.quantity || 100, 1000)
        );
        ticketsByBatchId.set(batch.id, batchTickets);
        allVendorTickets.push(...batchTickets);
      }

      // Synthèse globale du stock vendeur (indépendante des filtres d'onglet)
      const requestedBatchId = (req.query.batchId as string)?.trim() || '';
      const scopedTickets = requestedBatchId
        ? ticketsByBatchId.get(requestedBatchId) || []
        : allVendorTickets;

      const availableList = scopedTickets.filter(isVendorTicketAvailable);
      const usedList = scopedTickets.filter(isVendorTicketUsed);
      const summary = {
        totalCount: scopedTickets.length,
        availableCount: availableList.length,
        usedCount: usedList.length,
        activeCount: scopedTickets.filter((t) => t.status === 'active').length,
        onlineNowCount: scopedTickets.filter((t) => Boolean(t.isSessionActive)).length,
        expiredCount: scopedTickets.filter(isVendorTicketExpired).length,
        disabledCount: scopedTickets.filter(isVendorTicketDisabled).length,
        availableStockValueXOF: availableList.reduce(
          (sum, t) => sum + (t.planSnapshot?.priceAmountXOF || 0),
          0
        ),
        usedNominalValueXOF: usedList.reduce(
          (sum, t) => sum + (t.planSnapshot?.priceAmountXOF || 0),
          0
        ),
      };

      // Historique des attributions de lots au vendeur
      const attributions = [...allVendorBatches]
        .sort(
          (a, b) =>
            new Date(b.assignedAt || b.createdAt).getTime() -
            new Date(a.assignedAt || a.createdAt).getTime()
        )
        .map((b) => {
          const bTickets = ticketsByBatchId.get(b.id) || [];
          return {
            batchId: b.id,
            batchNumber: b.batchNumber,
            planName: b.planSnapshot?.planName || 'Forfait Wi-Fi',
            unitPriceXOF: b.planSnapshot?.priceAmountXOF || 0,
            quantity: bTickets.length || b.quantity,
            totalNominalValueXOF: b.totalNominalValueXOF,
            assignedAt: toIsoSafe(b.assignedAt || b.createdAt),
            status: b.status,
            availableCount: bTickets.filter(isVendorTicketAvailable).length,
            usedCount: bTickets.filter(isVendorTicketUsed).length,
            expiredCount: bTickets.filter(isVendorTicketExpired).length,
            disabledCount: bTickets.filter(isVendorTicketDisabled).length,
          };
        });

      const status = ((req.query.status as string) || 'all').trim().toLowerCase();
      const search = (req.query.search as string)?.trim().toLowerCase();

      let filtered = scopedTickets;
      if (status && status !== 'all') {
        if (status === 'available') {
          filtered = filtered.filter(isVendorTicketAvailable);
        } else if (status === 'used' || status === 'sold' || status === 'consumed') {
          filtered = filtered.filter(isVendorTicketUsed);
        } else if (status === 'active') {
          filtered = filtered.filter((t) => t.status === 'active');
        } else if (status === 'expired') {
          filtered = filtered.filter(isVendorTicketExpired);
        } else if (status === 'disabled') {
          filtered = filtered.filter(isVendorTicketDisabled);
        } else {
          filtered = filtered.filter((t) => t.status === status);
        }
      }

      if (search) {
        filtered = filtered.filter((t) => {
          const batch = t.batchId ? batchById.get(t.batchId) : undefined;
          return (
            t.code.toLowerCase().includes(search) ||
            (t.planSnapshot?.planName || '').toLowerCase().includes(search) ||
            (batch?.batchNumber || '').toLowerCase().includes(search)
          );
        });
      }

      // Tri intelligent : en mode utilisés, les plus récemment utilisés d'abord ; sinon date création décroissante
      if (status === 'used' || status === 'sold' || status === 'consumed' || status === 'active') {
        filtered.sort(
          (a, b) =>
            new Date(b.firstLoginAt || b.updatedAt || b.createdAt).getTime() -
            new Date(a.firstLoginAt || a.updatedAt || a.createdAt).getTime()
        );
      } else {
        filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const total = filtered.length;
      const startIndex = (page - 1) * limit;
      const paginatedItems = filtered.slice(startIndex, startIndex + limit);

      // Assainissement des données pour la vue vendeur (mot de passe masqué dès qu'utilisé/expiré/désactivé)
      const safeItems = paginatedItems.map((ticket) => {
        const batch = ticket.batchId ? batchById.get(ticket.batchId) : undefined;
        const canShowSecret = isVendorTicketAvailable(ticket);
        return {
          id: ticket.id,
          code: ticket.code,
          password: canShowSecret ? ticket.password : '••••••',
          voucherMode: ticket.voucherMode || (ticket.password === ticket.code ? 'vc' : 'up'),
          planId: ticket.planId,
          planName: ticket.planSnapshot?.planName || 'Forfait Wi-Fi',
          priceAmountXOF: ticket.planSnapshot?.priceAmountXOF || 0,
          durationMinutes: ticket.planSnapshot?.durationMinutes || 0,
          status: ticket.status,
          isUsed: isVendorTicketUsed(ticket),
          batchId: ticket.batchId,
          batchNumber: batch?.batchNumber || null,
          assignedAt: toIsoSafe(batch?.assignedAt || batch?.createdAt || ticket.createdAt),
          firstLoginAt: toIsoSafe(ticket.firstLoginAt),
          lastSeenAt: toIsoSafe(ticket.lastSeenAt),
          expiresAt: toIsoSafe(ticket.expiresAt),
          consumedUptimeSeconds: ticket.consumedUptimeSeconds || 0,
          isSessionActive: Boolean(ticket.isSessionActive),
          sessionsCount: ticket.sessionsCount || (ticket.firstLoginAt ? 1 : 0),
          lastClientIp: ticket.lastClientIp || null,
          createdAt: toIsoSafe(ticket.createdAt) || new Date().toISOString(),
        };
      });

      res.status(200).json({
        success: true,
        data: {
          items: safeItems,
          total,
          page,
          totalPages: Math.ceil(total / limit),
          summary,
          attributions,
          lastUsageSyncAt,
        },
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/v1/vendors/me/tickets/sync
   * Déclenche manuellement une synchronisation immédiate de l'utilisation des tickets du vendeur depuis MikroTik (via mTLS).
   */
  syncMyTicketsUsage = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor) {
        throw new NotFoundError('Profil vendeur introuvable');
      }

      if (!this.usageSyncService) {
        res.status(200).json({
          success: true,
          data: {
            routersChecked: 0,
            routersReachable: 0,
            firstLoginsRecorded: 0,
            sessionsUpdated: 0,
            expiredOrExhausted: 0,
            reports: [],
            syncedAt: new Date().toISOString(),
          },
        });
        return;
      }

      const report = await this.usageSyncService.syncRoutersForVendor(vendor.id, {
        force: false,
        minIntervalMs: 15_000,
        timeoutMs: 6_000,
      });

      res.status(200).json({
        success: true,
        data: report,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PAGE 3 ACTION — VENDRE UN TICKET (Détail sécurisé pour remise client)
   * Affiche le code et les instructions sans valider prématurément la vente comptable.
   */
  getTicketForSale = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor) {
        throw new NotFoundError('Profil vendeur introuvable');
      }

      if (!this.ticketRepo || !this.batchRepo) {
        throw new NotFoundError('Inventaire de tickets indisponible');
      }

      const ticketIdOrCode = req.params.id as string;
      let ticket = await this.ticketRepo.findById(ticketIdOrCode);
      if (!ticket) {
        ticket = await this.ticketRepo.findByCode(ticketIdOrCode);
      }

      if (!ticket) {
        throw new NotFoundError(`Ticket introuvable (${ticketIdOrCode})`);
      }

      if (!ticket.batchId) {
        throw new ForbiddenError('Ce ticket n\'appartient pas à un lot physique');
      }

      // Vérification stricte que le ticket appartient à un lot de ce vendeur
      const batch = await this.batchRepo.findById(ticket.batchId);
      if (!batch || batch.assignedVendorId !== vendor.id) {
        throw new ForbiddenError('Ce ticket n\'appartient pas à vos lots attribués');
      }

      res.status(200).json({
        success: true,
        data: {
          id: ticket.id,
          code: ticket.code,
          password: ticket.password,
          priceAmountXOF: ticket.planSnapshot?.priceAmountXOF || batch.planSnapshot?.priceAmountXOF || 0,
          planName: ticket.planSnapshot?.planName || batch.planSnapshot?.planName || 'Forfait Wi-Fi Hotspot',
          durationMinutes: ticket.planSnapshot?.durationMinutes || 60,
          status: ticket.status,
          batchNumber: batch.batchNumber,
          instructions:
            '1. Connectez-vous au réseau Wi-Fi TikWiFi Hotspot\n2. Ouvrez votre navigateur internet\n3. Entrez le code de connexion ci-dessus\n4. Profitez de votre connexion !',
        },
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PAGE 4 — DEMANDER UN RETRAIT
   */
  requestWithdrawal = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      if (!this.withdrawalService) {
        throw new NotFoundError('Service de gestion des retraits non configuré');
      }
      const result = await this.withdrawalService.requestWithdrawal(req.body, context);
      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PAGE 4 — HISTORIQUE DES RETRAITS DU VENDEUR
   */
  getMyWithdrawals = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      if (!this.withdrawalService) {
        res.status(200).json({
          success: true,
          data: [],
        });
        return;
      }
      const list = await this.withdrawalService.listMyWithdrawals(context);
      res.status(200).json({
        success: true,
        data: list,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PAGE 4 — SOLDE DISPONIBLE VENDEUR
   */
  getMyBalance = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor) {
        throw new NotFoundError('Profil vendeur introuvable');
      }

      if (!this.withdrawalService) {
        res.status(200).json({
          success: true,
          data: {
            totalEarnedXOF: 0,
            totalPaidXOF: 0,
            remainingCommissionXOF: 0,
            activeWithdrawalsXOF: 0,
            availableToWithdrawXOF: 0,
          },
        });
        return;
      }

      const balance = await this.withdrawalService.getVendorBalance(vendor.id);
      res.status(200).json({
        success: true,
        data: balance,
      });
    } catch (error) {
      next(error);
    }
  };

  getVendorWallet = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      if (!this.withdrawalService) {
        throw new NotFoundError('Service de portefeuille vendeur indisponible');
      }
      const wallet = await this.withdrawalService.getVendorWallet(id, context);
      res.status(200).json({
        success: true,
        data: wallet,
      });
    } catch (error) {
      next(error);
    }
  };

  getDependencies = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const report = await this.vendorService.getDependencies(id, context);
      res.status(200).json({
        success: true,
        data: report,
      });
    } catch (error) {
      next(error);
    }
  };

  archiveVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const vendor = await this.vendorService.archiveVendor(id, req.body, context);
      res.status(200).json({
        success: true,
        data: vendor,
      });
    } catch (error) {
      next(error);
    }
  };

  deleteVendor = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const id = req.params.id as string;
      const result = await this.vendorService.deleteVendor(id, context);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  };
}
