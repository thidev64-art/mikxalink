import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Wallet, AlertTriangle, CheckCircle2, Info, Settings2, History } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { PageAlert } from '@/components/ui/PageAlert';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { GuidedEmptyState } from '@/components/admin/GuidedEmptyState';
import {
  vendorCashService,
  VendorCashOverview,
  VendorCashSummary,
  VendorCashDetail,
  VendorCashSettings,
  formatFcfa,
  LEVEL_LABELS,
  describeLastRemittance,
} from '@/services/vendorCashService';

const newIdempotencyKey = (): string => {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  return random.slice(0, 24);
};

const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function VendorCashPage(): React.JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const [overview, setOverview] = useState<VendorCashOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Versement
  const [payVendor, setPayVendor] = useState<VendorCashSummary | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payKey, setPayKey] = useState('');
  const [paying, setPaying] = useState(false);

  // Détail
  const [detail, setDetail] = useState<VendorCashDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Règles
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsForm, setSettingsForm] = useState<VendorCashSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const fetchOverview = useCallback(async () => {
    setLoading(true);
    try {
      setOverview(await vendorCashService.getOverview());
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Impossible de charger la caisse des vendeurs' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const openDetail = useCallback(async (vendorId: string) => {
    setDetailLoading(true);
    setDetail(null);
    try {
      setDetail(await vendorCashService.getVendorDetail(vendorId));
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || 'Impossible de charger le détail du vendeur' });
    } finally {
      setDetailLoading(false);
    }
  }, []);

  // Lien depuis une notification : /admin/vendor-cash?vendorId=...
  const linkedVendorId = searchParams.get('vendorId');
  useEffect(() => {
    if (linkedVendorId) openDetail(linkedVendorId);
  }, [linkedVendorId, openDetail]);

  const closeDetail = () => {
    setDetail(null);
    setDetailLoading(false);
    if (linkedVendorId) {
      searchParams.delete('vendorId');
      setSearchParams(searchParams, { replace: true });
    }
  };

  const openPay = (vendor: VendorCashSummary) => {
    setPayVendor(vendor);
    setPayAmount(vendor.owedNowXOF > 0 ? String(vendor.owedNowXOF) : '');
    setPayNotes('');
    setPayKey(newIdempotencyKey());
  };

  const payAmountNumber = Number(payAmount) || 0;
  const remainingAfterPay = payVendor ? Math.max(0, payVendor.owedNowXOF - payAmountNumber) : 0;
  const advanceAfterPay = payVendor ? Math.max(0, payAmountNumber - payVendor.owedNowXOF) : 0;

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payVendor || payAmountNumber <= 0 || !Number.isInteger(payAmountNumber)) return;
    setPaying(true);
    try {
      const res = await vendorCashService.recordRemittance(payVendor.vendorId, {
        amountXOF: payAmountNumber,
        notes: payNotes.trim() || undefined,
        idempotencyKey: payKey,
      });
      setFeedback({
        type: 'success',
        message:
          res.summary.owedNowXOF > 0
            ? `Versement de ${formatFcfa(payAmountNumber)} enregistré. ${payVendor.vendorName} doit encore ${formatFcfa(res.summary.owedNowXOF)}.`
            : `Versement de ${formatFcfa(payAmountNumber)} enregistré. ${payVendor.vendorName} est à jour.`,
      });
      setPayVendor(null);
      fetchOverview();
      if (detail && detail.summary.vendorId === payVendor.vendorId) openDetail(payVendor.vendorId);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || "Le versement n'a pas pu être enregistré" });
    } finally {
      setPaying(false);
    }
  };

  const openSettings = () => {
    if (!overview) return;
    setSettingsForm({ ...overview.settings });
    setSettingsOpen(true);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingSettings(true);
    try {
      await vendorCashService.updateSettings({
        debtCeilingXOF: Math.max(0, Math.round(Number(settingsForm.debtCeilingXOF) || 0)),
        maxDaysWithoutRemittance: Math.max(1, Math.round(Number(settingsForm.maxDaysWithoutRemittance) || 1)),
        blockNewBatchesOverCeiling: settingsForm.blockNewBatchesOverCeiling,
      });
      setFeedback({ type: 'success', message: 'Règles de la caisse enregistrées.' });
      setSettingsOpen(false);
      fetchOverview();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err.message || "Les règles n'ont pas pu être enregistrées" });
    } finally {
      setSavingSettings(false);
    }
  };

  const vendors = overview?.vendors ?? [];
  const settings = overview?.settings;
  const rulesText = useMemo(() => {
    if (!settings) return '';
    const parts = [
      `alerte au-delà de ${formatFcfa(settings.debtCeilingXOF)} non versés`,
      `ou après ${settings.maxDaysWithoutRemittance} jour(s) sans versement`,
    ];
    return `${parts.join(' ')}${settings.blockNewBatchesOverCeiling ? ' ; nouveaux lots bloqués au-dessus du plafond' : ''}.`;
  }, [settings]);

  return (
    <div className="space-y-6">
      {feedback && <PageAlert variant={feedback.type} message={feedback.message} onClose={() => setFeedback(null)} />}

      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-[#E8EAED]">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#171717] flex items-center gap-2">
            <Wallet className="w-6 h-6 text-[#F07824]" />
            Caisse des vendeurs
          </h1>
          <p className="text-sm text-[#6B7280] mt-1 max-w-2xl">
            Ce que chaque vendeur doit vous remettre. Le calcul vient de vos routeurs : un ticket utilisé par un client
            est un ticket vendu, quoi qu&apos;en dise le vendeur.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button variant="outline" size="sm" onClick={openSettings} disabled={!overview}>
            <Settings2 className="w-4 h-4 mr-1.5" />
            Règles
          </Button>
          <RefreshButton onClick={fetchOverview} loading={loading} />
        </div>
      </div>

      {/* Chiffres clés */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4 bg-white border border-slate-200">
          <div className="text-xs font-semibold uppercase text-slate-500">Reste à verser</div>
          <div className="mt-1 text-2xl font-bold text-[#171717]">{overview ? formatFcfa(overview.totals.owedNowXOF) : '—'}</div>
          <div className="text-xs text-slate-500 mt-1">Tickets vendus, argent pas encore remis</div>
        </Card>
        <Card className="p-4 bg-white border border-slate-200">
          <div className="text-xs font-semibold uppercase text-slate-500">Déjà versé</div>
          <div className="mt-1 text-2xl font-bold text-[#171717]">{overview ? formatFcfa(overview.totals.collectedAmountXOF) : '—'}</div>
          <div className="text-xs text-slate-500 mt-1">
            Sur {overview ? formatFcfa(overview.totals.soldValueXOF) : '—'} de tickets vendus (lots en cours)
          </div>
        </Card>
        <Card className="p-4 bg-white border border-slate-200">
          <div className="text-xs font-semibold uppercase text-slate-500">Vendeurs en alerte</div>
          <div className="mt-1 text-2xl font-bold text-[#171717] flex items-center gap-2">
            {overview ? overview.totals.vendorsInAlert : '—'}
            {overview && overview.totals.vendorsInAlert > 0 && <AlertTriangle className="w-5 h-5 text-amber-500" />}
          </div>
          <div className="text-xs text-slate-500 mt-1">En retard ou au-dessus du plafond</div>
        </Card>
      </div>

      {settings && (
        <p className="text-xs text-slate-500 flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          Règles actuelles : {rulesText}
        </p>
      )}

      {/* Liste des vendeurs */}
      {loading && !overview ? (
        <Card className="p-10 text-center text-slate-400 bg-white border border-slate-200">Chargement de la caisse…</Card>
      ) : vendors.length === 0 ? (
        <Card className="bg-white border border-slate-200">
        <GuidedEmptyState
          icon={<Wallet className="w-7 h-7" />}
          title="Aucun vendeur pour le moment"
          description="Dès qu'un vendeur reçoit un lot de tickets, vous verrez ici ce qu'il a vendu et ce qu'il doit vous remettre."
          points={[
            'Les ventes sont relevées automatiquement sur vos routeurs.',
            'Quand le vendeur vous apporte l’argent, cliquez sur « Encaisser ».',
            'Une alerte vous prévient si un vendeur tarde à verser.',
          ]}
          secondary={{ label: 'Ajouter un vendeur', to: '/admin/vendors' }}
        />
        </Card>
      ) : (
        <div className="space-y-3">
          {vendors.map((v) => {
            const level = LEVEL_LABELS[v.level];
            return (
              <Card
                key={v.vendorId}
                className={`p-4 bg-white border ${
                  v.level === 'plafond_depasse'
                    ? 'border-red-200'
                    : v.level === 'en_retard'
                    ? 'border-amber-200'
                    : 'border-slate-200'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                  <div className="min-w-0 lg:w-56">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-900 truncate">{v.vendorName}</span>
                      <Badge variant={level.variant}>{level.label}</Badge>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {v.vendorPhone || 'Sans téléphone'} · {v.openBatchesCount} lot(s) en cours
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1 text-sm">
                    <div>
                      <div className="text-xs text-slate-500">Vendu</div>
                      <div className="font-semibold text-slate-800">{formatFcfa(v.soldValueXOF)}</div>
                      <div className="text-xs text-slate-400">{v.soldCount} ticket(s)</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Versé</div>
                      <div className="font-semibold text-emerald-700">{formatFcfa(v.collectedAmountXOF)}</div>
                      {v.advanceXOF > 0 && <div className="text-xs text-slate-400">dont {formatFcfa(v.advanceXOF)} d&apos;avance</div>}
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Reste à verser</div>
                      <div
                        className={`font-bold text-base ${
                          v.owedNowXOF === 0 ? 'text-slate-400' : v.level === 'plafond_depasse' ? 'text-red-600' : 'text-amber-700'
                        }`}
                      >
                        {formatFcfa(v.owedNowXOF)}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Dernier versement</div>
                      <div className="font-medium text-slate-700">{describeLastRemittance(v)}</div>
                      <div className="text-xs text-slate-400">{v.unsoldCount} ticket(s) encore en stock</div>
                    </div>
                  </div>

                  <div className="flex gap-2 lg:justify-end">
                    <Button variant="outline" size="sm" onClick={() => openDetail(v.vendorId)}>
                      <History className="w-4 h-4 mr-1.5" />
                      Détail
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => openPay(v)}
                      disabled={v.openBatchesCount === 0 || v.remainingPayableXOF <= 0}
                      title={v.openBatchesCount === 0 ? 'Aucun lot en cours pour ce vendeur' : undefined}
                    >
                      <Wallet className="w-4 h-4 mr-1.5" />
                      Encaisser
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Modale : enregistrer un versement */}
      <Modal
        isOpen={Boolean(payVendor)}
        onClose={() => !paying && setPayVendor(null)}
        title={payVendor ? `Encaisser — ${payVendor.vendorName}` : 'Encaisser'}
        description="Enregistrez l'argent que le vendeur vient de vous remettre."
        size="sm"
      >
        {payVendor && (
          <form onSubmit={handlePay} className="space-y-4">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">Reste à verser</span>
                <span className="font-semibold">{formatFcfa(payVendor.owedNowXOF)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Maximum accepté (tickets confiés)</span>
                <span className="font-medium text-slate-600">{formatFcfa(payVendor.remainingPayableXOF)}</span>
              </div>
            </div>

            <Input
              label="Montant reçu (FCFA)"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              max={payVendor.remainingPayableXOF}
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              required
              autoFocus
            />
            <Input
              label="Note (facultatif)"
              placeholder="Ex. : remis en espèces au bureau"
              value={payNotes}
              maxLength={300}
              onChange={(e) => setPayNotes(e.target.value)}
            />

            {payAmountNumber > 0 && (
              <p className="text-sm text-slate-600">
                {remainingAfterPay > 0 ? (
                  <>Après ce versement, il restera <strong>{formatFcfa(remainingAfterPay)}</strong> à verser.</>
                ) : advanceAfterPay > 0 ? (
                  <>Le vendeur sera à jour, avec <strong>{formatFcfa(advanceAfterPay)}</strong> versés d&apos;avance.</>
                ) : (
                  <>Le vendeur sera à jour.</>
                )}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setPayVendor(null)} disabled={paying}>
                Annuler
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={paying}
                disabled={
                  paying ||
                  payAmountNumber <= 0 ||
                  !Number.isInteger(payAmountNumber) ||
                  payAmountNumber > payVendor.remainingPayableXOF
                }
              >
                Enregistrer le versement
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modale : détail d'un vendeur */}
      <Modal
        isOpen={Boolean(detail) || detailLoading}
        onClose={closeDetail}
        title={detail ? `Caisse de ${detail.summary.vendorName}` : 'Chargement…'}
        size="lg"
      >
        {detailLoading && !detail ? (
          <div className="py-8 text-center text-slate-400">Chargement…</div>
        ) : detail ? (
          <div className="space-y-5">
            <div className="grid grid-cols-3 gap-3 text-sm">
              <div>
                <div className="text-xs text-slate-500">Vendu</div>
                <div className="font-semibold">{formatFcfa(detail.summary.soldValueXOF)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Versé</div>
                <div className="font-semibold text-emerald-700">{formatFcfa(detail.summary.collectedAmountXOF)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Reste à verser</div>
                <div className="font-bold text-amber-700">{formatFcfa(detail.summary.owedNowXOF)}</div>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-slate-800 mb-2">Lots en cours</h3>
              {detail.summary.batches.length === 0 ? (
                <p className="text-sm text-slate-500">Aucun lot en cours.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Lot</th>
                        <th className="px-3 py-2">Vendus</th>
                        <th className="px-3 py-2">En stock</th>
                        <th className="px-3 py-2">Versé</th>
                        <th className="px-3 py-2">Reste</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detail.summary.batches.map((b) => (
                        <tr key={b.batchId}>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-800">{b.batchNumber}</div>
                            <div className="text-xs text-slate-500">
                              {b.planName} · {formatFcfa(b.unitPriceXOF)}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            {b.soldCount} / {b.quantity}
                            <div className="text-xs text-slate-400">{formatFcfa(b.soldValueXOF)}</div>
                          </td>
                          <td className="px-3 py-2">{b.unsoldCount}</td>
                          <td className="px-3 py-2 text-emerald-700">{formatFcfa(b.collectedAmountXOF)}</td>
                          <td className="px-3 py-2 font-semibold">{formatFcfa(b.owedNowXOF)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold text-slate-800 mb-2">Versements enregistrés</h3>
              {detail.remittances.length === 0 ? (
                <p className="text-sm text-slate-500">Aucun versement enregistré depuis cette page.</p>
              ) : (
                <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {detail.remittances.map((r) => (
                    <li key={r.id} className="px-3 py-2 flex items-start justify-between gap-3 text-sm">
                      <div>
                        <div className="font-medium text-slate-800">{formatDateTime(r.recordedAt)}</div>
                        <div className="text-xs text-slate-500">
                          {r.allocations.map((a) => `${a.batchNumber} : ${formatFcfa(a.amountXOF)}`).join(' · ')}
                          {r.notes ? ` — ${r.notes}` : ''}
                        </div>
                      </div>
                      <div className="font-semibold text-emerald-700 whitespace-nowrap flex items-center gap-1">
                        <CheckCircle2 className="w-4 h-4" />
                        {formatFcfa(r.amountXOF)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={closeDetail}>
                Fermer
              </Button>
              {detail.summary.remainingPayableXOF > 0 && (
                <Button
                  variant="primary"
                  onClick={() => {
                    const s = detail.summary;
                    closeDetail();
                    openPay(s);
                  }}
                >
                  Encaisser
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Modale : règles */}
      <Modal
        isOpen={settingsOpen}
        onClose={() => !savingSettings && setSettingsOpen(false)}
        title="Règles de la caisse"
        description="Quand faut-il vous alerter, et faut-il bloquer un vendeur qui doit trop ?"
        size="sm"
      >
        {settingsForm && (
          <form onSubmit={handleSaveSettings} className="space-y-4">
            <Input
              label="Plafond (FCFA)"
              type="number"
              inputMode="numeric"
              min={0}
              step={500}
              value={settingsForm.debtCeilingXOF}
              onChange={(e) => setSettingsForm({ ...settingsForm, debtCeilingXOF: Number(e.target.value) })}
              helperText="Au-delà de ce montant non versé, vous et le vendeur recevez une alerte."
            />
            <Input
              label="Jours sans versement avant alerte"
              type="number"
              inputMode="numeric"
              min={1}
              max={365}
              value={settingsForm.maxDaysWithoutRemittance}
              onChange={(e) => setSettingsForm({ ...settingsForm, maxDaysWithoutRemittance: Number(e.target.value) })}
            />
            <label className="flex items-start gap-3 text-sm cursor-pointer">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 accent-[#F07824]"
                checked={settingsForm.blockNewBatchesOverCeiling}
                onChange={(e) => setSettingsForm({ ...settingsForm, blockNewBatchesOverCeiling: e.target.checked })}
              />
              <span>
                <span className="font-medium text-slate-800">Bloquer les nouveaux lots au-dessus du plafond</span>
                <span className="block text-slate-500">
                  Un vendeur qui doit plus que le plafond ne peut pas recevoir de nouveaux tickets tant qu&apos;il n&apos;a pas versé.
                </span>
              </span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setSettingsOpen(false)} disabled={savingSettings}>
                Annuler
              </Button>
              <Button type="submit" variant="primary" loading={savingSettings}>
                Enregistrer
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

export default VendorCashPage;
