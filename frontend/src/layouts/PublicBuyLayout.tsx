import React from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import { ShieldCheck, Search } from 'lucide-react';
import { MikxaLinkLogo } from '@/components/brand/MikxaLinkLogo';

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
    <div className="h-full min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain flex flex-col bg-[#F1F2F4] text-[#171717]">
      {/* En-tête mobile-first Obsidienne #0B0B0E + barre de progression Cuivre #E86A1C */}
      <header className="sticky top-0 z-30 bg-[#0B0B0E] text-white print:hidden">
        <div className="max-w-md mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <Link
            to="/buy"
            className="flex items-center group focus:outline-none min-w-0"
            aria-label="Accueil achat pass Wi-Fi MIKXALINK"
          >
            <MikxaLinkLogo size="xs" theme="dark" />
          </Link>

          <div
            className="flex items-center gap-1.5 rounded-full bg-white/10 border border-white/10 px-2.5 py-1 text-[11px] font-medium text-neutral-200 shrink-0"
            aria-label={`Étape ${activeStep} sur ${BUY_STEPS.length} : ${currentStep.label}`}
          >
            <span className="text-[#FFC247] font-bold tabular-nums">
              {activeStep}/{BUY_STEPS.length}
            </span>
            <span className="text-neutral-500">•</span>
            <span className="text-white font-semibold">{currentStep.label}</span>
          </div>
        </div>

        {/* Barre de progression Orange -> Jaune */}
        <div className="h-1 w-full bg-white/10" aria-hidden="true">
          <div
            className="h-full bg-gradient-to-r from-[#F07824] to-[#FFC247] transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </header>

      <main className="flex-1 w-full max-w-md mx-auto px-4 pt-5 pb-10">
        <div key={location.pathname} className="animate-page-enter">
          <Outlet />
        </div>
      </main>

      <footer className="border-t border-[#E8EAED] bg-white py-3.5 px-4 mt-auto print:hidden">
        <div className="max-w-md mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-[#6B7280] text-center">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>Activation automatique après paiement • FCFA</span>
          </span>
          <Link
            to="/buy/recover"
            data-testid="footer-recover-ticket-link"
            className="inline-flex items-center gap-1 font-semibold text-[#F07824] hover:text-[#DC6514] underline underline-offset-2"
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
