import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  routerService,
  RouterMonitoringOverview,
  MikrotikInterfaceTraffic,
  RouterPurchaseJourneyReadiness,
  MikrotikActiveSession,
} from '@/services/routerService';
import { isServerOrQuotaError } from '@/services/pollingBackoff';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import {
  ArrowLeft,
  RefreshCw,
  Wifi,
  Users,
  AlertTriangle,
  Layers,
  Router as RouterIcon,
  ShoppingCart,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  Ticket,
  WifiOff,
} from 'lucide-react';

// Icônes vectorielles standard auto-contenues
const ActivityIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
  </svg>
);

const CpuIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <rect x="9" y="9" width="6" height="6" />
    <path d="M15 2v2M9 2v2M20 15h2M20 9h2M9 20v2M15 20v2M2 9h2M2 15h2" />
  </svg>
);

const HardDriveIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="22" y1="12" x2="2" y2="12" />
    <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    <line x1="6" y1="16" x2="6.01" y2="16" />
    <line x1="10" y1="16" x2="10.01" y2="16" />
  </svg>
);

const ClockIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <polyline points="12 6 12 12 16 14" />
  </svg>
);

const ArrowDownIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="5" x2="12" y2="19" />
    <polyline points="19 12 12 19 5 12" />
  </svg>
);

const ArrowUpIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="12" y1="19" x2="12" y2="5" />
    <polyline points="5 12 12 5 19 12" />
  </svg>
);

const ServerIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="2" width="20" height="8" rx="2" ry="2" />
    <rect x="2" y="14" width="20" height="8" rx="2" ry="2" />
    <line x1="6" y1="6" x2="6.01" y2="6" />
    <line x1="6" y1="18" x2="6.01" y2="18" />
  </svg>
);

// ============================================================================
// Utilitaires de formatage
// ============================================================================

function formatBits(bps: number): string {
  if (bps === 0) return '0 bit/s';
  if (bps < 1000) return `${bps} bit/s`;
  if (bps < 1000 * 1000) return `${(bps / 1000).toFixed(1)} Kbit/s`;
  if (bps < 1000 * 1000 * 1000) return `${(bps / (1000 * 1000)).toFixed(2)} Mbit/s`;
  return `${(bps / (1000 * 1000 * 1000)).toFixed(2)} Gbit/s`;
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || isNaN(bytes)) return 'N/A';
  if (bytes === 0) return '0 o';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Go`;
}

function formatSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || isNaN(seconds)) return 'N/A';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (d > 0) return `${d}j ${h}h ${m}m ${s}s`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

// Point d'historique de trafic
interface TrafficDataPoint {
  timeLabel: string;
  rxBps: number;
  txBps: number;
}

export function AdminRouterMonitoringPage(): React.JSX.Element {
  const { id } = useParams<{ id: string }>();

  const [overview, setOverview] = useState<RouterMonitoringOverview | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);

  // Interface réseau sous surveillance
  const [selectedInterface, setSelectedInterface] = useState<string>('');
  const [currentTraffic, setCurrentTraffic] = useState<MikrotikInterfaceTraffic | null>(null);
  const [trafficHistory, setTrafficHistory] = useState<TrafficDataPoint[]>([]);
  const [trafficError, setTrafficError] = useState<string | null>(null);

  // Parcours d'achat Walled Garden state (Mission 05.20-D)
  const [readiness, setReadiness] = useState<RouterPurchaseJourneyReadiness | null>(null);
  const [readinessLoading, setReadinessLoading] = useState<boolean>(false);

  // Déconnexion de session Hotspot active via Relais mTLS
  const [sessionToDisconnect, setSessionToDisconnect] = useState<MikrotikActiveSession | null>(null);
  const [disconnectReason, setDisconnectReason] = useState<string>('');
  const [disconnectLoading, setDisconnectLoading] = useState<boolean>(false);
  const [hotspotFeedback, setHotspotFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const fetchReadiness = useCallback(async () => {
    if (!id) return;
    setReadinessLoading(true);
    try {
      const res = await routerService.checkPurchaseJourneyReadiness(id);
      setReadiness(res);
    } catch {
      // Silencieux si indisponible
    } finally {
      setReadinessLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchReadiness();
  }, [fetchReadiness]);

  // Verrous pour éviter les requêtes concurrentes en boucle
  const isFetchingOverviewRef = useRef<boolean>(false);
  const isFetchingTrafficRef = useRef<boolean>(false);

  // --------------------------------------------------------------------------
  // 1. Récupération de la vue d'ensemble (toutes les 5 secondes si auto-refresh)
  // --------------------------------------------------------------------------
  const fetchOverview = useCallback(
    async (isManual = false) => {
      if (!id || isFetchingOverviewRef.current) return;
      isFetchingOverviewRef.current = true;

      if (isManual) {
        setRefreshing(true);
      }

      try {
        const data = await routerService.getMonitoringOverview(id);
        setOverview(data);
        setError(null);
        setLastUpdated(new Date());

        // Sélectionner une interface par défaut si non définie
        if (data.interfaces.length > 0 && !selectedInterface) {
          // Préférer une interface running ou la première disponible
          const defaultIface =
            data.interfaces.find((i) => i.running && !i.disabled) || data.interfaces[0];
          setSelectedInterface(defaultIface.name);
        }
      } catch (err: any) {
        const msg =
          err?.response?.data?.error?.message ||
          err?.message ||
          'Impossible de joindre le routeur MikroTik';
        setError(msg);
        if (isServerOrQuotaError(err)) {
          setAutoRefresh(false);
        }
      } finally {
        isFetchingOverviewRef.current = false;
        setLoading(false);
        if (isManual) {
          setRefreshing(false);
        }
      }
    },
    [id, selectedInterface]
  );

  // --------------------------------------------------------------------------
  // 2. Récupération du trafic temps réel (toutes les 2 secondes si interface choisie)
  // --------------------------------------------------------------------------
  const fetchTraffic = useCallback(async () => {
    if (!id || !selectedInterface || isFetchingTrafficRef.current) return;
    isFetchingTrafficRef.current = true;

    try {
      const traffic = await routerService.getMonitoringTraffic(id, selectedInterface);
      setCurrentTraffic(traffic);
      setTrafficError(null);

      const now = new Date();
      const timeLabel = `${String(now.getHours()).padStart(2, '0')}:${String(
        now.getMinutes()
      ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

      setTrafficHistory((prev) => {
        const next = [
          ...prev,
          {
            timeLabel,
            rxBps: traffic.rxBitsPerSecond,
            txBps: traffic.txBitsPerSecond,
          },
        ];
        // Conserver les 30 derniers points de mesure
        return next.length > 30 ? next.slice(next.length - 30) : next;
      });
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ||
        err?.message ||
        'Échec de la lecture du trafic réseau';
      setTrafficError(msg);
      if (isServerOrQuotaError(err)) {
        setAutoRefresh(false);
      }
    } finally {
      isFetchingTrafficRef.current = false;
    }
  }, [id, selectedInterface]);

  // Réinitialiser l'historique quand l'interface change
  useEffect(() => {
    setTrafficHistory([]);
    setCurrentTraffic(null);
    if (selectedInterface) {
      fetchTraffic();
    }
  }, [selectedInterface, fetchTraffic]);

  // Initialisation au montage
  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  // Boucle d'actualisation automatique de l'overview (5s, en pause quand l'onglet est masqué)
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchOverview(false);
    }, 5000);
    return () => clearInterval(interval);
  }, [autoRefresh, fetchOverview]);

  // Boucle d'actualisation rapide du trafic TX/RX (2s, en pause quand l'onglet est masqué)
  useEffect(() => {
    if (!autoRefresh || !selectedInterface) return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchTraffic();
    }, 2000);
    return () => clearInterval(interval);
  }, [autoRefresh, selectedInterface, fetchTraffic]);

  // --------------------------------------------------------------------------
  // Rendu de l'état de chargement initial
  // --------------------------------------------------------------------------
  if (loading && !overview) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4">
        <RefreshCw className="w-10 h-10 text-amber-500 animate-spin" />
        <h2 className="text-base font-semibold text-slate-700">
          Interrogation de l&apos;API RouterOS en direct...
        </h2>
        <p className="text-xs text-slate-400">
          Établissement du transport TCP et lecture des métriques réelles du MikroTik
        </p>
      </div>
    );
  }

  const router = overview?.router;
  const res = overview?.resources;
  const interfaces = overview?.interfaces || [];
  const hotspot = overview?.hotspot;

  // Calcul du statut de connexion
  const isOnline = router?.status === 'online';
  const statusVariant = isOnline
    ? 'success'
    : router?.status === 'unreachable'
    ? 'error'
    : 'warning';

  // Interface active actuellement dans la liste
  const selectedIfaceObj = interfaces.find((i) => i.name === selectedInterface);

  const handleConfirmDisconnect = async () => {
    if (!id || !sessionToDisconnect) return;
    setDisconnectLoading(true);
    setHotspotFeedback(null);
    try {
      await routerService.disconnectHotspotSession(
        id,
        sessionToDisconnect.id,
        disconnectReason.trim() || undefined
      );
      setHotspotFeedback({
        type: 'success',
        message: `Session Hotspot "${sessionToDisconnect.user}" (${sessionToDisconnect.address}) déconnectée sur ${router?.name || 'le routeur'}.`,
      });
      setSessionToDisconnect(null);
      setDisconnectReason('');
      await fetchOverview(true);
    } catch (err: any) {
      setHotspotFeedback({
        type: 'error',
        message: err?.message || 'Échec de la déconnexion de la session Hotspot.',
      });
    } finally {
      setDisconnectLoading(false);
    }
  };

  const transportLabel =
    router?.connectionMode === 'gateway'
      ? 'Passerelle distante'
      : router?.connectionMode === 'direct'
        ? 'TCP Direct'
        : 'Relais mTLS → SSTP';

  return (
    <div className="space-y-6 pb-12">
      {/* -------------------------------------------------------------------- */}
      {/* EN-TÊTE ET ACTIONS                                                   */}
      {/* -------------------------------------------------------------------- */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Link
              to="/admin/routers"
              className="inline-flex items-center text-xs font-semibold text-slate-500 hover:text-amber-600 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 mr-1" />
              Retour aux Routeurs
            </Link>
            <span className="text-xs text-slate-300">/</span>
            <span className="text-xs text-slate-400">Supervision en direct</span>
          </div>

          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center font-bold">
              <ActivityIcon className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-bold text-slate-900">
                  {router?.name || 'Routeur MikroTik'}
                </h1>
                <Badge variant={statusVariant} size="sm">
                  {isOnline ? 'ONLINE' : router?.status?.toUpperCase() || 'OFFLINE'}
                </Badge>
                {res?.identity && (
                  <span className="px-2 py-0.5 rounded text-xs font-mono bg-slate-100 text-slate-700 border border-slate-200">
                    Identity : {res.identity}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded text-xs font-semibold bg-blue-50 text-blue-800 border border-blue-200">
                  {transportLabel}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Hôte : <span className="font-mono">{router?.ipAddress}</span>:{router?.apiPort || 8728}
                {res?.boardName && (
                  <>
                    {' '}• Matériel : <span className="font-medium text-slate-700">{res.boardName}</span>
                  </>
                )}
                {res?.version && (
                  <>
                    {' '}• RouterOS <span className="font-semibold text-slate-700">{res.version}</span>
                  </>
                )}
              </p>
            </div>
          </div>
        </div>

        {/* Contrôles de rafraîchissement & liens rapides */}
        <div className="flex flex-wrap items-center gap-2">
          {id && (
            <>
              <Link to={`/admin/walled-garden/${id}`}>
                <Button size="sm" variant="outline" className="text-xs border-slate-200">
                  <ShieldCheck className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                  Wallet Garden
                </Button>
              </Link>
              <Link to={`/admin/online-tickets/${id}`}>
                <Button size="sm" variant="outline" className="text-xs border-slate-200">
                  <Ticket className="w-3.5 h-3.5 mr-1 text-amber-600" />
                  Tickets en ligne
                </Button>
              </Link>
            </>
          )}
          <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer bg-white px-3 py-2 rounded-lg border border-slate-200 shadow-sm">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded text-amber-500 focus:ring-amber-400 h-4 w-4"
            />
            <span className="font-medium">Actualisation auto (5s)</span>
            {autoRefresh && (
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            )}
          </label>

          <Button
            size="sm"
            variant="outline"
            onClick={() => fetchOverview(true)}
            disabled={refreshing}
            className="text-xs border-slate-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Actualisation...' : 'Actualiser maintenant'}
          </Button>
        </div>
      </div>

      {/* Message d'erreur / Avertissement de coupure */}
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-600 mt-0.5 shrink-0" />
          <div className="flex-1 text-xs">
            <h4 className="font-bold text-rose-900 mb-0.5">Communication RouterOS interrompue</h4>
            <p className="text-rose-700">{error}</p>
            <p className="text-rose-500 mt-1">
              Dernière communication réussie :{' '}
              {lastUpdated ? lastUpdated.toLocaleTimeString('fr-FR') : 'Inconnue'}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => fetchOverview(true)}
            className="text-xs bg-white text-rose-700 border-rose-300 hover:bg-rose-100"
          >
            Réessayer
          </Button>
        </div>
      )}

      {/* -------------------------------------------------------------------- */}
      {/* 1. RESSOURCES MATÉRIELLES (Cartes CPU, RAM, Stockage, Uptime)        */}
      {/* -------------------------------------------------------------------- */}
      <div>
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
          Ressources matérielles réelles
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* CARTE 1: CPU */}
          <Card className="p-4 bg-white border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                  <CpuIcon className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-slate-700">Charge CPU</span>
              </div>
              <span
                className={`text-lg font-bold font-mono ${
                  (res?.cpuLoad || 0) > 80
                    ? 'text-rose-600'
                    : (res?.cpuLoad || 0) > 50
                    ? 'text-amber-600'
                    : 'text-emerald-600'
                }`}
              >
                {res?.cpuLoad ?? 0} %
              </span>
            </div>
            <div className="mt-3">
              <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${
                    (res?.cpuLoad || 0) > 80
                      ? 'bg-rose-500'
                      : (res?.cpuLoad || 0) > 50
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, res?.cpuLoad || 0))}%` }}
                />
              </div>
              <div className="flex justify-between items-center text-[11px] text-slate-400 mt-2">
                <span>{res?.cpuFrequencyMHz ? `${res.cpuFrequencyMHz} MHz` : 'Fréquence N/A'}</span>
                <span>{res?.cpuCount ? `${res.cpuCount} c&oelig;ur(s)` : '1 c&oelig;ur'}</span>
              </div>
            </div>
          </Card>

          {/* CARTE 2: RAM */}
          <Card className="p-4 bg-white border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
                  <ServerIcon className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-slate-700">Mémoire RAM</span>
              </div>
              <span className="text-lg font-bold font-mono text-purple-700">
                {res?.memoryUsagePercent ?? 0} %
              </span>
            </div>
            <div className="mt-3">
              <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                <div
                  className="h-full bg-purple-500 transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(0, res?.memoryUsagePercent || 0))}%` }}
                />
              </div>
              <div className="flex justify-between items-center text-[11px] text-slate-500 mt-2 font-mono">
                <span>Utilisé : {formatBytes(res?.usedMemoryBytes)}</span>
                <span>Total : {formatBytes(res?.totalMemoryBytes)}</span>
              </div>
            </div>
          </Card>

          {/* CARTE 3: STOCKAGE (HDD / Flash) */}
          <Card className="p-4 bg-white border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <HardDriveIcon className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-slate-700">Stockage Flash</span>
              </div>
              <span className="text-lg font-bold font-mono text-indigo-700">
                {res?.hddUsagePercent !== null && res?.hddUsagePercent !== undefined
                  ? `${res.hddUsagePercent} %`
                  : 'N/A'}
              </span>
            </div>
            <div className="mt-3">
              <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                <div
                  className="h-full bg-indigo-500 transition-all duration-500"
                  style={{
                    width: `${Math.min(100, Math.max(0, res?.hddUsagePercent || 0))}%`,
                  }}
                />
              </div>
              <div className="flex justify-between items-center text-[11px] text-slate-500 mt-2 font-mono">
                <span>Libre : {formatBytes(res?.freeHddBytes)}</span>
                <span>Total : {formatBytes(res?.totalHddBytes)}</span>
              </div>
            </div>
          </Card>

          {/* CARTE 4: UPTIME */}
          <Card className="p-4 bg-white border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <ClockIcon className="w-4 h-4" />
                </div>
                <span className="text-xs font-semibold text-slate-700">Disponibilité</span>
              </div>
              <Badge variant="outline" size="sm">
                Uptime
              </Badge>
            </div>
            <div className="mt-3">
              <div className="text-base font-bold font-mono text-slate-900 truncate">
                {res?.uptimeFormatted || formatSeconds(res?.uptimeSeconds) || '0s'}
              </div>
              <div className="flex justify-between items-center text-[11px] text-slate-400 mt-2">
                <span>Arch. : {res?.architecture || 'N/A'}</span>
                <span>Dernier synchro : {lastUpdated ? lastUpdated.toLocaleTimeString('fr-FR') : '-'}</span>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* -------------------------------------------------------------------- */}
      {/* 2. SUPERVISION DU TRAFIC TX / RX (Section prioritaire)               */}
      {/* -------------------------------------------------------------------- */}
      <Card className="p-5 bg-white border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <ActivityIcon className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Trafic réseau en temps réel (/interface/monitor-traffic)
              </h3>
              <p className="text-xs text-slate-400">
                Mesures RouterOS en direct échantillonnées toutes les 2 secondes
              </p>
            </div>
          </div>

          {/* Sélecteur d'interface */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-600 shrink-0">
              Interface surveillée :
            </span>
            <select
              value={selectedInterface}
              onChange={(e) => setSelectedInterface(e.target.value)}
              className="text-xs font-semibold font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              {interfaces.map((iface) => (
                <option key={iface.id || iface.name} value={iface.name}>
                  {iface.name} ({iface.type}) {iface.running ? '• RUNNING' : '• DOWN'}
                </option>
              ))}
            </select>
          </div>
        </div>

        {trafficError && (
          <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
            {trafficError}
          </div>
        )}

        {/* Compteurs instantanés TX & RX */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-5">
          {/* RX Rate */}
          <div className="p-3.5 bg-emerald-50/60 border border-emerald-100 rounded-xl">
            <div className="flex items-center justify-between text-xs text-emerald-800 mb-1">
              <span className="font-semibold flex items-center gap-1">
                <ArrowDownIcon className="w-3.5 h-3.5 text-emerald-600" />
                Débit Entrant (RX)
              </span>
              <span className="text-[10px] font-mono text-emerald-600">Instantané</span>
            </div>
            <div className="text-xl font-bold font-mono text-emerald-700">
              {formatBits(currentTraffic?.rxBitsPerSecond || 0)}
            </div>
            <div className="text-[11px] text-emerald-600/80 mt-1 font-mono">
              {currentTraffic?.rxPacketsPerSecond || 0} paquets/s
            </div>
          </div>

          {/* TX Rate */}
          <div className="p-3.5 bg-amber-50/60 border border-amber-100 rounded-xl">
            <div className="flex items-center justify-between text-xs text-amber-800 mb-1">
              <span className="font-semibold flex items-center gap-1">
                <ArrowUpIcon className="w-3.5 h-3.5 text-amber-600" />
                Débit Sortant (TX)
              </span>
              <span className="text-[10px] font-mono text-amber-600">Instantané</span>
            </div>
            <div className="text-xl font-bold font-mono text-amber-700">
              {formatBits(currentTraffic?.txBitsPerSecond || 0)}
            </div>
            <div className="text-[11px] text-amber-600/80 mt-1 font-mono">
              {currentTraffic?.txPacketsPerSecond || 0} paquets/s
            </div>
          </div>

          {/* Total RX Cumulé */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="text-xs text-slate-500 font-semibold mb-1">RX Cumulé ({selectedInterface})</div>
            <div className="text-lg font-bold font-mono text-slate-800">
              {formatBytes(selectedIfaceObj?.rxBytes)}
            </div>
            <div className="text-[11px] text-slate-400 mt-1 font-mono">
              {selectedIfaceObj?.rxPackets ? `${selectedIfaceObj.rxPackets.toLocaleString()} paquets` : '-'}
            </div>
          </div>

          {/* Total TX Cumulé */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="text-xs text-slate-500 font-semibold mb-1">TX Cumulé ({selectedInterface})</div>
            <div className="text-lg font-bold font-mono text-slate-800">
              {formatBytes(selectedIfaceObj?.txBytes)}
            </div>
            <div className="text-[11px] text-slate-400 mt-1 font-mono">
              {selectedIfaceObj?.txPackets ? `${selectedIfaceObj.txPackets.toLocaleString()} paquets` : '-'}
            </div>
          </div>
        </div>

        {/* Graphique SVG dynamique des débits TX / RX */}
        <div className="mt-6 pt-4 border-t border-slate-100">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-4 text-xs font-semibold">
              <span className="flex items-center gap-1.5 text-emerald-700">
                <span className="w-3 h-3 rounded-full bg-emerald-500 inline-block" />
                RX (Trafic Entrant)
              </span>
              <span className="flex items-center gap-1.5 text-amber-700">
                <span className="w-3 h-3 rounded-full bg-amber-500 inline-block" />
                TX (Trafic Sortant)
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              Historique local (30 derniers échantillons)
            </span>
          </div>

          {/* Rendu graphique vectoriel auto-adaptatif */}
          <div className="w-full h-48 bg-slate-900 rounded-xl p-3 relative overflow-hidden flex flex-col justify-between">
            {trafficHistory.length < 2 ? (
              <div className="flex flex-col items-center justify-center h-full text-slate-400 text-xs space-y-1">
                <RefreshCw className="w-5 h-5 animate-spin text-amber-400" />
                <span>Acquisition des premières trames RouterOS sur {selectedInterface}...</span>
              </div>
            ) : (
              <RealtimeTrafficSvgChart data={trafficHistory} />
            )}
          </div>
        </div>
      </Card>

      {/* -------------------------------------------------------------------- */}
      {/* 3. TABLEAU DES INTERFACES RÉSEAU (/interface/print)                  */}
      {/* -------------------------------------------------------------------- */}
      <Card className="p-5 bg-white border border-slate-200 shadow-sm">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <RouterIcon className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Interfaces Réseau Détectées ({interfaces.length})
              </h3>
              <p className="text-xs text-slate-400">
                Inventaire physique et virtuel extrait directement de RouterOS (/interface/print)
              </p>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3">Nom</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">État</th>
                <th className="py-2.5 px-3">MAC Address</th>
                <th className="py-2.5 px-3">MTU</th>
                <th className="py-2.5 px-3 text-right">RX Cumulé</th>
                <th className="py-2.5 px-3 text-right">TX Cumulé</th>
                <th className="py-2.5 px-3">Commentaire</th>
                <th className="py-2.5 px-3 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {interfaces.map((iface) => {
                const isSelected = iface.name === selectedInterface;
                return (
                  <tr
                    key={iface.id || iface.name}
                    className={`hover:bg-slate-50/80 transition-colors ${
                      isSelected ? 'bg-amber-50/40 font-semibold' : ''
                    }`}
                  >
                    <td className="py-3 px-3 font-mono font-medium text-slate-900 flex items-center gap-2">
                      {iface.type === 'wlan' ? (
                        <Wifi className="w-3.5 h-3.5 text-blue-500" />
                      ) : iface.type === 'bridge' ? (
                        <Layers className="w-3.5 h-3.5 text-purple-500" />
                      ) : (
                        <RouterIcon className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      {iface.name}
                      {isSelected && (
                        <span className="text-[10px] font-sans px-1.5 py-0.2 rounded bg-amber-200 text-amber-900 font-bold">
                          Actif
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600">{iface.type}</td>
                    <td className="py-3 px-3">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          iface.running
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {iface.running ? 'RUNNING' : 'DOWN'}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-500">
                      {iface.macAddress || '-'}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600">{iface.mtu}</td>
                    <td className="py-3 px-3 font-mono text-right text-emerald-700">
                      {formatBytes(iface.rxBytes)}
                    </td>
                    <td className="py-3 px-3 font-mono text-right text-amber-700">
                      {formatBytes(iface.txBytes)}
                    </td>
                    <td className="py-3 px-3 text-slate-500 italic max-w-xs truncate">
                      {iface.comment || '-'}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <Button
                        size="sm"
                        variant={isSelected ? 'primary' : 'outline'}
                        onClick={() => setSelectedInterface(iface.name)}
                        className="text-[11px] h-7 px-2.5"
                      >
                        {isSelected ? 'Surveillée' : 'Surveiller'}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* -------------------------------------------------------------------- */}
      {/* 4. SUPERVISION & CONTRÔLE DU SERVICE HOTSPOT (Relais mTLS)           */}
      {/* -------------------------------------------------------------------- */}
      <Card className="p-5 bg-white border border-slate-200 shadow-sm">
        {hotspotFeedback && (
          <div
            className={`mb-4 p-3 rounded-xl border text-xs flex items-center justify-between ${
              hotspotFeedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <span>{hotspotFeedback.message}</span>
            <button
              onClick={() => setHotspotFeedback(null)}
              className="font-bold underline ml-3"
            >
              Fermer
            </button>
          </div>
        )}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Supervision Hotspot RouterOS
              </h3>
              <p className="text-xs text-slate-400">
                Données temps réel issues de /ip/hotspot/active et /ip/hotspot/user
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <span className="text-slate-500">Profils : </span>
              <span className="font-bold text-slate-800">{hotspot?.profilesCount ?? 0}</span>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-xs">
              <span className="text-blue-700">Utilisateurs configurés : </span>
              <span className="font-bold text-blue-900">{hotspot?.configuredUsersCount ?? 0}</span>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs">
              <span className="text-emerald-700">Sessions actives connectées : </span>
              <span className="font-bold text-emerald-900">{hotspot?.activeSessionsCount ?? 0}</span>
            </div>
          </div>
        </div>

        {/* Tableau des sessions actives */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3">Utilisateur (Ticket)</th>
                <th className="py-2.5 px-3">Adresse IP</th>
                <th className="py-2.5 px-3">Adresse MAC</th>
                <th className="py-2.5 px-3">Durée session</th>
                <th className="py-2.5 px-3">Temps restant</th>
                <th className="py-2.5 px-3 text-right">Données In</th>
                <th className="py-2.5 px-3 text-right">Données Out</th>
                <th className="py-2.5 px-3">Authentifié via</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(!hotspot?.activeSessions || hotspot.activeSessions.length === 0) ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400">
                    <div className="flex flex-col items-center justify-center space-y-1">
                      <Users className="w-6 h-6 text-slate-300 mb-1" />
                      <span className="font-medium text-slate-600">
                        Aucun utilisateur Hotspot actif connecté
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Dès qu&apos;un client se connecte via le portail captif, sa session apparaîtra ici en temps réel.
                      </span>
                    </div>
                  </td>
                </tr>
              ) : (
                hotspot.activeSessions.map((session) => (
                  <tr key={session.id || session.user} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-3 font-mono font-bold text-slate-900">
                      {session.user}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600">{session.address}</td>
                    <td className="py-3 px-3 font-mono text-slate-500">{session.macAddress}</td>
                    <td className="py-3 px-3 font-mono text-slate-700">
                      {formatSeconds(session.uptimeSeconds)}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-700">
                      {session.sessionTimeLeftSeconds !== null
                        ? formatSeconds(session.sessionTimeLeftSeconds)
                        : 'Illimité'}
                    </td>
                    <td className="py-3 px-3 font-mono text-right text-emerald-700">
                      {formatBytes(session.bytesIn)}
                    </td>
                    <td className="py-3 px-3 font-mono text-right text-amber-700">
                      {formatBytes(session.bytesOut)}
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-500">
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px]">
                        {session.loginBy || 'standard'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSessionToDisconnect(session);
                          setDisconnectReason('');
                        }}
                        className="text-[11px] h-7 px-2 text-rose-700 border-rose-200 hover:bg-rose-50"
                      >
                        <WifiOff className="w-3 h-3 mr-1" />
                        Déconnecter
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modale de confirmation de déconnexion Hotspot */}
      <Modal
        isOpen={Boolean(sessionToDisconnect)}
        onClose={() => {
          if (!disconnectLoading) {
            setSessionToDisconnect(null);
            setDisconnectReason('');
          }
        }}
        title="Déconnecter la session Hotspot active"
        description="Cette action coupe immédiatement la session réseau sur le routeur MikroTik via le relais mTLS et est enregistrée dans le journal d'audit."
        size="sm"
      >
        {sessionToDisconnect && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs space-y-1">
              <div className="font-bold text-rose-900">
                Utilisateur / Ticket : <span className="font-mono">{sessionToDisconnect.user}</span>
              </div>
              <div className="text-rose-800 font-mono">
                IP : {sessionToDisconnect.address} • MAC : {sessionToDisconnect.macAddress}
              </div>
              <div className="text-rose-700 font-mono text-[11px]">
                ID session RouterOS : {sessionToDisconnect.id}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Motif de la déconnexion (optionnel)
              </label>
              <Input
                value={disconnectReason}
                onChange={(e) => setDisconnectReason(e.target.value)}
                placeholder="Ex: Demande client, suspicion de partage, maintenance..."
                className="text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button
                size="sm"
                variant="outline"
                disabled={disconnectLoading}
                onClick={() => {
                  setSessionToDisconnect(null);
                  setDisconnectReason('');
                }}
              >
                Annuler
              </Button>
              <Button
                size="sm"
                disabled={disconnectLoading}
                onClick={handleConfirmDisconnect}
                className="bg-rose-600 hover:bg-rose-700 text-white font-bold"
              >
                <WifiOff className="w-3.5 h-3.5 mr-1.5" />
                {disconnectLoading ? 'Déconnexion...' : 'Confirmer la déconnexion'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* -------------------------------------------------------------------- */}
      {/* 4.5. PARCOURS D'ACHAT & WALLED GARDEN (Mission 05.20-D)               */}
      {/* -------------------------------------------------------------------- */}
      <Card className="p-5 bg-white border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-100 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <ShoppingCart className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Parcours d&apos;Achat & Walled Garden
                </h3>
                {readiness && (
                  <Badge
                    variant={
                      readiness.status === 'ready'
                        ? 'success'
                        : readiness.status === 'incomplete'
                        ? 'warning'
                        : 'error'
                    }
                    size="sm"
                  >
                    {readiness.statusLabel}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-slate-400">
                Autorisations Hotspot permettant aux visiteurs non connectés d&apos;acheter des forfaits en ligne
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={fetchReadiness}
              disabled={readinessLoading}
              className="text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${readinessLoading ? 'animate-spin' : ''}`} />
              {readinessLoading ? 'Vérification...' : 'Vérifier maintenant'}
            </Button>
          </div>
        </div>

        {readiness ? (
          <div className="space-y-4">
            {/* Explication non-technique */}
            <div
              className={`p-3.5 rounded-xl border flex items-start gap-3 ${
                readiness.status === 'ready'
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                  : readiness.status === 'incomplete'
                  ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                  : 'bg-rose-50/70 border-rose-200 text-rose-950'
              }`}
            >
              <div className="mt-0.5">
                {readiness.status === 'ready' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                ) : readiness.status === 'incomplete' ? (
                  <AlertTriangle className="w-5 h-5 text-amber-600" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-600" />
                )}
              </div>
              <div className="flex-1 text-xs">
                <span className="font-bold block">
                  {readiness.status === 'ready'
                    ? 'Routeur prêt pour la vente'
                    : readiness.status === 'incomplete'
                    ? 'Autorisations partielles (synchronisation requise)'
                    : 'Accès au portail de vente bloqué'}
                </span>
                <p className="mt-1 leading-relaxed opacity-90">{readiness.humanExplanation}</p>
              </div>
            </div>

            {/* Statistiques clés */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
              <div className="p-2 rounded-lg bg-slate-50 border border-slate-200/60">
                <span className="text-[10px] text-slate-400 font-semibold block uppercase">Règles requises</span>
                <span className="text-base font-bold text-slate-800">{readiness.summary.totalRequired}</span>
              </div>
              <div className="p-2 rounded-lg bg-emerald-50/60 border border-emerald-200/60">
                <span className="text-[10px] text-emerald-600 font-semibold block uppercase">En place</span>
                <span className="text-base font-bold text-emerald-700">{readiness.summary.presentCount}</span>
              </div>
              <div className="p-2 rounded-lg bg-amber-50/60 border border-amber-200/60">
                <span className="text-[10px] text-amber-600 font-semibold block uppercase">Manquantes</span>
                <span className="text-base font-bold text-amber-700">{readiness.summary.missingCount}</span>
              </div>
              <div className="p-2 rounded-lg bg-rose-50/60 border border-rose-200/60">
                <span className="text-[10px] text-rose-600 font-semibold block uppercase">Conflits</span>
                <span className="text-base font-bold text-rose-700">{readiness.summary.conflictCount}</span>
              </div>
            </div>

            {/* Tableau des destinations */}
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden bg-white text-xs">
              {readiness.details.map((item, idx) => (
                <div key={idx} className="p-2.5 px-3 flex items-center justify-between hover:bg-slate-50/50">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-800">{item.categoryLabel}</span>
                      <span className="font-mono text-[11px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded">
                        {item.host}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400 block mt-0.5">{item.description}</span>
                  </div>
                  <Badge
                    variant={
                      item.status === 'allowed'
                        ? 'success'
                        : item.status === 'missing'
                        ? 'warning'
                        : item.status === 'divergent'
                        ? 'outline'
                        : 'error'
                    }
                    size="sm"
                  >
                    {item.statusLabel}
                  </Badge>
                </div>
              ))}
            </div>

            {/* Incohérences éventuelles */}
            {readiness.detectedIssues.length > 0 && (
              <div className="space-y-1.5">
                {readiness.detectedIssues.map((issue, idx) => (
                  <div
                    key={idx}
                    className={`p-2.5 rounded-lg border text-xs ${
                      issue.severity === 'error'
                        ? 'bg-rose-50 border-rose-200 text-rose-900'
                        : issue.severity === 'warning'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-blue-50 border-blue-200 text-blue-900'
                    }`}
                  >
                    <span className="font-bold">{issue.message} </span>
                    <span className="opacity-80">{issue.actionableAdvice}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-slate-400">
            {readinessLoading ? 'Contrôle en cours...' : 'Cliquez sur "Vérifier maintenant" pour auditer le parcours d\'achat.'}
          </div>
        )}
      </Card>

      {/* -------------------------------------------------------------------- */}
      {/* 5. DÉTAILS TECHNIQUES COMPLÉMENTAIRES                                */}
      {/* -------------------------------------------------------------------- */}
      <Card className="p-4 bg-slate-50 border border-slate-200">
        <div className="flex items-center gap-2 mb-2 text-xs font-bold text-slate-700">
          <ServerIcon className="w-4 h-4 text-slate-500" />
          Fiche technique d&apos;interconnexion TikWiFi
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <span className="text-slate-400 block text-[11px]">Identifiant TikWiFi</span>
            <span className="font-mono text-slate-700 font-semibold">{router?.id}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[11px]">Identity RouterOS</span>
            <span className="font-mono text-slate-700 font-semibold">{res?.identity || 'N/A'}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[11px]">Modèle matériel</span>
            <span className="font-semibold text-slate-700">{res?.boardName || router?.model || 'N/A'}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[11px]">Version RouterOS</span>
            <span className="font-semibold text-slate-700">{res?.version || 'N/A'}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[11px]">Architecture CPU</span>
            <span className="font-mono text-slate-700">{res?.architecture || 'N/A'}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[11px]">Protocole API</span>
            <span className="font-mono text-slate-700">TCP Binary / Port {router?.apiPort || 8728}</span>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ============================================================================
// Composant Graphique SVG Débit Réseau en Temps Réel
// ============================================================================

interface ChartPoint {
  x: number;
  y: number;
}

/**
 * Construit un tracé SVG fluide en spline cubique monotone (Fritsch-Carlson)
 * afin d'éliminer l'effet « dent de scie » tout en empêchant tout dépassement
 * sous la ligne 0 bit/s ou au-dessus de l'échelle maxY.
 */
function buildSmoothMonotonePaths(
  points: ChartPoint[],
  baselineY: number,
  minY: number
): { linePath: string; areaPath: string } {
  const n = points.length;
  if (n === 0) return { linePath: '', areaPath: '' };

  const fmt = (v: number) => v.toFixed(2);
  const clampY = (y: number) => Math.min(baselineY, Math.max(minY, y));

  if (n === 1) {
    const p = points[0];
    return {
      linePath: `M ${fmt(p.x)},${fmt(p.y)}`,
      areaPath: '',
    };
  }

  let linePath = `M ${fmt(points[0].x)},${fmt(points[0].y)}`;

  if (n === 2) {
    const p0 = points[0];
    const p1 = points[1];
    const midX = (p0.x + p1.x) / 2;
    linePath += ` C ${fmt(midX)},${fmt(p0.y)} ${fmt(midX)},${fmt(p1.y)} ${fmt(p1.x)},${fmt(p1.y)}`;
  } else {
    const dx: number[] = new Array(n - 1);
    const slopes: number[] = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      const deltaX = points[i + 1].x - points[i].x;
      dx[i] = deltaX;
      slopes[i] = deltaX !== 0 ? (points[i + 1].y - points[i].y) / deltaX : 0;
    }

    const tangents: number[] = new Array(n).fill(0);
    tangents[0] = slopes[0];
    tangents[n - 1] = slopes[n - 2];

    for (let i = 1; i < n - 1; i++) {
      if (slopes[i - 1] * slopes[i] <= 0) {
        tangents[i] = 0;
      } else {
        const w1 = 2 * dx[i] + dx[i - 1];
        const w2 = dx[i] + 2 * dx[i - 1];
        tangents[i] = (w1 + w2) / (w1 / slopes[i - 1] + w2 / slopes[i]);
      }
    }

    for (let i = 0; i < n - 1; i++) {
      const d = slopes[i];
      if (Math.abs(d) < 1e-9) {
        tangents[i] = 0;
        tangents[i + 1] = 0;
      } else {
        const alpha = tangents[i] / d;
        const beta = tangents[i + 1] / d;
        const sq = alpha * alpha + beta * beta;
        if (sq > 9) {
          const tau = 3 / Math.sqrt(sq);
          tangents[i] = tau * alpha * d;
          tangents[i + 1] = tau * beta * d;
        }
      }
    }

    for (let i = 0; i < n - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const h = (p1.x - p0.x) / 3;
      const cp1x = p0.x + h;
      const cp1y = clampY(p0.y + tangents[i] * h);
      const cp2x = p1.x - h;
      const cp2y = clampY(p1.y - tangents[i + 1] * h);
      linePath += ` C ${fmt(cp1x)},${fmt(cp1y)} ${fmt(cp2x)},${fmt(cp2y)} ${fmt(p1.x)},${fmt(p1.y)}`;
    }
  }

  const areaPath = `${linePath} L ${fmt(points[n - 1].x)},${fmt(baselineY)} L ${fmt(points[0].x)},${fmt(baselineY)} Z`;
  return { linePath, areaPath };
}

interface SvgChartProps {
  data: TrafficDataPoint[];
}

function RealtimeTrafficSvgChart({ data }: SvgChartProps): React.JSX.Element {
  const width = 800;
  const height = 140;
  const padding = { top: 15, right: 15, bottom: 25, left: 65 };

  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const baselineY = padding.top + chartHeight;

  // Calcul du plafond maximum pour l'échelle Y
  const maxRx = Math.max(...data.map((d) => d.rxBps), 0);
  const maxTx = Math.max(...data.map((d) => d.txBps), 0);
  const rawMax = Math.max(maxRx, maxTx, 1000); // minimum 1000 bps pour éviter 0 division
  const maxY = Math.ceil(rawMax * 1.2); // +20% d'espace en haut

  // Échelle X et Y
  const getX = (index: number) => {
    if (data.length <= 1) return padding.left;
    return padding.left + (index / (data.length - 1)) * chartWidth;
  };

  const getY = (val: number) => {
    const ratio = Math.min(1, Math.max(0, val / maxY));
    return padding.top + chartHeight - ratio * chartHeight;
  };

  // Tracé des courbes lissées RX et TX
  const rxCoords: ChartPoint[] = data.map((d, i) => ({ x: getX(i), y: getY(d.rxBps) }));
  const txCoords: ChartPoint[] = data.map((d, i) => ({ x: getX(i), y: getY(d.txBps) }));

  const { linePath: rxLinePath, areaPath: rxAreaPath } = buildSmoothMonotonePaths(
    rxCoords,
    baselineY,
    padding.top
  );
  const { linePath: txLinePath, areaPath: txAreaPath } = buildSmoothMonotonePaths(
    txCoords,
    baselineY,
    padding.top
  );

  // Graduations Y
  const yTicks = [0, maxY * 0.5, maxY];

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-full" shapeRendering="geometricPrecision">
      <defs>
        <linearGradient id="rxGradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
        </linearGradient>
        <linearGradient id="txGradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.0" />
        </linearGradient>
      </defs>

      {/* Lignes horizontales de repère */}
      {yTicks.map((val, idx) => {
        const y = getY(val);
        return (
          <g key={idx}>
            <line
              x1={padding.left}
              y1={y}
              x2={width - padding.right}
              y2={y}
              stroke="#334155"
              strokeDasharray="3 3"
              strokeWidth="0.8"
            />
            <text
              x={padding.left - 8}
              y={y + 3}
              fill="#94A3B8"
              fontSize="9"
              fontFamily="monospace"
              textAnchor="end"
            >
              {formatBits(Math.round(val))}
            </text>
          </g>
        );
      })}

      {/* Aire et Courbe RX (Vert Émeraude) */}
      {rxAreaPath && <path d={rxAreaPath} fill="url(#rxGradient)" />}
      <path
        d={rxLinePath}
        fill="none"
        stroke="#10B981"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Aire et Courbe TX (Ambre) */}
      {txAreaPath && <path d={txAreaPath} fill="url(#txGradient)" />}
      <path
        d={txLinePath}
        fill="none"
        stroke="#F59E0B"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Points récents (Dernier échantillon) */}
      {data.length > 0 && (
        <>
          <circle
            cx={getX(data.length - 1)}
            cy={getY(data[data.length - 1].rxBps)}
            r="6"
            fill="#10B981"
            fillOpacity="0.22"
          />
          <circle
            cx={getX(data.length - 1)}
            cy={getY(data[data.length - 1].rxBps)}
            r="3.5"
            fill="#10B981"
            stroke="#0F172A"
            strokeWidth="1.5"
          />
          <circle
            cx={getX(data.length - 1)}
            cy={getY(data[data.length - 1].txBps)}
            r="6"
            fill="#F59E0B"
            fillOpacity="0.22"
          />
          <circle
            cx={getX(data.length - 1)}
            cy={getY(data[data.length - 1].txBps)}
            r="3.5"
            fill="#F59E0B"
            stroke="#0F172A"
            strokeWidth="1.5"
          />
        </>
      )}

      {/* Repères temporels X */}
      {data.length > 1 && (
        <>
          <text
            x={padding.left}
            y={height - 5}
            fill="#64748B"
            fontSize="8"
            fontFamily="monospace"
          >
            {data[0].timeLabel}
          </text>
          <text
            x={width - padding.right}
            y={height - 5}
            fill="#64748B"
            fontSize="8"
            fontFamily="monospace"
            textAnchor="end"
          >
            {data[data.length - 1].timeLabel}
          </text>
        </>
      )}
    </svg>
  );
}
