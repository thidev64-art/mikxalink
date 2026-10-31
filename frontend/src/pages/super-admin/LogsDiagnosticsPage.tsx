import React, { useState } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Column } from '@/components/ui/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';

interface LogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  component: 'EXPRESS_API' | 'FIREBASE_FIRESTORE' | 'MIKROTIK_ROUTEROS' | 'CLERK_AUTH';
  message: string;
  metadata?: string;
}

const mockSystemLogs: LogEntry[] = [
  {
    id: 'log-01',
    timestamp: '2026-10-31 12:40:15',
    level: 'INFO',
    component: 'EXPRESS_API',
    message: 'GET /api/v1/health 200 - 12ms',
    metadata: 'ip: 127.0.0.1, user-agent: Browser/1.0',
  },
  {
    id: 'log-02',
    timestamp: '2026-10-31 12:38:00',
    level: 'INFO',
    component: 'FIREBASE_FIRESTORE',
    message: 'Initialisation réussie de Firebase Admin SDK pour le projet tikwifi-8c838',
  },
  {
    id: 'log-03',
    timestamp: '2026-10-31 12:35:10',
    level: 'INFO',
    component: 'CLERK_AUTH',
    message: 'Validation session JWT utilisateur super_admin effectuée avec succès',
  },
  {
    id: 'log-04',
    timestamp: '2026-10-31 12:30:22',
    level: 'INFO',
    component: 'MIKROTIK_ROUTEROS',
    message: 'Verrou exclusif unique_locks acquis pour le lot batch_demo_01 (P-03)',
  },
  {
    id: 'log-05',
    timestamp: '2026-10-31 12:30:25',
    level: 'INFO',
    component: 'MIKROTIK_ROUTEROS',
    message: 'Synchronisation de 50 utilisateurs terminée sur RouterOS v7.14 (port 8728)',
  },
  {
    id: 'log-06',
    timestamp: '2026-10-31 12:28:44',
    level: 'WARN',
    component: 'MIKROTIK_ROUTEROS',
    message: 'Comparaison durée compatible détectée entre 120m et 02:00:00 (P-04 Normalisation)',
  },
  {
    id: 'log-07',
    timestamp: '2026-10-31 12:15:02',
    level: 'INFO',
    component: 'EXPRESS_API',
    message: 'Démarrage du serveur Node.js sur le port 5000 en mode development',
  },
];

export function LogsDiagnosticsPage(): React.JSX.Element {
  const [selectedLevel, setSelectedLevel] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const filteredLogs = mockSystemLogs.filter((log) => {
    const matchesLevel = selectedLevel === 'ALL' || log.level === selectedLevel;
    const matchesSearch =
      log.message.toLowerCase().includes(searchQuery.toLowerCase()) ||
      log.component.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesLevel && matchesSearch;
  });

  const columns: Column<LogEntry>[] = [
    {
      key: 'timestamp',
      header: 'Horodatage',
      render: (log) => (
        <span className="font-mono text-[11px] text-tikwifi-gray-text whitespace-nowrap">
          {log.timestamp}
        </span>
      ),
    },
    {
      key: 'level',
      header: 'Niveau',
      render: (log) => {
        const badgeColors = {
          INFO: 'bg-neutral-100 text-neutral-800 border-neutral-200',
          WARN: 'bg-amber-100 text-amber-900 border-amber-300',
          ERROR: 'bg-rose-100 text-rose-800 border-rose-200',
        }[log.level];

        return (
          <span className={`inline-block font-mono font-bold text-[10px] px-2 py-0.5 rounded border ${badgeColors}`}>
            {log.level}
          </span>
        );
      },
    },
    {
      key: 'component',
      header: 'Composant',
      render: (log) => (
        <span className="font-mono text-xs font-semibold text-neutral-900">
          {log.component}
        </span>
      ),
    },
    {
      key: 'message',
      header: 'Message Système',
      render: (log) => (
        <div>
          <span className="text-xs text-neutral-800 block">{log.message}</span>
          {log.metadata && (
            <span className="font-mono text-[10px] text-tikwifi-gray-text block mt-0.5">
              {log.metadata}
            </span>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Journal des Logs & Diagnostics Système"
        description="Historique des événements serveurs, appels d'API Express, persistance Firestore et connecteur RouterOS"
        breadcrumbs={[
          { label: 'Accueil', href: '/super-admin/dashboard' },
          { label: 'Plateforme' },
          { label: 'Logs Applicatifs' },
        ]}
      />

      {/* Barre de filtrage */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h3 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">
            Événements Récents ({filteredLogs.length})
          </h3>

          <FilterBar
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            searchPlaceholder="Filtrer les messages..."
            filters={[
              {
                id: 'ALL',
                label: 'Tous les niveaux',
                active: selectedLevel === 'ALL',
                onClick: () => setSelectedLevel('ALL'),
              },
              {
                id: 'INFO',
                label: 'INFO',
                active: selectedLevel === 'INFO',
                onClick: () => setSelectedLevel('INFO'),
              },
              {
                id: 'WARN',
                label: 'WARN',
                active: selectedLevel === 'WARN',
                onClick: () => setSelectedLevel('WARN'),
              },
              {
                id: 'ERROR',
                label: 'ERROR',
                active: selectedLevel === 'ERROR',
                onClick: () => setSelectedLevel('ERROR'),
              },
            ]}
          />
        </div>

        <DataTable
          columns={columns}
          data={filteredLogs}
          keyExtractor={(l) => l.id}
          emptyTitle="Aucun log disponible"
          emptyDescription="Aucun événement système ne correspond à vos filtres actuels."
        />
      </div>
    </div>
  );
}
