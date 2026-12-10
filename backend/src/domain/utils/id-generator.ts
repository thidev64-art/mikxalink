import crypto from 'crypto';
import type { TicketCodeCharset } from '../types/common';

// Caractères lisibles évitant les confusions visuelles (0/O, 1/I/l)
export const UNAMBIGUOUS_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
// Chiffres excluant 0 et 1 (conforme à randN de Mikhmon pour éviter toute confusion sur ticket thermique)
export const UNAMBIGUOUS_NUMERIC_CHARS = '23456789';
export const NUMERIC_CHARS = '0123456789';
export const LOWERCASE_UNAMBIGUOUS_CHARS = 'abcdefghjkmnpqrstuvwxyz';
export const UPPERCASE_UNAMBIGUOUS_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export const TICKET_CODE_CHARSET_VALUES: readonly TicketCodeCharset[] = [
  'digits',
  'lowercase',
  'uppercase',
  'letters_mixed',
  'alphanumeric_lower',
  'alphanumeric_upper',
  'alphanumeric_mixed',
] as const;

const CHARSET_BUCKETS: Record<TicketCodeCharset, readonly string[]> = {
  digits: [NUMERIC_CHARS],
  lowercase: [LOWERCASE_UNAMBIGUOUS_CHARS],
  uppercase: [UPPERCASE_UNAMBIGUOUS_CHARS],
  letters_mixed: [LOWERCASE_UNAMBIGUOUS_CHARS, UPPERCASE_UNAMBIGUOUS_CHARS],
  alphanumeric_lower: [UNAMBIGUOUS_NUMERIC_CHARS, LOWERCASE_UNAMBIGUOUS_CHARS],
  alphanumeric_upper: [UNAMBIGUOUS_NUMERIC_CHARS, UPPERCASE_UNAMBIGUOUS_CHARS],
  alphanumeric_mixed: [
    UNAMBIGUOUS_NUMERIC_CHARS,
    LOWERCASE_UNAMBIGUOUS_CHARS,
    UPPERCASE_UNAMBIGUOUS_CHARS,
  ],
};

export const generateEntityId = (prefix: string): string => {
  const uuid = crypto.randomUUID().replace(/-/g, '').substring(0, 16);
  return `${prefix}-${uuid}`;
};

export const generateBatchNumber = (sequenceNumber: number, year = new Date().getFullYear()): string => {
  const padded = String(sequenceNumber).padStart(4, '0');
  return `LOT-${year}-${padded}`;
};

export const generateSaleNumber = (sequenceNumber: number, year = new Date().getFullYear()): string => {
  const padded = String(sequenceNumber).padStart(5, '0');
  return `VNT-${year}-${padded}`;
};

export const generatePaymentReference = (sequenceNumber: number, year = new Date().getFullYear()): string => {
  const padded = String(sequenceNumber).padStart(5, '0');
  return `PAY-${year}-${padded}`;
};

export const generateCommissionReference = (sequenceNumber: number, year = new Date().getFullYear()): string => {
  const padded = String(sequenceNumber).padStart(5, '0');
  return `COM-${year}-${padded}`;
};

/**
 * Génère un identifiant Hotspot sécurisé selon la longueur, le préfixe et la combinaison de caractères choisis.
 * Pour les combinaisons multi-groupes (ex: lettres + chiffres), garantit la présence d'au moins
 * un caractère de chaque groupe avec mélange cryptographique (Fisher-Yates + crypto.randomInt).
 */
export const generateTicketCode = (
  length = 8,
  prefix = '',
  charset: TicketCodeCharset = 'alphanumeric_upper'
): string => {
  const effectiveLength = Math.max(3, Math.min(16, Math.trunc(length) || 8));
  const buckets = CHARSET_BUCKETS[charset] ?? CHARSET_BUCKETS.alphanumeric_upper;
  const combinedPool = buckets.join('');

  const chars: string[] = [];

  if (buckets.length > 1 && effectiveLength >= buckets.length) {
    for (const bucket of buckets) {
      chars.push(bucket[crypto.randomInt(0, bucket.length)]);
    }
  }

  while (chars.length < effectiveLength) {
    chars.push(combinedPool[crypto.randomInt(0, combinedPool.length)]);
  }

  // Mélange cryptographique Fisher-Yates
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  const result = chars.join('');
  return prefix ? `${prefix}${result}` : result;
};

/**
 * Génère un mot de passe ou code PIN numérique (ex: 4 ou 6 chiffres).
 * Par défaut, utilise l'alphabet UNAMBIGUOUS_NUMERIC_CHARS ('23456789') inspiré de Mikhmon,
 * excluant 0 et 1 pour une lisibilité optimale sur imprimante thermique.
 */
export const generateTicketPassword = (length = 6, unambiguous = true): string => {
  const effectiveLength = Math.max(3, length);
  const chars = unambiguous ? UNAMBIGUOUS_NUMERIC_CHARS : NUMERIC_CHARS;
  let result = '';
  for (let i = 0; i < effectiveLength; i++) {
    result += chars[crypto.randomInt(0, chars.length)];
  }
  return result;
};
