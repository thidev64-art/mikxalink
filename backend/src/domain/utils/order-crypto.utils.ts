import crypto from 'crypto';
import { RouterCryptoUtil } from './router-crypto.utils';
import { InternalServerError } from '../../errors/AppError';

const ALGORITHM = 'aes-256-gcm';
const FORMAT_VERSION = 'v1';
const IV_BYTE_LENGTH = 12; // 96 bits NIST
const AUTH_TAG_BYTE_LENGTH = 16; // 128 bits
const DEFAULT_TEST_KEY =
  'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

/**
 * Utilitaire de chiffrement et déchiffrement symétrique réversible au repos
 * pour les jetons de possession des commandes publiques (AES-256-GCM).
 *
 * Garantit que :
 * 1. Le jeton de possession n'est JAMAIS stocké en clair dans Firestore.
 * 2. Lors d'un rejeu idempotent légitime, le serveur peut déchiffrer le jeton
 *    et le restituer au client sans compromettre la base de données.
 */
export class OrderCryptoUtil {
  private static getMasterKey(masterKeyOverride?: string): Buffer {
    try {
      return RouterCryptoUtil.resolveMasterKey(masterKeyOverride);
    } catch (error) {
      if (process.env.NODE_ENV === 'test') {
        return Buffer.from(DEFAULT_TEST_KEY, 'hex');
      }
      throw error;
    }
  }

  /**
   * Chiffre un jeton de possession secret en format enveloppé v1:<iv>:<authTag>:<ciphertext>.
   */
  static encryptSecretToken(token: string, masterKeyOverride?: string): string {
    if (!token || typeof token !== 'string') {
      throw new InternalServerError('Jeton invalide pour le chiffrement');
    }

    const key = this.getMasterKey(masterKeyOverride);
    const iv = crypto.randomBytes(IV_BYTE_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    const ciphertext = Buffer.concat([
      cipher.update(token, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    return `${FORMAT_VERSION}:${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext.toString('hex')}`;
  }

  /**
   * Déchiffre un jeton de possession chiffré.
   */
  static decryptSecretToken(encryptedToken: string, masterKeyOverride?: string): string {
    if (!encryptedToken || typeof encryptedToken !== 'string') {
      throw new InternalServerError('Jeton chiffré invalide ou absent');
    }

    const parts = encryptedToken.split(':');
    if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
      throw new InternalServerError('Format de jeton chiffré invalide ou non supporté');
    }

    const [, ivHex, authTagHex, ciphertextHex] = parts;
    if (ivHex.length !== IV_BYTE_LENGTH * 2 || authTagHex.length !== AUTH_TAG_BYTE_LENGTH * 2) {
      throw new InternalServerError('Enveloppe cryptographique de jeton corrompue');
    }

    const key = this.getMasterKey(masterKeyOverride);
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const ciphertext = Buffer.from(ciphertextHex, 'hex');

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return plaintext.toString('utf8');
  }
}

