import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { VpsProvisionerCore } from './provisioner.core';
import { ProvisionerResponse } from './provisioner.types';

export interface UnixProvisionerServerOptions {
  socketPath: string;
  core: VpsProvisionerCore;
  socketMode?: number; // Défaut : 0o660 (root:tikwifi)
  maxPayloadBytes?: number;
  requestTimeoutMs?: number;
}

export class UnixProvisionerServer {
  private server: net.Server | null = null;
  private readonly socketPath: string;
  private readonly core: VpsProvisionerCore;
  private readonly socketMode: number;
  private readonly maxPayloadBytes: number;
  private readonly requestTimeoutMs: number;

  constructor(options: UnixProvisionerServerOptions) {
    this.socketPath = options.socketPath;
    this.core = options.core;
    this.socketMode = options.socketMode ?? 0o660;
    this.maxPayloadBytes = options.maxPayloadBytes ?? 16 * 1024;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 12_000;
  }

  async start(): Promise<void> {
    const dir = path.dirname(this.socketPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
    }
    if (fs.existsSync(this.socketPath)) {
      fs.unlinkSync(this.socketPath);
    }

    return new Promise((resolve, reject) => {
      const server = net.createServer((socket) => this.handleConnection(socket));
      this.server = server;

      server.on('error', (err) => reject(err));
      server.listen(this.socketPath, () => {
        try {
          fs.chmodSync(this.socketPath, this.socketMode);
        } catch {
          // Ignore sur environnements ne supportant pas chmod Unix
        }
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    if (fs.existsSync(this.socketPath)) {
      try {
        fs.unlinkSync(this.socketPath);
      } catch {
        // Ignore
      }
    }
  }

  private handleConnection(socket: net.Socket): void {
    let buffer = Buffer.alloc(0);
    let handled = false;

    const timer = setTimeout(() => {
      if (!handled) {
        handled = true;
        this.sendAndClose(socket, {
          status: 'error',
          code: 'INVALID_REQUEST',
          message: 'Délai dépassé sur la socket locale du provisioner',
        });
      }
    }, this.requestTimeoutMs);

    socket.on('data', (chunk: Buffer) => {
      if (handled) return;
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > this.maxPayloadBytes) {
        handled = true;
        clearTimeout(timer);
        this.sendAndClose(socket, {
          status: 'error',
          code: 'INVALID_REQUEST',
          message: 'Charge utile trop volumineuse sur la socket provisioner',
        });
        return;
      }

      const newlineIdx = buffer.indexOf(0x0a);
      if (newlineIdx === -1) return;

      handled = true;
      clearTimeout(timer);

      const line = buffer.subarray(0, newlineIdx).toString('utf8').trim();
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        this.sendAndClose(socket, {
          status: 'error',
          code: 'INVALID_REQUEST',
          message: 'Trame JSON malformée',
        });
        return;
      }

      void this.core.handleRequest(parsed).then((response) => {
        this.sendAndClose(socket, response);
      });
    });

    socket.on('error', () => {
      clearTimeout(timer);
    });
    socket.on('close', () => {
      clearTimeout(timer);
    });
  }

  private sendAndClose(socket: net.Socket, response: ProvisionerResponse): void {
    if (socket.destroyed) return;
    try {
      socket.end(JSON.stringify(response) + '\n');
    } catch {
      socket.destroy();
    }
  }
}
