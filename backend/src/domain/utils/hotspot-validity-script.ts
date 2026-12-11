/**
 * Validité des tickets appliquée par le routeur MikroTik lui-même.
 *
 * - La durée de connexion (temps cumulé) est portée par `limit-uptime` sur chaque utilisateur Hotspot.
 * - La validité (fenêtre calendaire après la 1re connexion) n'existe pas nativement dans RouterOS :
 *   le profil du forfait reçoit un script `on-login` au MODÈLE FIXE ci-dessous. À la première connexion
 *   d'un ticket, le routeur crée sa propre minuterie (/system scheduler) ; quand elle arrive à échéance,
 *   le routeur coupe la session, désactive le ticket et supprime la minuterie. Rien ne dépend de Mikxalink.
 *
 * Sécurité : c'est le SEUL script que Mikxalink peut écrire sur un routeur. La garde des commandes
 * n'accepte `on-login` que s'il est strictement identique à ce modèle (seule la durée varie).
 */

/** Marqueur présent dans le script et sur les minuteries créées par le routeur. */
export const VALIDITY_SCRIPT_MARKER = 'mikxalink:validity';

/** Validité minimale / maximale acceptée (1 min, pour les essais, à 365 jours). */
export const MIN_VALIDITY_MINUTES = 1;
export const MAX_VALIDITY_MINUTES = 365 * 24 * 60;

/** Durée au format RouterOS : "1d06:00:00" ou "06:30:00". */
export function formatRouterOSInterval(minutes: number): string {
  const total = Math.round(minutes);
  const days = Math.floor(total / 1440);
  const rest = total % 1440;
  const hh = String(Math.floor(rest / 60)).padStart(2, '0');
  const mm = String(rest % 60).padStart(2, '0');
  return `${days > 0 ? `${days}d` : ''}${hh}:${mm}:00`;
}

/**
 * Script on-login du profil (une seule ligne, sans saut de ligne).
 * Ne crée la minuterie qu'une fois par ticket (première connexion) ; elle part de l'heure exacte
 * de cette connexion, ce qui reste juste après un redémarrage du routeur.
 */
export function buildValidityOnLoginScript(validityMinutes: number): string {
  if (
    !Number.isInteger(validityMinutes) ||
    validityMinutes < MIN_VALIDITY_MINUTES ||
    validityMinutes > MAX_VALIDITY_MINUTES
  ) {
    throw new Error(`Validité invalide : ${validityMinutes} minute(s)`);
  }
  const interval = formatRouterOSInterval(validityMinutes);
  return (
    `:local mxu $user; :local mxs ("mxv-" . $mxu); ` +
    `:if ([:len [/system scheduler find name=$mxs]] = 0) do={ ` +
    `/system scheduler add name=$mxs interval=${interval} ` +
    `start-date=[/system clock get date] start-time=[/system clock get time] ` +
    `comment="${VALIDITY_SCRIPT_MARKER}" ` +
    `on-event=("/ip hotspot active remove [find user=\\"" . $mxu . "\\"]; ` +
    `/ip hotspot user disable [find name=\\"" . $mxu . "\\"]; ` +
    `/system scheduler remove [find name=\\"" . $mxs . "\\"]") }`
  );
}

const INTERVAL_IN_SCRIPT = /interval=((?:\d+d)?\d{2}:\d{2}:00) /;

/** Validité (minutes) d'un script généré par buildValidityOnLoginScript, sinon null. */
export function parseValidityOnLoginScript(script: string | null | undefined): number | null {
  if (!script) return null;
  const m = INTERVAL_IN_SCRIPT.exec(script);
  if (!m) return null;
  const [, raw] = m;
  const dm = /^(?:(\d+)d)?(\d{2}):(\d{2}):00$/.exec(raw);
  if (!dm) return null;
  const minutes = Number(dm[1] || 0) * 1440 + Number(dm[2]) * 60 + Number(dm[3]);
  try {
    return buildValidityOnLoginScript(minutes) === script ? minutes : null;
  } catch {
    return null;
  }
}

/** Vrai si la valeur est exactement un script de validité Mikxalink (ou vide, pour le retirer). */
export function isAllowedOnLoginValue(value: string): boolean {
  return value === '' || parseValidityOnLoginScript(value) !== null;
}

/** Vrai si le script on-login actuel d'un profil est le nôtre (ou absent) : on peut alors le remplacer. */
export function isOwnedOrEmptyOnLogin(script: string | null | undefined): boolean {
  return !script || parseValidityOnLoginScript(script) !== null;
}

/**
 * Validité d'un forfait, en minutes après la 1re connexion (null = pas de limite calendaire).
 * - Validité explicite (calendarExpiryAfterFirstLoginMinutes) si renseignée.
 * - Ancien mode « validité calendaire » sans champ explicite : validité = durée.
 */
export function getPlanValidityMinutes(plan: {
  timeAccountingMode?: string;
  durationMinutes: number;
  calendarExpiryAfterFirstLoginMinutes?: number | null;
}): number | null {
  if (plan.calendarExpiryAfterFirstLoginMinutes && plan.calendarExpiryAfterFirstLoginMinutes > 0) {
    return plan.calendarExpiryAfterFirstLoginMinutes;
  }
  if (plan.timeAccountingMode === 'calendar_validity') return plan.durationMinutes;
  return null;
}

/** Script on-login attendu pour un forfait (null = aucun script). */
export function expectedOnLoginForPlan(plan: {
  timeAccountingMode?: string;
  durationMinutes: number;
  calendarExpiryAfterFirstLoginMinutes?: number | null;
}): string | null {
  const v = getPlanValidityMinutes(plan);
  if (!v) return null;
  return buildValidityOnLoginScript(Math.min(Math.max(Math.round(v), MIN_VALIDITY_MINUTES), MAX_VALIDITY_MINUTES));
}

/**
 * Mise à jour à appliquer au script on-login d'un profil existant :
 * - undefined : rien à faire (déjà bon, ou script tiers qu'on ne touche pas) ;
 * - string : nouveau script ('' pour retirer notre ancien script).
 */
export function onLoginUpdateFor(
  currentScript: string | null | undefined,
  expected: string | null
): string | undefined {
  const current = currentScript || '';
  const target = expected || '';
  if (current === target) return undefined;
  if (!isOwnedOrEmptyOnLogin(current)) return undefined;
  return target;
}

// ---------------------------------------------------------------------------
// Reconnexion automatique du même téléphone (MAC cookie, fonction native du Hotspot MikroTik)
// ---------------------------------------------------------------------------

/** Durée maximale de mémorisation d'un appareil (30 jours). */
export const MAX_MAC_COOKIE_MINUTES = 30 * 24 * 60;

/**
 * Réglage MAC cookie d'un profil de forfait : le routeur reconnecte seul l'appareil qui a déjà utilisé
 * un ticket, sans retaper le code, pendant la validité du forfait (ou sa durée s'il n'en a pas).
 * Un ticket expiré (désactivé) ou épuisé ne peut plus se reconnecter par ce biais.
 */
export function expectedMacCookieForPlan(plan: {
  timeAccountingMode?: string;
  durationMinutes: number;
  calendarExpiryAfterFirstLoginMinutes?: number | null;
}): { addMacCookie: true; macCookieTimeout: string } {
  const base = getPlanValidityMinutes(plan) ?? plan.durationMinutes;
  const minutes = Math.min(Math.max(Math.round(base || 0), 1), MAX_MAC_COOKIE_MINUTES);
  return { addMacCookie: true, macCookieTimeout: formatRouterOSInterval(minutes) };
}

/** Durée RouterOS ("1d06:00:00", "1d6h", "30m", "00:05:00") en secondes ; 0 si illisible. */
export function routerOSDurationToSeconds(value: string | null | undefined): number {
  if (!value) return 0;
  const v = value.trim();
  const colon = /^(?:(\d+)w\s*)?(?:(\d+)d\s*)?(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(v);
  if (colon) {
    return (
      Number(colon[1] || 0) * 604800 +
      Number(colon[2] || 0) * 86400 +
      Number(colon[3]) * 3600 +
      Number(colon[4]) * 60 +
      Number(colon[5])
    );
  }
  const units = /^(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
  if (!units || !units[0]) return 0;
  return (
    Number(units[1] || 0) * 604800 +
    Number(units[2] || 0) * 86400 +
    Number(units[3] || 0) * 3600 +
    Number(units[4] || 0) * 60 +
    Number(units[5] || 0)
  );
}

/** Vrai si le profil a déjà le bon réglage MAC cookie. */
export function macCookieMatches(
  profile: { addMacCookie?: boolean; macCookieTimeout?: string | null },
  expected: { macCookieTimeout: string }
): boolean {
  return (
    profile.addMacCookie === true &&
    routerOSDurationToSeconds(profile.macCookieTimeout) === routerOSDurationToSeconds(expected.macCookieTimeout)
  );
}

/** Méthodes de connexion Hotspot connues de RouterOS (garde de sécurité de login-by). */
export const HOTSPOT_LOGIN_METHODS = new Set(['mac', 'cookie', 'http-chap', 'http-pap', 'https', 'trial', 'mac-cookie']);

type PlanTimeLike = {
  timeAccountingMode?: string;
  durationMinutes: number;
  calendarExpiryAfterFirstLoginMinutes?: number | null;
};

/** Réglages du profil Hotspot portés par le routeur pour un forfait (à la création du profil). */
export function planProfileRouterSettings(plan: PlanTimeLike): {
  onLoginScript: string | null;
  addMacCookie: true;
  macCookieTimeout: string;
} {
  return { onLoginScript: expectedOnLoginForPlan(plan), ...expectedMacCookieForPlan(plan) };
}

/**
 * Met un profil existant en conformité (validité + reconnexion automatique). N'écrit sur le routeur
 * que si quelque chose diffère, et ne remplace jamais un script on-login installé par quelqu'un d'autre.
 * Retourne true si le profil a un script on-login tiers alors qu'une validité est attendue.
 */
export async function alignProfileRouterSettings(
  client: { updateHotspotProfile: (name: string, u: Record<string, unknown>) => Promise<unknown> },
  profileName: string,
  existing: { onLoginScript?: string | null; addMacCookie?: boolean; macCookieTimeout?: string | null },
  plan: PlanTimeLike
): Promise<{ foreignOnLogin: boolean }> {
  const expectedOnLogin = expectedOnLoginForPlan(plan);
  const onLoginUpdate = onLoginUpdateFor(existing.onLoginScript, expectedOnLogin);
  const mac = expectedMacCookieForPlan(plan);
  const update: Record<string, unknown> = {};
  if (onLoginUpdate !== undefined) update.onLoginScript = onLoginUpdate;
  if (!macCookieMatches(existing, mac)) Object.assign(update, mac);
  if (Object.keys(update).length > 0) await client.updateHotspotProfile(profileName, update);
  return {
    foreignOnLogin:
      onLoginUpdate === undefined && !!expectedOnLogin && (existing.onLoginScript || '') !== expectedOnLogin,
  };
}

/** Active la reconnexion automatique (mac-cookie) sur le serveur Hotspot ; sans effet si non pris en charge. */
export async function ensureMacCookieLogin(client: {
  ensureHotspotLoginByIncludes?: (m: 'mac-cookie') => Promise<unknown>;
}): Promise<void> {
  if (!client.ensureHotspotLoginByIncludes) return;
  try {
    await client.ensureHotspotLoginByIncludes('mac-cookie');
  } catch {
    // Non bloquant : le forfait reste utilisable avec la saisie du code
  }
}
