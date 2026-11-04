import React, { useState, useEffect, useMemo } from 'react';
import { batchService, TicketBatchItem, BatchDiscrepancyRecord } from '@/services/batchService';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  WarningIcon,
  AlertCircleIcon,
  CheckCircle2,
  ClockIcon,
  PlusIcon,
  LayersIcon,
  CoinsIcon,
} from '@/components/icons';

interface FlatDiscrepancy extends BatchDiscrepancyRecord {
  batchId: string;
  batchNumber: string;
  batchPlanName?: string;
  batchStatus: string;
}

export function VendorDiscrepanciesPage(): React.JSX.Element {
  const [batches, setBatches] = useState<TicketBatchItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Modal Déclaration
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [selectedBatchId, setSelectedBatchId] = useState<string>('');
  const [amountXOF, setAmountXOF] = useState<number>(0);
  const [reasonCategory, setReasonCategory] = useState<string>('damaged_ticket');
  const [customReason, setCustomReason] = useState<string>('');
  const [justification, setJustification] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const fetchBatches = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await batchService.listBatches();
      setBatches(data);
      if (data.length > 0 && !selectedBatchId) {
        setSelectedBatchId(data[0].id);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur lors du chargement des écarts';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBatches();
  }, []);

  // Extraction aplatie de toutes les déclarations d'écarts
  const discrepancies: FlatDiscrepancy[] = useMemo(() => {
    const list: FlatDiscrepancy[] = [];
    batches.forEach((b) => {
      if (b.discrepancyDeclarations && b.discrepancyDeclarations.length > 0) {
        b.discrepancyDeclarations.forEach((d) => {
          list.push({
            ...d,
            batchId: b.id,
            batchNumber: b.batchNumber,
            batchPlanName: b.planName || 'Forfait',
            batchStatus: b.status,
          });
        });
      }
    });
    // Trier du plus récent au plus ancien
    return list.sort((a, b) => new Date(b.declaredAt).getTime() - new Date(a.declaredAt).getTime());
  }, [batches]);

  // KPIs
  const stats = useMemo(() => {
    const totalCount = discrepancies.length;
    const pendingCount = discrepancies.filter((d) => d.status === 'pending').length;
    const inReviewCount = discrepancies.filter((d) => d.status === 'in_review').length;
    const approvedCount = discrepancies.filter((d) => d.status === 'approved' || d.status === 'resolved').length;
    const rejectedCount = discrepancies.filter((d) => d.status === 'rejected').length;
    const pendingAmount = discrepancies
      .filter((d) => d.status === 'pending' || d.status === 'in_review')
      .reduce((sum, d) => sum + d.amountXOF, 0);

    return { totalCount, pendingCount, inReviewCount, approvedCount, rejectedCount, pendingAmount };
  }, [discrepancies]);

  // Lots éligibles à une déclaration (statut assigned ou in_reconciliation)
  const eligibleBatches = useMemo(() => {
    return batches.filter((b) => b.status === 'assigned' || b.status === 'in_reconciliation');
  }, [batches]);

  const selectedBatch = useMemo(() => {
    return batches.find((b) => b.id === selectedBatchId);
  }, [batches, selectedBatchId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!selectedBatchId) {
      setFormError('Veuillez sélectionner un lot.');
      return;
    }

    if (amountXOF <= 0) {
      setFormError('Le montant doit être un entier strictement positif.');
      return;
    }

    const dueAmount = selectedBatch?.dueAmountXOF ?? 0;
    if (selectedBatch && amountXOF > dueAmount) {
      setFormError(
        `Le montant (${amountXOF.toLocaleString('fr-FR')} FCFA) dépasse le solde dû sur ce lot (${dueAmount.toLocaleString('fr-FR')} FCFA).`
      );
      return;
    }

    const reasonLabels: Record<string, string> = {
      damaged_ticket: 'Ticket(s) abîmé(s) ou illisible(s)',
      lost_ticket: 'Ticket(s) physique(s) égaré(s)',
      cash_difference: 'Différence de caisse lors de l’encaissement',
      theft_loss: 'Perte matérielle / vol constaté',
      other: customReason.trim() || 'Autre motif',
    };

    const finalReason = reasonCategory === 'other' ? customReason.trim() : reasonLabels[reasonCategory];
    if (!finalReason) {
      setFormError('Veuillez préciser le motif de l’écart.');
      return;
    }

    try {
      setSubmitting(true);
      await batchService.declareDiscrepancy(selectedBatchId, {
        amountXOF: Math.floor(amountXOF),
        reason: finalReason,
        justification: justification.trim() || undefined,
      });

      setSuccessMessage('Déclaration d’écart enregistrée avec succès. En attente de validation admin.');
      setIsModalOpen(false);
      setAmountXOF(0);
      setCustomReason('');
      setJustification('');
      await fetchBatches();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de la déclaration d’écart';
      setFormError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Déclaration d'Écarts
            </h1>
            <Badge variant="yellow" size="sm">Inventaire</Badge>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Signalez immédiatement tout ticket abîmé, perdu ou différence de caisse sur vos lots en cours.
          </p>
        </div>

        <Button
          onClick={() => {
            setFormError(null);
            setIsModalOpen(true);
          }}
          disabled={eligibleBatches.length === 0}
          className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold shadow-sm flex items-center gap-2"
        >
          <PlusIcon className="w-4 h-4" />
          Déclarer un Écart
        </Button>
      </div>

      {successMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-sm flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>{successMessage}</span>
          </div>
          <button
            onClick={() => setSuccessMessage(null)}
            className="text-emerald-700 hover:text-emerald-950 text-xs font-bold"
          >
            Fermer
          </button>
        </div>
      )}

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-sm flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircleIcon className="w-5 h-5 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => fetchBatches()}
            className="text-xs font-bold text-rose-700 hover:text-rose-950 underline shrink-0 ml-4 cursor-pointer"
          >
            Réessayer
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Card className="p-4 bg-white border border-slate-200/80 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Signalés</span>
            <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
              <LayersIcon className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 mt-2">{stats.totalCount}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Sur l'ensemble de vos lots</p>
        </Card>

        <Card className="p-4 bg-amber-50/60 border border-amber-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-800 uppercase tracking-wider">En Attente</span>
            <div className="w-8 h-8 rounded-lg bg-amber-200 text-amber-900 flex items-center justify-center">
              <ClockIcon className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-amber-900 mt-2">{stats.pendingCount}</p>
          <p className="text-[11px] text-amber-700 font-semibold mt-0.5">
            {stats.pendingAmount.toLocaleString('fr-FR')} FCFA en examen
          </p>
        </Card>

        <Card className="p-4 bg-white border border-slate-200/80 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-600 uppercase tracking-wider">Approuvés</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 mt-2">{stats.approvedCount}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Déduits du montant dû</p>
        </Card>

        <Card className="p-4 bg-white border border-slate-200/80 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-rose-600 uppercase tracking-wider">Rejetés</span>
            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <AlertCircleIcon className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 mt-2">{stats.rejectedCount}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Maintenus en solde dû</p>
        </Card>
      </div>

      {/* Tableau des Déclarations */}
      <Card className="overflow-hidden border border-slate-200 bg-white shadow-sm">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Historique des Signalements</h2>
            <p className="text-xs text-slate-500 mt-0.5">Traçabilité complète sous transaction sécurisée</p>
          </div>
          <Badge variant="outline" size="sm">{discrepancies.length} déclaration(s)</Badge>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Chargement des écarts...</div>
        ) : discrepancies.length === 0 ? (
          <div className="p-8 text-center">
            <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center mb-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-500" />
            </div>
            <h3 className="text-sm font-bold text-slate-900">Aucun écart déclaré</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
              Vos stocks et encaissements sont en parfaite concordance avec vos lots assignés.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-700">
              <thead className="bg-slate-50 border-b border-slate-100 text-xs font-bold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Lot</th>
                  <th className="py-3 px-4">Motif</th>
                  <th className="py-3 px-4 text-right">Montant</th>
                  <th className="py-3 px-4 text-center">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {discrepancies.map((d) => (
                  <tr key={d.declarationId} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 whitespace-nowrap text-xs text-slate-600">
                      {new Date(d.declaredAt).toLocaleDateString('fr-FR', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-bold text-slate-900 text-xs">{d.batchNumber}</div>
                      <div className="text-[11px] text-slate-500">{d.batchPlanName}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-xs font-medium text-slate-900">{d.reason}</div>
                      {(d.reviewNotes || d.decisionNotes) && (
                        <div className="text-[11px] text-blue-800 bg-blue-50/80 p-1.5 rounded-lg border border-blue-100 font-medium mt-1">
                          Observation Admin : {d.reviewNotes || d.decisionNotes}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap font-mono font-bold text-slate-900">
                      {d.amountXOF.toLocaleString('fr-FR')} FCFA
                    </td>
                    <td className="py-3 px-4 text-center whitespace-nowrap">
                      {d.status === 'pending' && (
                        <Badge variant="yellow" size="sm">En attente</Badge>
                      )}
                      {d.status === 'in_review' && (
                        <Badge variant="outline" size="sm" className="text-blue-800 bg-blue-50 border-blue-200">
                          En cours
                        </Badge>
                      )}
                      {(d.status === 'approved' || d.status === 'resolved') && (
                        <Badge variant="success" size="sm">Validé</Badge>
                      )}
                      {d.status === 'rejected' && (
                        <Badge variant="outline" size="sm" className="text-rose-700 bg-rose-50 border-rose-200">
                          Rejeté
                        </Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Modal Déclarer un Écart */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-xl overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-yellow-400 text-slate-950 flex items-center justify-center font-bold">
                  <WarningIcon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Déclarer un Écart d'Inventaire</h3>
                  <p className="text-xs text-slate-500">Signalement officiel pour réconciliation</p>
                </div>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-200 flex items-center justify-center text-slate-400 hover:text-slate-700"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
              {formError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs">
                  {formError}
                </div>
              )}

              {/* Sélection du lot */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Lot concerné *
                </label>
                <select
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  className="w-full text-xs rounded-xl border border-slate-200 py-2.5 px-3 focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
                  required
                >
                  {eligibleBatches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batchNumber} — {b.planName || 'Forfait'} (Solde dû : {(b.dueAmountXOF ?? 0).toLocaleString('fr-FR')} FCFA)
                    </option>
                  ))}
                </select>
                {selectedBatch && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Solde restant dû sur ce lot : <strong className="text-slate-900 font-mono">{(selectedBatch.dueAmountXOF ?? 0).toLocaleString('fr-FR')} FCFA</strong>.
                  </p>
                )}
              </div>

              {/* Montant de l'écart */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Montant de l'écart (FCFA) *
                </label>
                <div className="relative">
                  <CoinsIcon className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={amountXOF || ''}
                    onChange={(e) => setAmountXOF(parseInt(e.target.value, 10) || 0)}
                    placeholder="Ex: 500"
                    className="w-full text-xs rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 focus:outline-none focus:ring-2 focus:ring-yellow-400 font-mono font-bold"
                    required
                  />
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Correspond à la valeur faciale des tickets perdus/abîmés ou au déficit d'espèces constaté.
                </p>
              </div>

              {/* Motif */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Motif de l'écart *
                </label>
                <select
                  value={reasonCategory}
                  onChange={(e) => setReasonCategory(e.target.value)}
                  className="w-full text-xs rounded-xl border border-slate-200 py-2.5 px-3 focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
                >
                  <option value="damaged_ticket">Ticket(s) abîmé(s) ou illisible(s)</option>
                  <option value="lost_ticket">Ticket(s) physique(s) égaré(s)</option>
                  <option value="cash_difference">Différence de caisse lors de l'encaissement</option>
                  <option value="theft_loss">Perte matérielle / vol constaté</option>
                  <option value="other">Autre motif personnalisé</option>
                </select>
              </div>

              {reasonCategory === 'other' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Précisez le motif *
                  </label>
                  <input
                    type="text"
                    value={customReason}
                    onChange={(e) => setCustomReason(e.target.value)}
                    placeholder="Ex: Erreur de saisie lors du retour"
                    className="w-full text-xs rounded-xl border border-slate-200 py-2.5 px-3 focus:outline-none focus:ring-2 focus:ring-yellow-400"
                    required
                  />
                </div>
              )}

              {/* Justification / Détails */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Détails complémentaires (optionnel)
                </label>
                <textarea
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  rows={2}
                  placeholder="Numéros de série des tickets concernés, circonstances..."
                  className="w-full text-xs rounded-xl border border-slate-200 p-2.5 focus:outline-none focus:ring-2 focus:ring-yellow-400"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsModalOpen(false)}
                  disabled={submitting}
                >
                  Annuler
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={submitting}
                  className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold"
                >
                  {submitting ? 'Enregistrement...' : 'Valider la Déclaration'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
