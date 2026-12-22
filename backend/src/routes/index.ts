import { Router } from 'express';
import { healthRoutes } from './health.routes';
import { planRoutes } from './plan.routes';
import { pointOfSaleRoutes } from './point-of-sale.routes';
import { batchRoutes } from './batch.routes';
import { wifiZoneRoutes } from './wifi-zone.routes';
import { staffRoleRoutes } from './staff-role.routes';
import { vendorRoutes } from './vendor.routes';
import { commissionRoutes } from './commission.routes';
import { dashboardRoutes } from './dashboard.routes';
import { routerRoutes } from './router.routes';
import { incidentRoutes } from './incident.routes';
import { wireguardRoutes } from './wireguard.routes';
import { withdrawalRoutes } from './withdrawal.routes';
import { onlinePayoutAdminRoutes, onlinePayoutWebhookRoutes } from './online-payout.routes';
import { authRoutes } from './auth.routes';
import { notificationRoutes } from './notification.routes';
import { publicRoutes } from './public.routes';
import { captivePortalRoutes } from './captive-portal.routes';
import { createAdminGatewayRouter } from './admin-gateway.routes';
import { adminCommerceRoutes } from './admin-commerce.routes';
import { vendorCashRoutes } from './vendor-cash.routes';

const apiRouter = Router();

// Notification MoneyFusion des retraits (avant le routeur public général)
apiRouter.use('/public/payouts', onlinePayoutWebhookRoutes);
// Endpoints publics (visiteurs non connectés & portail captif) /api/v1/public
apiRouter.use('/public', publicRoutes);

// Authentification & Profil /api/v1/auth
apiRouter.use('/auth', authRoutes);

// Endpoint de santé /api/v1/health
apiRouter.use('/health', healthRoutes);

// Routeurs MikroTik /api/v1/routers
apiRouter.use('/routers', routerRoutes);

// Forfaits /api/v1/plans
apiRouter.use('/plans', planRoutes);

// Points de vente /api/v1/points-of-sale
apiRouter.use('/points-of-sale', pointOfSaleRoutes);

// Lots physiques /api/v1/batches
apiRouter.use('/batches', batchRoutes);

// Zones Wi-Fi /api/v1/wifi-zones
apiRouter.use('/wifi-zones', wifiZoneRoutes);
apiRouter.use('/staff-roles', staffRoleRoutes);

// Vendeurs /api/v1/vendors
apiRouter.use('/vendors', vendorRoutes);

// Commissions /api/v1/commissions
apiRouter.use('/commissions', commissionRoutes);

// Supervision administrative /api/v1/admin/dashboard
apiRouter.use('/admin/dashboard', dashboardRoutes);

// Gestion des incidents /api/v1/admin/incidents
apiRouter.use('/admin/incidents', incidentRoutes);

// Module WireGuard VPN /api/v1/admin/wireguard
apiRouter.use('/admin/wireguard', wireguardRoutes);

// Demandes de retraits vendeurs /api/v1/admin/withdrawals
apiRouter.use('/admin/withdrawals', withdrawalRoutes);

// Retrait des revenus en ligne (MoneyFusion → Mobile Money) /api/v1/admin/online-payouts
apiRouter.use('/admin/online-payouts', onlinePayoutAdminRoutes);

// Gestionnaire de fichiers Hotspot / Portails captifs MikroTik /api/v1/admin/captive-portals
apiRouter.use('/admin/captive-portals', captivePortalRoutes);

// Administration Gateway Hub & Agents /api/v1/admin/gateway
apiRouter.use('/admin/gateway', createAdminGatewayRouter());

// Administration Commerciale (Ventes, Transactions, Clients & Tickets globaux) /api/v1/admin/commerce
apiRouter.use('/admin/commerce', adminCommerceRoutes);

// Caisse des vendeurs (argent à verser, versements, plafond) /api/v1/vendor-cash
apiRouter.use('/vendor-cash', vendorCashRoutes);

// Notifications utilisateur & admin /api/v1/notifications
apiRouter.use('/notifications', notificationRoutes);

export const v1Router = apiRouter;
