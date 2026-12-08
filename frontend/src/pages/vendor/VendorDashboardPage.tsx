import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Wifi, Layers } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import {
  DashboardIcon,
  TicketIcon,
  CommissionIcon,
  PosIcon,
  RefreshIcon,
  ArrowRightIcon,
  WarningIcon,
} from '@/components/icons';
import { vendorService, VendorDashboardData } from '@/services/vendorService';

export function VendorDashboardPage(): React.JSX.Element {
  const [data, setData] = useState<VendorDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal Demande de Retrait rapide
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

  const fetchData = useCallback(async (forceSync = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await vendorService.getDashboard(forceSync ? { sync: true } : undefined);
      setData(res);
      // Préremplir le formulaire de retrait avec le nom du vendeur
      if (res.vendor) {
        setWithdrawForm((prev) => ({
          ...prev,
          beneficiaryName: prev.beneficiaryName || res.vendor.fullName || '',
          beneficiaryPhone: prev.beneficiaryPhone || res.vendor.phone || '',
        }));
      }
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du chargement de votre espace vendeur');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData(false);
  }, [fetchData]);

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(withdrawForm.amountXOF);
    if (!amount || amount <= 0) {
      setWithdrawFeedback({ type: 'error', message: 'Veuillez saisir un montant valide' });
      return;
    }

    if (data && amount > data.commissionsAvailableXOF) {
      setWithdrawFeedback({
        type: 'error',
        message: `Montant supérieur au solde disponible (${data.commissionsAvailableXOF.toLocaleString('fr-FR')} FCFA)`,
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
        message: 'Votre demande de retrait a été enregistrée avec succès.',
      });
      setTimeout(() => {
        setIsWithdrawModalOpen(false);
        setWithdrawFeedback(null);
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
      {/* En-tête Mobile-First */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
              <DashboardIcon className="w-6 h-6 text-yellow-500" />
              Espace Vendeur
            </h1>
            {data?.vendor?.status && (
              <Badge variant={data.vendor.status === 'active' ? 'success' : 'warning'} size="sm">
                {data.vendor.status === 'active' ? 'Compte Actif' : 'Suspendu'}
              </Badge>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Bienvenue, <span className="font-semibold text-slate-800">{data?.vendor?.fullName || 'Partenaire'}</span> ! Gérez vos ventes de tickets et vos gains Wi-Fi.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => fetchData(true)}
          disabled={loading}
          className="self-start sm:self-auto text-xs"
        >
          <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <WarningIcon className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => fetchData(true)}>
            Réessayer
          </Button>
        </div>
      )}

      {/* 4 RACCOURCIS RAPIDES ADAPTÉS AU COMMERCE QUOTIDIEN (SANS REMISE MANUELLE FORCÉE) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Link
          to="/vendor/tickets"
          className="flex flex-col items-center justify-center p-4 rounded-2xl bg-yellow-400 hover:bg-yellow-500 active:scale-95 transition-all shadow-sm text-slate-950 font-bold text-center group"
        >
          <div className="w-10 h-10 rounded-xl bg-slate-950 text-yellow-400 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
            <TicketIcon className="w-5 h-5" />
          </div>
          <span className="text-sm">Mon Stock Tickets</span>
          <span className="text-[10px] text-slate-800 font-normal">
            {data ? `${data.ticketsAvailableCount} disponibles` : 'Voir mes codes'}
          </span>
        </Link>

        <Link
          to="/vendor/tickets?status=used"
          className="flex flex-col items-center justify-center p-4 rounded-2xl bg-white border border-slate-200 hover:border-yellow-400 hover:shadow-sm active:scale-95 transition-all text-center group"
        >
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mb-2 group-hover:bg-blue-100 transition-colors">
            <Wifi className="w-5 h-5" />
          </div>
          <span className="text-sm font-bold text-slate-900">Tickets Utilisés</span>
          <span className="text-[10px] text-slate-500">
            {data ? `${data.ticketsUsedCount ?? data.ticketsSoldKnownCount} consommé(s)` : 'Suivi MikroTik'}
          </span>
        </Link>

        <Link
          to="/vendor/commissions"
          className="flex flex-col items-center justify-center p-4 rounded-2xl bg-white border border-slate-200 hover:border-yellow-400 hover:shadow-sm active:scale-95 transition-all text-center group"
        >
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
            <CommissionIcon className="w-5 h-5" />
          </div>
          <span className="text-sm font-bold text-slate-900">Mes Commissions</span>
          <span className="text-[10px] text-slate-500">Historique des gains</span>
        </Link>

        <button
          onClick={() => setIsWithdrawModalOpen(true)}
          className="flex flex-col items-center justify-center p-4 rounded-2xl bg-slate-950 hover:bg-slate-900 active:scale-95 transition-all shadow-sm text-white font-bold text-center group"
        >
          <div className="w-10 h-10 rounded-xl bg-yellow-400 text-slate-950 flex items-center justify-center mb-2 group-hover:scale-110 transition-transform">
            <CommissionIcon className="w-5 h-5" />
          </div>
          <span className="text-sm text-yellow-400">Demander un Retrait</span>
          <span className="text-[10px] text-slate-400 font-normal">Mobile Money direct</span>
        </button>
      </div>

      {/* RANGÉE KPI FINANCIERS & COMMERCIAUX */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* CARTE 1 : Solde commissions disponibles */}
        <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-950 to-slate-900 text-white shadow-sm flex flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Solde Commissions Disponibles
            </span>
            <Badge variant="yellow" size="sm">Prêt à retirer</Badge>
          </div>
          <div className="my-4">
            <div className="text-3xl font-black text-yellow-400">
              {loading ? '...' : `${(data?.commissionsAvailableXOF || 0).toLocaleString('fr-FR')} FCFA`}
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Gains débloqués sur les tickets Wi-Fi consommés.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() => setIsWithdrawModalOpen(true)}
            className="w-full bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs"
          >
            Retirer mes commissions
          </Button>
        </div>

        {/* CARTE 2 : En attente & Gains du jour */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Gains du Jour
              </span>
              <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CommissionIcon className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-emerald-600 mt-2">
              {loading ? '...' : `${(data?.todayEarningsXOF || 0).toLocaleString('fr-FR')} FCFA`}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 mt-3 space-y-1.5 text-xs text-slate-600">
            <div className="flex justify-between items-center">
              <span>Retraits en cours :</span>
              <span className="font-semibold text-slate-900">
                {(data?.commissionsPendingXOF || 0).toLocaleString('fr-FR')} FCFA
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span>Total perçu à ce jour :</span>
              <span className="font-semibold text-slate-900">
                {(data?.commissionsPaidXOF || 0).toLocaleString('fr-FR')} FCFA
              </span>
            </div>
          </div>
        </Card>

        {/* CARTE 3 : Stock & Volume Tickets */}
        <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Stock Tickets Wi-Fi
              </span>
              <div className="w-8 h-8 rounded-lg bg-yellow-50 text-yellow-600 flex items-center justify-center">
                <TicketIcon className="w-4 h-4" />
              </div>
            </div>
            <div className="text-2xl font-black text-slate-900 mt-2">
              {loading ? '...' : (data?.ticketsAvailableCount ?? 0).toLocaleString('fr-FR')}
              <span className="text-xs font-normal text-slate-500 ml-1.5">
                disponibles ({(data?.availableStockValueXOF || 0).toLocaleString('fr-FR')} F)
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 mt-3 space-y-1.5 text-xs text-slate-600">
            <div className="flex justify-between items-center">
              <span>Utilisés / Consommés :</span>
              <span className="font-semibold text-emerald-600">
                {(data?.ticketsUsedCount ?? data?.ticketsSoldKnownCount ?? 0).toLocaleString('fr-FR')}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span>Actifs / En ligne :</span>
              <span className="font-semibold text-blue-600">
                {(data?.ticketsActiveCount ?? 0).toLocaleString('fr-FR')}
                {data?.ticketsOnlineNowCount ? ` (${data.ticketsOnlineNowCount} en ligne)` : ''}
              </span>
            </div>
            <div className="flex justify-between items-center text-[11px] text-slate-500">
              <span>Expirés : {data?.ticketsExpiredCount ?? 0}</span>
              <span>Désactivés : {data?.ticketsDisabledCount ?? 0}</span>
            </div>
          </div>
        </Card>
      </div>

      {/* RANGÉE ACTIVITÉS RÉCENTES & RAPPEL POINT DE VENTE */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Historique d'activité récente */}
        <div className="lg:col-span-2">
          <Card className="p-5 bg-white border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Activité Récente</h3>
                <p className="text-xs text-slate-500 mt-0.5">Attributions de stock, tickets utilisés sur MikroTik, commissions et retraits</p>
              </div>
              <Link to="/vendor/tickets" className="text-xs font-semibold text-yellow-600 hover:text-yellow-700 flex items-center gap-1">
                Voir mon stock <ArrowRightIcon className="w-3.5 h-3.5" />
              </Link>
            </div>

            {loading ? (
              <div className="py-8 text-center text-xs text-slate-400">Chargement de l'activité...</div>
            ) : !data?.recentActivities || data.recentActivities.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                Aucune activité enregistrée pour le moment. Vos attributions de stock et utilisations de tickets apparaîtront automatiquement ici.
              </div>
            ) : (
              <div className="space-y-3">
                {data.recentActivities.map((act) => (
                  <div key={act.id} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-100">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                        act.type === 'commission_earned'
                          ? 'bg-emerald-100 text-emerald-700'
                          : act.type === 'batch_assigned'
                            ? 'bg-amber-100 text-amber-800'
                            : act.type === 'ticket_used'
                              ? 'bg-blue-100 text-blue-700'
                              : 'bg-slate-200 text-slate-700'
                      }`}>
                        {act.type === 'batch_assigned' ? (
                          <Layers className="w-4 h-4" />
                        ) : act.type === 'ticket_used' ? (
                          <Wifi className="w-4 h-4" />
                        ) : (
                          <CommissionIcon className="w-4 h-4" />
                        )}
                      </div>
                      <div>
                        <div className="text-xs font-bold text-slate-900">{act.title}</div>
                        <div className="text-[11px] text-slate-500">{act.description}</div>
                      </div>
                    </div>
                    <div className="text-right">
                      {act.amountXOF !== undefined && (
                        <div className={`text-xs font-bold ${
                          act.type === 'commission_earned' ? 'text-emerald-600' : 'text-slate-900'
                        }`}>
                          {act.type === 'commission_earned' ? '+' : ''}{act.amountXOF.toLocaleString('fr-FR')} FCFA
                        </div>
                      )}
                      <div className="text-[10px] text-slate-400">
                        {new Date(act.timestamp).toLocaleDateString('fr-FR', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Mon Point de Vente — Raccourci informatif */}
        <div>
          <Card className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between h-full">
            <div>
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100 mb-3">
                <PosIcon className="w-4 h-4 text-yellow-600" />
                <h3 className="text-sm font-bold text-slate-900">Mon Point de Vente</h3>
              </div>
              <p className="text-xs text-slate-500">
                Consultez l'état de votre kiosque, la zone Wi-Fi couverte et l'historique de vos approvisionnements en tickets.
              </p>
            </div>

            <div className="pt-4 border-t border-slate-100 mt-4">
              <Link to="/vendor/points-of-sale">
                <Button variant="outline" size="sm" className="w-full text-xs font-semibold justify-between">
                  <span>Accéder à mon point de vente</span>
                  <ArrowRightIcon className="w-3.5 h-3.5" />
                </Button>
              </Link>
            </div>
          </Card>
        </div>
      </div>

      {/* MODAL RAPIDE DEMANDE DE RETRAIT */}
      <Modal
        isOpen={isWithdrawModalOpen}
        onClose={() => {
          if (!withdrawLoading) {
            setIsWithdrawModalOpen(false);
            setWithdrawFeedback(null);
          }
        }}
        title="Demander un Retrait Mobile Money"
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

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex justify-between items-center">
            <span className="text-slate-600 font-medium">Solde disponible :</span>
            <span className="font-bold text-emerald-600 text-sm">
              {(data?.commissionsAvailableXOF || 0).toLocaleString('fr-FR')} FCFA
            </span>
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Montant à retirer (FCFA) *</label>
            <Input
              type="number"
              min={100}
              max={data?.commissionsAvailableXOF || 0}
              value={withdrawForm.amountXOF}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, amountXOF: e.target.value })}
              placeholder="Ex: 5000"
              required
            />
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Opérateur Mobile Money *</label>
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
            <label className="block text-slate-700 font-semibold mb-1">Numéro de téléphone bénéficiaire *</label>
            <Input
              type="text"
              value={withdrawForm.beneficiaryPhone}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, beneficiaryPhone: e.target.value })}
              placeholder="+229 97 00 00 00"
              required
            />
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Nom et Prénom du titulaire *</label>
            <Input
              type="text"
              value={withdrawForm.beneficiaryName}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, beneficiaryName: e.target.value })}
              placeholder="Nom complet identique à la carte d'identité"
              required
            />
          </div>

          <div>
            <label className="block text-slate-700 font-semibold mb-1">Note optionnelle</label>
            <Input
              type="text"
              value={withdrawForm.notes}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, notes: e.target.value })}
              placeholder="Précision sur le retrait"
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
              disabled={withdrawLoading || !data || data.commissionsAvailableXOF <= 0}
              className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold"
            >
              {withdrawLoading ? 'Envoi...' : 'Confirmer la demande'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
