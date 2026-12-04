import React from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ShoppingCart,
  Phone,
  ArrowRight,
  ShieldAlert,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

export function PublicPointsOfSalePage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const routerId = searchParams.get('routerId')?.trim() || null;
  const zoneId = searchParams.get('zoneId')?.trim() || null;

  const handleGoToBuy = () => {
    const params = new URLSearchParams();
    if (routerId) params.set('routerId', routerId);
    if (zoneId) params.set('zoneId', zoneId);
    const query = params.toString();
    navigate(query ? `/buy?${query}` : '/buy');
  };

  return (
    <div className="space-y-6 max-w-xl mx-auto py-2">
      {/* 1. Carte d'état du service : Indisponible / En cours de déploiement */}
      <Card className="p-6 border-amber-200 bg-amber-50/60 shadow-sm rounded-2xl text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-full bg-amber-100 flex items-center justify-center text-amber-600 shadow-xs">
          <AlertTriangle className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-amber-200/80 text-amber-900">
            Service en cours de déploiement
          </span>
          <h1 className="text-xl font-black text-neutral-900 tracking-tight">
            Points de vente physiques indisponibles en ligne
          </h1>
          <p className="text-sm text-neutral-600 leading-relaxed max-w-md mx-auto">
            La cartographie interactive et l'annuaire des vendeurs physiques pour cette zone Wi-Fi
            ne sont pas encore ouverts à la consultation en ligne.
          </p>
        </div>

        {/* Informations de contexte Router / Zone */}
        {(routerId || zoneId) && (
          <div className="inline-flex flex-wrap items-center justify-center gap-2 pt-1 text-xs font-mono text-neutral-500 bg-white/80 py-1.5 px-3 rounded-lg border border-amber-200/50">
            {routerId && (
              <span>
                Borne : <strong>{routerId}</strong>
              </span>
            )}
            {routerId && zoneId && <span>•</span>}
            {zoneId && (
              <span>
                Zone : <strong>{zoneId}</strong>
              </span>
            )}
          </div>
        )}
      </Card>

      {/* 2. Alternative immédiate : Achat en ligne en 1 clic */}
      <Card className="p-6 border-neutral-200 bg-white shadow-sm rounded-2xl space-y-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-yellow-100 text-yellow-800 shrink-0">
            <ShoppingCart className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-neutral-900">
              Achetez votre ticket immédiatement en ligne
            </h2>
            <p className="text-xs text-neutral-500">
              Activation instantanée de votre accès Internet par paiement mobile sécurisé.
            </p>
          </div>
        </div>

        <p className="text-xs text-neutral-600">
          Inutile de vous déplacer : choisissez votre forfait et recevez votre code de connexion en
          quelques secondes.
        </p>

        <Button
          onClick={handleGoToBuy}
          className="w-full bg-yellow-400 hover:bg-yellow-500 text-neutral-950 font-bold py-3 text-sm rounded-xl shadow-xs inline-flex items-center justify-center gap-2 cursor-pointer transition-all"
        >
          <span>Accéder au catalogue des forfaits</span>
          <ArrowRight className="w-4 h-4" />
        </Button>
      </Card>

      {/* 3. Assistance locale et techniciens de proximité */}
      <Card className="p-5 border-neutral-200 bg-neutral-50/70 shadow-xs rounded-2xl space-y-3">
        <div className="flex items-center gap-2 text-neutral-800 text-xs font-bold uppercase tracking-wider">
          <Phone className="w-4 h-4 text-neutral-600" />
          <span>Assistance technique & vendeurs locaux</span>
        </div>

        <p className="text-xs text-neutral-600 leading-relaxed">
          Si vous ne disposez pas de moyen de paiement mobile, vous pouvez contacter les techniciens
          ou le point relais de proximité :
        </p>

        <div className="bg-white p-3 rounded-xl border border-neutral-200 text-xs text-neutral-800 space-y-1">
          <div className="font-semibold text-neutral-900">
            Alimentation générale, produits cosmétiques & divers
          </div>
          <div className="text-neutral-500">
            Techniciens Wi-Fi : <span className="font-bold text-neutral-900 font-mono">98 17 16 51 / 91 92 59 63</span>
          </div>
        </div>
      </Card>

      {/* 4. Mention de sécurité */}
      <div className="flex items-center justify-center gap-2 text-[11px] text-neutral-400">
        <ShieldAlert className="w-3.5 h-3.5 text-neutral-400" />
        <span>Portail officiel TikWiFi — Aucun paiement ne doit être effectué hors des circuits vérifiés</span>
      </div>
    </div>
  );
}
