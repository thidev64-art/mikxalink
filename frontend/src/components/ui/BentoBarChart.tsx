import React, { useState } from 'react';
import { cn } from '@/lib/utils';

export interface BentoBarItem {
  label: string;
  primaryValue: number;
  secondaryValue?: number;
  highlight?: boolean;
  formattedPrimary?: string;
  formattedSecondary?: string;
}

export interface BentoBarChartProps {
  data: BentoBarItem[];
  title?: string;
  primaryLabel?: string;
  secondaryLabel?: string;
  height?: number;
  emptyText?: string;
  className?: string;
}

/**
 * Graphique empilé Finexy (`e691f8a6`) :
 * - Conteneur interne gris doux `#F5F6F8` arrondi `16px`
 * - Barre inférieure Noir `#171717` + écart propre + barre supérieure Orange `#F07824` hachurée en diagonale
 * - Aucune donnée fictive : affiche un état vide honnête si aucune donnée réelle n'est présente.
 */
export function BentoBarChart({
  data,
  title = 'Encaissements & Volumes',
  primaryLabel = 'Nominal',
  secondaryLabel,
  height = 176,
  emptyText = 'Aucune donnée réelle disponible sur cette période.',
  className,
}: BentoBarChartProps): React.JSX.Element {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const totals = data.map((d) => (d.primaryValue || 0) + (d.secondaryValue || 0));
  const maxVal = Math.max(...totals, 0);

  // Formatage des graduations Y réelles (ex: 50k, 30k, 10k, 0)
  const formatAxisTick = (val: number) => {
    if (val <= 0) return '0';
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (val >= 1_000) return `${Math.round(val / 1_000)}k`;
    return `${Math.round(val)}`;
  };

  const yTicks =
    maxVal > 0
      ? [maxVal, Math.round(maxVal * 0.66), Math.round(maxVal * 0.33), 0]
      : [0];

  return (
    <div className={cn('rounded-[16px] bg-[#F5F6F8] p-4 w-full select-none', className)}>
      {/* En-tête interne & légende (exact Finexy) */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-[#171717]">{title}</span>
        <div className="flex items-center gap-3.5 text-[11px] font-medium text-[#6B7280]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[3px] bg-[#F07824]" />
            {primaryLabel}
          </span>
          {secondaryLabel && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-[#171717]" />
              {secondaryLabel}
            </span>
          )}
        </div>
      </div>

      {data.length === 0 || maxVal <= 0 ? (
        <div
          className="flex items-center justify-center rounded-xl border border-dashed border-[#D5D9E0] bg-white/70 px-4 text-center text-xs text-[#6B7280]"
          style={{ height }}
        >
          {emptyText}
        </div>
      ) : (
        <div className="flex items-stretch gap-2.5" style={{ height }}>
          {/* Axe Y gradué */}
          <div className="flex flex-col justify-between pb-6 pt-3 text-[10px] font-medium text-[#9CA3AF] tabular-nums text-right min-w-[28px]">
            {yTicks.map((tick, idx) => (
              <span key={idx}>{formatAxisTick(tick)}</span>
            ))}
          </div>

          {/* Zone des barres empilées */}
          <div className="relative flex-1 flex items-end justify-between gap-2 sm:gap-2.5 pt-3">
            {/* Lignes horizontales discrètes */}
            <div className="pointer-events-none absolute inset-x-0 top-3 bottom-6 flex flex-col justify-between">
              {yTicks.map((_, i) => (
                <div key={i} className="w-full border-t border-dashed border-[#E2E5EB]" />
              ))}
            </div>

            {data.map((item, idx) => {
              const primary = Math.max(0, item.primaryValue || 0);
              const secondary = Math.max(0, item.secondaryValue || 0);
              const total = primary + secondary;
              const totalPct = maxVal > 0 ? Math.max((total / maxVal) * 100, total > 0 ? 12 : 0) : 0;

              // Proportions visuelles propres pour les deux segments empilés
              const hasBoth = primary > 0 && secondary > 0;
              const topShare = hasBoth
                ? Math.max(28, Math.min(72, (primary / total) * 100))
                : primary > 0
                  ? 100
                  : 0;
              const bottomShare = hasBoth ? 100 - topShare : secondary > 0 ? 100 : 0;

              const isHovered = hoveredIdx === idx;

              return (
                <div
                  key={`${item.label}-${idx}`}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="relative z-10 flex flex-1 flex-col items-center h-full justify-end group"
                >
                  {/* Tooltip Noir Finexy au survol */}
                  {isHovered && (
                    <div className="pointer-events-none absolute -top-1 left-1/2 -translate-x-1/2 -translate-y-full z-30 whitespace-nowrap rounded-xl bg-[#171717] px-3 py-1.5 text-[11px] text-white shadow-floating animate-fade-up">
                      <div className="text-[10px] font-semibold text-[#FFC247] mb-0.5">
                        {item.label}
                      </div>
                      <div className="flex items-center gap-3 tabular-nums font-medium">
                        <span>
                          {primaryLabel} :{' '}
                          <strong className="text-white">
                            {item.formattedPrimary ?? primary.toLocaleString('fr-FR')}
                          </strong>
                        </span>
                        {secondaryLabel && item.secondaryValue !== undefined && (
                          <span className="text-neutral-300">
                            {secondaryLabel} :{' '}
                            <strong className="text-white">
                              {item.formattedSecondary ?? secondary.toLocaleString('fr-FR')}
                            </strong>
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Colonne de barre empilée */}
                  <div className="w-full max-w-[30px] flex-1 flex items-end justify-center">
                    <div
                      className="w-full flex flex-col justify-end gap-[3px] transition-all duration-300"
                      style={{ height: `${totalPct}%` }}
                    >
                      {/* Segment supérieur : Orange hachuré en diagonale (Finexy signature) */}
                      {topShare > 0 && (
                        <div
                          className={cn(
                            'w-full rounded-[7px] bg-hatched-orange transition-transform duration-150',
                            isHovered && 'scale-x-105'
                          )}
                          style={{ height: `${topShare}%`, minHeight: 10 }}
                        />
                      )}

                      {/* Segment inférieur : Noir solide #171717 (Finexy signature) */}
                      {bottomShare > 0 && (
                        <div
                          className={cn(
                            'w-full rounded-[7px] bg-[#171717] transition-transform duration-150',
                            isHovered && 'scale-x-105'
                          )}
                          style={{ height: `${bottomShare}%`, minHeight: 10 }}
                        />
                      )}
                    </div>
                  </div>

                  {/* Libellé X */}
                  <span
                    className={cn(
                      'mt-2 text-[10.5px] font-medium truncate max-w-full transition-colors',
                      isHovered ? 'text-[#171717] font-semibold' : 'text-[#6B7280]'
                    )}
                  >
                    {item.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
