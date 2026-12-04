import { Server as HttpServer, IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import { GatewayAuthService } from './gateway-auth.service';
import { GatewayConnectionManager } from './gateway-connection-manager';
import { MAX_GATEWAY_MESSAGE_SIZE_BYTES } from '../domain/schemas/gateway-rpc.schema';

export const GATEWAY_WS_ENDPOINT_PATH = '/api/v1/gateway/connect';

export interface GatewayWebSocketServerOptions {
  endpointPath?: string;
  maxPayloadBytes?: number;
}

export class GatewayWebSocketServer {
  private readonly wss: WebSocketServer;
  private readonly endpointPath: string;

  constructor(
    private readonly authService: GatewayAuthService,
    private readonly connectionManager: GatewayConnectionManager,
    options?: GatewayWebSocketServerOptions
  ) {
    this.endpointPath = options?.endpointPath ?? GATEWAY_WS_ENDPOINT_PATH;
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: options?.maxPayloadBytes ?? MAX_GATEWAY_MESSAGE_SIZE_BYTES,
    });
  }

  /**
   * Attache le gestionnaire de mise à niveau WebSocket au serveur HTTP Node.js existant.
   */
  attach(server: HttpServer): void {
    server.on('upgrade', async (req: IncomingMessage, socket: Socket, head: Buffer) => {
      await this.handleUpgrade(req, socket, head);
    });

    this.connectionManager.startHeartbeat();
  }

  /**
   * Traite la négociation de mise à niveau (Upgrade) HTTP -> WebSocket.
   */
  async handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer): Promise<void> {
    const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);

    // 1. Filtrage strict par chemin d'accès
    if (url.pathname !== this.endpointPath) {
      return; // Ne pas intercepter les autres chemins d'upgrade éventuels
    }

    // 2. Extraction des en-têtes d'authentification HMAC
    const agentId =
      (req.headers['x-agent-id'] as string) ||
      (req.headers['agentid'] as string) ||
      url.searchParams.get('agentId') ||
      undefined;
    const timestamp =
      (req.headers['x-agent-timestamp'] as string) ||
      (req.headers['timestamp'] as string) ||
      url.searchParams.get('timestamp') ||
      undefined;
    const nonce =
      (req.headers['x-agent-nonce'] as string) ||
      (req.headers['nonce'] as string) ||
      url.searchParams.get('nonce') ||
      undefined;
    const signature =
      (req.headers['x-agent-signature'] as string) ||
      (req.headers['signature'] as string) ||
      url.searchParams.get('signature') ||
      undefined;

    const clientIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress;

    try {
      // 3. Validation cryptographique
      const authResult = await this.authService.authenticateAgent(
        { agentId, timestamp, nonce, signature },
        clientIp
      );

      // 4. Acceptation de la connexion WebSocket
      this.wss.handleUpgrade(req, socket, head, async (ws: WebSocket) => {
        try {
          await this.connectionManager.registerConnection(authResult.agent, ws, clientIp);
        } catch (regErr: any) {
          console.error('[GatewayWebSocketServer] Erreur registerConnection:', regErr);
          const safeReason = (regErr.message || "Conflit de routage").slice(0, 100);
          ws.close(4009, safeReason);
        }
      });
    } catch (err: any) {
      console.error('[GatewayWebSocketServer] Auth Error:', err.message);
      const statusCode = err.statusCode || 401;
      const statusText = statusCode === 403 ? 'Forbidden' : 'Unauthorized';
      const msg = err.message || 'Authentification passerelle refusée';

      socket.write(
        `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
          `Content-Type: application/json; charset=utf-8\r\n` +
          `Connection: close\r\n\r\n` +
          JSON.stringify({ success: false, error: msg })
      );
      socket.destroy();
    }
  }

  /**
   * Fermeture propre du serveur WebSocket.
   */
  close(): void {
    this.connectionManager.stop();
    this.wss.close();
  }
}
