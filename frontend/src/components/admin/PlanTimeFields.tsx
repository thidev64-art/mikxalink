import React from 'react';

/**
 * Durée de connexion + validité d'un forfait, telles que le routeur MikroTik les applique lui-même :
 * - Durée : temps de connexion réellement consommé (le décompte s'arrête quand le client se déconnecte).
 * - Validité : délai maximal après la première connexion ; passé ce délai, le routeur coupe le ticket
 *   même s'il reste du temps de connexion. Optionnelle.
 */

type Unit = 'min' | 'h' | 'j';
const UNIT_MINUTES: Record<Unit, number> = { min: 1, h: 60, j: 1440 };

function bestUnit(minutes: number): Unit {
  if (minutes > 0 && minutes % 1440 === 0) return 'j';
  if (minutes > 0 && minutes % 60 === 0) return 'h';
  return 'min';
}

export function formatPlanMinutes(minutes: number | null | undefined): string {
  if (!minutes || minutes <= 0) return '—';
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  const parts: string[] = [];
  if (d) parts.push(`${d} j`);
  if (h) parts.push(`${h} h`);
  if (m) parts.push(`${m} min`);
  return parts.join(' ');
}

/** Validité effective d'un forfait (les anciens forfaits « validité calendaire » ont validité = durée). */
export function planValidityMinutes(plan: {
  timeAccountingMode?: string;
  durationMinutes: number;
  calendarExpiryAfterFirstLoginMinutes?: number | null;
}): number | null {
  if (plan.calendarExpiryAfterFirstLoginMinutes && plan.calendarExpiryAfterFirstLoginMinutes > 0) {
    return plan.calendarExpiryAfterFirstLoginMinutes;
  }
  return plan.timeAccountingMode === 'calendar_validity' ? plan.durationMinutes : null;
}

function DurationInput({
  minutes,
  onChange,
  disabled,
  allowEmpty,
}: {
  minutes: number | null;
  onChange: (m: number | null) => void;
  disabled?: boolean;
  allowEmpty?: boolean;
}) {
  const [unit, setUnit] = React.useState<Unit>(bestUnit(minutes ?? 0) === 'min' && !minutes ? 'h' : bestUnit(minutes ?? 0));
  const value = minutes ? minutes / UNIT_MINUTES[unit] : '';
  return (
    <div className="flex gap-1.5">
      <input
        type="number"
        inputMode="decimal"
        min={0}
        step="any"
        disabled={disabled}
        value={value === '' ? '' : Number.isInteger(value) ? value : Number(value).toFixed(2)}
        placeholder={allowEmpty ? 'Aucune' : 'Ex : 10'}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') return onChange(allowEmpty ? null : 0);
          const n = parseFloat(raw);
          onChange(Number.isNaN(n) || n <= 0 ? (allowEmpty ? null : 0) : Math.round(n * UNIT_MINUTES[unit]));
        }}
        className="flex-1 min-w-0 h-10 px-3 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-cobalt/30 bg-white"
      />
      <select
        value={unit}
        disabled={disabled}
        onChange={(e) => setUnit(e.target.value as Unit)}
        className="h-10 px-2 rounded-lg border border-slate-200 text-sm bg-white"
      >
        <option value="min">minutes</option>
        <option value="h">heures</option>
        <option value="j">jours</option>
      </select>
    </div>
  );
}

function Presets({
  items,
  current,
  onPick,
}: {
  items: Array<{ label: string; min: number | null }>;
  current: number | null;
  onPick: (m: number | null) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1 pt-1">
      {items.map((p) => (
        <button
          key={p.label}
          type="button"
          onClick={() => onPick(p.min)}
          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
            current === p.min ? 'bg-[#0B0B0E] text-white' : 'bg-slate-100 text-slate-600 hover:bg-[#FFF4EC] hover:text-[#B84F0F]'
          }`}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}

export function PlanTimeFields({
  durationMinutes,
  validityMinutes,
  onChange,
  disabled,
}: {
  durationMinutes: number;
  validityMinutes: number | null;
  onChange: (v: { durationMinutes: number; validityMinutes: number | null }) => void;
  disabled?: boolean;
}) {
  const [nonce, setNonce] = React.useState(0);
  const pick = (v: { durationMinutes: number; validityMinutes: number | null }) => {
    setNonce((n) => n + 1);
    onChange(v);
  };
  const validityTooShort = validityMinutes !== null && durationMinutes > 0 && validityMinutes < durationMinutes;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1">Durée de connexion *</label>
        <DurationInput
          key={`d-${nonce}-${durationMinutes === 0 ? 'empty' : 'set'}`}
          minutes={durationMinutes || null}
          disabled={disabled}
          onChange={(m) => onChange({ durationMinutes: m ?? 0, validityMinutes })}
        />
        <Presets
          items={[
            { label: '1 h', min: 60 },
            { label: '6 h', min: 360 },
            { label: '10 h', min: 600 },
            { label: '24 h', min: 1440 },
            { label: '7 j', min: 10080 },
            { label: '15 j', min: 21600 },
            { label: '30 j', min: 43200 },
          ]}
          current={durationMinutes}
          onPick={(m) => pick({ durationMinutes: m ?? 0, validityMinutes })}
        />
        <p className="text-[11px] text-slate-500 mt-1">
          Temps d’Internet réellement utilisé : le décompte s’arrête quand le client se déconnecte.
        </p>
      </div>
      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1">Validité après la 1re connexion</label>
        <DurationInput
          key={`v-${nonce}-${validityMinutes === null ? 'none' : 'set'}`}
          minutes={validityMinutes}
          allowEmpty
          disabled={disabled}
          onChange={(m) => onChange({ durationMinutes, validityMinutes: m })}
        />
        <Presets
          items={[
            { label: 'Aucune', min: null },
            { label: '= durée', min: durationMinutes || null },
            { label: '24 h', min: 1440 },
            { label: '30 h', min: 1800 },
            { label: '7 j', min: 10080 },
            { label: '30 j', min: 43200 },
          ]}
          current={validityMinutes}
          onPick={(m) => pick({ durationMinutes, validityMinutes: m })}
        />
        <p className={`text-[11px] mt-1 ${validityTooShort ? 'text-rose-600 font-semibold' : 'text-slate-500'}`}>
          {validityTooShort
            ? 'La validité doit être au moins égale à la durée de connexion.'
            : validityMinutes
              ? `Le routeur coupe le ticket ${formatPlanMinutes(validityMinutes)} après la 1re connexion, même s’il reste du temps.`
              : 'Sans validité, le ticket reste utilisable jusqu’à épuisement de sa durée.'}
        </p>
      </div>
    </div>
  );
}

/** Champs à envoyer à l'API pour une durée + validité. */
export function planTimePayload(durationMinutes: number, validityMinutes: number | null) {
  return {
    timeAccountingMode: 'accumulated_uptime' as const,
    durationMinutes,
    calendarExpiryAfterFirstLoginMinutes: validityMinutes,
  };
}
