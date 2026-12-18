/**
 * Numéro Mobile Money du client. Même règle que le serveur (backend/src/domain/utils/phone.utils.ts) :
 * au Togo, 8 chiffres, l'indicatif +228 étant retiré ; un numéro étranger s'écrit en international.
 */
export function normalizeCustomerPhone(raw: string): string | null {
  let value = raw.trim().replace(/[\s\-.()]/g, '');
  if (value.startsWith('00')) value = `+${value.slice(2)}`;

  if (value.startsWith('+')) {
    const digits = value.slice(1);
    if (!/^[0-9]{8,15}$/.test(digits)) return null;
    if (digits.startsWith('228')) {
      const local = digits.slice(3);
      return /^[0-9]{8}$/.test(local) ? local : null;
    }
    return `+${digits}`;
  }

  if (/^[0-9]{8}$/.test(value)) return value;
  if (/^228[0-9]{8}$/.test(value)) return value.slice(3);
  return null;
}

/** Message d'erreur adapté à ce que le client a tapé. */
export function customerPhoneErrorMessage(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!raw.trim().startsWith('+') && digits.length > 8 && !digits.startsWith('228')) {
    return 'Le numéro est trop long : saisissez seulement les 8 chiffres de votre numéro, sans le montant (ex. 90112233).';
  }
  if (digits.length < 8) {
    return 'Le numéro est trop court : il faut les 8 chiffres de votre numéro Mobile Money (ex. 90112233).';
  }
  return 'Numéro invalide : saisissez les 8 chiffres de votre numéro Mobile Money (ex. 90112233).';
}
