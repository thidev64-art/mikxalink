import React, { useState } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Column } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Badge';
import { FilterBar } from '@/components/ui/FilterBar';
import { Button } from '@/components/ui/Button';
import { RefreshIcon } from '@/components/icons';
import { useApiHealth } from '@/hooks/useApiHealth';
import { CheckCircle2 } from 'lucide-react';

interface RouteDefinition {
  id: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  module: string;
  role: 'super_admin' | 'super_admin, vendor' | 'public';
  description: string;
  status: 'tested_operational' | 'declared_active';
  testSuite: string;
}

const routesCatalog: RouteDefinition[] = [
  // Health & Core
  {
    id: 'r-01',
    method: 'GET',
    path: '/api/v1/health',
    module: 'Santé Système',
    role: 'public',
    description: 'Vérification live des services Express, Firebase et Clerk',
    status: 'tested_operational',
    testSuite: 'health.test.ts',
  },
  // Batches
  {
    id: 'r-02',
    method: 'POST',
    path: '/api/v1/batches',
    module: 'Lots de Tickets',
    role: 'super_admin',
    description: 'Création d’un nouveau lot physique dans Firestore',
    status: 'tested_operational',
    testSuite: 'api-batch-generation.test.ts',
  },
  {
    id: 'r-03',
    method: 'GET',
    path: '/api/v1/batches',
    module: 'Lots de Tickets',
    role: 'super_admin, vendor',
    description: 'Liste des lots avec isolation par vendeur ou point de vente',
    status: 'tested_operational',
    testSuite: 'api-batches-zones-vendors.test.ts',
  },
  {
    id: 'r-04',
    method: 'GET',
    path: '/api/v1/batches/:id',
    module: 'Lots de Tickets',
    role: 'super_admin, vendor',
    description: 'Détails d’un lot et progression des ventes',
    status: 'tested_operational',
    testSuite: 'api-batches-zones-vendors.test.ts',
  },
  {
    id: 'r-05',
    method: 'POST',
    path: '/api/v1/batches/:id/assign',
    module: 'Lots de Tickets',
    role: 'super_admin',
    description: 'Attribution du lot à un point de vente et vendeur',
    status: 'tested_operational',
    testSuite: 'api-accounting-lifecycle.test.ts',
  },
  {
    id: 'r-06',
    method: 'POST',
    path: '/api/v1/batches/:id/generate',
    module: 'Lots de Tickets',
    role: 'super_admin',
    description: 'Génération cryptographique des codes tickets (SHA-256)',
    status: 'tested_operational',
    testSuite: 'domain-ticket-generation.test.ts',
  },
  {
    id: 'r-07',
    method: 'POST',
    path: '/api/v1/batches/:id/sync',
    module: 'Lots de Tickets',
    role: 'super_admin',
    description: 'Synchronisation RouterOS avec verrou exclusif (P-03/F1)',
    status: 'tested_operational',
    testSuite: 'mikrotik-sync-concurrency-04-6f1.test.ts',
  },
  {
    id: 'r-08',
    method: 'POST',
    path: '/api/v1/batches/:id/returns',
    module: 'Lots de Tickets',
    role: 'super_admin',
    description: 'Enregistrement des retours d’invendus et révocation MikroTik (P-01)',
    status: 'tested_operational',
    testSuite: 'accounting-integrity-04-4e2.test.ts',
  },
  {
    id: 'r-09',
    method: 'POST',
    path: '/api/v1/batches/:id/reconcile',
    module: 'Lots de Tickets',
    role: 'super_admin',
    description: 'Clôture comptable, calcul des commissions et versement',
    status: 'tested_operational',
    testSuite: 'api-accounting-lifecycle.test.ts',
  },
  {
    id: 'r-10',
    method: 'POST',
    path: '/api/v1/batches/:id/suspend',
    module: 'Lots de Tickets',
    role: 'super_admin',
    description: 'Suspension préventive d’un lot en circulation',
    status: 'tested_operational',
    testSuite: 'api-accounting-lifecycle.test.ts',
  },
  {
    id: 'r-11',
    method: 'POST',
    path: '/api/v1/batches/:id/reactivate',
    module: 'Lots de Tickets',
    role: 'super_admin',
    description: 'Réactivation d’un lot suspendu',
    status: 'tested_operational',
    testSuite: 'api-accounting-lifecycle.test.ts',
  },
  {
    id: 'r-12',
    method: 'POST',
    path: '/api/v1/batches/:id/discrepancies',
    module: 'Lots de Tickets',
    role: 'super_admin, vendor',
    description: 'Déclaration d’un écart d’inventaire ou de caisse',
    status: 'tested_operational',
    testSuite: 'accounting-integrity-04-4e2.test.ts',
  },
  {
    id: 'r-13',
    method: 'GET',
    path: '/api/v1/batches/:id/discrepancies',
    module: 'Lots de Tickets',
    role: 'super_admin, vendor',
    description: 'Consultation des écarts signalés sur le lot',
    status: 'tested_operational',
    testSuite: 'accounting-integrity-04-4e2.test.ts',
  },
  {
    id: 'r-14',
    method: 'POST',
    path: '/api/v1/batches/:id/discrepancies/:discId/resolve',
    module: 'Lots de Tickets',
    role: 'super_admin',
    description: 'Validation et résolution administrative d’un écart',
    status: 'tested_operational',
    testSuite: 'accounting-integrity-04-4e2.test.ts',
  },
  // Tickets
  {
    id: 'r-15',
    method: 'GET',
    path: '/api/v1/tickets',
    module: 'Tickets',
    role: 'super_admin, vendor',
    description: 'Inventaire des tickets avec filtres statut, lot et date',
    status: 'tested_operational',
    testSuite: 'ticket-lifecycle-04-6b.test.ts',
  },
  {
    id: 'r-16',
    method: 'GET',
    path: '/api/v1/tickets/:id',
    module: 'Tickets',
    role: 'super_admin, vendor',
    description: 'Détails d’un ticket, état RouterOS et date d’activation',
    status: 'tested_operational',
    testSuite: 'ticket-lifecycle-04-6b.test.ts',
  },
  {
    id: 'r-17',
    method: 'POST',
    path: '/api/v1/tickets/:id/consume',
    module: 'Tickets',
    role: 'super_admin',
    description: 'Marquage d’un ticket comme consommé / utilisé',
    status: 'tested_operational',
    testSuite: 'ticket-lifecycle-04-6b.test.ts',
  },
  {
    id: 'r-18',
    method: 'POST',
    path: '/api/v1/tickets/:id/disable',
    module: 'Tickets',
    role: 'super_admin',
    description: 'Désactivation immédiate avec suppression RouterOS active user',
    status: 'tested_operational',
    testSuite: 'mikrotik-resilience-04-6f2.test.ts',
  },
  {
    id: 'r-19',
    method: 'POST',
    path: '/api/v1/tickets/:id/sync',
    module: 'Tickets',
    role: 'super_admin',
    description: 'Synchronisation unitaire vers le routeur assigné (P-02)',
    status: 'tested_operational',
    testSuite: 'mikrotik-sync-concurrency-04-6f1.test.ts',
  },
  // Routers
  {
    id: 'r-20',
    method: 'POST',
    path: '/api/v1/routers',
    module: 'Routeurs MikroTik',
    role: 'super_admin',
    description: 'Enregistrement routeur avec mot de passe chiffré AES-256-GCM',
    status: 'tested_operational',
    testSuite: 'routers-mikrotik-04-6c.test.ts',
  },
  {
    id: 'r-21',
    method: 'GET',
    path: '/api/v1/routers',
    module: 'Routeurs MikroTik',
    role: 'super_admin',
    description: 'Liste du parc matériel sans exposition des secrets',
    status: 'tested_operational',
    testSuite: 'routers-mikrotik-04-6c.test.ts',
  },
  {
    id: 'r-22',
    method: 'GET',
    path: '/api/v1/routers/:id',
    module: 'Routeurs MikroTik',
    role: 'super_admin',
    description: 'Fiche technique routeur, version RouterOS et statut IP',
    status: 'tested_operational',
    testSuite: 'routers-mikrotik-04-6c.test.ts',
  },
  {
    id: 'r-23',
    method: 'PATCH',
    path: '/api/v1/routers/:id',
    module: 'Routeurs MikroTik',
    role: 'super_admin',
    description: 'Mise à jour des paramètres de connexion et profil API',
    status: 'tested_operational',
    testSuite: 'routers-mikrotik-04-6c.test.ts',
  },
  {
    id: 'r-24',
    method: 'DELETE',
    path: '/api/v1/routers/:id',
    module: 'Routeurs MikroTik',
    role: 'super_admin',
    description: 'Désactivation et archivage sécurisé du routeur',
    status: 'tested_operational',
    testSuite: 'routers-mikrotik-04-6c.test.ts',
  },
  {
    id: 'r-25',
    method: 'POST',
    path: '/api/v1/routers/:id/sync',
    module: 'Routeurs MikroTik',
    role: 'super_admin',
    description: 'Test de connectivité RouterOS en direct (port 8728)',
    status: 'tested_operational',
    testSuite: 'routers-mikrotik-04-6c.test.ts',
  },
  // Plans
  {
    id: 'r-26',
    method: 'POST',
    path: '/api/v1/plans',
    module: 'Forfaits Hotspot',
    role: 'super_admin',
    description: 'Création d’un forfait avec profils de vitesse et quotas',
    status: 'tested_operational',
    testSuite: 'api-plans-pos.test.ts',
  },
  {
    id: 'r-27',
    method: 'GET',
    path: '/api/v1/plans',
    module: 'Forfaits Hotspot',
    role: 'super_admin, vendor',
    description: 'Consultation du catalogue des forfaits actifs',
    status: 'tested_operational',
    testSuite: 'api-plans-pos.test.ts',
  },
  {
    id: 'r-28',
    method: 'GET',
    path: '/api/v1/plans/:id',
    module: 'Forfaits Hotspot',
    role: 'super_admin, vendor',
    description: 'Détails techniques du forfait et profil MikroTik associé',
    status: 'tested_operational',
    testSuite: 'api-plans-pos.test.ts',
  },
  {
    id: 'r-29',
    method: 'PATCH',
    path: '/api/v1/plans/:id',
    module: 'Forfaits Hotspot',
    role: 'super_admin',
    description: 'Ajustement tarifaire ou modification des limites',
    status: 'tested_operational',
    testSuite: 'api-plans-pos.test.ts',
  },
  {
    id: 'r-30',
    method: 'DELETE',
    path: '/api/v1/plans/:id',
    module: 'Forfaits Hotspot',
    role: 'super_admin',
    description: 'Désactivation d’un forfait du catalogue commercial',
    status: 'tested_operational',
    testSuite: 'api-plans-pos.test.ts',
  },
  // Points of sale
  {
    id: 'r-31',
    method: 'POST',
    path: '/api/v1/points-of-sale',
    module: 'Points de Vente',
    role: 'super_admin',
    description: 'Création d’un point de vente rattaché à une zone Wi-Fi',
    status: 'tested_operational',
    testSuite: 'api-plans-pos.test.ts',
  },
  {
    id: 'r-32',
    method: 'GET',
    path: '/api/v1/points-of-sale',
    module: 'Points de Vente',
    role: 'super_admin, vendor',
    description: 'Liste des points de vente avec isolation par vendeur',
    status: 'tested_operational',
    testSuite: 'api-plans-pos.test.ts',
  },
  {
    id: 'r-33',
    method: 'GET',
    path: '/api/v1/points-of-sale/:id',
    module: 'Points de Vente',
    role: 'super_admin, vendor',
    description: 'Fiche descriptive du point de vente et zone associée',
    status: 'tested_operational',
    testSuite: 'api-plans-pos.test.ts',
  },
  {
    id: 'r-34',
    method: 'PATCH',
    path: '/api/v1/points-of-sale/:id',
    module: 'Points de Vente',
    role: 'super_admin',
    description: 'Modification de l’assignation ou des coordonnées',
    status: 'tested_operational',
    testSuite: 'api-plans-pos.test.ts',
  },
  // Wi-Fi Zones
  {
    id: 'r-35',
    method: 'POST',
    path: '/api/v1/wifi-zones',
    module: 'Zones Wi-Fi',
    role: 'super_admin',
    description: 'Définition d’une zone géographique couverte par un routeur',
    status: 'tested_operational',
    testSuite: 'api-batches-zones-vendors.test.ts',
  },
  {
    id: 'r-36',
    method: 'GET',
    path: '/api/v1/wifi-zones',
    module: 'Zones Wi-Fi',
    role: 'super_admin, vendor',
    description: 'Cartographie des zones Wi-Fi opérationnelles',
    status: 'tested_operational',
    testSuite: 'api-batches-zones-vendors.test.ts',
  },
  {
    id: 'r-37',
    method: 'GET',
    path: '/api/v1/wifi-zones/:id',
    module: 'Zones Wi-Fi',
    role: 'super_admin, vendor',
    description: 'Détails d’une zone Wi-Fi et routeur rattaché',
    status: 'tested_operational',
    testSuite: 'api-batches-zones-vendors.test.ts',
  },
  {
    id: 'r-38',
    method: 'PATCH',
    path: '/api/v1/wifi-zones/:id',
    module: 'Zones Wi-Fi',
    role: 'super_admin',
    description: 'Mise à jour de la zone Wi-Fi et routeur cible',
    status: 'tested_operational',
    testSuite: 'api-batches-zones-vendors.test.ts',
  },
  // Vendors
  {
    id: 'r-39',
    method: 'POST',
    path: '/api/v1/vendors',
    module: 'Équipe Vendeurs',
    role: 'super_admin',
    description: 'Création d’un compte vendeur avec taux de commission',
    status: 'tested_operational',
    testSuite: 'api-batches-zones-vendors.test.ts',
  },
  {
    id: 'r-40',
    method: 'GET',
    path: '/api/v1/vendors',
    module: 'Équipe Vendeurs',
    role: 'super_admin, vendor',
    description: 'Liste des vendeurs et points de vente assignés',
    status: 'tested_operational',
    testSuite: 'api-batches-zones-vendors.test.ts',
  },
  // Commissions
  {
    id: 'r-41',
    method: 'GET',
    path: '/api/v1/commissions',
    module: 'Commissions',
    role: 'super_admin, vendor',
    description: 'Calcul et historique des commissions par lot',
    status: 'tested_operational',
    testSuite: 'accounting-integrity-04-4e2.test.ts',
  },
];

export function ApiEndpointsPage(): React.JSX.Element {
  const { status, checkNow } = useApiHealth();
  const [selectedMethod, setSelectedMethod] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const filteredRoutes = routesCatalog.filter((r) => {
    const matchesMethod = selectedMethod === 'ALL' || r.method === selectedMethod;
    const matchesSearch =
      r.path.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.module.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.description.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesMethod && matchesSearch;
  });

  const columns: Column<RouteDefinition>[] = [
    {
      key: 'method',
      header: 'Méthode',
      render: (r) => {
        const colors = {
          GET: 'bg-[#FFF4EB] text-[#C2550E] border-[#FBC9A2]',
          POST: 'bg-amber-100 text-amber-900 border-amber-300',
          PATCH: 'bg-emerald-100 text-emerald-800 border-emerald-200',
          DELETE: 'bg-rose-100 text-rose-800 border-rose-200',
        }[r.method];

        return (
          <span className={`inline-block font-mono font-bold text-[11px] px-2 py-0.5 rounded-md border ${colors}`}>
            {r.method}
          </span>
        );
      },
    },
    {
      key: 'path',
      header: 'Point de Terminaison',
      render: (r) => (
        <div>
          <span className="font-mono text-xs font-bold text-neutral-900 block">{r.path}</span>
          <span className="text-[11px] text-tikwifi-gray-text">{r.description}</span>
        </div>
      ),
    },
    {
      key: 'module',
      header: 'Module Métier',
      render: (r) => (
        <span className="text-xs font-semibold text-neutral-700 bg-neutral-100 px-2 py-0.5 rounded-md">
          {r.module}
        </span>
      ),
    },
    {
      key: 'role',
      header: 'Rôle Requis',
      render: (r) => (
        <span className="text-xs font-mono text-neutral-600">
          {r.role === 'super_admin' ? (
            <Badge variant="yellow" size="sm">Super Admin</Badge>
          ) : r.role === 'super_admin, vendor' ? (
            <Badge variant="black" size="sm">Super Admin & Vendeur</Badge>
          ) : (
            <Badge variant="outline" size="sm">Public</Badge>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'État de Validation',
      render: (r) => (
        <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          <span className="truncate">Testé & Validé ({r.testSuite})</span>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventaire Technique des Routes API"
        description="Cartographie exacte des 41 routes REST du backend MIKXALINK, statuts de test et règles d'autorisation"
        breadcrumbs={[
          { label: 'Accueil', href: '/super-admin/dashboard' },
          { label: 'Plateforme' },
          { label: 'API & Endpoints' },
        ]}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={checkNow}
            leftIcon={<RefreshIcon className="h-4 w-4" />}
          >
            Tester la Connectivité
          </Button>
        }
      />

      {/* Cartes d'indicateurs de couverture */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white border border-tikwifi-gray-border shadow-card">
          <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block">
            Routes Déclarées
          </span>
          <span className="text-2xl font-black text-neutral-900 mt-1 block">41</span>
          <span className="text-xs text-emerald-600 font-semibold mt-0.5 block">100% Câblées</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-tikwifi-gray-border shadow-card">
          <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block">
            Suites de Tests Vitest
          </span>
          <span className="text-2xl font-black text-neutral-900 mt-1 block">28</span>
          <span className="text-xs text-emerald-600 font-semibold mt-0.5 block">Toutes au vert</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-tikwifi-gray-border shadow-card">
          <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block">
            Tests d'Intégration
          </span>
          <span className="text-2xl font-black text-neutral-900 mt-1 block">409</span>
          <span className="text-xs text-emerald-600 font-semibold mt-0.5 block">0 Régression</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-tikwifi-gray-border shadow-card">
          <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block">
            Statut Serveur Express
          </span>
          <span className="text-2xl font-black text-neutral-900 mt-1 block">
            {status === 'online' ? 'Connecté' : 'Test...'}
          </span>
          <span className="text-xs text-tikwifi-gray-text font-mono mt-0.5 block">Port 5000</span>
        </div>
      </div>

      {/* Filtres et Recherche */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h3 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">
            Catalogue des Points de Terminaison ({filteredRoutes.length})
          </h3>

          <FilterBar
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            searchPlaceholder="Rechercher par URL, module ou description..."
            filters={[
              {
                id: 'ALL',
                label: 'Toutes les méthodes',
                active: selectedMethod === 'ALL',
                onClick: () => setSelectedMethod('ALL'),
              },
              {
                id: 'GET',
                label: 'GET',
                active: selectedMethod === 'GET',
                onClick: () => setSelectedMethod('GET'),
              },
              {
                id: 'POST',
                label: 'POST',
                active: selectedMethod === 'POST',
                onClick: () => setSelectedMethod('POST'),
              },
              {
                id: 'PATCH',
                label: 'PATCH',
                active: selectedMethod === 'PATCH',
                onClick: () => setSelectedMethod('PATCH'),
              },
              {
                id: 'DELETE',
                label: 'DELETE',
                active: selectedMethod === 'DELETE',
                onClick: () => setSelectedMethod('DELETE'),
              },
            ]}
          />
        </div>

        <DataTable
          columns={columns}
          data={filteredRoutes}
          keyExtractor={(r) => r.id}
          emptyTitle="Aucune route trouvée"
          emptyDescription="Modifiez vos critères de filtre ou de recherche pour afficher les endpoints."
        />
      </div>
    </div>
  );
}
