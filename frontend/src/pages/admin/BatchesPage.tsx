import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { GuidedEmptyState } from '@/components/admin/GuidedEmptyState';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  KeyRound,
  Layers,
  Plus,
  Printer,
  RotateCw,
  Router,
  Search,
  Store,
  Ticket,
  Users,
  Wifi,
  Trash2,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { TicketCodeFormatSelector } from '@/components/admin/TicketCodeFormatSelector';
import {
  TicketCodeCharset,
  getTicketCharsetShortTag,
} from '@/types/ticketFormat';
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
import { ImportedTicketsModal } from '@/components/admin/ImportedTicketsModal';

const statusBadgeMap: Record<
  string,
  { label: string; variant: 'default' | 'success' | 'warning' | 'error' | 'outline' | 'orange' }
> = {
  draft: { label: 'Brouillon', variant: 'outline' },
  generated: { label: 'Généré', variant: 'warning' },
  assigned: { label: 'Attribué', variant: 'orange' },
  in_circulation: { label: 'En vente', variant: 'orange' },
  in_reconciliation: { label: 'Réconciliation', variant: 'warning' },
  closed: { label: 'Clôturé', variant: 'success' },
  settled: { label: 'Soldé', variant: 'success' },
  cancelled: { label: 'Supprimé', variant: 'error' },
};

/** Un lot ne peut être supprimé que s'il n'a encore rien rapporté (le serveur vérifie aussi les tickets utilisés). */
const canDeleteBatch = (batch: TicketBatchItem): boolean =>
  ['draft', 'generated', 'assigned'].includes(batch.status) &&
  !(batch.collectedAmountXOF && batch.collectedAmountXOF > 0) &&
  !(batch.ticketsSoldKnownCount && batch.ticketsSoldKnownCount > 0);

const ticketStatusLabelMap: Record<string, string> = {
  available: 'Disponible',
  active: 'Actif',
  exhausted: 'Consommé',
  disabled: 'Désactivé',
  disabled_on_router: 'Révoqué',
  pending_disable: 'Révocation...',
  sold: 'Vendu',
  expired: 'Expiré',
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
  // Tickets importés de Mikhmon à remettre à un vendeur
  const [isImportedModalOpen, setIsImportedModalOpen] = useState(false);
  // Suppression d'un lot créé par erreur
  const [deleteBatch, setDeleteBatch] = useState<TicketBatchItem | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  // Form states
  const [newBatch, setNewBatch] = useState({
    zoneId: '',
    pointOfSaleId: '',
    targetRouterId: '',
    planId: '',
    quantity: 50,
    commissionRate: 10,
    codeLength: 6,
    codeCharset: 'alphanumeric_upper' as TicketCodeCharset,
    ticketPrefix: '',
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

  const routerMap = useMemo(() => {
    const map = new Map<string, RouterItem>();
    routers.forEach((r) => map.set(r.id, r));
    return map;
  }, [routers]);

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
      const safeCodeLength = Math.min(16, Math.max(3, Number(newBatch.codeLength) || 6));
      const cleanPrefix = newBatch.ticketPrefix.trim();

      await batchService.createBatch({
        zoneId: newBatch.zoneId,
        pointOfSaleId: newBatch.pointOfSaleId,
        targetRouterId: newBatch.targetRouterId,
        planId: newBatch.planId,
        quantity: Number(newBatch.quantity),
        codeLength: safeCodeLength,
        codeCharset: newBatch.codeCharset,
        ticketPrefix: cleanPrefix.length > 0 ? cleanPrefix : null,
        voucherMode: newBatch.voucherMode,
        commissionRule: {
          ruleType: 'percentage',
          ruleValue: Number(newBatch.commissionRate),
          expectedCommissionAmountXOF: expectedCommission,
          triggerEvent: 'on_settlement',
          description: `${newBatch.commissionRate}% commission sur le lot`,
        },
      });

      setFeedback({ type: 'success', message: 'Lot de tickets créé avec succès (Statut : brouillon).' });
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
      setFeedback({ type: 'error', message: err.message || "Erreur lors de l'attribution du lot" });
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

  const openDeleteModal = (batch: TicketBatchItem) => {
    setDeleteReason('');
    setDeleteBatch(batch);
  };

  const handleDeleteBatch = async () => {
    if (!deleteBatch) return;
    setDeleting(true);
    try {
      await batchService.cancelBatch(deleteBatch.id, deleteReason.trim() || undefined);
      setFeedback({
        type: 'success',
        message: `Lot ${deleteBatch.batchNumber} supprimé : ses tickets sont effacés du routeur.`,
      });
      setDeleteBatch(null);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Le lot n’a pas pu être supprimé.' });
    } finally {
      setDeleting(false);
    }
  };

  // Filtered batches (les lots supprimés ne s'affichent qu'avec le filtre « Supprimés »)
  const filteredBatches = batches.filter((b) => {
    const matchesStatus =
      statusFilter === 'all' ? b.status !== 'cancelled' : b.status === statusFilter;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return matchesStatus;
    const pos = pointsOfSale.find((p) => p.id === b.pointOfSaleId);
    const plan = plans.find((p) => p.id === b.planId);
    const vendor = vendors.find((v) => v.id === b.assignedVendorId);
    return (
      matchesStatus &&
      (b.batchNumber?.toLowerCase().includes(q) ||
        (plan?.name || b.planSnapshot?.planName || b.planName || '').toLowerCase().includes(q) ||
        (pos?.name || b.pointOfSaleName || '').toLowerCase().includes(q) ||
        (vendor?.businessName || vendor?.contactName || '').toLowerCase().includes(q))
    );
  });

  // KPI counters
  const totalBatches = batches.filter((b) => b.status !== 'cancelled').length;
  const activeBatches = batches.filter((b) => b.status === 'assigned' || b.status === 'in_circulation').length;
  const draftBatches = batches.filter((b) => b.status === 'draft').length;
  const closedBatches = batches.filter((b) => b.status === 'closed' || b.status === 'settled').length;

  const renderMikrotikSyncBadge = (batch: TicketBatchItem) => {
    const qty = batch.quantity || batch.totalQuantity || 0;
    const synced = batch.syncedTicketsCount || 0;
    const errors = batch.errorTicketsCount || 0;

    if (batch.status === 'draft') {
      return (
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#8A909E]">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Non généré</span>
        </span>
      );
    }
    if (errors > 0) {
      return (
        <Badge variant="error" size="sm">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span className="tabular-nums">
            {errors} en échec ({synced}/{qty})
          </span>
        </Badge>
      );
    }
    if (synced > 0 && synced >= Math.max(qty, 1)) {
      return (
        <Badge variant="success" size="sm">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          <span className="tabular-nums">
            {synced}/{qty} synchro
          </span>
        </Badge>
      );
    }
    if (synced > 0) {
      return (
        <Badge variant="orange" size="sm">
          <RotateCw className="w-3 h-3 shrink-0" />
          <span className="tabular-nums">
            {synced}/{qty} partiel
          </span>
        </Badge>
      );
    }
    return (
      <Badge variant="warning" size="sm">
        <Clock className="w-3 h-3 shrink-0" />
        <span>En attente</span>
      </Badge>
    );
  };

  return (
    <div className="space-y-6">
      {/* Alerte flottante discrète */}
      {feedback && (
        <PageAlert
          variant={feedback.type}
          message={feedback.message}
          onClose={() => setFeedback(null)}
        />
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-[#E4E7EC]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B0B0E] flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[#0B0B0E] text-[#F5B841] flex items-center justify-center shrink-0">
              <Layers className="w-4.5 h-4.5" />
            </span>
            <span>Lots de Tickets Physiques</span>
          </h1>
          <p className="text-sm text-[#6B7280] mt-1">
            Création, personnalisation du format de code, génération MikroTik et suivi des points de vente.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RefreshButton onClick={fetchData} loading={loading} />
          <Button
            size="sm"
            variant="outline"
            onClick={() => setIsImportedModalOpen(true)}
            data-testid="open-imported-tickets"
            title="Remettre à un vendeur les tickets créés dans Mikhmon"
          >
            <Ticket className="w-4 h-4" />
            <span>Tickets Mikhmon</span>
          </Button>
          <Button size="sm" onClick={() => setIsCreateModalOpen(true)}>
            <Plus className="w-4 h-4" />
            <span>Nouveau lot</span>
          </Button>
        </div>
      </div>

      {/* KPIs Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="p-4 bg-white border border-[#E4E7EC] rounded-[18px]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">Total des lots</p>
          <p className="font-display text-2xl font-bold text-[#0B0B0E] mt-1 tabular-nums">{totalBatches}</p>
        </Card>
        <Card className="p-4 bg-white border border-[#E4E7EC] rounded-[18px]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7A5200]">En brouillon</p>
          <p className="font-display text-2xl font-bold text-[#0B0B0E] mt-1 tabular-nums">{draftBatches}</p>
        </Card>
        <Card className="p-4 bg-white border border-[#E4E7EC] rounded-[18px]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#E86A1C]">Attribués (En vente)</p>
          <p className="font-display text-2xl font-bold text-[#E86A1C] mt-1 tabular-nums">{activeBatches}</p>
        </Card>
        <Card className="p-4 bg-white border border-[#E4E7EC] rounded-[18px]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">Clôturés / Soldés</p>
          <p className="font-display text-2xl font-bold text-emerald-700 mt-1 tabular-nums">{closedBatches}</p>
        </Card>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white p-3 rounded-[18px] border border-[#E4E7EC]">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar w-full md:w-auto">
          {['all', 'draft', 'generated', 'assigned', 'closed', 'settled', 'cancelled'].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === s
                  ? 'bg-[#0B0B0E] text-white'
                  : 'bg-[#F3F4F6] text-[#4B505C] hover:bg-[#E4E7EC] hover:text-[#0B0B0E]'
              }`}
            >
              {s === 'all' ? 'Tous' : statusBadgeMap[s]?.label || s}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#8A909E]" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher lot, forfait, vendeur..."
            className="pl-9 text-xs h-9"
          />
        </div>
      </div>

      {/* Tableau restructuré Desktop + Cartes épurées Mobile */}
      <Card className="bg-white border border-[#E4E7EC] rounded-[20px] overflow-hidden">
        {loading ? (
          <div className="py-14 text-center text-[#6B7280] text-xs space-y-2">
            <RotateCw className="w-6 h-6 animate-spin mx-auto text-[#E86A1C]" />
            <p>Chargement des lots de tickets...</p>
          </div>
        ) : batches.length === 0 ? (
          <GuidedEmptyState
            icon={<Layers className="w-7 h-7" />}
            title="Créez votre premier lot de tickets"
            description="Un lot, c’est un paquet de tickets d’un même forfait, préparé pour un point de vente. Les tickets sont créés sur votre routeur, puis vous les imprimez et les découpez."
            points={[
              'Choisissez le point de vente, le forfait et la quantité (par exemple 70 tickets = une feuille A4 en petit format).',
              'Mikxalink suit ensuite les ventes, l’argent à récupérer et la commission du vendeur.',
            ]}
            actionLabel="Créer un lot"
            onAction={() => setIsCreateModalOpen(true)}
            prerequisite={
              pointsOfSale.length === 0
                ? { message: 'Il faut d’abord un point de vente : chaque lot est destiné à un point de vente.', to: '/admin/points-of-sale', label: 'Ajouter un point de vente' }
                : !plans.some((p) => p.status === 'active' && p.availablePhysical !== false)
                  ? { message: 'Il faut d’abord un forfait actif, ouvert à la vente par lots.', to: '/admin/plans', label: 'Voir les forfaits' }
                  : null
            }
          />
        ) : filteredBatches.length === 0 ? (
          <div className="py-14 text-center text-[#6B7280] space-y-2">
            <div className="w-11 h-11 rounded-2xl bg-[#F7F8FA] border border-[#E4E7EC] mx-auto flex items-center justify-center text-[#8A909E]">
              <Layers className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[#0B0B0E]">Aucun lot de tickets trouvé</p>
            <p className="text-xs text-[#6B7280]">
              Modifiez vos filtres ou créez un nouveau lot pour commencer.
            </p>
          </div>
        ) : (
          <>
            {/* Vue Desktop — Tableau aligné, dense juste ce qu'il faut, zéro info éparpillée */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7F8FA] border-b border-[#E4E7EC] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6B7280]">
                    <th className="py-3.5 pl-5 pr-3">Lot &amp; Format</th>
                    <th className="py-3.5 px-3">Forfait &amp; Stock</th>
                    <th className="py-3.5 px-3">Point de vente</th>
                    <th className="py-3.5 px-3 text-right">Montant</th>
                    <th className="py-3.5 px-3">Statut &amp; MikroTik</th>
                    <th className="py-3.5 pl-3 pr-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F2F4]">
                  {filteredBatches.map((batch) => {
                    const badgeInfo = statusBadgeMap[batch.status] || {
                      label: batch.status,
                      variant: 'outline',
                    };
                    const pos = pointsOfSale.find((p) => p.id === batch.pointOfSaleId);
                    const posName = pos ? pos.name : batch.pointOfSaleName || 'Point de vente';
                    const posCity = pos?.location?.city;
                    const plan = plans.find((p) => p.id === batch.planId);
                    const planDisplayName =
                      plan?.name || batch.planSnapshot?.planName || batch.planName || 'Forfait Wi-Fi';
                    const vendor = vendors.find((v) => v.id === batch.assignedVendorId);
                    const vendorDisplayName = vendor
                      ? vendor.businessName || vendor.contactName
                      : batch.assignedVendorId
                      ? 'Vendeur assigné'
                      : null;
                    const router = batch.targetRouterId ? routerMap.get(batch.targetRouterId) : null;

                    const qty = batch.quantity || batch.totalQuantity || 0;
                    const genCount = batch.ticketsGeneratedCount || 0;
                    const nominalXOF =
                      batch.totalNominalValueXOF || (batch.unitPriceXOF || 0) * qty;
                    const dueXOF = batch.dueAmountXOF;

                    const codeLen = batch.batchGenerationOptions?.codeLength ?? 6;
                    const codeTag = getTicketCharsetShortTag(batch.batchGenerationOptions?.codeCharset);
                    const modeLabel = batch.batchGenerationOptions?.voucherMode === 'up' ? 'User+Pass' : 'Voucher';

                    const isGenerating = generatingBatchId === batch.id;
                    const isSyncing = syncingBatchId === batch.id;

                    return (
                      <tr
                        key={batch.id}
                        className="group hover:bg-[#FAFBFD] transition-colors align-middle"
                      >
                        {/* 1. Lot & Format */}
                        <td className="py-3.5 pl-5 pr-3 whitespace-nowrap">
                          <div className="font-mono text-[13px] font-bold text-[#0B0B0E] tracking-tight">
                            {batch.batchNumber}
                          </div>
                          <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-[#6B7280]">
                            <span className="font-mono bg-[#F2F4F7] text-[#374151] px-1.5 py-0.5 rounded text-[10px] font-semibold">
                              {codeLen}c · {codeTag}
                            </span>
                            <span>{modeLabel}</span>
                          </div>
                        </td>

                        {/* 2. Forfait & Stock */}
                        <td className="py-3.5 px-3 max-w-[210px]">
                          <div
                            className="text-[13px] font-semibold text-[#0B0B0E] truncate"
                            title={planDisplayName}
                          >
                            {planDisplayName}
                          </div>
                          <div className="mt-0.5 text-xs text-[#6B7280] tabular-nums flex items-center gap-1.5">
                            <span className="font-medium text-[#374151]">
                              {qty} {qty > 1 ? 'tickets' : 'ticket'}
                            </span>
                            {genCount > 0 && genCount !== qty && (
                              <span className="text-[11px] text-[#8A909E]">({genCount} gén.)</span>
                            )}
                          </div>
                        </td>

                        {/* 3. Point de vente & Vendeur */}
                        <td className="py-3.5 px-3 max-w-[220px]">
                          <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#0B0B0E] truncate">
                            <Store className="w-3.5 h-3.5 text-[#8A909E] shrink-0" />
                            <span className="truncate" title={posName}>
                              {posName}
                            </span>
                            {posCity && (
                              <span className="text-[11px] text-[#8A909E] font-normal shrink-0">
                                · {posCity}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs truncate">
                            {vendorDisplayName ? (
                              <>
                                <Users className="w-3 h-3 text-[#E86A1C] shrink-0" />
                                <span className="text-[#4B505C] font-medium truncate">
                                  {vendorDisplayName}
                                </span>
                              </>
                            ) : (
                              <span className="text-[11px] text-[#9CA3AF]">Non attribué</span>
                            )}
                          </div>
                        </td>

                        {/* 4. Montant & Solde */}
                        <td className="py-3.5 px-3 text-right whitespace-nowrap tabular-nums">
                          <div className="text-[13px] font-bold text-[#0B0B0E]">
                            {nominalXOF.toLocaleString('fr-FR')}{' '}
                            <span className="text-[11px] font-semibold text-[#6B7280]">FCFA</span>
                          </div>
                          {dueXOF !== undefined && (
                            <div className="mt-0.5 text-[11px]">
                              {dueXOF === 0 ? (
                                <span className="font-medium text-emerald-700">Soldé</span>
                              ) : (
                                <span className="text-[#6B7280]">
                                  Dû :{' '}
                                  <strong className="font-semibold text-[#374151]">
                                    {dueXOF.toLocaleString('fr-FR')} F
                                  </strong>
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 5. Statut & Synchro MikroTik */}
                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={badgeInfo.variant} size="sm">
                              {badgeInfo.label}
                            </Badge>
                            {renderMikrotikSyncBadge(batch)}
                          </div>
                          {router && (
                            <div className="mt-1 flex items-center gap-1 text-[11px] text-[#8A909E]">
                              <Router className="w-3 h-3 shrink-0" />
                              <span className="truncate max-w-[160px]">{router.name}</span>
                            </div>
                          )}
                        </td>

                        {/* 6. Actions groupées propres */}
                        <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {batch.status === 'draft' && (
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={() => handleGenerateTickets(batch, true)}
                                disabled={actionLoading}
                                title="Générer les tickets physiques et synchroniser avec MikroTik"
                                className="h-8 px-3 text-xs"
                              >
                                {isGenerating ? (
                                  <RotateCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Ticket className="w-3.5 h-3.5" />
                                )}
                                <span>{isGenerating ? 'Génération...' : 'Générer'}</span>
                              </Button>
                            )}

                            {batch.status === 'generated' && (
                              <Button
                                size="sm"
                                variant="black"
                                onClick={() => openAssignModal(batch)}
                                disabled={actionLoading}
                                title="Attribuer ce lot à un vendeur"
                                className="h-8 px-3 text-xs"
                              >
                                <Users className="w-3.5 h-3.5" />
                                <span>Attribuer</span>
                              </Button>
                            )}

                            {batch.status !== 'draft' && (
                              <button
                                type="button"
                                onClick={() => openPrintSheet(batch)}
                                disabled={actionLoading}
                                title="Imprimer la planche de coupons"
                                aria-label={`Imprimer le lot ${batch.batchNumber}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E7EC] bg-white text-[#0B0B0E] hover:border-[#0B0B0E] hover:bg-[#F7F8FA] transition-colors disabled:opacity-40 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {batch.status !== 'draft' && (
                              <button
                                type="button"
                                onClick={() => handleSyncBatch(batch)}
                                disabled={actionLoading}
                                title="Synchroniser avec le routeur MikroTik"
                                aria-label={`Synchroniser le lot ${batch.batchNumber}`}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E7EC] bg-white text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50 transition-colors disabled:opacity-40 cursor-pointer"
                              >
                                {isSyncing ? (
                                  <RotateCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Wifi className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => openTicketsView(batch)}
                              title="Consulter les tickets du lot"
                              aria-label={`Voir les tickets du lot ${batch.batchNumber}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E7EC] bg-white text-[#4B505C] hover:border-[#0B0B0E] hover:text-[#0B0B0E] hover:bg-[#F7F8FA] transition-colors cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {canDeleteBatch(batch) && (
                              <button
                                type="button"
                                onClick={() => openDeleteModal(batch)}
                                title="Supprimer ce lot"
                                aria-label={`Supprimer le lot ${batch.batchNumber}`}
                                data-testid="batch-delete-btn"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E7EC] bg-white text-rose-600 hover:border-rose-400 hover:bg-rose-50 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Vue Tablette / Mobile — Cartes hiérarchisées propres */}
            <div className="lg:hidden divide-y divide-[#F1F2F4]">
              {filteredBatches.map((batch) => {
                const badgeInfo = statusBadgeMap[batch.status] || {
                  label: batch.status,
                  variant: 'outline',
                };
                const pos = pointsOfSale.find((p) => p.id === batch.pointOfSaleId);
                const posName = pos ? pos.name : batch.pointOfSaleName || 'Point de vente';
                const plan = plans.find((p) => p.id === batch.planId);
                const planDisplayName =
                  plan?.name || batch.planSnapshot?.planName || batch.planName || 'Forfait Wi-Fi';
                const vendor = vendors.find((v) => v.id === batch.assignedVendorId);
                const vendorDisplayName = vendor
                  ? vendor.businessName || vendor.contactName
                  : null;
                const qty = batch.quantity || batch.totalQuantity || 0;
                const nominalXOF =
                  batch.totalNominalValueXOF || (batch.unitPriceXOF || 0) * qty;
                const isGenerating = generatingBatchId === batch.id;
                const isSyncing = syncingBatchId === batch.id;

                return (
                  <div key={batch.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-sm font-bold text-[#0B0B0E]">
                          {batch.batchNumber}
                        </div>
                        <div className="text-xs font-medium text-[#4B505C] mt-0.5">
                          {planDisplayName} · {qty} {qty > 1 ? 'tickets' : 'ticket'}
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <div className="text-sm font-bold text-[#0B0B0E]">
                          {nominalXOF.toLocaleString('fr-FR')} F
                        </div>
                        {batch.dueAmountXOF !== undefined && (
                          <div className="text-[11px] text-[#6B7280]">
                            Dû : {batch.dueAmountXOF.toLocaleString('fr-FR')} F
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7280]">
                      <span className="inline-flex items-center gap-1">
                        <Store className="w-3.5 h-3.5 text-[#8A909E]" />
                        {posName}
                      </span>
                      {vendorDisplayName && (
                        <span className="inline-flex items-center gap-1 text-[#0B0B0E] font-medium">
                          <Users className="w-3.5 h-3.5 text-[#E86A1C]" />
                          {vendorDisplayName}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F1F2F4]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={badgeInfo.variant} size="sm">
                          {badgeInfo.label}
                        </Badge>
                        {renderMikrotikSyncBadge(batch)}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {batch.status === 'draft' && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => handleGenerateTickets(batch, true)}
                            disabled={actionLoading}
                            className="h-8 px-3 text-xs"
                          >
                            {isGenerating ? (
                              <RotateCw className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Ticket className="w-3.5 h-3.5" />
                            )}
                            <span>{isGenerating ? 'Génération...' : 'Générer'}</span>
                          </Button>
                        )}
                        {batch.status === 'generated' && (
                          <Button
                            size="sm"
                            variant="black"
                            onClick={() => openAssignModal(batch)}
                            disabled={actionLoading}
                            className="h-8 px-3 text-xs"
                          >
                            Attribuer
                          </Button>
                        )}
                        {batch.status !== 'draft' && (
                          <button
                            type="button"
                            onClick={() => openPrintSheet(batch)}
                            disabled={actionLoading}
                            title="Imprimer"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E7EC] bg-white text-[#0B0B0E]"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {batch.status !== 'draft' && (
                          <button
                            type="button"
                            onClick={() => handleSyncBatch(batch)}
                            disabled={actionLoading}
                            title="Synchroniser MikroTik"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E7EC] bg-white text-emerald-700"
                          >
                            {isSyncing ? (
                              <RotateCw className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Wifi className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openTicketsView(batch)}
                          title="Voir les tickets"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E7EC] bg-white text-[#4B505C]"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canDeleteBatch(batch) && (
                          <button
                            type="button"
                            onClick={() => openDeleteModal(batch)}
                            title="Supprimer ce lot"
                            aria-label={`Supprimer le lot ${batch.batchNumber}`}
                            data-testid="batch-delete-btn"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E4E7EC] bg-white text-rose-600 hover:border-rose-400 hover:bg-rose-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Card>

      {/* Modal Création de Lot — avec contrôle complet du format des codes */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        size="lg"
        title="Créer un nouveau lot de tickets"
        description="Définissez le périmètre réseau, le volume et la composition exacte des codes à générer."
      >
        <form onSubmit={handleCreateBatch} className="space-y-4 pt-1">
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
                className="w-full h-10 px-3 rounded-xl border border-[#E4E7EC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0B0B0E]/15 bg-white"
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
                className="w-full h-10 px-3 rounded-xl border border-[#E4E7EC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0B0B0E]/15 bg-white disabled:bg-slate-100"
                required
              >
                <option value="">
                  {!newBatch.zoneId
                    ? "Choisissez d'abord une zone"
                    : 'Sélectionnez un point de vente...'}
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
                className="w-full h-10 px-3 rounded-xl border border-[#E4E7EC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0B0B0E]/15 bg-white disabled:bg-slate-100"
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
                className="w-full h-10 px-3 rounded-xl border border-[#E4E7EC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0B0B0E]/15 bg-white disabled:bg-slate-100"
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Quantité de tickets *
              </label>
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={1000}
                step={1}
                value={newBatch.quantity > 0 ? newBatch.quantity : ''}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  setNewBatch({ ...newBatch, quantity: Number.isNaN(v) ? 0 : Math.max(0, v) });
                }}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Commission Vendeur (%)
              </label>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                value={newBatch.commissionRate}
                onChange={(e) =>
                  setNewBatch({ ...newBatch, commissionRate: Math.max(0, Number(e.target.value) || 0) })
                }
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mode Coupon
              </label>
              <div className="grid grid-cols-2 gap-1.5 h-10">
                <button
                  type="button"
                  onClick={() => setNewBatch({ ...newBatch, voucherMode: 'vc' })}
                  className={`inline-flex items-center justify-center gap-1 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    newBatch.voucherMode === 'vc'
                      ? 'bg-[#0B0B0E] border-[#0B0B0E] text-white'
                      : 'bg-white border-[#E4E7EC] text-[#4B505C] hover:border-[#0B0B0E]'
                  }`}
                >
                  <Ticket className="w-3.5 h-3.5" />
                  <span>Voucher</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNewBatch({ ...newBatch, voucherMode: 'up' })}
                  className={`inline-flex items-center justify-center gap-1 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    newBatch.voucherMode === 'up'
                      ? 'bg-[#0B0B0E] border-[#0B0B0E] text-white'
                      : 'bg-white border-[#E4E7EC] text-[#4B505C] hover:border-[#0B0B0E]'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>User+Pass</span>
                </button>
              </div>
            </div>
          </div>

          {/* Sélecteur complet : longueur, préfixe et 7 combinaisons de caractères */}
          <TicketCodeFormatSelector
            codeLength={newBatch.codeLength}
            onCodeLengthChange={(codeLength) => setNewBatch({ ...newBatch, codeLength })}
            codeCharset={newBatch.codeCharset}
            onCodeCharsetChange={(codeCharset) => setNewBatch({ ...newBatch, codeCharset })}
            ticketPrefix={newBatch.ticketPrefix}
            onTicketPrefixChange={(ticketPrefix) => setNewBatch({ ...newBatch, ticketPrefix })}
            minLength={3}
            maxLength={16}
            compact
            prefixInputTestId="batch-ticket-prefix-input"
            lengthInputTestId="batch-ticket-length-input"
          />

          <div className="pt-3 flex justify-end gap-2 border-t border-[#F1F2F4]">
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
              className="w-full h-10 px-3 rounded-xl border border-[#E4E7EC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0B0B0E]/15 bg-white"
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
              className="w-full h-10 px-3 rounded-xl border border-[#E4E7EC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0B0B0E]/15 bg-white"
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
              {actionLoading ? 'Attribution...' : "Confirmer l'attribution"}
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
        footer={
          <div className="w-full flex flex-wrap items-center justify-between gap-2.5">
            {batchTickets.length > 0 && selectedBatch ? (
              <Button
                variant="primary"
                size="sm"
                pill
                onClick={() => {
                  setIsTicketsDrawerOpen(false);
                  openPrintSheet(selectedBatch);
                }}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimer la planche ({batchTickets.length} coupons)</span>
              </Button>
            ) : (
              <span />
            )}
            <Button variant="secondary" size="sm" pill onClick={() => setIsTicketsDrawerOpen(false)}>
              Fermer
            </Button>
          </div>
        }
      >
        <div>
          {loadingTickets ? (
            <div className="text-center py-10 text-[#6B7280] text-xs">
              <RotateCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[#E86A1C]" />
              Chargement des tickets...
            </div>
          ) : batchTickets.length === 0 ? (
            <div className="text-center py-10 text-[#6B7280] text-xs">
              <Ticket className="w-8 h-8 mx-auto mb-2 text-[#D1D5DB]" />
              Aucun ticket généré pour ce lot.
            </div>
          ) : (
            <div className="max-h-96 overflow-y-auto no-scrollbar divide-y divide-[#F1F2F4] border border-[#E4E7EC] rounded-[18px] bg-white">
              {batchTickets.map((t) => (
                <div
                  key={t.id}
                  className="p-3.5 flex items-center justify-between text-xs hover:bg-[#FAFAFB] transition-colors"
                >
                  <div>
                    <span className="font-mono font-bold text-[#0B0B0E] text-sm tracking-wide mr-2">
                      {t.code}
                    </span>
                    {t.password && t.password !== t.code && (
                      <span className="text-[#6B7280] font-mono">/ {t.password}</span>
                    )}
                    <span className="block text-[#6B7280] mt-0.5 tabular-nums">
                      Durée : {t.durationMinutes} min · {t.priceAmountXOF} FCFA
                    </span>
                  </div>
                  <div>
                    <Badge
                      variant={
                        t.status === 'available'
                          ? 'success'
                          : t.status === 'active'
                          ? 'orange'
                          : t.status === 'exhausted'
                          ? 'outline'
                          : 'error'
                      }
                    >
                      {ticketStatusLabelMap[t.status] || t.status}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* Vue d'impression des coupons physiques */}
      {isPrintSheetOpen && printBatch && (
        <PrintableTicketsSheet
          batch={printBatch}
          tickets={printTickets}
          pointOfSaleName={pointsOfSale.find((p) => p.id === printBatch.pointOfSaleId)?.name}
          planName={plans.find((p) => p.id === printBatch.planId)?.name}
          networkName={
            zones.find(
              (z) =>
                z.id ===
                ((printBatch as any).zoneId ?? pointsOfSale.find((p) => p.id === printBatch.pointOfSaleId)?.zoneId)
            )?.name
          }
          onClose={() => setIsPrintSheetOpen(false)}
        />
      )}
      <ImportedTicketsModal
        isOpen={isImportedModalOpen}
        onClose={() => setIsImportedModalOpen(false)}
        routers={routers}
        pointsOfSale={pointsOfSale}
        vendors={vendors}
        onAttached={(message) => {
          setFeedback({ type: 'success', message });
          fetchData();
        }}
      />

      {/* Confirmation de suppression d'un lot */}
      <Modal
        isOpen={Boolean(deleteBatch)}
        onClose={() => (deleting ? null : setDeleteBatch(null))}
        title={`Supprimer le lot ${deleteBatch?.batchNumber || ''}`}
        footer={
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => setDeleteBatch(null)} disabled={deleting}>
              Annuler
            </Button>
            <Button variant="danger" onClick={handleDeleteBatch} isLoading={deleting} data-testid="batch-delete-confirm">
              Supprimer le lot
            </Button>
          </div>
        }
      >
        {deleteBatch && (
          <div className="space-y-3 text-sm">
            <p>
              Ses <strong>{deleteBatch.quantity} tickets</strong> seront effacés du routeur et ne pourront plus
              servir. Cette action ne peut pas être annulée.
            </p>
            {deleteBatch.status === 'assigned' && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                Ce lot a déjà été remis à un vendeur : récupérez les tickets imprimés, ils ne marcheront plus.
              </p>
            )}
            <Input
              id="batch-delete-reason"
              label="Raison (facultatif)"
              placeholder="Ex : mauvais forfait choisi"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              maxLength={300}
            />
            <p className="text-[11px] text-ink-muted">
              Le lot reste visible dans le filtre « Supprimés » pour l’historique.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
export default BatchesPage;
