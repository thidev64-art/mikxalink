import crypto from 'node:crypto';
import { IGatewayAgentRepository } from '../repositories/interfaces/gateway-agent.repository.interface';
import { GatewayAgentEntity } from '../domain/types';
import { UnauthorizedError, ForbiddenError, TooManyRequestsError } from '../errors/AppError';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';

export interface GatewayAuthHeaders {
  agentId?: string;
  timestamp?: string;
  nonce?: string;
  signature?: string;
}

export interface GatewayAuthResult {
  agent: GatewayAgentEntity;
  authenticatedAt: Date;
  usedKey: 'primary' | 'secondary';
}

export class GatewayAuthService {
  private readonly nonceCache = new Map<string, number>(); // nonce -> expireAtMs
  private readonly failedAttempts = new Map<string, { count: number; resetAt: number }>();
  private readonly maxDriftMs: number;
  private readonly nonceTtlMs: number;
  private readonly maxFailedAttempts: number;
  private readonly lockoutWindowMs: number;
  private readonly masterKeyHexOverride?: string;

  constructor(
    private readonly agentRepo: IGatewayAgentRepository,
    options?: {
      maxDriftMs?: number;
      nonceTtlMs?: number;
      maxFailedAttempts?: number;
      lockoutWindowMs?: number;
      masterKeyHexOverride?: string;
    }
  ) {
    this.maxDriftMs = options?.maxDriftMs ?? 60 * 1000; // 60 secondes de dérive max
    this.nonceTtlMs = options?.nonceTtlMs ?? 5 * 60 * 1000; // 5 minutes de rétention nonce
    this.maxFailedAttempts = options?.maxFailedAttempts ?? 10;
    this.lockoutWindowMs = options?.lockoutWindowMs ?? 5 * 60 * 1000;
    this.masterKeyHexOverride = options?.masterKeyHexOverride;
  }

  /**
   * Valide les en-têtes d'authentification HMAC transmis lors de l'établissement du WebSocket.
   */
  async authenticateAgent(headers: GatewayAuthHeaders, clientIp?: string): Promise<GatewayAuthResult> {
    const { agentId, timestamp, nonce, signature } = headers;
    const ipKey = clientIp || 'unknown';

    // 1. Vérification de la présence des champs obligatoires
    if (!agentId || !timestamp || !nonce || !signature) {
      throw new UnauthorizedError('En-têtes d\'authentification passerelle manquants');
    }

    // 2. Protection contre les attaques par force brute
    this.checkRateLimit(ipKey);

    // 3. Validation de l'horodatage et de la dérive d'horloge
    const requestTimeMs = Date.parse(timestamp);
    if (Number.isNaN(requestTimeMs)) {
      this.recordFailedAttempt(ipKey);
      throw new UnauthorizedError('Horodatage invalide');
    }

    const nowMs = Date.now();
    const driftMs = Math.abs(nowMs - requestTimeMs);
    if (driftMs > this.maxDriftMs) {
      this.recordFailedAttempt(ipKey);
      throw new UnauthorizedError(
        `Horodatage expiré ou horloge désynchronisée (dérive de ${Math.round(driftMs / 1000)}s > ${Math.round(
          this.maxDriftMs / 1000
        )}s autorisé)`
      );
    }

    // 4. Protection anti-rejeu via Nonce unique lié à cet agent
    const nonceKey = `${agentId}:${nonce}`;
    if (this.nonceCache.has(nonceKey)) {
      this.recordFailedAttempt(ipKey);
      throw new UnauthorizedError('Rejeu détecté : ce nonce a déjà été utilisé');
    }

    // 5. Recherche de l'agent dans Firestore
    const agent = await this.agentRepo.findById(agentId);
    if (!agent) {
      this.recordFailedAttempt(ipKey);
      throw new UnauthorizedError(`Agent passerelle introuvable : "${agentId}"`);
    }

    // 6. Vérification du statut de l'agent (révocation)
    if (agent.status === 'revoked') {
      throw new ForbiddenError(`L'agent passerelle "${agentId}" a été révoqué`);
    }

    if (agent.status !== 'active') {
      throw new ForbiddenError(`L'agent passerelle "${agentId}" n'est pas actif (statut: ${agent.status})`);
    }

    // 7. Déchiffrement sécurisé du secret en mémoire (AES-256-GCM) et vérification HMAC-SHA256
    const canonicalMessage = `${agentId}:${timestamp}:${nonce}`;
    let matchKey: 'primary' | 'secondary' | null = null;

    // Test clé primaire
    if (agent.secretEncrypted) {
      const primarySecret = RouterCryptoUtil.decryptSecret(
        agent.secretEncrypted,
        this.masterKeyHexOverride
      );
      if (this.verifyHmac(canonicalMessage, primarySecret, signature)) {
        matchKey = 'primary';
      }
    }

    // Test clé secondaire (rotation en cours) si la clé primaire n'a pas matché
    if (!matchKey && agent.secondarySecretEncrypted) {
      const secondarySecret = RouterCryptoUtil.decryptSecret(
        agent.secondarySecretEncrypted,
        this.masterKeyHexOverride
      );
      if (this.verifyHmac(canonicalMessage, secondarySecret, signature)) {
        matchKey = 'secondary';
      }
    }

    if (!matchKey) {
      this.recordFailedAttempt(ipKey);
      throw new UnauthorizedError('Signature HMAC invalide');
    }

    // 8. Succès : enregistrer le nonce dans le cache anti-rejeu et réinitialiser les échecs
    this.nonceCache.set(nonceKey, nowMs + this.nonceTtlMs);
    this.failedAttempts.delete(ipKey);
    this.cleanupExpiredNonces(nowMs);

    return {
      agent,
      authenticatedAt: new Date(nowMs),
      usedKey: matchKey,
    };
  }

  /**
   * Compare la signature reçue avec la signature attendue en temps constant.
   */
  private verifyHmac(canonicalMessage: string, secretKey: string, signatureHex: string): boolean {
    const expectedSignature = crypto
      .createHmac('sha256', secretKey)
      .update(canonicalMessage)
      .digest('hex');

    const expectedBuffer = Buffer.from(expectedSignature.toLowerCase(), 'utf8');
    const receivedBuffer = Buffer.from(signatureHex.toLowerCase(), 'utf8');

    if (expectedBuffer.length !== receivedBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
  }

  /**
   * Provisionne les métadonnées cryptographiques d'un agent (empreinte SHA-256 et secret chiffré AES-256-GCM).
   * La clé en clair n'est JAMAIS persistée.
   */
  static provisionAgentSecrets(rawSecretKey: string, masterKeyHexOverride?: string): { secretHash: string; secretEncrypted: string } {
    if (!rawSecretKey || rawSecretKey.length < 16) {
      throw new Error('La clé secrète de l\'agent doit comporter au moins 16 caractères');
    }
    const secretHash = crypto.createHash('sha256').update(rawSecretKey).digest('hex');
    const secretEncrypted = RouterCryptoUtil.encryptSecret(rawSecretKey, masterKeyHexOverride);
    return { secretHash, secretEncrypted };
  }

  /**
   * Effectue la rotation du secret d'un agent :
   * L'ancien secret primaire passe en clé secondaire temporaire (permettant aux agents existants de rester connectés),
   * et le nouveau secret devient la clé primaire.
   */
  static rotateAgentSecret(
    agent: GatewayAgentEntity,
    newRawSecretKey: string,
    masterKeyHexOverride?: string
  ): Partial<GatewayAgentEntity> {
    const newSecrets = this.provisionAgentSecrets(newRawSecretKey, masterKeyHexOverride);
    return {
      secondarySecretEncrypted: agent.secretEncrypted,
      secondarySecretHash: agent.secretHash,
      secretEncrypted: newSecrets.secretEncrypted,
      secretHash: newSecrets.secretHash,
      updatedAt: new Date(),
    };
  }

  /**
   * Génère les headers de signature HMAC côté client (utilitaire pour l'agent local et les tests).
   * L'agent local signe avec sa clé secrète locale en clair (rawSecretKey).
   */
  static generateAuthHeaders(
    agentId: string,
    rawSecretKey: string,
    timestamp?: string,
    nonce?: string
  ): Record<string, string> {
    const ts = timestamp || new Date().toISOString();
    const nc = nonce || crypto.randomUUID();
    const canonicalMessage = `${agentId}:${ts}:${nc}`;
    const signature = crypto.createHmac('sha256', rawSecretKey).update(canonicalMessage).digest('hex');
    return {
      'x-agent-id': agentId,
      'x-agent-timestamp': ts,
      'x-agent-nonce': nc,
      'x-agent-signature': signature,
      agentId,
      timestamp: ts,
      nonce: nc,
      signature,
    };
  }

  private checkRateLimit(ipKey: string): void {
    const record = this.failedAttempts.get(ipKey);
    if (!record) return;

    const now = Date.now();
    if (now > record.resetAt) {
      this.failedAttempts.delete(ipKey);
      return;
    }

    if (record.count >= this.maxFailedAttempts) {
      throw new TooManyRequestsError(
        'Trop de tentatives d\'authentification échouées. Accès temporairement bloqué.'
      );
    }
  }

  private recordFailedAttempt(ipKey: string): void {
    const now = Date.now();
    const record = this.failedAttempts.get(ipKey);
    if (!record || now > record.resetAt) {
      this.failedAttempts.set(ipKey, { count: 1, resetAt: now + this.lockoutWindowMs });
    } else {
      record.count += 1;
    }
  }

  private cleanupExpiredNonces(nowMs: number): void {
    if (this.nonceCache.size > 1000) {
      for (const [key, expireAt] of this.nonceCache.entries()) {
        if (nowMs > expireAt) {
          this.nonceCache.delete(key);
        }
      }
    }
  }
}
