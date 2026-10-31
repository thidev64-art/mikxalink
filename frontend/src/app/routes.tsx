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
        <Route
          path="batches"
          element={
            <AdminPlaceholderPage
              category="Distribution Commerciale"
              title="Gestion des Lots de Tickets"
              subtitle="Création, attribution aux points de vente, suivi comptable et réconciliation."
              endpoints={[
                { method: 'GET', path: '/api/v1/batches', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/batches', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/batches/:id/assign', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/batches/:id/generate', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/batches/:id/sync', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/batches/:id/returns', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/batches/:id/reconcile', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Tickets physiques */}
        <Route
          path="tickets"
          element={
            <AdminPlaceholderPage
              category="Distribution Commerciale"
              title="Inventaire des Tickets Hotspot"
              subtitle="Recherche, filtrage, suivi de consommation et révocations actives RouterOS."
              endpoints={[
                { method: 'GET', path: '/api/v1/tickets', role: 'Super Admin / Vendor' },
                { method: 'GET', path: '/api/v1/tickets/:id', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/tickets/:id/consume', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/tickets/:id/disable', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Forfaits Hotspot */}
        <Route
          path="plans"
          element={
            <AdminPlaceholderPage
              category="Catalogue Commercial"
              title="Catalogue des Forfaits Hotspot"
              subtitle="Paramétrage des offres (durées, quotas data, profils MikroTik et tarifs FCFA)."
              endpoints={[
                { method: 'GET', path: '/api/v1/plans', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/plans', role: 'Super Admin' },
                { method: 'PATCH', path: '/api/v1/plans/:id', role: 'Super Admin' },
                { method: 'DELETE', path: '/api/v1/plans/:id', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Points de vente */}
        <Route
          path="points-of-sale"
          element={
            <AdminPlaceholderPage
              category="Réseau de Vente"
              title="Réseau des Points de Vente"
              subtitle="Boutiques, kiosques et comptoirs physiques rattachés aux zones Wi-Fi."
              endpoints={[
                { method: 'GET', path: '/api/v1/points-of-sale', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/points-of-sale', role: 'Super Admin' },
                { method: 'PATCH', path: '/api/v1/points-of-sale/:id', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Zones Wi-Fi */}
        <Route
          path="wifi-zones"
          element={
            <AdminPlaceholderPage
              category="Réseau & Couverture"
              title="Périmètres des Zones Wi-Fi"
              subtitle="Couverture géographique multi-tenant reliant routeurs et points de vente."
              endpoints={[
                { method: 'GET', path: '/api/v1/wifi-zones', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/wifi-zones', role: 'Super Admin' },
                { method: 'PATCH', path: '/api/v1/wifi-zones/:id', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Vendeurs */}
        <Route
          path="vendors"
          element={
            <AdminPlaceholderPage
              category="Équipe Commerciale"
              title="Gestion des Vendeurs"
              subtitle="Comptes vendeurs, affectations points de vente et taux de commission."
              endpoints={[
                { method: 'GET', path: '/api/v1/vendors', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/vendors', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Comptabilité & Trésorerie */}
        <Route
          path="accounting"
          element={
            <AdminPlaceholderPage
              category="Finance & Trésorerie"
              title="Comptabilité & Trésorerie Commerciale"
              subtitle="Suivi des encaissements physiques, réconciliation des lots et solde net."
              endpoints={[
                { method: 'GET', path: '/api/v1/batches', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/batches/:id/reconcile', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Commissions */}
        <Route
          path="commissions"
          element={
            <AdminPlaceholderPage
              category="Finance & Rétributions"
              title="Rétribution des Vendeurs"
              subtitle="Calcul automatique des commissions sur lots vendus et état des versements."
              endpoints={[
                { method: 'GET', path: '/api/v1/commissions', role: 'Super Admin / Vendor' },
              ]}
            />
          }
        />

        {/* Routeurs MikroTik en service */}
        <Route
          path="routers"
          element={
            <AdminPlaceholderPage
              category="Équipements Réseau"
              title="Parc Routeurs MikroTik"
              subtitle="Statut de connectivité des routeurs Hotspot par zone et déclenchement de synchronisation."
              endpoints={[
                { method: 'GET', path: '/api/v1/routers', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/routers/:id/sync', role: 'Super Admin' },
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
