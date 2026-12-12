import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, MapPin, LayoutGrid, Rows3 } from 'lucide-react';
import { TicketBatchItem, TicketItem } from '@/services/batchService';
import { MikxaLinkSymbol } from '@/components/brand/MikxaLinkLogo';
import { Button } from '@/components/ui/Button';

interface PrintableTicketsSheetProps {
  batch: TicketBatchItem;
  tickets: TicketItem[];
  pointOfSaleName?: string;
  planName?: string;
  /** Nom du réseau imprimé en tête du petit ticket (zone Wi-Fi), comme « GJPB_WIFI » sur Mikhmon. */
  networkName?: string;
  onClose: () => void;
}

const FORMAT_STORAGE_KEY = 'mx-print-format';
const COMPACT_PER_PAGE = 70;

/** Impression : la planche seule, en pleine page et sur autant de pages que nécessaire. */
const SHEET_PRINT_CSS = `
@media print {
  body.mx-sheet-open > *:not(.mx-print-sheet-root) { display: none !important; }
  .mx-print-sheet-root { position: static !important; inset: auto !important; overflow: visible !important;
    background: none !important; backdrop-filter: none !important; padding: 0 !important; display: block !important; animation: none !important; }
  .mx-print-sheet-root #printable-voucher-sheet { animation: none !important; }
}
`;

/** Durée au format RouterOS / Mikhmon (validité sans semaines, comme Mikhmon : « 7d ») : 10080 → « 1w », 1440 → « 1d », 720 → « 12h », 90 → « 90m ». */
function formatRouterDuration(minutes: number | null | undefined, weeks = true): string {
  const m = Math.round(Number(minutes) || 0);
  if (m <= 0) return '';
  if (weeks && m % 10080 === 0) return String(m / 10080) + 'w';
  if (m % 1440 === 0) return String(m / 1440) + 'd';
  if (m % 60 === 0) return String(m / 60) + 'h';
  return String(m) + 'm';
}

/** Styles du petit format, calqué sur le ticket Mikhmon : 5 colonnes × 14 rangées par feuille A4 (marges 8 mm). */
const COMPACT_CSS = `
.mx-compact-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; }
.mx-compact-ticket { border: 1px solid #222; padding: 3px; background: #fff; color: #111; overflow: hidden;
  font-family: Arial, Helvetica, sans-serif; }
.mx-compact-inner { border: 2px solid #222; height: 100%; padding: 2px 4px 3px; display: flex; flex-direction: column; justify-content: space-between; box-sizing: border-box; }
.mx-compact-head { display: flex; justify-content: space-between; align-items: baseline; gap: 4px; font-weight: 700; font-size: 12px;
  border-bottom: 1px solid #222; padding-bottom: 1px; line-height: 1.15; }
.mx-compact-head span:first-child { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.mx-compact-label { text-align: center; font-size: 10px; margin: 2px 0 1px; line-height: 1.1; }
.mx-compact-box { border: 1px solid #222; text-align: center; line-height: 1.15; }
.mx-compact-code { font-weight: 700; font-size: 15px; padding: 1px 2px; word-break: break-all; }
.mx-compact-up { display: flex; gap: 3px; }
.mx-compact-up .mx-compact-box { flex: 1 1 0; min-width: 0; }
.mx-compact-up small { display: block; font-size: 7px; font-weight: 400; }
.mx-compact-up .mx-compact-code { font-size: 12px; }
.mx-compact-foot { margin-top: 2px; font-weight: 700; font-size: 9.5px; padding: 1px 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@media (max-width: 640px) { .mx-compact-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media print {
  @page { size: A4 portrait; margin: 8mm; }
  .mx-compact-page { break-after: page; page-break-after: always; }
  .mx-compact-page:last-child { break-after: auto; page-break-after: auto; }
  .mx-compact-grid { grid-template-columns: repeat(5, 38.2mm); grid-auto-rows: 19.4mm; gap: 0.5mm; }
  .mx-compact-ticket { height: 19.4mm; padding: 0.6mm; break-inside: avoid; box-sizing: border-box; }
  .mx-compact-inner { padding: 0.3mm 1mm 0.5mm; border-width: 0.45mm; }
  .mx-compact-head { font-size: 8.5pt; border-bottom-width: 0.2mm; }
  .mx-compact-label { font-size: 6.5pt; margin: 0.3mm 0 0.1mm; }
  .mx-compact-box { border-width: 0.25mm; }
  .mx-compact-code { font-size: 11pt; padding: 0.2mm 0.5mm; }
  .mx-compact-up .mx-compact-code { font-size: 7.5pt; }
  .mx-compact-up small { font-size: 4.5pt; }
  .mx-compact-foot { font-size: 7pt; margin-top: 0.4mm; padding: 0.2mm 0.5mm; }
}
`;

export function PrintableTicketsSheet({
  batch,
  tickets,
  pointOfSaleName,
  planName,
  networkName,
  onClose,
}: PrintableTicketsSheetProps): React.JSX.Element {
  // Format de la planche : « mikxalink » (grand, illustré) ou « compact » (80 tickets par A4, façon Mikhmon)
  const [format, setFormat] = useState<'mikxalink' | 'compact'>(() => {
    try {
      return window.localStorage.getItem(FORMAT_STORAGE_KEY) === 'compact' ? 'compact' : 'mikxalink';
    } catch {
      return 'mikxalink';
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(FORMAT_STORAGE_KEY, format);
    } catch {
      /* stockage indisponible : le choix reste valable pour cette planche */
    }
  }, [format]);

  // À l'impression, seule la planche est imprimée (pas la page derrière ni le fond de la fenêtre)
  useEffect(() => {
    document.body.classList.add('mx-sheet-open');
    return () => document.body.classList.remove('mx-sheet-open');
  }, []);

  const handlePrint = () => {
    window.print();
  };

  const displayName = pointOfSaleName || batch.pointOfSaleName || 'Point de Vente MIKXALINK';
  const displayPlan = planName || batch.planName || 'Forfait Internet Hotspot';
  // Petit format : validité puis durée de connexion, comme Mikhmon (« 7d 1w Fcfa 500.00 »)
  const snap = (batch.planSnapshot || {}) as Record<string, any>;
  const compactValidity =
    snap.timeAccountingMode === 'calendar_validity' ? snap.durationMinutes : snap.calendarExpiryAfterFirstLoginMinutes;
  const compactUptime = snap.timeAccountingMode === 'calendar_validity' ? null : snap.durationMinutes;
  const compactTimes = [formatRouterDuration(compactValidity, false), formatRouterDuration(compactUptime)].filter(Boolean).join(' ');
  const compactNetwork = networkName || displayName;
  const unitPrice = batch.unitPriceXOF || (batch.totalNominalValueXOF && batch.quantity ? Math.round(batch.totalNominalValueXOF / batch.quantity) : 0);

  return createPortal(
    <div className="mx-print-sheet-root fixed inset-0 z-50 overflow-y-auto no-scrollbar bg-[#171717]/75 backdrop-blur-[5px] flex flex-col p-4 sm:p-6 animate-backdrop-in">
      <style>{SHEET_PRINT_CSS}</style>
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

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-full border border-[#E8EAED] bg-[#F5F6F8] p-0.5" role="group" aria-label="Format des tickets">
            <button
              type="button"
              onClick={() => setFormat('mikxalink')}
              aria-pressed={format === 'mikxalink'}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                format === 'mikxalink' ? 'bg-white text-[#171717] shadow-sm' : 'text-[#6B7280] hover:text-[#171717]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Format Mikxalink
            </button>
            <button
              type="button"
              onClick={() => setFormat('compact')}
              aria-pressed={format === 'compact'}
              title="Petits tickets à découper, au modèle Mikhmon : jusqu'à 70 tickets par feuille A4"
              className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                format === 'compact' ? 'bg-white text-[#171717] shadow-sm' : 'text-[#6B7280] hover:text-[#171717]'
              }`}
            >
              <Rows3 className="w-3.5 h-3.5" />
              Petit format (70 / A4)
            </button>
          </div>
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
            <span>
              Imprimer ({tickets.length} tickets
              {format === 'compact' ? ` · ${Math.max(1, Math.ceil(tickets.length / COMPACT_PER_PAGE))} page${tickets.length > COMPACT_PER_PAGE ? 's' : ''} A4` : ''})
            </span>
          </Button>
        </div>
      </div>

      {/* Grille de coupons imprimable */}
      <div
        id="printable-voucher-sheet"
        className="max-w-5xl w-full mx-auto bg-white p-6 sm:p-8 rounded-[24px] shadow-[0_28px_72px_-16px_rgba(23,23,23,0.3)] border border-[#E8EAED] print:border-0 print:shadow-none print:p-0 print:m-0 print:max-w-none print:w-full print:rounded-none animate-modal-pop"
      >
        {format === 'compact' ? (
          <>
            <style>{COMPACT_CSS}</style>
            {Array.from({ length: Math.ceil(tickets.length / COMPACT_PER_PAGE) }, (_, page) => (
              <div key={page} className="mx-compact-page mb-6 print:mb-0">
                <div className="mx-compact-grid">
                  {tickets.slice(page * COMPACT_PER_PAGE, (page + 1) * COMPACT_PER_PAGE).map((ticket, i) => {
                    const index = page * COMPACT_PER_PAGE + i;
                    const isUserPass = Boolean(ticket.password) && ticket.password !== ticket.code;
                    return (
                      <div key={ticket.id || index} className="mx-compact-ticket">
                        <div className="mx-compact-inner">
                          <div className="mx-compact-head">
                            <span>{compactNetwork}</span>
                            <span>[{index + 1}]</span>
                          </div>
                          {isUserPass ? (
                            <div className="mx-compact-up" style={{ marginTop: 2 }}>
                              <div className="mx-compact-box mx-compact-code">
                                <small>Identifiant</small>
                                {ticket.code}
                              </div>
                              <div className="mx-compact-box mx-compact-code">
                                <small>Mot de passe</small>
                                {ticket.password}
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="mx-compact-label">Code Voucher</div>
                              <div className="mx-compact-box mx-compact-code">{ticket.code}</div>
                            </>
                          )}
                          <div className="mx-compact-box mx-compact-foot">
                            {compactTimes ? compactTimes + ' ' : ''}Fcfa {(ticket.priceAmountXOF || unitPrice).toFixed(2)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </>
        ) : (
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
        )}
      </div>
    </div>,
    document.body
  );
}

