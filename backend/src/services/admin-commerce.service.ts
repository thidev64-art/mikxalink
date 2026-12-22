import {
  ISaleRepository,
  IPaymentRepository,
  IOrderRepository,
  ITicketRepository,
  ITicketBatchRepository,
  IPlanRepository,
  IRouterRepository,
  IWifiZoneRepository,
  IPointOfSaleRepository,
  IVendorRepository,
  ICommissionRepository,
  IAuditLogRepository,
} from '../repositories/interfaces/repository.interfaces';
import {
  PublicOrderEntity,
  PaymentEntity,
  SaleEntity,
  TicketEntity,
  RouterEntity,
  AuditLogEntity,
} from '../domain/types';
import { ExecutionContext } from './interfaces/context.interface';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} from '../errors/AppError';
import {
  IMikrotikClientFactory,
  buildMikrotikConnectionConfig,
  MikrotikActiveSession,
} from '../network/mikrotik';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { sharedReadCache, resolveReadCacheTtlMs } from '../domain/utils/memory-ttl-cache';

const COMMERCE_READ_CACHE_TTL_MS = 30_000;
import { redactSensitiveText } from '../domain/utils/security.utils';
import { NotificationService } from './notification.service';
import { customerPhoneKey } from '../domain/utils/phone.utils';
import { CustomerWalletService, orderChargeXOF, resolveOnlinePaymentFeePercent } from './customer-wallet.service';

export type TransactionAnomalyCode =
  | 'paid_without_ticket'
  | 'payment_confirmed_order_unpaid'
  | 'ticket_sync_error'
  | 'amount_mismatch'
  | 'duplicate_tickets_for_order';

export interface TransactionAnomalyDto {
  code: TransactionAnomalyCode;
  severity: 'warning' | 'critical';
  message: string;
}

export interface AdminSaleListItemDto {
  id: string;
  saleNumber: string;
  saleType: 'online_direct' | 'vendor_batch_cash' | 'mikhmon_unassigned';
  originChannel: 'portail_captif' | 'vente_en_ligne' | 'point_de_vente' | 'mikhmon';
  /** Note Mikhmon du ticket (ventes Mikhmon sans vendeur). */
  routerComment?: string | null;
  grossAmountXOF: number;
  commissionAmountXOF: number;
  netAmountXOF: number;
  /** Frais Mobile Money payés en plus par le client (vente en ligne). */
  customerFeeXOF: number;
  /** Frais prélevés par MoneyFusion sur le paiement. */
  providerFeeXOF: number;
  /** true si MoneyFusion n'a pas communiqué ses frais : montant estimé au taux configuré. */
  providerFeeEstimated: boolean;
  currency: 'XOF';
  buyerPhone: string | null;
  paymentId: string | null;
  paymentReference: string | null;
  paymentProvider: string | null;
  paymentStatus: string | null;
  providerTransactionId: string | null;
  orderReference: string | null;
  ticketId: string | null;
  ticketCode: string | null;
  ticketStatus: string | null;
  planId: string | null;
  planName: string | null;
  routerId: string | null;
  routerName: string | null;
  zoneId: string | null;
  zoneName: string | null;
  pointOfSaleId: string | null;
  pointOfSaleName: string | null;
  vendorId: string | null;
  vendorName: string | null;
  batchId: string | null;
  batchNumber: string | null;
  createdAt: string;
}

export interface AdminSalesListResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  summary: {
    totalCount: number;
    grossAmountXOF: number;
    commissionAmountXOF: number;
    netAmountXOF: number;
    customerFeesXOF: number;
    providerFeesXOF: number;
    onlineCount: number;
    onlineRevenueXOF: number;
    physicalCount: number;
    physicalRevenueXOF: number;
    /** Tickets importés de Mikhmon utilisés, rattachés à aucun vendeur : argent chez un vendeur inconnu. */
    mikhmonCount: number;
    mikhmonRevenueXOF: number;
    averageBasketXOF: number;
  };
  items: AdminSaleListItemDto[];
}

export interface AdminTransactionItemDto {
  id: string;
  sourceType: 'payment' | 'order_only';
  paymentReference: string | null;
  orderReference: string | null;
  orderId: string | null;
  provider: string;
  providerTransactionId: string | null;
  amountXOF: number;
  currency: 'XOF';
  paymentStatus: string;
  orderStatus: string | null;
  payerPhone: string | null;
  planName: string | null;
  routerId: string | null;
  routerName: string | null;
  zoneId: string | null;
  zoneName: string | null;
  saleId: string | null;
  saleNumber: string | null;
  ticketId: string | null;
  ticketCode: string | null;
  ticketSyncStatus: string | null;
  failureReason: string | null;
  anomalies: TransactionAnomalyDto[];
  hasAnomaly: boolean;
  createdAt: string;
  confirmedAt: string | null;
}

export interface AdminTransactionsListResponse {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  summary: {
    totalCount: number;
    confirmedCount: number;
    confirmedAmountXOF: number;
    pendingCount: number;
    failedOrCancelledCount: number;
    anomaliesCount: number;
  };
  items: AdminTransactionItemDto[];
}

export interface AdminCustomerSummaryDto {
  phoneNumber: string;
  normalizedKey: string;
  ordersCount: number;
  paidOrdersCount: number;
  pendingOrdersCount: number;
  failedOrAbandonedCount: number;
  salesCount: number;
  ticketsCount: number;
  totalSpentXOF: number;
  lastActivityAt: string;
  firstActivityAt: string;
  zonesUsed: string[];
  plansUsed: string[];
}

export interface AdminTicketListItemDto {
  id: string;
  code: string;
  voucherMode: 'vc' | 'up';
  originType: 'physical_batch' | 'online_direct' | 'imported';
  status: string;
  syncStatus: string;
  planId: string;
  planName: string;
  priceAmountXOF: number;
  durationMinutes: number;
  routerId: string | null;
  routerName: string | null;
  zoneId: string | null;
  zoneName: string | null;
  batchId: string | null;
  batchNumber: string | null;
  pointOfSaleId: string | null;
  pointOfSaleName: string | null;
  vendorId: string | null;
  vendorName: string | null;
  orderId: string | null;
  orderReference: string | null;
  buyerPhone: string | null;
  macAddress: string | null;
  consumedUptimeSeconds: number;
  firstLoginAt: string | null;
  lastSeenAt: string | null;
  expiresAt: string | null;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  isTest: boolean;
  createdAt: string;
}

export interface AdminTicketLiveMikrotikState {
  routerId: string;
  routerName: string;
  checkedAt: string;
  reachable: boolean;
  existsOnRouter: boolean;
  disabledOnRouter: boolean | null;
  profileOnRouter: string | null;
  uptimeSeconds: number | null;
  bytesIn: number | null;
  bytesOut: number | null;
  macAddress: string | null;
  activeSession: MikrotikActiveSession | null;
  error: string | null;
}

function toIso(date?: Date | string | null): string | null {
  if (!date) return null;
  const d = date instanceof Date ? date : new Date(date);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function toMs(date?: Date | string | null): number {
  if (!date) return 0;
  const d = date instanceof Date ? date : new Date(date);
  return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

/** Un même client sous « +22899405087 », « 99405087 » ou « 99405087200 » (numéro + prix) = une clé. */
function normalizePhoneKey(raw?: string | null): string {
  return customerPhoneKey(raw);
}

function sanitizeOrderForAdmin(order: PublicOrderEntity) {
  return {
    id: order.id,
    orderReference: order.orderReference,
    phoneNumber: order.phoneNumber,
    planId: order.planId,
    planName: order.planSnapshot?.planName || null,
    routerId: order.routerId,
    zoneId: order.zoneId,
    amountXOF: order.amountXOF,
    paymentAmountXOF: orderChargeXOF(order),
    walletTopUpXOF: order.walletTopUpXOF ?? 0,
    paymentFeeXOF: order.paymentFeeXOF ?? 0,
    providerFeeXOF: order.providerFeeXOF ?? null,
    netReceivedXOF: order.netReceivedXOF ?? null,
    paidWith: order.paidWith ?? null,
    currency: order.currency,
    status: order.status,
    paymentId: order.paymentId ?? null,
    ticketId: order.ticketId ?? null,
    saleId: order.saleId ?? null,
    provisioningAttempts: order.provisioningAttempts ?? 0,
    lastProvisioningError: order.lastProvisioningError ?? null,
    failureReason: order.failureReason ?? null,
    isTest: Boolean(order.isTest),
    hasCaptivePortalContext: Boolean(order.metadata?.linkLoginOnly),
    createdAt: toIso(order.createdAt),
    paidAt: toIso(order.paidAt),
    completedAt: toIso(order.completedAt),
    expiresAt: toIso(order.expiresAt),
  };
}

function sanitizePaymentForAdmin(payment: PaymentEntity) {
  return {
    id: payment.id,
    paymentReference: payment.paymentReference,
    provider: payment.provider,
    providerTransactionId: payment.providerTransactionId,
    amountXOF: payment.amountXOF,
    currency: payment.currency,
    status: payment.status,
    payerType: payment.payerType,
    payerPhone: payment.payerPhone,
    verifiedBy: payment.verifiedBy,
    relatedEntityType: payment.relatedEntityType,
    relatedEntityId: payment.relatedEntityId,
    confirmedAt: toIso(payment.confirmedAt),
    createdAt: toIso(payment.createdAt),
  };
}

export class AdminCommerceService {
  constructor(
    private readonly saleRepo: ISaleRepository,
    private readonly paymentRepo: IPaymentRepository,
    private readonly orderRepo: IOrderRepository,
    private readonly ticketRepo: ITicketRepository,
    private readonly batchRepo: ITicketBatchRepository,
    private readonly planRepo: IPlanRepository,
    private readonly routerRepo: IRouterRepository,
    private readonly zoneRepo: IWifiZoneRepository,
    private readonly posRepo: IPointOfSaleRepository,
    private readonly vendorRepo: IVendorRepository,
    private readonly commissionRepo: ICommissionRepository,
    private readonly auditLogRepo: IAuditLogRepository,
    private readonly mikrotikClientFactory?: IMikrotikClientFactory,
    private readonly masterKeyHexOverride?: string,
    private readonly notificationService?: NotificationService
  ) {}

  private walletService?: CustomerWalletService;

  /** Solde des clients (achats en ligne sous le minimum de paiement). */
  setWalletService(walletService: CustomerWalletService): void {
    this.walletService = walletService;
  }

  private requireAdmin(context: ExecutionContext): void {
    if (!context || (context.actorRole !== 'super_admin' && context.actorRole !== 'admin')) {
      throw new ForbiddenError(
        "Seuls le Super Admin et l'Administrateur sont autorisés à consulter le module commercial et l'inventaire global."
      );
    }
  }

  private getClientForRouter(router: RouterEntity) {
    if (!this.mikrotikClientFactory) {
      throw new ServiceUnavailableError('Le service MikroTik mTLS n’est pas configuré.');
    }
    const creds = RouterCryptoUtil.decryptCredentials(
      router.credentialsEncrypted,
      this.masterKeyHexOverride
    );
    const client = this.mikrotikClientFactory.createClient(
      buildMikrotikConnectionConfig(router, creds)
    );
    return { client, creds };
  }

  // =========================================================================
  // 1. VENTES (HISTORIQUES + DÉTAILS + FILTRES RÉELS)
  // =========================================================================
  async listSales(
    query: {
      search?: string;
      saleType?: string;
      planId?: string;
      routerId?: string;
      zoneId?: string;
      vendorId?: string;
      pointOfSaleId?: string;
      provider?: string;
      dateFrom?: string;
      dateTo?: string;
      page?: number;
      limit?: number;
    },
    context: ExecutionContext
  ): Promise<AdminSalesListResponse> {
    this.requireAdmin(context);

    const [sales, payments, orders, tickets, batches, plans, routers, zones, posList, vendors, commissions] =
      await sharedReadCache.getOrLoad(
        'commerce:sales:raw',
        resolveReadCacheTtlMs(COMMERCE_READ_CACHE_TTL_MS),
        () =>
          Promise.all([
            this.saleRepo.findAll(1000),
            this.paymentRepo.findAll(1000),
            this.orderRepo.findAll(1000),
            this.ticketRepo.findAll(2000),
            this.batchRepo.findAll(500),
            this.planRepo.findAll(500),
            this.routerRepo.findAll(500),
            this.zoneRepo.findAll(500),
            this.posRepo.findAll(500),
            this.vendorRepo.findAll(500),
            this.commissionRepo.findAll(500),
          ])
      );

    const paymentMap = new Map(payments.map((p) => [p.id, p]));
    const orderBySaleId = new Map<string, PublicOrderEntity>();
    const orderById = new Map<string, PublicOrderEntity>();
    for (const o of orders) {
      orderById.set(o.id, o);
      if (o.saleId) orderBySaleId.set(o.saleId, o);
    }
    const ticketMap = new Map(tickets.map((t) => [t.id, t]));
    const batchMap = new Map(batches.map((b) => [b.id, b]));
    const planMap = new Map(plans.map((p) => [p.id, p]));
    const routerMap = new Map(routers.map((r) => [r.id, r]));
    const zoneMap = new Map(zones.map((z) => [z.id, z]));
    const posMap = new Map(posList.map((p) => [p.id, p]));
    const vendorMap = new Map(vendors.map((v) => [v.id, v]));
    const commissionByBatchId = new Map(commissions.map((c) => [c.batchId, c]));

    const enriched: AdminSaleListItemDto[] = sales.map((sale: SaleEntity) => {
      const payment = sale.paymentId ? paymentMap.get(sale.paymentId) ?? null : null;
      const ticket = sale.ticketId ? ticketMap.get(sale.ticketId) ?? null : null;
      const batch = sale.batchId ? batchMap.get(sale.batchId) ?? null : null;
      const order =
        orderBySaleId.get(sale.id) ||
        (ticket?.orderId ? orderById.get(ticket.orderId) ?? null : null) ||
        (payment?.relatedEntityType === 'order' ? orderById.get(payment.relatedEntityId) ?? null : null);

      const planId = ticket?.planId ?? order?.planId ?? batch?.planId ?? null;
      const plan = planId ? planMap.get(planId) ?? null : null;
      const routerId =
        ticket?.provisionedRouterId ??
        ticket?.targetRouterId ??
        order?.routerId ??
        batch?.targetRouterId ??
        null;
      const router = routerId ? routerMap.get(routerId) ?? null : null;
      const posId = sale.pointOfSaleId ?? batch?.pointOfSaleId ?? null;
      const pos = posId ? posMap.get(posId) ?? null : null;
      const zoneId = order?.zoneId ?? batch?.zoneId ?? pos?.zoneId ?? null;
      const zone = zoneId ? zoneMap.get(zoneId) ?? null : null;
      const vendorId = batch?.assignedVendorId ?? pos?.assignedVendorId ?? null;
      const vendor = vendorId ? vendorMap.get(vendorId) ?? null : null;

      // Calcul réel de commission uniquement sur les ventes physiques rattachées à un lot avec commission enregistrée
      let commissionAmountXOF = 0;
      if (sale.saleType === 'vendor_batch_cash' && batch) {
        const batchComm = commissionByBatchId.get(batch.id);
        if (batchComm && batch.totalNominalValueXOF > 0) {
          commissionAmountXOF = Math.round(
            (sale.nominalAmountXOF / batch.totalNominalValueXOF) * batchComm.amountXOF
          );
        } else if (
          batch.commissionRuleSnapshot?.ruleType === 'percentage' &&
          batch.commissionRuleSnapshot.ruleValue > 0
        ) {
          commissionAmountXOF = Math.round(
            (sale.nominalAmountXOF * batch.commissionRuleSnapshot.ruleValue) / 100
          );
        } else if (
          batch.commissionRuleSnapshot?.expectedCommissionAmountXOF > 0 &&
          batch.totalNominalValueXOF > 0
        ) {
          commissionAmountXOF = Math.round(
            (sale.nominalAmountXOF / batch.totalNominalValueXOF) *
              batch.commissionRuleSnapshot.expectedCommissionAmountXOF
          );
        }
      }

      // Frais Mobile Money : payés en plus par le client, prélevés par MoneyFusion
      const isGatewaySale = sale.saleType === 'online_direct' && payment?.provider === 'moneyfusion';
      const customerFeeXOF = isGatewaySale ? order?.paymentFeeXOF ?? 0 : 0;
      const recordedProviderFee = payment?.providerFeeXOF ?? order?.providerFeeXOF ?? null;
      const providerFeeEstimated = isGatewaySale && typeof recordedProviderFee !== 'number';
      const providerFeeXOF = !isGatewaySale
        ? 0
        : typeof recordedProviderFee === 'number'
          ? recordedProviderFee
          : Math.round(
              ((order ? orderChargeXOF(order) : sale.nominalAmountXOF) * resolveOnlinePaymentFeePercent()) / 100
            );

      const originChannel: AdminSaleListItemDto['originChannel'] =
        sale.saleType === 'vendor_batch_cash'
          ? 'point_de_vente'
          : order?.metadata?.linkLoginOnly
            ? 'portail_captif'
            : 'vente_en_ligne';

      return {
        id: sale.id,
        saleNumber: sale.saleNumber,
        saleType: sale.saleType,
        originChannel,
        grossAmountXOF: sale.nominalAmountXOF,
        commissionAmountXOF,
        netAmountXOF: Math.max(0, sale.netAmountXOF - commissionAmountXOF + customerFeeXOF - providerFeeXOF),
        customerFeeXOF,
        providerFeeXOF,
        providerFeeEstimated,
        currency: 'XOF',
        buyerPhone: sale.buyerPhone ?? order?.phoneNumber ?? payment?.payerPhone ?? null,
        paymentId: sale.paymentId ?? payment?.id ?? null,
        paymentReference: payment?.paymentReference ?? null,
        paymentProvider: payment?.provider ?? (sale.saleType === 'vendor_batch_cash' ? 'cash' : null),
        paymentStatus: payment?.status ?? 'confirmed',
        providerTransactionId: payment?.providerTransactionId ?? null,
        orderReference: order?.orderReference ?? null,
        ticketId: sale.ticketId ?? ticket?.id ?? null,
        ticketCode: ticket?.code ?? null,
        ticketStatus: ticket?.status ?? null,
        planId,
        planName: plan?.name ?? ticket?.planSnapshot?.planName ?? order?.planSnapshot?.planName ?? null,
        routerId,
        routerName: router?.name ?? null,
        zoneId,
        zoneName: zone?.name ?? null,
        pointOfSaleId: posId,
        pointOfSaleName: pos?.name ?? null,
        vendorId,
        vendorName: vendor?.fullName ?? vendor?.businessName ?? null,
        batchId: sale.batchId ?? null,
        batchNumber: batch?.batchNumber ?? null,
        createdAt: toIso(sale.createdAt) || new Date().toISOString(),
      };
    });

    // Tickets importés de Mikhmon déjà utilisés et rattachés à aucun vendeur : vendus par quelqu'un,
    // au prix du forfait, mais l'argent n'est suivi dans aucune caisse.
    for (const t of tickets) {
      if (t.originType !== 'imported' || t.batchId || !t.firstLoginAt) continue;
      const plan = planMap.get(t.planId) ?? null;
      const routerId = t.provisionedRouterId ?? t.targetRouterId ?? null;
      const router = routerId ? routerMap.get(routerId) ?? null : null;
      const zoneId = t.planSnapshot?.zoneId ?? plan?.zoneId ?? null;
      const zone = zoneId ? zoneMap.get(zoneId) ?? null : null;
      const price = t.planSnapshot?.priceAmountXOF ?? plan?.priceAmountXOF ?? 0;
      enriched.push({
        id: `MIKHMON-${t.id}`,
        saleNumber: `MKH-${t.code}`,
        saleType: 'mikhmon_unassigned',
        originChannel: 'mikhmon',
        routerComment: t.routerComment ?? null,
        grossAmountXOF: price,
        commissionAmountXOF: 0,
        netAmountXOF: price,
        customerFeeXOF: 0,
        providerFeeXOF: 0,
        providerFeeEstimated: false,
        currency: 'XOF',
        buyerPhone: null,
        paymentId: null,
        paymentReference: null,
        paymentProvider: 'cash',
        paymentStatus: 'confirmed',
        providerTransactionId: null,
        orderReference: null,
        ticketId: t.id,
        ticketCode: t.code,
        ticketStatus: t.status,
        planId: t.planId,
        planName: plan?.name ?? t.planSnapshot?.planName ?? null,
        routerId,
        routerName: router?.name ?? null,
        zoneId,
        zoneName: zone?.name ?? null,
        pointOfSaleId: null,
        pointOfSaleName: null,
        vendorId: null,
        vendorName: null,
        batchId: null,
        batchNumber: null,
        createdAt: toIso(t.firstLoginAt) || toIso(t.createdAt) || new Date().toISOString(),
      });
    }

    const dateFromMs = query.dateFrom ? Date.parse(query.dateFrom) : NaN;
    const dateToMs = query.dateTo ? Date.parse(query.dateTo) : NaN;
    const search = (query.search || '').trim().toLowerCase();

    const filtered = enriched
      .filter((item) => {
        if (query.saleType && query.saleType !== 'all' && item.saleType !== query.saleType) {
          return false;
        }
        if (query.planId && query.planId !== 'all' && item.planId !== query.planId) {
          return false;
        }
        if (query.routerId && query.routerId !== 'all' && item.routerId !== query.routerId) {
          return false;
        }
        if (query.zoneId && query.zoneId !== 'all' && item.zoneId !== query.zoneId) {
          return false;
        }
        if (query.vendorId && query.vendorId !== 'all' && item.vendorId !== query.vendorId) {
          return false;
        }
        if (
          query.pointOfSaleId &&
          query.pointOfSaleId !== 'all' &&
          item.pointOfSaleId !== query.pointOfSaleId
        ) {
          return false;
        }
        if (
          query.provider &&
          query.provider !== 'all' &&
          item.paymentProvider !== query.provider
        ) {
          return false;
        }
        const itemMs = toMs(item.createdAt);
        if (!Number.isNaN(dateFromMs) && itemMs < dateFromMs) return false;
        if (!Number.isNaN(dateToMs) && itemMs > dateToMs + 86_400_000) return false;
        if (search) {
          const hay = [
            item.id,
            item.saleNumber,
            item.orderReference,
            item.paymentReference,
            item.providerTransactionId,
            item.ticketCode,
            item.buyerPhone,
            item.planName,
            item.routerName,
            item.zoneName,
            item.vendorName,
            item.pointOfSaleName,
            item.batchNumber,
            item.routerComment,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

    const grossAmountXOF = filtered.reduce((s, x) => s + x.grossAmountXOF, 0);
    const commissionAmountXOF = filtered.reduce((s, x) => s + x.commissionAmountXOF, 0);
    const netAmountXOF = filtered.reduce((s, x) => s + x.netAmountXOF, 0);
    const onlineItems = filtered.filter((x) => x.saleType === 'online_direct');
    const physicalItems = filtered.filter((x) => x.saleType === 'vendor_batch_cash');
    const mikhmonItems = filtered.filter((x) => x.saleType === 'mikhmon_unassigned');

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    return {
      page,
      limit,
      total,
      totalPages,
      summary: {
        totalCount: total,
        grossAmountXOF,
        commissionAmountXOF,
        netAmountXOF,
        customerFeesXOF: filtered.reduce((s, x) => s + x.customerFeeXOF, 0),
        providerFeesXOF: filtered.reduce((s, x) => s + x.providerFeeXOF, 0),
        onlineCount: onlineItems.length,
        onlineRevenueXOF: onlineItems.reduce((s, x) => s + x.grossAmountXOF, 0),
        physicalCount: physicalItems.length,
        physicalRevenueXOF: physicalItems.reduce((s, x) => s + x.grossAmountXOF, 0),
        mikhmonCount: mikhmonItems.length,
        mikhmonRevenueXOF: mikhmonItems.reduce((s, x) => s + x.grossAmountXOF, 0),
        averageBasketXOF: total > 0 ? Math.round(grossAmountXOF / total) : 0,
      },
      items: filtered.slice(offset, offset + limit),
    };
  }

  async getSaleById(id: string, context: ExecutionContext) {
    this.requireAdmin(context);
    const sale = await this.saleRepo.findById(id);
    if (!sale) {
      throw new NotFoundError(`Vente introuvable avec l'identifiant "${id}"`);
    }

    const [payment, ticket, batch] = await Promise.all([
      sale.paymentId ? this.paymentRepo.findById(sale.paymentId) : null,
      sale.ticketId ? this.ticketRepo.findById(sale.ticketId) : null,
      sale.batchId ? this.batchRepo.findById(sale.batchId) : null,
    ]);

    const orderId =
      ticket?.orderId ?? (payment?.relatedEntityType === 'order' ? payment.relatedEntityId : null);
    const order = orderId ? await this.orderRepo.findById(orderId) : null;
    const routerId =
      ticket?.provisionedRouterId ?? ticket?.targetRouterId ?? order?.routerId ?? batch?.targetRouterId ?? null;
    const [router, zone, pos, auditLogs] = await Promise.all([
      routerId ? this.routerRepo.findById(routerId) : null,
      order?.zoneId ? this.zoneRepo.findById(order.zoneId) : null,
      sale.pointOfSaleId ? this.posRepo.findById(sale.pointOfSaleId) : null,
      order ? this.auditLogRepo.findByTarget('order', order.id, 30) : [],
    ]);

    return {
      sale: {
        id: sale.id,
        saleNumber: sale.saleNumber,
        saleType: sale.saleType,
        nominalAmountXOF: sale.nominalAmountXOF,
        netAmountXOF: sale.netAmountXOF,
        currency: sale.currency,
        buyerPhone: sale.buyerPhone,
        createdAt: toIso(sale.createdAt),
      },
      order: order ? sanitizeOrderForAdmin(order) : null,
      payment: payment ? sanitizePaymentForAdmin(payment) : null,
      ticket: ticket
        ? {
            id: ticket.id,
            code: ticket.code,
            voucherMode: ticket.voucherMode ?? (ticket.password === ticket.code ? 'vc' : 'up'),
            originType: ticket.originType,
            status: ticket.status,
            syncStatus: ticket.syncStatus || 'pending_create',
            planName: ticket.planSnapshot?.planName || null,
            durationMinutes: ticket.planSnapshot?.durationMinutes || 0,
            lastSyncedAt: toIso(ticket.lastSyncedAt),
            firstLoginAt: toIso(ticket.firstLoginAt),
          }
        : null,
      router: router ? { id: router.id, name: router.name, status: router.status } : null,
      zone: zone ? { id: zone.id, name: zone.name } : null,
      pointOfSale: pos ? { id: pos.id, name: pos.name } : null,
      auditTrail: auditLogs.map((l: AuditLogEntity) => ({
        id: l.id,
        action: l.action,
        actorRole: l.actorRole,
        timestamp: toIso(l.timestamp),
        changes: l.changes,
      })),
    };
  }

  // =========================================================================
  // 2. TRANSACTIONS & DÉTECTION D'ANOMALIES MONEYFUSION / PAIEMENTS
  // =========================================================================
  async listTransactions(
    query: {
      search?: string;
      provider?: string;
      status?: string;
      anomalyOnly?: boolean;
      dateFrom?: string;
      dateTo?: string;
      page?: number;
      limit?: number;
    },
    context: ExecutionContext
  ): Promise<AdminTransactionsListResponse> {
    this.requireAdmin(context);

    const [payments, orders, sales, tickets, routers, zones] = await sharedReadCache.getOrLoad(
      'commerce:transactions:raw',
      resolveReadCacheTtlMs(COMMERCE_READ_CACHE_TTL_MS),
      () =>
        Promise.all([
          this.paymentRepo.findAll(1000),
          this.orderRepo.findAll(1000),
          this.saleRepo.findAll(1000),
          this.ticketRepo.findAll(2000),
          this.routerRepo.findAll(500),
          this.zoneRepo.findAll(500),
        ])
    );

    const orderMap = new Map(orders.map((o) => [o.id, o]));
    const saleByPaymentId = new Map<string, SaleEntity>();
    const saleById = new Map<string, SaleEntity>();
    for (const s of sales) {
      saleById.set(s.id, s);
      if (s.paymentId) saleByPaymentId.set(s.paymentId, s);
    }
    const ticketsByOrderId = new Map<string, TicketEntity[]>();
    const ticketById = new Map<string, TicketEntity>();
    for (const t of tickets) {
      ticketById.set(t.id, t);
      if (t.orderId) {
        const list = ticketsByOrderId.get(t.orderId) || [];
        list.push(t);
        ticketsByOrderId.set(t.orderId, list);
      }
    }
    const routerMap = new Map(routers.map((r) => [r.id, r]));
    const zoneMap = new Map(zones.map((z) => [z.id, z]));

    const coveredOrderIds = new Set<string>();
    const items: AdminTransactionItemDto[] = [];

    const detectAnomalies = (
      payment: PaymentEntity | null,
      order: PublicOrderEntity | null,
      linkedTickets: TicketEntity[]
    ): TransactionAnomalyDto[] => {
      const anomalies: TransactionAnomalyDto[] = [];

      if (order && linkedTickets.length > 1) {
        anomalies.push({
          code: 'duplicate_tickets_for_order',
          severity: 'critical',
          message: `${linkedTickets.length} tickets détectés pour la même commande ${order.orderReference}`,
        });
      }

      if (payment && order && payment.amountXOF !== orderChargeXOF(order)) {
        // Tolère le cas où MoneyFusion a stocké le net après frais uniquement si paiement confirmé validé
        const diff = Math.abs(payment.amountXOF - orderChargeXOF(order));
        if (diff > 0 && payment.status !== 'confirmed') {
          anomalies.push({
            code: 'amount_mismatch',
            severity: 'critical',
            message: `Écart de montant entre paiement (${payment.amountXOF} FCFA) et commande (${order.amountXOF} FCFA)`,
          });
        }
      }

      if (
        payment?.status === 'confirmed' &&
        order &&
        order.status !== 'paid' &&
        order.status !== 'ticket_provisioning' &&
        order.status !== 'completed'
      ) {
        anomalies.push({
          code: 'payment_confirmed_order_unpaid',
          severity: 'critical',
          message: `Paiement confirmé mais commande au statut "${order.status}"`,
        });
      }

      const isPaid =
        payment?.status === 'confirmed' ||
        order?.status === 'paid' ||
        order?.status === 'ticket_provisioning' ||
        order?.status === 'completed';

      if (isPaid && order) {
        const syncedTicket = linkedTickets.find((t) => t.syncStatus === 'synced');
        if (!syncedTicket) {
          const erroredTicket = linkedTickets.find((t) => t.syncStatus === 'sync_error');
          if (erroredTicket) {
            anomalies.push({
              code: 'ticket_sync_error',
              severity: 'critical',
              message: `Paiement validé mais synchronisation MikroTik en erreur : ${erroredTicket.lastSyncError || 'inconnue'}`,
            });
          } else {
            anomalies.push({
              code: 'paid_without_ticket',
              severity: 'warning',
              message: 'Paiement confirmé sans ticket synchronisé sur le routeur MikroTik',
            });
          }
        }
      }

      return anomalies;
    };

    // 1. Tous les paiements enregistrés
    for (const payment of payments) {
      const order =
        payment.relatedEntityType === 'order'
          ? orderMap.get(payment.relatedEntityId) ?? null
          : null;
      if (order) coveredOrderIds.add(order.id);

      const sale =
        saleByPaymentId.get(payment.id) ??
        (order?.saleId ? saleById.get(order.saleId) ?? null : null);
      const orderTickets = order ? ticketsByOrderId.get(order.id) || [] : [];
      const primaryTicket =
        (order?.ticketId ? ticketById.get(order.ticketId) ?? null : null) ||
        orderTickets[0] ||
        (sale?.ticketId ? ticketById.get(sale.ticketId) ?? null : null);

      const anomalies = detectAnomalies(payment, order, orderTickets);
      const router = order?.routerId ? routerMap.get(order.routerId) ?? null : null;
      const zone = order?.zoneId ? zoneMap.get(order.zoneId) ?? null : null;

      items.push({
        id: payment.id,
        sourceType: 'payment',
        paymentReference: payment.paymentReference,
        orderReference: order?.orderReference ?? (payment.metadata?.orderReference as string) ?? null,
        orderId: order?.id ?? null,
        provider: payment.provider,
        providerTransactionId: payment.providerTransactionId,
        amountXOF: payment.amountXOF,
        currency: 'XOF',
        paymentStatus: payment.status,
        orderStatus: order?.status ?? null,
        payerPhone: payment.payerPhone ?? order?.phoneNumber ?? null,
        planName: order?.planSnapshot?.planName ?? primaryTicket?.planSnapshot?.planName ?? null,
        routerId: order?.routerId ?? null,
        routerName: router?.name ?? null,
        zoneId: order?.zoneId ?? null,
        zoneName: zone?.name ?? null,
        saleId: sale?.id ?? null,
        saleNumber: sale?.saleNumber ?? null,
        ticketId: primaryTicket?.id ?? null,
        ticketCode: primaryTicket?.code ?? null,
        ticketSyncStatus: primaryTicket?.syncStatus ?? null,
        failureReason: order?.failureReason ?? order?.lastProvisioningError ?? null,
        anomalies,
        hasAnomaly: anomalies.length > 0,
        createdAt: toIso(payment.createdAt) || new Date().toISOString(),
        confirmedAt: toIso(payment.confirmedAt),
      });
    }

    // 2. Commandes publiques sans paiement encore initié (abandonnées / expirées / en attente)
    for (const order of orders) {
      if (coveredOrderIds.has(order.id)) continue;
      const orderTickets = ticketsByOrderId.get(order.id) || [];
      const primaryTicket =
        (order.ticketId ? ticketById.get(order.ticketId) ?? null : null) || orderTickets[0] || null;
      const sale = order.saleId ? saleById.get(order.saleId) ?? null : null;
      const anomalies = detectAnomalies(null, order, orderTickets);
      const router = order.routerId ? routerMap.get(order.routerId) ?? null : null;
      const zone = order.zoneId ? zoneMap.get(order.zoneId) ?? null : null;

      items.push({
        id: order.id,
        sourceType: 'order_only',
        paymentReference: null,
        orderReference: order.orderReference,
        orderId: order.id,
        provider: 'uninitiated',
        providerTransactionId: null,
        amountXOF: order.amountXOF,
        currency: 'XOF',
        paymentStatus:
          order.status === 'expired'
            ? 'expired'
            : order.status === 'cancelled'
              ? 'cancelled'
              : order.status === 'failed'
                ? 'failed'
                : 'pending',
        orderStatus: order.status,
        payerPhone: order.phoneNumber,
        planName: order.planSnapshot?.planName ?? null,
        routerId: order.routerId,
        routerName: router?.name ?? null,
        zoneId: order.zoneId,
        zoneName: zone?.name ?? null,
        saleId: sale?.id ?? null,
        saleNumber: sale?.saleNumber ?? null,
        ticketId: primaryTicket?.id ?? null,
        ticketCode: primaryTicket?.code ?? null,
        ticketSyncStatus: primaryTicket?.syncStatus ?? null,
        failureReason: order.failureReason ?? order.lastProvisioningError ?? null,
        anomalies,
        hasAnomaly: anomalies.length > 0,
        createdAt: toIso(order.createdAt) || new Date().toISOString(),
        confirmedAt: toIso(order.paidAt),
      });
    }

    const search = (query.search || '').trim().toLowerCase();
    const dateFromMs = query.dateFrom ? Date.parse(query.dateFrom) : NaN;
    const dateToMs = query.dateTo ? Date.parse(query.dateTo) : NaN;

    const filtered = items
      .filter((tx) => {
        if (query.provider && query.provider !== 'all' && tx.provider !== query.provider) {
          return false;
        }
        if (query.status && query.status !== 'all' && tx.paymentStatus !== query.status) {
          return false;
        }
        if (query.anomalyOnly && !tx.hasAnomaly) {
          return false;
        }
        const txMs = toMs(tx.createdAt);
        if (!Number.isNaN(dateFromMs) && txMs < dateFromMs) return false;
        if (!Number.isNaN(dateToMs) && txMs > dateToMs + 86_400_000) return false;
        if (search) {
          const hay = [
            tx.id,
            tx.paymentReference,
            tx.orderReference,
            tx.providerTransactionId,
            tx.payerPhone,
            tx.ticketCode,
            tx.saleNumber,
            tx.planName,
            tx.routerName,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

    const confirmed = filtered.filter((t) => t.paymentStatus === 'confirmed');
    const pending = filtered.filter((t) => t.paymentStatus === 'pending');
    const failedOrCancelled = filtered.filter(
      (t) =>
        t.paymentStatus === 'failed' ||
        t.paymentStatus === 'cancelled' ||
        t.paymentStatus === 'expired'
    );
    const anomaliesCount = filtered.filter((t) => t.hasAnomaly).length;

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    return {
      page,
      limit,
      total,
      totalPages,
      summary: {
        totalCount: total,
        confirmedCount: confirmed.length,
        confirmedAmountXOF: confirmed.reduce((s, t) => s + t.amountXOF, 0),
        pendingCount: pending.length,
        failedOrCancelledCount: failedOrCancelled.length,
        anomaliesCount,
      },
      items: filtered.slice(offset, offset + limit),
    };
  }

  async getTransactionDetail(id: string, context: ExecutionContext) {
    this.requireAdmin(context);

    const payment = await this.paymentRepo.findById(id);
    const order = payment
      ? payment.relatedEntityType === 'order'
        ? await this.orderRepo.findById(payment.relatedEntityId)
        : null
      : await this.orderRepo.findById(id);

    if (!payment && !order) {
      throw new NotFoundError(`Transaction introuvable avec l'identifiant "${id}"`);
    }

    const [sale, ticket, auditLogs] = await Promise.all([
      payment
        ? this.saleRepo.findByPaymentId(payment.id)
        : order?.saleId
          ? this.saleRepo.findById(order.saleId)
          : null,
      order?.ticketId ? this.ticketRepo.findById(order.ticketId) : null,
      order ? this.auditLogRepo.findByTarget('order', order.id, 50) : [],
    ]);

    return {
      payment: payment ? sanitizePaymentForAdmin(payment) : null,
      order: order ? sanitizeOrderForAdmin(order) : null,
      sale: sale
        ? {
            id: sale.id,
            saleNumber: sale.saleNumber,
            saleType: sale.saleType,
            nominalAmountXOF: sale.nominalAmountXOF,
            netAmountXOF: sale.netAmountXOF,
            createdAt: toIso(sale.createdAt),
          }
        : null,
      ticket: ticket
        ? {
            id: ticket.id,
            code: ticket.code,
            voucherMode: ticket.voucherMode ?? (ticket.password === ticket.code ? 'vc' : 'up'),
            status: ticket.status,
            syncStatus: ticket.syncStatus || 'pending_create',
            lastSyncedAt: toIso(ticket.lastSyncedAt),
            lastSyncError: ticket.lastSyncError || null,
          }
        : null,
      statusHistory: auditLogs
        .sort((a, b) => toMs(a.timestamp) - toMs(b.timestamp))
        .map((l) => ({
          id: l.id,
          action: l.action,
          actorRole: l.actorRole,
          timestamp: toIso(l.timestamp),
          changes: l.changes,
        })),
    };
  }

  // =========================================================================
  // 3. CLIENTS (AGRÉGATION RÉELLE SANS COLLECTE INUTILE DE PII)
  // =========================================================================
  async listCustomers(
    query: { search?: string; page?: number; limit?: number },
    context: ExecutionContext
  ) {
    this.requireAdmin(context);

    const [orders, sales, zones] = await sharedReadCache.getOrLoad(
      'commerce:customers:raw',
      resolveReadCacheTtlMs(COMMERCE_READ_CACHE_TTL_MS),
      () =>
        Promise.all([
          this.orderRepo.findAll(1500),
          this.saleRepo.findAll(1500),
          this.zoneRepo.findAll(200),
        ])
    );
    const zoneMap = new Map(zones.map((z) => [z.id, z.name]));
    const walletBalances: Map<string, number> = this.walletService
      ? await this.walletService.listBalances().catch(() => new Map<string, number>())
      : new Map<string, number>();

    interface Acc {
      phoneNumber: string;
      normalizedKey: string;
      ordersCount: number;
      paidOrdersCount: number;
      pendingOrdersCount: number;
      failedOrAbandonedCount: number;
      salesCount: number;
      ticketIds: Set<string>;
      totalSpentXOF: number;
      lastActivityMs: number;
      firstActivityMs: number;
      zones: Set<string>;
      plans: Set<string>;
      refs: string[];
    }

    const byPhone = new Map<string, Acc>();

    const getOrCreate = (rawPhone: string, tsMs: number): Acc => {
      const key = normalizePhoneKey(rawPhone) || rawPhone.trim();
      let acc = byPhone.get(key);
      if (!acc) {
        acc = {
          // Affiché sous sa forme propre (8 chiffres) plutôt que tel que le client l'a tapé
          phoneNumber: key || rawPhone.trim(),
          normalizedKey: key,
          ordersCount: 0,
          paidOrdersCount: 0,
          pendingOrdersCount: 0,
          failedOrAbandonedCount: 0,
          salesCount: 0,
          ticketIds: new Set(),
          totalSpentXOF: 0,
          lastActivityMs: tsMs,
          firstActivityMs: tsMs,
          zones: new Set(),
          plans: new Set(),
          refs: [],
        };
        byPhone.set(key, acc);
      } else {
        if (tsMs > acc.lastActivityMs) acc.lastActivityMs = tsMs;
        if (tsMs > 0 && (acc.firstActivityMs === 0 || tsMs < acc.firstActivityMs)) {
          acc.firstActivityMs = tsMs;
        }
      }
      return acc;
    };

    for (const order of orders) {
      if (!order.phoneNumber) continue;
      const acc = getOrCreate(order.phoneNumber, toMs(order.createdAt));
      acc.ordersCount += 1;
      acc.refs.push(order.orderReference);
      if (order.status === 'paid' || order.status === 'ticket_provisioning' || order.status === 'completed') {
        acc.paidOrdersCount += 1;
        acc.totalSpentXOF += order.amountXOF || 0;
      } else if (order.status === 'pending_payment' || order.status === 'payment_processing') {
        acc.pendingOrdersCount += 1;
      } else {
        acc.failedOrAbandonedCount += 1;
      }
      if (order.ticketId) acc.ticketIds.add(order.ticketId);
      const zoneName = zoneMap.get(order.zoneId);
      if (zoneName) acc.zones.add(zoneName);
      if (order.planSnapshot?.planName) acc.plans.add(order.planSnapshot.planName);
    }

    for (const sale of sales) {
      if (!sale.buyerPhone) continue;
      const acc = getOrCreate(sale.buyerPhone, toMs(sale.createdAt));
      acc.salesCount += 1;
      if (sale.ticketId) acc.ticketIds.add(sale.ticketId);
      if (sale.saleType !== 'online_direct') {
        acc.totalSpentXOF += sale.nominalAmountXOF || 0;
      }
    }

    const search = (query.search || '').trim().toLowerCase();
    const list: AdminCustomerSummaryDto[] = Array.from(byPhone.values())
      .filter((acc) => {
        if (!search) return true;
        return (
          acc.phoneNumber.toLowerCase().includes(search) ||
          acc.normalizedKey.includes(search) ||
          acc.refs.some((r) => r.toLowerCase().includes(search))
        );
      })
      .sort((a, b) => b.lastActivityMs - a.lastActivityMs)
      .map((acc) => ({
        phoneNumber: acc.phoneNumber,
        normalizedKey: acc.normalizedKey,
        ordersCount: acc.ordersCount,
        paidOrdersCount: acc.paidOrdersCount,
        pendingOrdersCount: acc.pendingOrdersCount,
        failedOrAbandonedCount: acc.failedOrAbandonedCount,
        salesCount: acc.salesCount,
        ticketsCount: acc.ticketIds.size,
        totalSpentXOF: acc.totalSpentXOF,
        lastActivityAt: new Date(acc.lastActivityMs || Date.now()).toISOString(),
        firstActivityAt: new Date(acc.firstActivityMs || Date.now()).toISOString(),
        zonesUsed: Array.from(acc.zones),
        plansUsed: Array.from(acc.plans),
        walletBalanceXOF: walletBalances.get(acc.normalizedKey) ?? 0,
      }));

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    return {
      page,
      limit,
      total,
      totalPages,
      summary: {
        totalCustomers: total,
        payingCustomers: list.filter((c) => c.paidOrdersCount > 0 || c.salesCount > 0).length,
        totalRevenueXOF: list.reduce((s, c) => s + c.totalSpentXOF, 0),
      },
      items: list.slice(offset, offset + limit),
    };
  }

  async getCustomerHistory(phoneParam: string, context: ExecutionContext) {
    this.requireAdmin(context);
    const key = normalizePhoneKey(phoneParam);
    if (!key) {
      throw new BadRequestError('Numéro de téléphone client invalide.');
    }

    const [orders, payments, sales, tickets, routers, zones] = await Promise.all([
      this.orderRepo.findAll(1500),
      this.paymentRepo.findAll(1500),
      this.saleRepo.findAll(1500),
      this.ticketRepo.findAll(2000),
      this.routerRepo.findAll(200),
      this.zoneRepo.findAll(200),
    ]);

    const matchedOrders = orders
      .filter((o) => normalizePhoneKey(o.phoneNumber) === key)
      .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

    const orderIds = new Set(matchedOrders.map((o) => o.id));
    const matchedPayments = payments
      .filter(
        (p) =>
          normalizePhoneKey(p.payerPhone) === key ||
          (p.relatedEntityType === 'order' && orderIds.has(p.relatedEntityId))
      )
      .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

    const matchedSales = sales
      .filter(
        (s) =>
          normalizePhoneKey(s.buyerPhone) === key ||
          (s.paymentId && matchedPayments.some((p) => p.id === s.paymentId))
      )
      .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

    const ticketIds = new Set<string>([
      ...matchedOrders.map((o) => o.ticketId).filter((x): x is string => Boolean(x)),
      ...matchedSales.map((s) => s.ticketId).filter((x): x is string => Boolean(x)),
    ]);
    const matchedTickets = tickets
      .filter((t) => ticketIds.has(t.id) || (t.orderId && orderIds.has(t.orderId)))
      .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

    if (matchedOrders.length === 0 && matchedSales.length === 0) {
      throw new NotFoundError(`Aucun client trouvé pour le numéro "${phoneParam}"`);
    }

    const routerMap = new Map(routers.map((r) => [r.id, r.name]));
    const zoneMap = new Map(zones.map((z) => [z.id, z.name]));
    const wallet = this.walletService
      ? await this.walletService.getWalletForAdmin(key).catch(() => null)
      : null;

    return {
      phoneNumber: matchedOrders[0]?.phoneNumber || matchedSales[0]?.buyerPhone || phoneParam,
      wallet,
      totals: {
        ordersCount: matchedOrders.length,
        paidOrdersCount: matchedOrders.filter(
          (o) => o.status === 'paid' || o.status === 'ticket_provisioning' || o.status === 'completed'
        ).length,
        ticketsCount: matchedTickets.length,
        totalSpentXOF: matchedOrders
          .filter(
            (o) => o.status === 'paid' || o.status === 'ticket_provisioning' || o.status === 'completed'
          )
          .reduce((s, o) => s + o.amountXOF, 0),
      },
      orders: matchedOrders.map((o) => ({
        ...sanitizeOrderForAdmin(o),
        routerName: routerMap.get(o.routerId) || null,
        zoneName: zoneMap.get(o.zoneId) || null,
      })),
      payments: matchedPayments.map(sanitizePaymentForAdmin),
      tickets: matchedTickets.map((t) => ({
        id: t.id,
        code: t.code,
        voucherMode: t.voucherMode ?? (t.password === t.code ? 'vc' : 'up'),
        originType: t.originType,
        status: t.status,
        syncStatus: t.syncStatus || 'pending_create',
        planName: t.planSnapshot?.planName || null,
        durationMinutes: t.planSnapshot?.durationMinutes || 0,
        routerName:
          (t.provisionedRouterId && routerMap.get(t.provisionedRouterId)) ||
          (t.targetRouterId && routerMap.get(t.targetRouterId)) ||
          null,
        createdAt: toIso(t.createdAt),
        firstLoginAt: toIso(t.firstLoginAt),
        expiresAt: toIso(t.expiresAt),
      })),
    };
  }

  // =========================================================================
  // 4. GESTION GLOBALE DES TICKETS (PHYSIQUES + EN LIGNE + MIKROTIK mTLS)
  // =========================================================================
  async listAllTickets(
    query: {
      search?: string;
      originType?: string;
      status?: string;
      syncStatus?: string;
      routerId?: string;
      planId?: string;
      vendorId?: string;
      batchId?: string;
      dateFrom?: string;
      dateTo?: string;
      page?: number;
      limit?: number;
    },
    context: ExecutionContext
  ) {
    this.requireAdmin(context);

    const [tickets, batches, orders, plans, routers, zones, posList, vendors] =
      await sharedReadCache.getOrLoad(
        'commerce:tickets:raw',
        resolveReadCacheTtlMs(COMMERCE_READ_CACHE_TTL_MS),
        () =>
          Promise.all([
            this.ticketRepo.findAll(2500),
            this.batchRepo.findAll(500),
            this.orderRepo.findAll(1500),
            this.planRepo.findAll(500),
            this.routerRepo.findAll(500),
            this.zoneRepo.findAll(500),
            this.posRepo.findAll(500),
            this.vendorRepo.findAll(500),
          ])
      );

    const batchMap = new Map(batches.map((b) => [b.id, b]));
    const orderMap = new Map(orders.map((o) => [o.id, o]));
    const planMap = new Map(plans.map((p) => [p.id, p]));
    const routerMap = new Map(routers.map((r) => [r.id, r]));
    const zoneMap = new Map(zones.map((z) => [z.id, z]));
    const posMap = new Map(posList.map((p) => [p.id, p]));
    const vendorMap = new Map(vendors.map((v) => [v.id, v]));

    const enriched: AdminTicketListItemDto[] = tickets.map((t) => {
      const batch = t.batchId ? batchMap.get(t.batchId) ?? null : null;
      const order = t.orderId ? orderMap.get(t.orderId) ?? null : null;
      const plan = planMap.get(t.planId) ?? null;
      const routerId =
        t.provisionedRouterId ?? t.targetRouterId ?? order?.routerId ?? batch?.targetRouterId ?? null;
      const router = routerId ? routerMap.get(routerId) ?? null : null;
      const posId = t.originPointOfSaleId ?? batch?.pointOfSaleId ?? null;
      const pos = posId ? posMap.get(posId) ?? null : null;
      const zoneId = order?.zoneId ?? batch?.zoneId ?? pos?.zoneId ?? t.planSnapshot?.zoneId ?? null;
      const zone = zoneId ? zoneMap.get(zoneId) ?? null : null;
      const vendorId = batch?.assignedVendorId ?? pos?.assignedVendorId ?? null;
      const vendor = vendorId ? vendorMap.get(vendorId) ?? null : null;

      return {
        id: t.id,
        code: t.code,
        voucherMode: t.voucherMode ?? (t.password === t.code ? 'vc' : 'up'),
        originType: t.originType,
        status: t.status,
        syncStatus: t.syncStatus || 'pending_create',
        planId: t.planId,
        planName: t.planSnapshot?.planName || plan?.name || 'Forfait',
        priceAmountXOF: t.planSnapshot?.priceAmountXOF ?? plan?.priceAmountXOF ?? 0,
        durationMinutes: t.planSnapshot?.durationMinutes ?? plan?.durationMinutes ?? 0,
        routerId,
        routerName: router?.name ?? null,
        zoneId,
        zoneName: zone?.name ?? null,
        batchId: t.batchId,
        batchNumber: batch?.batchNumber ?? null,
        pointOfSaleId: posId,
        pointOfSaleName: pos?.name ?? null,
        vendorId,
        vendorName: vendor?.fullName ?? vendor?.businessName ?? null,
        orderId: t.orderId ?? null,
        orderReference: order?.orderReference ?? null,
        buyerPhone: order?.phoneNumber ?? null,
        macAddress: t.macAddress ?? null,
        consumedUptimeSeconds: t.consumedUptimeSeconds || 0,
        firstLoginAt: toIso(t.firstLoginAt),
        lastSeenAt: toIso(t.lastSeenAt),
        expiresAt: toIso(t.expiresAt),
        lastSyncedAt: toIso(t.lastSyncedAt),
        lastSyncError: t.lastSyncError ?? null,
        isTest: Boolean(t.isTest),
        createdAt: toIso(t.createdAt) || new Date().toISOString(),
      };
    });

    const search = (query.search || '').trim().toLowerCase();
    const dateFromMs = query.dateFrom ? Date.parse(query.dateFrom) : NaN;
    const dateToMs = query.dateTo ? Date.parse(query.dateTo) : NaN;

    const filtered = enriched
      .filter((t) => {
        if (query.originType && query.originType !== 'all' && t.originType !== query.originType) {
          return false;
        }
        if (query.status && query.status !== 'all' && t.status !== query.status) {
          return false;
        }
        if (query.syncStatus && query.syncStatus !== 'all' && t.syncStatus !== query.syncStatus) {
          return false;
        }
        if (query.routerId && query.routerId !== 'all' && t.routerId !== query.routerId) {
          return false;
        }
        if (query.planId && query.planId !== 'all' && t.planId !== query.planId) {
          return false;
        }
        if (query.vendorId && query.vendorId !== 'all' && t.vendorId !== query.vendorId) {
          return false;
        }
        if (query.batchId && query.batchId !== 'all' && t.batchId !== query.batchId) {
          return false;
        }
        const ms = toMs(t.createdAt);
        if (!Number.isNaN(dateFromMs) && ms < dateFromMs) return false;
        if (!Number.isNaN(dateToMs) && ms > dateToMs + 86_400_000) return false;
        if (search) {
          const hay = [
            t.code,
            t.id,
            t.orderReference,
            t.batchNumber,
            t.buyerPhone,
            t.planName,
            t.routerName,
            t.vendorName,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      })
      .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    return {
      page,
      limit,
      total,
      totalPages,
      summary: {
        totalCount: total,
        onlineCount: filtered.filter((t) => t.originType === 'online_direct').length,
        physicalCount: filtered.filter((t) => t.originType === 'physical_batch').length,
        availableCount: filtered.filter((t) => t.status === 'available').length,
        activeCount: filtered.filter((t) => t.status === 'active').length,
        disabledCount: filtered.filter((t) => t.status === 'disabled').length,
        syncedCount: filtered.filter((t) => t.syncStatus === 'synced').length,
        syncErrorCount: filtered.filter((t) => t.syncStatus === 'sync_error').length,
      },
      items: filtered.slice(offset, offset + limit),
    };
  }

  async getTicketDetail(
    ticketId: string,
    options: { liveMikrotik?: boolean },
    context: ExecutionContext
  ) {
    this.requireAdmin(context);
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) {
      throw new NotFoundError(`Ticket introuvable avec l'identifiant "${ticketId}"`);
    }

    const [batch, order, auditLogs] = await Promise.all([
      ticket.batchId ? this.batchRepo.findById(ticket.batchId) : null,
      ticket.orderId ? this.orderRepo.findById(ticket.orderId) : null,
      this.auditLogRepo.findByTarget('tickets', ticket.id, 30),
    ]);

    const routerId =
      ticket.provisionedRouterId ?? ticket.targetRouterId ?? order?.routerId ?? batch?.targetRouterId ?? null;
    const router = routerId ? await this.routerRepo.findById(routerId) : null;

    let liveMikrotik: AdminTicketLiveMikrotikState | null = null;
    if (options.liveMikrotik && router) {
      const checkedAt = new Date().toISOString();
      try {
        const { client } = this.getClientForRouter(router);
        // Lectures l'une après l'autre dans une session : appels simultanés = délai dépassé via le relais
        const readBoth = async () => {
          const users = await client.listHotspotUsers();
          const sessions = await client.listActiveHotspotSessions();
          return [users, sessions] as const;
        };
        const [users, sessions] = client.withSharedSession
          ? await client.withSharedSession(readBoth)
          : await readBoth();
        const matchedUser = users.find((u) => u.name === ticket.code) || null;
        const activeSession = sessions.find((s) => s.user === ticket.code) || null;

        liveMikrotik = {
          routerId: router.id,
          routerName: router.name,
          checkedAt,
          reachable: true,
          existsOnRouter: Boolean(matchedUser),
          disabledOnRouter: matchedUser ? matchedUser.disabled : null,
          profileOnRouter: matchedUser ? matchedUser.profile : null,
          uptimeSeconds: activeSession?.uptimeSeconds ?? matchedUser?.uptimeSeconds ?? null,
          bytesIn: activeSession?.bytesIn ?? matchedUser?.bytesIn ?? null,
          bytesOut: activeSession?.bytesOut ?? matchedUser?.bytesOut ?? null,
          macAddress: activeSession?.macAddress ?? matchedUser?.macAddress ?? null,
          activeSession,
          error: null,
        };
      } catch (err: unknown) {
        liveMikrotik = {
          routerId: router.id,
          routerName: router.name,
          checkedAt,
          reachable: false,
          existsOnRouter: false,
          disabledOnRouter: null,
          profileOnRouter: null,
          uptimeSeconds: null,
          bytesIn: null,
          bytesOut: null,
          macAddress: null,
          activeSession: null,
          error: redactSensitiveText(
            err instanceof Error ? err.message : 'Routeur MikroTik injoignable'
          ),
        };
      }
    }

    return {
      ticket: {
        id: ticket.id,
        code: ticket.code,
        voucherMode: ticket.voucherMode ?? (ticket.password === ticket.code ? 'vc' : 'up'),
        originType: ticket.originType,
        status: ticket.status,
        syncStatus: ticket.syncStatus || 'pending_create',
        planId: ticket.planId,
        planSnapshot: ticket.planSnapshot,
        targetRouterId: routerId,
        routerName: router?.name ?? null,
        batchId: ticket.batchId,
        batchNumber: batch?.batchNumber ?? null,
        orderId: ticket.orderId ?? null,
        orderReference: order?.orderReference ?? null,
        buyerPhone: order?.phoneNumber ?? null,
        macAddress: ticket.macAddress,
        consumedUptimeSeconds: ticket.consumedUptimeSeconds,
        firstLoginAt: toIso(ticket.firstLoginAt),
        lastSeenAt: toIso(ticket.lastSeenAt),
        expiresAt: toIso(ticket.expiresAt),
        lastSyncedAt: toIso(ticket.lastSyncedAt),
        lastSyncError: ticket.lastSyncError ?? null,
        syncHistory: ticket.syncHistory || [],
        createdAt: toIso(ticket.createdAt),
      },
      liveMikrotik,
      auditTrail: auditLogs.map((l) => ({
        id: l.id,
        action: l.action,
        actorId: l.actorId,
        actorRole: l.actorRole,
        timestamp: toIso(l.timestamp),
        changes: l.changes,
      })),
    };
  }

  async disableTicket(
    ticketId: string,
    reason: string,
    context: ExecutionContext
  ): Promise<{ ticket: TicketEntity; disabledOnRouter: boolean; routerMessage: string }> {
    this.requireAdmin(context);
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) {
      throw new NotFoundError(`Ticket introuvable avec l'identifiant "${ticketId}"`);
    }
    if (ticket.status === 'disabled') {
      return {
        ticket,
        disabledOnRouter: ticket.syncStatus === 'disabled_on_router',
        routerMessage: 'Ce ticket est déjà désactivé.',
      };
    }

    const routerId = ticket.provisionedRouterId ?? ticket.targetRouterId ?? null;
    const router = routerId ? await this.routerRepo.findById(routerId) : null;

    let disabledOnRouter = false;
    let routerMessage = 'Désactivé dans Firestore (aucun routeur associé).';
    let nextSyncStatus: TicketEntity['syncStatus'] = ticket.syncStatus;

    if (router && (ticket.syncStatus === 'synced' || ticket.provisionedRouterId)) {
      try {
        const { client } = this.getClientForRouter(router);
        await client.disableHotspotUser(ticket.code);
        disabledOnRouter = true;
        nextSyncStatus = 'disabled_on_router';
        routerMessage = `Compte Hotspot désactivé et session coupée sur ${router.name}.`;
      } catch (err: unknown) {
        nextSyncStatus = 'pending_disable';
        routerMessage = `Désactivé dans Firestore ; réplication MikroTik en attente (${redactSensitiveText(
          err instanceof Error ? err.message : 'routeur injoignable'
        )}).`;
      }
    }

    const updated = await this.ticketRepo.update(ticket.id, {
      status: 'disabled',
      syncStatus: nextSyncStatus,
      lastSyncError: disabledOnRouter ? null : routerMessage,
    });

    await this.auditLogRepo.createLog({
      action: 'ticket.admin_disabled',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'tickets',
      targetId: ticket.id,
      changes: {
        before: { status: ticket.status, syncStatus: ticket.syncStatus },
        after: {
          status: 'disabled',
          syncStatus: nextSyncStatus,
          disabledOnRouter,
          reason: reason.trim() || 'Désactivation administrative',
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    if (this.notificationService && ticket.originType === 'physical_batch' && ticket.batchId) {
      try {
        const batch = await this.batchRepo.findById(ticket.batchId);
        if (batch?.assignedVendorId) {
          const vendor = await this.vendorRepo.findById(batch.assignedVendorId);
          await this.notificationService.notifyVendorTicketRevoked({
            ticketId: ticket.id,
            batchId: batch.id,
            vendorId: batch.assignedVendorId,
            vendorUserId: vendor?.userId ?? null,
            planName: ticket.planSnapshot?.planName || 'Forfait Wi-Fi',
            priceAmountXOF: ticket.planSnapshot?.priceAmountXOF || 0,
            reason: reason.trim() || null,
          });
        }
      } catch {
        // Non bloquant
      }
    }

    return { ticket: updated, disabledOnRouter, routerMessage };
  }

  async reactivateTicket(
    ticketId: string,
    reason: string,
    context: ExecutionContext
  ): Promise<{ ticket: TicketEntity; reactivatedOnRouter: boolean; routerMessage: string }> {
    this.requireAdmin(context);
    const ticket = await this.ticketRepo.findById(ticketId);
    if (!ticket) {
      throw new NotFoundError(`Ticket introuvable avec l'identifiant "${ticketId}"`);
    }
    if (ticket.status !== 'disabled') {
      throw new BadRequestError(
        `Seul un ticket désactivé peut être réactivé (statut actuel : "${ticket.status}")`
      );
    }
    if (ticket.expiresAt && new Date(ticket.expiresAt) <= new Date()) {
      throw new BadRequestError('Impossible de réactiver un ticket expiré.');
    }

    const routerId = ticket.provisionedRouterId ?? ticket.targetRouterId ?? null;
    const router = routerId ? await this.routerRepo.findById(routerId) : null;

    let reactivatedOnRouter = false;
    let routerMessage = 'Réactivé dans Firestore.';
    let nextSyncStatus: TicketEntity['syncStatus'] = ticket.syncStatus;

    if (router) {
      const { client } = this.getClientForRouter(router);
      if (typeof client.enableHotspotUser === 'function') {
        await client.enableHotspotUser(ticket.code);
        reactivatedOnRouter = true;
        nextSyncStatus = 'synced';
        routerMessage = `Compte Hotspot réactivé sur ${router.name}.`;
      } else {
        throw new ServiceUnavailableError(
          'La réactivation RouterOS n’est pas prise en charge par ce transport.'
        );
      }
    }

    const restoredStatus: TicketEntity['status'] =
      ticket.originType === 'online_direct' ? 'sold' : 'available';

    const updated = await this.ticketRepo.update(ticket.id, {
      status: restoredStatus,
      syncStatus: nextSyncStatus,
      lastSyncedAt: reactivatedOnRouter ? new Date() : ticket.lastSyncedAt,
      lastSyncError: null,
    });

    await this.auditLogRepo.createLog({
      action: 'ticket.admin_reactivated',
      actorId: context.actorId,
      actorRole: context.actorRole,
      targetEntity: 'tickets',
      targetId: ticket.id,
      changes: {
        before: { status: ticket.status, syncStatus: ticket.syncStatus },
        after: {
          status: restoredStatus,
          syncStatus: nextSyncStatus,
          reactivatedOnRouter,
          reason: reason.trim() || 'Réactivation administrative',
        },
      },
      ipAddress: context.ipAddress ?? null,
      userAgent: context.userAgent ?? null,
    });

    return { ticket: updated, reactivatedOnRouter, routerMessage };
  }
}
