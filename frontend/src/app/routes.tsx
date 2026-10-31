import { Routes, Route, Navigate } from 'react-router-dom';
import { ProtectedRoute } from './ProtectedRoute';
import { AdminLayout } from '@/layouts/AdminLayout';
import { VendorLayout } from '@/layouts/VendorLayout';
import { AuthLayout } from '@/layouts/AuthLayout';
import { LoginPage } from '@/pages/auth/LoginPage';
import { SignUpPage } from '@/pages/auth/SignUpPage';
import { AdminOverviewPage } from '@/pages/admin/AdminOverviewPage';
import { AdminPlaceholderPage } from '@/pages/admin/AdminPlaceholderPage';
import { UnauthorizedPage } from '@/pages/common/UnauthorizedPage';
import { NotFoundPage } from '@/pages/common/NotFoundPage';

export function AppRoutes() {
  return (
    <Routes>
      {/* Redirection racine vers le Dashboard Admin */}
      <Route path="/" element={<Navigate to="/admin/dashboard" replace />} />

      {/* Espace Authentification */}
      <Route element={<AuthLayout />}>
        <Route path="/login/*" element={<LoginPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/sign-up/*" element={<SignUpPage />} />
        <Route path="/sign-up" element={<SignUpPage />} />
      </Route>

      {/* Pages publiques / statut */}
      <Route path="/unauthorized" element={<UnauthorizedPage />} />

      {/* =================================================================== */}
      {/* ESPACE SUPER ADMIN (Protégé RBAC super_admin)                       */}
      {/* =================================================================== */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute allowedRoles={['super_admin']}>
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
              category="Opérations Commerciales"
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
              category="Opérations Commerciales"
              title="Inventaire & Consultation des Tickets"
              subtitle="Recherche de tickets par code, lots, forfaits et état de synchronisation réseau."
              endpoints={[
                { method: 'GET', path: '/api/v1/batches/:id/tickets', role: 'Super Admin / Vendor' },
              ]}
            />
          }
        />

        {/* Routeurs MikroTik */}
        <Route
          path="routers"
          element={
            <AdminPlaceholderPage
              category="Réseau & Infrastructure"
              title="Parc de Routeurs MikroTik"
              subtitle="Gestion des équipements RouterOS v6/v7, test de connexion et chiffrement AES-256-GCM."
              endpoints={[
                { method: 'GET', path: '/api/v1/routers', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/routers', role: 'Super Admin' },
                { method: 'GET', path: '/api/v1/routers/:id', role: 'Super Admin' },
                { method: 'PATCH', path: '/api/v1/routers/:id', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/routers/:id/test-connection', role: 'Super Admin' },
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
              subtitle="Tarifs en FCFA, durées de connexion, profils RouterOS, limites données et débits."
              endpoints={[
                { method: 'GET', path: '/api/v1/plans', role: 'Public / Admin' },
                { method: 'POST', path: '/api/v1/plans', role: 'Super Admin' },
                { method: 'GET', path: '/api/v1/plans/:id', role: 'Public / Admin' },
                { method: 'PATCH', path: '/api/v1/plans/:id', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Points de Vente */}
        <Route
          path="points-of-sale"
          element={
            <AdminPlaceholderPage
              category="Réseau Commercial"
              title="Réseau de Points de Vente"
              subtitle="Localisation, rattachement aux zones Wi-Fi et affectation des vendeurs."
              endpoints={[
                { method: 'GET', path: '/api/v1/points-of-sale', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/points-of-sale', role: 'Super Admin' },
                { method: 'GET', path: '/api/v1/points-of-sale/:id', role: 'Super Admin / Vendor' },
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
              category="Réseau & Infrastructure"
              title="Zones de Couverture Wi-Fi"
              subtitle="Gestion des zones géographiques reliant les routeurs MikroTik aux points de vente."
              endpoints={[
                { method: 'GET', path: '/api/v1/wifi-zones', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/wifi-zones', role: 'Super Admin' },
                { method: 'GET', path: '/api/v1/wifi-zones/:id', role: 'Super Admin / Vendor' },
                { method: 'PATCH', path: '/api/v1/wifi-zones/:id', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Équipe Vendeurs */}
        <Route
          path="vendors"
          element={
            <AdminPlaceholderPage
              category="Organisation Commerciale"
              title="Gestion des Vendeurs"
              subtitle="Création des profils vendeurs, taux de commissionnement et affectation aux POS."
              endpoints={[
                { method: 'GET', path: '/api/v1/vendors', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/vendors', role: 'Super Admin' },
                { method: 'GET', path: '/api/v1/vendors/:id', role: 'Super Admin / Vendor' },
                { method: 'PATCH', path: '/api/v1/vendors/:id', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Comptabilité & Trésorerie */}
        <Route
          path="accounting"
          element={
            <AdminPlaceholderPage
              category="Finance & Comptabilité"
              title="Comptabilité & Rapprochements"
              subtitle="Encaissements physiques, créances exigibles, gestion des litiges et des trop-perçus."
              endpoints={[
                { method: 'GET', path: '/api/v1/admin/dashboard/financials', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/batches/:id/collections', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/batches/:id/discrepancies/:id/resolve', role: 'Super Admin' },
                { method: 'POST', path: '/api/v1/batches/:id/refunds', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Commissions */}
        <Route
          path="commissions"
          element={
            <AdminPlaceholderPage
              category="Finance & Comptabilité"
              title="Commissions des Vendeurs"
              subtitle="Suivi des commissions générées sur les lots clôturés et enregistrement des versements."
              endpoints={[
                { method: 'GET', path: '/api/v1/commissions/:id', role: 'Super Admin / Vendor' },
                { method: 'POST', path: '/api/v1/commissions/:id/payout', role: 'Super Admin' },
              ]}
            />
          }
        />

        {/* Paramètres Système */}
        <Route
          path="settings"
          element={
            <AdminPlaceholderPage
              category="Configuration Globale"
              title="Paramètres de la Plateforme"
              subtitle="Variables d'environnement, clés de chiffrement et connecteurs réseau."
              endpoints={[
                { method: 'GET', path: '/api/v1/health', role: 'Public' },
              ]}
            />
          }
        />
      </Route>

      {/* =================================================================== */}
      {/* ESPACE VENDEUR (Protégé RBAC vendor / super_admin)                  */}
      {/* =================================================================== */}
      <Route
        path="/vendor"
        element={
          <ProtectedRoute allowedRoles={['vendor', 'super_admin']}>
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
              title="Tableau de Bord Vendeur"
              subtitle="Aperçu des lots attribués, ventes réalisées et commissions à percevoir."
              endpoints={[{ method: 'GET', path: '/api/v1/batches', role: 'Vendor' }]}
            />
          }
        />
        <Route
          path="points-of-sale"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mes Points de Vente"
              subtitle="Points de vente attribués pour la distribution de tickets."
              endpoints={[{ method: 'GET', path: '/api/v1/points-of-sale', role: 'Vendor' }]}
            />
          }
        />
        <Route
          path="batches"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mes Lots en Cours"
              subtitle="Lots physiques assignés et suivi du stock de tickets."
              endpoints={[{ method: 'GET', path: '/api/v1/batches', role: 'Vendor' }]}
            />
          }
        />
        <Route
          path="tickets"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mes Tickets"
              subtitle="Tickets disponibles à la vente sur mes points de vente."
              endpoints={[{ method: 'GET', path: '/api/v1/batches/:id/tickets', role: 'Vendor' }]}
            />
          }
        />
        <Route
          path="commissions"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mes Commissions"
              subtitle="Historique des commissions acquises et des paiements reçus."
              endpoints={[{ method: 'GET', path: '/api/v1/commissions/:id', role: 'Vendor' }]}
            />
          }
        />
        <Route
          path="discrepancies"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Déclaration d'Écart de Caisse"
              subtitle="Signalement d'une anomalie sur les tickets ou encaissements d'un lot."
              endpoints={[{ method: 'POST', path: '/api/v1/batches/:id/discrepancies', role: 'Vendor' }]}
            />
          }
        />
        <Route
          path="profile"
          element={
            <AdminPlaceholderPage
              category="Espace Vendeur"
              title="Mon Profil Vendeur"
              subtitle="Coordonnées, informations de contact et taux de commission contractuel."
              endpoints={[{ method: 'GET', path: '/api/v1/vendors/:id', role: 'Vendor' }]}
            />
          }
        />
      </Route>

      {/* Page 404 par défaut */}
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
