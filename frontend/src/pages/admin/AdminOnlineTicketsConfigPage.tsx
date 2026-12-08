import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Ticket,
  KeyRound,
  Save,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Wifi,
  Globe,
  Router,
  LogIn,
  Sparkles,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import {
  routerService,
  RouterItem,
  RouterOnlineTicketConfig,
} from '@/services/routerService';
import { infrastructureService, WifiZoneItem } from '@/services/infrastructureService';

const DEFAULT_CONFIG: RouterOnlineTicketConfig = {
  voucherMode: 'vc',
  codeLength: 8,
  ticketPrefix: 'ONL-',
  hotspotLoginUrl: null,
};

function buildSampleCode(prefix: string, length: number): string {
  const samplePool = '7K9P2M8A4X6R';
  const cleanPrefix = prefix.trim().toUpperCase();
  const safeLen = Math.min(12, Math.max(4, Number(length) || 8));
  return `${cleanPrefix}${samplePool.slice(0, safeLen)}`;
}

export function AdminOnlineTicketsConfigPage(): React.JSX.Element {
  const { routerId: paramRouterId } = useParams<{ routerId?: string }>();
  const navigate = useNavigate();

  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRouterId, setSelectedRouterId] = useState<string | null>(paramRouterId ?? null);

  const [loadingConfig, setLoadingConfig] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isDefaultConfig, setIsDefaultConfig] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Formulaire de configuration par routeur
  const [voucherMode, setVoucherMode] = useState<'vc' | 'up'>('vc');
  const [codeLength, setCodeLength] = useState<number>(8);
  const [ticketPrefix, setTicketPrefix] = useState<string>('ONL-');
  const [hotspotLoginUrl, setHotspotLoginUrl] = useState<string>('');

  const zoneMap = useMemo(() => {
    const map = new Map<string, string>();
    zones.forEach((z) => map.set(z.id, z.name));
    return map;
  }, [zones]);

  const activeRouters = useMemo(
    () => routers.filter((r) => r.status !== 'archived'),
    [routers]
  );

  const selectedRouter = useMemo(
    () => activeRouters.find((r) => r.id === selectedRouterId) ?? null,
    [activeRouters, selectedRouterId]
  );

  const fetchRoutersAndZones = useCallback(async () => {
    setLoading(true);
    try {
      const [routersList, zonesList] = await Promise.all([
        routerService.listRouters(),
        infrastructureService.listWifiZones().catch(() => [] as WifiZoneItem[]),
      ]);
      setRouters(routersList);
      setZones(zonesList);

      const nonArchived = routersList.filter((r) => r.status !== 'archived');
      setSelectedRouterId((prev) => {
        if (paramRouterId && nonArchived.some((r) => r.id === paramRouterId)) {
          return paramRouterId;
        }
        if (prev && nonArchived.some((r) => r.id === prev)) {
          return prev;
        }
        return nonArchived[0]?.id ?? null;
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Impossible de charger la liste des routeurs MikroTik.',
      });
    } finally {
      setLoading(false);
    }
  }, [paramRouterId]);

  useEffect(() => {
    fetchRoutersAndZones();
  }, [fetchRoutersAndZones]);

  const loadConfigForRouter = useCallback(async (id: string) => {
    setLoadingConfig(true);
    setFeedback(null);
    try {
      const res = await routerService.getOnlineTicketConfig(id);
      const cfg = res.config || DEFAULT_CONFIG;
      setVoucherMode(cfg.voucherMode === 'up' ? 'up' : 'vc');
      setCodeLength(cfg.codeLength ?? 8);
      setTicketPrefix(cfg.ticketPrefix ?? 'ONL-');
      setHotspotLoginUrl(cfg.hotspotLoginUrl ?? '');
      setIsDefaultConfig(res.isDefault);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Impossible de charger la configuration de ce routeur.',
      });
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  useEffect(() => {
    if (selectedRouterId) {
      loadConfigForRouter(selectedRouterId);
    }
  }, [selectedRouterId, loadConfigForRouter]);

  const handleSelectRouter = (id: string) => {
    setSelectedRouterId(id);
    navigate(`/admin/online-tickets/${encodeURIComponent(id)}`, { replace: true });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRouter) return;

    setSaving(true);
    setFeedback(null);
    try {
      const cleanedPrefix = ticketPrefix.trim().toUpperCase();
      const cleanedLoginUrl = hotspotLoginUrl.trim();

      const res = await routerService.updateOnlineTicketConfig(selectedRouter.id, {
        voucherMode,
        codeLength: Math.min(12, Math.max(4, Number(codeLength) || 8)),
        ticketPrefix: cleanedPrefix,
        hotspotLoginUrl: cleanedLoginUrl.length > 0 ? cleanedLoginUrl : null,
      });

      setVoucherMode(res.config.voucherMode);
      setCodeLength(res.config.codeLength);
      setTicketPrefix(res.config.ticketPrefix);
      setHotspotLoginUrl(res.config.hotspotLoginUrl ?? '');
      setIsDefaultConfig(false);

      // Mettre à jour localement le routeur dans la liste pour rafraîchir le badge immédiatement
      setRouters((prev) =>
        prev.map((r) => (r.id === selectedRouter.id ? { ...r, onlineTicketConfig: res.config } : r))
      );

      setFeedback({
        type: 'success',
        message: `Configuration enregistrée sur ${res.routerName} : ${
          res.config.voucherMode === 'vc'
            ? 'Mode Voucher (code unique)'
            : 'Mode Identifiant + Mot de passe'
        }. Tous les prochains achats en ligne sur ce MikroTik utiliseront ce format.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : "Impossible d'enregistrer la configuration sur ce routeur.",
      });
    } finally {
      setSaving(false);
    }
  };

  const sampleCode = buildSampleCode(ticketPrefix, codeLength);
  const samplePassword = voucherMode === 'vc' ? sampleCode : '482935';

  return (
    <div className="space-y-6" data-testid="admin-online-tickets-page">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-amber-400 text-neutral-950 flex items-center justify-center">
              <Ticket className="w-5 h-5" />
            </span>
            <span>Tickets en ligne par MikroTik</span>
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Contrôlez pour chaque routeur MikroTik si les tickets achetés en ligne sont générés en{' '}
            <strong>mode Voucher (code unique)</strong> ou en{' '}
            <strong>Identifiant + Mot de passe</strong>, ainsi que l&apos;URL de connexion automatique.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={fetchRoutersAndZones}
          disabled={loading}
          leftIcon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
        >
          Actualiser
        </Button>
      </div>

      {/* Feedback */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          data-testid="online-tickets-feedback"
          className={`p-4 rounded-xl text-xs sm:text-sm font-medium flex items-start justify-between gap-3 border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-400 hover:text-slate-600 font-bold"
          >
            ×
          </button>
        </div>
      )}

      {loading ? (
        <Card className="p-10 text-center space-y-3">
          <RefreshCw className="w-6 h-6 animate-spin text-amber-500 mx-auto" />
          <p className="text-sm text-slate-600">Chargement du parc MikroTik...</p>
        </Card>
      ) : activeRouters.length === 0 ? (
        <Card className="p-8 text-center space-y-3">
          <Router className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">
            Aucun routeur MikroTik actif trouvé.
          </p>
          <p className="text-xs text-slate-500">
            Ajoutez d&apos;abord un routeur depuis le Parc des Routeurs MikroTik.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Colonne gauche : sélection du routeur MikroTik */}
          <Card className="lg:col-span-4 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Routeurs MikroTik ({activeRouters.length})
              </h2>
              <Badge variant="default" size="sm">
                Par équipement
              </Badge>
            </div>

            <div className="space-y-2">
              {activeRouters.map((router) => {
                const isSelected = router.id === selectedRouterId;
                const effectiveMode = router.onlineTicketConfig?.voucherMode ?? 'vc';
                const routerZones = (router.zoneIds || [])
                  .map((zid) => zoneMap.get(zid))
                  .filter(Boolean);

                return (
                  <button
                    key={router.id}
                    type="button"
                    onClick={() => handleSelectRouter(router.id)}
                    data-testid={`online-tickets-router-item-${router.id}`}
                    className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer space-y-2 ${
                      isSelected
                        ? 'bg-neutral-950 text-white border-neutral-950 shadow-sm'
                        : 'bg-white text-slate-900 border-slate-200 hover:border-amber-400 hover:bg-amber-50/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm truncate">{router.name}</span>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          router.status === 'online'
                            ? isSelected
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-emerald-100 text-emerald-800'
                            : isSelected
                              ? 'bg-slate-700 text-slate-300'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {router.status}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                      <span className={isSelected ? 'text-neutral-300' : 'text-slate-500'}>
                        {routerZones.length > 0 ? routerZones.join(', ') : router.ipAddress}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                          effectiveMode === 'vc'
                            ? isSelected
                              ? 'bg-amber-400 text-neutral-950'
                              : 'bg-amber-100 text-amber-900'
                            : isSelected
                              ? 'bg-sky-500/25 text-sky-200'
                              : 'bg-sky-100 text-sky-900'
                        }`}
                      >
                        {effectiveMode === 'vc' ? (
                          <>
                            <Ticket className="w-3 h-3" />
                            <span>Voucher</span>
                          </>
                        ) : (
                          <>
                            <KeyRound className="w-3 h-3" />
                            <span>User + Pass</span>
                          </>
                        )}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Colonne droite : configuration + aperçu reçu en direct */}
          <div className="lg:col-span-8 space-y-6">
            {selectedRouter && (
              <Card className="p-5 sm:p-6 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-extrabold text-slate-900">
                        {selectedRouter.name}
                      </h2>
                      <Badge variant={isDefaultConfig ? 'default' : 'yellow'} size="sm">
                        {isDefaultConfig ? 'Configuration par défaut' : 'Personnalisé'}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 font-mono">
                      {selectedRouter.id} • {selectedRouter.ipAddress}:{selectedRouter.apiPort || 8728} • RouterOS {selectedRouter.rosVersion.toUpperCase()}
                    </p>
                  </div>
                </div>

                {loadingConfig ? (
                  <div className="py-10 text-center space-y-2">
                    <RefreshCw className="w-5 h-5 animate-spin text-amber-500 mx-auto" />
                    <p className="text-xs text-slate-500">
                      Lecture de la configuration du routeur...
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleSave} className="space-y-6">
                    {/* 1. Choix du mode de ticket en ligne */}
                    <div className="space-y-2.5">
                      <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                        Mode de génération des tickets achetés en ligne *
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => setVoucherMode('vc')}
                          data-testid="online-ticket-mode-vc"
                          className={`text-left p-4 rounded-2xl border-2 transition-all cursor-pointer space-y-2 ${
                            voucherMode === 'vc'
                              ? 'border-neutral-950 bg-amber-50/70 shadow-xs'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-extrabold text-sm text-slate-900">
                              <Ticket className="w-4 h-4 text-amber-600" />
                              <span>Mode Voucher (Code unique)</span>
                            </span>
                            <span
                              className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                voucherMode === 'vc'
                                  ? 'border-neutral-950 bg-neutral-950'
                                  : 'border-slate-300'
                              }`}
                            >
                              {voucherMode === 'vc' && (
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                              )}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            Un seul code voucher (identifiant = mot de passe). Idéal sur téléphone :
                            le client voit un seul code clair sans champ mot de passe redondant.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setVoucherMode('up')}
                          data-testid="online-ticket-mode-up"
                          className={`text-left p-4 rounded-2xl border-2 transition-all cursor-pointer space-y-2 ${
                            voucherMode === 'up'
                              ? 'border-neutral-950 bg-sky-50/70 shadow-xs'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-extrabold text-sm text-slate-900">
                              <KeyRound className="w-4 h-4 text-sky-600" />
                              <span>Identifiant + Mot de passe</span>
                            </span>
                            <span
                              className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                                voucherMode === 'up'
                                  ? 'border-neutral-950 bg-neutral-950'
                                  : 'border-slate-300'
                              }`}
                            >
                              {voucherMode === 'up' && (
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                              )}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            Génère un nom d&apos;utilisateur et un mot de passe PIN distincts.
                            Adapté aux portails captifs configurés en mode membre / compte.
                          </p>
                        </button>
                      </div>
                    </div>

                    {/* 2. Format du code généré */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Input
                          id="online-ticket-prefix"
                          label="Préfixe du code (optionnel)"
                          value={ticketPrefix}
                          onChange={(e) => setTicketPrefix(e.target.value.toUpperCase())}
                          maxLength={12}
                          placeholder="Ex: ONL-, WIFI- ou vide"
                          helperText="Laissez vide pour générer un code court sans préfixe (ex: 7K9P2M8A)."
                          data-testid="online-ticket-prefix-input"
                        />
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {[
                            { label: 'Aucun préfixe', value: '' },
                            { label: 'ONL-', value: 'ONL-' },
                            { label: 'TIK-', value: 'TIK-' },
                            { label: 'WIFI-', value: 'WIFI-' },
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => setTicketPrefix(preset.value)}
                              className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 hover:bg-amber-100 hover:text-amber-900 cursor-pointer transition-colors"
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <Input
                          id="online-ticket-length"
                          label="Longueur aléatoire du code (4 à 12)"
                          type="number"
                          min={4}
                          max={12}
                          value={codeLength}
                          onChange={(e) => setCodeLength(Number(e.target.value))}
                          helperText="Nombre de caractères générés après le préfixe (6 ou 8 recommandé)."
                          data-testid="online-ticket-length-input"
                        />
                      </div>
                    </div>

                    {/* 3. URL de connexion automatique au portail captif */}
                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                        <Globe className="w-4 h-4 text-emerald-600" />
                        <span>URL de connexion automatique du portail captif (recommandé)</span>
                      </div>
                      <Input
                        id="online-ticket-hotspot-login-url"
                        type="url"
                        value={hotspotLoginUrl}
                        onChange={(e) => setHotspotLoginUrl(e.target.value)}
                        placeholder="Ex: http://10.5.50.1/login ou http://wifi.tikwifi.net/login"
                        helperText="Permet d'afficher le bouton « Se connecter automatiquement au Wi-Fi » directement sur le reçu client même en cas de perte de l'onglet du portail captif."
                        data-testid="online-ticket-login-url-input"
                      />
                    </div>

                    {/* 4. Aperçu visuel en direct du reçu client */}
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                        <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                        <span>Aperçu du reçu client pour {selectedRouter.name}</span>
                      </div>

                      <div className="max-w-sm rounded-2xl border-2 border-neutral-900 bg-white overflow-hidden shadow-sm">
                        <div className="bg-neutral-950 text-white px-4 py-3 flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="w-6 h-6 rounded-md bg-amber-400 text-neutral-950 font-black text-[10px] flex items-center justify-center">
                              TW
                            </span>
                            <span className="font-bold text-xs">TikWiFi • {selectedRouter.name}</span>
                          </div>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                            PAYÉ & ACTIVÉ
                          </span>
                        </div>

                        <div className="p-4 space-y-3">
                          {voucherMode === 'vc' ? (
                            <div className="rounded-xl bg-neutral-950 text-white p-3 text-center space-y-1">
                              <span className="text-[10px] font-bold uppercase tracking-widest text-amber-400 block">
                                Code Voucher Unique
                              </span>
                              <span
                                className="font-mono text-xl font-black tracking-widest text-amber-300 block"
                                data-testid="preview-voucher-code"
                              >
                                {sampleCode}
                              </span>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2">
                              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                                <span className="text-[10px] text-slate-500 block">Identifiant</span>
                                <span
                                  className="font-mono text-xs font-bold text-slate-900"
                                  data-testid="preview-up-username"
                                >
                                  {sampleCode}
                                </span>
                              </div>
                              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                                <span className="text-[10px] text-slate-500 block">Mot de passe</span>
                                <span
                                  className="font-mono text-xs font-bold text-slate-900"
                                  data-testid="preview-up-password"
                                >
                                  {samplePassword}
                                </span>
                              </div>
                            </div>
                          )}

                          {hotspotLoginUrl.trim() ? (
                            <div className="w-full py-2 px-3 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5">
                              <LogIn className="w-3.5 h-3.5" />
                              <span>Se connecter automatiquement au Wi-Fi</span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                              <Wifi className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span>
                                Connexion auto active si ouvert depuis le portail captif MikroTik.
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100">
                      <Button
                        type="submit"
                        variant="black"
                        size="md"
                        isLoading={saving}
                        leftIcon={<Save className="w-4 h-4 text-amber-400" />}
                        data-testid="save-online-ticket-config-btn"
                      >
                        Enregistrer pour {selectedRouter.name}
                      </Button>
                    </div>
                  </form>
                )}
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default AdminOnlineTicketsConfigPage;
