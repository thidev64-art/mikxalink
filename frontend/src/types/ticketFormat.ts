export type TicketCodeCharset =
  | 'digits'
  | 'lowercase'
  | 'uppercase'
  | 'letters_mixed'
  | 'alphanumeric_lower'
  | 'alphanumeric_upper'
  | 'alphanumeric_mixed';

export interface TicketCodeCharsetOption {
  value: TicketCodeCharset;
  label: string;
  shortTag: string;
  description: string;
}

export const TICKET_CODE_CHARSET_OPTIONS: readonly TicketCodeCharsetOption[] = [
  {
    value: 'digits',
    label: 'Chiffres uniquement',
    shortTag: '0-9',
    description: 'Code purement numérique (facile à saisir au pavé numérique).',
  },
  {
    value: 'lowercase',
    label: 'Minuscules uniquement',
    shortTag: 'a-z',
    description: 'Lettres minuscules sans caractères ambigus (i, l, o exclus).',
  },
  {
    value: 'uppercase',
    label: 'Majuscules uniquement',
    shortTag: 'A-Z',
    description: 'Lettres majuscules sans caractères ambigus (I, O exclus).',
  },
  {
    value: 'letters_mixed',
    label: 'Min. + Maj.',
    shortTag: 'a-z A-Z',
    description: 'Combinaison de lettres minuscules et majuscules.',
  },
  {
    value: 'alphanumeric_lower',
    label: 'Minuscules + Chiffres',
    shortTag: 'a-z 0-9',
    description: 'Lettres minuscules et chiffres lisibles.',
  },
  {
    value: 'alphanumeric_upper',
    label: 'Majuscules + Chiffres',
    shortTag: 'A-Z 0-9',
    description: 'Format standard lisible sans 0/O ni 1/I.',
  },
  {
    value: 'alphanumeric_mixed',
    label: 'Min + Maj + Chiffres',
    shortTag: 'aA 0-9',
    description: 'Sécurité maximale combinant minuscules, majuscules et chiffres.',
  },
] as const;

const SAMPLE_POOLS: Record<TicketCodeCharset, readonly string[]> = {
  digits: ['4829150376482915'],
  lowercase: ['kmpqrxvwzabcdefghjkm'],
  uppercase: ['KMPQRXVWZABCDEFGHJKM'],
  letters_mixed: ['kmpqrxvwzabcdefghjkm', 'KMPQRXVWZABCDEFGHJKM'],
  alphanumeric_lower: ['234567894829', 'kmpqrxvwzabc'],
  alphanumeric_upper: ['234567894829', 'KMPQRXVWZABC'],
  alphanumeric_mixed: ['23456789', 'kmpqrxvwzabc', 'KMPQRXVWZABC'],
};

export function getTicketCharsetShortTag(charset?: TicketCodeCharset | null): string {
  const match = TICKET_CODE_CHARSET_OPTIONS.find((o) => o.value === charset);
  return match ? match.shortTag : 'A-Z 0-9';
}

export function getTicketCharsetLabel(charset?: TicketCodeCharset | null): string {
  const match = TICKET_CODE_CHARSET_OPTIONS.find((o) => o.value === charset);
  return match ? match.label : 'Majuscules + Chiffres';
}

/**
 * Génère un exemple représentatif côté interface respectant exactement la longueur,
 * le préfixe et la combinaison de caractères choisie.
 */
export function buildSampleTicketCode(
  prefix: string,
  length: number,
  charset: TicketCodeCharset = 'alphanumeric_upper',
  seed = 0
): string {
  const safeLen = Math.min(16, Math.max(3, Math.trunc(Number(length)) || 6));
  const buckets = SAMPLE_POOLS[charset] ?? SAMPLE_POOLS.alphanumeric_upper;
  const combined = buckets.join('');
  const cleanPrefix = (prefix || '').trim();

  const chars: string[] = [];
  if (buckets.length > 1 && safeLen >= buckets.length) {
    buckets.forEach((b, idx) => {
      chars.push(b[(seed * 5 + idx * 3) % b.length]);
    });
  }

  let cursor = seed * 7 + 3;
  while (chars.length < safeLen) {
    chars.push(combined[cursor % combined.length]);
    cursor += 5;
  }

  // Permutation déterministe selon seed pour un rendu naturel
  for (let i = chars.length - 1; i > 0; i--) {
    const j = (seed * 13 + i * 7) % (i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return `${cleanPrefix}${chars.join('')}`;
}
