import React, { useState, useEffect, useCallback } from 'react';
import { Info } from 'lucide-react';
import {
  FinanceIcon,
  RefreshIcon,
  CheckCircle2,
  CheckIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { batchService, TicketBatchItem } from '@/services/batchService';

/** Statuts d'un lot, en clair. */
const BATCH_STATUS_LABELS: Record<string, string> = {
  draft: 'Brouillon',
  generated: 'Créé, pas encore remis',
  assigned: 'Chez le vendeur',
  in_reconciliation: 'Versements en cours',
  closed: 'Clôturé',
  settled: 'Commission payée',
  cancelled: 'Supprimé',
};

export function AccountingPage(): React.JSX.Element {
  const [batches, setBatches] = useState<TicketBatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedBatch, setSelectedBatch] = useState<TicketBatchItem | null>(null);

  // Modals
  const [isCollectModalOpen, setIsCollectModalOpen] = useState(false);
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [isReconcileModalOpen, setIsReconcileModalOpen] = useState(false);

  const [collectForm, setCollectForm] = useState({ amount: 0, reference: '', method: 'Espèces', notes: '' });
  const [returnForm, setReturnForm] = useState({ returnReason: 'Invendus en fin de période', returnAllUnsold: true });
  const [reconcileForm, setReconcileForm] = useState({ approvedDiscrepancyAmountXOF: 0, discrepancyReason: '', notes: '' });

  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fetchBatches = useCallback(async () => {
    setLoading(true);
    try {
      const data = await batchService.listBatches();
      // Les lots supprimés (créés par erreur) n'ont aucune opération comptable
      setBatches((data || []).filter((b) => b.status !== 'cancelled'));
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors du chargement des comptes de lots' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBatches();
  }, [fetchBatches]);

  // Handle Encaissement
  const handleRecordCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBatch || collectForm.amount <= 0 || !collectForm.reference) return;

    setActionLoading(true);
    try {
      await batchService.recordCollection(selectedBatch.id, {
        collectedAmountXOF: Number(collectForm.amount),
        paymentReference: collectForm.reference,
        paymentMethod: collectForm.method,
        notes: collectForm.notes || undefined,
      });
      setFeedback({ type: 'success', message: `Encaissement de ${collectForm.amount} FCFA enregistré avec succès !` });
      setIsCollectModalOpen(false);
      fetchBatches();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de l\'encaissement' });
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Retours
  const handleReturnTickets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBatch) return;

    setActionLoading(true);
    try {
      const ticketsRes = await batchService.listBatchTickets(selectedBatch.id, { limit: 200 });
      const availableTicketIds = (ticketsRes.items || []).filter((t) => t.status === 'available').map((t) => t.id);
      if (availableTicketIds.length === 0) {
        setFeedback({ type: 'error', message: 'Aucun ticket disponible à retourner sur ce lot' });
        setActionLoading(false);
        return;
      }
      const res = await batchService.returnUnsoldTickets(selectedBatch.id, {
        ticketIds: availableTicketIds,
        returnedCount: availableTicketIds.length,
        reason: returnForm.returnReason || 'Retour invendus',
      });
      setFeedback({ type: 'success', message: `${res.returnedCount} tickets invendus retournés et désactivés` });
      setIsReturnModalOpen(false);
      fetchBatches();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec du retour de tickets' });
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Réconciliation & Clôture
  const handleReconcile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBatch) return;

    setActionLoading(true);
    try {
      await batchService.reconcileAndClose(selectedBatch.id, {
        approvedDiscrepancyAmountXOF: Number(reconcileForm.approvedDiscrepancyAmountXOF),
        discrepancyReason: reconcileForm.discrepancyReason || undefined,
        notes: reconcileForm.notes || undefined,
      });
      setFeedback({ type: 'success', message: `Lot ${selectedBatch.batchNumber} réconcilié et clôturé avec succès !` });
      setIsReconcileModalOpen(false);
      fetchBatches();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de la réconciliation' });
    } finally {
      setActionLoading(false);
    }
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
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-[#E8EAED]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#171717] flex items-center gap-2">
            <FinanceIcon className="w-6 h-6 text-[#F07824]" />
            Comptabilité des Lots &amp; Réconciliation
          </h1>
          <p className="text-sm text-[#6B7280] mt-1">
            Enregistrement des versements physiques, retours d&apos;invendus et clôture des balances financières.
          </p>
        </div>
        <RefreshButton onClick={fetchBatches} loading={loading} className="self-start sm:self-auto" />
      </div>

      {/* Batches Accounting Table */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Lot</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">Valeur Nominale</th>
                <th className="px-4 py-3">Encaissé</th>
                <th className="px-4 py-3">Reste Dû</th>
                <th className="px-4 py-3 text-right">Actions Comptables</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-brand-cobalt" />
                    Chargement des balances de lots...
                  </td>
                </tr>
              ) : batches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 text-slate-400">
                    <FinanceIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun lot disponible pour les opérations comptables.
                  </td>
                </tr>
              ) : (
                batches.map((batch) => (
                  <tr key={batch.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{batch.batchNumber}</div>
                      <div className="text-xs text-slate-500">{batch.pointOfSaleName || batch.pointOfSaleId}</div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={
                          batch.status === 'closed' || batch.status === 'settled'
                            ? 'success'
                            : batch.status === 'in_reconciliation'
                            ? 'warning'
                            : 'default'
                        }
                      >
                        {BATCH_STATUS_LABELS[batch.status] || batch.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-800">
                      {(batch.totalNominalValueXOF || (batch.unitPriceXOF || 0) * (batch.quantity || 0)).toLocaleString()} FCFA
                    </td>
                    <td className="px-4 py-3 font-semibold text-emerald-700">
                      {(batch.collectedAmountXOF || 0).toLocaleString()} FCFA
                    </td>
                    <td className="px-4 py-3 font-semibold text-amber-700">
                      {(batch.dueAmountXOF || 0).toLocaleString()} FCFA
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {(batch.status === 'draft' || batch.status === 'generated') && (
                          <span className="text-xs text-slate-500" data-testid="batch-not-assigned">
                            Pas encore remis à un vendeur
                          </span>
                        )}
                        {(batch.status === 'assigned' || batch.status === 'in_reconciliation') && (
                          <>
                            {(batch.dueAmountXOF || 0) > 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedBatch(batch);
                                setCollectForm({ amount: batch.dueAmountXOF || 5000, reference: `REC-${Date.now().toString().slice(-6)}`, method: 'Espèces', notes: '' });
                                setIsCollectModalOpen(true);
                              }}
                              className="text-xs py-1 h-8 text-emerald-700 hover:bg-emerald-50"
                            >
                              Encaisser
                            </Button>
                            )}

                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedBatch(batch);
                                setIsReturnModalOpen(true);
                              }}
                              className="text-xs py-1 h-8 text-slate-700 hover:bg-slate-100"
                            >
                              Retours
                            </Button>

                            <Button
                              size="sm"
                              variant={(batch.dueAmountXOF || 0) === 0 ? 'primary' : 'outline'}
                              onClick={() => {
                                setSelectedBatch(batch);
                                setReconcileForm({ approvedDiscrepancyAmountXOF: 0, discrepancyReason: '', notes: '' });
                                setIsReconcileModalOpen(true);
                              }}
                              className="text-xs py-1 h-8"
                            >
                              <CheckIcon className="w-3.5 h-3.5 mr-1" />
                              Clôturer
                            </Button>
                          </>
                        )}
                        {(batch.status === 'closed' || batch.status === 'settled') && (
                          <span className="text-xs text-emerald-600 font-semibold flex items-center justify-end gap-1">
                            <CheckCircle2 className="w-4 h-4" />
                            Réconcilié
                          </span>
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

      {/* Modal Encaissement */}
      <Modal
        isOpen={isCollectModalOpen}
        onClose={() => setIsCollectModalOpen(false)}
        title={`Encaisser Versement — Lot ${selectedBatch?.batchNumber || ''}`}
        description="Enregistrez un versement physique (espèces, virement ou mobile money) de la part du vendeur."
      >
        <form onSubmit={handleRecordCollection} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Montant Reçu en FCFA *
            </label>
            <Input
              type="number"
              min="100"
              value={collectForm.amount}
              onChange={(e) => setCollectForm({ ...collectForm, amount: Number(e.target.value) })}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Référence / Reçu de Paiement *
            </label>
            <Input
              value={collectForm.reference}
              onChange={(e) => setCollectForm({ ...collectForm, reference: e.target.value })}
              placeholder="Ex: QUITTANCE-1024, REC-984..."
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Mode de Règlement
            </label>
            <select
              value={collectForm.method}
              onChange={(e) => setCollectForm({ ...collectForm, method: e.target.value })}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
            >
              <option value="Espèces">Espèces (Main propre)</option>
              <option value="Mobile Money">Mobile Money (MTN / Moov / Wave)</option>
              <option value="Virement Bancaire">Virement Bancaire</option>
            </select>
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsCollectModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Validation...' : 'Valider l\'encaissement'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Retours */}
      <Modal
        isOpen={isReturnModalOpen}
        onClose={() => setIsReturnModalOpen(false)}
        title={`Retour d'Invendus — Lot ${selectedBatch?.batchNumber || ''}`}
        description="Marquez les tickets physiques non vendus pour désactivation formelle et recalcul de la créance."
      >
        <form onSubmit={handleReturnTickets} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Motif de retour des invendus *
            </label>
            <Input
              value={returnForm.returnReason}
              onChange={(e) => setReturnForm({ ...returnForm, returnReason: e.target.value })}
              required
            />
          </div>

          <div className="flex items-start gap-2.5 text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200">
            <Info className="w-4 h-4 text-[#E86A1C] shrink-0 mt-0.5" />
            <p>
              Tous les tickets non encore activés sur ce lot seront marqués comme <strong>disabled</strong> et déduits de la somme restante due.
            </p>
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsReturnModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Traitement...' : 'Confirmer le retour'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Réconciliation */}
      <Modal
        isOpen={isReconcileModalOpen}
        onClose={() => setIsReconcileModalOpen(false)}
        title={`Clôturer et Réconcilier le Lot ${selectedBatch?.batchNumber || ''}`}
        description="Arrêt définitif des comptes du lot. Les commissions dues seront figées et validées."
      >
        <form onSubmit={handleReconcile} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Écart / Litige approuvé (FCFA)
            </label>
            <Input
              type="number"
              min="0"
              value={reconcileForm.approvedDiscrepancyAmountXOF}
              onChange={(e) => setReconcileForm({ ...reconcileForm, approvedDiscrepancyAmountXOF: Number(e.target.value) })}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Observations / PV de Réconciliation
            </label>
            <Input
              value={reconcileForm.notes}
              onChange={(e) => setReconcileForm({ ...reconcileForm, notes: e.target.value })}
              placeholder="Ex: Clôture mensuelle validée sans anomalie"
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsReconcileModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Clôture en cours...' : 'Acter la clôture commerciale'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default AccountingPage;
