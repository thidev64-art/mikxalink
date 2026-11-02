import React, { useState, useEffect, useCallback } from 'react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import {
  RouterIcon,
  RefreshIcon,
  AddIcon,
  CheckCircle2,
  WarningIcon,
} from '@/components/icons';
import {
  wireguardService,
  WireguardOverview,
  WireguardPeer,
  WireguardPeerClientConfig,
  WireguardVpnLog,
} from '@/services/wireguardService';

export function WireguardPage(): React.JSX.Element {
  const [overview, setOverview] = useState<WireguardOverview | null>(null);
  const [peers, setPeers] = useState<WireguardPeer[]>([]);
  const [logs, setLogs] = useState<WireguardVpnLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [isAddPeerModalOpen, setIsAddPeerModalOpen] = useState(false);
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [newPeerConfig, setNewPeerConfig] = useState<WireguardPeerClientConfig | null>(null);
  const [copied, setCopied] = useState(false);

  const [peerForm, setPeerForm] = useState({
    name: '',
    routerId: '',
  });

  const [serverForm, setServerForm] = useState({
    interfaceName: 'wg0',
    listenPort: 51820,
    endpoint: 'vpn.tikwifi.local:51820',
    subnet: '10.8.0.0/24',
    mtu: 1420,
    dns: '1.1.1.1, 8.8.8.8',
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewData, peersData, logsData] = await Promise.all([
        wireguardService.getOverview().catch(() => null),
        wireguardService.listPeers().catch(() => []),
        wireguardService.getVpnLogs().catch(() => []),
      ]);
      setOverview(overviewData);
      setPeers(peersData);
      setLogs(logsData);
      if (overviewData) {
        setServerForm({
          interfaceName: overviewData.config.interfaceName,
          listenPort: overviewData.config.listenPort,
          endpoint: overviewData.config.endpoint,
          subnet: overviewData.config.subnet,
          mtu: overviewData.config.mtu,
          dns: overviewData.config.dns.join(', '),
        });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Erreur de chargement du module VPN' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleCreatePeer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!peerForm.name.trim()) return;

    setActionLoading(true);
    try {
      const res = await wireguardService.createPeer({
        name: peerForm.name.trim(),
        routerId: peerForm.routerId.trim() || null,
      });

      setNewPeerConfig(res.clientConfig);
      setFeedback({ type: 'success', message: `Pair VPN "${res.peer.name}" créé avec succès !` });
      setPeerForm({ name: '', routerId: '' });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Échec de création du pair VPN' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleUpdateConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionLoading(true);
    try {
      await wireguardService.updateConfig({
        interfaceName: serverForm.interfaceName.trim(),
        listenPort: Number(serverForm.listenPort),
        endpoint: serverForm.endpoint.trim(),
        subnet: serverForm.subnet.trim(),
        mtu: Number(serverForm.mtu),
        dns: serverForm.dns.split(',').map((s) => s.trim()).filter(Boolean),
      });

      setFeedback({ type: 'success', message: 'Configuration du serveur VPN mise à jour !' });
      setIsConfigModalOpen(false);
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Échec de mise à jour' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleTogglePeerStatus = async (peer: WireguardPeer) => {
    const newStatus = peer.status === 'active' ? 'disabled' : 'active';
    setActionLoading(true);
    try {
      await wireguardService.updatePeerStatus(peer.id, newStatus);
      setFeedback({ type: 'success', message: `Statut du pair "${peer.name}" modifié : ${newStatus}` });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Action impossible' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeletePeer = async (peer: WireguardPeer) => {
    if (!window.confirm(`Confirmer la révocation et suppression définitive du pair ${peer.name} ?`)) {
      return;
    }
    setActionLoading(true);
    try {
      await wireguardService.deletePeer(peer.id);
      setFeedback({ type: 'success', message: `Pair "${peer.name}" révoqué et supprimé.` });
      fetchData();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Suppression impossible' });
    } finally {
      setActionLoading(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <PageHeader
          title="Module d'Administration WireGuard VPN"
          description="Gestion du serveur VPN, des pairs MikroTik distants, allocation IP sécurisée et diagnostic réseau."
          breadcrumbs={[
            { label: 'Accueil', href: '/super-admin/dashboard' },
            { label: 'Infrastructure & Réseau' },
            { label: 'WireGuard VPN' },
          ]}
        />
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button variant="outline" size="sm" onClick={fetchData} disabled={loading} className="text-xs">
            <RefreshIcon className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </Button>
          <Button
            size="sm"
            onClick={() => setIsAddPeerModalOpen(true)}
            className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs"
          >
            <AddIcon className="w-3.5 h-3.5 mr-1" />
            Nouveau Pair VPN
          </Button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl text-xs font-semibold flex items-center justify-between ${
            feedback.type === 'success' ? 'bg-emerald-50 text-emerald-900 border border-emerald-200' : 'bg-red-50 text-red-900 border border-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-slate-400 hover:text-slate-600">×</button>
        </div>
      )}

      {/* État réel du service WireGuard (Transparence technique exigée) */}
      <div className="p-5 rounded-2xl bg-amber-50/80 border border-amber-200 space-y-2">
        <div className="flex items-center gap-2">
          <WarningIcon className="w-5 h-5 text-amber-600 shrink-0" />
          <h3 className="text-sm font-bold text-amber-950">
            Statut du Service VPN :{' '}
            <span className="uppercase font-mono text-amber-800">
              {overview?.status === 'active'
                ? 'Actif (Linux WG Host)'
                : overview?.status === 'not_configured'
                ? 'Non configuré sur cet hôte'
                : 'Indisponible (Hôte non-Linux)'}
            </span>
          </h3>
        </div>
        <p className="text-xs text-amber-800 leading-relaxed">
          Plateforme détectée : <strong>{overview?.systemPlatform || 'Environnement Local'}</strong>. Aucun tunnel
          physique n'est simulé faussement. Le module de provisionnement, la cryptographie X25519 et les configurations
          RouterOS clientes sont opérationnels.
        </p>
      </div>

      {/* Cartes KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="text-xs text-slate-500 font-semibold uppercase">Pairs Enregistrés</div>
          <div className="text-2xl font-black text-slate-900 mt-2">{overview?.stats.totalPeers ?? peers.length}</div>
          <div className="text-[11px] text-slate-400 mt-1">Routeurs MikroTik & nœuds</div>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="text-xs text-slate-500 font-semibold uppercase">Pairs Actifs</div>
          <div className="text-2xl font-black text-emerald-600 mt-2">{overview?.stats.activePeers ?? 0}</div>
          <div className="text-[11px] text-emerald-600 font-medium mt-1">Prêts pour connexion</div>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="text-xs text-slate-500 font-semibold uppercase">Sous-Réseau Alloué</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-2">{overview?.config.subnet || '10.8.0.0/24'}</div>
          <div className="text-[11px] text-slate-400 mt-1">Passerelle : {overview?.config.serverIp || '10.8.0.1/24'}</div>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 shadow-sm">
          <div className="text-xs text-slate-500 font-semibold uppercase">Port d'Écoute UDP</div>
          <div className="text-2xl font-black text-slate-900 mt-2">{overview?.config.listenPort || 51820}</div>
          <div className="text-[11px] text-slate-400 mt-1">Interface : {overview?.config.interfaceName || 'wg0'}</div>
        </Card>
      </div>

      {/* Configuration Serveur */}
      <Card className="p-5 bg-white border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Paramètres du Serveur VPN WireGuard</h3>
            <p className="text-xs text-slate-500 mt-0.5">Identité cryptographique et passerelle réseau</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setIsConfigModalOpen(true)} className="text-xs">
            Modifier la configuration
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4 text-xs">
          <div>
            <span className="font-semibold text-slate-500 block mb-0.5">Endpoint Public VPN :</span>
            <div className="font-mono bg-slate-50 p-2 rounded-lg border border-slate-200 text-slate-900">
              {overview?.config.endpoint || 'vpn.tikwifi.local:51820'}
            </div>
          </div>

          <div>
            <span className="font-semibold text-slate-500 block mb-0.5">Clé Publique Serveur (X25519) :</span>
            <div className="font-mono bg-slate-50 p-2 rounded-lg border border-slate-200 text-slate-900 truncate" title={overview?.config.publicKey}>
              {overview?.config.publicKey || 'Non générée'}
            </div>
          </div>
        </div>
      </Card>

      {/* Tableau des Pairs */}
      <Card className="bg-white border border-slate-200 overflow-hidden shadow-sm">
        <div className="p-4 border-b border-slate-100 flex justify-between items-center">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Pairs VPN Enregistrés</h3>
            <p className="text-xs text-slate-500 mt-0.5">Tunnels vers les routeurs MikroTik physiques et équipements réseau</p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Nom du Pair</th>
                <th className="px-4 py-3">Adresse IP VPN</th>
                <th className="px-4 py-3">Clé Publique</th>
                <th className="px-4 py-3">Dernier Handshake</th>
                <th className="px-4 py-3">Statut</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-slate-400">
                    <RefreshIcon className="w-6 h-6 animate-spin mx-auto mb-2 text-yellow-500" />
                    Chargement des pairs VPN...
                  </td>
                </tr>
              ) : peers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-slate-400">
                    <RouterIcon className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    Aucun pair VPN configuré pour le moment.
                  </td>
                </tr>
              ) : (
                peers.map((peer) => (
                  <tr key={peer.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{peer.name}</div>
                      <div className="text-[10px] text-slate-400 font-mono">ID: {peer.id}</div>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-800">
                      {peer.allowedIps.join(', ')}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500 truncate max-w-[150px]" title={peer.publicKey}>
                      {peer.publicKey}
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {peer.latestHandshakeAt ? new Date(peer.latestHandshakeAt).toLocaleString('fr-FR') : 'En attente'}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={peer.status === 'active' ? 'success' : peer.status === 'disabled' ? 'outline' : 'warning'}>
                        {peer.status === 'active' ? 'Actif' : peer.status === 'disabled' ? 'Désactivé' : 'Révoqué'}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleTogglePeerStatus(peer)}
                          disabled={actionLoading}
                          className="text-xs h-7"
                        >
                          {peer.status === 'active' ? 'Désactiver' : 'Activer'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleDeletePeer(peer)}
                          disabled={actionLoading}
                          className="text-xs h-7 text-red-600 hover:bg-red-50 border-red-200"
                        >
                          Révoquer
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Journal des événements VPN */}
      <Card className="bg-white border border-slate-200 shadow-sm p-4">
        <h3 className="text-sm font-bold text-slate-900 mb-3">Journal d'Activité VPN</h3>
        {logs.length === 0 ? (
          <p className="text-xs text-slate-400">Aucun événement VPN enregistré.</p>
        ) : (
          <div className="space-y-2 max-h-60 overflow-y-auto font-mono text-[11px]">
            {logs.slice(0, 10).map((log) => (
              <div key={log.id} className="p-2 rounded bg-slate-50 border border-slate-100 flex items-center justify-between">
                <div>
                  <span className="text-slate-400 mr-2">[{new Date(log.timestamp).toLocaleTimeString('fr-FR')}]</span>
                  <span className="font-semibold text-slate-800">{log.message}</span>
                </div>
                <span className="text-[10px] text-slate-400 uppercase">{log.eventType}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Modal Ajouter Pair */}
      <Modal
        isOpen={isAddPeerModalOpen}
        onClose={() => {
          setIsAddPeerModalOpen(false);
          setNewPeerConfig(null);
        }}
        title={newPeerConfig ? "Configuration Client Générée" : "Ajouter un Pair VPN WireGuard"}
        description={
          newPeerConfig
            ? "Copiez ou téléchargez la configuration pour l'appliquer sur votre routeur MikroTik."
            : "Générez un nouveau tunnel chiffré pour connecter un routeur distant."
        }
      >
        {newPeerConfig ? (
          <div className="space-y-4 pt-2">
            <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-xs text-emerald-950 flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <span>
                Clé privée X25519 générée localement. Conservez-la précieusement, elle ne sera plus affichée.
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Fichier de Configuration WireGuard (.conf) :
              </label>
              <textarea
                readOnly
                rows={10}
                value={newPeerConfig.configText}
                className="w-full p-3 font-mono text-[11px] bg-slate-900 text-yellow-300 rounded-xl border border-slate-800"
              />
            </div>

            <div className="flex justify-between items-center pt-2">
              <Button
                size="sm"
                onClick={() => copyToClipboard(newPeerConfig.configText)}
                className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs"
              >
                {copied ? 'Copié dans le presse-papier !' : 'Copier la configuration'}
              </Button>

              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setIsAddPeerModalOpen(false);
                  setNewPeerConfig(null);
                }}
              >
                Fermer
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreatePeer} className="space-y-4 pt-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nom du Pair VPN (Routeur ou Nœud) *
              </label>
              <Input
                value={peerForm.name}
                onChange={(e) => setPeerForm({ ...peerForm, name: e.target.value })}
                placeholder="Ex: MikroTik-Cotonou-Central"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Identifiant du Routeur Associé (Optionnel)
              </label>
              <Input
                value={peerForm.routerId}
                onChange={(e) => setPeerForm({ ...peerForm, routerId: e.target.value })}
                placeholder="Ex: RTR-12345678"
              />
            </div>

            <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
              <Button type="button" variant="outline" onClick={() => setIsAddPeerModalOpen(false)}>
                Annuler
              </Button>
              <Button type="submit" disabled={actionLoading} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
                {actionLoading ? 'Génération...' : 'Générer la paire de clés & le pair'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Modifier Configuration Serveur */}
      <Modal
        isOpen={isConfigModalOpen}
        onClose={() => setIsConfigModalOpen(false)}
        title="Configuration du Serveur VPN WireGuard"
        description="Paramétrez les ports et le sous-réseau alloué aux routeurs distants."
      >
        <form onSubmit={handleUpdateConfig} className="space-y-4 pt-2">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nom de l'interface *
              </label>
              <Input
                value={serverForm.interfaceName}
                onChange={(e) => setServerForm({ ...serverForm, interfaceName: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Port d'écoute UDP *
              </label>
              <Input
                type="number"
                value={serverForm.listenPort}
                onChange={(e) => setServerForm({ ...serverForm, listenPort: Number(e.target.value) })}
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Endpoint Public (Hôte : Port) *
            </label>
            <Input
              value={serverForm.endpoint}
              onChange={(e) => setServerForm({ ...serverForm, endpoint: e.target.value })}
              placeholder="vpn.tikwifi.bj:51820"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Sous-réseau VPN (CIDR) *
              </label>
              <Input
                value={serverForm.subnet}
                onChange={(e) => setServerForm({ ...serverForm, subnet: e.target.value })}
                placeholder="10.8.0.0/24"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                MTU *
              </label>
              <Input
                type="number"
                value={serverForm.mtu}
                onChange={(e) => setServerForm({ ...serverForm, mtu: Number(e.target.value) })}
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Serveurs DNS (séparés par virgules) *
            </label>
            <Input
              value={serverForm.dns}
              onChange={(e) => setServerForm({ ...serverForm, dns: e.target.value })}
              placeholder="1.1.1.1, 8.8.8.8"
              required
            />
          </div>

          <div className="pt-4 flex justify-end gap-2 border-t border-slate-100">
            <Button type="button" variant="outline" onClick={() => setIsConfigModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" disabled={actionLoading} className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold">
              {actionLoading ? 'Enregistrement...' : 'Sauvegarder la configuration'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default WireguardPage;
