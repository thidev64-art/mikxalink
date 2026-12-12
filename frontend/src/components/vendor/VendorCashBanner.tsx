import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wallet, ArrowRight } from 'lucide-react';
import { vendorCashService, VendorCashSummary, formatFcfa } from '@/services/vendorCashService';

/**
 * Bandeau de l'accueil vendeur : l'argent des tickets vendus qui reste à verser.
 * Ne s'affiche que s'il y a quelque chose à verser.
 */
export function VendorCashBanner(): React.JSX.Element | null {
  const [summary, setSummary] = useState<VendorCashSummary | null>(null);

  useEffect(() => {
    let cancelled = false;
    vendorCashService
      .getMyCash()
      .then((d) => {
        if (!cancelled) setSummary(d.summary);
      })
      .catch(() => {
        // Le bandeau est un complément : en cas d'erreur, l'accueil reste utilisable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!summary || summary.owedNowXOF <= 0) return null;

  const urgent = summary.level === 'plafond_depasse' || summary.level === 'en_retard';
  return (
    <Link
      to="/vendor/cash"
      className={`flex items-center justify-between gap-3 rounded-[16px] border p-4 transition-colors ${
        urgent ? 'bg-red-50 border-red-200 hover:bg-red-100' : 'bg-[#FFF4EC] border-[#F9D7BF] hover:bg-[#FFEBDD]'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
            urgent ? 'bg-red-100 text-red-600' : 'bg-white text-[#E86A1C]'
          }`}
        >
          <Wallet className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="text-[13px] text-[#6B7280]">Argent à verser</div>
          <div className={`text-lg font-bold ${urgent ? 'text-red-700' : 'text-[#171717]'}`}>
            {formatFcfa(summary.owedNowXOF)}
          </div>
        </div>
      </div>
      <span className="text-[13px] font-medium text-[#171717] flex items-center gap-1 shrink-0">
        Détail <ArrowRight className="w-4 h-4" />
      </span>
    </Link>
  );
}
