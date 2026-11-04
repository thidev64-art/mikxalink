import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { batchService, DiscrepancyItemDetail } from '@/services/batchService';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  WarningIcon,
  AlertCircleIcon,
  ClockIcon,
  SearchIcon,
  LayersIcon,
} from '@/components/icons';
import {
  Clock,
  CheckCircle2,
  AlertCircle,
  FileText,
  User,
  MapPin,
  RefreshCw,
} from 'lucide-react';

export function AdminDiscrepanciesPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const highlightedBatchId = searchParams.get('batchId');
  const highlightedDiscId = searchParams.get('discrepancyId');

  const [discrepancies, setDiscrepancies] = useState<DiscrepancyItemDetail[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Modal de traitement
  const [selectedDiscrepancy, setSelectedDiscrepancy] = useState<DiscrepancyItemDetail | null>(null);
  const [reviewNotes, setReviewNotes] = useState<string>('');
  const [processing, setProcessing] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const fetchDiscrepancies = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await batchService.listAllDiscrepancies();
      setDiscrepancies(data);

      // Ouvrir automatiquement l'élément ciblé par l'URL si applicable
      if (highlightedDiscId && !selectedDiscrepancy) {
        const target = data.find((d) => d.declarationId === highlightedDiscId);
        if (target) {
          setSelectedDiscrepancy(target);
          setReviewNotes(target.reviewNotes || target.decisionNotes || '');
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur lors du chargement des écarts';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDiscrepancies();
  }, []);

  // KPIs
  const stats = useMemo(() => {
    const total = discrepancies.length;
    const pending = discrepancies.filter((d) => d.status === 'pending').length;
    const inReview = discrepancies.filter((d) => d.status === 'in_review').length;
    const approved = discrepancies.filter((d) => d.status === 'approved' || d.status === 'resolved').length;
    const rejected = discrepancies.filter((d) => d.status === 'rejected').length;
    const pendingAmount = discrepancies
      .filter((d) => d.status === 'pending' || d.status === 'in_review')
      .reduce((sum, d) => sum + (d.amountXOF || 0), 0);

    return { total, pending, inReview, approved, rejected, pendingAmount };
  }, [discrepancies]);

  // Filtrage
  const filteredDiscrepancies = useMemo(() => {
    return discrepancies.filter((d) => {
      const matchesStatus =
        statusFilter === 'all' ||
        d.status === statusFilter ||
        (statusFilter === 'approved' && d.status === 'resolved');

      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        d.batchNumber.toLowerCase().includes(q) ||
        (d.vendorName && d.vendorName.toLowerCase().includes(q)) ||
        (d.pointOfSaleName && d.pointOfSaleName.toLowerCase().includes(q)) ||
        d.reason.toLowerCase().includes(q) ||
        d.declarationId.toLowerCase().includes(q);

      return matchesStatus && matchesSearch;
    });
  }, [discrepancies, statusFilter, searchQuery]);

  const handleProcessAction = async (decision: 'in_review' | 'approved' | 'rejected') => {
    if (!selectedDiscrepancy) return;
    setActionError(null);
    setActionSuccess(null);

    try {
      setProcessing(true);
      await batchService.resolveDiscrepancy(selectedDiscrepancy.batchId, selectedDiscrepancy.declarationId, {
        decision,
        notes: reviewNotes.trim() || undefined,
        reviewNotes: reviewNotes.trim() || undefined,
      });

      const label =
        decision === 'in_review'
          ? 'Écart passé en cours de traitement. Vendeur notifié.'
          : decision === 'approved'
            ? 'Écart approuvé et régularisé sur le lot. Vendeur notifié.'
            : 'Écart rejeté. Vendeur notifié.';

      setActionSuccess(label);
      await fetchDiscrepancies();

      // Fermeture après confirmation
      setTimeout(() => {
        setSelectedDiscrepancy(null);
        setReviewNotes('');
        setActionSuccess(null);
      }, 1500);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur lors du traitement de l’écart';
      setActionError(msg);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Gestion des Écarts Vendeurs
            </h1>
            <Badge variant="yellow" size="sm">Opérations & Trésorerie</Badge>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Examinez, prenez en charge et régularisez les écarts d'inventaire signalés par le réseau de vente.
          </p>
        </div>

        <Button
          onClick={fetchDiscrepancies}
          variant="outline"
          size="sm"
          disabled={loading}
          className="border-slate-200 text-slate-700 font-bold flex items-center gap-2 shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-sm flex items-center gap-2">
          <AlertCircleIcon className="w-5 h-5 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Déclarés</span>
            <div className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
              <LayersIcon className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 mt-2">{stats.total}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">Sur l'ensemble du réseau</p>
        </Card>

        <Card className="p-4 bg-amber-50/60 border border-amber-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-amber-800 uppercase tracking-wider">En Attente</span>
            <div className="w-7 h-7 rounded-lg bg-amber-200 text-amber-900 flex items-center justify-center font-bold">
              <ClockIcon className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-2xl font-black text-amber-900 mt-2">{stats.pending}</p>
          <p className="text-[11px] text-amber-700 font-semibold mt-0.5">À traiter en priorité</p>
        </Card>

        <Card className="p-4 bg-blue-50/60 border border-blue-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-blue-800 uppercase tracking-wider">En Examen</span>
            <div className="w-7 h-7 rounded-lg bg-blue-200 text-blue-900 flex items-center justify-center">
              <Clock className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-2xl font-black text-blue-900 mt-2">{stats.inReview}</p>
          <p className="text-[11px] text-blue-700 font-semibold mt-0.5">Dossiers ouverts</p>
        </Card>

        <Card className="p-4 bg-emerald-50/60 border border-emerald-200 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider">Régularisés</span>
            <div className="w-7 h-7 rounded-lg bg-emerald-200 text-emerald-900 flex items-center justify-center">
              <CheckCircle2 className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-2xl font-black text-emerald-900 mt-2">{stats.approved}</p>
          <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">Déduits du solde dû</p>
        </Card>

        <Card className="p-4 bg-rose-50/60 border border-rose-200 shadow-sm col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-rose-800 uppercase tracking-wider">Rejetés</span>
            <div className="w-7 h-7 rounded-lg bg-rose-200 text-rose-900 flex items-center justify-center">
              <AlertCircle className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-2xl font-black text-rose-900 mt-2">{stats.rejected}</p>
          <p className="text-[11px] text-rose-700 font-semibold mt-0.5">Maintenus en créance</p>
        </Card>
      </div>

      {/* Barre de recherche et filtres de statut */}
      <Card className="p-3.5 sm:p-4 bg-white border border-slate-200 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Onglets Filtres */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
            {[
              { id: 'all', label: 'Tous', count: stats.total },
              { id: 'pending', label: 'En attente', count: stats.pending, alert: stats.pending > 0 },
              { id: 'in_review', label: 'En examen', count: stats.inReview },
              { id: 'approved', label: 'Régularisés', count: stats.approved },
              { id: 'rejected', label: 'Rejetés', count: stats.rejected },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                  statusFilter === tab.id
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                    statusFilter === tab.id
                      ? 'bg-slate-800 text-slate-200'
                      : tab.alert
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {/* Recherche */}
          <div className="relative w-full md:w-72">
            <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Rechercher lot, vendeur, motif..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-yellow-400 focus:bg-white"
            />
          </div>
        </div>
      </Card>

      {/* Table des Écarts */}
      <Card className="overflow-hidden border border-slate-200 bg-white shadow-sm">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Registre des Déclarations</h2>
            <p className="text-xs text-slate-500 mt-0.5">Historique et décisions d'ajustement</p>
          </div>
          <Badge variant="outline" size="sm">{filteredDiscrepancies.length} affiché(s)</Badge>
        </div>

        {loading ? (
          <div className="p-12 text-center text-sm text-slate-500">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto text-slate-400 mb-2" />
            Chargement des écarts en cours...
          </div>
        ) : filteredDiscrepancies.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 mx-auto flex items-center justify-center mb-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-500" />
            </div>
            <h3 className="text-sm font-bold text-slate-900">Aucun écart trouvé</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
              {searchQuery || statusFilter !== 'all'
                ? 'Aucune déclaration ne correspond à vos filtres actuels.'
                : 'Toutes les déclarations d\'écarts sont actuellement traitées.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-700">
              <thead className="bg-slate-50 border-b border-slate-100 text-xs font-bold text-slate-500 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Vendeur & Point de Vente</th>
                  <th className="py-3 px-4">Lot & Statut</th>
                  <th className="py-3 px-4">Motif & Explication</th>
                  <th className="py-3 px-4 text-right">Montant</th>
                  <th className="py-3 px-4 text-center">Statut</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDiscrepancies.map((d) => {
                  const isHighlighted = d.declarationId === highlightedDiscId || d.batchId === highlightedBatchId;
                  return (
                    <tr
                      key={d.declarationId}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isHighlighted ? 'bg-amber-50/60 font-semibold' : ''
                      }`}
                    >
                      <td className="py-3.5 px-4 whitespace-nowrap text-xs text-slate-600">
                        {new Date(d.declaredAt).toLocaleDateString('fr-FR', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{d.vendorName || 'Vendeur non renseigné'}</span>
                        </div>
                        {d.pointOfSaleName && (
                          <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>{d.pointOfSaleName}</span>
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-bold text-slate-900 text-xs">{d.batchNumber}</div>
                        <div className="text-[10px] text-slate-500 uppercase tracking-wider font-semibold">
                          Lot: {d.batchStatus}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="text-xs font-semibold text-slate-900 line-clamp-1">{d.reason}</div>
                        {d.justification && (
                          <div className="text-[11px] text-slate-500 italic line-clamp-1 mt-0.5">
                            Justif: {d.justification}
                          </div>
                        )}
                        {(d.reviewNotes || d.decisionNotes) && (
                          <div className="text-[11px] text-blue-700 font-medium line-clamp-1 mt-0.5">
                            Note admin: {d.reviewNotes || d.decisionNotes}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap font-mono font-bold text-slate-900">
                        {d.amountXOF.toLocaleString('fr-FR')} FCFA
                      </td>

                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        {d.status === 'pending' && (
                          <Badge variant="yellow" size="sm">En attente</Badge>
                        )}
                        {d.status === 'in_review' && (
                          <Badge variant="outline" size="sm" className="bg-blue-50 text-blue-800 border-blue-200">
                            En examen
                          </Badge>
                        )}
                        {(d.status === 'approved' || d.status === 'resolved') && (
                          <Badge variant="success" size="sm">Régularisé</Badge>
                        )}
                        {d.status === 'rejected' && (
                          <Badge variant="outline" size="sm" className="bg-rose-50 text-rose-800 border-rose-200">
                            Rejeté
                          </Badge>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <Button
                          onClick={() => {
                            setSelectedDiscrepancy(d);
                            setReviewNotes(d.reviewNotes || d.decisionNotes || '');
                            setActionError(null);
                            setActionSuccess(null);
                          }}
                          size="sm"
                          variant="outline"
                          className="text-xs font-bold border-slate-200 hover:border-slate-400 hover:bg-slate-100"
                        >
                          Examiner
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Modal / Drawer d'Examen et de Traitement */}
      {selectedDiscrepancy && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-xl w-full border border-slate-200 shadow-2xl overflow-hidden animate-in zoom-in-95">
            {/* Header Modal */}
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-yellow-400 text-slate-950 flex items-center justify-center font-bold">
                  <WarningIcon className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 leading-tight">
                    Traitement de l'Écart #{selectedDiscrepancy.declarationId.slice(-8)}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Lot {selectedDiscrepancy.batchNumber} • Déclaré le {new Date(selectedDiscrepancy.declaredAt).toLocaleDateString('fr-FR')}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setSelectedDiscrepancy(null)}
                className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/50 flex items-center justify-center font-bold"
              >
                ✕
              </button>
            </div>

            {/* Corps Modal */}
            <div className="p-4 sm:p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {actionSuccess && (
                <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{actionSuccess}</span>
                </div>
              )}

              {actionError && (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-xs font-semibold flex items-center gap-2">
                  <AlertCircleIcon className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Fiche d'information détaillée */}
              <div className="grid grid-cols-2 gap-3 p-4 bg-slate-50 border border-slate-200/80 rounded-xl text-xs">
                <div>
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Vendeur</span>
                  <span className="font-bold text-slate-900 text-sm mt-0.5 block">
                    {selectedDiscrepancy.vendorName || 'Vendeur inconnu'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Point de Vente</span>
                  <span className="font-semibold text-slate-800 text-xs mt-0.5 block">
                    {selectedDiscrepancy.pointOfSaleName || 'Non assigné'}
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-200/60">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Montant Signalé</span>
                  <span className="font-mono font-black text-slate-950 text-base mt-0.5 block">
                    {selectedDiscrepancy.amountXOF.toLocaleString('fr-FR')} FCFA
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-200/60">
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Statut Actuel</span>
                  <div className="mt-1">
                    {selectedDiscrepancy.status === 'pending' && <Badge variant="yellow" size="sm">En attente</Badge>}
                    {selectedDiscrepancy.status === 'in_review' && <Badge variant="outline" size="sm" className="bg-blue-50 text-blue-800 border-blue-200">En examen</Badge>}
                    {(selectedDiscrepancy.status === 'approved' || selectedDiscrepancy.status === 'resolved') && <Badge variant="success" size="sm">Régularisé</Badge>}
                    {selectedDiscrepancy.status === 'rejected' && <Badge variant="outline" size="sm" className="bg-rose-50 text-rose-800 border-rose-200">Rejeté</Badge>}
                  </div>
                </div>
              </div>

              {/* Motif et Justificatif */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  Motif de l'écart
                </span>
                <div className="p-3 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 font-medium">
                  {selectedDiscrepancy.reason}
                </div>
              </div>

              {selectedDiscrepancy.justification && (
                <div className="space-y-2">
                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-slate-400" />
                    Justificatif fourni par le vendeur
                  </span>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 italic">
                    {selectedDiscrepancy.justification}
                  </div>
                </div>
              )}

              {/* Saisie de l'Observation Admin */}
              <div className="space-y-1.5 pt-2">
                <label className="text-xs font-bold text-slate-900 block">
                  Observation / Explication destinée au vendeur
                </label>
                <p className="text-[11px] text-slate-500">
                  Ce message sera notifié au vendeur et conservé dans l'audit de traçabilité.
                </p>
                <textarea
                  rows={3}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="Ex : Constaté avec le superviseur terrain, tickets détruits lors du transfert..."
                  className="w-full p-3 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-yellow-400"
                />
              </div>
            </div>

            {/* Actions Footer */}
            <div className="p-4 sm:p-5 border-t border-slate-100 bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSelectedDiscrepancy(null)}
                className="w-full sm:w-auto text-xs font-bold text-slate-600 border-slate-200"
              >
                Fermer
              </Button>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                {/* Bouton Prendre en charge */}
                {selectedDiscrepancy.status === 'pending' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={processing}
                    onClick={() => handleProcessAction('in_review')}
                    className="w-full sm:w-auto text-xs font-bold text-blue-700 border-blue-200 bg-blue-50 hover:bg-blue-100"
                  >
                    Mettre en Examen
                  </Button>
                )}

                {/* Bouton Rejeter */}
                {selectedDiscrepancy.status !== 'rejected' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={processing}
                    onClick={() => handleProcessAction('rejected')}
                    className="w-full sm:w-auto text-xs font-bold text-rose-700 border-rose-200 bg-rose-50 hover:bg-rose-100"
                  >
                    Rejeter
                  </Button>
                )}

                {/* Bouton Approuver / Régulariser */}
                {selectedDiscrepancy.status !== 'approved' && selectedDiscrepancy.status !== 'resolved' && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={processing}
                    onClick={() => handleProcessAction('approved')}
                    className="w-full sm:w-auto text-xs font-bold bg-yellow-400 hover:bg-yellow-500 text-slate-950 shadow-sm"
                  >
                    Valider & Déduire
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
