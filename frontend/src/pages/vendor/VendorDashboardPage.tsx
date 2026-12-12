import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Wifi,
  Layers,
  Wallet,
  ArrowUpRight,
  AlertCircle,
  CheckCircle2,
  Ban,
} from 'lucide-react';
import {
  Button,
  Badge,
  Modal,
  Input,
  ErrorState,
  EmptyState,
  RefreshButton,
} from '@/components/ui';
import {
  TicketIcon,
  CommissionIcon,
  PosIcon,
  ArrowRightIcon,
} from '@/components/icons';
import { vendorService, VendorDashboardData } from '@/services/vendorService';
import { VendorCashBanner } from '@/components/vendor/VendorCashBanner';

export function VendorDashboardPage(): React.JSX.Element {
  const [data, setData] = useState<VendorDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isWithdrawModalOpen, setIsWithdrawModalOpen] = useState(false);
  const [withdrawLoading, setWithdrawLoading] = useState(false);
  const [withdrawFeedback, setWithdrawFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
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
        fetchData(false);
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

  const availableCount = data?.ticketsAvailableCount ?? 0;
  const usedCount = data?.ticketsUsedCount ?? data?.ticketsSoldKnownCount ?? 0;
  const totalCount = data?.ticketsTotalCount ?? availableCount + usedCount;
  const expiredCount = data?.ticketsExpiredCount ?? 0;
  const disabledCount = data?.ticketsDisabledCount ?? 0;
  const stockUsedPct =
    totalCount > 0 ? Math.min(100, Math.round((usedCount / totalCount) * 100)) : 0;

  return (
    <div className="space-y-4">
      {/* En-tête Salutation Finexy */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 pt-1">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-display text-[26px] sm:text-[32px] font-semibold tracking-[-0.03em] text-[#171717] leading-tight">
              Bonjour, {data?.vendor?.fullName || 'Partenaire'}
            </h1>
            {data?.vendor?.status && (
              <Badge dot variant={data.vendor.status === 'active' ? 'success' : 'warning'} size="sm">
                {data.vendor.status === 'active' ? 'Actif' : 'Suspendu'}
              </Badge>
            )}
          </div>
          <p className="text-[13px] text-[#6B7280] mt-1">
            Suivez votre stock de tickets, les connexions MikroTik détectées et vos commissions validées.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <RefreshButton
            compact
            onClick={() => fetchData(true)}
            loading={loading}
            aria-label="Actualiser et synchroniser"
            title="Actualiser et synchroniser"
          />
          <Link to="/vendor/tickets">
            <Button variant="black" size="md" pill leftIcon={TicketIcon}>
              Mon Stock Tickets
            </Button>
          </Link>
        </div>
      </div>

      <VendorCashBanner />

      {error && (
        <ErrorState
          title="Impossible de charger votre espace vendeur"
          message={error}
          onRetry={() => fetchData(false)}
        />
      )}

      {/* ================================================================= */}
      {/* RANGÉE 1 — FINEXY BENTO : Carte Portefeuille + Grille KPI 2×2     */}
      {/* ================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Carte Portefeuille Vendeur (Finexy Balance + Wallet) */}
        <section className="lg:col-span-5 bento-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[#6B7280]">
                Solde commissions retirable
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F6F8] border border-[#E8EAED] px-2.5 py-1 text-[11px] font-semibold text-[#171717]">
                <Wallet className="w-3 h-3 text-[#F07824]" />
                Mobile Money
              </span>
            </div>

            <div className="mt-1.5 font-display text-[30px] sm:text-[34px] font-bold tracking-[-0.035em] text-[#171717] tabular-nums leading-tight">
              {loading ? (
                <span className="inline-block h-9 w-44 rounded-lg bg-[#ECEEF2] animate-pulse" />
              ) : (
                <>
                  {(data?.commissionsAvailableXOF || 0).toLocaleString('fr-FR')}{' '}
                  <span className="text-[15px] font-semibold text-[#6B7280]">FCFA</span>
                </>
              )}
            </div>
            <p className="mt-1.5 text-[12px] text-[#6B7280]">
              Commissions validées après réconciliation financière de vos lots.
            </p>

            {/* Dual Pill Actions Finexy */}
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setIsWithdrawModalOpen(true)}
                className="flex h-[42px] items-center justify-center gap-2 rounded-full bg-[#171717] hover:bg-[#2A2A2A] text-white text-[13px] font-semibold transition-colors cursor-pointer"
              >
                <Wallet className="w-3.5 h-3.5" />
                <span>Retirer</span>
              </button>
              <Link
                to="/vendor/tickets?status=used"
                className="flex h-[42px] items-center justify-center gap-2 rounded-full bg-[#F4F5F7] hover:bg-[#E8EAED] text-[#171717] text-[13px] font-semibold transition-colors"
              >
                <Wifi className="w-3.5 h-3.5 text-[#F07824]" />
                <span>Tickets utilisés</span>
              </Link>
            </div>
          </div>

          {/* Plateau interne gris doux : 3 Mini-Indicateurs Financiers */}
          <div className="rounded-[16px] bg-[#F5F6F8] p-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-[12px] bg-white border border-[#ECEEF2] p-2.5">
                <span className="text-[10.5px] text-[#6B7280] block">Aujourd&apos;hui</span>
                <span className="mt-1.5 block font-display text-[13px] font-bold text-[#16A34A] tabular-nums truncate">
                  +{(data?.todayEarningsXOF || 0).toLocaleString('fr-FR')} F
                </span>
              </div>
              <div className="rounded-[12px] bg-white border border-[#ECEEF2] p-2.5">
                <span className="text-[10.5px] text-[#6B7280] block">En cours</span>
                <span className="mt-1.5 block font-display text-[13px] font-bold text-[#171717] tabular-nums truncate">
                  {(data?.commissionsPendingXOF || 0).toLocaleString('fr-FR')} F
                </span>
              </div>
              <div className="rounded-[12px] bg-white border border-[#ECEEF2] p-2.5">
                <span className="text-[10.5px] text-[#6B7280] block">Total perçu</span>
                <span className="mt-1.5 block font-display text-[13px] font-bold text-[#F07824] tabular-nums truncate">
                  {(data?.commissionsPaidXOF || 0).toLocaleString('fr-FR')} F
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Cadre Blanc Externe + Grille KPI 2×2 Finexy (1 Orange Héro + 3 Gris Doux) */}
        <section className="lg:col-span-7 bento-card p-3.5">
          <div className="grid grid-cols-2 gap-3 h-full">
            <Link
              to="/vendor/tickets?status=available"
              className="hero-orange-card p-4 flex flex-col justify-between min-h-[146px] transition-transform hover:-translate-y-0.5"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[12.5px] font-medium text-white/95">
                  Tickets disponibles
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/20 text-white">
                  <TicketIcon className="h-4 w-4" />
                </span>
              </div>
              <div>
                <div className="font-display text-[26px] font-bold text-white tabular-nums leading-tight">
                  {loading ? '...' : availableCount.toLocaleString('fr-FR')}
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[10.5px] text-white/90">
                  <span className="rounded-full bg-white/20 px-2 py-0.5 font-semibold tabular-nums">
                    {(data?.availableStockValueXOF || 0).toLocaleString('fr-FR')} F
                  </span>
                  <span className="truncate opacity-85">en stock</span>
                </div>
              </div>
            </Link>

            <Link
              to="/vendor/tickets?status=used"
              className="bento-inner hover:bg-[#ECEEF2] transition-colors p-4 flex flex-col justify-between min-h-[146px]"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[#52525B]">Tickets utilisés</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white border border-[#E8EAED] text-[#171717]">
                  <Wifi className="h-4 w-4" />
                </span>
              </div>
              <div>
                <div className="font-display text-[26px] font-bold text-[#171717] tabular-nums leading-tight">
                  {loading ? '...' : usedCount.toLocaleString('fr-FR')}
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[10.5px]">
                  <span className="rounded-full bg-[#ECFDF3] px-2 py-0.5 font-semibold text-[#15803D]">
                    {data?.ticketsOnlineNowCount
                      ? `${data.ticketsOnlineNowCount} en ligne`
                      : `${data?.ticketsActiveCount ?? 0} actif(s)`}
                  </span>
                  <span className="text-[#6B7280] truncate">MikroTik</span>
                </div>
              </div>
            </Link>

            <Link
              to="/vendor/tickets?status=expired"
              className="bento-inner hover:bg-[#ECEEF2] transition-colors p-4 flex flex-col justify-between min-h-[146px]"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[#52525B]">Expirés / Épuisés</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white border border-[#E8EAED] text-[#171717]">
                  <CheckCircle2 className="h-4 w-4" />
                </span>
              </div>
              <div>
                <div className="font-display text-[26px] font-bold text-[#171717] tabular-nums leading-tight">
                  {loading ? '...' : expiredCount.toLocaleString('fr-FR')}
                </div>
                <div className="mt-2 text-[11px] text-[#6B7280]">Forfaits arrivés à terme</div>
              </div>
            </Link>

            <Link
              to="/vendor/tickets?status=disabled"
              className="bento-inner hover:bg-[#ECEEF2] transition-colors p-4 flex flex-col justify-between min-h-[146px]"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[#52525B]">Désactivés</span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white border border-[#E8EAED] text-[#171717]">
                  <Ban className="h-4 w-4" />
                </span>
              </div>
              <div>
                <div className="font-display text-[26px] font-bold text-[#171717] tabular-nums leading-tight">
                  {loading ? '...' : disabledCount.toLocaleString('fr-FR')}
                </div>
                <div className="mt-2 text-[11px] text-[#6B7280]">Tickets révoqués</div>
              </div>
            </Link>
          </div>
        </section>
      </div>

      {/* ================================================================= */}
      {/* RANGÉE 2 : Écoulement & Accès Rapides (4 cols) + Activité (8 cols)*/}
      {/* ================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 flex flex-col gap-4">
          {/* Barre de progression hachurée Finexy */}
          <section className="bento-card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-[14.5px] font-semibold text-[#171717]">
                Écoulement de mon stock
              </h2>
              <span className="text-[12px] font-bold text-[#F07824] tabular-nums">
                {stockUsedPct}%
              </span>
            </div>
            <div className="mt-3.5 h-3.5 w-full rounded-full bg-hatched-gray overflow-hidden">
              <div
                className="h-full rounded-full bg-[#F07824] transition-all duration-500"
                style={{ width: `${Math.max(stockUsedPct, stockUsedPct > 0 ? 4 : 0)}%` }}
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between text-[12px] tabular-nums">
              <span className="text-[#6B7280]">
                <strong className="font-semibold text-[#171717]">
                  {usedCount.toLocaleString('fr-FR')}
                </strong>{' '}
                utilisés sur
              </span>
              <span className="font-semibold text-[#171717]">
                {totalCount.toLocaleString('fr-FR')} tickets
              </span>
            </div>
          </section>

          {/* Raccourcis */}
          <section className="bento-card p-5 space-y-2.5 flex-1">
            <h2 className="font-display text-[14.5px] font-semibold text-[#171717] mb-1">
              Accès rapides
            </h2>
            {[
              {
                to: '/vendor/points-of-sale',
                icon: PosIcon,
                title: 'Mon Point de Vente',
                sub: 'Kiosque, zone Wi-Fi & lots',
                tone: 'bg-[#FFF4EB] text-[#F07824]',
              },
              {
                to: '/vendor/commissions',
                icon: CommissionIcon,
                title: 'Mes Commissions',
                sub: 'Gains validés & retraits',
                tone: 'bg-[#ECFDF3] text-[#15803D]',
              },
              {
                to: '/vendor/discrepancies',
                icon: AlertCircle,
                title: 'Déclarer un Écart',
                sub: 'Signaler une anomalie de lot',
                tone: 'bg-[#FFF9E8] text-[#8A5B00]',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className="group flex items-center justify-between p-3 rounded-[16px] bg-[#F5F6F8] hover:bg-[#ECEEF2] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.tone}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[13px] font-semibold text-[#171717]">
                        {item.title}
                      </span>
                      <span className="block text-[11px] text-[#6B7280] truncate">{item.sub}</span>
                    </div>
                  </div>
                  <ArrowRightIcon className="w-4 h-4 text-[#9CA3AF] group-hover:text-[#171717] shrink-0" />
                </Link>
              );
            })}
          </section>
        </div>

        {/* Activité Récente */}
        <section className="lg:col-span-8 bento-card p-5 flex flex-col">
          <div className="flex items-center justify-between pb-4 border-b border-[#F1F2F4] mb-3">
            <div>
              <h2 className="font-display text-[16px] font-semibold text-[#171717]">
                Activités récentes
              </h2>
              <p className="text-[12px] text-[#6B7280] mt-0.5">
                Attributions de lots, premières utilisations sur MikroTik, commissions et retraits
              </p>
            </div>
            <Link
              to="/vendor/tickets"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#F07824] hover:text-[#DC6514]"
            >
              Voir mon stock <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {loading ? (
            <div className="py-12 text-center text-xs text-[#9CA3AF]">
              Chargement de votre historique d&apos;activité...
            </div>
          ) : !data?.recentActivities || data.recentActivities.length === 0 ? (
            <EmptyState
              title="Aucune activité enregistrée"
              description="Vos attributions de lots et premières utilisations de tickets sur MikroTik apparaîtront automatiquement ici."
              icon={Layers}
            />
          ) : (
            <div className="divide-y divide-[#F1F2F4]">
              {data.recentActivities.map((act) => (
                <div
                  key={act.id}
                  className="py-3.5 flex items-center justify-between gap-3 hover:bg-[#FAFAFB] px-2 -mx-2 rounded-xl transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        act.type === 'commission_earned'
                          ? 'bg-[#ECFDF3] text-[#15803D]'
                          : act.type === 'batch_assigned'
                            ? 'bg-[#FFF4EB] text-[#F07824]'
                            : act.type === 'ticket_used'
                              ? 'bg-[#FFF9E8] text-[#8A5B00]'
                              : 'bg-[#F5F6F8] text-[#171717]'
                      }`}
                    >
                      {act.type === 'batch_assigned' ? (
                        <Layers className="w-4 h-4" />
                      ) : act.type === 'ticket_used' ? (
                        <Wifi className="w-4 h-4" />
                      ) : (
                        <CommissionIcon className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-[#171717] truncate">
                        {act.title}
                      </div>
                      <div className="text-[11.5px] text-[#6B7280] line-clamp-1">
                        {act.description}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {act.amountXOF !== undefined && (
                      <div
                        className={`font-display text-[13px] font-bold tabular-nums ${
                          act.type === 'commission_earned' ? 'text-[#15803D]' : 'text-[#171717]'
                        }`}
                      >
                        {act.type === 'commission_earned' ? '+' : ''}
                        {act.amountXOF.toLocaleString('fr-FR')} F
                      </div>
                    )}
                    <div className="text-[10.5px] text-[#9CA3AF] tabular-nums">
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
        </section>
      </div>

      {/* MODAL DEMANDE DE RETRAIT MOBILE MONEY */}
      <Modal
        isOpen={isWithdrawModalOpen}
        onClose={() => {
          if (!withdrawLoading) {
            setIsWithdrawModalOpen(false);
            setWithdrawFeedback(null);
          }
        }}
        title="Demander un Retrait Mobile Money"
        description="Transférez vos commissions validées directement vers votre compte Mobile Money."
      >
        <form onSubmit={handleWithdrawSubmit} className="space-y-4 text-xs">
          {withdrawFeedback && (
            <div
              className={`p-3.5 rounded-2xl font-semibold ${
                withdrawFeedback.type === 'success'
                  ? 'bg-[#ECFDF3] text-[#15803D] border border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border border-rose-200'
              }`}
            >
              {withdrawFeedback.message}
            </div>
          )}

          <div className="p-4 rounded-2xl bg-[#FFF4EB] border border-[#FBC9A2] flex justify-between items-center">
            <span className="text-[#171717] font-semibold">Solde retirable</span>
            <span className="font-display font-bold text-[#F07824] text-base tabular-nums">
              {(data?.commissionsAvailableXOF || 0).toLocaleString('fr-FR')} FCFA
            </span>
          </div>

          <Input
            label="Montant à retirer (FCFA)"
            type="number"
            min={100}
            max={data?.commissionsAvailableXOF || 0}
            value={withdrawForm.amountXOF}
            onChange={(e) => setWithdrawForm({ ...withdrawForm, amountXOF: e.target.value })}
            placeholder="Ex: 5000"
            required
          />

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[#171717]">
              Opérateur Mobile Money <span className="text-[#F07824]">*</span>
            </label>
            <select
              value={withdrawForm.operator}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, operator: e.target.value as any })}
              className="w-full px-3.5 py-2.5 border border-[#E8EAED] rounded-xl text-sm bg-white text-[#171717] focus:outline-none focus:border-[#171717]"
              required
            >
              <option value="mtn_momo">MTN Mobile Money (Bénin)</option>
              <option value="moov_money">Moov Money (Bénin)</option>
              <option value="celtiis_cash">Celtiis Cash (Bénin)</option>
              <option value="wave">Wave</option>
            </select>
          </div>

          <Input
            label="Numéro de téléphone bénéficiaire"
            type="text"
            value={withdrawForm.beneficiaryPhone}
            onChange={(e) => setWithdrawForm({ ...withdrawForm, beneficiaryPhone: e.target.value })}
            placeholder="+229 97 00 00 00"
            required
          />

          <Input
            label="Nom et Prénom du titulaire"
            type="text"
            value={withdrawForm.beneficiaryName}
            onChange={(e) => setWithdrawForm({ ...withdrawForm, beneficiaryName: e.target.value })}
            placeholder="Nom complet identique à la pièce d'identité"
            required
          />

          <Input
            label="Note optionnelle"
            type="text"
            value={withdrawForm.notes}
            onChange={(e) => setWithdrawForm({ ...withdrawForm, notes: e.target.value })}
            placeholder="Précision sur le retrait"
          />

          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              pill
              disabled={withdrawLoading}
              onClick={() => setIsWithdrawModalOpen(false)}
            >
              Annuler
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              pill
              loading={withdrawLoading}
              disabled={withdrawLoading || !data || data.commissionsAvailableXOF <= 0}
            >
              Confirmer la demande
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
