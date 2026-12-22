import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Tag } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { batchService, ImportedTicketGroup } from '@/services/batchService';
import { RouterItem } from '@/services/routerService';
import { PointOfSaleItem, VendorItem } from '@/services/infrastructureService';

interface ImportedTicketsModalProps {
  isOpen: boolean;
  onClose: () => void;
  routers: RouterItem[];
  pointsOfSale: PointOfSaleItem[];
  vendors: VendorItem[];
  /** Appelé après un rattachement réussi (message à afficher). */
  onAttached: (message: string) => void;
}

const fmt = (n: number) => `${n.toLocaleString('fr-FR')} F`;

/**
 * Rattache des tickets importés de Mikhmon (déjà sur le routeur, jamais utilisés) à un vendeur :
 * ils forment un lot remis, et chaque ticket utilisé devient une vente suivie dans sa caisse.
 */
export const ImportedTicketsModal: React.FC<ImportedTicketsModalProps> = ({
  isOpen,
  onClose,
  routers,
  pointsOfSale,
  vendors,
  onAttached,
}) => {
  const usableRouters = useMemo(() => routers.filter((r) => r.status !== 'archived'), [routers]);
  const [routerId, setRouterId] = useState('');
  const [groups, setGroups] = useState<ImportedTicketGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(0);
  const [posId, setPosId] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [commissionPercent, setCommissionPercent] = useState(10);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && !routerId && usableRouters.length > 0) setRouterId(usableRouters[0].id);
  }, [isOpen, routerId, usableRouters]);

  const loadGroups = useCallback(async () => {
    if (!routerId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await batchService.listImportedTicketGroups(routerId);
      setGroups(data || []);
      setSelectedKey(null);
    } catch (err: any) {
      setError(err?.message || 'Impossible de lire les tickets importés.');
    } finally {
      setLoading(false);
    }
  }, [routerId]);

  useEffect(() => {
    if (isOpen && routerId) loadGroups();
  }, [isOpen, routerId, loadGroups]);

  const router = usableRouters.find((r) => r.id === routerId) || null;
  const posOptions = useMemo(
    () =>
      pointsOfSale.filter(
        (p) => p.status === 'active' && (!router?.zoneIds?.length || router.zoneIds.includes(p.zoneId))
      ),
    [pointsOfSale, router]
  );
  const activeVendors = useMemo(
    () => vendors.filter((v: any) => !v.status || v.status === 'active'),
    [vendors]
  );
  const selected = groups.find((g) => g.key === selectedKey) || null;

  const pickGroup = (g: ImportedTicketGroup) => {
    setSelectedKey(g.key);
    setQuantity(g.count);
    setInfo(null);
    setError(null);
  };

  const onPosChange = (id: string) => {
    setPosId(id);
    const pos = pointsOfSale.find((p) => p.id === id);
    if (pos?.assignedVendorId) setVendorId(pos.assignedVendorId);
  };

  const handleRefreshComments = async () => {
    if (!routerId) return;
    setRefreshing(true);
    setError(null);
    try {
      const res = await batchService.refreshImportedTicketComments(routerId);
      setInfo(`${res.updated} note(s) Mikhmon récupérée(s) sur ${res.scanned} ticket(s) importé(s).`);
      await loadGroups();
    } catch (err: any) {
      setError(err?.message || 'Le routeur n’a pas pu être lu.');
    } finally {
      setRefreshing(false);
    }
  };

  const qty = selected ? Math.max(1, Math.min(quantity || 0, selected.count, 1000)) : 0;
  const total = selected ? qty * selected.unitPriceXOF : 0;
  const commission = Math.round((total * (commissionPercent || 0)) / 100);
  const canSubmit = Boolean(selected && qty > 0 && posId && vendorId) && !submitting;

  const handleSubmit = async () => {
    if (!selected || !canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const batch = await batchService.attachImportedTickets({
        ticketIds: selected.ticketIds.slice(0, qty),
        pointOfSaleId: posId,
        vendorId,
        commissionPercent: commissionPercent || 0,
        totalNominalXOF: total,
      });
      const vendor = vendors.find((v) => v.id === vendorId);
      onAttached(
        `${qty} tickets Mikhmon « ${selected.planName} » remis à ${
          vendor?.fullName || vendor?.businessName || 'ce vendeur'
        } (lot ${batch.batchNumber}). Chaque ticket utilisé comptera dans sa caisse.`
      );
      await loadGroups();
    } catch (err: any) {
      setError(err?.message || 'Le rattachement a échoué.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => (submitting ? null : onClose())}
      title="Tickets Mikhmon à rattacher"
      description="Tickets créés dans Mikhmon, pas encore utilisés : remettez-les à un vendeur pour suivre leurs ventes."
      size="lg"
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Fermer
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit} isLoading={submitting} data-testid="imported-attach-submit">
            {selected ? `Remettre ${qty} tickets` : 'Remettre au vendeur'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
          <label className="flex-1">
            <span className="block text-xs font-semibold text-[#4B505C] mb-1">Routeur</span>
            <select
              value={routerId}
              onChange={(e) => setRouterId(e.target.value)}
              className="w-full h-9 rounded-lg border border-[#E4E7EC] bg-white px-2 text-sm"
            >
              {usableRouters.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <Button variant="outline" size="sm" onClick={handleRefreshComments} isLoading={refreshing} disabled={!routerId}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" />
            Relire les notes Mikhmon
          </Button>
        </div>

        {error && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{error}</p>}
        {info && <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">{info}</p>}

        <div>
          <p className="text-xs font-semibold text-[#4B505C] mb-1.5">1. Choisissez un groupe de tickets</p>
          {loading ? (
            <p className="text-xs text-[#6B7280]">Chargement…</p>
          ) : groups.length === 0 ? (
            <p className="text-xs text-[#6B7280]">
              Aucun ticket Mikhmon libre sur ce routeur (déjà rattachés, utilisés ou pas encore importés).
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-[#F1F2F4] border border-[#E4E7EC] rounded-xl">
              {groups.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  onClick={() => pickGroup(g)}
                  data-testid="imported-group"
                  className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-3 cursor-pointer ${
                    selectedKey === g.key ? 'bg-[#FFF7E6]' : 'hover:bg-[#F7F8FA]'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="font-semibold text-[#0B0B0E]">{g.planName}</span>
                    <span className="block text-[11px] text-[#6B7280] truncate">
                      <Tag className="inline w-3 h-3 mr-1" />
                      {g.label || 'Sans note Mikhmon'} · ex. {g.sampleCodes.join(', ')}
                    </span>
                  </span>
                  <span className="text-right shrink-0">
                    <span className="font-semibold">{g.count} tickets</span>
                    <span className="block text-[11px] text-[#6B7280]">{fmt(g.unitPriceXOF)} l’unité</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {selected && (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-[#4B505C]">2. À qui les remettre ?</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label>
                <span className="block text-xs text-[#4B505C] mb-1">Nombre de tickets (max {selected.count})</span>
                <input
                  type="number"
                  min={1}
                  max={Math.min(selected.count, 1000)}
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  className="w-full h-9 rounded-lg border border-[#E4E7EC] px-2"
                />
              </label>
              <label>
                <span className="block text-xs text-[#4B505C] mb-1">Commission du vendeur (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={commissionPercent}
                  onChange={(e) => setCommissionPercent(Number(e.target.value))}
                  className="w-full h-9 rounded-lg border border-[#E4E7EC] px-2"
                />
              </label>
              <label>
                <span className="block text-xs text-[#4B505C] mb-1">Point de vente</span>
                <select
                  value={posId}
                  onChange={(e) => onPosChange(e.target.value)}
                  className="w-full h-9 rounded-lg border border-[#E4E7EC] bg-white px-2"
                >
                  <option value="">Choisir…</option>
                  {posOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="block text-xs text-[#4B505C] mb-1">Vendeur</span>
                <select
                  value={vendorId}
                  onChange={(e) => setVendorId(e.target.value)}
                  className="w-full h-9 rounded-lg border border-[#E4E7EC] bg-white px-2"
                >
                  <option value="">Choisir…</option>
                  {activeVendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.fullName || v.businessName || v.contactName}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="rounded-xl bg-[#F7F8FA] border border-[#E4E7EC] p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span>
                  {qty} × {fmt(selected.unitPriceXOF)}
                </span>
                <strong>{fmt(total)}</strong>
              </div>
              <div className="flex justify-between text-[#6B7280]">
                <span>Commission du vendeur ({commissionPercent || 0} %)</span>
                <span>− {fmt(commission)}</span>
              </div>
              <p className="text-[11px] text-[#6B7280] pt-1">
                Rien n’est recréé sur le routeur. Chaque ticket utilisé devient une vente de ce vendeur et
                compte dans sa caisse.
              </p>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default ImportedTicketsModal;
