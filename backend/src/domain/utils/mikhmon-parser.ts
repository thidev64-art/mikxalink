/**
 * Lecture des conventions Mikhmon présentes sur un routeur MikroTik, pour importer dans Mikxalink
 * les profils et les tickets déjà en service sans rien modifier sur le routeur.
 *
 * - Profil : le script on-login de Mikhmon commence par
 *     :put (",<mode>,<prix>,<validité>,<prix de vente>,,<verrou MAC>,")
 *   mode = rem | ntf | remc | ntfc (supprimer / notifier, « c » = avec enregistrement des ventes).
 * - Ticket inutilisé : commentaire « vc-123-12.11.25-… » ou « up-… » (vc = code unique, up = identifiant + mot de passe).
 * - Ticket utilisé : Mikhmon remplace le commentaire par la date d'expiration, à l'heure du routeur :
 *     RouterOS 6 : « dec/12/2026 10:23:45 »   RouterOS 7 : « 2026-12-12 10:23:45 »
 */
import type { PlanExpirationMode } from '../types/common';

export interface MikhmonProfileMeta {
  expirationMode: PlanExpirationMode;
  priceXOF: number | null;
  sellingPriceXOF: number | null;
  validityMinutes: number | null;
  lockToMac: boolean;
}

const MODES: Record<string, PlanExpirationMode> = {
  rem: 'remove',
  ntf: 'notice',
  remc: 'remove_and_record',
  ntfc: 'notice_and_record',
};

/** Durée RouterOS / Mikhmon (« 1d », « 12h », « 1w2d », « 30m », « 1d06:00:00 ») en minutes ; null si absente. */
export function parseDurationMinutes(value: string | null | undefined): number | null {
  const v = (value || '').trim().toLowerCase();
  if (!v || v === '0' || v === '0s') return null;
  const colon = /^(?:(\d+)w)?(?:(\d+)d)?\s*(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(v);
  if (colon) {
    const s =
      Number(colon[1] || 0) * 604800 + Number(colon[2] || 0) * 86400 + Number(colon[3]) * 3600 + Number(colon[4]) * 60 + Number(colon[5]);
    return s > 0 ? Math.max(1, Math.round(s / 60)) : null;
  }
  const units = /^(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(v);
  if (!units || !units[0]) return null;
  const s =
    Number(units[1] || 0) * 604800 + Number(units[2] || 0) * 86400 + Number(units[3] || 0) * 3600 + Number(units[4] || 0) * 60 + Number(units[5] || 0);
  return s > 0 ? Math.max(1, Math.round(s / 60)) : null;
}

function toPrice(v: string | undefined): number | null {
  const n = Number(String(v || '').replace(/[^\d]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Métadonnées Mikhmon d'un profil ; null si le profil n'a pas été créé par Mikhmon. */
export function parseMikhmonProfileMeta(onLogin: string | null | undefined): MikhmonProfileMeta | null {
  const m = /:put\s*\(\s*"(,[^"]*)"\s*\)/.exec(onLogin || '');
  if (!m) return null;
  const parts = m[1].split(',');
  // parts[0] = '' ; [1] mode ; [2] prix ; [3] validité ; [4] prix de vente ; [5] '' ; [6] verrou
  if (parts.length < 5) return null;
  const mode = (parts[1] || '').trim().toLowerCase();
  return {
    expirationMode: MODES[mode] ?? 'none',
    priceXOF: toPrice(parts[2]),
    sellingPriceXOF: toPrice(parts[4]),
    validityMinutes: parseDurationMinutes(parts[3]),
    lockToMac: /^enable$/i.test((parts[6] || '').trim()),
  };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Date/heure écrite par le routeur (« dec/12/2026 10:23:45 », « 2026-12-12 10:23:45 », ou date seule),
 * convertie en instant UTC grâce au décalage horaire du routeur (minutes, heure routeur − UTC).
 */
export function parseRouterDateTime(text: string | null | undefined, routerOffsetMinutes = 0): Date | null {
  const t = (text || '').trim().toLowerCase();
  let y: number, mo: number, d: number;
  let hh = 0, mm = 0, ss = 0;
  const v6 = /([a-z]{3})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?/.exec(t);
  const v7 = /(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?/.exec(t);
  if (v6 && MONTHS.includes(v6[1])) {
    mo = MONTHS.indexOf(v6[1]);
    d = Number(v6[2]);
    y = Number(v6[3]);
    if (v6[4]) [hh, mm, ss] = [Number(v6[4]), Number(v6[5]), Number(v6[6])];
  } else if (v7) {
    y = Number(v7[1]);
    mo = Number(v7[2]) - 1;
    d = Number(v7[3]);
    if (v7[4]) [hh, mm, ss] = [Number(v7[4]), Number(v7[5]), Number(v7[6])];
  } else {
    return null;
  }
  const utc = Date.UTC(y, mo, d, hh, mm, ss) - routerOffsetMinutes * 60000;
  return Number.isFinite(utc) && y > 2000 && d >= 1 && d <= 31 ? new Date(utc) : null;
}

/** Décalage horaire du routeur (minutes, arrondi au quart d'heure) d'après son horloge et l'heure du serveur. */
export function routerOffsetMinutes(routerDate: string, routerTime: string, serverNow: Date): number {
  const asUtc = parseRouterDateTime(`${routerDate} ${routerTime}`, 0);
  if (!asUtc) return 0;
  const diff = (asUtc.getTime() - serverNow.getTime()) / 60000;
  return Math.round(diff / 15) * 15;
}

export type ImportedTicketState = 'unused' | 'active' | 'finished' | 'disabled';

export interface MikhmonUserLike {
  name: string;
  comment?: string | null;
  disabled?: boolean;
  limitUptime?: string | null;
  uptimeSeconds?: number;
  bytesIn?: number;
  bytesOut?: number;
  macAddress?: string | null;
}

export interface ClassifiedUser {
  state: ImportedTicketState;
  voucherMode: 'vc' | 'up' | null;
  batchTag: string | null;
  expiresAt: Date | null;
  limitUptimeMinutes: number | null;
  usedSeconds: number;
}

/** État d'un utilisateur Hotspot géré par Mikhmon. */
export function classifyMikhmonUser(u: MikhmonUserLike, now: Date, routerOffset = 0): ClassifiedUser {
  const comment = (u.comment || '').trim();
  const tag = /^(vc|up)-[^\s]*/i.exec(comment);
  const expiresAt = tag ? null : parseRouterDateTime(comment, routerOffset);
  const limitUptimeMinutes = parseDurationMinutes(u.limitUptime);
  const usedSeconds = u.uptimeSeconds || 0;
  const used = usedSeconds > 0 || (u.bytesIn || 0) > 0 || (u.bytesOut || 0) > 0 || Boolean(expiresAt);

  let state: ImportedTicketState;
  // Mikhmon « notifier » fige le compte avec limit-uptime=1s à l'expiration
  const frozen = limitUptimeMinutes !== null && limitUptimeMinutes <= 1 && used;
  if (expiresAt && expiresAt.getTime() <= now.getTime()) state = 'finished';
  else if (limitUptimeMinutes !== null && usedSeconds >= limitUptimeMinutes * 60) state = 'finished';
  else if (frozen) state = 'finished';
  else if (u.disabled) state = used ? 'finished' : 'disabled';
  else if (used) state = 'active';
  else state = 'unused';

  return {
    state,
    voucherMode: tag ? (tag[1].toLowerCase() as 'vc' | 'up') : null,
    batchTag: tag ? tag[0] : null,
    expiresAt,
    limitUptimeMinutes,
    usedSeconds,
  };
}
