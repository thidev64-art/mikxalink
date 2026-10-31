import React, { useState } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatCard } from '@/components/ui/StatCard';
import { Gauge } from '@/components/ui/Gauge';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { FilterBar } from '@/components/ui/FilterBar';
import { DataTable, Column } from '@/components/ui/DataTable';
import { Link } from 'react-router-dom';
import {
  FinanceIcon,
  TicketIcon,
  BatchIcon,
  CommissionIcon,
  PosIcon,
  WifiZoneIcon,
  PlanIcon,
  VendorIcon,
  RouterIcon,
  AddIcon,
  ArrowRightIcon,
} from '@/components/icons';
import { TrendingUp } from 'lucide-react';

interface CommercialModule {
  id: string;
  name: string;
  category: 'commerce' | 'network';
  path: string;
  description: string;
  countLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const commercialModules: CommercialModule[] = [
  {
    id: 'batches',
    name: 'Lots de Tickets',
    category: 'commerce',
    path: '/admin/batches',
    description: 'Gestion des lots physiques, attribution vendeurs et réconciliation financière.',
    countLabel: '14 lots en cours',
    icon: BatchIcon,
  },
  {
    id: 'tickets',
    name: 'Tickets Physiques',
    category: 'commerce',
    path: '/admin/tickets',
    description: 'Inventaire des codes d’accès MikroTik, statut de consommation et retours.',
    countLabel: '1 842 tickets actifs',
    icon: TicketIcon,
  },
  {
    id: 'plans',
    name: 'Forfaits Hotspot',
    category: 'commerce',
    path: '/admin/plans',
    description: 'Catalogue des forfaits (durées, limites de débit, quotas data et tarifs FCFA).',
    countLabel: '6 forfaits actifs',
    icon: PlanIcon,
  },
  {
    id: 'points-of-sale',
    name: 'Points de Vente',
    category: 'network',
    path: '/admin/points-of-sale',
    description: 'Réseau de vente physique rattaché aux zones Wi-Fi avec isolation par vendeur.',
    countLabel: '4 points de vente',
    icon: PosIcon,
  },
  {
    id: 'wifi-zones',
    name: 'Zones Wi-Fi',
    category: 'network',
    path: '/admin/wifi-zones',
    description: 'Couverture géographique multi-tenant reliant les routeurs aux points de vente.',
    countLabel: '3 zones configurées',
    icon: WifiZoneIcon,
  },
  {
    id: 'vendors',
    name: 'Équipe Vendeurs',
    category: 'commerce',
    path: '/admin/vendors',
    description: 'Gestion des comptes vendeurs, affectation points de vente et taux de commission.',
    countLabel: '4 vendeurs actifs',
    icon: VendorIcon,
  },
  {
    id: 'commissions',
    name: 'Commissions & Trésorerie',
    category: 'commerce',
    path: '/admin/commissions',
    description: 'Suivi des rétributions par lot vendu et balance des paiements.',
    countLabel: '36 750 FCFA dus',
    icon: CommissionIcon,
  },
  {
    id: 'routers',
    name: 'Routeurs MikroTik (Parc)',
    category: 'network',
    path: '/admin/routers',
    description: 'Parc d’équipements Hotspot en service dans les différentes zones.',
    countLabel: '8 / 9 en ligne',
    icon: RouterIcon,
  },
];

export function AdminOverviewPage(): React.JSX.Element {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const filteredModules = commercialModules.filter((m) => {
    const matchesCategory = selectedCategory === 'all' || m.category === selectedCategory;
    const matchesSearch =
      m.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.description.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const columns: Column<CommercialModule>[] = [
    {
      key: 'name',
      header: 'Module Métier',
      render: (m) => {
        const Icon = m.icon;
        return (
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-900 shrink-0">
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <span className="font-bold text-neutral-900 block">{m.name}</span>
              <span className="text-xs text-tikwifi-gray-text">{m.description}</span>
            </div>
          </div>
        );
      },
    },
    {
      key: 'category',
      header: 'Domaine',
      render: (m) => (
        <Badge
          variant={m.category === 'network' ? 'black' : 'yellow'}
          size="sm"
        >
          {m.category === 'network' ? 'Réseau & Parc' : 'Commercial'}
        </Badge>
      ),
    },
    {
      key: 'status',
      header: 'Activité Récente',
      render: (m) => (
        <span className="text-xs font-semibold text-neutral-700 bg-neutral-100 px-2.5 py-1 rounded-full">
          {m.countLabel}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      align: 'right',
      render: (m) => (
        <Link
          to={m.path}
          className="inline-flex items-center gap-1 text-xs font-bold text-neutral-900 hover:text-amber-600 transition-colors"
        >
          <span>Accéder</span>
          <ArrowRightIcon className="h-3.5 w-3.5" />
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* En-tête de page officiel pour l'administrateur opérationnel */}
      <PageHeader
        title="Tableau de Bord Commercial"
        description="Supervision quotidienne des ventes de tickets Wi-Fi, des flux de trésorerie et de la distribution physique"
        breadcrumbs={[
          { label: 'Accueil', href: '/admin/dashboard' },
          { label: 'Gestion Opérationnelle' },
          { label: 'Tableau de Bord' },
        ]}
        actions={
          <Link to="/admin/batches">
            <Button
              variant="primary"
              size="md"
              leftIcon={<AddIcon className="h-4 w-4" />}
            >
              Nouveau Lot de Tickets
            </Button>
          </Link>
        }
      />

      {/* Cartes KPI Commerciales majeures */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Chiffre d'Affaires Global"
          value="245 000 FCFA"
          subtitle="Cumul des ventes de forfaits ce mois"
          trend="+12.4% vs mois dernier"
          trendDirection="up"
          icon={FinanceIcon}
          iconVariant="yellow"
        />

        <StatCard
          title="Tickets Actifs en Circulation"
          value="1 842"
          subtitle="Tickets synchronisés et prêts à l'usage"
          trend="+5.2% cette semaine"
          trendDirection="up"
          icon={TicketIcon}
          iconVariant="black"
        />

        <StatCard
          title="Lots en Exploitation"
          value="14 Lots"
          subtitle="Répartis sur 4 points de vente"
          trend="3 en réconciliation"
          trendDirection="neutral"
          icon={BatchIcon}
          iconVariant="yellow"
        />

        <StatCard
          title="Commissions Vendeurs Dues"
          value="36 750 FCFA"
          subtitle="Taux moyen de rétribution : 15%"
          trend="4 vendeurs actifs"
          trendDirection="up"
          icon={CommissionIcon}
          iconVariant="black"
        />
      </div>

      {/* Section Intermédiaire : Performance Commerciale & Répartition des Ventes */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Jauge d'Objectif Commercial Mensuel */}
        <div className="rounded-2xl border border-tikwifi-gray-border bg-white p-6 shadow-card flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-neutral-900">Objectif Commercial</h3>
            <Badge variant="yellow" size="sm">Ce Mois</Badge>
          </div>

          <div className="my-4 py-2 flex justify-center">
            <Gauge
              value={82}
              variant="semicircle"
              size="md"
              label="Réalisation"
              sublabel="245 000 FCFA sur 300 000 FCFA visés"
              color="yellow"
            />
          </div>

          <div className="space-y-2 pt-3 border-t border-tikwifi-gray-border text-xs text-neutral-600">
            <div className="flex justify-between items-center">
              <span>Lots Clôturés & Réconciliés</span>
              <span className="font-bold text-neutral-900">11 sur 14</span>
            </div>
            <div className="flex justify-between items-center">
              <span>Taux d'Écoulement Tickets</span>
              <span className="font-bold text-emerald-600">88.5% d'activation</span>
            </div>
          </div>
        </div>

        {/* Répartition des Ventes par Forfait Populaire */}
        <div className="lg:col-span-2 rounded-2xl border border-tikwifi-gray-border bg-white p-6 shadow-card flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-4 border-b border-tikwifi-gray-border">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-900 text-amber-400">
                  <TrendingUp className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-neutral-900">
                    Répartition des Forfaits les Plus Vendus
                  </h3>
                  <p className="text-xs text-tikwifi-gray-text">
                    Volumes de consommation par type d'accès Wi-Fi Hotspot
                  </p>
                </div>
              </div>

              <span className="text-xs font-bold text-neutral-900">Top 3 Forfaits</span>
            </div>

            <div className="space-y-4 mt-5">
              {/* Forfait 1 */}
              <div>
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span className="text-neutral-900">Pass Journée (24h) • 500 FCFA</span>
                  <span className="text-neutral-900 font-bold">52% (958 tickets)</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-neutral-100 overflow-hidden">
                  <div className="h-full bg-amber-400 rounded-full" style={{ width: '52%' }} />
                </div>
              </div>

              {/* Forfait 2 */}
              <div>
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span className="text-neutral-900">Pass Express (2h) • 200 FCFA</span>
                  <span className="text-neutral-900 font-bold">31% (571 tickets)</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-neutral-100 overflow-hidden">
                  <div className="h-full bg-neutral-900 rounded-full" style={{ width: '31%' }} />
                </div>
              </div>

              {/* Forfait 3 */}
              <div>
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span className="text-neutral-900">Pass Semaine (7j) • 2 500 FCFA</span>
                  <span className="text-neutral-900 font-bold">17% (313 tickets)</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-neutral-100 overflow-hidden">
                  <div className="h-full bg-neutral-400 rounded-full" style={{ width: '17%' }} />
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between text-xs text-neutral-500 pt-3 border-t border-neutral-100">
            <span>Données actualisées en temps réel selon les tickets activés sur les routeurs.</span>
            <Link to="/admin/plans" className="font-bold text-neutral-900 hover:text-amber-600 transition-colors">
              Gérer les forfaits →
            </Link>
          </div>
        </div>
      </div>

      {/* Modules Opérationnels TikWiFi : Table d'accès direct */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">
              Accès aux Opérations Commerciales & Réseau
            </h3>
            <p className="text-xs text-tikwifi-gray-text">
              Sélectionnez un domaine pour créer des lots, gérer les vendeurs ou consulter les tickets
            </p>
          </div>

          <FilterBar
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            searchPlaceholder="Rechercher une opération..."
            filters={[
              {
                id: 'all',
                label: 'Tous les domaines',
                active: selectedCategory === 'all',
                onClick: () => setSelectedCategory('all'),
              },
              {
                id: 'commerce',
                label: 'Commercial & Vente',
                active: selectedCategory === 'commerce',
                onClick: () => setSelectedCategory('commerce'),
              },
              {
                id: 'network',
                label: 'Réseau & Équipements',
                active: selectedCategory === 'network',
                onClick: () => setSelectedCategory('network'),
              },
            ]}
          />
        </div>

        <DataTable
          columns={columns}
          data={filteredModules}
          keyExtractor={(m) => m.id}
          emptyTitle="Aucune opération trouvée"
          emptyDescription="Modifiez vos critères de recherche pour afficher les modules correspondants."
        />
      </div>
    </div>
  );
}
