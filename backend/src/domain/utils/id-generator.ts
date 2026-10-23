import crypto from 'crypto';

// Caractères lisibles évitant les confusions visuelles (0/O, 1/I/l)
const UNAMBIGUOUS_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const NUMERIC_CHARS = '0123456789';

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
 */
export const generateTicketCode = (length = 8): string => {
  const bytes = crypto.randomBytes(length);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += UNAMBIGUOUS_CHARS[bytes[i] % UNAMBIGUOUS_CHARS.length];
  }
  return result;
};

/**
 * Génère un mot de passe ou code PIN numérique (ex: 6 chiffres).
 */
export const generateTicketPassword = (length = 6): string => {
  const bytes = crypto.randomBytes(length);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += NUMERIC_CHARS[bytes[i] % NUMERIC_CHARS.length];
  }
  return result;
};
