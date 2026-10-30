import crypto from 'crypto';

// Caractères lisibles évitant les confusions visuelles (0/O, 1/I/l)
export const UNAMBIGUOUS_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
// Chiffres excluant 0 et 1 (conforme à randN de Mikhmon pour éviter toute confusion sur ticket thermique)
export const UNAMBIGUOUS_NUMERIC_CHARS = '23456789';
export const NUMERIC_CHARS = '0123456789';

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
 * Génère un identifiant Hotspot alphanumérique sécurisé et sans ambiguïté visuelle.
 * Supporte une longueur personnalisée et un préfixe optionnel.
 */
export const generateTicketCode = (length = 8, prefix = ''): string => {
  const effectiveLength = Math.max(3, length);
  const bytes = crypto.randomBytes(effectiveLength);
  let result = '';
  for (let i = 0; i < effectiveLength; i++) {
    result += UNAMBIGUOUS_CHARS[bytes[i] % UNAMBIGUOUS_CHARS.length];
  }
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
  const bytes = crypto.randomBytes(effectiveLength);
  let result = '';
  for (let i = 0; i < effectiveLength; i++) {
    result += chars[bytes[i] % chars.length];
  }
  return result;
};
