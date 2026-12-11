import { ForbiddenError, BadRequestError } from '../../errors/AppError';
import { isAllowedOnLoginValue, HOTSPOT_LOGIN_METHODS } from './hotspot-validity-script';

/**
 * Spécification des paramètres autorisés par commande RouterOS.
 * - allowedParams: ensemble des clés autorisées pour la commande.
 * - requireTargetIdentifier: si true, la commande (typiquement /set, /remove, /enable, /disable)
 *   doit obligatoirement fournir au moins 'numbers' ou '.id' valide, unique et non vide.
 */
export interface CommandRule {
  allowedParams: Set<string>;
  requireTargetIdentifier?: boolean;
}

/**
 * Identifiant RouterOS interne strict (*1, *2F, etc.) ou index numérique (0, 1, etc.).
 * Obligatoire pour les opérations /remove afin de proscrire toute ambiguïté
 * et d'interdire la suppression directe par nom ou commentaire non résolu.
 */
const ROUTEROS_EXACT_INTERNAL_ID_REGEX = /^(\*[0-9a-fA-F]+|\d+)$/;

/**
 * Identifiant RouterOS unique pour les opérations /set, /enable, /disable.
 * Accepte un ID interne (*1), un index numérique (0) ou un nom d'entité unique strict.
 * Rejette catégoriquement les listes (virgules), espaces, métacaractères ou wildcards.
 */
const ROUTEROS_SINGLE_TARGET_ID_REGEX = /^(\*[0-9a-fA-F]+|\d+|[a-zA-Z0-9_\-\.]+)$/;

export const ALLOWED_COMMAND_RULES: Record<string, CommandRule> = {
  // --- Authentification ---
  '/login': {
    allowedParams: new Set(['name', 'password', 'response']),
  },

  // --- Diagnostic Système (Lecture Seule) ---
  '/system/identity/print': {
    allowedParams: new Set(),
  },
  '/system/resource/print': {
    allowedParams: new Set(),
  },
  '/system/routerboard/print': {
    allowedParams: new Set(),
  },

  // --- Interfaces Réseau (Lecture Seule / Monitor) ---
  '/interface/print': {
    allowedParams: new Set(['.proplist', '?type', '?name', '?disabled']),
  },
  '/interface/monitor-traffic': {
    allowedParams: new Set(['interface', 'once']),
  },

  // --- Fichiers Hotspot (Lecture Seule) ---
  '/file/print': {
    allowedParams: new Set(['.proplist', '?name']),
  },

  // --- Hotspot Global & Hôtes & Sessions Actives ---
  '/ip/hotspot/print': {
    allowedParams: new Set(),
  },
  // Profils Serveur Hotspot (Lecture Seule pour détection html-directory)
  '/ip/hotspot/profile/print': {
    allowedParams: new Set(['.proplist', '?name']),
  },
  // Profil serveur Hotspot : seule la liste des méthodes de connexion (login-by) peut être modifiée
  '/ip/hotspot/profile/set': {
    allowedParams: new Set(['numbers', '.id', 'login-by']),
    requireTargetIdentifier: true,
  },
  // Horloge du routeur (lecture seule) : fuseau des dates écrites par Mikhmon
  '/system/clock/print': {
    allowedParams: new Set(['.proplist']),
  },
  '/ip/hotspot/host/print': {
    allowedParams: new Set(['.proplist', '?authorized', '?address', '?mac-address']),
  },
  // Connexion d'un appareil déjà présent sur le Hotspot avec son ticket (récupération par l'appareil)
  '/ip/hotspot/active/login': {
    allowedParams: new Set(['user', 'password', 'mac-address', 'ip']),
  },
  '/ip/hotspot/active/print': {
    allowedParams: new Set(['.proplist', '?user', '?address', '?mac-address']),
  },
  '/ip/hotspot/active/remove': {
    allowedParams: new Set(['numbers', '.id']),
    requireTargetIdentifier: true,
  },

  // --- Hotspot Utilisateurs (/ip/hotspot/user/*) ---
  '/ip/hotspot/user/print': {
    allowedParams: new Set(['.proplist', '?name', '?profile', '?disabled', '?comment']),
  },
  '/ip/hotspot/user/add': {
    allowedParams: new Set([
      'name',
      'password',
      'profile',
      'limit-uptime',
      'limit-bytes-total',
      'mac-address',
      'comment',
      'disabled',
      'email',
    ]),
  },
  '/ip/hotspot/user/set': {
    allowedParams: new Set([
      'numbers',
      '.id',
      'name',
      'password',
      'profile',
      'limit-uptime',
      'limit-bytes-total',
      'mac-address',
      'comment',
      'disabled',
      'email',
    ]),
    requireTargetIdentifier: true,
  },
  '/ip/hotspot/user/remove': {
    allowedParams: new Set(['numbers', '.id']),
    requireTargetIdentifier: true,
  },
  '/ip/hotspot/user/enable': {
    allowedParams: new Set(['numbers', '.id']),
    requireTargetIdentifier: true,
  },
  '/ip/hotspot/user/disable': {
    allowedParams: new Set(['numbers', '.id']),
    requireTargetIdentifier: true,
  },

  // --- Hotspot Profils Utilisateurs (/ip/hotspot/user/profile/*) ---
  // Sécurisé : on-logout interdit ; on-login accepté UNIQUEMENT s'il est strictement le script de validité
  // Mikxalink (modèle fixe, seule la durée varie) — voir hotspot-validity-script.ts et la règle plus bas.
  '/ip/hotspot/user/profile/print': {
    allowedParams: new Set(['.proplist', '?name']),
  },
  '/ip/hotspot/user/profile/add': {
    allowedParams: new Set([
      'name',
      'shared-users',
      'rate-limit',
      'session-timeout',
      'keepalive-timeout',
      'status-autorefresh',
      'mac-cookie-timeout',
      'idle-timeout',
      'on-login',
      'add-mac-cookie',
    ]),
  },
  '/ip/hotspot/user/profile/set': {
    allowedParams: new Set([
      'numbers',
      '.id',
      'name',
      'shared-users',
      'rate-limit',
      'session-timeout',
      'keepalive-timeout',
      'status-autorefresh',
      'mac-cookie-timeout',
      'idle-timeout',
      'on-login',
      'add-mac-cookie',
    ]),
    requireTargetIdentifier: true,
  },
  '/ip/hotspot/user/profile/remove': {
    allowedParams: new Set(['numbers', '.id']),
    requireTargetIdentifier: true,
  },

  // --- Walled Garden Web (/ip/hotspot/walled-garden/*) ---
  '/ip/hotspot/walled-garden/print': {
    allowedParams: new Set([
      '.proplist',
      '?comment',
      '?dst-host',
      '?dst-port',
      '?path',
      '?method',
      '?server',
      '?action',
      '?disabled',
    ]),
  },
  '/ip/hotspot/walled-garden/add': {
    allowedParams: new Set([
      'action',
      'dst-host',
      'dst-port',
      'path',
      'method',
      'server',
      'comment',
      'disabled',
    ]),
  },
  '/ip/hotspot/walled-garden/set': {
    allowedParams: new Set([
      'numbers',
      '.id',
      'action',
      'dst-host',
      'dst-port',
      'path',
      'method',
      'server',
      'comment',
      'disabled',
    ]),
    requireTargetIdentifier: true,
  },
  '/ip/hotspot/walled-garden/remove': {
    allowedParams: new Set(['numbers', '.id']),
    requireTargetIdentifier: true,
  },

  // --- Walled Garden IP (/ip/hotspot/walled-garden/ip/*) ---
  '/ip/hotspot/walled-garden/ip/print': {
    allowedParams: new Set([
      '.proplist',
      '?comment',
      '?dst-host',
      '?dst-address',
      '?dst-port',
      '?protocol',
      '?server',
      '?action',
      '?disabled',
    ]),
  },
  '/ip/hotspot/walled-garden/ip/add': {
    allowedParams: new Set([
      'action',
      'dst-host',
      'dst-address',
      'dst-port',
      'protocol',
      'server',
      'comment',
      'disabled',
    ]),
  },
  '/ip/hotspot/walled-garden/ip/set': {
    allowedParams: new Set([
      'numbers',
      '.id',
      'action',
      'dst-host',
      'dst-address',
      'dst-port',
      'protocol',
      'server',
      'comment',
      'disabled',
    ]),
    requireTargetIdentifier: true,
  },
  '/ip/hotspot/walled-garden/ip/remove': {
    allowedParams: new Set(['numbers', '.id']),
    requireTargetIdentifier: true,
  },
};

export class GatewayCommandGuard {
  /**
   * Valide strictement le chemin de commande et les paramètres associés.
   * Lève une ForbiddenError si la commande n'est pas autorisée,
   * ou une BadRequestError si les paramètres sont invalides ou potentiellement dangereux.
   */
  static validate(commandPath: string, params?: Record<string, string | number>): void {
    if (!commandPath || typeof commandPath !== 'string') {
      throw new BadRequestError('Chemin de commande RouterOS manquant ou invalide');
    }

    const normalizedPath = commandPath.trim();
    const rule = ALLOWED_COMMAND_RULES[normalizedPath];

    if (!rule) {
      throw new ForbiddenError(
        `Commande RouterOS non autorisée par la politique de sécurité Gateway : "${normalizedPath}"`
      );
    }

    // Contrôle d'exigence d'identifiant cible unique pour /set, /remove, /enable, /disable
    if (rule.requireTargetIdentifier) {
      if (!params || typeof params !== 'object') {
        throw new BadRequestError(
          `La commande "${normalizedPath}" exige obligatoirement un identifiant cible unique ('numbers' ou '.id')`
        );
      }

      const idRaw = params.numbers !== undefined ? params.numbers : params['.id'];
      if (idRaw === undefined || idRaw === null) {
        throw new BadRequestError(
          `Identifiant cible manquant : 'numbers' ou '.id' obligatoire pour "${normalizedPath}"`
        );
      }

      const idStr = String(idRaw).trim();
      if (idStr.length === 0) {
        throw new BadRequestError(
          `Identifiant cible vide pour la commande "${normalizedPath}"`
        );
      }

      // Rejet catégorique des listes séparées par des virgules (opération unique exigée)
      if (idStr.includes(',')) {
        throw new BadRequestError(
          `Opération multiple interdite pour "${normalizedPath}" : un seul identifiant cible est autorisé par opération (les listes séparées par des virgules sont rejetées)`
        );
      }

      // Pour les suppressions (/remove), exiger un ID interne résolu (*1) ou un index numérique unique (0)
      const isRemoveCommand = normalizedPath.endsWith('/remove');
      if (isRemoveCommand) {
        if (!ROUTEROS_EXACT_INTERNAL_ID_REGEX.test(idStr)) {
          throw new BadRequestError(
            `Identifiant cible non résolu pour la suppression "${normalizedPath}" : la suppression exige un identifiant interne strict (ex: '*1') ou un index numérique unique (ex: '0'). Les noms de profil ou commentaires doivent être préalablement résolus.`
          );
        }
      } else {
        // Pour les autres opérations (/set, /enable, /disable), identifiant unique strict
        if (!ROUTEROS_SINGLE_TARGET_ID_REGEX.test(idStr)) {
          throw new BadRequestError(
            `Format d'identifiant cible RouterOS invalide pour "${normalizedPath}" : "${idStr}"`
          );
        }
      }
    }

    if (!params) {
      return;
    }

    const isPrintCommand = normalizedPath.endsWith('/print');

    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;

      // 1. Contrôle d'appartenance à la whitelist de la commande
      if (rule.allowedParams && !rule.allowedParams.has(key)) {
        throw new ForbiddenError(
          `Paramètre non autorisé "${key}" pour la commande RouterOS "${normalizedPath}"`
        );
      }

      // 2. Séparation stricte : les filtres de recherche (?) sont interdits hors /print
      if (key.startsWith('?') && !isPrintCommand) {
        throw new ForbiddenError(
          `Le filtre de recherche "${key}" est strictement réservé aux commandes de lecture (/print)`
        );
      }

      // 3. Contrôle de type de valeur
      if (typeof value !== 'string' && typeof value !== 'number') {
        throw new BadRequestError(
          `Type de paramètre invalide pour "${key}" : attendu string ou number`
        );
      }

      // 4. Contrôle anti-injection RouterOS (pas de saut de ligne ni d'octet nul dans les valeurs)
      const strVal = String(value);
      if (strVal.includes('\r') || strVal.includes('\n') || strVal.includes('\0')) {
        throw new BadRequestError(
          `Caractère de contrôle interdit détecté dans le paramètre "${key}"`
        );
      }

      // 5. Limitation de longueur (max 2048 caractères par paramètre)
      if (strVal.length > 2048) {
        throw new BadRequestError(
          `Longueur excessive pour la valeur du paramètre "${key}" (max 2048 caractères)`
        );
      }
    }

    // 5 bis. Script on-login : seul le script de validité Mikxalink (modèle fixe) ou une valeur vide
    if (
      (normalizedPath === '/ip/hotspot/user/profile/add' || normalizedPath === '/ip/hotspot/user/profile/set') &&
      params['on-login'] !== undefined &&
      params['on-login'] !== null &&
      !isAllowedOnLoginValue(String(params['on-login']))
    ) {
      throw new ForbiddenError(
        'Script on-login refusé : seul le script de validité Mikxalink peut être installé sur un profil Hotspot'
      );
    }

    // 5 quater. Connexion d'appareil : un utilisateur, une MAC et une IPv4 bien formées, rien d'autre
    if (normalizedPath === '/ip/hotspot/active/login') {
      const user = String(params.user ?? '');
      const mac = String(params['mac-address'] ?? '');
      const ip = String(params.ip ?? '');
      if (
        !/^[A-Za-z0-9_.@-]{1,64}$/.test(user) ||
        !/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i.test(mac) ||
        !/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(ip) ||
        typeof params.password !== 'string'
      ) {
        throw new BadRequestError('Connexion Hotspot refusée : paramètres invalides');
      }
    }

    // 5 ter. login-by : uniquement des méthodes de connexion RouterOS connues
    if (normalizedPath === '/ip/hotspot/profile/set' && params['login-by'] !== undefined) {
      const methods = String(params['login-by']).split(',').map((m) => m.trim());
      if (methods.length === 0 || methods.some((m) => !HOTSPOT_LOGIN_METHODS.has(m))) {
        throw new BadRequestError('Méthode de connexion Hotspot (login-by) non reconnue');
      }
    }
    if (
      (normalizedPath === '/ip/hotspot/user/profile/add' || normalizedPath === '/ip/hotspot/user/profile/set') &&
      params['add-mac-cookie'] !== undefined &&
      !['yes', 'no', 'true', 'false'].includes(String(params['add-mac-cookie']))
    ) {
      throw new BadRequestError('Valeur add-mac-cookie invalide');
    }

    // 6. Validation sémantique des actions RouterOS (Walled Garden Web vs IP)
    if (normalizedPath === '/ip/hotspot/walled-garden/add' || normalizedPath === '/ip/hotspot/walled-garden/set') {
      if (params.action !== undefined) {
        const actionStr = String(params.action).toLowerCase();
        if (actionStr !== 'allow' && actionStr !== 'deny') {
          throw new BadRequestError(
            `Action RouterOS non valide "${params.action}" pour Walled Garden Web. Valeurs autorisées : "allow", "deny"`
          );
        }
      }
    } else if (normalizedPath === '/ip/hotspot/walled-garden/print') {
      if (params['?action'] !== undefined) {
        const actionStr = String(params['?action']).toLowerCase();
        if (actionStr !== 'allow' && actionStr !== 'deny') {
          throw new BadRequestError(
            `Filtre ?action RouterOS non valide "${params['?action']}" pour Walled Garden Web. Valeurs autorisées : "allow", "deny"`
          );
        }
      }
    } else if (
      normalizedPath === '/ip/hotspot/walled-garden/ip/add' ||
      normalizedPath === '/ip/hotspot/walled-garden/ip/set'
    ) {
      if (params.action !== undefined) {
        const actionStr = String(params.action).toLowerCase();
        if (actionStr !== 'accept' && actionStr !== 'drop' && actionStr !== 'reject') {
          throw new BadRequestError(
            `Action RouterOS non valide "${params.action}" pour Walled Garden IP. Valeurs autorisées : "accept", "drop", "reject"`
          );
        }
      }
    } else if (normalizedPath === '/ip/hotspot/walled-garden/ip/print') {
      if (params['?action'] !== undefined) {
        const actionStr = String(params['?action']).toLowerCase();
        if (actionStr !== 'accept' && actionStr !== 'drop' && actionStr !== 'reject') {
          throw new BadRequestError(
            `Filtre ?action RouterOS non valide "${params['?action']}" pour Walled Garden IP. Valeurs autorisées : "accept", "drop", "reject"`
          );
        }
      }
    }
  }

  /**
   * Retourne true si la commande est autorisée (sans lever d'exception).
   */
  static isAllowed(commandPath: string): boolean {
    return Boolean(ALLOWED_COMMAND_RULES[commandPath.trim()]);
  }
}
