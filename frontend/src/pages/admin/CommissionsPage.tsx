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
import { vendorService, WithdrawalItem } from '@/services/vendorService';

const withdrawalStatusMap: Record<
  string,
  { label: string; variant: 'default' | 'success' | 'warning' | 'error' | 'outline' }
> = {
  pending: { label: 'En attente', variant: 'warning' },
  approved: { label: 'Approuvé (À régler)', variant: 'default' },
  paid: { label: 'Payé', variant: 'success' },
  rejected: { label: 'Rejeté', variant: 'error' },
};

const operatorLabels: Record<string, string> = {
  mtn_momo: 'MTN MoMo',
  moov_money: 'Moov Money',
  celtiis_cash: 'Celtiis Cash',
  wave: 'Wave',
  other: 'Autre',
};

export function CommissionsPage(): React.JSX.Element {
  const [pageTab, setPageTab] = useState<'commissions' | 'withdrawals'>('withdrawals');

  // État Commissions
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

  // État Retraits
  const [withdrawals, setWithdrawals] = useState<WithdrawalItem[]>([]);
  const [withdrawalStatusFilter, setWithdrawalStatusFilter] = useState<string>('all');
  const [selectedWithdrawal, setSelectedWithdrawal] = useState<WithdrawalItem | null>(null);
  const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [isConfirmPayoutModalOpen, setIsConfirmPayoutModalOpen] = useState(false);
  const [confirmTransactionReference, setConfirmTransactionReference] = useState('');
  const [confirmNotes, setConfirmNotes] = useState('');

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [commissionsData, withdrawalsData] = await Promise.all([
        commissionService.listCommissions().catch(() => []),
        vendorService.listAdminWithdrawals().catch(() => []),
      ]);
      setCommissions(commissionsData);
      setWithdrawals(withdrawalsData);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Erreur lors du chargement des commissions et retraits' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Actions Commissions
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
        amountXOF: payoutAmount,
        payoutPaymentId: payoutPaymentId.trim(),
        notes: payoutNotes.trim() || undefined,
      });

      setFeedback({ type: 'success', message: 'Règlement de commission enregistré avec succès !' });
      setIsPayoutModalOpen(false);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec du versement de la commission' });
    } finally {
      setActionLoading(false);
    }
  };

  // Actions Retraits
  const handleApproveWithdrawal = async (w: WithdrawalItem) => {
    setActionLoading(true);
    try {
      await vendorService.approveWithdrawal(w.id, 'Approuvé par administrateur');
      setFeedback({ type: 'success', message: `Retrait ${w.amountXOF.toLocaleString('fr-FR')} FCFA approuvé avec succès.` });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || "Échec de l'approbation du retrait" });
    } finally {
      setActionLoading(false);
    }
  };

  const handleRejectWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWithdrawal || !rejectionReason.trim()) return;

    setActionLoading(true);
    try {
      await vendorService.rejectWithdrawal(selectedWithdrawal.id, rejectionReason.trim());
      setFeedback({ type: 'success', message: 'Demande de retrait rejetée.' });
      setIsRejectModalOpen(false);
      setRejectionReason('');
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec du rejet du retrait' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWithdrawal || !confirmTransactionReference.trim()) return;

    setActionLoading(true);
    try {
      await vendorService.confirmWithdrawalPayout(selectedWithdrawal.id, {
        transactionReference: confirmTransactionReference.trim(),
        notes: confirmNotes.trim() || undefined,
      });
      setFeedback({ type: 'success', message: 'Règlement Mobile Money confirmé avec succès !' });
      setIsConfirmPayoutModalOpen(false);
      setConfirmTransactionReference('');
      setConfirmNotes('');
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Échec de la confirmation du règlement' });
    } finally {
      setActionLoading(false);
    }
  };

  // Filtres
  const filteredCommissions = useMemo(() => {
    return commissions.filter((c) => {
      const matchStatus =
        statusFilter === 'all'
          ? true
          : statusFilter === 'paid_out'
          ? c.status === 'paid_out' || c.remainingAmountXOF === 0
          : statusFilter === 'partially_paid'
          ? c.status === 'partially_paid'
          : c.status === 'pending' || c.paidAmountXOF === 0;

      const q = searchQuery.toLowerCase();
      const matchQuery =
        !q ||
        (c.batchNumber && c.batchNumber.toLowerCase().includes(q)) ||
        (c.vendorName && c.vendorName.toLowerCase().includes(q)) ||
        c.batchId.toLowerCase().includes(q) ||
        c.vendorId.toLowerCase().includes(q);

      return matchStatus && matchQuery;
    });
  }, [commissions, statusFilter, searchQuery]);

  const filteredWithdrawals = useMemo(() => {
    return withdrawals.filter((w) => {
      const matchStatus = withdrawalStatusFilter === 'all' || w.status === withdrawalStatusFilter;
      const q = searchQuery.toLowerCase();
      const matchQuery =
        !q ||
        (w.vendorName && w.vendorName.toLowerCase().includes(q)) ||
        w.beneficiaryPhone.toLowerCase().includes(q) ||
        w.beneficiaryName.toLowerCase().includes(q) ||
        (w.transactionReference && w.transactionReference.toLowerCase().includes(q));

      return matchStatus && matchQuery;
    });
  }, [withdrawals, withdrawalStatusFilter, searchQuery]);

  // Totaux
  const totalRemainingToPay = useMemo(
    () => commissions.reduce((sum, c) => sum + (c.remainingAmountXOF || 0), 0),
    [commissions]
  );
  const totalPaidOut = useMemo(
    () => commissions.reduce((sum, c) => sum + (c.paidAmountXOF || 0), 0),
    [commissions]
  );
  const pendingWithdrawalsCount = useMemo(
    () => withdrawals.filter((w) => w.status === 'pending').length,
    [withdrawals]
  );

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Toast Feedback */}
      {feedback && (
        <div
          className={`flex items-center justify-between p-4 rounded-xl text-sm font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-red-50 text-red-800 border border-red-200'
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
            Commissions & Retraits Vendeurs
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Supervision des rémunérations, validation des demandes de retraits Mobile Money et suivi des soldes.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchData}
          disabled={loading}
          className="text-xs self-start sm:self-auto"
        >
          <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4 bg-white border border-slate-200 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <CommissionIcon className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-semibold uppercase text-slate-500">Demandes en attente</span>
            <div className="text-xl font-black text-slate-900 mt-0.5">
              {pendingWithdrawalsCount} <span className="text-xs text-slate-400 font-normal">à traiter</span>
            </div>
          </div>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-semibold uppercase text-slate-500">Total Versé aux Vendeurs</span>
            <div className="text-xl font-black text-slate-900 mt-0.5">
              {totalPaidOut.toLocaleString('fr-FR')} FCFA
            </div>
          </div>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-yellow-50 text-yellow-600 flex items-center justify-center shrink-0">
            <FinanceIcon className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-semibold uppercase text-slate-500">Commissions Restantes Dues</span>
            <div className="text-xl font-black text-slate-900 mt-0.5">
              {totalRemainingToPay.toLocaleString('fr-FR')} FCFA
            </div>
          </div>
        </Card>
      </div>

      {/* Onglets Principaux : Retraits vs Commissions par Lot */}
      <div className="flex gap-2 border-b border-slate-200">
        <button
          onClick={() => setPageTab('withdrawals')}
          className={`pb-3 px-4 text-xs font-bold transition-all border-b-2 flex items-center gap-2 ${
            pageTab === 'withdrawals'
              ? 'border-yellow-500 text-yellow-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <span>Demandes de Retraits Vendeurs</span>
          {pendingWithdrawalsCount > 0 && (
            <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-500 text-white font-bold">
              {pendingWithdrawalsCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setPageTab('commissions')}
          className={`pb-3 px-4 text-xs font-bold transition-all border-b-2 ${
            pageTab === 'commissions'
              ? 'border-yellow-500 text-yellow-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Commissions par Lot & Règlements ({commissions.length})
        </button>
      </div>

      {/* VUE 1 : DEMANDES DE RETRAITS VENDEURS */}
      {pageTab === 'withdrawals' ? (
        <div className="space-y-4">
          {/* Filtres Retraits */}
          <div className="flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center">
            <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-xl text-xs">
              {[
                { id: 'all', label: 'Toutes' },
                { id: 'pending', label: 'En Attente' },
                { id: 'approved', label: 'Approuvées' },
                { id: 'paid', label: 'Payées' },
                { id: 'rejected', label: 'Rejetées' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setWithdrawalStatusFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${
                    withdrawalStatusFilter === tab.id
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher vendeur, tél..."
                className="pl-9 text-xs h-9"
              />
            </div>
          </div>

          {/* Table Retraits */}
          <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 uppercase font-semibold border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Vendeur</th>
                    <th className="px-4 py-3">Montant</th>
                    <th className="px-4 py-3">Opérateur & Tél</th>
                    <th className="px-4 py-3">Bénéficiaire</th>
                    <th className="px-4 py-3">Statut</th>
                    <th className="px-4 py-3">Réf. Transaction</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="text-center py-10 text-slate-400">
                        <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                        Chargement des retraits...
                      </td>
                    </tr>
                  ) : filteredWithdrawals.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="text-center py-10 text-slate-400">
                        Aucune demande de retrait trouvée.
                      </td>
                    </tr>
                  ) : (
                    filteredWithdrawals.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3 text-slate-600 font-medium">
                          {new Date(w.createdAt).toLocaleDateString('fr-FR', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {w.vendorName || w.vendorId}
                        </td>
                        <td className="px-4 py-3 font-black text-slate-900">
                          {w.amountXOF.toLocaleString('fr-FR')} FCFA
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-semibold text-slate-800">
                            {operatorLabels[w.operator] || w.operator}
                          </span>
                          <span className="text-[11px] text-slate-500 font-mono block">
                            {w.beneficiaryPhone}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{w.beneficiaryName}</td>
                        <td className="px-4 py-3">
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
                        <td className="px-4 py-3 font-mono">
                          {w.transactionReference ? (
                            <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                              {w.transactionReference}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Non renseignée</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {w.status === 'pending' && (
                              <>
                                <Button
                                  size="sm"
                                  onClick={() => handleApproveWithdrawal(w)}
                                  disabled={actionLoading}
                                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] py-1 px-2 h-7"
                                >
                                  Approuver
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setSelectedWithdrawal(w);
                                    setIsRejectModalOpen(true);
                                  }}
                                  disabled={actionLoading}
                                  className="text-rose-600 border-rose-300 hover:bg-rose-50 text-[11px] py-1 px-2 h-7"
                                >
                                  Rejeter
                                </Button>
                              </>
                            )}

                            {(w.status === 'approved' || w.status === 'pending') && (
                              <Button
                                size="sm"
                                onClick={() => {
                                  setSelectedWithdrawal(w);
                                  setConfirmTransactionReference(`MOMO-${Date.now().toString().slice(-6)}`);
                                  setIsConfirmPayoutModalOpen(true);
                                }}
                                disabled={actionLoading}
                                className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-[11px] py-1 px-2 h-7"
                              >
                                Confirmer Paiement
                              </Button>
                            )}

                            {w.status === 'paid' && (
                              <span className="text-emerald-600 font-semibold text-[11px] flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Réglé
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
        </div>
      ) : (
        /* VUE 2 : COMMISSIONS PAR LOT */
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center">
            <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-xl text-xs">
              <button
                onClick={() => setStatusFilter('all')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  statusFilter === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Toutes ({commissions.length})
              </button>
              <button
                onClick={() => setStatusFilter('pending')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  statusFilter === 'pending' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                En attente ({commissions.filter((c) => c.status === 'pending' || c.paidAmountXOF === 0).length})
              </button>
              <button
                onClick={() => setStatusFilter('partially_paid')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  statusFilter === 'partially_paid' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Acompte versé ({commissions.filter((c) => c.status === 'partially_paid').length})
              </button>
              <button
                onClick={() => setStatusFilter('paid_out')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  statusFilter === 'paid_out' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Soldées ({commissions.filter((c) => c.status === 'paid_out' || c.remainingAmountXOF === 0).length})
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

          <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 uppercase font-semibold text-slate-500 border-b border-slate-200">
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
                              className="text-xs h-7 text-emerald-700 hover:bg-emerald-50 border-emerald-300"
                            >
                              Verser
                            </Button>
                          ) : (
                            <span className="text-xs text-emerald-600 font-semibold flex items-center justify-end gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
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
        </div>
      )}

      {/* Modal Règlement Commission par lot */}
      <Modal
        isOpen={isPayoutModalOpen}
        onClose={() => setIsPayoutModalOpen(false)}
        title="Règlement de Commission Vendeur"
        description="Enregistrez un versement (acompte ou solde intégral) au profit du vendeur."
      >
        <form onSubmit={handlePayout} className="space-y-4 pt-2 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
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
            <label className="block font-semibold text-slate-700 mb-1">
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
            <label className="block font-semibold text-slate-700 mb-1">
              Notes / Commentaire (Optionnel)
            </label>
            <Input
              value={payoutNotes}
              onChange={(e) => setPayoutNotes(e.target.value)}
              placeholder="Ex: Virement bancaire / Cash remis en main propre"
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsPayoutModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" size="sm" disabled={actionLoading} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
              {actionLoading ? 'Paiement...' : 'Confirmer le versement'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Rejet de Retrait */}
      <Modal
        isOpen={isRejectModalOpen}
        onClose={() => setIsRejectModalOpen(false)}
        title="Rejeter la Demande de Retrait"
      >
        <form onSubmit={handleRejectWithdrawal} className="space-y-4 pt-2 text-xs">
          <p className="text-slate-600">
            Veuillez indiquer le motif du rejet pour informer le vendeur. Le montant demandé sera immédiatement réintégré à son solde disponible.
          </p>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Motif du rejet *</label>
            <Input
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Ex: Numéro Mobile Money erroné / Incohérence d'identité"
              required
            />
          </div>
          <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsRejectModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" size="sm" disabled={actionLoading || !rejectionReason.trim()} className="bg-rose-600 hover:bg-rose-700 text-white font-bold">
              {actionLoading ? 'Traitement...' : 'Confirmer le Rejet'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal Confirmation Paiement Mobile Money */}
      <Modal
        isOpen={isConfirmPayoutModalOpen}
        onClose={() => setIsConfirmPayoutModalOpen(false)}
        title="Confirmer le Règlement Mobile Money"
      >
        <form onSubmit={handleConfirmPayout} className="space-y-4 pt-2 text-xs">
          {selectedWithdrawal && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="flex justify-between font-bold text-slate-900">
                <span>Montant à régler :</span>
                <span className="text-emerald-600 text-sm">
                  {selectedWithdrawal.amountXOF.toLocaleString('fr-FR')} FCFA
                </span>
              </div>
              <div className="text-[11px] text-slate-600">
                Opérateur : <span className="font-semibold">{operatorLabels[selectedWithdrawal.operator] || selectedWithdrawal.operator}</span>
              </div>
              <div className="text-[11px] text-slate-600">
                Bénéficiaire : <span className="font-semibold">{selectedWithdrawal.beneficiaryName} ({selectedWithdrawal.beneficiaryPhone})</span>
              </div>
            </div>
          )}

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Référence Transaction Mobile Money (SMS / Code Transaction) *
            </label>
            <Input
              value={confirmTransactionReference}
              onChange={(e) => setConfirmTransactionReference(e.target.value)}
              placeholder="Ex: TRX-MTN-99887766, MOOV-2026-X88"
              required
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Note de paiement (optionnel)</label>
            <Input
              value={confirmNotes}
              onChange={(e) => setConfirmNotes(e.target.value)}
              placeholder="Détail ou validation comptable"
            />
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsConfirmPayoutModalOpen(false)}>
              Annuler
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={actionLoading || !confirmTransactionReference.trim()}
              className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold"
            >
              {actionLoading ? 'Validation...' : 'Valider le Règlement'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default CommissionsPage;
