import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { ProtectedRoute } from './ProtectedRoute';
import { SuperAdminLayout } from '@/layouts/SuperAdminLayout';
import { AdminLayout } from '@/layouts/AdminLayout';
import { VendorLayout } from '@/layouts/VendorLayout';
import { AuthLayout } from '@/layouts/AuthLayout';
import { LoginPage } from '@/pages/auth/LoginPage';
import { SignUpPage } from '@/pages/auth/SignUpPage';
import { SuperAdminOverviewPage } from '@/pages/super-admin/SuperAdminOverviewPage';
import { ApiEndpointsPage } from '@/pages/super-admin/ApiEndpointsPage';
import { ServicesInfrastructurePage } from '@/pages/super-admin/ServicesInfrastructurePage';
import { SecurityAuditsPage } from '@/pages/super-admin/SecurityAuditsPage';
import { LogsDiagnosticsPage } from '@/pages/super-admin/LogsDiagnosticsPage';
import { IncidentsPage } from '@/pages/super-admin/IncidentsPage';
import { SystemSettingsPage } from '@/pages/super-admin/SystemSettingsPage';
import { AdminOverviewPage } from '@/pages/admin/AdminOverviewPage';
import { BatchesPage } from '@/pages/admin/BatchesPage';
import { TicketsPage } from '@/pages/admin/TicketsPage';
import { PlansPage } from '@/pages/admin/PlansPage';
import { PointsOfSalePage } from '@/pages/admin/PointsOfSalePage';
import { WifiZonesPage } from '@/pages/admin/WifiZonesPage';
import { VendorsPage } from '@/pages/admin/VendorsPage';
import { AccountingPage } from '@/pages/admin/AccountingPage';
import { CommissionsPage } from '@/pages/admin/CommissionsPage';
import { AdminPlaceholderPage } from '@/pages/admin/AdminPlaceholderPage';
import { UnauthorizedPage } from '@/pages/common/UnauthorizedPage';
import { NotFoundPage } from '@/pages/common/NotFoundPage';
import { useAuthUser } from '@/hooks/useAuthUser';

function RootRedirect(): React.JSX.Element {
  const { role } = useAuthUser();
  if (role === 'super_admin') {
    return <Navigate to="/super-admin/dashboard" replace />;
  }
  if (role === 'vendor') {
    return <Navigate to="/vendor/dashboard" replace />;
  }
  return <Navigate to="/admin/dashboard" replace />;
}

export function AppRoutes(): React.JSX.Element {
  return (
    <Routes>
      {/* Redirection racine dynamique selon le profil actif */}
      <Route path="/" element={<RootRedirect />} />

      {/* Espace Authentification */}
      <Route element={<AuthLayout />}>
        <Route path="/login/*" element={<LoginPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/sign-up/*" element={<SignUpPage />} />
        <Route path="/sign-up" element={<SignUpPage />} />
      </Route>

      {/* Page publique Erreur 403 */}
      <Route path="/unauthorized" element={<UnauthorizedPage />} />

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
        <Route path="settings" element={<SystemSettingsPage />} />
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

        {/* Lots de tickets */}
        <Route path="batches" element={<BatchesPage />} />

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

        {/* Commissions */}
        <Route path="commissions" element={<CommissionsPage />} />

        {/* Routeurs MikroTik en service (Informationnel pour Admin) */}
        <Route
          path="routers"
          element={
            <AdminPlaceholderPage
              category="Équipements Réseau"
              title="Supervision Routeurs MikroTik"
              subtitle="Configuration et clés de sécurité strictement gérées dans l'Espace Super Admin."
              endpoints={[
                { method: 'GET', path: '/api/v1/routers', role: 'Super Admin' },
              ]}
            />
          }
        />
      </Route>

      {/* =================================================================== */}
      {/* 3. ESPACE VENDEUR (Mobile-First & Espace Personnel)                 */}
      {/* =================================================================== */}
      <Route
        path="/vendor"
        element={
          <ProtectedRoute allowedRoles={['super_admin', 'vendor']}>
            <VendorLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/vendor/dashboard" replace />} />
        <Route
          path="dashboard"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Tableau de Bord Personnel"
              subtitle="Suivi de vos ventes quotidiennes, lots en cours et commissions acquises."
              endpoints={[
                { method: 'GET', path: '/api/v1/batches?vendorId=me', role: 'Vendor' },
                { method: 'GET', path: '/api/v1/commissions', role: 'Vendor' },
              ]}
            />
          }
        />
        <Route
          path="points-of-sale"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mes Points de Vente Assignés"
              subtitle="Points de vente physique où vous êtes autorisé à distribuer des tickets."
              endpoints={[
                { method: 'GET', path: '/api/v1/points-of-sale', role: 'Vendor' },
              ]}
            />
          }
        />
        <Route
          path="batches"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mes Lots de Tickets"
              subtitle="Lots physiques qui vous ont été remis et stock de tickets restants."
              endpoints={[
                { method: 'GET', path: '/api/v1/batches', role: 'Vendor' },
              ]}
            />
          }
        />
        <Route
          path="tickets"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mes Tickets en Vente"
              subtitle="Consultation des codes tickets actifs rattachés à vos lots."
              endpoints={[
                { method: 'GET', path: '/api/v1/tickets', role: 'Vendor' },
              ]}
            />
          }
        />
        <Route
          path="commissions"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mes Commissions"
              subtitle="Historique de vos rémunérations par lot et montants en attente de paiement."
              endpoints={[
                { method: 'GET', path: '/api/v1/commissions', role: 'Vendor' },
              ]}
            />
          }
        />
        <Route
          path="discrepancies"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Déclarer un Écart d'Inventaire"
              subtitle="Signalement d'un ticket perdu, endommagé ou d'un écart de caisse."
              endpoints={[
                { method: 'POST', path: '/api/v1/batches/:id/discrepancies', role: 'Vendor' },
              ]}
            />
          }
        />
        <Route
          path="profile"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mon Profil Vendeur"
              subtitle="Informations de votre compte, taux de commission et coordonnées."
              endpoints={[
                { method: 'GET', path: '/api/v1/vendors', role: 'Vendor' },
              ]}
            />
          }
        />
      </Route>

      {/* Page 404 Route Inconnue */}
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
