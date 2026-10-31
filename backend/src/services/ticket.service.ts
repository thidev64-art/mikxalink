import {
  ITicketRepository,
  ITicketBatchRepository,
  IPlanRepository,
  IUniqueLockRepository,
  IAuditLogRepository,
  ISaleRepository,
  ITransactionRunner,
  IVendorRepository,
  TransactionContext,
} from '../repositories/interfaces/repository.interfaces';
import {
  TicketEntity,
  TicketBatchEntity,
  SaleEntity,
  PlanSnapshot,
  VoucherMode,
  TicketStatus,
} from '../domain/types';
import { ExecutionContext } from './interfaces/context.interface';
import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
  ConflictError,
  InternalServerError,
} from '../errors/AppError';
import {
  generateEntityId,
  generateTicketCode,
  generateTicketPassword,
} from '../domain/utils/id-generator';
import {
  computeTicketExpiration,
  isTicketExpired,
} from '../domain/utils/accounting.utils';
import {
  recordTicketFirstLoginSchema,
  recordTicketSessionUpdateSchema,
  expireOrExhaustTicketSchema,
  RecordTicketFirstLoginInput,
  RecordTicketSessionUpdateInput,
  ExpireOrExhaustTicketInput,
} from '../domain/schemas/ticket.schema';
import {
  listBatchTicketsQuerySchema,
  ListBatchTicketsQueryInput,
} from '../domain/schemas/batch.schema';
import { createSaleSchema } from '../domain/schemas/sale.schema';

export interface GenerateTicketsInput {
  codeLength?: number;
  ticketPrefix?: string | null;
  voucherMode?: VoucherMode;
}

export interface RecordTicketFirstLoginResult {
  ticket: TicketEntity;
  sale: SaleEntity | null;
  batch: TicketBatchEntity | null;
  idempotentReplay: boolean;
}

export interface ExpireOrExhaustTicketResult {
  ticket: TicketEntity;
  batch: TicketBatchEntity | null;
  transitioned: boolean;
  previousStatus: TicketStatus;
}

export interface BatchTicketPublicItem {
  id: string;
  code: string;
  password: string | null;
  planId: string;
  planName: string;
  priceAmountXOF: number;
  timeAccountingMode: 'calendar_validity' | 'accumulated_uptime';
  durationMinutes: number;
  originType: 'physical_batch' | 'online_direct';
  batchId: string | null;
  originPointOfSaleId: string | null;
  status: TicketStatus;
  firstLoginAt: Date | null;
  lastSeenAt: Date | null;
  expiresAt: Date | null;
  consumedUptimeSeconds: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaginatedBatchTicketsResult {
  batchId: string;
  batchNumber: string;
  batchStatus: string;
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
  items: BatchTicketPublicItem[];
}

export class TicketService {
  constructor(
    private ticketRepo: ITicketRepository,
    private batchRepo: ITicketBatchRepository,
    private planRepo: IPlanRepository,
    private uniqueLockRepo: IUniqueLockRepository,
    private auditLogRepo: IAuditLogRepository,
    private saleRepo?: ISaleRepository,
    private transactionRunner?: ITransactionRunner,
    private vendorRepo?: IVendorRepository
  ) {}

  private requireSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'super_admin') {
      throw new ForbiddenError(
        'Seul le Super Admin est autorisé à générer des tickets Hotspot'
      );
    }
  }

  private requireSystemOrSuperAdmin(context: ExecutionContext): void {
    if (context.actorRole !== 'system' && context.actorRole !== 'super_admin') {
      throw new ForbiddenError(
        'Opération réservée au moteur système interne ou au Super Admin'
      );
    }
  }

  /**
   * Exécute une opération dans une transaction Firestore atomique si un TransactionRunner
   * est disponible. En production (NODE_ENV === 'production'), l'absence de TransactionRunner
   * lève une erreur explicite.
   */
  private async executeTx<T>(fn: (tx?: TransactionContext) => Promise<T>): Promise<T> {
    if (this.transactionRunner) {
      return this.transactionRunner.runTransaction(fn);
    }
    if (process.env.NODE_ENV === 'production') {
      throw new InternalServerError(
        'Configuration critique manquante : TransactionRunner Firestore obligatoire en production pour les opérations sur le cycle de vie des tickets'
      );
    }
    return fn(undefined);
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
   * Enregistre de manière atomique et idempotente la première connexion réseau d'un ticket.
   * Règle fondamentale :
   * - Pour un ticket physique ('physical_batch'), la première connexion déclenche la vente physique
   *   automatique unique (SaleEntity 'vendor_batch_cash', paymentId: null) et incrémente les compteurs
   *   du lot d'origine (ticketsSoldKnownCount + 1, ticketsActiveCount + 1).
   * - L'origine commerciale (originPointOfSaleId) est immuable et ne change jamais, même si firstLoginRouterId
   *   désigne un autre routeur du réseau.
   * - Pour un ticket en ligne ('online_direct'), met à jour firstLoginAt, expiresAt et status ('active')
   *   sans créer de seconde vente ni de commission vendeur.
   * - Strictement idempotent face aux doublons, appels concurrents ou rejeux après coupure.
   */
  async recordTicketFirstLogin(
    input: RecordTicketFirstLoginInput,
    context: ExecutionContext
  ): Promise<RecordTicketFirstLoginResult> {
    this.requireSystemOrSuperAdmin(context);
    const validated = recordTicketFirstLoginSchema.parse(input);

    return this.executeTx(async (tx) => {
      // -----------------------------------------------------------------
      // PHASE 1 : LECTURES TRANSACTIONNELLES PRÉALABLES (Reads before writes)
      // -----------------------------------------------------------------
      let ticket: TicketEntity | null = null;
      if (validated.ticketId) {
        ticket = await this.ticketRepo.findById(validated.ticketId, tx);
      } else if (validated.ticketCode) {
        ticket = await this.ticketRepo.findByCode(validated.ticketCode.trim().toUpperCase(), tx);
      }

      if (!ticket) {
        const ref = validated.ticketId || validated.ticketCode;
        throw new NotFoundError(`Ticket introuvable (${ref})`);
      }

      if (
        validated.ticketId &&
        validated.ticketCode &&
        ticket.code.toUpperCase() !== validated.ticketCode.trim().toUpperCase()
      ) {
        throw new BadRequestError(
          `Incohérence d'identification : le ticketId "${validated.ticketId}" ne correspond pas au code "${validated.ticketCode}"`
        );
      }

      const deterministicSaleId = `SALE-TCK-${ticket.id}`;
      let batch: TicketBatchEntity | null = null;
      let existingSale: SaleEntity | null = null;

      if (ticket.originType === 'physical_batch') {
        if (!ticket.batchId || !ticket.originPointOfSaleId) {
          throw new BadRequestError(
            `Le ticket physique "${ticket.code}" est invalide : batchId et originPointOfSaleId sont obligatoires`
          );
        }

        batch = await this.batchRepo.findById(ticket.batchId, tx);
        if (!batch) {
          throw new NotFoundError(
            `Lot d'origine introuvable (${ticket.batchId}) pour le ticket "${ticket.code}"`
          );
        }

        if (this.saleRepo) {
          existingSale = await this.saleRepo.findById(deterministicSaleId, tx);
          if (!existingSale && typeof this.saleRepo.findByTicketId === 'function') {
            existingSale = await this.saleRepo.findByTicketId(ticket.id, tx);
          }
        }
      } else if (ticket.originType === 'online_direct') {
        if (this.saleRepo && typeof this.saleRepo.findByTicketId === 'function') {
          existingSale = await this.saleRepo.findByTicketId(ticket.id, tx);
        }
      }

      // -----------------------------------------------------------------
      // PHASE 2 : VALIDATIONS MÉTIER SUR L'ÉTAT DU TICKET ET DU LOT
      // -----------------------------------------------------------------
      if (ticket.status === 'disabled') {
        throw new ConflictError(
          `Connexion refusée : le ticket "${ticket.code}" est désactivé ou retourné`
        );
      }

      if (batch) {
        const isReturnedInHistory = (batch.returnHistory || []).some(
          (r) =>
            (r.returnedTicketIds && r.returnedTicketIds.includes(ticket!.id)) ||
            (r.returnedTicketCodes &&
              r.returnedTicketCodes.includes(ticket!.code.toUpperCase()))
        );
        if (isReturnedInHistory) {
          throw new ConflictError(
            `Connexion refusée : le ticket "${ticket.code}" figure dans l'historique des invendus retournés du lot "${batch.batchNumber}"`
          );
        }

        if (batch.status === 'draft' || batch.status === 'cancelled') {
          throw new BadRequestError(
            `Connexion refusée : le lot "${batch.batchNumber}" est au statut "${batch.status}" et n'autorise pas l'activation de tickets`
          );
        }

        if (ticket.originPointOfSaleId !== batch.pointOfSaleId) {
          throw new ConflictError(
            `Incohérence critique d'origine : le point de vente du ticket (${ticket.originPointOfSaleId}) diffère de celui du lot (${batch.pointOfSaleId})`
          );
        }
      }

      // -----------------------------------------------------------------
      // PHASE 3 : CONTRÔLE D'IDEMPOTENCE ET VERROUILLAGE TRANSACTIONNEL
      // -----------------------------------------------------------------
      const isAlreadyLoggedIn = ticket.firstLoginAt !== null;
      const isSaleComplete =
        ticket.originType !== 'physical_batch' || !this.saleRepo || existingSale !== null;

      if (isAlreadyLoggedIn && isSaleComplete) {
        // Rejeu idempotent intégral : aucune écriture supplémentaire, aucun doublon
        return {
          ticket,
          sale: existingSale,
          batch,
          idempotentReplay: true,
        };
      }

      if (ticket.status === 'expired' || ticket.status === 'exhausted') {
        throw new ConflictError(
          `Connexion refusée : le ticket "${ticket.code}" est déjà au statut terminal "${ticket.status}"`
        );
      }

      // Acquisition du verrou durable d'unicité de première connexion (tx.get puis tx.set)
      const lockAcquired = await this.uniqueLockRepo.acquireLock(
        'ticket_first_login',
        ticket.id,
        ticket.id,
        tx
      );

      if (!lockAcquired && isAlreadyLoggedIn && isSaleComplete) {
        return {
          ticket,
          sale: existingSale,
          batch,
          idempotentReplay: true,
        };
      }

      if (!lockAcquired && !isAlreadyLoggedIn && existingSale !== null) {
        // Cas où une vente déterministe existe déjà et le verrou est acquis
        return {
          ticket,
          sale: existingSale,
          batch,
          idempotentReplay: true,
        };
      }

      // -----------------------------------------------------------------
      // PHASE 4 : ÉCRITURES ATOMIQUES (Writes only after all reads)
      // -----------------------------------------------------------------
      const effectiveFirstLoginAt = ticket.firstLoginAt ?? validated.observedAt;
      const computedExpiresAt = computeTicketExpiration(
        ticket.planSnapshot,
        effectiveFirstLoginAt
      );
      const effectiveMac = validated.macAddress || ticket.macAddress || null;

      const updatedTicket = await this.ticketRepo.update(
        ticket.id,
        {
          status: 'active',
          firstLoginAt: effectiveFirstLoginAt,
          firstLoginRouterId: ticket.firstLoginRouterId ?? validated.routerId,
          macAddress: effectiveMac,
          lastSeenAt: validated.observedAt,
          expiresAt: computedExpiresAt,
        },
        tx,
        ticket
      );

      let finalSale: SaleEntity | null = existingSale;
      let updatedBatch: TicketBatchEntity | null = batch;

      if (ticket.originType === 'physical_batch' && batch) {
        // 1. Création de la vente physique unique si elle n'existe pas encore
        if (this.saleRepo && !existingSale) {
          const saleInput = createSaleSchema.parse({
            saleNumber: `VNT-${effectiveFirstLoginAt.getFullYear()}-${ticket.code.toUpperCase()}`,
            saleType: 'vendor_batch_cash',
            buyerType: 'client',
            buyerUserId: null,
            buyerPhone: null,
            pointOfSaleId: ticket.originPointOfSaleId, // Toujours le POS d'origine du ticket
            batchId: batch.id,
            ticketId: ticket.id,
            nominalAmountXOF: ticket.planSnapshot.priceAmountXOF,
            netAmountXOF: ticket.planSnapshot.priceAmountXOF,
            currency: 'XOF',
            paymentId: null,
          });

          finalSale = await this.saleRepo.create(
            {
              saleNumber: saleInput.saleNumber,
              saleType: saleInput.saleType,
              buyerType: saleInput.buyerType,
              buyerUserId: saleInput.buyerUserId ?? null,
              buyerPhone: saleInput.buyerPhone ?? null,
              pointOfSaleId: saleInput.pointOfSaleId ?? ticket.originPointOfSaleId,
              batchId: saleInput.batchId ?? batch.id,
              ticketId: saleInput.ticketId ?? ticket.id,
              nominalAmountXOF: saleInput.nominalAmountXOF,
              netAmountXOF: saleInput.netAmountXOF,
              currency: saleInput.currency,
              paymentId: saleInput.paymentId ?? null,
            },
            deterministicSaleId,
            tx
          );
        }

        // 2. Incrémentation des compteurs du lot uniquement lors de la transition initiale (évite tout double comptage)
        if (!isAlreadyLoggedIn) {
          const newSoldKnown = (batch.ticketsSoldKnownCount || 0) + 1;
          const newActive = (batch.ticketsActiveCount || 0) + 1;

          if (newSoldKnown + (batch.ticketsDisabledCount || 0) > batch.quantity) {
            throw new ConflictError(
              `Dépassement de capacité sur le lot "${batch.batchNumber}" : impossible d'incrémenter les tickets vendus (${newSoldKnown}) au-delà de la quantité disponible`
            );
          }

          updatedBatch = await this.batchRepo.update(
            batch.id,
            {
              ticketsSoldKnownCount: newSoldKnown,
              ticketsActiveCount: newActive,
            },
            tx,
            batch
          );
        }
      }

      await this.auditLogRepo.createLog(
        {
          action: 'ticket.first_login',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'tickets',
          targetId: ticket.id,
          changes: {
            before: {
              status: ticket.status,
              firstLoginAt: ticket.firstLoginAt,
            },
            after: {
              status: updatedTicket.status,
              firstLoginAt: updatedTicket.firstLoginAt,
              firstLoginRouterId: updatedTicket.firstLoginRouterId,
              originPointOfSaleId: updatedTicket.originPointOfSaleId,
              expiresAt: updatedTicket.expiresAt,
              saleId: finalSale?.id ?? null,
              clientIp: validated.clientIp ?? null,
            },
          },
          ipAddress: validated.clientIp ?? context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );

      return {
        ticket: updatedTicket,
        sale: finalSale,
        batch: updatedBatch,
        idempotentReplay: false,
      };
    });
  }

  /**
   * Met à jour la session d'un ticket déjà activé (reconnexion ou suivi périodique d'uptime).
   * - Met à jour lastSeenAt, consumedUptimeSeconds (monotone croissant) et macAddress si non défini.
   * - Ne modifie JAMAIS firstLoginAt ni originPointOfSaleId.
   * - Ne crée AUCUNE SaleEntity.
   * - N'incrémente JAMAIS ticketsSoldKnownCount ni ticketsActiveCount.
   */
  async recordTicketSessionUpdate(
    input: RecordTicketSessionUpdateInput,
    context: ExecutionContext
  ): Promise<TicketEntity> {
    this.requireSystemOrSuperAdmin(context);
    const validated = recordTicketSessionUpdateSchema.parse(input);

    return this.executeTx(async (tx) => {
      let ticket: TicketEntity | null = null;
      if (validated.ticketId) {
        ticket = await this.ticketRepo.findById(validated.ticketId, tx);
      } else if (validated.ticketCode) {
        ticket = await this.ticketRepo.findByCode(validated.ticketCode.trim().toUpperCase(), tx);
      }

      if (!ticket) {
        const ref = validated.ticketId || validated.ticketCode;
        throw new NotFoundError(`Ticket introuvable (${ref})`);
      }

      if (ticket.status === 'disabled') {
        throw new ConflictError(
          `Mise à jour de session refusée : le ticket "${ticket.code}" est désactivé`
        );
      }

      if (ticket.status === 'expired' || ticket.status === 'exhausted') {
        throw new ConflictError(
          `Mise à jour de session refusée : le ticket "${ticket.code}" est déjà au statut "${ticket.status}"`
        );
      }

      if (!ticket.firstLoginAt || ticket.status !== 'active') {
        throw new BadRequestError(
          `Impossible de mettre à jour une session pour le ticket "${ticket.code}" avant l'enregistrement de sa première connexion`
        );
      }

      if (
        ticket.planSnapshot.lockToMacOnFirstLogin &&
        ticket.macAddress &&
        validated.macAddress &&
        ticket.macAddress.toUpperCase() !== validated.macAddress.toUpperCase()
      ) {
        throw new ConflictError(
          `Reconnexion refusée pour le ticket "${ticket.code}" : adresse MAC (${validated.macAddress}) différente de l'appareil verrouillé (${ticket.macAddress})`
        );
      }

      const newConsumedUptime =
        validated.consumedUptimeSeconds !== undefined
          ? Math.max(ticket.consumedUptimeSeconds || 0, validated.consumedUptimeSeconds)
          : ticket.consumedUptimeSeconds || 0;

      const newLastSeenAt =
        ticket.lastSeenAt && validated.observedAt.getTime() < ticket.lastSeenAt.getTime()
          ? ticket.lastSeenAt
          : validated.observedAt;

      const newMacAddress = ticket.macAddress || validated.macAddress || null;

      const updatedTicket = await this.ticketRepo.update(
        ticket.id,
        {
          lastSeenAt: newLastSeenAt,
          consumedUptimeSeconds: newConsumedUptime,
          macAddress: newMacAddress,
        },
        tx,
        ticket
      );

      return updatedTicket;
    });
  }

  /**
   * Évalue et applique la transition d'un ticket actif vers 'expired' (expiration calendaire)
   * ou 'exhausted' (épuisement du forfait temps cumulé).
   * - S'appuie sur computeTicketExpiration et isTicketExpired.
   * - Conserve le statut 'active' lors d'une simple déconnexion temporaire si le ticket est encore valide.
   * - Décrémente ticketsActiveCount (-1) sur le lot d'origine uniquement lors de la transition effective depuis 'active'.
   * - Incrémente ticketsExhaustedCount (+1) sur le lot lorsque le nouveau statut est 'exhausted' (ou consommé).
   * - Totalement idempotent : un appel répété sur un ticket déjà 'expired' ou 'exhausted' ne décrémente jamais deux fois.
   */
  async expireOrExhaustTicket(
    input: ExpireOrExhaustTicketInput,
    context: ExecutionContext
  ): Promise<ExpireOrExhaustTicketResult> {
    this.requireSystemOrSuperAdmin(context);
    const validated = expireOrExhaustTicketSchema.parse(input);

    return this.executeTx(async (tx) => {
      // 1. Lectures préalables (Reads before writes)
      let ticket: TicketEntity | null = null;
      if (validated.ticketId) {
        ticket = await this.ticketRepo.findById(validated.ticketId, tx);
      } else if (validated.ticketCode) {
        ticket = await this.ticketRepo.findByCode(validated.ticketCode.trim().toUpperCase(), tx);
      }

      if (!ticket) {
        const ref = validated.ticketId || validated.ticketCode;
        throw new NotFoundError(`Ticket introuvable (${ref})`);
      }

      let batch: TicketBatchEntity | null = null;
      if (ticket.batchId) {
        batch = await this.batchRepo.findById(ticket.batchId, tx);
      }

      const previousStatus = ticket.status;

      if (ticket.status === 'disabled') {
        throw new ConflictError(
          `Opération refusée : le ticket "${ticket.code}" est désactivé`
        );
      }

      // Idempotence stricte : déjà expiré ou épuisé -> aucune nouvelle transition ni décrémentation
      if (ticket.status === 'expired' || ticket.status === 'exhausted') {
        return {
          ticket,
          batch,
          transitioned: false,
          previousStatus,
        };
      }

      // Règle d'or : un ticket n'expire jamais avant sa première connexion
      if (!ticket.firstLoginAt) {
        return {
          ticket,
          batch,
          transitioned: false,
          previousStatus,
        };
      }

      const effectiveConsumedUptime =
        validated.consumedUptimeSeconds !== undefined
          ? Math.max(ticket.consumedUptimeSeconds || 0, validated.consumedUptimeSeconds)
          : ticket.consumedUptimeSeconds || 0;

      const expiredOrExhausted = isTicketExpired(
        ticket.planSnapshot,
        ticket.firstLoginAt,
        effectiveConsumedUptime,
        validated.evaluatedAt
      );

      // Si le ticket n'a atteint ni sa limite de temps cumulé ni son expiration calendaire (ex: déconnexion temporaire)
      if (!expiredOrExhausted) {
        if (effectiveConsumedUptime !== ticket.consumedUptimeSeconds) {
          const updatedActiveTicket = await this.ticketRepo.update(
            ticket.id,
            {
              consumedUptimeSeconds: effectiveConsumedUptime,
              lastSeenAt: validated.evaluatedAt,
            },
            tx,
            ticket
          );
          return {
            ticket: updatedActiveTicket,
            batch,
            transitioned: false,
            previousStatus,
          };
        }

        return {
          ticket,
          batch,
          transitioned: false,
          previousStatus,
        };
      }

      // Détermination précise du statut terminal ('exhausted' vs 'expired')
      const maxUptimeSeconds = ticket.planSnapshot.durationMinutes * 60;
      const isUptimeExhausted =
        ticket.planSnapshot.timeAccountingMode === 'accumulated_uptime' &&
        effectiveConsumedUptime >= maxUptimeSeconds;

      const targetStatus: TicketStatus = isUptimeExhausted ? 'exhausted' : 'expired';
      const computedExpiresAt =
        ticket.expiresAt ?? computeTicketExpiration(ticket.planSnapshot, ticket.firstLoginAt);

      // 2. Écritures atomiques (Writes after reads)
      const updatedTicket = await this.ticketRepo.update(
        ticket.id,
        {
          status: targetStatus,
          consumedUptimeSeconds: effectiveConsumedUptime,
          expiresAt: computedExpiresAt,
          lastSeenAt: validated.evaluatedAt,
        },
        tx,
        ticket
      );

      let updatedBatch: TicketBatchEntity | null = batch;
      if (batch && previousStatus === 'active') {
        const newActiveCount = Math.max(0, (batch.ticketsActiveCount || 0) - 1);
        const newExhaustedCount =
          targetStatus === 'exhausted'
            ? (batch.ticketsExhaustedCount || 0) + 1
            : batch.ticketsExhaustedCount || 0;

        updatedBatch = await this.batchRepo.update(
          batch.id,
          {
            ticketsActiveCount: newActiveCount,
            ticketsExhaustedCount: newExhaustedCount,
          },
          tx,
          batch
        );
      }

      await this.auditLogRepo.createLog(
        {
          action: targetStatus === 'exhausted' ? 'ticket.exhausted' : 'ticket.expired',
          actorId: context.actorId,
          actorRole: context.actorRole,
          targetEntity: 'tickets',
          targetId: ticket.id,
          changes: {
            before: {
              status: previousStatus,
              consumedUptimeSeconds: ticket.consumedUptimeSeconds,
            },
            after: {
              status: targetStatus,
              consumedUptimeSeconds: effectiveConsumedUptime,
              expiresAt: updatedTicket.expiresAt,
            },
          },
          ipAddress: context.ipAddress ?? null,
          userAgent: context.userAgent ?? null,
        },
        tx
      );

      return {
        ticket: updatedTicket,
        batch: updatedBatch,
        transitioned: true,
        previousStatus,
      };
    });
  }

  /**
   * Alias métier pour l'évaluation d'expiration ou d'épuisement d'un ticket.
   */
  async evaluateTicketExpiration(
    input: ExpireOrExhaustTicketInput,
    context: ExecutionContext
  ): Promise<ExpireOrExhaustTicketResult> {
    return this.expireOrExhaustTicket(input, context);
  }

  /**
   * Vérifie qu'un acteur a le droit de consulter les tickets d'un lot.
   * - Super Admin / System : autorisé sur tous les lots.
   * - Vendeur : autorisé uniquement sur les lots qui lui sont explicitement attribués.
   */
  private async verifyBatchTicketsReadAccess(
    batch: TicketBatchEntity,
    context: ExecutionContext
  ): Promise<void> {
    if (context.actorRole === 'super_admin' || context.actorRole === 'system') {
      return;
    }

    if (context.actorRole === 'vendor') {
      let isAssignedToVendor = Boolean(
        batch.assignedVendorId && batch.assignedVendorId === context.actorId
      );

      if (!isAssignedToVendor && this.vendorRepo && batch.assignedVendorId) {
        const vendor = await this.vendorRepo.findByUserId(context.actorId);
        if (vendor && batch.assignedVendorId === vendor.id) {
          isAssignedToVendor = true;
        }
      }

      if (!isAssignedToVendor) {
        throw new ForbiddenError(
          'Un revendeur ne peut consulter que les tickets des lots qui lui sont attribués'
        );
      }
      return;
    }

    throw new ForbiddenError('Accès non autorisé aux tickets du lot');
  }

  /**
   * Consultation brute des tickets d'un lot avec contrôle d'accès RBAC.
   */
  async getTicketsByBatchId(
    batchId: string,
    context: ExecutionContext
  ): Promise<TicketEntity[]> {
    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    await this.verifyBatchTicketsReadAccess(batch, context);

    return this.ticketRepo.findByBatchId(batch.id, batch.quantity || 1000);
  }

  /**
   * Consultation paginée et sécurisée des tickets d'un lot (GET /api/v1/batches/:id/tickets).
   * - Filtre optionnel par statut.
   * - Masque le mot de passe des tickets déjà consommés ou désactivés.
   * - N'expose pas les attributs réseau internes (macAddress, firstLoginRouterId).
   */
  async listBatchTickets(
    batchId: string,
    query: ListBatchTicketsQueryInput,
    context: ExecutionContext
  ): Promise<PaginatedBatchTicketsResult> {
    const validatedQuery = listBatchTicketsQuerySchema.parse(query || {});

    const batch = await this.batchRepo.findById(batchId);
    if (!batch) {
      throw new NotFoundError(`Lot introuvable avec l'identifiant ${batchId}`);
    }

    await this.verifyBatchTicketsReadAccess(batch, context);

    const allBatchTickets = await this.ticketRepo.findByBatchId(
      batch.id,
      Math.max(batch.quantity || 1000, 1000)
    );

    const filtered = validatedQuery.status
      ? allBatchTickets.filter((t) => t.status === validatedQuery.status)
      : allBatchTickets;

    filtered.sort((a, b) => a.code.localeCompare(b.code));

    const total = filtered.length;
    const { page, limit } = validatedQuery;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const pageSlice = filtered.slice(offset, offset + limit);
    const hasMore = offset + pageSlice.length < total;

    const items: BatchTicketPublicItem[] = pageSlice.map((t) => {
      // Le mot de passe n'est exposé que lorsque le ticket est encore distribuable ('available' ou 'assigned')
      const canShowPassword = t.status === 'available' || t.status === 'assigned';
      return {
        id: t.id,
        code: t.code,
        password: canShowPassword ? t.password : null,
        planId: t.planId,
        planName: t.planSnapshot.planName,
        priceAmountXOF: t.planSnapshot.priceAmountXOF,
        timeAccountingMode: t.planSnapshot.timeAccountingMode,
        durationMinutes: t.planSnapshot.durationMinutes,
        originType: t.originType,
        batchId: t.batchId,
        originPointOfSaleId: t.originPointOfSaleId,
        status: t.status,
        firstLoginAt: t.firstLoginAt,
        lastSeenAt: t.lastSeenAt,
        expiresAt: t.expiresAt,
        consumedUptimeSeconds: t.consumedUptimeSeconds,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      };
    });

    return {
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      batchStatus: batch.status,
      page,
      limit,
      total,
      totalPages,
      hasMore,
      items,
    };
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
