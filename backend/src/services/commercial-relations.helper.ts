import {
  IPointOfSaleRepository,
  IVendorRepository,
  IAuditLogRepository,
  IUniqueLockRepository,
  ITransactionRunner,
  TransactionContext,
} from '../repositories/interfaces/repository.interfaces';
import {
  PointOfSaleEntity,
  VendorEntity,
  CommercialAssignmentHistoryEntry,
} from '../domain/types';
import { ExecutionContext } from './interfaces/context.interface';
import { BadRequestError, ConflictError, NotFoundError } from '../errors/AppError';

export type CommercialEntityType = 'wifi_zone' | 'point_of_sale' | 'vendor' | 'router';

export interface DependencySampleItem {
  id: string;
  name?: string;
  status?: string;
}

export interface DependencyDetail {
  type: string;
  label: string;
  count: number;
  blockingForArchive: boolean;
  blockingForDelete: boolean;
  sampleIds?: string[];
  items?: DependencySampleItem[];
}

export interface EntityDependenciesReport {
  entityId: string;
  entityType: CommercialEntityType;
  entityName: string;
  currentStatus: string;
  canArchive: boolean;
  canDelete: boolean;
  hasHistoricalData: boolean;
  archiveBlockReasons: string[];
  deleteBlockReasons: string[];
  recommendedAction: 'delete' | 'archive' | 'resolve_dependencies';
  dependencies: DependencyDetail[];
}

export const ACTIVE_BATCH_STATUSES = new Set([
  'draft',
  'generated',
  'assigned',
  'in_reconciliation',
]);

export const ACTIVE_WITHDRAWAL_STATUSES = new Set(['pending', 'approved']);

export const ACTIVE_ORDER_STATUSES = new Set([
  'pending_payment',
  'paid',
  'ticket_provisioning',
]);

export interface AssignmentSyncInput {
  mode: 'assign' | 'replace' | 'unassign';
  pointOfSaleId: string;
  vendorId: string | null;
  reason?: string | null;
  context: ExecutionContext;
  posRepo: IPointOfSaleRepository;
  vendorRepo: IVendorRepository;
  auditLogRepo: IAuditLogRepository;
  uniqueLockRepo?: IUniqueLockRepository;
  txRunner?: ITransactionRunner;
}

export interface AssignmentSyncResult {
  pointOfSale: PointOfSaleEntity;
  vendor: VendorEntity | null;
  previousVendor: VendorEntity | null;
}

/**
 * Exécute de manière atomique (transactionnelle si txRunner fourni) l'affectation,
 * le remplacement ou le retrait d'un vendeur sur un point de vente.
 * Garantit l'invariant strict 1-pour-1 (1 vendeur <-> au plus 1 point de vente)
 * et conserve l'historique complet des affectations sur les deux entités.
 */
export async function executeVendorPosAssignment(
  input: AssignmentSyncInput
): Promise<AssignmentSyncResult> {
  const runOp = async (tx?: TransactionContext): Promise<AssignmentSyncResult> => {
    const { mode, pointOfSaleId, vendorId, reason, context, posRepo, vendorRepo, auditLogRepo, uniqueLockRepo } =
      input;

    // 1. LECTURES PRÉALABLES STRICTES (avant toute écriture Firestore)
    const pos = await posRepo.findById(pointOfSaleId, tx);
    if (!pos) {
      throw new NotFoundError(`Point de vente introuvable avec l'identifiant "${pointOfSaleId}"`);
    }

    const targetVendorId = mode === 'unassign' ? null : vendorId;
    const newVendor = targetVendorId ? await vendorRepo.findById(targetVendorId, tx) : null;
    if (targetVendorId && !newVendor) {
      throw new NotFoundError(`Vendeur introuvable avec l'identifiant "${targetVendorId}"`);
    }

    const previousVendorId = pos.assignedVendorId ?? null;
    const oldVendor =
      previousVendorId && previousVendorId !== targetVendorId
        ? await vendorRepo.findById(previousVendorId, tx)
        : null;

    const existingPosForNewVendor = targetVendorId
      ? await posRepo.findByVendorId(targetVendorId, tx)
      : [];

    const lockOwnerForNewVendor =
      targetVendorId && uniqueLockRepo
        ? await uniqueLockRepo.getLockOwner('vendor_pos_assignment', targetVendorId, tx)
        : null;

    const lockOwnerForOldVendor =
      previousVendorId && previousVendorId !== targetVendorId && uniqueLockRepo
        ? await uniqueLockRepo.getLockOwner('vendor_pos_assignment', previousVendorId, tx)
        : null;

    // 2. VALIDATIONS MÉTIER
    if (targetVendorId && newVendor) {
      if (pos.status !== 'active') {
        throw new BadRequestError(
          `Impossible d'affecter un vendeur au point de vente "${pos.name}" car son statut actuel est "${pos.status}".`
        );
      }
      if (newVendor.status !== 'active') {
        throw new BadRequestError(
          `Impossible d'affecter le vendeur "${newVendor.fullName}" car son statut actuel est "${newVendor.status}".`
        );
      }

      if (mode === 'assign' && previousVendorId && previousVendorId !== targetVendorId) {
        const currentVendorLabel = oldVendor?.fullName || previousVendorId;
        throw new ConflictError(
          `Le point de vente "${pos.name}" possède déjà un vendeur assigné (${currentVendorLabel}). Veuillez utiliser l'action de remplacement ou retirer le vendeur actuel avant d'en affecter un autre.`
        );
      }

      // Empêcher qu'un vendeur déjà affecté ailleurs soit attribué à un deuxième point de vente
      if (lockOwnerForNewVendor && lockOwnerForNewVendor !== pos.id) {
        throw new ConflictError(
          `Le vendeur "${newVendor.fullName}" est déjà affecté à un autre point de vente (${lockOwnerForNewVendor}). Un vendeur ne peut gérer qu'un seul point de vente à la fois.`
        );
      }

      const conflictingPos = existingPosForNewVendor.find((p) => p.id !== pos.id);
      if (conflictingPos) {
        throw new ConflictError(
          `Le vendeur "${newVendor.fullName}" est déjà affecté au point de vente "${conflictingPos.name}" (${conflictingPos.id}). Retirez d'abord son affectation actuelle.`
        );
      }

      const legacyOtherPosId = (newVendor.pointOfSaleIds || []).find((pid) => pid !== pos.id);
      if (legacyOtherPosId) {
        throw new ConflictError(
          `Le vendeur "${newVendor.fullName}" est déjà rattaché à un autre point de vente (${legacyOtherPosId}). Retirez d'abord son affectation actuelle.`
        );
      }
    }

    // Cas sans changement effectif (idempotent)
    if (mode === 'unassign' && !previousVendorId) {
      return { pointOfSale: pos, vendor: null, previousVendor: null };
    }

    if (
      (mode === 'assign' || mode === 'replace') &&
      targetVendorId &&
      newVendor &&
      previousVendorId === targetVendorId &&
      lockOwnerForNewVendor === pos.id &&
      (newVendor.pointOfSaleIds || []).length === 1 &&
      newVendor.pointOfSaleIds[0] === pos.id
    ) {
      return { pointOfSale: pos, vendor: newVendor, previousVendor: null };
    }

    // 3. ÉCRITURES ATOMIQUES (strictement après les lectures)
    const now = new Date();
    const cleanedReason = reason?.trim() || null;

    let updatedOldVendor: VendorEntity | null = oldVendor;
    if (previousVendorId && previousVendorId !== targetVendorId) {
      if (uniqueLockRepo && lockOwnerForOldVendor === pos.id) {
        await uniqueLockRepo.releaseLock('vendor_pos_assignment', previousVendorId, undefined, tx);
      }

      if (oldVendor) {
        const oldEntry: CommercialAssignmentHistoryEntry = {
          vendorId: oldVendor.id,
          vendorName: oldVendor.fullName,
          pointOfSaleId: pos.id,
          pointOfSaleName: pos.name,
          action: mode === 'replace' ? 'replaced' : 'unassigned',
          previousVendorId: oldVendor.id,
          previousVendorName: oldVendor.fullName,
          reason:
            cleanedReason ||
            (mode === 'replace' && newVendor
              ? `Remplacé par ${newVendor.fullName}`
              : 'Retrait de l\'affectation au point de vente'),
          actorId: context.actorId,
          changedAt: now,
        };
        const remainingPosIds = (oldVendor.pointOfSaleIds || []).filter((pid) => pid !== pos.id);
        updatedOldVendor = await vendorRepo.update(
          oldVendor.id,
          {
            pointOfSaleIds: remainingPosIds,
            assignedPointOfSaleId: remainingPosIds[0] ?? null,
            assignmentHistory: [...(oldVendor.assignmentHistory || []), oldEntry],
          },
          tx,
          oldVendor
        );
      }
    }

    let updatedNewVendor: VendorEntity | null = newVendor;
    if (targetVendorId && newVendor) {
      if (uniqueLockRepo) {
        await uniqueLockRepo.writeLock('vendor_pos_assignment', newVendor.id, pos.id, tx);
      }

      const newEntry: CommercialAssignmentHistoryEntry = {
        vendorId: newVendor.id,
        vendorName: newVendor.fullName,
        pointOfSaleId: pos.id,
        pointOfSaleName: pos.name,
        action: 'assigned',
        previousVendorId,
        previousVendorName: oldVendor?.fullName ?? null,
        reason:
          cleanedReason ||
          (mode === 'replace' && oldVendor
            ? `Remplacement de ${oldVendor.fullName}`
            : 'Affectation au point de vente'),
        actorId: context.actorId,
        changedAt: now,
      };

      updatedNewVendor = await vendorRepo.update(
        newVendor.id,
        {
          pointOfSaleIds: [pos.id],
          assignedPointOfSaleId: pos.id,
          assignmentHistory: [...(newVendor.assignmentHistory || []), newEntry],
        },
        tx,
        newVendor
      );
    }

    const posHistoryAction: CommercialAssignmentHistoryEntry['action'] =
      mode === 'unassign'
        ? 'unassigned'
        : previousVendorId && previousVendorId !== targetVendorId
        ? 'replaced'
        : 'assigned';

    const posHistoryEntry: CommercialAssignmentHistoryEntry = {
      vendorId: targetVendorId,
      vendorName: newVendor?.fullName ?? null,
      pointOfSaleId: pos.id,
      pointOfSaleName: pos.name,
      action: posHistoryAction,
      previousVendorId,
      previousVendorName: oldVendor?.fullName ?? null,
      reason: cleanedReason,
      actorId: context.actorId,
      changedAt: now,
    };

    const updatedPos = await posRepo.update(
      pos.id,
      {
        assignedVendorId: targetVendorId,
        assignmentHistory: [...(pos.assignmentHistory || []), posHistoryEntry],
      },
      tx,
      pos
    );

    await auditLogRepo.createLog(
      {
        action: `point_of_sale.vendor_${posHistoryAction}`,
        actorId: context.actorId,
        actorRole: context.actorRole,
        targetEntity: 'points_of_sale',
        targetId: pos.id,
        changes: {
          before: { assignedVendorId: previousVendorId },
          after: {
            assignedVendorId: targetVendorId,
            reason: cleanedReason,
          },
        },
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      },
      tx
    );

    return {
      pointOfSale: updatedPos,
      vendor: updatedNewVendor,
      previousVendor: updatedOldVendor,
    };
  };

  if (input.txRunner) {
    return input.txRunner.runTransaction((tx) => runOp(tx));
  }
  return runOp();
}

