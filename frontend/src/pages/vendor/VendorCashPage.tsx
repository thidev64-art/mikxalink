import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wallet, CheckCircle2, AlertTriangle, ArrowRight } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { RefreshButton } from '@/components/ui/RefreshButton';
import { PageAlert } from '@/components/ui/PageAlert';
import {
  vendorCashService,
  VendorCashDetail,
  formatFcfa,
  LEVEL_LABELS,
  describeLastRemittance,
} from '@/services/vendorCashService';

const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Espace vendeur : l'argent de ses ventes qu'il doit encore remettre, et ses versements. */
export function VendorCashPage(): React.JSX.Element {
  const [data, setData] = useState<VendorCashDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      setData(await vendorCashService.getMyCash());
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Impossible de charger votre caisse');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const s = data?.summary;
  const level = s ? LEVEL_LABELS[s.level] : null;

  return (
    <div className="space-y-4">
      {error && <PageAlert variant="error" message={error} onClose={() => setError(null)} />}

      <div className="flex items-end justify-between gap-3 pt-1">
        <div>
          <h1 className="font-display text-[26px] font-semibold tracking-[-0.03em] text-[#171717] flex items-center gap-2">
            <Wallet className="w-6 h-6 text-[#F07824]" />
            Mon argent à verser
          </h1>
          <p className="text-[13px] text-[#6B7280] mt-1">
            Chaque ticket utilisé par un client compte comme vendu. Voici ce que vous devez remettre.
          </p>
        </div>
        <RefreshButton compact onClick={fetchData} loading={loading} />
      </div>

      <Card className="p-5 bg-white border border-slate-200">
        {loading && !s ? (
          <div className="py-6 text-center text-slate-400">Chargement…</div>
        ) : s ? (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase text-slate-500">Reste à verser</div>
                <div
                  className={`mt-1 text-3xl font-bold ${
                    s.owedNowXOF === 0 ? 'text-emerald-600' : s.level === 'plafond_depasse' ? 'text-red-600' : 'text-[#171717]'
                  }`}
                >
                  {formatFcfa(s.owedNowXOF)}
                </div>
              </div>
              {level && <Badge variant={level.variant}>{level.label}</Badge>}
            </div>

            {s.owedNowXOF === 0 ? (
              <p className="text-sm text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> Vous êtes à jour. Merci !
              </p>
            ) : (
              (s.level === 'plafond_depasse' || s.level === 'en_retard') && (
                <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  {s.level === 'plafond_depasse' && data?.settings.blockNewBatchesOverCeiling
                    ? 'Vous dépassez le plafond autorisé : vous ne recevrez pas de nouveaux tickets avant votre versement.'
                    : 'Merci de remettre cet argent au plus vite.'}
                </p>
              )
            )}

            <div className="grid grid-cols-3 gap-3 text-sm border-t border-slate-100 pt-4">
              <div>
                <div className="text-xs text-slate-500">Vendu</div>
                <div className="font-semibold">{formatFcfa(s.soldValueXOF)}</div>
                <div className="text-xs text-slate-400">{s.soldCount} ticket(s)</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Déjà versé</div>
                <div className="font-semibold text-emerald-700">{formatFcfa(s.collectedAmountXOF)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Dernier versement</div>
                <div className="font-medium">{describeLastRemittance(s)}</div>
              </div>
            </div>
            <p className="text-xs text-slate-500">
              Il vous reste {s.unsoldCount} ticket(s) en stock.{' '}
              <Link to="/vendor/tickets" className="text-[#E86A1C] font-medium inline-flex items-center gap-0.5">
                Voir mes tickets <ArrowRight className="w-3 h-3" />
              </Link>
            </p>
          </div>
        ) : null}
      </Card>

      {data && (
        <Card className="p-5 bg-white border border-slate-200">
          <h2 className="text-sm font-semibold text-slate-800 mb-3">Mes versements</h2>
          {data.remittances.length === 0 ? (
            <p className="text-sm text-slate-500">Aucun versement enregistré pour le moment.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.remittances.map((r) => (
                <li key={r.id} className="py-2 flex items-center justify-between text-sm">
                  <span className="text-slate-600">{formatDateTime(r.recordedAt)}</span>
                  <span className="font-semibold text-emerald-700">{formatFcfa(r.amountXOF)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

export default VendorCashPage;
