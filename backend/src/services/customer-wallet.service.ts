import crypto from 'crypto';
import {
  IAuditLogRepository,
  ICustomerWalletMovementRepository,
  ICustomerWalletRepository,
  IOrderRepository,
  IPaymentRepository,
  ITransactionRunner,
  TransactionContext,
} from '../repositories/interfaces/repository.interfaces';
import {
  CustomerWalletEntity,
  CustomerWalletMovementEntity,
  PublicOrderEntity,
} from '../domain/types';
import { OrderCryptoUtil } from '../domain/utils/order-crypto.utils';
import { customerPhoneKey } from '../domain/utils/phone.utils';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  TooManyRequestsError,
} from '../errors/AppError';
import type { OrderFulfillmentService } from './order-fulfillment.service';

/** Minimum accepté par MoneyFusion pour un paiement (en dessous, le paiement est refusé). */
export const DEFAULT_MIN_ONLINE_PAYMENT_XOF = 200;
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCK_DURATION_MS = 30 * 60 * 1000;

export function resolveMinOnlinePaymentXOF(): number {
  const raw = parseInt(process.env.ONLINE_PAYMENT_MIN_XOF || '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_MIN_ONLINE_PAYMENT_XOF;
}

/**
 * Montant à demander chez MoneyFusion pour un forfait : son prix, relevé au minimum de paiement.
 * La différence est versée sur le solde du client.
 */
/** Frais MoneyFusion (en %) payés par le client en ligne. ONLINE_PAYMENT_FEE_PERCENT, 3 par défaut ; 0 pour les désactiver. */
export const DEFAULT_ONLINE_PAYMENT_FEE_PERCENT = 3;

export function resolveOnlinePaymentFeePercent(): number {
  const raw = parseFloat(process.env.ONLINE_PAYMENT_FEE_PERCENT ?? '');
  return Number.isFinite(raw) && raw >= 0 && raw < 50 ? raw : DEFAULT_ONLINE_PAYMENT_FEE_PERCENT;
}

/** Frais à ajouter pour une zone : 0 si la zone a choisi d'absorber elle-même les frais MoneyFusion. */
export function onlineFeePercentForZone(zone?: { customerPaysOnlineFees?: boolean } | null): number {
  return zone?.customerPaysOnlineFees === false ? 0 : resolveOnlinePaymentFeePercent();
}

export function computeOnlineCharge(
  priceXOF: number,
  minPaymentXOF = resolveMinOnlinePaymentXOF(),
  feePercent = resolveOnlinePaymentFeePercent()
): { paymentAmountXOF: number; walletTopUpXOF: number; paymentFeeXOF: number } {
  const baseXOF = Math.max(priceXOF, minPaymentXOF);
  // Relevé pour que le net reçu après les frais MoneyFusion couvre au moins le prix (500 → 516)
  const paymentAmountXOF = feePercent > 0 ? Math.ceil(baseXOF / (1 - feePercent / 100) - 1e-9) : baseXOF;
  return { paymentAmountXOF, walletTopUpXOF: baseXOF - priceXOF, paymentFeeXOF: paymentAmountXOF - baseXOF };
}

/** Montant réellement demandé au client pour une commande (les anciennes commandes n'ont pas le champ). */
export function orderChargeXOF(order: Pick<PublicOrderEntity, 'amountXOF' | 'paymentAmountXOF'>): number {
  return typeof order.paymentAmountXOF === 'number' && order.paymentAmountXOF > 0
    ? order.paymentAmountXOF
    : order.amountXOF;
}

export function walletIdForPhone(phoneNumber: string): string {
  return customerPhoneKey(phoneNumber);
}

/** Solde affiché au client avec son ticket. */
export interface PublicOrderWalletDto {
  balanceXOF: number;
  /** Montant ajouté au solde par cette commande (recharge). */
  creditedXOF: number;
  /** Montant pris sur le solde pour payer cette commande. */
  debitedXOF: number;
  /** Code solde, montré seulement sur une commande qui a crédité le solde. */
  pin: string | null;
}

export interface AdminCustomerWalletDto {
  balanceXOF: number;
  pin: string | null;
  totalCreditedXOF: number;
  totalSpentXOF: number;
  locked: boolean;
  movements: Array<{
    type: 'credit' | 'debit';
    amountXOF: number;
    balanceAfterXOF: number;
    orderReference: string;
    description: string;
    createdAt: string;
  }>;
}

export class CustomerWalletService {
  private orderFulfillmentService?: OrderFulfillmentService;

  constructor(
    private readonly walletRepo: ICustomerWalletRepository,
    private readonly movementRepo: ICustomerWalletMovementRepository,
    private readonly orderRepo: IOrderRepository,
    private readonly paymentRepo: IPaymentRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly transactionRunner: ITransactionRunner,
    private readonly now: () => Date = () => new Date()
  ) {}

  setOrderFulfillmentService(service: OrderFulfillmentService): void {
    this.orderFulfillmentService = service;
  }

  /** Lecture du solde à créditer, à faire dans la phase de lecture d'une transaction. */
  async readWalletForOrder(
    order: PublicOrderEntity,
    tx?: TransactionContext
  ): Promise<CustomerWalletEntity | null> {
    const id = walletIdForPhone(order.phoneNumber);
    return id ? this.walletRepo.findById(id, tx) : null;
  }

  /**
   * Verse la part « recharge » d'un paiement confirmé sur le solde du client (écritures seulement :
   * `existing` doit avoir été lu plus tôt dans la même transaction). Crée le solde et son code au besoin.
   */
  async creditTopUpInTransaction(
    tx: TransactionContext,
    order: PublicOrderEntity,
    existing: CustomerWalletEntity | null,
    paymentId: string
  ): Promise<void> {
    const amount = order.walletTopUpXOF ?? 0;
    if (amount <= 0) return;
    const walletId = walletIdForPhone(order.phoneNumber);
    if (!walletId) return;
    const now = this.now();

    let balanceAfter: number;
    if (existing) {
      balanceAfter = (existing.balanceXOF || 0) + amount;
      await this.walletRepo.update(
        walletId,
        {
          balanceXOF: balanceAfter,
          totalCreditedXOF: (existing.totalCreditedXOF || 0) + amount,
          lastActivityAt: now,
        },
        tx,
        existing
      );
    } else {
      balanceAfter = amount;
      await this.walletRepo.create(
        {
          phoneNumber: walletId,
          balanceXOF: balanceAfter,
          encryptedPin: OrderCryptoUtil.encryptSecretToken(this.generatePin()),
          failedPinAttempts: 0,
          lockedUntil: null,
          totalCreditedXOF: amount,
          totalSpentXOF: 0,
          lastActivityAt: now,
        },
        walletId,
        tx
      );
    }

    await this.movementRepo.create(
      {
        walletId,
        phoneNumber: walletId,
        type: 'credit',
        amountXOF: amount,
        balanceAfterXOF: balanceAfter,
        orderId: order.id,
        orderReference: order.orderReference,
        paymentId,
        description: `Reste du paiement minimum de ${orderChargeXOF(order)} F (ticket à ${order.amountXOF} F)`,
      },
      undefined,
      tx
    );
  }

  /**
   * Paie une commande avec le solde du client. Exige la possession de la commande (jeton) et le code solde.
   * Le ticket est ensuite produit comme pour un paiement MoneyFusion.
   */
  async payOrderWithBalance(
    orderReference: string,
    secretToken: string | null | undefined,
    pin: string,
    context?: { clientIp?: string | null; userAgent?: string | null }
  ): Promise<{ orderReference: string; balanceXOF: number }> {
    const order = await this.verifyOrderPossession(orderReference, secretToken);
    const walletId = walletIdForPhone(order.phoneNumber);
    const wallet = walletId ? await this.walletRepo.findById(walletId) : null;
    if (!wallet) {
      throw new NotFoundError(
        "Aucun solde n'est enregistré pour ce numéro. Le solde se crée quand vous payez un ticket de moins de 200 F."
      );
    }

    await this.checkPinOrThrow(wallet, pin);

    const result = await this.transactionRunner.runTransaction(async (tx) => {
      // Lectures d'abord (règle des transactions Firestore)
      const freshOrder = await this.orderRepo.findById(order.id, tx);
      const freshWallet = await this.walletRepo.findById(wallet.id, tx);
      if (!freshOrder || !freshWallet) {
        throw new NotFoundError('Commande ou solde introuvable');
      }

      if (
        freshOrder.status === 'paid' ||
        freshOrder.status === 'ticket_provisioning' ||
        freshOrder.status === 'completed'
      ) {
        return { alreadyPaid: true, balanceXOF: freshWallet.balanceXOF };
      }
      if (freshOrder.status === 'payment_processing') {
        throw new ConflictError(
          'Un paiement MoneyFusion est déjà en cours pour cette commande : terminez-le ou recommencez votre achat.'
        );
      }
      if (freshOrder.status !== 'pending_payment' || this.now() > freshOrder.expiresAt) {
        throw new BadRequestError('Cette commande a expiré : recommencez votre achat.');
      }

      const price = freshOrder.amountXOF;
      if ((freshWallet.balanceXOF || 0) < price) {
        throw new BadRequestError(
          `Solde insuffisant : vous avez ${freshWallet.balanceXOF || 0} F, ce ticket coûte ${price} F.`
        );
      }

      const now = this.now();
      const balanceAfter = freshWallet.balanceXOF - price;
      const payment = await this.paymentRepo.create(
        {
          paymentReference: `PAY-WAL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          provider: 'wallet',
          providerTransactionId: null,
          amountXOF: price,
          currency: 'XOF',
          idempotencyKey: `wallet_${freshOrder.id}`,
          status: 'confirmed',
          payerType: 'client',
          payerPhone: freshOrder.phoneNumber,
          payerUserId: null,
          confirmedAt: now,
          verifiedBy: 'system',
          relatedEntityType: 'order',
          relatedEntityId: freshOrder.id,
          metadata: { orderReference: freshOrder.orderReference, walletId: freshWallet.id },
        } as any,
        undefined,
        tx
      );

      await this.walletRepo.update(
        freshWallet.id,
        {
          balanceXOF: balanceAfter,
          totalSpentXOF: (freshWallet.totalSpentXOF || 0) + price,
          failedPinAttempts: 0,
          lockedUntil: null,
          lastActivityAt: now,
        },
        tx,
        freshWallet
      );

      await this.movementRepo.create(
        {
          walletId: freshWallet.id,
          phoneNumber: freshWallet.phoneNumber,
          type: 'debit',
          amountXOF: price,
          balanceAfterXOF: balanceAfter,
          orderId: freshOrder.id,
          orderReference: freshOrder.orderReference,
          paymentId: payment.id,
          description: `Ticket ${freshOrder.planSnapshot?.planName || ''} payé avec le solde`.trim(),
        },
        undefined,
        tx
      );

      await this.orderRepo.update(
        freshOrder.id,
        {
          status: 'paid',
          paidAt: now,
          paymentId: payment.id,
          paidWith: 'wallet',
          paymentAmountXOF: price,
          walletTopUpXOF: 0,
          paymentFeeXOF: 0,
        },
        tx,
        freshOrder
      );

      await this.auditLogRepo.createLog(
        {
          action: 'order.paid_with_wallet',
          actorId: 'public_visitor',
          actorRole: 'client',
          targetEntity: 'order',
          targetId: freshOrder.id,
          changes: {
            before: { status: freshOrder.status, walletBalanceXOF: freshWallet.balanceXOF },
            after: { status: 'paid', paymentId: payment.id, walletBalanceXOF: balanceAfter },
          },
          ipAddress: context?.clientIp || null,
          userAgent: context?.userAgent || null,
        },
        tx
      );

      return { alreadyPaid: false, balanceXOF: balanceAfter };
    });

    // Production du ticket hors transaction (reprise automatique par l'Outbox en cas d'échec)
    if (this.orderFulfillmentService) {
      try {
        await this.orderFulfillmentService.fulfillPaidOrder(order.id);
      } catch {
        // Le ticket sera livré à la prochaine consultation du statut ou par le planificateur
      }
    }

    return { orderReference: order.orderReference, balanceXOF: result.balanceXOF };
  }

  /** Solde à afficher avec le ticket d'une commande payée (null si la commande ne touche pas au solde). */
  async getWalletForDelivery(order: PublicOrderEntity): Promise<PublicOrderWalletDto | null> {
    const credited = order.paidWith !== 'wallet' ? order.walletTopUpXOF ?? 0 : 0;
    const debited = order.paidWith === 'wallet' ? order.amountXOF : 0;
    if (credited <= 0 && debited <= 0) return null;
    const walletId = walletIdForPhone(order.phoneNumber);
    const wallet = walletId ? await this.walletRepo.findById(walletId) : null;
    if (!wallet) return null;
    return {
      balanceXOF: wallet.balanceXOF || 0,
      creditedXOF: credited,
      debitedXOF: debited,
      pin: credited > 0 ? this.readPin(wallet) : null,
    };
  }

  /** Vue administrateur du solde d'un client (code compris, pour l'aider s'il l'a oublié). */
  async getWalletForAdmin(phoneNumber: string): Promise<AdminCustomerWalletDto | null> {
    const walletId = walletIdForPhone(phoneNumber);
    if (!walletId) return null;
    const wallet = await this.walletRepo.findById(walletId);
    if (!wallet) return null;
    const movements = await this.movementRepo.findByWalletId(walletId, 50);
    return {
      balanceXOF: wallet.balanceXOF || 0,
      pin: this.readPin(wallet),
      totalCreditedXOF: wallet.totalCreditedXOF || 0,
      totalSpentXOF: wallet.totalSpentXOF || 0,
      locked: this.isLocked(wallet),
      movements: movements.map((m: CustomerWalletMovementEntity) => ({
        type: m.type,
        amountXOF: m.amountXOF,
        balanceAfterXOF: m.balanceAfterXOF,
        orderReference: m.orderReference,
        description: m.description,
        createdAt: new Date(m.createdAt).toISOString(),
      })),
    };
  }

  /** Soldes de tous les clients, par numéro (pour la liste des clients). */
  async listBalances(): Promise<Map<string, number>> {
    const wallets = await this.walletRepo.findAll(2000);
    return new Map(wallets.map((w) => [w.id, w.balanceXOF || 0]));
  }

  // ─────────────────────────────────────────────────────────────────────────────

  private generatePin(): string {
    return crypto.randomInt(0, 10000).toString().padStart(4, '0');
  }

  private readPin(wallet: CustomerWalletEntity): string | null {
    try {
      return OrderCryptoUtil.decryptSecretToken(wallet.encryptedPin);
    } catch {
      return null;
    }
  }

  private isLocked(wallet: CustomerWalletEntity): boolean {
    return Boolean(wallet.lockedUntil && new Date(wallet.lockedUntil).getTime() > this.now().getTime());
  }

  private async checkPinOrThrow(wallet: CustomerWalletEntity, pin: string): Promise<void> {
    if (this.isLocked(wallet)) {
      throw new TooManyRequestsError(
        'Trop de codes faux : votre solde est bloqué 30 minutes. Demandez votre code au vendeur si vous l’avez oublié.'
      );
    }
    const expected = this.readPin(wallet);
    const provided = String(pin || '').trim();
    const ok =
      expected !== null &&
      /^[0-9]{4}$/.test(provided) &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
    if (ok) return;

    const attempts = (wallet.failedPinAttempts || 0) + 1;
    const lock = attempts >= MAX_PIN_ATTEMPTS;
    await this.walletRepo.update(wallet.id, {
      failedPinAttempts: lock ? 0 : attempts,
      lockedUntil: lock ? new Date(this.now().getTime() + PIN_LOCK_DURATION_MS) : wallet.lockedUntil ?? null,
    });
    if (lock) {
      throw new TooManyRequestsError(
        'Trop de codes faux : votre solde est bloqué 30 minutes. Demandez votre code au vendeur si vous l’avez oublié.'
      );
    }
    const left = MAX_PIN_ATTEMPTS - attempts;
    throw new BadRequestError(
      `Code solde incorrect. Il vous reste ${left} essai${left > 1 ? 's' : ''}.`
    );
  }

  private async verifyOrderPossession(
    orderReference: string,
    secretToken: string | null | undefined
  ): Promise<PublicOrderEntity> {
    const notFound = new NotFoundError('Commande introuvable ou jeton de possession invalide');
    if (!secretToken || typeof secretToken !== 'string' || !secretToken.trim()) throw notFound;
    const order = await this.orderRepo.findByReference(orderReference);
    if (!order || !order.secretHash) throw notFound;
    const provided = Buffer.from(crypto.createHash('sha256').update(secretToken.trim()).digest('hex'), 'hex');
    const stored = Buffer.from(order.secretHash, 'hex');
    if (provided.length !== stored.length || !crypto.timingSafeEqual(provided, stored)) throw notFound;
    return order;
  }
}
