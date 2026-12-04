import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  History,
  Info,
  Layers,
  Loader2,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import {
  CommercialAssignmentHistoryEntry,
  EntityDependenciesReport,
} from '../../services/infrastructureService';

export interface EntityLifecycleModalProps {
  isOpen: boolean;
  onClose: () => void;
  entityTitle: string;
  entitySubtitle?: string;
  entityTypeLabel: string;
  isCurrentlyArchived?: boolean;
  isCurrentlyDisabled?: boolean;
  disableLabel?: string;
  disableDescription?: string;
  assignmentHistory?: CommercialAssignmentHistoryEntry[];
  loadDependencies: () => Promise<EntityDependenciesReport>;
  onDisable?: () => Promise<void>;
  onArchive: (reason?: string) => Promise<void>;
  onDelete: () => Promise<void>;
}

export function EntityLifecycleModal({
  isOpen,
  onClose,
  entityTitle,
  entitySubtitle,
  entityTypeLabel,
  isCurrentlyArchived = false,
  isCurrentlyDisabled = false,
  disableLabel = 'Désactiver / Suspendre',
  disableDescription = 'Met en pause les opérations courantes de manière réversible sans modifier les rattachements existants.',
  assignmentHistory = [],
  loadDependencies,
  onDisable,
  onArchive,
  onDelete,
}: EntityLifecycleModalProps): React.JSX.Element {
  const [report, setReport] = useState<EntityDependenciesReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [actionLoading, setActionLoading] = useState<'disable' | 'archive' | 'delete' | null>(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setReport(null);
      setErrorMsg(null);
      setArchiveReason('');
      setConfirmDeleteChecked(false);
      setActionLoading(null);
      return;
    }

    let cancelled = false;
    setLoadingReport(true);
    setErrorMsg(null);
    loadDependencies()
      .then((data) => {
        if (!cancelled) setReport(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Impossible de charger l’analyse des dépendances.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingReport(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, loadDependencies]);

  const handleDisable = async () => {
    if (!onDisable) return;
    setActionLoading('disable');
    setErrorMsg(null);
    try {
      await onDisable();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la désactivation.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleArchive = async () => {
    setActionLoading('archive');
    setErrorMsg(null);
    try {
      await onArchive(archiveReason.trim() || undefined);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de l’archivage.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleDelete = async () => {
    setActionLoading('delete');
    setErrorMsg(null);
    try {
      await onDelete();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setActionLoading(null);
    }
  };

  const nonZeroDeps = (report?.dependencies || []).filter((d) => d.count > 0);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={`Gestion du cycle de vie — ${entityTypeLabel}`}
      description={`${entityTitle}${entitySubtitle ? ` • ${entitySubtitle}` : ''}`}
    >
      <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Protection règle métier */}
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-start gap-2.5">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
          <div>
            <p className="font-semibold text-slate-900">
              Protection intégrée des données commerciales et financières
            </p>
            <p className="text-slate-600 mt-0.5">
              Aucune suppression en cascade aveugle n’est effectuée. Les ventes, paiements,
              commissions, retraits, lots, tickets et journaux d’audit historiques restent toujours
              préservés.
            </p>
          </div>
        </div>

        {/* Analyse des dépendances */}
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">
              Dépendances & traces historiques détectées
            </span>
            {report && (
              <Badge
                variant={
                  report.canDelete
                    ? 'success'
                    : report.canArchive
                    ? 'warning'
                    : 'error'
                }
                size="sm"
              >
                {report.canDelete
                  ? 'Aucune dépendance'
                  : report.canArchive
                  ? 'Archivage possible'
                  : 'Action préalable requise'}
              </Badge>
            )}
          </div>

          <div className="p-4">
            {loadingReport ? (
              <div className="flex items-center justify-center py-6 text-xs text-slate-500 gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                Analyse des relations et historiques en cours...
              </div>
            ) : !report ? (
              <p className="text-xs text-slate-400 italic">
                Rapport de dépendances indisponible.
              </p>
            ) : nonZeroDeps.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Aucune dépendance active ou historique rattachée à cet élément. Vous pouvez le
                  désactiver, l’archiver ou le supprimer définitivement.
                </span>
              </div>
            ) : (
              <div className="space-y-2.5">
                {nonZeroDeps.map((dep) => (
                  <div
                    key={dep.type}
                    className={`p-2.5 rounded-lg border text-xs ${
                      dep.blockingForArchive
                        ? 'bg-rose-50/70 border-rose-200'
                        : 'bg-amber-50/60 border-amber-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{dep.label}</span>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" size="sm">
                          {dep.count} élément(s)
                        </Badge>
                        {dep.blockingForArchive ? (
                          <Badge variant="error" size="sm">
                            Bloque archivage & suppression
                          </Badge>
                        ) : (
                          <Badge variant="warning" size="sm">
                            Bloque suppression physique
                          </Badge>
                        )}
                      </div>
                    </div>
                    {dep.items && dep.items.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {dep.items.map((item) => (
                          <span
                            key={item.id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] text-slate-700"
                          >
                            <span>{item.name || item.id}</span>
                            {item.status && (
                              <span className="text-[10px] text-slate-400">({item.status})</span>
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Historique des affectations si présent */}
        {assignmentHistory.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
              <History className="w-3.5 h-3.5 text-slate-500" />
              <span className="text-xs font-bold text-slate-800">
                Historique récent des affectations ({assignmentHistory.length})
              </span>
            </div>
            <div className="p-3 space-y-1.5 max-h-36 overflow-y-auto">
              {[...assignmentHistory].reverse().slice(0, 6).map((h, idx) => (
                <div
                  key={`${h.changedAt}-${idx}`}
                  className="text-[11px] text-slate-600 flex items-center justify-between gap-2 border-b border-slate-100 last:border-0 pb-1 last:pb-0"
                >
                  <span>
                    <span className="font-semibold text-slate-800">
                      {h.action === 'assigned'
                        ? 'Affectation'
                        : h.action === 'replaced'
                        ? 'Remplacement'
                        : 'Retrait'}
                    </span>{' '}
                    — {h.vendorName || h.vendorId || 'Aucun'} sur {h.pointOfSaleName || h.pointOfSaleId}
                    {h.previousVendorName ? ` (remplace ${h.previousVendorName})` : ''}
                  </span>
                  <span className="text-[10px] text-slate-400 whitespace-nowrap">
                    {new Date(h.changedAt).toLocaleDateString('fr-FR')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Option 1 : Désactiver / Suspendre */}
        {onDisable && !isCurrentlyArchived && !isCurrentlyDisabled && (
          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-slate-600" />
                {disableLabel}
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">{disableDescription}</p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleDisable}
              disabled={actionLoading !== null}
              className="shrink-0 text-xs"
            >
              {actionLoading === 'disable' ? 'Traitement...' : disableLabel}
            </Button>
          </div>
        )}

        {/* Option 2 : Archiver */}
        <div
          className={`p-3.5 rounded-xl border ${
            report?.canArchive
              ? 'border-amber-300 bg-amber-50/50'
              : 'border-slate-200 bg-slate-50/40'
          } space-y-2.5`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-amber-600" />
                Archiver (retrait logique recommandé)
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Retire l’élément des opérations actives tout en conservant intégralement son
                historique commercial, financier et ses journaux d’audit.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={
                loadingReport ||
                isCurrentlyArchived ||
                !report?.canArchive ||
                actionLoading !== null
              }
              onClick={handleArchive}
              className="shrink-0 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs disabled:opacity-50"
            >
              {actionLoading === 'archive'
                ? 'Archivage...'
                : isCurrentlyArchived
                ? 'Déjà archivé'
                : 'Archiver'}
            </Button>
          </div>

          {!isCurrentlyArchived && report?.canArchive && (
            <input
              type="text"
              value={archiveReason}
              onChange={(e) => setArchiveReason(e.target.value)}
              placeholder="Raison de l’archivage (optionnel, ex: fermeture kiosque, renouvellement)..."
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-amber-200 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
            />
          )}

          {report && !isCurrentlyArchived && report.archiveBlockReasons.length > 0 && (
            <p className="text-[11px] text-rose-700 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Action préalable requise avant archivage : {report.archiveBlockReasons.join(', ')}.
              </span>
            </p>
          )}
        </div>

        {/* Option 3 : Supprimer définitivement */}
        <div
          className={`p-3.5 rounded-xl border ${
            report?.canDelete
              ? 'border-rose-300 bg-rose-50/50'
              : 'border-slate-200 bg-slate-50/40'
          } space-y-2`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                <Trash2 className="w-4 h-4 text-rose-600" />
                Supprimer définitivement
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Suppression physique irréversible. Autorisée uniquement si aucune donnée ou
                dépendance historique n’existe.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                loadingReport ||
                !report?.canDelete ||
                !confirmDeleteChecked ||
                actionLoading !== null
              }
              onClick={handleDelete}
              className="shrink-0 text-xs border-rose-300 text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              {actionLoading === 'delete' ? 'Suppression...' : 'Supprimer'}
            </Button>
          </div>

          {report?.canDelete ? (
            <label className="flex items-center gap-2 text-[11px] text-rose-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={confirmDeleteChecked}
                onChange={(e) => setConfirmDeleteChecked(e.target.checked)}
                className="rounded border-rose-300 text-rose-600 focus:ring-rose-500"
              />
              <span>
                Je confirme vouloir supprimer définitivement cet élément sans dépendance.
              </span>
            </label>
          ) : (
            report && (
              <p className="text-[11px] text-slate-600 flex items-start gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-500" />
                <span>
                  Suppression physique verrouillée : {report.deleteBlockReasons.join(', ')}.
                  {report.hasHistoricalData
                    ? ' Privilégiez l’archivage pour préserver la traçabilité historique.'
                    : ''}
                </span>
              </p>
            )
          )}
        </div>

        <div className="pt-2 flex justify-end border-t border-slate-100">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Fermer
          </Button>
        </div>
      </div>
    </Modal>
  );
}
