import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import {
  CommissionIcon,
  RefreshIcon,
  WarningIcon,
} from '@/components/icons';
import {
  vendorService,
  WithdrawalItem,
  VendorBalanceData,
} from '@/services/vendorService';
import { commissionService, CommissionItem } from '@/services/commissionService';

const withdrawalStatusMap: Record<
  string,
  { label: string; variant: 'default' | 'success' | 'warning' | 'error' | 'outline' }
> = {
  pending: { label: 'En attente', variant: 'warning' },
  approved: { label: 'Approuvé (en cours de transfert)', variant: 'default' },
  paid: { label: 'Payé (Reçu)', variant: 'success' },
  rejected: { label: 'Rejeté', variant: 'error' },
};

const operatorNames: Record<string, string> = {
  mtn_momo: 'MTN Mobile Money',
  moov_money: 'Moov Money',
  celtiis_cash: 'Celtiis Cash',
  wave: 'Wave',
  other: 'Autre',
};

export function VendorCommissionsPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const [balance, setBalance] = useState<VendorBalanceData | null>(null);
  const [withdrawals, setWithdrawals] = useState<WithdrawalItem[]>([]);
  const [commissions, setCommissions] = useState<CommissionItem[]>([]);
  const [activeTab, setActiveTab] = useState<'withdrawals' | 'commissions'>('withdrawals');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal Retrait
  const [isWithdrawModalOpen, setIsWithdrawModalOpen] = useState(false);
  const [withdrawLoading, setWithdrawLoading] = useState(false);
  const [withdrawFeedback, setWithdrawFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [withdrawForm, setWithdrawForm] = useState({
    amountXOF: '',
    operator: 'mtn_momo' as 'mtn_momo' | 'moov_money' | 'celtiis_cash' | 'wave',
    beneficiaryPhone: '',
    beneficiaryName: '',
    notes: '',
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [balanceData, withdrawalsData, commissionsData] = await Promise.all([
        vendorService.getMyBalance().catch(() => null),
        vendorService.listMyWithdrawals().catch(() => []),
        commissionService.listCommissions().catch(() => []),
      ]);

      setBalance(balanceData);
      setWithdrawals(withdrawalsData);
      setCommissions(commissionsData);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement des commissions');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Si l'URL a ?action=withdraw, ouvrir automatiquement le modal
  useEffect(() => {
    if (searchParams.get('action') === 'withdraw') {
      setIsWithdrawModalOpen(true);
    }
  }, [searchParams]);

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(withdrawForm.amountXOF);
    if (!amount || amount <= 0) {
      setWithdrawFeedback({ type: 'error', message: 'Veuillez saisir un montant supérieur à 0' });
      return;
    }

    if (balance && amount > balance.availableToWithdrawXOF) {
      setWithdrawFeedback({
        type: 'error',
        message: `Solde insuffisant. Vous disposez de ${balance.availableToWithdrawXOF.toLocaleString('fr-FR')} FCFA`,
      });
      return;
    }

    setWithdrawLoading(true);
    setWithdrawFeedback(null);
    try {
      await vendorService.requestWithdrawal({
        amountXOF: amount,
        operator: withdrawForm.operator,
        beneficiaryPhone: withdrawForm.beneficiaryPhone,
        beneficiaryName: withdrawForm.beneficiaryName,
        notes: withdrawForm.notes || undefined,
      });

      setWithdrawFeedback({
        type: 'success',
        message: 'Demande de retrait enregistrée avec succès.',
      });

      setTimeout(() => {
        setIsWithdrawModalOpen(false);
        setWithdrawFeedback(null);
        setWithdrawForm((prev) => ({ ...prev, amountXOF: '', notes: '' }));
        fetchData();
      }, 1500);
    } catch (err: any) {
      setWithdrawFeedback({
        type: 'error',
        message: err?.message || 'Échec de la demande de retrait',
      });
    } finally {
      setWithdrawLoading(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <CommissionIcon className="w-6 h-6 text-yellow-500" />
            Mes Commissions & Retraits
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Suivi en direct de vos rémunérations commerciales et demandes de paiement Mobile Money.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchData}
            disabled={loading}
            className="text-xs"
          >
            <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>

          <Button
            size="sm"
            onClick={() => setIsWithdrawModalOpen(true)}
            disabled={!balance || balance.availableToWithdrawXOF <= 0}
            className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs"
          >
            Demander un Retrait
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <WarningIcon className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="sm" variant="outline" onClick={fetchData}>
            Réessayer
          </Button>
        </div>
      )}

      {/* RANGÉE INDICATEURS FINANCIERS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* CARTE 1 : Solde disponible (Grande carte noire) */}
        <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-950 to-slate-900 text-white shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Disponible pour Retrait
            </span>
            <Badge variant="yellow" size="sm">Disponible</Badge>
          </div>
          <div className="my-3">
            <div className="text-2xl sm:text-3xl font-black text-yellow-400">
              {loading ? '...' : `${(balance?.availableToWithdrawXOF || 0).toLocaleString('fr-FR')} FCFA`}
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Gains libres à virer sur votre compte Mobile Money.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() => setIsWithdrawModalOpen(true)}
            disabled={!balance || balance.availableToWithdrawXOF <= 0}
            className="w-full bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs"
          >
            Retirer maintenant
          </Button>
        </div>

        {/* CARTE 2 : En cours de traitement */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Retraits en Cours
            </span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <CommissionIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-amber-600">
              {loading ? '...' : `${(balance?.activeWithdrawalsXOF || 0).toLocaleString('fr-FR')} FCFA`}
            </div>
            <span className="text-[11px] text-slate-400 block mt-1">
              Demandes en attente d'approbation ou de virement
            </span>
          </div>
        </Card>

        {/* CARTE 3 : Total Déjà Perçu */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Total Déjà Perçu
            </span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CommissionIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-slate-900">
              {loading ? '...' : `${(balance?.totalPaidXOF || 0).toLocaleString('fr-FR')} FCFA`}
            </div>
            <span className="text-[11px] text-slate-400 block mt-1">
              Virements Mobile Money confirmés
            </span>
          </div>
        </Card>

        {/* CARTE 4 : Total Cumulé Historique */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Total Commissions Cumulées
            </span>
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <CommissionIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-slate-900">
              {loading ? '...' : `${(balance?.totalEarnedXOF || 0).toLocaleString('fr-FR')} FCFA`}
            </div>
            <span className="text-[11px] text-slate-400 block mt-1">
              Total historique généré par vos ventes
            </span>
          </div>
        </Card>
      </div>

      {/* Onglets : Historique des Retraits vs Détail des Commissions */}
      <div className="flex gap-2 border-b border-slate-200">
        <button
          onClick={() => setActiveTab('withdrawals')}
          className={`pb-3 px-3 text-xs font-bold transition-all border-b-2 ${
            activeTab === 'withdrawals'
              ? 'border-yellow-500 text-yellow-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Demandes de Retraits Mobile Money ({withdrawals.length})
        </button>
        <button
          onClick={() => setActiveTab('commissions')}
          className={`pb-3 px-3 text-xs font-bold transition-all border-b-2 ${
            activeTab === 'commissions'
              ? 'border-yellow-500 text-yellow-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Lignes de Commissions par Lot ({commissions.length})
        </button>
      </div>

      {/* CONTENU ONGLETS */}
      {activeTab === 'withdrawals' ? (
        <Card className="bg-white border border-slate-200 shadow-sm overflow-hidden">
          {loading ? (
            <div className="py-16 text-center text-xs text-slate-400">Chargement des retraits...</div>
          ) : withdrawals.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500">
              <CommissionIcon className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              Aucune demande de retrait effectuée pour le moment.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-100">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Montant</th>
                    <th className="py-3 px-4">Opérateur & Numéro</th>
                    <th className="py-3 px-4">Bénéficiaire</th>
                    <th className="py-3 px-4">Statut</th>
                    <th className="py-3 px-4">Réf. Transaction</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {withdrawals.map((w) => (
                    <tr key={w.id} className="hover:bg-slate-50/50">
                      <td className="py-3 px-4 text-slate-600 font-medium">
                        {new Date(w.createdAt).toLocaleDateString('fr-FR', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-3 px-4 font-black text-slate-900">
                        {w.amountXOF.toLocaleString('fr-FR')} FCFA
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-semibold text-slate-800">
                          {operatorNames[w.operator] || w.operator}
                        </span>
                        <span className="text-[11px] text-slate-500 block font-mono">
                          {w.beneficiaryPhone}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-700">{w.beneficiaryName}</td>
                      <td className="py-3 px-4">
                        <Badge
                          variant={withdrawalStatusMap[w.status]?.variant || 'outline'}
                          size="sm"
                        >
                          {withdrawalStatusMap[w.status]?.label || w.status}
                        </Badge>
                        {w.rejectionReason && (
                          <span className="text-[10px] text-rose-600 block mt-0.5">
                            Motif: {w.rejectionReason}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px]">
                        {w.transactionReference ? (
                          <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                            {w.transactionReference}
                          </span>
                        ) : (
                          <span className="text-slate-400 italic">En attente</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card className="bg-white border border-slate-200 shadow-sm overflow-hidden">
          {loading ? (
            <div className="py-16 text-center text-xs text-slate-400">Chargement des commissions...</div>
          ) : commissions.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500">
              <CommissionIcon className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              Aucune ligne de commission enregistrée.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-100">
                  <tr>
                    <th className="py-3 px-4">Date de Vente</th>
                    <th className="py-3 px-4">Lot Rattaché</th>
                    <th className="py-3 px-4">Montant Commission</th>
                    <th className="py-3 px-4">Déjà Versé</th>
                    <th className="py-3 px-4">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {commissions.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/50">
                      <td className="py-3 px-4 text-slate-600">
                        {new Date(c.createdAt).toLocaleDateString('fr-FR', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-slate-800">
                        {c.batchId}
                      </td>
                      <td className="py-3 px-4 font-bold text-emerald-600">
                        +{c.amountXOF.toLocaleString('fr-FR')} FCFA
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {(c.paidAmountXOF || 0).toLocaleString('fr-FR')} FCFA
                      </td>
                      <td className="py-3 px-4">
                        <Badge
                          variant={c.status === 'paid_out' ? 'success' : 'yellow'}
                          size="sm"
                        >
                          {c.status === 'paid_out' ? 'Soldée' : 'Disponible'}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* MODAL DEMANDER UN RETRAIT */}
      <Modal
        isOpen={isWithdrawModalOpen}
        onClose={() => {
          if (!withdrawLoading) {
            setIsWithdrawModalOpen(false);
            setWithdrawFeedback(null);
          }
        }}
        title="Nouvelle Demande de Retrait Mobile Money"
      >
        <form onSubmit={handleWithdrawSubmit} className="space-y-4 text-xs">
          {withdrawFeedback && (
            <div
              className={`p-3 rounded-xl font-medium ${
                withdrawFeedback.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-red-50 text-red-800 border border-red-200'
              }`}
            >
              {withdrawFeedback.message}
            </div>
          )}

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex justify-between items-center">
            <div>
              <span className="text-slate-500 text-[11px] block">Votre solde disponible :</span>
              <span className="font-extrabold text-emerald-600 text-base">
                {(balance?.availableToWithdrawXOF || 0).toLocaleString('fr-FR')} FCFA
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                if (balance) {
                  setWithdrawForm({ ...withdrawForm, amountXOF: String(balance.availableToWithdrawXOF) });
                }
              }}
              className="text-[11px] text-yellow-600 font-bold hover:underline"
            >
              Tout retirer
            </button>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Montant à retirer (FCFA) *</label>
            <Input
              type="number"
              min={100}
              max={balance?.availableToWithdrawXOF || 0}
              value={withdrawForm.amountXOF}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, amountXOF: e.target.value })}
              placeholder="Ex: 5000"
              required
            />
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Opérateur de Paiement *</label>
            <select
              value={withdrawForm.operator}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, operator: e.target.value as any })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-yellow-400"
              required
            >
              <option value="mtn_momo">MTN Mobile Money (Bénin)</option>
              <option value="moov_money">Moov Money (Bénin)</option>
              <option value="celtiis_cash">Celtiis Cash (Bénin)</option>
              <option value="wave">Wave</option>
            </select>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Numéro Mobile Money du bénéficiaire *</label>
            <Input
              type="text"
              value={withdrawForm.beneficiaryPhone}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, beneficiaryPhone: e.target.value })}
              placeholder="+229 97 00 00 00"
              required
            />
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Nom et Prénom du titulaire du compte *</label>
            <Input
              type="text"
              value={withdrawForm.beneficiaryName}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, beneficiaryName: e.target.value })}
              placeholder="Nom complet tel qu'enregistré chez l'opérateur"
              required
            />
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Note ou commentaire (optionnel)</label>
            <Input
              type="text"
              value={withdrawForm.notes}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, notes: e.target.value })}
              placeholder="Ex: Demande de clôture de semaine"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={withdrawLoading}
              onClick={() => setIsWithdrawModalOpen(false)}
            >
              Annuler
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={withdrawLoading || !balance || balance.availableToWithdrawXOF <= 0}
              className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold"
            >
              {withdrawLoading ? 'Traitement...' : 'Confirmer la Demande'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
