import React from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import { Wifi, ShieldCheck, Search } from 'lucide-react';

interface StepItem {
  id: number;
  label: string;
  matchPaths: string[];
}

const BUY_STEPS: StepItem[] = [
  { id: 1, label: 'Forfait', matchPaths: ['/buy'] },
  { id: 2, label: 'Confirmation', matchPaths: ['/buy/checkout'] },
  { id: 3, label: 'Paiement', matchPaths: ['/buy/payment'] },
  { id: 4, label: 'Ticket Wi-Fi', matchPaths: ['/buy/order'] },
];

function getActiveStep(pathname: string): number {
  if (pathname.startsWith('/buy/order')) return 4;
  if (pathname.startsWith('/buy/payment')) return 3;
  if (pathname.startsWith('/buy/checkout')) return 2;
  return 1;
}

export function PublicBuyLayout(): React.JSX.Element {
  const location = useLocation();
  const activeStep = getActiveStep(location.pathname);
  const currentStep = BUY_STEPS.find((s) => s.id === activeStep) ?? BUY_STEPS[0];
  const progressPercent = (activeStep / BUY_STEPS.length) * 100;

  return (
    <div className="h-full min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain flex flex-col bg-neutral-50 text-tikwifi-black">
      {/* En-tête mobile-first ultra-compact */}
      <header className="sticky top-0 z-30 bg-tikwifi-black text-white shadow-xs print:hidden">
        <div className="max-w-md mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <Link
            to="/buy"
            className="flex items-center gap-2.5 focus:outline-none min-w-0"
            aria-label="Accueil achat pass Wi-Fi TikWiFi"
          >
            <div className="w-8 h-8 rounded-lg bg-tikwifi-yellow text-tikwifi-black flex items-center justify-center font-black text-xs shrink-0">
              TW
            </div>
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-bold text-sm tracking-tight text-white truncate">TikWiFi</span>
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 shrink-0">
                <Wifi className="w-2.5 h-2.5" />
                Hotspot
              </span>
            </div>
          </Link>

          <div
            className="flex items-center gap-1.5 text-xs font-medium text-neutral-300 shrink-0"
            aria-label={`Étape ${activeStep} sur ${BUY_STEPS.length} : ${currentStep.label}`}
          >
            <span className="text-tikwifi-yellow font-bold">
              {activeStep}/{BUY_STEPS.length}
            </span>
            <span className="text-neutral-500">•</span>
            <span className="text-white font-semibold">{currentStep.label}</span>
          </div>
        </div>

        {/* Fine barre de progression */}
        <div className="h-1 w-full bg-neutral-800" aria-hidden="true">
          <div
            className="h-full bg-tikwifi-yellow transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </header>

      {/* Contenu principal mobile-first */}
      <main className="flex-1 w-full max-w-md mx-auto px-4 pt-4 pb-8">
        <Outlet />
      </main>

      {/* Pied de page minimaliste */}
      <footer className="border-t border-neutral-200/80 bg-white/80 py-3 px-4 mt-auto print:hidden">
        <div className="max-w-md mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-500 text-center">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Activation automatique après paiement • FCFA</span>
          </span>
          <Link
            to="/buy/recover"
            data-testid="footer-recover-ticket-link"
            className="inline-flex items-center gap-1 font-bold text-tikwifi-black hover:text-amber-700 underline underline-offset-2"
          >
            <Search className="w-3 h-3" />
            <span>Retrouver mon ticket</span>
          </Link>
        </div>
      </footer>
    </div>
  );
}

export default PublicBuyLayout;

