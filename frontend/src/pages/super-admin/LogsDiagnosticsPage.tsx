import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Column } from '@/components/ui/DataTable';
import { FilterBar } from '@/components/ui/FilterBar';
import { Button } from '@/components/ui/Button';
import { RefreshIcon } from '@/components/icons';
import { dashboardService } from '@/services/dashboardService';

interface UnifiedLogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  component: string;
  message: string;
  metadata?: string;
}

export function LogsDiagnosticsPage(): React.JSX.Element {
  const [logs, setLogs] = useState<UnifiedLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedLevel, setSelectedLevel] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const realLogs = await dashboardService.getAuditLogs(100);
      if (realLogs && realLogs.length > 0) {
        const mapped: UnifiedLogEntry[] = realLogs.map((l) => {
          const actionLower = (l.action || '').toLowerCase();
          const level: UnifiedLogEntry['level'] =
            actionLower.includes('fail') ||
            actionLower.includes('error') ||
            actionLower.includes('rejected') ||
            actionLower.includes('blocked')
              ? 'ERROR'
              : actionLower.includes('delete') ||
                  actionLower.includes('suspend') ||
                  actionLower.includes('disable') ||
                  actionLower.includes('disconnect') ||
                  actionLower.includes('archive')
                ? 'WARN'
                : 'INFO';
          return {
            id: l.id,
            timestamp: new Date(l.timestamp).toLocaleString('fr-FR'),
            level,
            component: (l.targetEntity || 'SYSTEM').toUpperCase(),
            message: `Action [${l.action}] sur ${l.targetEntity} (${(l.targetId || '').slice(-8)}) par ${l.actorRole}`,
            metadata: `ip: ${l.ipAddress || 'N/A'} • agent: ${(l.userAgent || 'Web').slice(0, 35)}`,
          };
        });
        setLogs(mapped);
      } else {
        setLogs([]);
      }
    } catch {
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      const matchesLevel = selectedLevel === 'ALL' || log.level === selectedLevel;
      const matchesSearch =
        searchQuery === '' ||
        log.message.toLowerCase().includes(searchQuery.toLowerCase()) ||
        log.component.toLowerCase().includes(searchQuery.toLowerCase());
      return matchesLevel && matchesSearch;
    });
  }, [logs, selectedLevel, searchQuery]);

  const columns: Column<UnifiedLogEntry>[] = [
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
      header: 'Composant / Entité',
      render: (log) => (
        <span className="font-mono text-xs font-semibold text-neutral-900">
          {log.component}
        </span>
      ),
    },
    {
      key: 'message',
      header: 'Événement & Opération',
      render: (log) => (
        <div>
          <span className="text-xs text-neutral-800 block font-medium">{log.message}</span>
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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <PageHeader
          title="Journal des Logs & Diagnostics Système"
          description="Historique des événements immuables tracés dans Firestore, appels Express et actions RBAC"
          breadcrumbs={[
            { label: 'Accueil', href: '/super-admin/dashboard' },
            { label: 'Plateforme' },
            { label: 'Logs Applicatifs' },
          ]}
        />
        <Button variant="outline" size="sm" onClick={fetchLogs} disabled={loading} className="self-start sm:self-auto">
          <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {/* Barre de filtrage */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <h3 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">
            Événements Audit Réels ({filteredLogs.length})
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
export default LogsDiagnosticsPage;
