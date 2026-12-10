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
    <div className="space-y-5 max-w-xl mx-auto py-2">
      {/* 1. Carte d'état du service : Indisponible / En cours de déploiement */}
      <Card className="p-6 border-amber-200 bg-amber-50/70 rounded-[24px] text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-100 flex items-center justify-center text-amber-700 shadow-xs">
          <AlertTriangle className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-amber-200/80 text-amber-900">
            Service en cours de déploiement
          </span>
          <h1 className="font-display text-xl font-extrabold text-ink-primary tracking-tight">
            Points de vente physiques indisponibles en ligne
          </h1>
          <p className="text-sm text-ink-secondary leading-relaxed max-w-md mx-auto">
            La cartographie interactive et l&apos;annuaire des vendeurs physiques pour cette zone Wi-Fi
            ne sont pas encore ouverts à la consultation en ligne.
          </p>
        </div>

        {/* Informations de contexte Router / Zone */}
        {(routerId || zoneId) && (
          <div className="inline-flex flex-wrap items-center justify-center gap-2 pt-1 text-xs font-mono text-ink-secondary bg-white/90 py-1.5 px-3.5 rounded-full border border-amber-200/60">
            {routerId && (
              <span>
                Borne : <strong className="text-ink-primary">{routerId}</strong>
              </span>
            )}
            {routerId && zoneId && <span>•</span>}
            {zoneId && (
              <span>
                Zone : <strong className="text-ink-primary">{zoneId}</strong>
              </span>
            )}
          </div>
        )}
      </Card>

      {/* 2. Alternative immédiate : Achat en ligne en 1 clic */}
      <Card className="p-6 border-surface-border bg-white rounded-[24px] space-y-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#FFF4EB] text-[#F07824] border border-[#FBC9A2] flex items-center justify-center shrink-0">
            <ShoppingCart className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-extrabold text-ink-primary">
              Achetez votre ticket immédiatement en ligne
            </h2>
            <p className="text-xs text-ink-secondary">
              Activation instantanée de votre accès Internet par paiement mobile sécurisé.
            </p>
          </div>
        </div>

        <p className="text-xs text-ink-secondary leading-relaxed">
          Inutile de vous déplacer : choisissez votre forfait et recevez votre code de connexion en
          quelques secondes.
        </p>

        <Button
          variant="primary"
          size="lg"
          onClick={handleGoToBuy}
          rightIcon={<ArrowRight className="w-4 h-4" />}
          className="w-full rounded-full font-bold"
        >
          Accéder au catalogue des forfaits
        </Button>
      </Card>

      {/* 3. Assistance locale et techniciens de proximité */}
      <Card className="p-5 border-surface-border bg-white rounded-[24px] space-y-3">
        <div className="flex items-center gap-2 text-brand-navy text-xs font-bold uppercase tracking-wider">
          <Phone className="w-4 h-4 text-brand-cobalt" />
          <span>Assistance technique & vendeurs locaux</span>
        </div>

        <p className="text-xs text-ink-secondary leading-relaxed">
          Si vous ne disposez pas de moyen de paiement mobile, vous pouvez contacter les techniciens
          ou le point relais de proximité :
        </p>

        <div className="bg-surface-canvas p-3.5 rounded-2xl border border-surface-border text-xs text-ink-primary space-y-1">
          <div className="font-bold text-ink-primary">
            Alimentation générale, produits cosmétiques &amp; divers
          </div>
          <div className="text-ink-secondary">
            Techniciens Wi-Fi :{' '}
            <span className="font-bold text-brand-navy font-mono">98 17 16 51 / 91 92 59 63</span>
          </div>
        </div>
      </Card>

      {/* 4. Mention de sécurité */}
      <div className="flex items-center justify-center gap-2 text-[11px] text-ink-muted">
        <ShieldAlert className="w-3.5 h-3.5 text-ink-muted" />
        <span>Portail officiel MIKXALINK — Aucun paiement ne doit être effectué hors des circuits vérifiés</span>
      </div>
    </div>
  );
}
