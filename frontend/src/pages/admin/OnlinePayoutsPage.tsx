import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Banknote, Phone, ShieldCheck, Trash2, RefreshCw, AlertTriangle, Plus } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { useAuthUser } from '@/hooks/useAuthUser';
import {
  onlinePayoutService,
  estimatePayoutFee,
  OnlinePayout,
  OnlinePayoutBeneficiary,
  OnlinePayoutMode,
  OnlinePayoutStatus,
  OnlinePayoutSummary,
  PAYOUT_MODE_LABELS,
} from '@/services/onlinePayoutService';

const fcfa = (n: number | null | undefined): string => `${(n ?? 0).toLocaleString('fr-FR')} FCFA`;

const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const newKey = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `payout_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`
    : `payout_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

const STATUS_META: Record<OnlinePayoutStatus, { label: string; variant: 'success' | 'warning' | 'error' | 'info' }> = {
  submitting: { label: 'Envoi…', variant: 'info' },
  pending: { label: 'En cours', variant: 'info' },
  unknown: { label: 'À vérifier', variant: 'warning' },
  success: { label: 'Effectué', variant: 'success' },
  failed: { label: 'Échoué', variant: 'error' },
};

export function OnlinePayoutsPage(): React.JSX.Element {
  const { role } = useAuthUser();
  const isSuperAdmin = role === 'super_admin';

  const [summary, setSummary] = useState<OnlinePayoutSummary | null>(null);
  const [payouts, setPayouts] = useState<OnlinePayout[]>([]);
  const [beneficiaries, setBeneficiaries] = useState<OnlinePayoutBeneficiary[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Retrait
  const [beneficiaryId, setBeneficiaryId] = useState('');
  const [amount, setAmount] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [payoutKey, setPayoutKey] = useState(newKey);
  const [submitting, setSubmitting] = useState(false);

  // Numéro autorisé
  const [addOpen, setAddOpen] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newMode, setNewMode] = useState<OnlinePayoutMode>('t-money-togo');
  const [savingBeneficiary, setSavingBeneficiary] = useState(false);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [s, p, b] = await Promise.all([
        onlinePayoutService.getSummary(),
        onlinePayoutService.listPayouts(),
        onlinePayoutService.listBeneficiaries(),
      ]);
      setSummary(s);
      setPayouts(p);
      setBeneficiaries(b);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Impossible de charger les retraits.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const activeBeneficiaries = useMemo(() => beneficiaries.filter((b) => b.active), [beneficiaries]);
  const selected = activeBeneficiaries.find((b) => b.id === beneficiaryId) || null;
  const amountXOF = Math.floor(Number(amount) || 0);
  const feeXOF = estimatePayoutFee(amountXOF, summary?.feePercent ?? 2.5);
  const debitedXOF = amountXOF + feeXOF;
  const remainingToday = summary ? Math.max(0, summary.dailyLimitXOF - summary.withdrawnTodayXOF) : 0;
  const amountError =
    amount === ''
      ? null
      : amountXOF < 200
        ? 'Minimum 200 FCFA'
        : summary && debitedXOF > summary.availableXOF
          ? `Disponible insuffisant (il faut ${fcfa(debitedXOF)} avec les frais)`
          : summary && amountXOF > remainingToday
            ? `Limite du jour : encore ${fcfa(remainingToday)} aujourd'hui`
            : null;
  const canSubmit = Boolean(summary?.configured && selected && amountXOF >= 200 && !amountError);

  /** Montant maximal retirable : disponible moins les frais, dans la limite du jour. */
  const maxAmount = useMemo(() => {
    if (!summary) return 0;
    const pct = summary.feePercent;
    let max = Math.floor(summary.availableXOF / (1 + pct / 100));
    while (max > 0 && max + estimatePayoutFee(max, pct) > summary.availableXOF) max -= 1;
    return Math.max(0, Math.min(max, remainingToday));
  }, [summary, remainingToday]);

  const handleSubmitPayout = async () => {
    if (!selected) return;
    setSubmitting(true);
    try {
      const result = await onlinePayoutService.requestPayout({
        beneficiaryId: selected.id,
        amountXOF,
        idempotencyKey: payoutKey,
      });
      setConfirmOpen(false);
      setAmount('');
      setPayoutKey(newKey());
      setFeedback(
        result.status === 'failed'
          ? { type: 'error', message: `Retrait refusé par MoneyFusion : ${result.providerMessage || 'raison inconnue'}` }
          : result.status === 'unknown'
            ? {
                type: 'error',
                message:
                  'MoneyFusion n’a pas répondu. Vérifiez sur votre tableau de bord MoneyFusion avant de recommencer.',
              }
            : { type: 'success', message: `Retrait de ${fcfa(result.amountXOF)} envoyé vers ${result.phoneNumber}.` }
      );
      await fetchAll();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Le retrait n’a pas pu être demandé.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddBeneficiary = async () => {
    setSavingBeneficiary(true);
    try {
      await onlinePayoutService.addBeneficiary({ label: newLabel, phoneNumber: newPhone, withdrawMode: newMode });
      setAddOpen(false);
      setNewLabel('');
      setNewPhone('');
      setFeedback({ type: 'success', message: 'Numéro autorisé.' });
      await fetchAll();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Numéro non enregistré.' });
    } finally {
      setSavingBeneficiary(false);
    }
  };

  const handleDisable = async (b: OnlinePayoutBeneficiary) => {
    if (!window.confirm(`Ne plus autoriser les retraits vers ${b.label} (${b.phoneNumber}) ?`)) return;
    try {
      await onlinePayoutService.disableBeneficiary(b.id);
      await fetchAll();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Action impossible.' });
    }
  };

  const handleRefresh = async (p: OnlinePayout) => {
    try {
      await onlinePayoutService.refreshPayout(p.id);
      await fetchAll();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Vérification impossible.' });
    }
  };

  const handleResolve = async (p: OnlinePayout, outcome: 'success' | 'failed') => {
    const text =
      outcome === 'success'
        ? `Confirmer que ${fcfa(p.amountXOF)} sont bien arrivés sur ${p.phoneNumber} (vu sur MoneyFusion) ?`
        : `Confirmer que ce retrait n’a PAS été fait sur MoneyFusion ? Le montant redeviendra disponible.`;
    if (!window.confirm(text)) return;
    try {
      await onlinePayoutService.resolvePayout(p.id, outcome);
      await fetchAll();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Action impossible.' });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-surface-border">
        <div>
          <h1 className="font-display text-2xl font-bold text-ink-primary flex items-center gap-2">
            <Banknote className="w-6 h-6 text-[#F07824]" />
            Retraits en ligne
          </h1>
          <p className="text-sm text-ink-muted mt-1">
            Envoyez l’argent des ventes en ligne de votre compte MoneyFusion vers un numéro Mobile Money autorisé.
          </p>
        </div>
        <RefreshButton onClick={fetchAll} loading={loading} className="self-start" />
      </div>

      {summary && !summary.configured && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <span>
            La clé de retrait MoneyFusion n’est pas encore installée sur le serveur : les retraits sont désactivés.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="hero-cobalt-card p-5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Disponible</span>
          <div className="text-2xl font-black text-[#FFC247] mt-1" data-testid="payout-available">
            {fcfa(summary?.availableXOF)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">Net reçu des ventes en ligne, moins les retraits</div>
        </div>
        <Card className="p-4">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Reçu en ligne (net)</span>
          <div className="text-2xl font-black text-emerald-700 mt-1">{fcfa(summary?.totalReceivedXOF)}</div>
          <div className="text-[11px] text-slate-500 mt-1">
            Déjà retiré ou en cours : {fcfa(summary?.reservedXOF)}
          </div>
        </Card>
        <Card className="p-4">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Aujourd’hui</span>
          <div className="text-2xl font-black text-slate-900 mt-1">{fcfa(summary?.withdrawnTodayXOF)}</div>
          <div className="text-[11px] text-slate-500 mt-1">
            Limite du jour : {fcfa(summary?.dailyLimitXOF)} • frais de retrait {summary?.feePercent ?? 2.5} %
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Nouveau retrait */}
        <Card className="p-5 space-y-4">
          <h2 className="font-bold text-ink-primary">Nouveau retrait</h2>
          {activeBeneficiaries.length === 0 ? (
            <p className="text-xs text-ink-muted">
              Aucun numéro autorisé.{' '}
              {isSuperAdmin
                ? 'Ajoutez d’abord un numéro à droite.'
                : 'Demandez au super admin d’autoriser un numéro.'}
            </p>
          ) : (
            <>
              <label className="block text-xs font-semibold text-ink-secondary">
                Envoyer vers
                <select
                  className="mt-1 w-full rounded-xl border border-surface-border bg-white px-3 py-2.5 text-sm"
                  value={beneficiaryId}
                  onChange={(e) => setBeneficiaryId(e.target.value)}
                  data-testid="payout-beneficiary"
                >
                  <option value="">Choisir un numéro autorisé…</option>
                  {activeBeneficiaries.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label} — {b.phoneNumber} ({PAYOUT_MODE_LABELS[b.withdrawMode]})
                    </option>
                  ))}
                </select>
              </label>
              <Input
                id="payout-amount"
                label="Montant à recevoir (FCFA)"
                type="number"
                inputMode="numeric"
                min={200}
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
                error={amountError || undefined}
                helperText={maxAmount > 0 ? `Maximum possible : ${fcfa(maxAmount)}` : undefined}
                data-testid="payout-amount"
              />
              {maxAmount > 0 && (
                <button
                  type="button"
                  className="text-xs font-semibold text-brand-cobalt underline cursor-pointer"
                  onClick={() => setAmount(String(maxAmount))}
                >
                  Tout retirer ({fcfa(maxAmount)})
                </button>
              )}
              {amountXOF >= 200 && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span>Reçu sur le numéro</span>
                    <span>{fcfa(amountXOF)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Frais de retrait estimés ({summary?.feePercent ?? 2.5} %)</span>
                    <span>{fcfa(feeXOF)}</span>
                  </div>
                  <div className="flex justify-between font-bold pt-1 border-t border-slate-200">
                    <span>Pris sur le disponible</span>
                    <span>{fcfa(debitedXOF)}</span>
                  </div>
                </div>
              )}
              <Button
                variant="primary"
                className="w-full rounded-full font-bold"
                disabled={!canSubmit}
                onClick={() => setConfirmOpen(true)}
                data-testid="payout-submit"
              >
                Retirer {amountXOF >= 200 ? fcfa(amountXOF) : ''}
              </Button>
            </>
          )}
        </Card>

        {/* Numéros autorisés */}
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold text-ink-primary flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Numéros autorisés
            </h2>
            {isSuperAdmin && (
              <Button size="sm" variant="outline" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={() => setAddOpen(true)}>
                Ajouter
              </Button>
            )}
          </div>
          <p className="text-[11px] text-ink-muted">
            L’argent ne peut partir que vers ces numéros. Seul le super admin peut les ajouter ou les retirer.
          </p>
          <div className="space-y-1.5">
            {activeBeneficiaries.map((b) => (
              <div
                key={b.id}
                className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-amber-600" />
                  <strong>{b.label}</strong>
                  <span className="font-mono">{b.phoneNumber}</span>
                  <Badge size="sm" variant="default">
                    {PAYOUT_MODE_LABELS[b.withdrawMode]}
                  </Badge>
                </span>
                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => handleDisable(b)}
                    className="text-rose-600 cursor-pointer"
                    aria-label={`Retirer ${b.label}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
            {activeBeneficiaries.length === 0 && <p className="text-xs text-slate-400">Aucun numéro.</p>}
          </div>
        </Card>
      </div>

      {/* Historique */}
      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-surface-border font-bold text-ink-primary">Historique des retraits</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider">
              <tr>
                <th className="px-4 py-2.5 text-left">Retrait</th>
                <th className="px-4 py-2.5 text-left">Vers</th>
                <th className="px-4 py-2.5 text-right">Montant</th>
                <th className="px-4 py-2.5 text-left">Statut</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payouts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    Aucun retrait pour le moment.
                  </td>
                </tr>
              ) : (
                payouts.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5">
                      <div className="font-mono font-bold">{p.payoutReference}</div>
                      <div className="text-slate-500">
                        {formatDateTime(p.createdAt)} • {p.requestedByEmail || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold">{p.beneficiaryLabel}</div>
                      <div className="text-slate-500 font-mono">
                        {p.phoneNumber} • {PAYOUT_MODE_LABELS[p.withdrawMode]}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="font-extrabold">{fcfa(p.amountXOF)}</div>
                      <div className="text-slate-500">+ {fcfa(p.estimatedFeeXOF)} frais</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge size="sm" variant={STATUS_META[p.status].variant}>
                        {STATUS_META[p.status].label}
                      </Badge>
                      {p.providerMessage && p.status !== 'success' && (
                        <div className="text-[11px] text-slate-500 mt-0.5 max-w-[220px]">{p.providerMessage}</div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      {p.status === 'pending' && (
                        <Button size="sm" variant="outline" leftIcon={<RefreshCw className="w-3 h-3" />} onClick={() => handleRefresh(p)}>
                          Vérifier
                        </Button>
                      )}
                      {(p.status === 'unknown' || p.status === 'submitting') && isSuperAdmin && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => handleResolve(p, 'success')}>
                            Reçu
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => handleResolve(p, 'failed')}>
                            Pas fait
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Confirmation du retrait */}
      <Modal
        isOpen={confirmOpen}
        onClose={() => (submitting ? null : setConfirmOpen(false))}
        title="Confirmer le retrait"
        footer={
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={submitting}>
              Annuler
            </Button>
            <Button variant="primary" onClick={handleSubmitPayout} isLoading={submitting} data-testid="payout-confirm">
              Envoyer {fcfa(amountXOF)}
            </Button>
          </div>
        }
      >
        {selected && (
          <div className="text-sm space-y-2">
            <p>
              Envoyer <strong>{fcfa(amountXOF)}</strong> sur <strong>{selected.phoneNumber}</strong> (
              {PAYOUT_MODE_LABELS[selected.withdrawMode]}, {selected.label}) ?
            </p>
            <p className="text-xs text-ink-muted">
              Frais de retrait estimés : {fcfa(feeXOF)}. Un retrait envoyé ne peut pas être annulé.
            </p>
          </div>
        )}
      </Modal>

      {/* Ajout d'un numéro autorisé */}
      <Modal
        isOpen={addOpen}
        onClose={() => setAddOpen(false)}
        title="Autoriser un numéro de retrait"
        footer={
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              Annuler
            </Button>
            <Button variant="primary" onClick={handleAddBeneficiary} isLoading={savingBeneficiary}>
              Autoriser
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <Input
            id="beneficiary-label"
            label="Nom (pour le reconnaître)"
            placeholder="Ex : Papa — T-Money"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
          />
          <Input
            id="beneficiary-phone"
            label="Numéro (8 chiffres)"
            type="tel"
            placeholder="Ex : 90 11 22 33"
            value={newPhone}
            onChange={(e) => setNewPhone(e.target.value)}
          />
          <label className="block text-xs font-semibold text-ink-secondary">
            Opérateur
            <select
              className="mt-1 w-full rounded-xl border border-surface-border bg-white px-3 py-2.5 text-sm"
              value={newMode}
              onChange={(e) => setNewMode(e.target.value as OnlinePayoutMode)}
            >
              <option value="t-money-togo">T-Money</option>
              <option value="moov-togo">Moov Money (Flooz)</option>
            </select>
          </label>
        </div>
      </Modal>

      {feedback && (
        <PageAlert
          variant={feedback.type === 'success' ? 'success' : 'error'}
          message={feedback.message}
          onClose={() => setFeedback(null)}
        />
      )}
    </div>
  );
}

export default OnlinePayoutsPage;
