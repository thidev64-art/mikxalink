import React, { useState } from 'react';
import { RotateCw, Sliders } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import {
  TicketCodeCharset,
  TICKET_CODE_CHARSET_OPTIONS,
  buildSampleTicketCode,
} from '@/types/ticketFormat';

export interface TicketCodeFormatSelectorProps {
  codeLength: number;
  onCodeLengthChange: (length: number) => void;
  codeCharset: TicketCodeCharset;
  onCodeCharsetChange: (charset: TicketCodeCharset) => void;
  ticketPrefix: string;
  onTicketPrefixChange: (prefix: string) => void;
  minLength?: number;
  maxLength?: number;
  prefixPresets?: Array<{ label: string; value: string }>;
  compact?: boolean;
  prefixInputTestId?: string;
  lengthInputTestId?: string;
}

const DEFAULT_PREFIX_PRESETS = [
  { label: 'Aucun', value: '' },
  { label: 'WIFI-', value: 'WIFI-' },
  { label: 'TIK-', value: 'TIK-' },
  { label: 'MX-', value: 'MX-' },
];

export function TicketCodeFormatSelector({
  codeLength,
  onCodeLengthChange,
  codeCharset,
  onCodeCharsetChange,
  ticketPrefix,
  onTicketPrefixChange,
  minLength = 4,
  maxLength = 16,
  prefixPresets = DEFAULT_PREFIX_PRESETS,
  compact = false,
  prefixInputTestId,
  lengthInputTestId,
}: TicketCodeFormatSelectorProps): React.JSX.Element {
  const [previewSeed, setPreviewSeed] = useState(1);

  const selectedOption =
    TICKET_CODE_CHARSET_OPTIONS.find((o) => o.value === codeCharset) ??
    TICKET_CODE_CHARSET_OPTIONS[5];

  const sampleCode = buildSampleTicketCode(ticketPrefix, codeLength, codeCharset, previewSeed);

  return (
    <div className="rounded-2xl border border-[#E4E7EC] bg-[#F7F8FA] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#0B0B0E]">
          <Sliders className="w-3.5 h-3.5 text-[#E86A1C]" />
          <span>Format &amp; composition des codes</span>
        </div>

        {/* Aperçu en direct */}
        <div className="inline-flex items-center gap-2 rounded-full bg-[#0B0B0E] px-3 py-1 text-white">
          <span className="text-[10px] font-medium uppercase tracking-wider text-white/60">
            Aperçu
          </span>
          <span className="font-mono text-xs font-bold tracking-wider text-[#F5B841]">
            {sampleCode}
          </span>
          <button
            type="button"
            onClick={() => setPreviewSeed((s) => s + 1)}
            title="Générer un autre exemple"
            className="text-white/60 hover:text-white transition-colors cursor-pointer"
          >
            <RotateCw className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Longueur + Préfixe */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div className="space-y-1.5">
          <Input
            label={`Nombre de caractères (${minLength} à ${maxLength})`}
            type="number"
            inputMode="numeric"
            min={minLength}
            max={maxLength}
            step={1}
            value={codeLength > 0 ? codeLength : ''}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') {
                onCodeLengthChange(0);
                return;
              }
              const parsed = parseInt(raw, 10);
              if (!Number.isNaN(parsed)) {
                onCodeLengthChange(Math.min(maxLength, Math.max(0, parsed)));
              }
            }}
            onBlur={() => {
              if (!codeLength || codeLength < minLength) {
                onCodeLengthChange(minLength);
              } else if (codeLength > maxLength) {
                onCodeLengthChange(maxLength);
              }
            }}
            data-testid={lengthInputTestId}
          />
          <div className="flex flex-wrap gap-1 pt-0.5">
            {[4, 6, 8, 10, 12]
              .filter((len) => len >= minLength && len <= maxLength)
              .map((len) => (
                <button
                  key={len}
                  type="button"
                  onClick={() => onCodeLengthChange(len)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    codeLength === len
                      ? 'bg-[#0B0B0E] text-white'
                      : 'bg-white border border-[#E4E7EC] text-[#4B505C] hover:border-[#0B0B0E] hover:text-[#0B0B0E]'
                  }`}
                >
                  {len} car.
                </button>
              ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Input
            label="Préfixe (optionnel)"
            value={ticketPrefix}
            onChange={(e) => {
              const sanitized = e.target.value.replace(/[^A-Za-z0-9_-]/g, '');
              onTicketPrefixChange(sanitized);
            }}
            maxLength={10}
            placeholder="Ex: WIFI-, mx- ou vide"
            data-testid={prefixInputTestId}
          />
          <div className="flex flex-wrap gap-1 pt-0.5">
            {prefixPresets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => onTicketPrefixChange(preset.value)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                  ticketPrefix === preset.value
                    ? 'bg-[#0B0B0E] text-white'
                    : 'bg-white border border-[#E4E7EC] text-[#4B505C] hover:border-[#0B0B0E] hover:text-[#0B0B0E]'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Combinaisons de caractères */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <label className="text-xs font-semibold text-[#0B0B0E]">
            Combinaison de caractères autorisés
          </label>
          <span className="text-[11px] text-[#6B7280]">{selectedOption.description}</span>
        </div>

        <div
          className={`grid gap-2 ${
            compact ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'
          }`}
        >
          {TICKET_CODE_CHARSET_OPTIONS.map((option) => {
            const active = codeCharset === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => onCodeCharsetChange(option.value)}
                data-testid={`charset-option-${option.value}`}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all cursor-pointer ${
                  active
                    ? 'border-[#0B0B0E] bg-[#0B0B0E] text-white shadow-xs'
                    : 'border-[#E4E7EC] bg-white text-[#171717] hover:border-[#B8BEC9] hover:bg-[#FAFAFB]'
                }`}
              >
                <span className="text-xs font-semibold leading-tight truncate">{option.label}</span>
                <span
                  className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                    active
                      ? 'bg-[#E86A1C] text-white'
                      : 'bg-[#F2F4F7] text-[#4B505C]'
                  }`}
                >
                  {option.shortTag}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
