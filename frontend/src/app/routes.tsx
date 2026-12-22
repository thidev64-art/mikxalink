import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { ProtectedRoute } from './ProtectedRoute';
import { SuperAdminLayout } from '@/layouts/SuperAdminLayout';
import { AdminLayout } from '@/layouts/AdminLayout';
import { VendorLayout } from '@/layouts/VendorLayout';
import { AuthLayout } from '@/layouts/AuthLayout';
import { LoginPage } from '@/pages/auth/LoginPage';
import { SignUpPage } from '@/pages/auth/SignUpPage';
import { AcceptInvitationPage } from '@/pages/auth/AcceptInvitationPage';
import { SuperAdminOverviewPage } from '@/pages/super-admin/SuperAdminOverviewPage';
import { ApiEndpointsPage } from '@/pages/super-admin/ApiEndpointsPage';
import { ServicesInfrastructurePage } from '@/pages/super-admin/ServicesInfrastructurePage';
import { SecurityAuditsPage } from '@/pages/super-admin/SecurityAuditsPage';
import { LogsDiagnosticsPage } from '@/pages/super-admin/LogsDiagnosticsPage';
import { IncidentsPage } from '@/pages/super-admin/IncidentsPage';
import { WireguardPage } from '@/pages/super-admin/WireguardPage';
import { SystemSettingsPage } from '@/pages/super-admin/SystemSettingsPage';
import { TeamRolesPage } from '@/pages/super-admin/TeamRolesPage';
import { AdminOverviewPage } from '@/pages/admin/AdminOverviewPage';
import { AdminStatisticsPage } from '@/pages/admin/AdminStatisticsPage';
import { BatchesPage } from '@/pages/admin/BatchesPage';
import { AdminDiscrepanciesPage } from '@/pages/admin/AdminDiscrepanciesPage';
import { TicketsPage } from '@/pages/admin/TicketsPage';
import { PlansPage } from '@/pages/admin/PlansPage';
import { PointsOfSalePage } from '@/pages/admin/PointsOfSalePage';
import { WifiZonesPage } from '@/pages/admin/WifiZonesPage';
import { VendorsPage } from '@/pages/admin/VendorsPage';
import { AccountingPage } from '@/pages/admin/AccountingPage';
import { OnlinePayoutsPage } from '@/pages/admin/OnlinePayoutsPage';
import { VendorCashPage as AdminVendorCashPage } from '@/pages/admin/VendorCashPage';
import { CommissionsPage } from '@/pages/admin/CommissionsPage';
import { AdminRoutersPage } from '@/pages/admin/AdminRoutersPage';
import { AdminRouterMonitoringPage } from '@/pages/admin/AdminRouterMonitoringPage';
import { AdminCaptivePortalExplorerPage } from '@/pages/admin/AdminCaptivePortalExplorerPage';
import { AdminCaptivePortalEditorPage } from '@/pages/admin/AdminCaptivePortalEditorPage';
import { AdminWalledGardenPage } from '@/pages/admin/AdminWalledGardenPage';
import { AdminOnlineTicketsConfigPage } from '@/pages/admin/AdminOnlineTicketsConfigPage';
import { AdminSalesTransactionsPage } from '@/pages/admin/AdminSalesTransactionsPage';
import { AdminCustomersPage } from '@/pages/admin/AdminCustomersPage';
import { AdminAuditLogsPage } from '@/pages/admin/AdminAuditLogsPage';
import { VendorDashboardPage } from '@/pages/vendor/VendorDashboardPage';
import { VendorPointsOfSalePage } from '@/pages/vendor/VendorPointsOfSalePage';
import { VendorBatchesPage } from '@/pages/vendor/VendorBatchesPage';
import { VendorTicketsPage } from '@/pages/vendor/VendorTicketsPage';
import { VendorCommissionsPage } from '@/pages/vendor/VendorCommissionsPage';
import { VendorDiscrepanciesPage } from '@/pages/vendor/VendorDiscrepanciesPage';
import { VendorProfilePage } from '@/pages/vendor/VendorProfilePage';
import { VendorCashPage } from '@/pages/vendor/VendorCashPage';
import { UnauthorizedPage } from '@/pages/common/UnauthorizedPage';
import { NotFoundPage } from '@/pages/common/NotFoundPage';
import { UnassignedAccountPage } from '@/pages/auth/UnassignedAccountPage';
import { PublicBuyLayout } from '@/layouts/PublicBuyLayout';
import { PublicCatalogPage } from '@/pages/public/PublicCatalogPage';
import { PublicCheckoutPage } from '@/pages/public/PublicCheckoutPage';
import { PublicPaymentPage } from '@/pages/public/PublicPaymentPage';
import { PublicOrderStatusPage } from '@/pages/public/PublicOrderStatusPage';
import { PublicRecoverTicketPage } from '@/pages/public/PublicRecoverTicketPage';
import { PublicPointsOfSalePage } from '@/pages/public/PublicPointsOfSalePage';
import { LandingPage } from '@/pages/public/LandingPage';
import { useAuthUser } from '@/hooks/useAuthUser';
import { MikxaLinkLogo } from '@/components/brand/MikxaLinkLogo';

function RoleDashboardRedirect(): React.JSX.Element {
  const { isLoaded, isSignedIn, role } = useAuthUser();

  if (!isLoaded) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-[#F7F8FA] text-[#0B0B0E]">
        <div className="mb-5 animate-pulse">
          <MikxaLinkLogo layout="vertical" size="md" theme="light" />
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold text-[#4B505C]">
          <div className="w-2 h-2 rounded-full bg-[#E86A1C] animate-ping" />
          <span>Initialisation sécurisée MIKXALINK...</span>
        </div>
      </div>
    );
  }

  if (!isSignedIn) {
    return <Navigate to="/login" replace />;
  }

  if (role === 'super_admin') {
    return <Navigate to="/super-admin/dashboard" replace />;
  }
  if (role === 'admin') {
    return <Navigate to="/admin/dashboard" replace />;
  }
  if (role === 'vendor') {
    return <Navigate to="/vendor/dashboard" replace />;
  }

  return <Navigate to="/unassigned" replace />;
}

export function AppRoutes(): React.JSX.Element {
  return (
    <Routes>
      {/* Landing page publique officielle MIKXALINK */}
      <Route path="/" element={<LandingPage />} />

      {/* Redirection dynamique post-connexion selon le profil actif */}
      <Route path="/dashboard" element={<RoleDashboardRedirect />} />

      {/* Espace Authentification */}
      <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
      <Route path="/unassigned" element={<UnassignedAccountPage />} />
      <Route element={<AuthLayout />}>
        <Route path="/login/*" element={<LoginPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/sign-up/*" element={<SignUpPage />} />
        <Route path="/sign-up" element={<SignUpPage />} />
      </Route>

      {/* Page publique Erreur 403 */}
      <Route path="/unauthorized" element={<UnauthorizedPage />} />

      {/* =================================================================== */}
      {/* 0. PARCOURS PUBLIC D'ACHAT DE TICKET WI-FI (SANS COMPTE CLIENT)     */}
      {/* =================================================================== */}
      <Route path="/buy" element={<PublicBuyLayout />}>
        <Route index element={<PublicCatalogPage />} />
        <Route path="checkout" element={<PublicCheckoutPage />} />
        <Route path="payment" element={<PublicPaymentPage />} />
        <Route path="order/:reference" element={<PublicOrderStatusPage />} />
        <Route path="recover" element={<PublicRecoverTicketPage />} />
      </Route>

      {/* Page publique d'information Points de Vente (Mission 05.16-A) */}
      <Route path="/points-de-vente" element={<PublicBuyLayout />}>
        <Route index element={<PublicPointsOfSalePage />} />
      </Route>

      {/* =================================================================== */}
      {/* 1. ESPACE SUPER ADMIN — PROPRIÉTAIRE TECHNIQUE & DEVOPS              */}
      {/* =================================================================== */}
      <Route
        path="/super-admin"
        element={
          <ProtectedRoute allowedRoles={['super_admin']}>
            <SuperAdminLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/super-admin/dashboard" replace />} />
        <Route path="dashboard" element={<SuperAdminOverviewPage />} />
        <Route path="api-endpoints" element={<ApiEndpointsPage />} />
        <Route path="services" element={<ServicesInfrastructurePage />} />
        <Route path="security" element={<SecurityAuditsPage />} />
        <Route path="logs" element={<LogsDiagnosticsPage />} />
        <Route path="incidents" element={<IncidentsPage />} />
        <Route path="wireguard" element={<WireguardPage />} />
        <Route path="settings" element={<SystemSettingsPage />} />
        <Route path="team" element={<TeamRolesPage />} />
      </Route>

      {/* =================================================================== */}
      {/* 2. ESPACE ADMIN OPÉRATIONNEL — GESTION COMMERCIALE & RÉSEAU          */}
      {/* =================================================================== */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute allowedRoles={['super_admin', 'admin']}>
            <AdminLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/admin/dashboard" replace />} />
        <Route path="dashboard" element={<AdminOverviewPage />} />
        <Route path="statistics" element={<AdminStatisticsPage />} />

        {/* Commerce, Ventes, Transactions & Clients */}
        <Route path="sales" element={<AdminSalesTransactionsPage />} />
        <Route path="customers" element={<AdminCustomersPage />} />
        <Route path="audit-logs" element={<AdminAuditLogsPage />} />

        {/* Lots de tickets */}
        <Route path="batches" element={<BatchesPage />} />

        {/* Écarts et régularisations */}
        <Route path="discrepancies" element={<AdminDiscrepanciesPage />} />

        {/* Tickets physiques */}
        <Route path="tickets" element={<TicketsPage />} />

        {/* Forfaits Hotspot */}
        <Route path="plans" element={<PlansPage />} />

        {/* Points de vente */}
        <Route path="points-of-sale" element={<PointsOfSalePage />} />

        {/* Zones Wi-Fi */}
        <Route path="wifi-zones" element={<WifiZonesPage />} />

        {/* Vendeurs */}
        <Route path="vendors" element={<VendorsPage />} />

        {/* Comptabilité & Trésorerie */}
        <Route path="accounting" element={<AccountingPage />} />
        <Route path="online-payouts" element={<OnlinePayoutsPage />} />

        {/* Caisse des vendeurs : argent des tickets vendus à verser */}
        <Route path="vendor-cash" element={<AdminVendorCashPage />} />

        {/* Commissions */}
        <Route path="commissions" element={<CommissionsPage />} />

        {/* Routeurs MikroTik en service */}
        <Route path="routers" element={<AdminRoutersPage />} />
        <Route path="routers/:id/monitor" element={<AdminRouterMonitoringPage />} />

        {/* Portails captifs — Explorateur, Éditeur et Walled Garden */}
        <Route path="captive-portals/files" element={<AdminCaptivePortalExplorerPage />} />
        <Route path="captive-portals/editor" element={<AdminCaptivePortalEditorPage />} />
        <Route path="captive-portals/editor/:routerId" element={<AdminCaptivePortalEditorPage />} />
        <Route path="walled-garden" element={<AdminWalledGardenPage />} />
        <Route path="walled-garden/:routerId" element={<AdminWalledGardenPage />} />
        <Route path="online-tickets" element={<AdminOnlineTicketsConfigPage />} />
        <Route path="online-tickets/:routerId" element={<AdminOnlineTicketsConfigPage />} />
      </Route>

      {/* =================================================================== */}
      {/* 3. ESPACE VENDEUR (Mobile-First & Espace Personnel)                 */}
      {/* =================================================================== */}
      <Route
        path="/vendor"
        element={
          <ProtectedRoute allowedRoles={['super_admin', 'admin', 'vendor']}>
            <VendorLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/vendor/dashboard" replace />} />
        <Route path="dashboard" element={<VendorDashboardPage />} />
        <Route path="points-of-sale" element={<VendorPointsOfSalePage />} />
        <Route path="point-of-sale" element={<VendorPointsOfSalePage />} />
        <Route path="batches" element={<VendorBatchesPage />} />
        <Route path="tickets" element={<VendorTicketsPage />} />
        <Route path="commissions" element={<VendorCommissionsPage />} />
        <Route path="cash" element={<VendorCashPage />} />
        <Route path="discrepancies" element={<VendorDiscrepanciesPage />} />
        <Route path="profile" element={<VendorProfilePage />} />
      </Route>

      {/* Page 404 Route Inconnue */}
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
