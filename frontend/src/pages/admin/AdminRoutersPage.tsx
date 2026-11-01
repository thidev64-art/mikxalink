import React, { useState, useEffect, useCallback } from 'react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  RouterIcon,
  RefreshIcon,
  SearchIcon,
  WifiZoneIcon,
  SecurityValidIcon,
} from '@/components/icons';
import { routerService, RouterItem } from '@/services/routerService';
import { infrastructureService, WifiZoneItem } from '@/services/infrastructureService';
import { useAuthUser } from '@/hooks/useAuthUser';

export function AdminRoutersPage(): React.JSX.Element {
  const { isSuperAdmin } = useAuthUser();
  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [zones, setZones] = useState<WifiZoneItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [isRestrictedForAdmin, setIsRestrictedForAdmin] = useState(false);
  const [testingRouterId, setTestingRouterId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fetchRoutersAndZones = useCallback(async () => {
    setLoading(true);
    setIsRestrictedForAdmin(false);
    try {
      const zonesData = await infrastructureService.listWifiZones().catch(() => []);
      setZones(zonesData);

      try {
        const routersData = await routerService.listRouters();
        setRouters(routersData);
      } catch (err: any) {
        // Si 403 Forbidden car rôle admin opérationnel
        if (err?.status === 403 || err?.statusCode === 403) {
          setIsRestrictedForAdmin(true);
          setRouters([]);
        } else {
          setRouters([]);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRoutersAndZones();
  }, [fetchRoutersAndZones]);

  const handleTestConnection = async (routerId: string) => {
    setTestingRouterId(routerId);
    setFeedback(null);
    try {
      const res = await routerService.testConnection(routerId);
      setFeedback({
        type: 'success',
        message: res.message || 'Routeur MikroTik joignable avec succès via l\'API',
      });
      fetchRoutersAndZones();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Échec du test de communication avec le routeur',
      });
    } finally {
      setTestingRouterId(null);
    }
  };

  const filteredRouters = routers.filter((r) => {
    const q = searchQuery.toLowerCase();
    return (
      searchQuery === '' ||
      r.name.toLowerCase().includes(q) ||
      r.ipAddress.toLowerCase().includes(q) ||
      (r.model && r.model.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <RouterIcon className="w-6 h-6 text-yellow-500" />
            Parc des Routeurs MikroTik
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Supervision opérationnelle des équipements Hotspot, état de liaison et couverture des zones Wi-Fi.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchRoutersAndZones} disabled={loading}>
          <RefreshIcon className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </Button>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl text-xs font-semibold flex items-center justify-between ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
              : 'bg-red-50 text-red-900 border border-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-slate-400 hover:text-slate-600">
            ×
          </button>
        </div>
      )}

      {/* Si l'accès direct aux routeurs est réservé à Super Admin */}
      {isRestrictedForAdmin && !isSuperAdmin ? (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl bg-amber-50/80 border border-amber-200 text-slate-800 space-y-2">
            <div className="flex items-center gap-2">
              <SecurityValidIcon className="w-5 h-5 text-amber-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Gouvernance de Sécurité : Chiffrement & Clés Réservées
              </h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              La gestion directe des identifiants routeurs, des clés cryptographiques AES-256 et des règles de pare-feu est strictement confiée au <strong>Super Administrateur Technique</strong>.
              En tant qu'<strong>Administrateur Opérationnel</strong>, vous pilotez la distribution des tickets sur les zones associées ci-dessous sans risque de compromission technique.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {zones.map((zone) => (
              <Card key={zone.id} className="p-4 bg-white border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <WifiZoneIcon className="w-4 h-4 text-yellow-500" />
                    <span className="font-bold text-sm text-slate-900">{zone.name}</span>
                  </div>
                  <Badge variant={zone.status === 'active' ? 'success' : 'outline'}>
                    {zone.status}
                  </Badge>
                </div>
                <p className="text-xs text-slate-500 mb-3">{zone.description || 'Zone Hotspot active'}</p>
                <div className="p-2.5 bg-slate-50 rounded-lg text-xs flex items-center justify-between text-slate-600">
                  <span>Équipements rattachés :</span>
                  <span className="font-mono font-bold text-slate-900">
                    {zone.routerIds?.length || 0} routeur{zone.routerIds?.length > 1 ? 's' : ''}
                  </span>
                </div>
              </Card>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Search bar */}
          <div className="flex items-center justify-between bg-white p-3 rounded-xl border border-slate-200">
            <div className="relative w-full sm:w-72">
              <SearchIcon className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher nom, IP, modèle..."
                className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400"
              />
            </div>
            <span className="text-xs text-slate-500 font-medium">
              {filteredRouters.length} routeur{filteredRouters.length > 1 ? 's' : ''} répertorié{filteredRouters.length > 1 ? 's' : ''}
            </span>
          </div>

          {/* Routers Grid */}
          {loading ? (
            <div className="text-center py-12 text-slate-400">
              <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
              Chargement des routeurs...
            </div>
          ) : filteredRouters.length === 0 ? (
            <div className="text-center py-12 bg-white border border-slate-200 rounded-xl">
              <RouterIcon className="w-10 h-10 mx-auto mb-2 text-slate-300" />
              <p className="text-sm font-semibold text-slate-700">Aucun routeur MikroTik trouvé</p>
              <p className="text-xs text-slate-400 mt-1">
                Configurez les équipements MikroTik dans l'espace technique Super Admin.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredRouters.map((router) => {
                const isOnline = router.status === 'online';
                return (
                  <Card key={router.id} className="p-5 bg-white border border-slate-200 shadow-sm flex flex-col justify-between hover:shadow-md transition-shadow">
                    <div>
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold ${
                            isOnline ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
                          }`}>
                            <RouterIcon className="w-5 h-5" />
                          </div>
                          <div>
                            <h3 className="text-sm font-bold text-slate-900">{router.name}</h3>
                            <span className="text-[11px] font-mono text-slate-400">
                              {router.ipAddress} {router.apiPort ? `:${router.apiPort}` : ''}
                            </span>
                          </div>
                        </div>
                        <Badge variant={isOnline ? 'success' : router.status === 'offline' ? 'outline' : 'error'}>
                          {router.status}
                        </Badge>
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
                        <div className="flex justify-between">
                          <span className="text-slate-400">RouterOS :</span>
                          <span className="font-semibold text-slate-800">{router.rosVersion.toUpperCase()}</span>
                        </div>
                        {router.model && (
                          <div className="flex justify-between">
                            <span className="text-slate-400">Modèle :</span>
                            <span className="font-semibold text-slate-800">{router.model}</span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span className="text-slate-400">Zones rattachées :</span>
                          <span className="font-semibold text-slate-800">{router.zoneIds?.length || 0} zone(s)</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Dernier contact :</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {router.lastSeenAt ? new Date(router.lastSeenAt).toLocaleString('fr-FR') : 'Inconnu'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 flex justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleTestConnection(router.id)}
                        disabled={testingRouterId === router.id}
                        className="text-xs w-full justify-center"
                      >
                        <RefreshIcon className={`w-3.5 h-3.5 mr-1 ${testingRouterId === router.id ? 'animate-spin' : ''}`} />
                        {testingRouterId === router.id ? 'Test en cours...' : 'Tester la liaison'}
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
export default AdminRoutersPage;

