import React, { useState, useEffect, useCallback } from 'react';
import {
  CommissionIcon,
  RefreshIcon,
  CheckCircle2,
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
  const [payoutNotes, setPayoutNotes] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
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

  const handlePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCommission || payoutAmount <= 0) return;

    setActionLoading(true);
    try {
      await commissionService.payoutCommission(selectedCommission.id, {
        amountXOF: Number(payoutAmount),
        notes: payoutNotes || undefined,
      });
      setFeedback({ type: 'success', message: `Versement de ${payoutAmount} FCFA enregistré avec succès !` });
      setIsPayoutModalOpen(false);
      fetchCommissions();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec du versement de commission' });
    } finally {
      setActionLoading(false);
    }
  };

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
              ) : commissions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    <CommissionIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucune commission enregistrée.
                  </td>
                </tr>
              ) : (
                commissions.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {c.batchNumber || c.batchId}
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      {c.vendorName || c.vendorId}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {c.amountXOF.toLocaleString()} FCFA
                    </td>
                    <td className="px-4 py-3 font-semibold text-emerald-700">
                      {c.paidAmountXOF.toLocaleString()} FCFA
                    </td>
                    <td className="px-4 py-3 font-semibold text-amber-700">
                      {c.remainingAmountXOF.toLocaleString()} FCFA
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
                          onClick={() => {
                            setSelectedCommission(c);
                            setPayoutAmount(c.remainingAmountXOF);
                            setIsPayoutModalOpen(true);
                          }}
                          className="text-xs h-8 text-emerald-700 hover:bg-emerald-50"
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
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Notes / Réf. Versement
            </label>
            <Input
              value={payoutNotes}
              onChange={(e) => setPayoutNotes(e.target.value)}
              placeholder="Ex: Paiement Mobile Money du 31/10"
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsPayoutModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading}>
              {actionLoading ? 'Paiement...' : 'Confirmer le versement'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
export default CommissionsPage;
