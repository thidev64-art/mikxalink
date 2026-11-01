import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  CommissionIcon,
  RefreshIcon,
  CheckCircle2,
  SearchIcon,
  FinanceIcon,
} from '@/components/icons';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { commissionService, CommissionItem } from '@/services/commissionService';

export function CommissionsPage(): React.JSX.Element {
  const [commissions, setCommissions] = useState<CommissionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCommission, setSelectedCommission] = useState<CommissionItem | null>(null);
  const [isPayoutModalOpen, setIsPayoutModalOpen] = useState(false);
  const [payoutAmount, setPayoutAmount] = useState<number>(0);
  const [payoutPaymentId, setPayoutPaymentId] = useState<string>('');
  const [payoutNotes, setPayoutNotes] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'partially_paid' | 'paid_out'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fetchCommissions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await commissionService.listCommissions();
      setCommissions(data);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors du chargement des commissions' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCommissions();
  }, [fetchCommissions]);

  const openPayoutModal = (c: CommissionItem) => {
    setSelectedCommission(c);
    setPayoutAmount(c.remainingAmountXOF);
    setPayoutPaymentId(`PAY-${Date.now().toString().slice(-6)}`);
    setPayoutNotes(`Règlement partiel/solde lot ${c.batchNumber || c.batchId.slice(-6)}`);
    setIsPayoutModalOpen(true);
  };

  const handlePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCommission || payoutAmount <= 0) return;

    if (!payoutPaymentId.trim()) {
      setFeedback({ type: 'error', message: 'La référence du paiement est requise' });
      return;
    }

    setActionLoading(true);
    try {
      await commissionService.payoutCommission(selectedCommission.id, {
        amountXOF: Number(payoutAmount),
        payoutPaymentId: payoutPaymentId.trim(),
        notes: payoutNotes || undefined,
      });
      setFeedback({ type: 'success', message: `Versement de ${payoutAmount.toLocaleString('fr-FR')} FCFA enregistré avec succès !` });
      setIsPayoutModalOpen(false);
      fetchCommissions();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec du versement de commission' });
    } finally {
      setActionLoading(false);
    }
  };

  const filteredCommissions = useMemo(() => {
    return commissions.filter((c) => {
      const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        searchQuery === '' ||
        (c.batchNumber && c.batchNumber.toLowerCase().includes(q)) ||
        (c.vendorName && c.vendorName.toLowerCase().includes(q)) ||
        c.vendorId.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [commissions, statusFilter, searchQuery]);

  const summary = useMemo(() => {
    const totalDue = commissions.reduce((acc, c) => acc + (c.amountXOF || 0), 0);
    const totalPaid = commissions.reduce((acc, c) => acc + (c.paidAmountXOF || 0), 0);
    const totalRemaining = commissions.reduce((acc, c) => acc + (c.remainingAmountXOF || 0), 0);
    return { totalDue, totalPaid, totalRemaining };
  }, [commissions]);

  return (
    <div className="space-y-6">
      {/* Toast Feedback */}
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
            <CommissionIcon className="w-6 h-6 text-yellow-500" />
            Rétribution & Commissions Vendeurs
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Calcul automatique des commissions sur lots vendus, versements d'acomptes et suivi des soldes.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchCommissions} disabled={loading}>
          <RefreshIcon className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-slate-950 text-white p-4 rounded-xl border border-slate-900 flex items-center justify-between">
          <div>
            <span className="text-xs uppercase text-slate-400 font-semibold">Total Commissions Dues</span>
            <div className="text-xl font-bold text-yellow-400 mt-1 font-mono">
              {summary.totalDue.toLocaleString('fr-FR')} FCFA
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-slate-800 text-yellow-400 flex items-center justify-center">
            <CommissionIcon className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-xs uppercase text-slate-500 font-semibold">Commissions Versées</span>
            <div className="text-xl font-bold text-emerald-700 mt-1 font-mono">
              {summary.totalPaid.toLocaleString('fr-FR')} FCFA
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <FinanceIcon className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-xs uppercase text-slate-500 font-semibold">Reste à Régler</span>
            <div className="text-xl font-bold text-amber-700 mt-1 font-mono">
              {summary.totalRemaining.toLocaleString('fr-FR')} FCFA
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
            <CommissionIcon className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200">
        <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-semibold">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'all'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Toutes ({commissions.length})
          </button>
          <button
            onClick={() => setStatusFilter('pending')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'pending'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            En attente ({commissions.filter((c) => c.status === 'pending').length})
          </button>
          <button
            onClick={() => setStatusFilter('partially_paid')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'partially_paid'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Acompte versé ({commissions.filter((c) => c.status === 'partially_paid').length})
          </button>
          <button
            onClick={() => setStatusFilter('paid_out')}
            className={`px-3 py-1.5 rounded-lg transition-all ${
              statusFilter === 'paid_out'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Soldées ({commissions.filter((c) => c.status === 'paid_out').length})
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher lot, vendeur..."
            className="pl-9 text-xs h-9"
          />
        </div>
      </div>

      {/* Table */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Lot Référencé</th>
                <th className="px-4 py-3">Vendeur</th>
                <th className="px-4 py-3">Commission Due</th>
                <th className="px-4 py-3">Déjà Versé</th>
                <th className="px-4 py-3">Reste à Verser</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement des commissions...
                  </td>
                </tr>
              ) : filteredCommissions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <CommissionIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucune commission trouvée.
                  </td>
                </tr>
              ) : (
                filteredCommissions.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {c.batchNumber || c.batchId}
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      {c.vendorName || c.vendorId}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900 font-mono">
                      {c.amountXOF.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="px-4 py-3 font-semibold text-emerald-700 font-mono">
                      {c.paidAmountXOF.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="px-4 py-3 font-semibold text-amber-700 font-mono">
                      {c.remainingAmountXOF.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={c.status === 'paid_out' ? 'success' : c.status === 'partially_paid' ? 'warning' : 'outline'}>
                        {c.status === 'paid_out' ? 'Soldée' : c.status === 'partially_paid' ? 'Acompte versé' : 'En attente'}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {c.remainingAmountXOF > 0 ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openPayoutModal(c)}
                          className="text-xs h-8 text-emerald-700 hover:bg-emerald-50 border-emerald-300"
                        >
                          Verser
                        </Button>
                      ) : (
                        <span className="text-xs text-emerald-600 font-semibold flex items-center justify-end gap-1">
                          <CheckCircle2 className="w-4 h-4" />
                          Intégralement payée
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modal Versement Commission */}
      <Modal
        isOpen={isPayoutModalOpen}
        onClose={() => setIsPayoutModalOpen(false)}
        title="Règlement de Commission Vendeur"
        description="Enregistrez un versement (acompte ou solde intégral) au profit du vendeur."
      >
        <form onSubmit={handlePayout} className="space-y-4 pt-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Montant à verser en FCFA *
            </label>
            <Input
              type="number"
              min="100"
              max={selectedCommission?.remainingAmountXOF}
              value={payoutAmount}
              onChange={(e) => setPayoutAmount(Number(e.target.value))}
              required
            />
            {selectedCommission && (
              <span className="text-[11px] text-slate-400 mt-1 block">
                Solde maximum éligible : {selectedCommission.remainingAmountXOF.toLocaleString('fr-FR')} FCFA
              </span>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Référence du Paiement / Transaction *
            </label>
            <Input
              value={payoutPaymentId}
              onChange={(e) => setPayoutPaymentId(e.target.value)}
              placeholder="Ex: PAY-100234, MTN-MOMO-882"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Notes / Commentaire (Optionnel)
            </label>
            <Input
              value={payoutNotes}
              onChange={(e) => setPayoutNotes(e.target.value)}
              placeholder="Ex: Virement bancaire / Cash remis en main propre"
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsPayoutModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
              {actionLoading ? 'Paiement...' : 'Confirmer le versement'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default CommissionsPage;
