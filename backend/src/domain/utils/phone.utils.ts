/**
 * Numéros de téléphone des clients (Mobile Money). Les points de vente sont au Togo : un numéro local
 * a 8 chiffres et l'indicatif +228 est facultatif. Un numéro d'un autre pays reste accepté s'il est
 * écrit en international (+229…, 00229…).
 */

const TOGO_COUNTRY_CODE = '228';

/** Retire espaces, tirets, points et parenthèses. */
function stripSeparators(raw: string): string {
  return raw.replace(/[\s\-.()]/g, '');
}

/**
 * Forme canonique d'un numéro saisi par un client, ou null s'il est invalide.
 * - Togo : 8 chiffres sans indicatif (« +228 90 11 22 33 » → « 90112233 »).
 * - Autre pays : « +<indicatif><numéro> », 8 à 15 chiffres.
 * Refuse un numéro local trop long (ex. « 78002565200 », numéro suivi du prix tapé par erreur).
 */
export function normalizeCustomerPhone(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  let value = stripSeparators(raw.trim());
  if (value.startsWith('00')) value = `+${value.slice(2)}`;

  if (value.startsWith('+')) {
    const digits = value.slice(1);
    if (!/^[0-9]{8,15}$/.test(digits)) return null;
    if (digits.startsWith(TOGO_COUNTRY_CODE)) {
      const local = digits.slice(TOGO_COUNTRY_CODE.length);
      return /^[0-9]{8}$/.test(local) ? local : null;
    }
    return `+${digits}`;
  }

  if (/^[0-9]{8}$/.test(value)) return value;
  // Indicatif togolais tapé sans « + »
  if (/^228[0-9]{8}$/.test(value)) return value.slice(TOGO_COUNTRY_CODE.length);
  return null;
}

export const CUSTOMER_PHONE_ERROR_MESSAGE =
  'Numéro invalide : saisissez les 8 chiffres de votre numéro Mobile Money (ex. 90112233), sans le montant.';

/**
 * Clé de regroupement d'un client, tolérante aux numéros déjà enregistrés avant la validation stricte :
 * « +22899405087 », « 22899405087 » et « 99405087 » donnent la même clé, et « 78002565200 »
 * (numéro + prix) est rattaché à « 78002565 ».
 */
export function customerPhoneKey(raw: string | null | undefined): string {
  if (!raw) return '';
  const normalized = normalizeCustomerPhone(raw);
  if (normalized) return normalized.replace(/\D/g, '');
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length > 8 && digits.startsWith(TOGO_COUNTRY_CODE)) {
    digits = digits.slice(TOGO_COUNTRY_CODE.length);
  }
  return digits.length > 8 ? digits.slice(0, 8) : digits;
}
