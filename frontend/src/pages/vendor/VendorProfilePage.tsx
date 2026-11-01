import React, { useState, useEffect } from 'react';
import { useAuthUser } from '@/hooks/useAuthUser';
import { infrastructureService, VendorItem, PointOfSaleItem } from '@/services/infrastructureService';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  VendorIcon,
  StoreIcon,
  PhoneIcon,
  MailIcon,
  SecurityValidIcon,
  CheckCircle2,
  AlertCircleIcon,
  LogOutIcon,
} from '@/components/icons';

export function VendorProfilePage(): React.JSX.Element {
  const { user, role, signOut } = useAuthUser();
  const [vendor, setVendor] = useState<VendorItem | null>(null);
  const [pointsOfSale, setPointsOfSale] = useState<PointOfSaleItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadData() {
      try {
        setLoading(true);
        setError(null);
        // Charger le profil vendeur et les points de vente
        const [vendorData, posData] = await Promise.all([
          infrastructureService.getVendor('me').catch(async () => {
            // Repli sur listVendors
            const vendors = await infrastructureService.listVendors();
            return vendors[0] || null;
          }),
          infrastructureService.listPointsOfSale(),
        ]);

        setVendor(vendorData);
        setPointsOfSale(posData);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Erreur lors du chargement du profil';
        setError(msg);
      } finally {
        setLoading(false);
      }
    }

    loadData();
  }, []);

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Mon Profil Vendeur
            </h1>
            <Badge variant="yellow" size="sm">Espace Sécurisé</Badge>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Informations de votre compte, points de vente rattachés et coordonnées opérationnelles.
          </p>
        </div>

        <Button
          onClick={signOut}
          variant="outline"
          size="sm"
          className="text-slate-700 hover:text-rose-600 hover:border-rose-300 flex items-center gap-2 self-start sm:self-auto"
        >
          <LogOutIcon className="w-4 h-4" />
          Déconnexion
        </Button>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-sm flex items-center gap-2">
          <AlertCircleIcon className="w-5 h-5 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="p-8 text-center text-sm text-slate-500">
          Chargement de vos informations...
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Carte principale Profil */}
          <Card className="md:col-span-2 p-5 sm:p-6 bg-white border border-slate-200 shadow-sm space-y-6">
            <div className="flex items-start justify-between border-b border-slate-100 pb-5">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-2xl bg-yellow-400 text-slate-950 font-black text-xl flex items-center justify-center shadow-sm">
                  {vendor?.businessName?.charAt(0).toUpperCase() || 'V'}
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {vendor?.businessName || user?.fullName || 'Vendeur Agréé'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Gérant : <strong className="text-slate-700">{vendor?.contactName || user?.fullName || 'Non spécifié'}</strong>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                <span className="text-xs font-bold text-emerald-700 uppercase tracking-wider">
                  {vendor?.status === 'active' ? 'Compte Actif' : 'En service'}
                </span>
              </div>
            </div>

            {/* Détails du compte */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-1">
                  <PhoneIcon className="w-3.5 h-3.5 text-slate-400" />
                  <span>Téléphone de contact</span>
                </div>
                <div className="text-sm font-mono font-bold text-slate-900">
                  {vendor?.phone || 'Non renseigné'}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-1">
                  <MailIcon className="w-3.5 h-3.5 text-slate-400" />
                  <span>Adresse e-mail</span>
                </div>
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {vendor?.email || user?.email || 'Non renseignée'}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-1">
                  <SecurityValidIcon className="w-3.5 h-3.5 text-slate-400" />
                  <span>Rôle & Permissions</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 capitalize">{role}</span>
                  <Badge variant="yellow" size="sm">Point de vente</Badge>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 mb-1">
                  <VendorIcon className="w-3.5 h-3.5 text-slate-400" />
                  <span>Identifiant Partenaire</span>
                </div>
                <div className="text-xs font-mono text-slate-700 truncate">
                  {vendor?.id || 'VN-LOCAL'}
                </div>
              </div>
            </div>

            {/* Points de vente assignés */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <StoreIcon className="w-4 h-4 text-yellow-500" />
                  <span>Points de Vente Rattachés</span>
                </h3>
                <Badge variant="outline" size="sm">{pointsOfSale.length} site(s)</Badge>
              </div>

              {pointsOfSale.length === 0 ? (
                <div className="p-4 bg-slate-50 border border-slate-100 rounded-xl text-xs text-slate-500 text-center">
                  Aucun point de vente physiquement rattaché pour le moment.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {pointsOfSale.map((pos) => (
                    <div
                      key={pos.id}
                      className="p-3.5 rounded-xl border border-slate-200/80 bg-white flex items-center justify-between hover:border-yellow-400 transition-colors"
                    >
                      <div>
                        <div className="text-sm font-bold text-slate-900">{pos.name}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {pos.location.address}, {pos.location.city}
                        </div>
                      </div>
                      <Badge variant="success" size="sm">Opérationnel</Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {/* Colonne latérale Support & Aide */}
          <div className="space-y-4">
            <Card className="p-5 bg-gradient-to-br from-slate-900 to-slate-950 text-white rounded-2xl shadow-md space-y-4">
              <div className="w-10 h-10 rounded-xl bg-yellow-400 text-slate-950 flex items-center justify-center font-bold">
                <SecurityValidIcon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Support Administrateur</h3>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Pour toute demande de réapprovisionnement de tickets physiques, versement de commissions ou question sur le réseau Wi-Fi :
                </p>
              </div>

              <div className="p-3 rounded-xl bg-white/10 text-xs space-y-1.5 border border-white/10">
                <div className="font-semibold text-yellow-300">Gestionnaire Réseau TikWiFi</div>
                <div className="text-slate-300">Hotline : +229 97 00 00 00</div>
                <div className="text-slate-400 text-[11px]">Disponible 7j/7 de 8h à 21h</div>
              </div>
            </Card>

            <Card className="p-4 bg-yellow-50/70 border border-yellow-200/80 rounded-2xl text-xs space-y-2 text-slate-800">
              <div className="flex items-center gap-1.5 font-bold text-yellow-950">
                <CheckCircle2 className="w-4 h-4 text-yellow-600 shrink-0" />
                <span>Consignes de sécurité physique</span>
              </div>
              <ul className="list-disc pl-4 space-y-1 text-slate-600 text-[11px]">
                <li>Gardez les rouleaux ou planches de tickets dans un endroit sec et sécurisé.</li>
                <li>Ne grattez ni ne découvrez le mot de passe avant la transaction effective.</li>
                <li>Déclarez tout ticket illisible immédiatement via l'onglet <em>Écarts</em>.</li>
              </ul>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
