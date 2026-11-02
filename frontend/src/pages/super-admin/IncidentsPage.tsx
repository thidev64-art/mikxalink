import React, { useState, useEffect, useCallback } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import {
  CheckCircle2,
  RefreshIcon,
  AddIcon,
} from '@/components/icons';
import {
  incidentService,
  IncidentItem,
  IncidentCategory,
  IncidentSeverity,
  IncidentStatus,
} from '@/services/incidentService';
import { useAuthUser } from '@/hooks/useAuthUser';

export function IncidentsPage(): React.JSX.Element {
  const { user } = useAuthUser();
  const [incidents, setIncidents] = useState<IncidentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | IncidentStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | IncidentCategory>('all');

  const [selectedIncident, setSelectedIncident] = useState<IncidentItem | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isResolveModalOpen, setIsResolveModalOpen] = useState(false);

  const [resolutionNotes, setResolutionNotes] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [createForm, setCreateForm] = useState({
    title: '',
    description: '',
    category: 'discrepancy' as IncidentCategory,
    severity: 'medium' as IncidentSeverity,
    source: 'manual',
  });

  const fetchIncidents = useCallback(async () => {
    setLoading(true);
    try {
      const data = await incidentService.listIncidents({
        status: statusFilter === 'all' ? undefined : statusFilter,
        category: categoryFilter === 'all' ? undefined : categoryFilter,
      });
      setIncidents(data);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Erreur lors du chargement des incidents' });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter]);

  useEffect(() => {
    fetchIncidents();
  }, [fetchIncidents]);

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.title.trim() || !createForm.description.trim()) {
      setFeedback({ type: 'error', message: 'Veuillez remplir tous les champs obligatoires' });
      return;
    }

    setActionLoading(true);
    try {
      await incidentService.createIncident({
        title: createForm.title.trim(),
        description: createForm.description.trim(),
        category: createForm.category,
        severity: createForm.severity,
        source: createForm.source,
      });
      setFeedback({ type: 'success', message: 'Incident enregistré dans le registre technique !' });
      setIsCreateModalOpen(false);
      setCreateForm({
        title: '',
        description: '',
        category: 'discrepancy',
        severity: 'medium',
        source: 'manual',
      });
      fetchIncidents();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || "Échec de création de l'incident" });
    } finally {
      setActionLoading(false);
    }
  };

  const handleTakeCharge = async (incident: IncidentItem) => {
    setActionLoading(true);
    try {
      const adminName = user?.fullName || user?.email || 'Administrateur';
      await incidentService.assignIncident(incident.id, adminName);
      setFeedback({ type: 'success', message: `Incident ${incident.id} pris en charge par ${adminName} !` });
      fetchIncidents();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Action impossible' });
    } finally {
      setActionLoading(false);
    }
  };

  const openResolveModal = (incident: IncidentItem) => {
    setSelectedIncident(incident);
    setResolutionNotes(incident.resolutionNotes || '');
    setIsResolveModalOpen(true);
  };

  const handleResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIncident) return;

    setActionLoading(true);
    try {
      await incidentService.updateStatus(selectedIncident.id, {
        status: 'resolved',
        resolutionNotes,
      });
      setFeedback({ type: 'success', message: `Incident ${selectedIncident.id} marqué comme résolu !` });
      setIsResolveModalOpen(false);
      fetchIncidents();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Échec de résolution' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleCloseIncident = async (incident: IncidentItem) => {
    setActionLoading(true);
    try {
      await incidentService.closeIncident(
        incident.id,
        incident.resolutionNotes || 'Clôturé définitivement après vérification technique'
      );
      setFeedback({ type: 'success', message: `Incident ${incident.id} clôturé définitivement.` });
      fetchIncidents();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Échec de clôture' });
    } finally {
      setActionLoading(false);
    }
  };

  const getStatusBadge = (status: IncidentStatus) => {
    switch (status) {
      case 'open':
        return <Badge variant="warning">Ouvert</Badge>;
      case 'investigating':
        return <Badge variant="yellow">En cours</Badge>;
      case 'resolved':
        return <Badge variant="success">Résolu</Badge>;
      case 'closed':
        return <Badge variant="outline">Clôturé</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getSeverityBadge = (severity: IncidentSeverity) => {
    switch (severity) {
      case 'critical':
        return <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-red-100 text-red-800 border border-red-300">Critique</span>;
      case 'high':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-100 text-amber-800 border border-amber-300">Élevée</span>;
      case 'medium':
        return <span className="px-2 py-0.5 rounded text-[10px] font-medium uppercase bg-slate-100 text-slate-700">Moyenne</span>;
      case 'low':
        return <span className="px-2 py-0.5 rounded text-[10px] font-normal uppercase bg-slate-50 text-slate-500">Faible</span>;
      default:
        return <span className="text-xs text-slate-500">{severity}</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <PageHeader
          title="Registre des Incidents & Anomalies"
          description="Prise en charge, arbitrage, suivi de résolution et clôture des incidents techniques et commerciaux."
          breadcrumbs={[
            { label: 'Accueil', href: '/super-admin/dashboard' },
            { label: 'Sécurité & Diagnostic' },
            { label: 'Incidents' },
          ]}
        />
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button variant="outline" size="sm" onClick={fetchIncidents} disabled={loading} className="text-xs">
            <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>
          <Button
            size="sm"
            onClick={() => setIsCreateModalOpen(true)}
            className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs"
          >
            <AddIcon className="w-3.5 h-3.5 mr-1" />
            Déclarer un Incident
          </Button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl text-xs font-semibold flex items-center justify-between ${
            feedback.type === 'success' ? 'bg-emerald-50 text-emerald-900 border border-emerald-200' : 'bg-red-50 text-red-900 border border-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-slate-400 hover:text-slate-600">×</button>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-semibold">
          {(['all', 'open', 'investigating', 'resolved', 'closed'] as const).map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg transition-all ${
                statusFilter === st
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {st === 'all'
                ? 'Tous les statuts'
                : st === 'open'
                ? 'Ouverts'
                : st === 'investigating'
                ? 'En cours'
                : st === 'resolved'
                ? 'Résolus'
                : 'Clôturés'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as any)}
            className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white text-slate-700"
          >
            <option value="all">Toutes les catégories</option>
            <option value="discrepancy">Écarts & Caisse</option>
            <option value="network">Réseau Wi-Fi</option>
            <option value="mikrotik">MikroTik RouterOS</option>
            <option value="vpn">WireGuard VPN</option>
            <option value="sync">Synchronisation</option>
            <option value="security">Sécurité</option>
          </select>
        </div>
      </div>

      {/* Incidents Table */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Réf / Incident</th>
                <th className="px-4 py-3">Catégorie</th>
                <th className="px-4 py-3">Sévérité</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">Prise en Charge</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement des incidents...
                  </td>
                </tr>
              ) : incidents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-emerald-500" />
                    Aucun incident correspondant aux filtres.
                  </td>
                </tr>
              ) : (
                incidents.map((incident) => (
                  <tr key={incident.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{incident.title}</div>
                      <div className="text-[10px] text-slate-400 font-mono">ID: {incident.id}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="capitalize font-semibold text-slate-700">{incident.category}</span>
                    </td>
                    <td className="px-4 py-3">
                      {getSeverityBadge(incident.severity)}
                    </td>
                    <td className="px-4 py-3">
                      {getStatusBadge(incident.status)}
                    </td>
                    <td className="px-4 py-3">
                      {incident.assignedTo ? (
                        <div className="font-medium text-slate-900">{incident.assignedTo}</div>
                      ) : (
                        <span className="text-[11px] text-slate-400 italic">Non assigné</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {new Date(incident.createdAt).toLocaleDateString('fr-FR')}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSelectedIncident(incident);
                            setIsDetailModalOpen(true);
                          }}
                          className="text-xs h-7"
                        >
                          Détails
                        </Button>

                        {incident.status === 'open' && (
                          <Button
                            size="sm"
                            onClick={() => handleTakeCharge(incident)}
                            disabled={actionLoading}
                            className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs h-7"
                          >
                            Prendre en charge
                          </Button>
                        )}

                        {incident.status === 'investigating' && (
                          <Button
                            size="sm"
                            onClick={() => openResolveModal(incident)}
                            disabled={actionLoading}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs h-7"
                          >
                            Résoudre
                          </Button>
                        )}

                        {incident.status === 'resolved' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleCloseIncident(incident)}
                            disabled={actionLoading}
                            className="text-xs h-7 text-slate-700 hover:bg-slate-100"
                          >
                            Clôturer
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modal Détails Incident */}
      <Modal
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        title={selectedIncident?.title || "Détails de l'incident"}
        description={`Identifiant : ${selectedIncident?.id || ''}`}
      >
        {selectedIncident && (
          <div className="space-y-4 pt-2 text-xs">
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
              <div className="flex justify-between items-center">
                <span className="font-semibold text-slate-500">Catégorie :</span>
                <span className="font-bold text-slate-900 capitalize">{selectedIncident.category}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="font-semibold text-slate-500">Sévérité :</span>
                {getSeverityBadge(selectedIncident.severity)}
              </div>
              <div className="flex justify-between items-center">
                <span className="font-semibold text-slate-500">Statut :</span>
                {getStatusBadge(selectedIncident.status)}
              </div>
              <div className="flex justify-between items-center">
                <span className="font-semibold text-slate-500">Pris en charge par :</span>
                <span className="font-medium text-slate-900">{selectedIncident.assignedTo || 'Non assigné'}</span>
              </div>
            </div>

            <div>
              <span className="font-bold text-slate-700 block mb-1">Description du problème :</span>
              <p className="p-3 bg-white border border-slate-200 rounded-xl text-slate-700 leading-relaxed whitespace-pre-line">
                {selectedIncident.description}
              </p>
            </div>

            {selectedIncident.resolutionNotes && (
              <div>
                <span className="font-bold text-emerald-800 block mb-1">Notes de résolution :</span>
                <p className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl text-emerald-950 leading-relaxed whitespace-pre-line">
                  {selectedIncident.resolutionNotes}
                </p>
              </div>
            )}

            <div className="pt-4 border-t border-slate-100 flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setIsDetailModalOpen(false)}>
                Fermer
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Déclarer un Incident */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Déclarer une Anomalie ou un Incident"
        description="Enregistrez une anomalie réseau, litige d'inventaire ou alerte de sécurité."
      >
        <form onSubmit={handleCreateIncident} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Titre de l'incident *
            </label>
            <Input
              value={createForm.title}
              onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
              placeholder="Ex: Panne de liaison Hotspot Zone Est"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Catégorie *
              </label>
              <select
                value={createForm.category}
                onChange={(e) => setCreateForm({ ...createForm, category: e.target.value as any })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
              >
                <option value="discrepancy">Écarts & Caisse</option>
                <option value="network">Réseau Wi-Fi</option>
                <option value="mikrotik">MikroTik RouterOS</option>
                <option value="vpn">WireGuard VPN</option>
                <option value="sync">Synchronisation</option>
                <option value="security">Sécurité</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Sévérité *
              </label>
              <select
                value={createForm.severity}
                onChange={(e) => setCreateForm({ ...createForm, severity: e.target.value as any })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
              >
                <option value="low">Faible</option>
                <option value="medium">Moyenne</option>
                <option value="high">Élevée</option>
                <option value="critical">Critique</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Description détaillée des faits *
            </label>
            <textarea
              rows={4}
              value={createForm.description}
              onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
              placeholder="Décrivez les symptômes, routeurs ou lots concernés..."
              className="w-full p-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400"
              required
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
              {actionLoading ? 'Enregistrement...' : "Créer l'incident"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Résoudre Incident */}
      <Modal
        isOpen={isResolveModalOpen}
        onClose={() => setIsResolveModalOpen(false)}
        title="Résolution de l'incident"
        description={`Saisissez les conclusions et correctifs apportés à ${selectedIncident?.id || ''}.`}
      >
        <form onSubmit={handleResolve} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Notes de Résolution / Action Corrective *
            </label>
            <textarea
              rows={4}
              value={resolutionNotes}
              onChange={(e) => setResolutionNotes(e.target.value)}
              placeholder="Ex: Routeur redémarré à distance et tables DHCP réinitialisées."
              className="w-full p-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400"
              required
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsResolveModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold">
              {actionLoading ? 'Enregistrement...' : 'Marquer comme Résolu'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default IncidentsPage;
