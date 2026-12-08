import { Request, Response, NextFunction } from 'express';
import { VendorService } from '../services/vendor.service';
import { WithdrawalService } from '../services/withdrawal.service';
import {
  IVendorRepository,
  IPointOfSaleRepository,
  ITicketBatchRepository,
  ITicketRepository,
  ICommissionRepository,
} from '../repositories/interfaces/repository.interfaces';
import { getExecutionContext } from './context.helper';
import { ForbiddenError, NotFoundError } from '../errors/AppError';
import { TicketEntity } from '../domain/types';

export class VendorController {
  constructor(
    private vendorService: VendorService,
    private vendorRepo: IVendorRepository,
    private posRepo?: IPointOfSaleRepository,
    private batchRepo?: ITicketBatchRepository,
    private ticketRepo?: ITicketRepository,
    private commissionRepo?: ICommissionRepository,
    private withdrawalService?: WithdrawalService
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
   * Indicateurs commerciaux clés, gains du jour, solde retraits et activités récentes
   */
  getVendorDashboard = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const context = getExecutionContext(req);
      const vendor = await this.vendorRepo.findByUserId(context.actorId);
      if (!vendor) {
        throw new NotFoundError('Profil vendeur introuvable pour ce compte');
      }

      // Lots assignés au vendeur
      const batches = this.batchRepo ? await this.batchRepo.findByVendorId(vendor.id) : [];

      // Collecter tous les tickets des lots attribués
      const allTickets: TicketEntity[] = [];
      if (this.ticketRepo) {
        for (const batch of batches) {
          const tickets = await this.ticketRepo.findByBatchId(batch.id, Math.max(batch.quantity || 100, 1000));
          allTickets.push(...tickets);
        }
      }

      const ticketsAvailableCount = allTickets.filter((t) => t.status === 'available').length;
      const ticketsActiveCount = allTickets.filter((t) => t.status === 'active').length;
      const ticketsSoldKnownCount = allTickets.filter((t) => t.status === 'sold' || t.status === 'exhausted').length;
      const ticketsExpiredCount = allTickets.filter((t) => t.status === 'expired').length;

      // Solde financier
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
      const commissions = this.commissionRepo ? await this.commissionRepo.findByVendorId(vendor.id) : [];
      const todayPrefix = new Date().toISOString().split('T')[0];
      const todayEarningsXOF = commissions
        .filter((c) => c.createdAt && new Date(c.createdAt).toISOString().startsWith(todayPrefix))
        .reduce((sum, c) => sum + (c.amountXOF || 0), 0);

      // Activités récentes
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

      // Commissions récentes
      for (const c of commissions.slice(0, 5)) {
        activities.push({
          id: c.id,
          type: 'commission_earned',
          title: 'Commission encaissée',
          description: `Vente sur forfait (${c.ruleSnapshot?.ruleType === 'percentage' ? `${c.ruleSnapshot.ruleValue}%` : 'forfaitaire'})`,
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
          ticketsAvailableCount,
          ticketsActiveCount,
          ticketsSoldKnownCount,
          ticketsExpiredCount,
          todayEarningsXOF,
          vendor: {
            id: vendor.id,
            fullName: vendor.fullName,
            phone: vendor.phone,
            status: vendor.status,
            pointOfSaleIds: vendor.pointOfSaleIds || [],
          },
          recentActivities: activities.slice(0, 10),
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
              ticketsAvailable += tickets.filter((t) => t.status === 'available').length;
              ticketsSold += tickets.filter((t) => t.status === 'sold' || t.status === 'exhausted').length;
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
   * PAGE 3 — MES TICKETS (Inventaire & Recherche)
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
          data: { items: [], total: 0, page: 1, totalPages: 0 },
        });
        return;
      }

      let batches = await this.batchRepo.findByVendorId(vendor.id);
      const requestedBatchId = req.query.batchId as string;
      if (requestedBatchId) {
        batches = batches.filter((b) => b.id === requestedBatchId);
      }

      const allTickets: TicketEntity[] = [];
      for (const batch of batches) {
        const batchTickets = await this.ticketRepo.findByBatchId(batch.id, Math.max(batch.quantity || 100, 1000));
        allTickets.push(...batchTickets);
      }

      const status = req.query.status as string;
      const search = (req.query.search as string)?.trim().toLowerCase();

      let filtered = allTickets;
      if (status && status !== 'all') {
        filtered = filtered.filter((t) => t.status === status);
      }

      if (search) {
        filtered = filtered.filter((t) => t.code.toLowerCase().includes(search));
      }

      // Tri par date décroissante
      filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const total = filtered.length;
      const startIndex = (page - 1) * limit;
      const paginatedItems = filtered.slice(startIndex, startIndex + limit);

      // Assainissement des données pour la vue vendeur (masque password si consommé/expiré)
      const safeItems = paginatedItems.map((ticket) => ({
        id: ticket.id,
        code: ticket.code,
        password: ['available', 'assigned'].includes(ticket.status) ? ticket.password : '••••••',
        planId: ticket.planId,
        planName: ticket.planSnapshot?.planName || 'Forfait Wi-Fi',
        priceAmountXOF: ticket.planSnapshot?.priceAmountXOF || 0,
        durationMinutes: ticket.planSnapshot?.durationMinutes || 0,
        status: ticket.status,
        batchId: ticket.batchId,
        firstLoginAt: ticket.firstLoginAt,
        expiresAt: ticket.expiresAt,
        createdAt: ticket.createdAt,
      }));

      res.status(200).json({
        success: true,
        data: {
          items: safeItems,
          total,
          page,
          totalPages: Math.ceil(total / limit),
        },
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
