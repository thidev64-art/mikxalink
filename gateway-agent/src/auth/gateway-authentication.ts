import crypto from 'node:crypto';

export interface GatewayAuthHeaders {
  'x-agent-id': string;
  'x-agent-timestamp': string;
  'x-agent-nonce': string;
  'x-agent-signature': string;
  [key: string]: string;
}

export class GatewayAuthentication {
  /**
   * Génère les en-têtes d'authentification HMAC conformes au protocole du Gateway Hub.
   * Format canonique : `${agentId}:${timestamp}:${nonce}`
   */
  static generateHeaders(
    agentId: string,
    rawSecretKey: string,
    options?: { timestamp?: string; nonce?: string }
  ): GatewayAuthHeaders {
    const timestamp = options?.timestamp || new Date().toISOString();
    const nonce = options?.nonce || crypto.randomUUID();

    const canonicalMessage = `${agentId}:${timestamp}:${nonce}`;
    const signature = crypto
      .createHmac('sha256', rawSecretKey)
      .update(canonicalMessage)
      .digest('hex');

    return {
      'x-agent-id': agentId,
      'x-agent-timestamp': timestamp,
      'x-agent-nonce': nonce,
      'x-agent-signature': signature,
    };
  }
}

