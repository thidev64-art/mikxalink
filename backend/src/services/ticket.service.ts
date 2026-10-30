import {
  ITicketRepository,
  ITicketBatchRepository,
  IPlanRepository,
  IUniqueLockRepository,
  IAuditLogRepository,
} from '../repositories/interfaces/repository.interfaces';
import {
  TicketEntity,
  PlanSnapshot,
  VoucherMode,
} from '../domain/types';
import { ExecutionContext } from './interfaces/context.interface';
import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
} from '../errors/AppError';
import {
  generateEntityId,
  generateTicketCode,
  generateTicketPassword,
} from '../domain/utils/id-generator';

export interface GenerateTicketsInput {
  codeLength?: number;
  ticketPrefix?: string | null;
  voucherMode?: VoucherMode;
}

export class TicketService {
  constructor(
    private ticketRepo: ITicketRepository,
    private batchRepo: ITicketBatchRepository,
    private planRepo: IPlanRepository,
    private uniqueLockRepo: IUniqueLockRepository,
    private auditLogRepo: IAuditLogRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin') {
      throw new ForbiddenError(
        'Seul le Super Admin est autorisé à générer des tickets Hotspot'
      );
    }
  }

  /**
   * Génère les tickets physiques pour un lot au statut 'draft'.
   * - Vérifie l'état du lot.
   * - Produit des codes aléatoires sécurisés selon la longueur, le préfixe et le mode choisis.
   * - Exclut les caractères ambigus pour une lisibilité optimale sur ticket imprimé.
   * - Réserve un verrou d'unicité durable pour chaque code avec boucle de réessai anti-collision.
   * - Rattache chaque ticket au lot et sauvegarde son état initial 'available'.
   * - Met à jour le lot au statut 'generated' avec le décompte exact des tickets créés.
   */
  async generateTicketsForBatch(
    batchId: string,
    context: ExecutionContext,
    options?: GenerateTicketsInput
  ): Promise<TicketEntity[]> {
    this.requireSuperAdmin(context);

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (batch.status !== 'draft' && batch.status !== 'generated') {
      throw new BadRequestError(
        `Impossible de générer des tickets pour un lot au statut "${batch.status}". Le lot doit être au statut "draft"`
      );
    }

    if (!batch.pointOfSaleId) {
      throw new BadRequestError(
        `Le lot "${batchId}" n'a pas de point de vente d'origine. Tout lot physique doit être rattaché à un point de vente`
      );
    }

    if (batch.quantity <= 0 || batch.quantity > 1000) {
      throw new BadRequestError(
        `La quantité de tickets du lot (${batch.quantity}) est invalide (doit être comprise entre 1 et 1000)`
      );
    }

    // Détermination des options de génération (priorité aux options passées, sinon celles du lot, sinon défauts)
    const codeLength =
      options?.codeLength ??
      batch.batchGenerationOptions?.codeLength ??
      6;
    const ticketPrefix =
      options?.ticketPrefix !== undefined
        ? (options.ticketPrefix ? options.ticketPrefix.trim().toUpperCase() : null)
        : (batch.batchGenerationOptions?.ticketPrefix ?? null);
    const voucherMode: VoucherMode =
      options?.voucherMode ??
      batch.batchGenerationOptions?.voucherMode ??
      'vc';

    if (codeLength < 3 || codeLength > 16) {
      throw new BadRequestError(
        `La longueur du code ticket (${codeLength}) doit être comprise entre 3 et 16 caractères`
      );
    }

    // Réservation du verrou d'opération de génération sur le lot pour empêcher les exécutions concurrentes
    const isGenerationLocked = await this.uniqueLockRepo.acquireLock(
      'batch_generation',
      batch.id,
      context.actorId
    );
    if (!isGenerationLocked) {
      throw new ConflictError(
        `Une opération de génération de tickets est déjà en cours pour le lot "${batch.id}"`
      );
    }

    try {
      // 1. Contrôle physique des tickets déjà enregistrés dans le dépôt (reprise après coupure ou échec partiel)
      // Ne jamais considérer ticketsGeneratedCount comme une preuve suffisante sans vérifier les tickets réels
      const existingTickets = await this.ticketRepo.findByBatchId(batch.id, batch.quantity);

      // Si tous les tickets du lot ont déjà été créés et persistés, transition idempotente
      if (existingTickets.length >= batch.quantity) {
        if (batch.status === 'draft') {
          await this.batchRepo.update(batch.id, {
            ticketsGeneratedCount: existingTickets.length,
            status: 'generated',
            batchGenerationOptions: {
              codeLength,
              ticketPrefix,
              voucherMode,
            },
          });
        }
        return existingTickets;
      }

      // Si le lot a déjà été marqué 'generated' mais n'a pas tous ses tickets persistés, rejeter
      if (batch.status !== 'draft') {
        throw new BadRequestError(
          `Impossible de compléter la génération pour un lot au statut "${batch.status}". Le lot doit être au statut "draft"`
        );
      }

      const createdTickets: TicketEntity[] = [...existingTickets];
      const persistedTicketCodes = new Set<string>(existingTickets.map((t) => t.code));
      const newlyAcquiredLocks: { code: string; ticketId: string }[] = [];
      const CHUNK_SIZE = 50;

      try {
        for (let i = existingTickets.length; i < batch.quantity; i++) {
          let code = '';
          let ticketId = '';
          let lockAcquired = false;

          // Boucle de réessai cryptographique anti-collision (jusqu'à 10 tentatives par ticket)
          for (let attempt = 0; attempt < 10; attempt++) {
            code = generateTicketCode(codeLength, ticketPrefix || '');
            ticketId = generateEntityId('TCK');

            // Vérification préalable en mémoire/repo pour fail-fast
            const existingTicket = await this.ticketRepo.findByCode(code);
            if (existingTicket) {
              continue; // Collision locale, réessai
            }

            // Réservation formelle du verrou d'unicité
            lockAcquired = await this.uniqueLockRepo.acquireLock(
              'ticket_code',
              code,
              ticketId
            );
            if (lockAcquired) {
              newlyAcquiredLocks.push({ code, ticketId });
              break;
            }
          }

          if (!lockAcquired) {
            throw new ConflictError(
              `Collision d'identifiant critique : impossible de générer un code de ticket unique après plusieurs tentatives (ticket #${i + 1}/${batch.quantity})`
            );
          }

          // Mode 'vc' (Username = Password) ou mode 'up' (Username + Password distinct numérique)
          let password = code;
          if (voucherMode === 'up') {
            // Mot de passe numérique lisible (6 chiffres sans 0 ni 1 conforme à randN Mikhmon)
            password = generateTicketPassword(6, true);
          }

          const ticketData: Omit<TicketEntity, 'id' | 'createdAt' | 'updatedAt'> = {
            code,
            password,
            planId: batch.planId,
            planSnapshot: batch.planSnapshot,
            originType: 'physical_batch',
            batchId: batch.id,
            originPointOfSaleId: batch.pointOfSaleId, // Immuable dès la création du ticket
            status: 'available',
            firstLoginAt: null,
            firstLoginRouterId: null,
            lastSeenAt: null,
            expiresAt: null,
            consumedUptimeSeconds: 0,
            macAddress: null,
          };

          try {
            const created = await this.ticketRepo.create(ticketData, ticketId);
            persistedTicketCodes.add(code);
            createdTickets.push(created);
          } catch (createErr) {
            // Si l'insertion échoue, libérer immédiatement ce verrou précis non persisté
            try {
              await this.uniqueLockRepo.releaseLock('ticket_code', code, ticketId);
            } catch (_) {}
            throw createErr;
          }

          // Enregistrement de l'état d'avancement par blocs (chunks) de 50 tickets
          if ((createdTickets.length % CHUNK_SIZE === 0) || (createdTickets.length === batch.quantity)) {
            await this.batchRepo.update(batch.id, {
              ticketsGeneratedCount: createdTickets.length,
            });
          }
        }

        // Mise à jour finale de l'état du lot : transition vers 'generated'
        await this.batchRepo.update(batch.id, {
          ticketsGeneratedCount: createdTickets.length,
          status: 'generated',
          batchGenerationOptions: {
            codeLength,
            ticketPrefix,
            voucherMode,
          },
        });

        await this.auditLogRepo.createLog({
          action: 'batch.generate_tickets',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'ticket_batches',
          targetId: batch.id,
          changes: {
            after: {
              ticketsGeneratedCount: createdTickets.length,
              codeLength,
              ticketPrefix,
              voucherMode,
              status: 'generated',
            },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        });

        return createdTickets;
      } catch (error) {
        // En cas d'échec, ne libérer QUE les verrous des tickets qui n'ont PAS été persistés !
        // Un ticket déjà persisté en base CONSERVE impérativement son verrou d'unicité.
        for (const item of newlyAcquiredLocks) {
          if (!persistedTicketCodes.has(item.code)) {
            try {
              await this.uniqueLockRepo.releaseLock('ticket_code', item.code, item.ticketId);
            } catch (_) {
              // Ignorer les erreurs de nettoyage
            }
          }
        }
        throw error;
      }
    } finally {
      try {
        await this.uniqueLockRepo.releaseLock('batch_generation', batch.id);
      } catch (_) {
        // Ignorer les erreurs de libération du verrou de génération
      }
    }
  }

  /**
   * Génération unitaire d'un ticket acheté en ligne directe (Mode A).
   * Totalement isolé des stocks physiques de points de vente.
   */
  async generateOnlineTicket(
    planId: string,
    context: ExecutionContext,
    options?: GenerateTicketsInput
  ): Promise<TicketEntity> {
    const plan = await this.planRepo.findById(planId);
    if (!plan) {
      throw new NotFoundError(`Forfait introuvable avec l'identifiant ${planId}`);
    }

    if (plan.status !== 'active') {
      throw new BadRequestError(`Le forfait "${plan.name}" n'est pas actif`);
    }

    if (!plan.availableOnline) {
      throw new BadRequestError(
        `Le forfait "${plan.name}" n'est pas disponible pour la vente directe en ligne`
      );
    }

    const codeLength = options?.codeLength ?? 8;
    const ticketPrefix = options?.ticketPrefix ? options.ticketPrefix.trim().toUpperCase() : 'ONL-';
    const voucherMode = options?.voucherMode ?? 'vc';

    let code = '';
    let ticketId = '';
    let lockAcquired = false;

    for (let attempt = 0; attempt < 10; attempt++) {
      code = generateTicketCode(codeLength, ticketPrefix);
      ticketId = generateEntityId('TCK');

      const existing = await this.ticketRepo.findByCode(code);
      if (existing) continue;

      lockAcquired = await this.uniqueLockRepo.acquireLock('ticket_code', code, ticketId);
      if (lockAcquired) break;
    }

    if (!lockAcquired) {
      throw new ConflictError(
        'Impossible de réserver un code de ticket en ligne unique après plusieurs tentatives'
      );
    }

    let password = code;
    if (voucherMode === 'up') {
      password = generateTicketPassword(6, true);
    }

    const planSnapshot: PlanSnapshot = {
      planId: plan.id,
      planName: plan.name,
      priceAmountXOF: plan.priceAmountXOF,
      timeAccountingMode: plan.timeAccountingMode,
      durationMinutes: plan.durationMinutes,
      calendarExpiryAfterFirstLoginMinutes: plan.calendarExpiryAfterFirstLoginMinutes,
      rateLimit: plan.rateLimit,
      mikrotikProfile: plan.mikrotikProfile,
      dataLimitBytes: plan.dataLimitBytes,
      expirationMode: plan.expirationMode,
      lockToMacOnFirstLogin: plan.lockToMacOnFirstLogin,
      sharedUsers: plan.sharedUsers,
    };

    const ticketData: Omit<TicketEntity, 'id' | 'createdAt' | 'updatedAt'> = {
      code,
      password,
      planId: plan.id,
      planSnapshot,
      originType: 'online_direct',
      batchId: null,
      originPointOfSaleId: null,
      status: 'available',
      firstLoginAt: null,
      firstLoginRouterId: null,
      lastSeenAt: null,
      expiresAt: null,
      consumedUptimeSeconds: 0,
      macAddress: null,
    };

    let created: TicketEntity;
    try {
      created = await this.ticketRepo.create(ticketData, ticketId);
    } catch (createErr) {
      try {
        await this.uniqueLockRepo.releaseLock('ticket_code', code, ticketId);
      } catch (_) {}
      throw createErr;
    }

    await this.auditLogRepo.createLog({
      action: 'ticket.generate_online',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'tickets',
      targetId: created.id,
      changes: {
        after: {
          code: created.code,
          planId: plan.id,
          originType: 'online_direct',
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return created;
  }

  /**
   * Consultation des tickets d'un lot avec contrôle d'accès.
   */
  async getTicketsByBatchId(
    batchId: string,
    context: ExecutionContext
  ): Promise<TicketEntity[]> {
    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    if (context.actorRole === 'vendor') {
      if (batch.assignedVendorId !== context.actorId) {
        throw new ForbiddenError(
          'Un revendeur ne peut consulter que les tickets des lots qui lui sont attribués'
        );
      }
    } else if (context.actorRole !== 'super_admin' && context.actorRole !== 'system') {
      throw new ForbiddenError('Accès non autorisé aux tickets du lot');
    }

    return this.ticketRepo.findByBatchId(batch.id);
  }

  /**
   * Consultation d'un ticket par son code unique.
   */
  async getTicketByCode(
    code: string,
    _context: ExecutionContext
  ): Promise<TicketEntity | null> {
    return this.ticketRepo.findByCode(code.trim().toUpperCase());
  }
}
