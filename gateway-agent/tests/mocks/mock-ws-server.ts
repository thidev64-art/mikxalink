import http from 'node:http';
import { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import crypto from 'node:crypto';
import { GatewayRpcMessage } from '../../../backend/src/domain/schemas/gateway-rpc.schema';

export interface MockServerOptions {
  expectedSecret?: string;
  expectedAgentId?: string;
  rejectAll?: boolean;
}

export class MockGatewayWebSocketServer {
  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  public port = 0;
  public connectedSockets: WebSocket[] = [];
  public receivedMessages: GatewayRpcMessage[] = [];
  public capturedHeaders: http.IncomingHttpHeaders[] = [];
  public connectionCount = 0;

  constructor(public options: MockServerOptions = {}) {}

  async start(): Promise<number> {
    return new Promise((resolve) => {
      this.httpServer = http.createServer((_req, res) => {
        res.writeHead(200);
        res.end('Mock Gateway Hub');
      });

      this.wss = new WebSocketServer({ noServer: true });

      this.httpServer.on('upgrade', (req, socket, head) => {
        this.capturedHeaders.push(req.headers);

        if (this.options.rejectAll) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }

        const agentId = req.headers['x-agent-id'] as string;
        const timestamp = req.headers['x-agent-timestamp'] as string;
        const nonce = req.headers['x-agent-nonce'] as string;
        const signature = req.headers['x-agent-signature'] as string;

        if (!agentId || !timestamp || !nonce || !signature) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }

        if (this.options.expectedAgentId && agentId !== this.options.expectedAgentId) {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }

        if (this.options.expectedSecret) {
          const canonical = `${agentId}:${timestamp}:${nonce}`;
          const expectedSig = crypto
            .createHmac('sha256', this.options.expectedSecret)
            .update(canonical)
            .digest('hex');

          if (signature !== expectedSig) {
            socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
            socket.destroy();
            return;
          }
        }

        this.wss!.handleUpgrade(req, socket, head, (ws) => {
          this.connectionCount += 1;
          this.connectedSockets.push(ws);

          ws.on('message', (data) => {
            try {
              const parsed = JSON.parse(data.toString()) as GatewayRpcMessage;
              this.receivedMessages.push(parsed);
            } catch {}
          });

          ws.on('close', () => {
            const idx = this.connectedSockets.indexOf(ws);
            if (idx !== -1) this.connectedSockets.splice(idx, 1);
          });
        });
      });

      this.httpServer.listen(0, '127.0.0.1', () => {
        this.port = (this.httpServer!.address() as AddressInfo).port;
        resolve(this.port);
      });
    });
  }

  async sendToClient(message: GatewayRpcMessage): Promise<void> {
    const ws = this.connectedSockets[this.connectedSockets.length - 1];
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error('Aucun client WebSocket connecté au serveur mock');
    }
    ws.send(JSON.stringify(message));
  }

  dropAllConnections(): void {
    for (const ws of [...this.connectedSockets]) {
      try {
        ws.terminate();
      } catch {}
    }
    this.connectedSockets = [];
  }

  async stop(): Promise<void> {
    this.dropAllConnections();
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
    if (this.httpServer) {
      await new Promise<void>((resolve) => this.httpServer!.close(() => resolve()));
      this.httpServer = null;
    }
  }
}
