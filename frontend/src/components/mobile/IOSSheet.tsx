import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

export interface IOSSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** Bouton à droite du titre (ex. « Tout lire »). */
  trailing?: React.ReactNode;
  children: React.ReactNode;
  /** Hauteur maximale de la feuille (défaut : 88 % de l'écran). */
  maxHeightClass?: string;
}

/**
 * Feuille modale iOS : monte du bas, poignée, coins 38 px, fond gris groupé,
 * fermeture en tirant vers le bas, en touchant le fond ou avec Échap.
 */
export function IOSSheet({ open, onClose, title, trailing, children, maxHeightClass = 'max-h-[88dvh]' }: IOSSheetProps) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const [drag, setDrag] = useState(0);
  const startY = useRef<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const id = requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)));
      return () => cancelAnimationFrame(id);
    }
    setVisible(false);
    const t = window.setTimeout(() => setMounted(false), 380);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  const onTouchStart = (e: React.TouchEvent) => {
    // On ne tire la feuille que depuis le haut de son contenu
    if ((bodyRef.current?.scrollTop ?? 0) > 0) return;
    startY.current = e.touches[0].clientY;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (startY.current === null) return;
    const dy = e.touches[0].clientY - startY.current;
    setDrag(dy > 0 ? dy : 0);
  };
  const onTouchEnd = () => {
    if (startY.current === null) return;
    startY.current = null;
    if (drag > 110) onClose();
    setDrag(0);
  };

  return createPortal(
    <div className="ios-app fixed inset-0 z-[80] lg:hidden" role="dialog" aria-modal="true" aria-label={title}>
      <div
        onClick={onClose}
        className={cn(
          'absolute inset-0 bg-black/35 transition-opacity duration-300',
          visible ? 'opacity-100' : 'opacity-0'
        )}
      />
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        style={{ transform: visible ? `translateY(${drag}px)` : 'translateY(100%)' }}
        className={cn(
          'absolute inset-x-0 bottom-0 flex flex-col rounded-t-[38px] bg-[#F2F2F7] shadow-[0_-10px_40px_rgba(0,0,0,0.18)]',
          drag ? 'transition-none' : 'transition-transform duration-[380ms] ease-[cubic-bezier(0.32,0.72,0,1)]',
          maxHeightClass
        )}
      >
        <div className="flex justify-center pt-2 pb-1 shrink-0">
          <span className="h-[5px] w-9 rounded-full bg-black/20" />
        </div>
        {(title || trailing) && (
          <div className="flex items-center justify-between gap-3 px-5 pt-1 pb-2 shrink-0">
            <h2 className="text-[20px] font-bold tracking-[-0.02em] text-black">{title}</h2>
            <div className="flex items-center gap-2">
              {trailing}
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer"
                className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-[#E3E3E8] text-[#6C6C70] active:scale-90 transition-transform"
              >
                <svg viewBox="0 0 14 14" className="h-3 w-3" aria-hidden="true">
                  <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          </div>
        )}
        <div
          ref={bodyRef}
          className="no-scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+20px)]"
        >
          {children}
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Groupe de lignes iOS (style Réglages) : fond blanc arrondi, séparateurs en retrait. */
export function IOSGroup({ header, children, footer }: { header?: string; children: React.ReactNode; footer?: string }) {
  return (
    <section className="mb-6">
      {header && (
        <h3 className="px-4 pb-1.5 text-[13px] font-normal uppercase tracking-[0.02em] text-[#6C6C70]">{header}</h3>
      )}
      <div className="overflow-hidden rounded-[26px] bg-white">{children}</div>
      {footer && <p className="px-4 pt-1.5 text-[13px] text-[#6C6C70]">{footer}</p>}
    </section>
  );
}

export interface IOSRowProps {
  icon?: React.ComponentType<{ className?: string }>;
  iconBg?: string;
  label: React.ReactNode;
  detail?: React.ReactNode;
  onClick?: () => void;
  chevron?: boolean;
  danger?: boolean;
  active?: boolean;
}

/** Ligne iOS : pastille d'icône colorée, libellé, détail gris et chevron. */
export function IOSRow({ icon: Icon, iconBg = '#8E8E93', label, detail, onClick, chevron = true, danger, active }: IOSRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full items-center gap-3 pl-4 text-left active:bg-[#D1D1D6]/60 transition-colors"
    >
      {Icon && (
        <span
          className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] text-white"
          style={{ background: iconBg }}
        >
          <Icon className="h-[17px] w-[17px]" />
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center gap-2 border-b border-[#C6C6C8]/70 py-[13px] pr-4 group-last:border-b-0">
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-[17px] tracking-[-0.01em]',
            danger ? 'text-[#FF3B30]' : 'text-black',
            active && 'font-semibold'
          )}
        >
          {label}
        </span>
        {detail && <span className="shrink-0 text-[15px] text-[#8E8E93]">{detail}</span>}
        {active && <span className="h-2 w-2 shrink-0 rounded-full bg-[#F07824]" />}
        {chevron && !danger && (
          <svg viewBox="0 0 8 14" className="h-[13px] w-[8px] shrink-0 text-[#C4C4C7]" aria-hidden="true">
            <path d="M1 1l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
    </button>
  );
}
