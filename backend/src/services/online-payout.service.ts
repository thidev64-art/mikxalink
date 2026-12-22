import crypto from 'crypto';
import {
  IAuditLogRepository,
  IOnlinePayoutBeneficiaryRepository,
  IOnlinePayoutLedgerRepository,
  IOnlinePayoutRepository,
  IPaymentRepository,
  ITransactionRunner,
} from '../repositories/interfaces/repository.interfaces';
import {
  ONLINE_PAYOUT_MODES,
  OnlinePayoutBeneficiaryEntity,
  OnlinePayoutEntity,
  OnlinePayoutMode,
  OnlinePayoutStatus,
} from '../domain/types';
import { ExecutionContext } from './interfaces/context.interface';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../errors/AppError';
import { normalizeCustomerPhone } from '../domain/utils/phone.utils';
import { generateEntityId } from '../domain/utils/id-generator';
import { IMoneyFusionPayoutClient } from './gateways/moneyfusion-payout.client';
import { resolveOnlinePaymentFeePercent } from './customer-wallet.service';
import { env } from '../config/env';
import type { NotificationService } from './notification.service';

const LEDGER_ID = 'main';
const PAYOUT_COUNTRY_CODE = 'tg';
export const DEFAULT_ONLINE_PAYOUT_FEE_PERCENT = 2.5;
export const DEFAULT_ONLINE_PAYOUT_DAILY_LIMIT_XOF = 100_000;
export const ONLINE_PAYOUT_MIN_XOF = 200;
const OPEN_STATUSES: OnlinePayoutStatus[] = ['submitting', 'pending', 'unknown'];

export function resolveOnlinePayoutFeePercent(): number {
  const raw = parseFloat(process.env.ONLINE_PAYOUT_FEE_PERCENT ?? '');
  return Number.isFinite(raw) && raw >= 0 && raw < 50 ? raw : DEFAULT_ONLINE_PAYOUT_FEE_PERCENT;
}

export function resolveOnlinePayoutDailyLimitXOF(): number {
  const raw = parseInt(process.env.ONLINE_PAYOUT_DAILY_LIMIT_XOF ?? '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_ONLINE_PAYOUT_DAILY_LIMIT_XOF;
}

/** Frais de retrait estimés, arrondis au franc supérieur. */
export function estimatePayoutFeeXOF(amountXOF: number, feePercent = resolveOnlinePayoutFeePercent()): number {
  return feePercent > 0 ? Math.ceil((amountXOF * feePercent) / 100 - 1e-9) : 0;
}

export interface OnlinePayoutSummaryDto {
  /** Net reçu des ventes en ligne (frais MoneyFusion déduits ; estimé pour les anciennes ventes). */
  totalReceivedXOF: number;
  /** Montant déjà retiré ou en cours (montant + frais). */
  reservedXOF: number;
  availableXOF: number;
  feePercent: number;
  dailyLimitXOF: number;
  withdrawnTodayXOF: number;
  configured: boolean;
}

function isAdmin(ctx: ExecutionContext): boolean {
  return ctx.actorRole === 'super_admin' || ctx.actorRole === 'admin';
}

function startOfDayUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function buildPayoutWebhookUrl(): string | undefined {
  const explicit = process.env.MONEYFUSION_PAYOUT_WEBHOOK_URL?.trim();
  if (explicit) return explicit;
  const base = process.env.PAYMENT_WEBHOOK_BASE_URL;
  if (!base) return undefined;
  try {
    const url = new URL(base);
    const prefix = env.API_PREFIX.replace(/\/+$/, '');
    url.pathname = `${url.pathname.replace(/\/+$/, '')}${prefix}/public/payouts/webhook/moneyfusion`;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return undefined;
  }
}

/**
 * Retrait des revenus en ligne (compte MoneyFusion → Mobile Money).
 * - Le super admin enregistre les numéros autorisés ; un admin ne peut retirer que vers eux.
 * - Le disponible est réservé dans une transaction (compteur unique) : deux clics ne retirent jamais deux fois.
 * - Le statut final vient toujours de MoneyFusion (check-status), jamais du seul webhook (non signé).
 */
export class OnlinePayoutService {
  constructor(
    private readonly beneficiaryRepo: IOnlinePayoutBeneficiaryRepository,
    private readonly payoutRepo: IOnlinePayoutRepository,
    private readonly ledgerRepo: IOnlinePayoutLedgerRepository,
    private readonly paymentRepo: IPaymentRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly txRunner: ITransactionRunner,
    private readonly client: IMoneyFusionPayoutClient,
    private readonly notificationService?: Pick<NotificationService, 'createNotification'> | null,
    private readonly now: () => Date = () => new Date()
  ) {}

  // ---------- Numéros autorisés ----------

  async listBeneficiaries(ctx: ExecutionContext): Promise<OnlinePayoutBeneficiaryEntity[]> {
    if (!isAdmin(ctx)) throw new ForbiddenError('Accès réservé aux administrateurs');
    const all = await this.beneficiaryRepo.findAll(200);
    return all.sort((a, b) => Number(b.active) - Number(a.active) || a.label.localeCompare(b.label));
  }

  async addBeneficiary(
    input: { label: string; phoneNumber: string; withdrawMode: string },
    ctx: ExecutionContext
  ): Promise<OnlinePayoutBeneficiaryEntity> {
    if (ctx.actorRole !== 'super_admin') {
      throw new ForbiddenError('Seul le super admin peut autoriser un numéro de retrait');
    }
    const phone = normalizeCustomerPhone(input.phoneNumber);
    if (!phone || !/^[0-9]{8}$/.test(phone)) {
      throw new BadRequestError('Numéro togolais à 8 chiffres attendu (ex. 90 11 22 33)');
    }
    if (!(ONLINE_PAYOUT_MODES as readonly string[]).includes(input.withdrawMode)) {
      throw new BadRequestError('Opérateur non pris en charge : T-Money ou Moov');
    }
    const label = input.label.trim();
    if (label.length < 2) throw new BadRequestError('Donnez un nom à ce numéro (ex. « Papa — T-Money »)');

    const existing = (await this.beneficiaryRepo.findAll(200)).find(
      (b) => b.phoneNumber === phone && b.withdrawMode === input.withdrawMode
    );
    if (existing) {
      if (existing.active) return existing;
      const reactivated = await this.beneficiaryRepo.update(existing.id, { active: true, label });
      await this.audit('online_payout.beneficiary_added', ctx, reactivated.id, { phone, mode: input.withdrawMode });
      return reactivated;
    }
    const created = await this.beneficiaryRepo.create(
      { label, phoneNumber: phone, withdrawMode: input.withdrawMode as OnlinePayoutMode, active: true, createdBy: ctx.actorId },
      generateEntityId('OPB')
    );
    await this.audit('online_payout.beneficiary_added', ctx, created.id, { phone, mode: input.withdrawMode });
    return created;
  }

  async disableBeneficiary(id: string, ctx: ExecutionContext): Promise<OnlinePayoutBeneficiaryEntity> {
    if (ctx.actorRole !== 'super_admin') {
      throw new ForbiddenError('Seul le super admin peut retirer un numéro autorisé');
    }
    const existing = await this.beneficiaryRepo.findById(id);
    if (!existing) throw new NotFoundError('Numéro introuvable');
    const updated = await this.beneficiaryRepo.update(id, { active: false });
    await this.audit('online_payout.beneficiary_disabled', ctx, id, { phone: existing.phoneNumber });
    return updated;
  }

  // ---------- Disponible ----------

  /** Net reçu des ventes en ligne MoneyFusion confirmées. */
  private async computeTotalReceivedXOF(): Promise<number> {
    const payments = this.paymentRepo.findByProvider
      ? await this.paymentRepo.findByProvider('moneyfusion')
      : (await this.paymentRepo.findAll(10000)).filter((p) => p.provider === 'moneyfusion');
    const feePercent = resolveOnlinePaymentFeePercent() || 3;
    return payments
      .filter((p) => p.status === 'confirmed')
      .reduce((sum, p) => {
        const net =
          typeof p.netReceivedXOF === 'number'
            ? p.netReceivedXOF
            : Math.floor((p.amountXOF * (100 - feePercent)) / 100);
        return sum + Math.max(0, net);
      }, 0);
  }

  private async withdrawnSince(since: Date): Promise<number> {
    const all = await this.payoutRepo.findAll(1000);
    return all
      .filter((p) => p.status !== 'failed' && new Date(p.createdAt).getTime() >= since.getTime())
      .reduce((s, p) => s + p.amountXOF, 0);
  }

  async getSummary(ctx: ExecutionContext): Promise<OnlinePayoutSummaryDto> {
    if (!isAdmin(ctx)) throw new ForbiddenError('Accès réservé aux administrateurs');
    const [totalReceivedXOF, ledger, withdrawnTodayXOF] = await Promise.all([
      this.computeTotalReceivedXOF(),
      this.ledgerRepo.findById(LEDGER_ID),
      this.withdrawnSince(startOfDayUtc(this.now())),
    ]);
    const reservedXOF = ledger?.reservedXOF ?? 0;
    return {
      totalReceivedXOF,
      reservedXOF,
      availableXOF: Math.max(0, totalReceivedXOF - reservedXOF),
      feePercent: resolveOnlinePayoutFeePercent(),
      dailyLimitXOF: resolveOnlinePayoutDailyLimitXOF(),
      withdrawnTodayXOF,
      configured: this.client.isConfigured(),
    };
  }

  // ---------- Retraits ----------

  async listPayouts(ctx: ExecutionContext): Promise<OnlinePayoutEntity[]> {
    if (!isAdmin(ctx)) throw new ForbiddenError('Accès réservé aux administrateurs');
    const all = await this.payoutRepo.findAll(500);
    // Les retraits en attente sont revérifiés auprès de MoneyFusion à chaque consultation
    const open = all.filter((p) => p.status === 'pending' && p.providerToken);
    for (const p of open.slice(0, 10)) {
      try {
        await this.refreshPayout(p.id);
      } catch {
        // MoneyFusion injoignable : on réessaiera à la prochaine consultation
      }
    }
    const refreshed = open.length ? await this.payoutRepo.findAll(500) : all;
    return refreshed.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async requestPayout(
    input: { beneficiaryId: string; amountXOF: number; idempotencyKey: string },
    ctx: ExecutionContext
  ): Promise<OnlinePayoutEntity> {
    if (!isAdmin(ctx)) throw new ForbiddenError('Seul un administrateur peut retirer les revenus en ligne');
    if (!this.client.isConfigured()) {
      throw new BadRequestError('La clé de retrait MoneyFusion n’est pas encore configurée sur le serveur');
    }
    const amountXOF = Math.floor(Number(input.amountXOF));
    if (!Number.isFinite(amountXOF) || amountXOF < ONLINE_PAYOUT_MIN_XOF) {
      throw new BadRequestError(`Le retrait minimum est de ${ONLINE_PAYOUT_MIN_XOF} FCFA`);
    }
    const idem = (input.idempotencyKey || '').trim();
    if (idem.length < 8 || idem.length > 100) throw new BadRequestError('Clé d’idempotence invalide');

    const beneficiary = await this.beneficiaryRepo.findById(input.beneficiaryId);
    if (!beneficiary || !beneficiary.active) {
      throw new BadRequestError('Ce numéro n’est pas autorisé à recevoir les retraits');
    }

    const dailyLimitXOF = resolveOnlinePayoutDailyLimitXOF();
    const withdrawnToday = await this.withdrawnSince(startOfDayUtc(this.now()));
    if (withdrawnToday + amountXOF > dailyLimitXOF) {
      throw new BadRequestError(
        `Limite de retrait du jour dépassée : ${withdrawnToday} FCFA déjà retirés sur ${dailyLimitXOF} FCFA autorisés`
      );
    }

    const totalReceivedXOF = await this.computeTotalReceivedXOF();
    const estimatedFeeXOF = estimatePayoutFeeXOF(amountXOF);
    const debitedXOF = amountXOF + estimatedFeeXOF;
    const payoutId = `OPO-${crypto.createHash('sha256').update(idem).digest('hex').slice(0, 20)}`;

    // 1. Réservation atomique du disponible (lectures avant écritures)
    const { payout, replay } = await this.txRunner.runTransaction(async (tx) => {
      const existing = await this.payoutRepo.findById(payoutId, tx);
      const ledger = await this.ledgerRepo.findById(LEDGER_ID, tx);
      if (existing) return { payout: existing, replay: true };
      const reserved = ledger?.reservedXOF ?? 0;
      const available = totalReceivedXOF - reserved;
      if (debitedXOF > available) {
        throw new ConflictError(
          `Disponible insuffisant : ${Math.max(0, available)} FCFA, il faut ${debitedXOF} FCFA (dont ${estimatedFeeXOF} FCFA de frais de retrait)`
        );
      }
      if (ledger) {
        await this.ledgerRepo.update(LEDGER_ID, { reservedXOF: reserved + debitedXOF }, tx, ledger);
      } else {
        await this.ledgerRepo.create({ reservedXOF: debitedXOF }, LEDGER_ID, tx);
      }
      const created = await this.payoutRepo.create(
        {
          payoutReference: `RET-${this.now().toISOString().slice(0, 10).replace(/-/g, '')}-${payoutId.slice(4, 10).toUpperCase()}`,
          amountXOF,
          estimatedFeeXOF,
          debitedXOF,
          beneficiaryId: beneficiary.id,
          beneficiaryLabel: beneficiary.label,
          phoneNumber: beneficiary.phoneNumber,
          withdrawMode: beneficiary.withdrawMode,
          status: 'submitting',
          providerToken: null,
          providerMessage: null,
          requestedBy: ctx.actorId,
          requestedByRole: ctx.actorRole,
          requestedByEmail: ctx.actorEmail ?? null,
          completedAt: null,
          lastCheckedAt: null,
        },
        payoutId,
        tx
      );
      return { payout: created, replay: false };
    });
    if (replay) return payout;

    // 2. Envoi à MoneyFusion (hors transaction)
    const result = await this.client.submit({
      countryCode: PAYOUT_COUNTRY_CODE,
      phone: beneficiary.phoneNumber,
      amountXOF,
      withdrawMode: beneficiary.withdrawMode,
      webhookUrl: buildPayoutWebhookUrl(),
    });

    let final: OnlinePayoutEntity;
    if (result.ok) {
      final = await this.payoutRepo.update(payout.id, {
        status: 'pending',
        providerToken: result.token,
        providerMessage: result.message,
      });
    } else if (result.ambiguous) {
      // Ne pas libérer le montant : le retrait a peut-être été exécuté. À vérifier sur MoneyFusion.
      final = await this.payoutRepo.update(payout.id, { status: 'unknown', providerMessage: result.message });
    } else {
      final = await this.finalize(payout.id, 'failed', result.message);
    }

    await this.audit('online_payout.requested', ctx, payout.id, {
      amountXOF,
      estimatedFeeXOF,
      phone: beneficiary.phoneNumber,
      mode: beneficiary.withdrawMode,
      status: final.status,
    });
    await this.notify(
      final,
      final.status === 'failed'
        ? `Retrait refusé : ${amountXOF} FCFA vers ${beneficiary.label}`
        : `Retrait demandé : ${amountXOF} FCFA vers ${beneficiary.label}`,
      `${ctx.actorEmail || ctx.actorId} a demandé un retrait de ${amountXOF} FCFA vers ${beneficiary.phoneNumber}. Statut : ${final.status}.`
    );
    return final;
  }

  /** Revérifie un retrait auprès de MoneyFusion et applique l'état final. */
  async refreshPayout(id: string): Promise<OnlinePayoutEntity> {
    const payout = await this.payoutRepo.findById(id);
    if (!payout) throw new NotFoundError('Retrait introuvable');
    if (!payout.providerToken || !OPEN_STATUSES.includes(payout.status)) return payout;
    const check = await this.client.checkStatus(payout.providerToken);
    if (check.status === 'success' || check.status === 'failed') {
      const final = await this.finalize(payout.id, check.status, check.message);
      await this.notify(
        final,
        check.status === 'success'
          ? `Retrait effectué : ${payout.amountXOF} FCFA vers ${payout.beneficiaryLabel}`
          : `Retrait échoué : ${payout.amountXOF} FCFA vers ${payout.beneficiaryLabel}`,
        check.status === 'success'
          ? `${payout.amountXOF} FCFA ont été envoyés sur ${payout.phoneNumber}.`
          : `MoneyFusion n'a pas pu envoyer ${payout.amountXOF} FCFA sur ${payout.phoneNumber}. Le montant est de nouveau disponible.`
      );
      return final;
    }
    return this.payoutRepo.update(payout.id, { lastCheckedAt: this.now() });
  }

  /** Webhook MoneyFusion (non signé) : sert seulement de signal pour revérifier le statut. */
  async handleProviderWebhook(token: string): Promise<void> {
    const clean = (token || '').trim();
    if (!clean) return;
    const payout = await this.payoutRepo.findByProviderToken(clean);
    if (payout) await this.refreshPayout(payout.id);
  }

  /**
   * Retrait resté « à vérifier » (réponse perdue) : le super admin, après contrôle sur le tableau de
   * bord MoneyFusion, le déclare effectué ou échoué.
   */
  async resolveUnknownPayout(
    id: string,
    outcome: 'success' | 'failed',
    ctx: ExecutionContext
  ): Promise<OnlinePayoutEntity> {
    if (ctx.actorRole !== 'super_admin') {
      throw new ForbiddenError('Seul le super admin peut trancher un retrait à vérifier');
    }
    const payout = await this.payoutRepo.findById(id);
    if (!payout) throw new NotFoundError('Retrait introuvable');
    if (payout.status !== 'unknown' && payout.status !== 'submitting') {
      throw new BadRequestError(`Ce retrait est déjà « ${payout.status} »`);
    }
    const final = await this.finalize(id, outcome, `Décidé par le super admin après vérification sur MoneyFusion`);
    await this.audit('online_payout.resolved_manually', ctx, id, { outcome });
    return final;
  }

  /** État final ; un échec libère le montant réservé (une seule fois, dans une transaction). */
  private async finalize(
    id: string,
    status: 'success' | 'failed',
    message: string | null
  ): Promise<OnlinePayoutEntity> {
    return this.txRunner.runTransaction(async (tx) => {
      const payout = await this.payoutRepo.findById(id, tx);
      const ledger = await this.ledgerRepo.findById(LEDGER_ID, tx);
      if (!payout) throw new NotFoundError('Retrait introuvable');
      if (payout.status === 'success' || payout.status === 'failed') return payout;
      if (status === 'failed' && ledger) {
        await this.ledgerRepo.update(
          LEDGER_ID,
          { reservedXOF: Math.max(0, ledger.reservedXOF - payout.debitedXOF) },
          tx,
          ledger
        );
      }
      return this.payoutRepo.update(
        id,
        {
          status,
          providerMessage: message ?? payout.providerMessage,
          completedAt: this.now(),
          lastCheckedAt: this.now(),
        },
        tx,
        payout
      );
    });
  }

  private async audit(action: string, ctx: ExecutionContext, targetId: string, after: Record<string, unknown>) {
    try {
      await this.auditLogRepo.createLog({
        action,
        actorId: ctx.actorId,
        actorRole: ctx.actorRole,
        targetEntity: 'online_payout',
        targetId,
        changes: { after },
        ipAddress: ctx.ipAddress ?? null,
        userAgent: ctx.userAgent ?? null,
      });
    } catch {
      // le journal ne doit jamais bloquer un retrait
    }
  }

  private async notify(payout: OnlinePayoutEntity, title: string, message: string) {
    if (!this.notificationService) return;
    try {
      await this.notificationService.createNotification({
        recipientRole: 'super_admin',
        type: 'online_payout',
        priority: payout.status === 'failed' || payout.status === 'unknown' ? 'high' : 'normal',
        title,
        message,
        link: '/admin/online-payouts',
        eventKey: `online_payout:${payout.id}:${payout.status}`,
        metadata: { payoutId: payout.id, amountXOF: payout.amountXOF, status: payout.status },
      });
    } catch {
      // notification best-effort
    }
  }
}
