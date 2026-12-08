import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  RefreshCw,
  Download,
  Eye,
  Wifi,
  Ban,
  RotateCw,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import {
  adminCommerceService,
  AdminGlobalTicketItem,
  AdminGlobalTicketsResponse,
  AdminTicketLiveMikrotikState,
  exportRowsToCsv,
} from '@/services/adminCommerceService';
import { planService, PlanItem } from '@/services/planService';
import { routerService, RouterItem } from '@/services/routerService';

const formatDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR') : '—');

export function GlobalTicketsTab(): React.JSX.Element {
  const [data, setData] = useState<AdminGlobalTicketsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [routers, setRouters] = useState<RouterItem[]>([]);

  // Filtres
  const [search, setSearch] = useState('');
  const [originType, setOriginType] = useState('all');
  const [status, setStatus] = useState('all');
  const [syncStatus, setSyncStatus] = useState('all');
  const [routerId, setRouterId] = useState('all');
  const [planId, setPlanId] = useState('all');
  const [page, setPage] = useState(1);

  // Modale Détail + Inspection MikroTik réelle + Actions
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [liveLoading, setLiveLoading] = useState(false);
  const [detailData, setDetailData] = useState<{
    ticket: any;
    liveMikrotik: AdminTicketLiveMikrotikState | null;
    auditTrail: any[];
  } | null>(null);

  const [actionModal, setActionModal] = useState<{
    mode: 'disable' | 'reactivate';
    ticket: AdminGlobalTicketItem;
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);

  useEffect(() => {
    Promise.all([
      planService.listPlans().catch(() => []),
      routerService.listRouters().catch(() => []),
    ]).then(([p, r]) => {
      setPlans(p);
      setRouters(r);
    });
  }, []);

  const fetchTickets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminCommerceService.listAllTickets({
        search: search || undefined,
        originType,
        status,
        syncStatus,
        routerId,
        planId,
        page,
        limit: 50,
      });
      setData(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur lors du chargement des tickets.');
    } finally {
      setLoading(false);
    }
  }, [search, originType, status, syncStatus, routerId, planId, page]);

  useEffect(() => {
    fetchTickets();
  }, [fetchTickets]);

  const openDetail = async (ticket: AdminGlobalTicketItem, checkLive = false) => {
    setDetailModalOpen(true);
    if (checkLive) {
      setLiveLoading(true);
    } else {
      setDetailLoading(true);
      setDetailData(null);
    }
    try {
      const res = await adminCommerceService.getTicketDetail(ticket.id, {
        liveMikrotik: checkLive,
      });
      setDetailData(res);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Impossible de charger le détail du ticket.',
      });
    } finally {
      setDetailLoading(false);
      setLiveLoading(false);
    }
  };

  const handleConfirmAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    setActionSubmitting(true);
    setFeedback(null);
    try {
      const res =
        actionModal.mode === 'disable'
          ? await adminCommerceService.disableTicket(actionModal.ticket.id, actionReason)
          : await adminCommerceService.reactivateTicket(actionModal.ticket.id, actionReason);
      setFeedback({
        type: 'success',
        message: `${actionModal.ticket.code} : ${res.routerMessage}`,
      });
      setActionModal(null);
      setActionReason('');
      fetchTickets();
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Échec de l’opération sur le ticket.',
      });
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleExportCsv = () => {
    if (!data?.items.length) return;
    // Aucun mot de passe n'est exporté dans le fichier CSV global (règle de confidentialité)
    exportRowsToCsv(
      `tikwifi-tickets-global-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Code',
        'Mode',
        'Origine',
        'Statut',
        'Synchro MikroTik',
        'Forfait',
        'Tarif (FCFA)',
        'Routeur',
        'Zone',
        'Lot / Commande',
        'Date création',
        'Première connexion',
        'Expiration',
      ],
      data.items.map((t) => [
        t.code,
        t.voucherMode === 'vc' ? 'Voucher' : 'User+Pass',
        t.originType === 'online_direct' ? 'En ligne' : 'Lot physique',
        t.status,
        t.syncStatus,
        t.planName,
        t.priceAmountXOF,
        t.routerName,
        t.zoneName,
        t.orderReference || t.batchNumber,
        formatDate(t.createdAt),
        formatDate(t.firstLoginAt),
        formatDate(t.expiresAt),
      ])
    );
  };

  return (
    <div className="space-y-4" data-testid="global-tickets-tab">
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.message}</span>
          <button type="button" onClick={() => setFeedback(null)} className="font-bold ml-4">
            ×
          </button>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-3.5">
          <span className="text-[11px] font-bold uppercase text-slate-500">Total tickets</span>
          <div className="text-xl font-black text-slate-900 mt-0.5">
            {data?.summary.totalCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">
            {data?.summary.onlineCount ?? 0} en ligne • {data?.summary.physicalCount ?? 0} lots
          </div>
        </Card>
        <Card className="p-3.5">
          <span className="text-[11px] font-bold uppercase text-slate-500">Synchronisés MikroTik</span>
          <div className="text-xl font-black text-emerald-700 mt-0.5">
            {data?.summary.syncedCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">
            {data?.summary.syncErrorCount ?? 0} erreur(s) synchro
          </div>
        </Card>
        <Card className="p-3.5">
          <span className="text-[11px] font-bold uppercase text-slate-500">Disponibles / Actifs</span>
          <div className="text-xl font-black text-amber-600 mt-0.5">
            {(data?.summary.availableCount ?? 0) + (data?.summary.activeCount ?? 0)}
          </div>
          <div className="text-[11px] text-slate-500">
            {data?.summary.activeCount ?? 0} en session active
          </div>
        </Card>
        <Card className="p-3.5">
          <span className="text-[11px] font-bold uppercase text-slate-500">Désactivés</span>
          <div className="text-xl font-black text-slate-700 mt-0.5">
            {data?.summary.disabledCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500">Bloqués / retournés</div>
        </Card>
      </div>

      {/* Filtres */}
      <Card className="p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="lg:col-span-2">
            <Input
              placeholder="Rechercher par code, CMD-..., lot, téléphone..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              leftIcon={<Search className="w-4 h-4" />}
            />
          </div>
          <select
            value={originType}
            onChange={(e) => {
              setOriginType(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
          >
            <option value="all">Toutes origines</option>
            <option value="online_direct">Achat en ligne (MoneyFusion)</option>
            <option value="physical_batch">Lot physique</option>
          </select>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
          >
            <option value="all">Tous statuts</option>
            <option value="available">Disponible</option>
            <option value="active">Actif</option>
            <option value="exhausted">Épuisé</option>
            <option value="expired">Expiré</option>
            <option value="disabled">Désactivé</option>
          </select>
          <select
            value={routerId}
            onChange={(e) => {
              setRouterId(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
          >
            <option value="all">Tous les routeurs</option>
            {routers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <select
            value={planId}
            onChange={(e) => {
              setPlanId(e.target.value);
              setPage(1);
            }}
            className="h-10 px-3 rounded-xl border border-slate-200 text-xs bg-white"
          >
            <option value="all">Tous les forfaits</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">Synchro RouterOS :</span>
            {['all', 'synced', 'pending_create', 'sync_error', 'disabled_on_router'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setSyncStatus(s);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  syncStatus === s
                    ? 'bg-neutral-950 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {s === 'all' ? 'Tous' : s}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={handleExportCsv}
              disabled={!data?.items.length}
              leftIcon={<Download className="w-3.5 h-3.5" />}
            >
              Export CSV (sans mots de passe)
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={fetchTickets}
              disabled={loading}
              leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />}
            >
              Actualiser
            </Button>
          </div>
        </div>
      </Card>

      {error && (
        <div role="alert" className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">
          {error}
        </div>
      )}

      {/* Tableau global */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 uppercase text-[11px] text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Code &amp; Mode</th>
                <th className="px-4 py-3">Origine / Réf.</th>
                <th className="px-4 py-3">Forfait &amp; Routeur</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3">MikroTik</th>
                <th className="px-4 py-3">Création</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-amber-500" />
                    Chargement de l&apos;inventaire complet...
                  </td>
                </tr>
              ) : !data?.items.length ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Aucun ticket trouvé.
                  </td>
                </tr>
              ) : (
                data.items.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-mono font-bold text-slate-900">{t.code}</div>
                      <span className="text-[10px] font-semibold uppercase text-slate-500">
                        {t.voucherMode === 'vc' ? 'Voucher' : 'User + Pass'}
                      </span>
                    </td>
                    <td className="px-4 py-3 space-y-0.5">
                      <Badge
                        variant={t.originType === 'online_direct' ? 'yellow' : 'default'}
                        size="sm"
                      >
                        {t.originType === 'online_direct' ? 'En ligne' : 'Lot physique'}
                      </Badge>
                      <div className="font-mono text-[10px] text-slate-500">
                        {t.orderReference || t.batchNumber || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">
                        {t.planName} ({t.priceAmountXOF} FCFA)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {[t.routerName, t.zoneName].filter(Boolean).join(' • ') || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={
                          t.status === 'available'
                            ? 'success'
                            : t.status === 'active'
                              ? 'yellow'
                              : t.status === 'disabled'
                                ? 'error'
                                : 'default'
                        }
                        size="sm"
                      >
                        {t.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={
                          t.syncStatus === 'synced'
                            ? 'success'
                            : t.syncStatus === 'sync_error'
                              ? 'error'
                              : 'warning'
                        }
                        size="sm"
                      >
                        {t.syncStatus}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-[11px] text-slate-500">
                      {formatDate(t.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openDetail(t, false)}
                          leftIcon={<Eye className="w-3.5 h-3.5" />}
                        >
                          Détail
                        </Button>
                        {t.status !== 'disabled' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setActionModal({ mode: 'disable', ticket: t });
                              setActionReason('');
                            }}
                            className="border-rose-200 text-rose-700 hover:bg-rose-50"
                            title="Désactiver ce ticket sur Firestore et MikroTik"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setActionModal({ mode: 'reactivate', ticket: t });
                              setActionReason('');
                            }}
                            className="border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                            title="Réactiver ce ticket"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {data && data.totalPages > 1 && (
          <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span>
              Page {data.page} / {data.totalPages} ({data.total} tickets)
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Précédent
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= data.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Suivant
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Modale Détail + Inspection MikroTik réelle via mTLS */}
      <Modal
        isOpen={detailModalOpen}
        onClose={() => setDetailModalOpen(false)}
        title={`Ticket ${detailData?.ticket?.code || ''}`}
      >
        {detailLoading ? (
          <div className="py-8 text-center text-xs text-slate-500">Chargement...</div>
        ) : detailData?.ticket ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <span className="text-slate-400 block">Code</span>
                <strong className="font-mono text-sm text-slate-900">{detailData.ticket.code}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Origine / Mode</span>
                <strong>
                  {detailData.ticket.originType === 'online_direct' ? 'En ligne' : 'Lot physique'} •{' '}
                  {detailData.ticket.voucherMode === 'vc' ? 'Voucher' : 'User+Pass'}
                </strong>
              </div>
              <div>
                <span className="text-slate-400 block">Statut / Synchro</span>
                <strong>
                  {detailData.ticket.status} / {detailData.ticket.syncStatus}
                </strong>
              </div>
              <div>
                <span className="text-slate-400 block">Routeur</span>
                <strong>{detailData.ticket.routerName || '—'}</strong>
              </div>
              <div>
                <span className="text-slate-400 block">Commande / Lot</span>
                <strong className="font-mono">
                  {detailData.ticket.orderReference || detailData.ticket.batchNumber || '—'}
                </strong>
              </div>
              <div>
                <span className="text-slate-400 block">Client (tél.)</span>
                <strong className="font-mono">{detailData.ticket.buyerPhone || '—'}</strong>
              </div>
            </div>

            {/* Vérification temps réel sur MikroTik via mTLS Relay */}
            {detailData.ticket.targetRouterId && (
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Wifi className="w-4 h-4 text-emerald-600" />
                    <span>État réel sur MikroTik (via relais mTLS)</span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    isLoading={liveLoading}
                    onClick={() => openDetail(detailData.ticket, true)}
                    leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                  >
                    Vérifier en direct
                  </Button>
                </div>

                {detailData.liveMikrotik ? (
                  detailData.liveMikrotik.reachable ? (
                    <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-1">
                      <div className="flex items-center gap-1.5 font-bold">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        <span>
                          {detailData.liveMikrotik.existsOnRouter
                            ? detailData.liveMikrotik.disabledOnRouter
                              ? 'Présent sur MikroTik (DÉSACTIVÉ)'
                              : 'Présent et ACTIF sur MikroTik'
                            : 'Absent du routeur MikroTik'}
                        </span>
                      </div>
                      <div>Profil RouterOS : {detailData.liveMikrotik.profileOnRouter || '—'}</div>
                      {detailData.liveMikrotik.activeSession && (
                        <div className="font-semibold text-emerald-800">
                          Session active : IP {detailData.liveMikrotik.activeSession.address} • MAC{' '}
                          {detailData.liveMikrotik.activeSession.macAddress}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{detailData.liveMikrotik.error || 'Routeur injoignable.'}</span>
                    </div>
                  )
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Cliquez sur « Vérifier en direct » pour interroger le routeur MikroTik via le
                    relais mTLS.
                  </p>
                )}
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      {/* Modale confirmation Désactivation / Réactivation */}
      <Modal
        isOpen={Boolean(actionModal)}
        onClose={() => setActionModal(null)}
        title={
          actionModal?.mode === 'disable'
            ? `Désactiver le ticket ${actionModal.ticket.code}`
            : `Réactiver le ticket ${actionModal?.ticket.code || ''}`
        }
      >
        {actionModal && (
          <form onSubmit={handleConfirmAction} className="space-y-4 text-xs">
            <p className="text-slate-600 leading-relaxed">
              {actionModal.mode === 'disable'
                ? 'Cette opération va désactiver le compte Hotspot sur le routeur MikroTik (via relais mTLS), couper immédiatement toute session active et marquer le ticket comme désactivé dans Firestore.'
                : 'Cette opération va réactiver le compte Hotspot sur le routeur MikroTik (via relais mTLS) et remettre le ticket au statut disponible.'}
            </p>
            <Input
              label="Motif de l'opération (journalisé dans l'audit)"
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              placeholder={
                actionModal.mode === 'disable'
                  ? 'Ex: Perte déclarée, fraude suspectée...'
                  : 'Ex: Levée de blocage après vérification'
              }
              required
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setActionModal(null)}>
                Annuler
              </Button>
              <Button
                type="submit"
                variant={actionModal.mode === 'disable' ? 'black' : 'primary'}
                size="sm"
                isLoading={actionSubmitting}
              >
                {actionModal.mode === 'disable' ? 'Confirmer la désactivation' : 'Confirmer la réactivation'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
