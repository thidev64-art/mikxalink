import React from 'react';
import { TicketBatchItem, TicketItem } from '@/services/batchService';
import { NetworkOnlineIcon } from '@/components/icons';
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

  const displayName = pointOfSaleName || batch.pointOfSaleName || 'Point de Vente TikWiFi';
  const displayPlan = planName || batch.planName || 'Forfait Internet Hotspot';
  const unitPrice = batch.unitPriceXOF || (batch.totalNominalValueXOF && batch.quantity ? Math.round(batch.totalNominalValueXOF / batch.quantity) : 0);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/80 backdrop-blur-sm flex flex-col p-4 sm:p-6">
      {/* Barre de contrôle non imprimable */}
      <div className="no-print max-w-5xl w-full mx-auto mb-4 bg-white p-4 rounded-2xl shadow-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border border-slate-200">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <span>🖨️</span> Planche de Coupons Prête à l'Impression
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Lot <strong>{batch.batchNumber}</strong> — {tickets.length} coupons physiques format découpable.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={onClose} className="text-xs">
            Fermer l'aperçu
          </Button>
          <Button
            size="sm"
            onClick={handlePrint}
            className="bg-yellow-400 hover:bg-yellow-500 text-slate-950 font-bold text-xs shadow-sm flex items-center gap-1.5"
          >
            <span>Imprimer la planche ({tickets.length} tickets)</span>
          </Button>
        </div>
      </div>

      {/* Grille de coupons imprimable */}
      <div
        id="printable-voucher-sheet"
        className="max-w-5xl w-full mx-auto bg-white p-6 sm:p-8 rounded-2xl shadow-2xl print:shadow-none print:p-0 print:m-0 print:max-w-none print:w-full print:rounded-none"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 print:grid-cols-2 gap-4 print:gap-3">
          {tickets.map((ticket, index) => (
            <div
              key={ticket.id || index}
              className="border-2 border-dashed border-slate-300 print:border-slate-800 p-3.5 rounded-xl bg-white flex flex-col justify-between relative text-slate-900 break-inside-avoid shadow-sm print:shadow-none"
            >
              {/* En-tête Coupon */}
              <div>
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 print:border-slate-300">
                  <div className="flex items-center gap-1.5">
                    <div className="w-6 h-6 rounded-md bg-yellow-400 text-slate-950 flex items-center justify-center font-black text-xs">
                      <NetworkOnlineIcon className="w-3.5 h-3.5" />
                    </div>
                    <span className="font-extrabold text-xs tracking-tight text-slate-950">
                      TikWiFi Hotspot
                    </span>
                  </div>
                  <span className="text-[11px] font-bold text-slate-950 bg-yellow-100 px-2 py-0.5 rounded print:border print:border-slate-400">
                    {ticket.priceAmountXOF || unitPrice} FCFA
                  </span>
                </div>

                {/* Détails du forfait et Point de Vente d'origine */}
                <div className="mt-2 text-[11px]">
                  <div className="font-bold text-slate-800 truncate">{displayPlan}</div>
                  <div className="text-[10px] text-slate-500 truncate mt-0.5">
                    📍 {displayName}
                  </div>
                </div>
              </div>

              {/* Code Coupon / Identifiants */}
              <div className="my-3 py-2.5 px-2 bg-slate-50 print:bg-slate-100 border border-slate-200 print:border-slate-400 rounded-lg text-center">
                <div className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  Code de Connexion
                </div>
                <div className="font-mono text-base sm:text-lg font-black tracking-widest text-slate-950 select-all my-0.5">
                  {ticket.code}
                </div>
                {ticket.password && (
                  <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                    Passe : <strong>{ticket.password}</strong>
                  </div>
                )}
              </div>

              {/* Instructions simples pour l'utilisateur final */}
              <div className="pt-1.5 border-t border-slate-100 print:border-slate-300 text-[9px] text-slate-500 leading-tight">
                <div>1. Connectez-vous au réseau Wi-Fi TikWiFi</div>
                <div>2. Ouvrez le navigateur et entrez ce code</div>
                <div className="flex justify-between items-center mt-1 text-[8px] text-slate-400 font-mono">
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

