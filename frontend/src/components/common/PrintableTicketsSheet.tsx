import React from 'react';
import { Printer, X, MapPin } from 'lucide-react';
import { TicketBatchItem, TicketItem } from '@/services/batchService';
import { MikxaLinkSymbol } from '@/components/brand/MikxaLinkLogo';
import { Button } from '@/components/ui/Button';

interface PrintableTicketsSheetProps {
  batch: TicketBatchItem;
  tickets: TicketItem[];
  pointOfSaleName?: string;
  planName?: string;
  onClose: () => void;
}

export function PrintableTicketsSheet({
  batch,
  tickets,
  pointOfSaleName,
  planName,
  onClose,
}: PrintableTicketsSheetProps): React.JSX.Element {
  const handlePrint = () => {
    window.print();
  };

  const displayName = pointOfSaleName || batch.pointOfSaleName || 'Point de Vente MIKXALINK';
  const displayPlan = planName || batch.planName || 'Forfait Internet Hotspot';
  const unitPrice = batch.unitPriceXOF || (batch.totalNominalValueXOF && batch.quantity ? Math.round(batch.totalNominalValueXOF / batch.quantity) : 0);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto no-scrollbar bg-[#171717]/75 backdrop-blur-[5px] flex flex-col p-4 sm:p-6 animate-backdrop-in">
      {/* Barre de contrôle non imprimable */}
      <div className="no-print max-w-5xl w-full mx-auto mb-4 bg-white px-5 py-4 rounded-[22px] shadow-[0_24px_60px_-14px_rgba(23,23,23,0.3)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border border-[#E8EAED] animate-modal-pop">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FFF4EC] text-[#E86A1C]">
            <Printer className="w-5 h-5" />
          </span>
          <div>
            <h2 className="font-display text-[16px] font-semibold text-[#171717] leading-tight">
              Planche de Coupons Prête à l&apos;Impression
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Lot <strong className="font-mono text-[#171717]">{batch.batchNumber}</strong> — {tickets.length} coupons physiques format découpable.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" pill onClick={onClose}>
            <X className="w-3.5 h-3.5" />
            <span>Fermer</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            pill
            onClick={handlePrint}
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Imprimer ({tickets.length} tickets)</span>
          </Button>
        </div>
      </div>

      {/* Grille de coupons imprimable */}
      <div
        id="printable-voucher-sheet"
        className="max-w-5xl w-full mx-auto bg-white p-6 sm:p-8 rounded-[24px] shadow-[0_28px_72px_-16px_rgba(23,23,23,0.3)] border border-[#E8EAED] print:border-0 print:shadow-none print:p-0 print:m-0 print:max-w-none print:w-full print:rounded-none animate-modal-pop"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 print:grid-cols-2 gap-4 print:gap-3">
          {tickets.map((ticket, index) => (
            <div
              key={ticket.id || index}
              className="border-2 border-dashed border-[#D5D9E0] print:border-[#171717] p-3.5 rounded-[16px] bg-white flex flex-col justify-between relative text-[#171717] break-inside-avoid print:shadow-none"
            >
              {/* En-tête Coupon */}
              <div>
                <div className="flex items-center justify-between pb-2 border-b border-[#F1F2F4] print:border-neutral-300">
                  <div className="flex items-center gap-1.5">
                    <MikxaLinkSymbol size={22} variant="mono-black" className="shrink-0" />
                    <span className="font-brand font-extrabold text-[13px] tracking-[-0.02em] text-[#0B0B0E]">
                      MIKXALINK
                    </span>
                  </div>
                  <span className="text-[11px] font-bold text-[#B84F0F] bg-[#FFF4EC] border border-[#F6C8A8] px-2 py-0.5 rounded-full print:border print:border-neutral-400">
                    {ticket.priceAmountXOF || unitPrice} FCFA
                  </span>
                </div>

                {/* Détails du forfait et Point de Vente d'origine */}
                <div className="mt-2 text-[11px]">
                  <div className="font-semibold text-[#0B0B0E] truncate">{displayPlan}</div>
                  <div className="text-[10px] text-[#6B7280] truncate mt-0.5 flex items-center gap-1">
                    <MapPin className="w-3 h-3 shrink-0 text-[#E86A1C]" />
                    <span className="truncate">{displayName}</span>
                  </div>
                </div>
              </div>

              {/* Code Coupon / Identifiants */}
              <div className="my-3 py-2.5 px-2 bg-[#F5F6F8] print:bg-neutral-100 border border-[#E8EAED] print:border-neutral-400 rounded-[12px] text-center">
                <div className="text-[9.5px] uppercase font-semibold text-[#6B7280] tracking-wider">
                  Code de Connexion
                </div>
                <div className="font-mono text-base sm:text-lg font-bold tracking-widest text-[#171717] select-all my-0.5">
                  {ticket.code}
                </div>
                {ticket.password && (
                  <div className="text-[11px] font-mono text-[#52525B] mt-0.5">
                    Passe : <strong className="text-[#171717]">{ticket.password}</strong>
                  </div>
                )}
              </div>

              {/* Instructions simples pour l'utilisateur final */}
              <div className="pt-1.5 border-t border-[#F1F2F4] print:border-neutral-300 text-[9px] text-[#6B7280] leading-tight">
                <div>1. Connectez-vous au réseau Wi-Fi MIKXALINK</div>
                <div>2. Ouvrez le navigateur et entrez ce code</div>
                <div className="flex justify-between items-center mt-1 text-[8px] text-[#9CA3AF] font-mono">
                  <span>Lot: {batch.batchNumber}</span>
                  <span>#{index + 1}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

