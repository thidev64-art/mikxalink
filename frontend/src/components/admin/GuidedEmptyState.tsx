import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Info } from 'lucide-react';
import { Button } from '@/components/ui/Button';

/**
 * Page vide guidée : explique à quoi sert la page, propose de commencer, et signale
 * l'étape à faire avant quand elle manque (au lieu d'un simple « Aucun élément »).
 */
interface GuidedEmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  /** Exemples concrets ou points clés (2 ou 3 lignes courtes). */
  points?: string[];
  actionLabel?: string;
  onAction?: () => void;
  /** Étape manquante : remplace le bouton principal par un lien vers la page à compléter d'abord. */
  prerequisite?: { message: string; to: string; label: string } | null;
  /** Lien secondaire (ex. importer depuis Mikhmon). */
  secondary?: { label: string; to: string } | null;
}

export function GuidedEmptyState({
  icon,
  title,
  description,
  points,
  actionLabel,
  onAction,
  prerequisite,
  secondary,
}: GuidedEmptyStateProps): React.JSX.Element {
  return (
    <div className="py-12 px-4 text-center">
      <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFF4EC] text-[#E86A1C]">
        {icon}
      </div>
      <p className="font-display text-[16px] font-semibold text-[#171717]">{title}</p>
      <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-[#6B7280]">{description}</p>
      {points && points.length > 0 && (
        <ul className="mx-auto mt-3 max-w-md space-y-1 text-left text-[12.5px] text-[#4B5563]">
          {points.map((p) => (
            <li key={p} className="flex gap-2">
              <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#E86A1C]" aria-hidden="true" />
              <span>{p}</span>
            </li>
          ))}
        </ul>
      )}

      {prerequisite ? (
        <div className="mx-auto mt-5 max-w-md rounded-[14px] border border-[#F6C8A8] bg-[#FFF9F4] px-4 py-3 text-left">
          <p className="flex gap-2 text-[12.5px] text-[#7A3A10]">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{prerequisite.message}</span>
          </p>
          <Link
            to={prerequisite.to}
            className="mt-2 inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#B84F0F] hover:underline"
          >
            {prerequisite.label}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : (
        actionLabel &&
        onAction && (
          <div className="mt-5">
            <Button variant="primary" size="sm" pill onClick={onAction}>
              {actionLabel}
            </Button>
          </div>
        )
      )}

      {secondary && (
        <div className="mt-3">
          <Link to={secondary.to} className="text-[12.5px] font-semibold text-[#B84F0F] hover:underline">
            {secondary.label}
          </Link>
        </div>
      )}
    </div>
  );
}
