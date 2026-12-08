import React, { useState, useEffect, useCallback } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { dashboardService, AuditLogItem } from '@/services/dashboardService';
import { exportRowsToCsv } from '@/services/adminCommerceService';
import {
  Activity,
  RefreshCw,
  Search,
  Download,
  Eye,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';

const ENTITY_OPTIONS = [
  { value: '', label: 'Toutes les entités' },
  { value: 'routers', label: 'Routeurs MikroTik' },
  { value: 'tickets', label: 'Tickets' },
  { value: 'order', label: 'Commandes / Paiements' },
  { value: 'withdrawals', label: 'Retraits vendeurs' },
  { value: 'ticket_batches', label: 'Lots physiques' },
  { value: 'vendors', label: 'Vendeurs' },
  { value: 'plans', label: 'Forfaits' },
  { value: 'commissions', label: 'Commissions' },
];

const ROLE_OPTIONS = [
  { value: '', label: 'Tous les rôles' },
  { value: 'super_admin', label: 'Super Admin' },
  { value: 'admin', label: 'Admin Opérationnel' },
  { value: 'vendor', label: 'Vendeur' },
  { value: 'system', label: 'Système / Webhook' },
];

function classifyLogSeverity(action: string): 'error' | 'warning' | 'info' {
  const lower = (action || '').toLowerCase();
  if (
    lower.includes('fail') ||
    lower.includes('error') ||
    lower.includes('rejected') ||
    lower.includes('blocked')
  ) {
    return 'error';
  }
  if (
    lower.includes('delete') ||
    lower.includes('disable') ||
    lower.includes('disconnect') ||
    lower.includes('suspend') ||
    lower.includes('archive') ||
    lower.includes('revoke')
  ) {
    return 'warning';
  }
  return 'info';
}

export function AdminAuditLogsPage(): React.JSX.Element {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [targetEntity, setTargetEntity] = useState('');
  const [actorRole, setActorRole] = useState('');
  const [limit, setLimit] = useState(100);
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await dashboardService.getAuditLogs({
        limit,
        targetEntity: targetEntity || undefined,
        actorRole: actorRole || undefined,
        search: search.trim() || undefined,
      });
      setLogs(data || []);
    } catch (err: any) {
      setError(err?.message || "Impossible de charger le journal d'audit.");
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, [limit, targetEntity, actorRole, search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchLogs();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchLogs]);

  const handleExportCsv = () => {
    exportRowsToCsv(
      `tikwifi-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Date', 'Action', 'Rôle', 'Acteur', 'Entité', 'ID Cible', 'Adresse IP'],
      logs.map((l) => [
        new Date(l.timestamp).toISOString(),
        l.action,
        l.actorRole,
        l.actorId,
        l.targetEntity,
        l.targetId,
        l.ipAddress || '',
      ])
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Activity className="w-6 h-6 text-yellow-500" />
            Journal d&apos;Audit & Traçabilité
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Historique immuable Firestore des actions sensibles : paiements, tickets, retraits, routeurs MikroTik et Wallet Garden.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            disabled={logs.length === 0}
            className="text-xs"
          >
            <Download className="w-3.5 h-3.5 mr-1.5" />
            Export CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchLogs}
            disabled={loading}
            className="text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filtres */}
      <Card className="p-4 bg-white border border-slate-200">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Action, ID cible, acteur..."
              className="pl-9 text-xs h-9"
            />
          </div>

          <select
            value={targetEntity}
            onChange={(e) => setTargetEntity(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white text-slate-700"
          >
            {ENTITY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={actorRole}
            onChange={(e) => setActorRole(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white text-slate-700"
          >
            {ROLE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white text-slate-700"
          >
            <option value={50}>50 derniers événements</option>
            <option value={100}>100 derniers événements</option>
            <option value={200}>200 derniers événements</option>
          </select>
        </div>
      </Card>

      {/* Tableau */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Date & Heure</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Acteur</th>
                <th className="px-4 py-3">Entité / Cible</th>
                <th className="px-4 py-3">Adresse IP</th>
                <th className="px-4 py-3 text-right">Détails</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-slate-400">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement du journal d&apos;audit Firestore...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-slate-400">
                    <ShieldCheck className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun événement d&apos;audit trouvé pour ces critères.
                  </td>
                </tr>
              ) : (
                logs.map((log) => {
                  const sev = classifyLogSeverity(log.action);
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleString('fr-FR')}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant={
                            sev === 'error'
                              ? 'error'
                              : sev === 'warning'
                                ? 'warning'
                                : 'outline'
                          }
                          size="sm"
                        >
                          {log.action}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">{log.actorRole}</div>
                        <div className="text-[10px] font-mono text-slate-400 truncate max-w-[140px]">
                          {log.actorId}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono font-semibold text-slate-800">
                          {log.targetEntity}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 truncate max-w-[180px]">
                          {log.targetId}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                        {log.ipAddress || '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setSelectedLog(log)}
                          className="text-xs h-7"
                        >
                          <Eye className="w-3 h-3 mr-1" />
                          Inspecter
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modale détail événement */}
      <Modal
        isOpen={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title={selectedLog ? `Audit — ${selectedLog.action}` : "Détail de l'événement"}
        description="Enregistrement Firestore immuable (les secrets sont automatiquement masqués côté serveur)."
        size="lg"
      >
        {selectedLog && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <span className="text-slate-400 block text-[11px]">Horodatage</span>
                <span className="font-mono font-semibold text-slate-900">
                  {new Date(selectedLog.timestamp).toLocaleString('fr-FR')}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Acteur & Rôle</span>
                <span className="font-mono text-slate-900">
                  {selectedLog.actorRole} ({selectedLog.actorId})
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Cible</span>
                <span className="font-mono text-slate-900">
                  {selectedLog.targetEntity} / {selectedLog.targetId}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[11px]">Origine réseau</span>
                <span className="font-mono text-slate-900">
                  {selectedLog.ipAddress || 'N/A'}
                </span>
              </div>
            </div>

            {selectedLog.changes?.before && (
              <div>
                <div className="text-[11px] font-bold uppercase text-slate-500 mb-1">
                  État avant
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[11px] overflow-x-auto max-h-48">
                  {JSON.stringify(selectedLog.changes.before, null, 2)}
                </pre>
              </div>
            )}

            {selectedLog.changes?.after && (
              <div>
                <div className="text-[11px] font-bold uppercase text-slate-500 mb-1">
                  État après / Données enregistrées
                </div>
                <pre className="p-3 rounded-xl bg-slate-900 text-emerald-200 text-[11px] overflow-x-auto max-h-56">
                  {JSON.stringify(selectedLog.changes.after, null, 2)}
                </pre>
              </div>
            )}

            {!selectedLog.changes?.before && !selectedLog.changes?.after && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-500">
                Aucune charge utile détaillée enregistrée pour cet événement.
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <Button size="sm" variant="outline" onClick={() => setSelectedLog(null)}>
                Fermer
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default AdminAuditLogsPage;
