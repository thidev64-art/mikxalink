import { TicketBatchStatus, UserRole } from '../types';
import { BadRequestError, ForbiddenError } from '../../errors/AppError';

export interface BatchTransitionContext {
  actorRole: UserRole;
  actorUserId: string;
  isFullyBalanced?: boolean;
  isCommissionPaid?: boolean;
  ticketsGeneratedCount?: number;
  totalQuantity?: number;
}

const ALLOWED_TRANSITIONS: Record<TicketBatchStatus, TicketBatchStatus[]> = {
  draft: ['generated', 'cancelled'],
  generated: ['assigned', 'cancelled'],
  assigned: ['in_reconciliation', 'cancelled'],
  in_reconciliation: ['closed', 'assigned', 'cancelled'], // retour en assigned possible si rejet de réconciliation
  closed: ['settled'], // Une fois validé par le Super Admin, la seule issue est le versement final
  settled: [], // État final immuable
  cancelled: [], // État final immuable
};

/**
 * Valide de manière formelle et déterministe les transitions d'état d'un lot de tickets.
 * Respecte la décision métier : la clôture commerciale requiert une validation du Super Admin,
 * et la commission ne peut être soldée qu'après confirmation effective.
 */
export const validateBatchStatusTransition = (
  currentStatus: TicketBatchStatus,
  targetStatus: TicketBatchStatus,
  context: BatchTransitionContext
): void => {
  if (currentStatus === targetStatus) {
    return; // Pas de changement
  }

  const allowedTargets = ALLOWED_TRANSITIONS[currentStatus] || [];
  if (!allowedTargets.includes(targetStatus)) {
    throw new BadRequestError(
      `Transition de statut invalide pour le lot : de "${currentStatus}" vers "${targetStatus}". Transitions autorisées : [${allowedTargets.join(', ')}]`
    );
  }

  // 1. Transition vers 'generated' : les tickets doivent avoir été créés
  if (targetStatus === 'generated') {
    if (
      context.ticketsGeneratedCount !== undefined &&
      context.totalQuantity !== undefined &&
      context.ticketsGeneratedCount !== context.totalQuantity
    ) {
      throw new BadRequestError(
        `Impossible de passer à "generated" : ${context.ticketsGeneratedCount}/${context.totalQuantity} tickets générés`
      );
    }
  }

  // 2. Transition vers 'closed' : validation stricte réservée au Super Admin ou Admin
  if (targetStatus === 'closed') {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError(
        'Seul le Super Admin est habilité à valider la réconciliation et acter la clôture du lot'
      );
    }
    if (context.isFullyBalanced === false) {
      throw new BadRequestError(
        'Impossible de clôturer le lot : les sommes dues et encaissées ne sont pas équilibrées ou approuvées'
      );
    }
  }

  // 3. Transition vers 'settled' : la commission doit être confirmée comme versée
  if (targetStatus === 'settled') {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin' && context.actorRole !== 'system') {
      throw new ForbiddenError(
        'Seul le Super Admin ou le système financier peut passer un lot au statut settled'
      );
    }
    if (context.isCommissionPaid === false) {
      throw new BadRequestError(
        'Impossible de marquer le lot comme réglé (settled) : la commission due n\'a pas encore été intégralement versée'
      );
    }
  }

  // 4. Transition vers 'cancelled' : réservée au Super Admin ou Admin
  if (targetStatus === 'cancelled') {
    if (context.actorRole !== 'super_admin' && context.actorRole !== 'admin') {
      throw new ForbiddenError('Seul le Super Admin peut annuler un lot de tickets');
    }
  }
};
