import React, { useState, useEffect, useCallback } from 'react';
import {
  BatchIcon,
  TicketIcon,
  AddIcon,
  RefreshIcon,
  SearchIcon,
  ViewIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import {
  batchService,
  buildGenerateTicketsOptions,
  TicketBatchItem,
  TicketItem,
} from '@/services/batchService';
import { planService, PlanItem } from '@/services/planService';
import {
  infrastructureService,
  PointOfSaleItem,
  VendorItem,
  WifiZoneItem,
} from '@/services/infrastructureService';
import { routerService, RouterItem } from '@/services/routerService';
import { PrintableTicketsSheet } from '@/components/common/PrintableTicketsSheet';

const statusBadgeMap: Record<string, { label: string; variant: 'default' | 'success' | 'warning' | 'error' | 'outline' }> = {
  draft: { label: 'Brouillon', variant: 'outline' },
  generated: { label: 'Généré', variant: 'warning' },
  assigned: { label: 'Attribué', variant: 'default' },
  in_reconciliation: { label: 'En Réconciliation', variant: 'warning' },
  closed: { label: 'Clôturé', variant: 'success' },
  settled: { label: 'Soldé', variant: 'success' },
  cancelled: { label: 'Annulé', variant: 'error' },
};

export function BatchesPage(): React.JSX.Element {
  const [batches, setBatches] = useState<TicketBatchItem[]>([]);
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [pointsOfSale, setPointsOfSale] = useState<PointOfSaleItem[]>([]);
  const [vendors, setVendors] = useState<VendorItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [isTicketsDrawerOpen, setIsTicketsDrawerOpen] = useState(false);
  const [isPrintSheetOpen, setIsPrintSheetOpen] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<TicketBatchItem | null>(null);
  const [printBatch, setPrintBatch] = useState<TicketBatchItem | null>(null);
  const [batchTickets, setBatchTickets] = useState<TicketItem[]>([]);
  const [printTickets, setPrintTickets] = useState<TicketItem[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [generatingBatchId, setGeneratingBatchId] = useState<string | null>(null);
  const [syncingBatchId, setSyncingBatchId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Form states
  const [newBatch, setNewBatch] = useState({
    zoneId: '',
    pointOfSaleId: '',
    targetRouterId: '',
    planId: '',
    quantity: 50,
    commissionRate: 10,
    codeLength: 6,
    voucherMode: 'vc' as 'vc' | 'up',
  });
  const [assignForm, setAssignForm] = useState({
    vendorId: '',
    pointOfSaleId: '',
    notes: '',
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [
        fetchedBatches,
        fetchedPlans,
        fetchedPos,
        fetchedVendors,
        fetchedZones,
        fetchedRouters,
      ] = await Promise.all([
        batchService.listBatches().catch(() => []),
        planService.listPlans().catch(() => []),
        infrastructureService.listPointsOfSale().catch(() => []),
        infrastructureService.listVendors().catch(() => []),
        infrastructureService.listWifiZones().catch(() => []),
        routerService.listRouters().catch(() => []),
      ]);
      setBatches(fetchedBatches);
      setPlans(fetchedPlans);
      setPointsOfSale(fetchedPos);
      setVendors(fetchedVendors);
      setZones(fetchedZones);
      setRouters(fetchedRouters);
    } catch {
      setFeedback({ type: 'error', message: 'Erreur lors du chargement des lots' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const compatiblePosForBatch = pointsOfSale.filter(
    (pos) => !newBatch.zoneId || pos.zoneId === newBatch.zoneId
  );

  const compatibleRoutersForBatch = routers.filter((r) => {
    if (!newBatch.zoneId) return false;
    const zone = zones.find((z) => z.id === newBatch.zoneId);
    return (
      (Array.isArray(r.zoneIds) && r.zoneIds.includes(newBatch.zoneId)) ||
      (zone && Array.isArray(zone.routerIds) && zone.routerIds.includes(r.id))
    );
  });

  const compatiblePlansForBatch = plans.filter((p) => {
    if (p.status !== 'active' || p.availablePhysical === false) return false;
    if (newBatch.zoneId && p.zoneId && p.zoneId !== newBatch.zoneId) return false;
    if (newBatch.targetRouterId && p.routerId && p.routerId !== newBatch.targetRouterId) {
      return false;
    }
    return true;
  });

  // Create Batch
  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBatch.zoneId || !newBatch.pointOfSaleId || !newBatch.targetRouterId || !newBatch.planId) {
      setFeedback({
        type: 'error',
        message:
          'Veuillez sélectionner explicitement la zone Wi-Fi, le point de vente, le MikroTik cible et le forfait compatible.',
      });
      return;
    }
    setActionLoading(true);
    try {
      const selectedPlan = plans.find((p) => p.id === newBatch.planId);
      const unitPrice = selectedPlan ? selectedPlan.priceAmountXOF : 500;
      const expectedCommission = Math.round((newBatch.quantity * unitPrice * newBatch.commissionRate) / 100);

      await batchService.createBatch({
        zoneId: newBatch.zoneId,
        pointOfSaleId: newBatch.pointOfSaleId,
        targetRouterId: newBatch.targetRouterId,
        planId: newBatch.planId,
        quantity: Number(newBatch.quantity),
        codeLength: Number(newBatch.codeLength),
        voucherMode: newBatch.voucherMode,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: Number(newBatch.commissionRate),
          expectedCommissionAmountXOF: expectedCommission,
          triggerEvent: 'on_settlement',
          description: `${newBatch.commissionRate}% commission sur le lot`,
        },
      });

      setFeedback({ type: 'success', message: 'Lot de tickets créé avec succès (Statut : draft)' });
      setIsCreateModalOpen(false);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de création du lot' });
    } finally {
      setActionLoading(false);
    }
  };

  // Generate Tickets (avec synchronisation réseau immédiate, sans écraser batchGenerationOptions.codeLength)
  const handleGenerateTickets = async (batch: TicketBatchItem, autoSync: boolean = true) => {
    setActionLoading(true);
    setGeneratingBatchId(batch.id);
    try {
      await batchService.generateTickets(batch.id, buildGenerateTicketsOptions({ autoSync }));
      setFeedback({
        type: 'success',
        message: autoSync
          ? `Tickets générés et synchronisés avec succès sur le routeur MikroTik pour le lot ${batch.batchNumber}`
          : `Tickets physiques générés avec succès pour le lot ${batch.batchNumber}`,
      });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors de la génération des tickets' });
    } finally {
      setActionLoading(false);
      setGeneratingBatchId(null);
    }
  };

  // Synchronisation MikroTik manuelle ou reprise après erreur
  const handleSyncBatch = async (batch: TicketBatchItem) => {
    setActionLoading(true);
    setSyncingBatchId(batch.id);
    try {
      const res = await batchService.syncBatchTickets(batch.id);
      setFeedback({
        type: 'success',
        message: `Synchronisation MikroTik réussie : ${res.syncedCount} ticket(s) actif(s) sur le routeur.`,
      });
      fetchData();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err.message || 'Erreur lors de la synchronisation MikroTik',
      });
    } finally {
      setActionLoading(false);
      setSyncingBatchId(null);
    }
  };

  // Open Assign Modal
  const openAssignModal = (batch: TicketBatchItem) => {
    setSelectedBatch(batch);
    setAssignForm({
      vendorId: batch.assignedVendorId || (vendors[0]?.id ?? ''),
      pointOfSaleId: batch.pointOfSaleId,
      notes: '',
    });
    setIsAssignModalOpen(true);
  };

  // Submit Assign Batch
  const handleAssignBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBatch || !assignForm.vendorId || !assignForm.pointOfSaleId) return;

    setActionLoading(true);
    try {
      await batchService.assignBatch(selectedBatch.id, {
        vendorId: assignForm.vendorId,
        pointOfSaleId: assignForm.pointOfSaleId,
        notes: assignForm.notes,
      });
      setFeedback({ type: 'success', message: `Lot ${selectedBatch.batchNumber} attribué au vendeur avec succès` });
      setIsAssignModalOpen(false);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors de l\'attribution du lot' });
    } finally {
      setActionLoading(false);
    }
  };

  // View tickets in batch
  const openTicketsView = async (batch: TicketBatchItem) => {
    setSelectedBatch(batch);
    setIsTicketsDrawerOpen(true);
    setLoadingTickets(true);
    try {
      const fetchLimit = Math.min(Math.max(batch.quantity || 100, 50), 1000);
      const res = await batchService.listBatchTickets(batch.id, { limit: fetchLimit });
      setBatchTickets(res.items || []);
    } catch (err: any) {
      setBatchTickets([]);
      setFeedback({
        type: 'error',
        message: err?.message || 'Erreur lors du chargement des tickets du lot',
      });
    } finally {
      setLoadingTickets(false);
    }
  };

  // Open Printable Tickets Sheet
  const openPrintSheet = async (batch: TicketBatchItem) => {
    setPrintBatch(batch);
    setActionLoading(true);
    try {
      const fetchLimit = Math.min(Math.max(batch.quantity || 50, 50), 1000);
      const res = await batchService.listBatchTickets(batch.id, { limit: fetchLimit });
      setPrintTickets(res.items || []);
      setIsPrintSheetOpen(true);
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || "Impossible de charger les coupons pour l'impression",
      });
    } finally {
      setActionLoading(false);
    }
  };

  // Filtered batches
  const filteredBatches = batches.filter((b) => {
    const matchesStatus = statusFilter === 'all' || b.status === statusFilter;
    const matchesQuery =
      searchQuery === '' ||
      b.batchNumber?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.planName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.pointOfSaleName?.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesStatus && matchesQuery;
  });

  // KPI counters
  const totalBatches = batches.length;
  const activeBatches = batches.filter((b) => b.status === 'assigned').length;
  const draftBatches = batches.filter((b) => b.status === 'draft').length;
  const closedBatches = batches.filter((b) => b.status === 'closed' || b.status === 'settled').length;

  return (
    <div className="space-y-6">
      {/* Toast Feedback Notification */}
      {feedback && (
        <div
          className={`flex items-center justify-between p-4 rounded-xl text-sm font-medium ${
            feedback.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-red-50 text-red-800 border border-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-slate-400 hover:text-slate-600 font-bold ml-4">
            ×
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <BatchIcon className="w-6 h-6 text-yellow-500" />
            Gestion des Lots de Tickets
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Création, attribution commerciale aux points de vente, suivi du stock et génération physique.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
            <RefreshIcon className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>
          <Button size="sm" onClick={() => setIsCreateModalOpen(true)}>
            <AddIcon className="w-4 h-4 mr-1.5" />
            Nouveau Lot
          </Button>
        </div>
      </div>

      {/* KPIs Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Lots</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{totalBatches}</p>
        </Card>
        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-600">En Brouillon</p>
          <p className="text-2xl font-bold text-amber-700 mt-1">{draftBatches}</p>
        </Card>
        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-600">Attribués (En Vente)</p>
          <p className="text-2xl font-bold text-blue-700 mt-1">{activeBatches}</p>
        </Card>
        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-600">Clôturés / Soldés</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">{closedBatches}</p>
        </Card>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0">
          {['all', 'draft', 'generated', 'assigned', 'closed', 'settled'].map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === s
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {s === 'all' ? 'Tous les statuts' : statusBadgeMap[s]?.label || s}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher lot, forfait..."
            className="pl-9 text-xs h-9"
          />
        </div>
      </div>

      {/* Batches Table */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Numéro du Lot</th>
                <th className="px-4 py-3">Forfait & Quantité</th>
                <th className="px-4 py-3">Point de Vente</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">Valeur Nominale</th>
                <th className="px-4 py-3">Synchro MikroTik</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-normal">
              {loading ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement des lots en cours...
                  </td>
                </tr>
              ) : filteredBatches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <BatchIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun lot de tickets trouvé pour cette sélection.
                  </td>
                </tr>
              ) : (
                filteredBatches.map((batch) => {
                  const badgeInfo = statusBadgeMap[batch.status] || { label: batch.status, variant: 'outline' };
                  const pos = pointsOfSale.find((p) => p.id === batch.pointOfSaleId);
                  const posDisplayName = pos ? `${pos.name} (${pos.location.city})` : (batch.pointOfSaleName || batch.pointOfSaleId);
                  const plan = plans.find((p) => p.id === batch.planId);
                  const planDisplayName = plan?.name || batch.planSnapshot?.planName || batch.planName || 'Forfait Wi-Fi';
                  const vendor = vendors.find((v) => v.id === batch.assignedVendorId);
                  const vendorDisplayName = vendor ? `${vendor.businessName || vendor.contactName}` : (batch.assignedVendorId ? 'Vendeur assigné' : null);
                  const isGenerating = generatingBatchId === batch.id;
                  const isSyncing = syncingBatchId === batch.id;
                  return (
                    <tr key={batch.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{batch.batchNumber}</div>
                        <div className="text-xs text-slate-400">ID: {batch.id.slice(-8)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800">{planDisplayName}</div>
                        <div className="text-xs text-slate-500">
                          {batch.quantity || batch.totalQuantity} tickets
                          {batch.ticketsGeneratedCount ? ` (${batch.ticketsGeneratedCount} générés)` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-slate-800 font-semibold">{posDisplayName}</div>
                        {vendorDisplayName ? (
                          <div className="text-xs text-blue-600 font-medium">{vendorDisplayName}</div>
                        ) : (
                          <div className="text-xs text-slate-400 italic">Non assigné</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={badgeInfo.variant as any}>{badgeInfo.label}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">
                          {(batch.totalNominalValueXOF || (batch.unitPriceXOF || 0) * (batch.quantity || 0)).toLocaleString()}{' '}
                          FCFA
                        </div>
                        {batch.dueAmountXOF !== undefined && (
                          <div className="text-xs text-slate-500">
                            Dû : {batch.dueAmountXOF.toLocaleString()} FCFA
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {batch.status === 'draft' ? (
                          <span className="text-xs text-slate-400 italic">Non généré</span>
                        ) : batch.errorTicketsCount && batch.errorTicketsCount > 0 ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                              ⚠️ {batch.errorTicketsCount} en échec
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {batch.syncedTicketsCount || 0}/{batch.quantity || batch.totalQuantity} synchronisés
                            </span>
                          </div>
                        ) : batch.syncedTicketsCount && batch.syncedTicketsCount >= (batch.quantity || 1) ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              ✅ {batch.syncedTicketsCount}/{batch.quantity} Synchro
                            </span>
                            {batch.targetRouterId && (
                              <span className="text-[10px] text-slate-500 font-mono">Routeur: {batch.targetRouterId.slice(-8)}</span>
                            )}
                          </div>
                        ) : batch.syncedTicketsCount && batch.syncedTicketsCount > 0 ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                              🔄 {batch.syncedTicketsCount}/{batch.quantity} Partiel
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-0.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                              ⏳ En attente
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {batch.status === 'draft' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleGenerateTickets(batch, true)}
                              disabled={actionLoading}
                              title="Générer les tickets physiques et synchroniser avec MikroTik"
                              className="text-xs py-1 h-8 text-amber-700 hover:bg-amber-50 border-amber-300"
                            >
                              <TicketIcon className={`w-3.5 h-3.5 mr-1 ${isGenerating ? 'animate-spin' : ''}`} />
                              {isGenerating ? 'Génération...' : 'Générer'}
                            </Button>
                          )}

                          {batch.status === 'generated' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openAssignModal(batch)}
                              disabled={actionLoading}
                              title="Attribuer à un vendeur"
                              className="text-xs py-1 h-8 text-blue-700 hover:bg-blue-50"
                            >
                              Attribuer
                            </Button>
                          )}

                          {batch.status !== 'draft' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleSyncBatch(batch)}
                              disabled={actionLoading}
                              title="Synchroniser ou relancer sur le routeur MikroTik"
                              className="text-xs py-1 h-8 text-emerald-700 hover:bg-emerald-50 border-emerald-300 font-medium"
                            >
                              {isSyncing ? (
                                <RefreshIcon className="w-3.5 h-3.5 mr-1 animate-spin text-emerald-600" />
                              ) : (
                                <span className="mr-1">📶</span>
                              )}
                              {isSyncing ? 'Synchro...' : 'Synchro'}
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openTicketsView(batch)}
                            title="Voir les tickets du lot"
                            className="text-xs py-1 h-8 text-slate-600 hover:text-slate-900"
                          >
                            <ViewIcon className="w-3.5 h-3.5 mr-1" />
                            Tickets
                          </Button>

                          {batch.status !== 'draft' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openPrintSheet(batch)}
                              title="Imprimer les coupons de ce lot"
                              className="text-xs py-1 h-8 text-yellow-800 bg-yellow-50 hover:bg-yellow-100 border-yellow-300 font-semibold"
                            >
                              🖨️ Imprimer
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modal Création de Lot */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Création d'un Nouveau Lot de Tickets (Multi-MikroTik)"
        description="Sélectionnez explicitement la zone Wi-Fi, le point de vente, le MikroTik cible et le forfait compatible."
      >
        <form onSubmit={handleCreateBatch} className="space-y-4 pt-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                1. Zone Wi-Fi *
              </label>
              <select
                value={newBatch.zoneId}
                onChange={(e) =>
                  setNewBatch({
                    ...newBatch,
                    zoneId: e.target.value,
                    pointOfSaleId: '',
                    targetRouterId: '',
                    planId: '',
                  })
                }
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
                required
              >
                <option value="">Sélectionnez une zone...</option>
                {zones
                  .filter((z) => z.status === 'active')
                  .map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                2. Point de Vente *
              </label>
              <select
                value={newBatch.pointOfSaleId}
                onChange={(e) => setNewBatch({ ...newBatch, pointOfSaleId: e.target.value })}
                disabled={!newBatch.zoneId}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white disabled:bg-slate-100"
                required
              >
                <option value="">
                  {!newBatch.zoneId ? "Choisissez d'abord une zone" : 'Sélectionnez un point de vente...'}
                </option>
                {compatiblePosForBatch.map((pos) => (
                  <option key={pos.id} value={pos.id}>
                    {pos.name} ({pos.location.city})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                3. MikroTik Cible *
              </label>
              <select
                value={newBatch.targetRouterId}
                onChange={(e) =>
                  setNewBatch({
                    ...newBatch,
                    targetRouterId: e.target.value,
                    planId: '',
                  })
                }
                disabled={!newBatch.zoneId}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white disabled:bg-slate-100"
                required
              >
                <option value="">
                  {!newBatch.zoneId
                    ? "Choisissez d'abord une zone"
                    : compatibleRoutersForBatch.length === 0
                    ? 'Aucun MikroTik pour cette zone'
                    : 'Sélectionnez le MikroTik cible...'}
                </option>
                {compatibleRoutersForBatch.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.rosVersion} — {r.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                4. Forfait Compatible *
              </label>
              <select
                value={newBatch.planId}
                onChange={(e) => setNewBatch({ ...newBatch, planId: e.target.value })}
                disabled={!newBatch.targetRouterId}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white disabled:bg-slate-100"
                required
              >
                <option value="">
                  {!newBatch.targetRouterId
                    ? 'Choisissez le MikroTik cible'
                    : compatiblePlansForBatch.length === 0
                    ? 'Aucun forfait compatible'
                    : 'Sélectionnez un forfait...'}
                </option>
                {compatiblePlansForBatch.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {p.priceAmountXOF} FCFA ({p.durationMinutes} min)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Quantité de tickets
              </label>
              <Input
                type="number"
                min="1"
                max="1000"
                value={newBatch.quantity}
                onChange={(e) => setNewBatch({ ...newBatch, quantity: Number(e.target.value) })}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Commission Vendeur (%)
              </label>
              <Input
                type="number"
                min="0"
                max="100"
                value={newBatch.commissionRate}
                onChange={(e) => setNewBatch({ ...newBatch, commissionRate: Number(e.target.value) })}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Longueur Code
              </label>
              <Input
                type="number"
                min="4"
                max="12"
                value={newBatch.codeLength}
                onChange={(e) => setNewBatch({ ...newBatch, codeLength: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mode Coupon
              </label>
              <select
                value={newBatch.voucherMode}
                onChange={(e) => setNewBatch({ ...newBatch, voucherMode: e.target.value as 'vc' | 'up' })}
                className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
              >
                <option value="vc">Code unique (vc)</option>
                <option value="up">Nom d'utilisateur + Passe (up)</option>
              </select>
            </div>
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCreateModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Création...' : 'Créer le lot'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Attribution de Lot */}
      <Modal
        isOpen={isAssignModalOpen}
        onClose={() => setIsAssignModalOpen(false)}
        title={`Attribuer le Lot ${selectedBatch?.batchNumber || ''}`}
        description="Associez ce lot généré à un vendeur et validez son point de vente."
      >
        <form onSubmit={handleAssignBatch} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Vendeur Mandataire *
            </label>
            <select
              value={assignForm.vendorId}
              onChange={(e) => setAssignForm({ ...assignForm, vendorId: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
              required
            >
              <option value="">Sélectionnez un vendeur...</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.businessName || v.contactName} ({v.phone})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Point de Vente *
            </label>
            <select
              value={assignForm.pointOfSaleId}
              onChange={(e) => setAssignForm({ ...assignForm, pointOfSaleId: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
              required
            >
              {pointsOfSale.map((pos) => (
                <option key={pos.id} value={pos.id}>
                  {pos.name} ({pos.location.city})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Notes / Instructions
            </label>
            <Input
              value={assignForm.notes}
              onChange={(e) => setAssignForm({ ...assignForm, notes: e.target.value })}
              placeholder="Ex: Remis en main propre au gérant..."
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsAssignModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Attribution...' : 'Confirmer l\'attribution'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Consultation des Tickets du Lot */}
      <Modal
        isOpen={isTicketsDrawerOpen}
        onClose={() => setIsTicketsDrawerOpen(false)}
        size="lg"
        title={`Tickets du Lot ${selectedBatch?.batchNumber || ''}`}
        description={`Inventaire des codes physiques (${batchTickets.length} tickets chargés)`}
      >
        <div className="pt-2">
          {loadingTickets ? (
            <div className="text-center py-8 text-slate-400">
              <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
              Chargement des tickets...
            </div>
          ) : batchTickets.length === 0 ? (
            <div className="text-center py-8 text-slate-400">
              <TicketIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
              Aucun ticket généré pour ce lot.
            </div>
          ) : (
            <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {batchTickets.map((t) => (
                <div key={t.id} className="p-3 flex items-center justify-between text-xs hover:bg-slate-50">
                  <div>
                    <span className="font-mono font-bold text-slate-900 text-sm tracking-wide mr-2">
                      {t.code}
                    </span>
                    {t.password && (
                      <span className="text-slate-400 font-mono">/ {t.password}</span>
                    )}
                    <span className="block text-slate-400 mt-0.5">
                      Durée : {t.durationMinutes} min • {t.priceAmountXOF} FCFA
                    </span>
                  </div>
                  <div>
                    <Badge
                      variant={
                        t.status === 'available'
                          ? 'success'
                          : t.status === 'active'
                          ? 'default'
                          : t.status === 'exhausted'
                          ? 'outline'
                          : 'error'
                      }
                    >
                      {t.status}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="pt-4 flex items-center justify-between border-t border-slate-100">
            {batchTickets.length > 0 && selectedBatch && (
              <Button
                size="sm"
                onClick={() => {
                  setIsTicketsDrawerOpen(false);
                  openPrintSheet(selectedBatch);
                }}
                className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs flex items-center gap-1.5"
              >
                <span>🖨️ Imprimer la Planche ({batchTickets.length} coupons)</span>
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setIsTicketsDrawerOpen(false)}>
              Fermer
            </Button>
          </div>
        </div>
      </Modal>

      {/* Vue d'impression des coupons physiques */}
      {isPrintSheetOpen && printBatch && (
        <PrintableTicketsSheet
          batch={printBatch}
          tickets={printTickets}
          pointOfSaleName={pointsOfSale.find((p) => p.id === printBatch.pointOfSaleId)?.name}
          planName={plans.find((p) => p.id === printBatch.planId)?.name}
          onClose={() => setIsPrintSheetOpen(false)}
        />
      )}
    </div>
  );
}
export default BatchesPage;
