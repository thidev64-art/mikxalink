import { WebSocket } from 'ws';
import { GatewayAuthentication } from '../auth/gateway-authentication';
import { ICredentialStore } from '../auth/credential-store.interface';
import { logger } from '../core/agent-logger';
import { GatewayRpcMessage, GATEWAY_PROTOCOL_VERSION } from '../../../backend/src/domain/schemas/gateway-rpc.schema';

export interface WebSocketClientCallbacks {
  onOpen?: () => void;
  onMessage?: (message: GatewayRpcMessage) => void;
  onClose?: (code: number, reason: string) => void;
  onError?: (error: Error) => void;
}

export class GatewayWebSocketClient {
  private ws: WebSocket | null = null;
  private isExplicitlyClosed = false;

  constructor(
    private readonly hubUrl: string,
    private readonly agentId: string,
    private readonly credentialStore: ICredentialStore,
    private readonly secretKeyRef: string,
    private readonly tlsRejectUnauthorized = true
  ) {}

  /**
   * Établit la connexion WebSocket sortante vers le Gateway Hub.
   */
  async connect(callbacks: WebSocketClientCallbacks = {}): Promise<void> {
    this.isExplicitlyClosed = false;

    // Récupération de la clé secrète locale dans le coffre
    const secretKey = await this.credentialStore.getSecret(this.secretKeyRef);
    if (!secretKey) {
      throw new Error(`Clé secrète introuvable dans le coffre pour la référence "${this.secretKeyRef}"`);
    }

    // Génération des en-têtes d'authentification HMAC
    const authHeaders = GatewayAuthentication.generateHeaders(this.agentId, secretKey);

    logger.info(`Connexion sortante vers le Gateway Hub: ${this.hubUrl}`);

    return new Promise<void>((resolve, reject) => {
      let settled = false;

      const ws = new WebSocket(this.hubUrl, {
        headers: authHeaders,
        rejectUnauthorized: this.tlsRejectUnauthorized,
      });

      this.ws = ws;

      const connectionTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.terminate();
          const timeoutErr = new Error(`Délai d'attente de connexion dépassé vers ${this.hubUrl}`);
          logger.error(timeoutErr.message);
          reject(timeoutErr);
        }
      }, 20000);

      ws.on('open', () => {
        if (!settled) {
          settled = true;
          clearTimeout(connectionTimeout);
          logger.info(`Connexion WebSocket établie avec succès vers ${this.hubUrl}`);
          callbacks.onOpen?.();
          resolve();
        }
      });

      ws.on('message', (data: Buffer | string) => {
        try {
          const rawStr = typeof data === 'string' ? data : data.toString('utf-8');
          const message = JSON.parse(rawStr) as GatewayRpcMessage;
          logger.debug(`Message RPC reçu : [${message.type}] correlationId=${message.correlationId || 'none'}`);
          callbacks.onMessage?.(message);
        } catch (parseErr: any) {
          logger.warn('Message WebSocket reçu non conforme ou JSON invalide', { error: parseErr.message });
        }
      });

      ws.on('close', (code: number, reason: Buffer) => {
        clearTimeout(connectionTimeout);
        const reasonStr = reason.toString('utf-8');
        logger.warn(`Connexion WebSocket fermée (code: ${code}, motif: "${reasonStr || 'non spécifié'}")`);

        if (!settled) {
          settled = true;
          reject(new Error(`Connexion WebSocket fermée avant ouverture (code: ${code}, motif: "${reasonStr}")`));
        }

        if (!this.isExplicitlyClosed) {
          callbacks.onClose?.(code, reasonStr);
        }
      });

      ws.on('error', (err: Error) => {
        logger.error('Erreur socket WebSocket', { error: err.message });
        if (!settled) {
          settled = true;
          clearTimeout(connectionTimeout);
          reject(err);
        }
        callbacks.onError?.(err);
      });

      // Répondre aux requêtes Ping avec un Pong
      ws.on('ping', (data: Buffer) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.pong(data);
        }
      });
    });
  }

  /**
   * Envoie un message RPC sérialisé en JSON vers le Gateway Hub.
   */
  async sendMessage(message: GatewayRpcMessage): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Impossible d\'envoyer le message : WebSocket non connecté');
    }

    const payloadStr = JSON.stringify(message);
    return new Promise<void>((resolve, reject) => {
      this.ws!.send(payloadStr, (err) => {
        if (err) {
          logger.error('Erreur lors de l\'envoi du message WebSocket', { error: err.message });
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }

  isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  /**
   * Ferme proprement la socket.
   */
  close(code = 1000, reason = 'Fermeture normale de l\'agent'): void {
    this.isExplicitlyClosed = true;
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(code, reason.slice(0, 100));
        }
      } catch {}
      this.ws = null;
    }
  }
}

