import crypto from 'crypto';
import { BadRequestError, InternalServerError } from '../../errors/AppError';

export interface RouterCredentialsPayload {
  username: string;
  password: string;
}

const ALGORITHM = 'aes-256-gcm';
const FORMAT_VERSION = 'v1';
const IV_BYTE_LENGTH = 12; // 96 bits recommandé par le NIST pour AES-GCM
const AUTH_TAG_BYTE_LENGTH = 16; // 128 bits d'intégrité GCM
const KEY_BYTE_LENGTH = 32; // 256 bits (64 caractères hexadécimaux)
const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;
const HEX_REGEX = /^[0-9a-fA-F]+$/;

/**
 * Utilitaire cryptographique serveur dédié au chiffrement et déchiffrement
 * des identifiants d'administration des routeurs MikroTik (AES-256-GCM).
 *
 * Format sérialisé immuable :
 *   v1:<iv_hex>:<authTag_hex>:<ciphertext_hex>
 */
export class RouterCryptoUtil {
  /**
   * Résout et valide strictement la clé maîtresse de 32 octets (256 bits).
   * Ne contient jamais de clé secrète codée en dur ou de repli fictif.
   */
  static resolveMasterKey(masterKeyHexOverride?: string): Buffer {
    const rawKey =
      masterKeyHexOverride !== undefined
        ? masterKeyHexOverride
        : process.env.ROUTER_CREDENTIALS_MASTER_KEY;

    if (!rawKey || rawKey.trim().length === 0) {
      throw new InternalServerError(
        'Configuration critique manquante : la variable d\'environnement ROUTER_CREDENTIALS_MASTER_KEY est requise pour le chiffrement/déchiffrement des identifiants routeurs'
      );
    }

    const normalized = rawKey.trim();
    if (!HEX_64_REGEX.test(normalized)) {
      throw new BadRequestError(
        'Clé maîtresse invalide : ROUTER_CREDENTIALS_MASTER_KEY doit comporter exactement 64 caractères hexadécimaux (32 octets pour AES-256-GCM)'
      );
    }

    const keyBuffer = Buffer.from(normalized, 'hex');
    if (keyBuffer.length !== KEY_BYTE_LENGTH) {
      throw new BadRequestError(
        `Clé maîtresse invalide : longueur décodée incorrecte (${keyBuffer.length} octets au lieu de ${KEY_BYTE_LENGTH})`
      );
    }

    return keyBuffer;
  }

  /**
   * Vérifie si une chaîne respecte l'enveloppe versionnée v1:<iv_hex>:<authTag_hex>:<ciphertext_hex>.
   */
  static isEncryptedFormatV1(value: string): boolean {
    if (!value || typeof value !== 'string') return false;
    const parts = value.split(':');
    if (parts.length !== 4) return false;

    const [version, ivHex, authTagHex, ciphertextHex] = parts;
    if (version !== FORMAT_VERSION) return false;
    if (ivHex.length !== IV_BYTE_LENGTH * 2 || !HEX_REGEX.test(ivHex)) return false;
    if (authTagHex.length !== AUTH_TAG_BYTE_LENGTH * 2 || !HEX_REGEX.test(authTagHex)) return false;
    if (ciphertextHex.length < 2 || ciphertextHex.length % 2 !== 0 || !HEX_REGEX.test(ciphertextHex)) {
      return false;
    }

    return true;
  }

  /**
   * Chiffre une chaîne sensible en AES-256-GCM avec un IV aléatoire unique de 12 octets.
   * Retourne le format : v1:<iv_hex>:<authTag_hex>:<ciphertext_hex>
   */
  static encryptSecret(plaintext: string, masterKeyHexOverride?: string): string {
    if (!plaintext || typeof plaintext !== 'string' || plaintext.length === 0) {
      throw new BadRequestError('Le secret à chiffrer ne peut pas être vide');
    }

    const key = this.resolveMasterKey(masterKeyHexOverride);
    const iv = crypto.randomBytes(IV_BYTE_LENGTH);

    const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_BYTE_LENGTH,
    });

    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return `${FORMAT_VERSION}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  /**
   * Déchiffre et vérifie l'authenticité d'une chaîne chiffrée au format v1:<iv_hex>:<authTag_hex>:<ciphertext_hex>.
   * Lève une erreur explicite si le format est inconnu, si la clé est incorrecte ou si le tag/contenu a été altéré.
   */
  static decryptSecret(encryptedPayload: string, masterKeyHexOverride?: string): string {
    if (!encryptedPayload || typeof encryptedPayload !== 'string') {
      throw new BadRequestError('Données chiffrées absentes ou invalides');
    }

    const parts = encryptedPayload.split(':');
    if (parts.length !== 4) {
      throw new BadRequestError(
        'Format de secret chiffré invalide : structure attendue "v1:<iv_hex>:<authTag_hex>:<ciphertext_hex>"'
      );
    }

    const [version, ivHex, authTagHex, ciphertextHex] = parts;
    if (version !== FORMAT_VERSION) {
      throw new BadRequestError(
        `Version de format cryptographique non prise en charge : "${version}" (attendu : "${FORMAT_VERSION}")`
      );
    }

    if (
      ivHex.length !== IV_BYTE_LENGTH * 2 ||
      !HEX_REGEX.test(ivHex) ||
      authTagHex.length !== AUTH_TAG_BYTE_LENGTH * 2 ||
      !HEX_REGEX.test(authTagHex) ||
      ciphertextHex.length < 2 ||
      ciphertextHex.length % 2 !== 0 ||
      !HEX_REGEX.test(ciphertextHex)
    ) {
      throw new BadRequestError(
        'Enveloppe cryptographique v1 corrompue : IV, tag d\'authentification ou texte chiffré hexadécimal invalide'
      );
    }

    const key = this.resolveMasterKey(masterKeyHexOverride);
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const ciphertext = Buffer.from(ciphertextHex, 'hex');

    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
        authTagLength: AUTH_TAG_BYTE_LENGTH,
      });
      decipher.setAuthTag(authTag);

      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return decrypted.toString('utf8');
    } catch {
      throw new BadRequestError(
        'Échec de vérification cryptographique AES-256-GCM : clé invalide, données altérées ou tag d\'authentification compromis'
      );
    }
  }

  /**
   * Chiffre le couple d'identifiants RouterOS (username + password) dans une enveloppe AES-256-GCM v1.
   */
  static encryptCredentials(
    credentials: RouterCredentialsPayload,
    masterKeyHexOverride?: string
  ): string {
    if (
      !credentials ||
      typeof credentials.username !== 'string' ||
      credentials.username.trim().length === 0 ||
      typeof credentials.password !== 'string' ||
      credentials.password.length === 0
    ) {
      throw new BadRequestError(
        'Les identifiants du routeur (username et password) sont obligatoires pour le chiffrement'
      );
    }

    const jsonPayload = JSON.stringify({
      username: credentials.username.trim(),
      password: credentials.password,
    });

    return this.encryptSecret(jsonPayload, masterKeyHexOverride);
  }

  /**
   * Déchiffre et valide l'enveloppe d'identifiants RouterOS (username + password).
   */
  static decryptCredentials(
    encryptedPayload: string,
    masterKeyHexOverride?: string
  ): RouterCredentialsPayload {
    const rawJson = this.decryptSecret(encryptedPayload, masterKeyHexOverride);
    try {
      const parsed = JSON.parse(rawJson) as Partial<RouterCredentialsPayload>;
      if (
        !parsed ||
        typeof parsed.username !== 'string' ||
        parsed.username.trim().length === 0 ||
        typeof parsed.password !== 'string' ||
        parsed.password.length === 0
      ) {
        throw new Error('Invalid credentials payload structure');
      }
      return {
        username: parsed.username.trim(),
        password: parsed.password,
      };
    } catch {
      throw new BadRequestError(
        'Le contenu déchiffré des identifiants routeur ne correspond pas à une structure d\'authentification valide'
      );
    }
  }
}

