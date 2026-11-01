import React, { useState, useEffect, useCallback } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { CommissionIcon, RefreshIcon } from '@/components/icons';
import { commissionService, CommissionItem } from '@/services/commissionService';

export function VendorCommissionsPage(): React.JSX.Element {
  const [commissions, setCommissions] = useState<CommissionItem[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchCommissions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await commissionService.listCommissions();
      setCommissions(data);
    } catch {
      setCommissions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCommissions();
  }, [fetchCommissions]);

  const totalEarned = commissions.reduce((sum, c) => sum + (c.amountXOF || 0), 0);
  const totalPaid = commissions.reduce((sum, c) => sum + (c.paidAmountXOF || 0), 0);
  const totalRemaining = commissions.reduce((sum, c) => sum + (c.remainingAmountXOF || 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <CommissionIcon className="w-5 h-5 sm:w-6 sm:h-6 text-yellow-500" />
            Mes Commissions de Vente
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Historique de vos rémunérations par carnet de tickets et versements effectués par l'administrateur.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchCommissions}
          disabled={loading}
          className="text-xs self-start sm:self-auto"
        >
          <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <span className="text-[11px] font-semibold uppercase text-slate-500 block">
            Commissions Validées
          </span>
          <span className="text-xl sm:text-2xl font-black text-slate-900 block mt-1">
            {loading ? '...' : `${totalEarned.toLocaleString('fr-FR')} FCFA`}
          </span>
          <span className="text-[11px] text-slate-400 mt-1 block">Rémunération totale cumulée</span>
        </Card>

        <Card className="p-4 bg-yellow-50/60 border border-yellow-200 shadow-sm">
          <span className="text-[11px] font-semibold uppercase text-yellow-800 block">
            Solde en Attente de Versement
          </span>
          <span className="text-xl sm:text-2xl font-black text-yellow-700 block mt-1">
            {loading ? '...' : `${totalRemaining.toLocaleString('fr-FR')} FCFA`}
          </span>
          <span className="text-[11px] text-yellow-600 mt-1 block">Montant qui vous est dû</span>
        </Card>

        <Card className="p-4 bg-emerald-50/60 border border-emerald-200 shadow-sm">
          <span className="text-[11px] font-semibold uppercase text-emerald-800 block">
            Total Déjà Reçu
          </span>
          <span className="text-xl sm:text-2xl font-black text-emerald-700 block mt-1">
            {loading ? '...' : `${totalPaid.toLocaleString('fr-FR')} FCFA`}
          </span>
          <span className="text-[11px] text-emerald-600 mt-1 block">Versements encaissés</span>
        </Card>
      </div>

      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 uppercase font-semibold text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Réf. Lot</th>
                <th className="px-4 py-3">Règle Appliquée</th>
                <th className="px-4 py-3">Montant Dû</th>
                <th className="px-4 py-3">Déjà Payé</th>
                <th className="px-4 py-3">Reste à Percevoir</th>
                <th className="px-4 py-3">Statut</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 font-sans text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement de vos commissions...
                  </td>
                </tr>
              ) : commissions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-10 font-sans text-slate-400">
                    <CommissionIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucune commission enregistrée pour le moment.
                  </td>
                </tr>
              ) : (
                commissions.map((comm) => (
                  <tr key={comm.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3 font-bold text-slate-900">
                      {comm.batchNumber || comm.batchId.slice(-8)}
                    </td>
                    <td className="px-4 py-3 font-sans text-slate-700">
                      {comm.ruleType === 'percentage'
                        ? `${comm.ruleValue}% sur les ventes`
                        : `${comm.ruleValue} FCFA / ticket`}
                    </td>
                    <td className="px-4 py-3 font-bold text-slate-900">
                      {comm.amountXOF.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="px-4 py-3 text-emerald-600">
                      {comm.paidAmountXOF.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="px-4 py-3 text-yellow-700 font-bold">
                      {comm.remainingAmountXOF.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="px-4 py-3 font-sans">
                      <Badge
                        variant={
                          comm.status === 'paid_out'
                            ? 'success'
                            : comm.status === 'partially_paid'
                            ? 'warning'
                            : 'default'
                        }
                      >
                        {comm.status === 'paid_out'
                          ? 'Intégralement payée'
                          : comm.status === 'partially_paid'
                          ? 'Acompte versé'
                          : 'En attente'}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
export default VendorCommissionsPage;

