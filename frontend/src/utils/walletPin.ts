/**
 * Code solde mémorisé sur le téléphone du client, pour le pré-remplir au prochain achat.
 * (Le navigateur du portail captif peut l'effacer : le code reste aussi affiché sur le reçu.)
 */
const KEY_PREFIX = 'mikxalink:wallet-pin:';

export function rememberWalletPin(phoneKey: string, pin: string): void {
  try {
    window.localStorage.setItem(KEY_PREFIX + phoneKey, pin);
  } catch {
    // stockage indisponible : sans conséquence
  }
}

export function recallWalletPin(phoneKey: string): string {
  try {
    return window.localStorage.getItem(KEY_PREFIX + phoneKey) || '';
  } catch {
    return '';
  }
}
