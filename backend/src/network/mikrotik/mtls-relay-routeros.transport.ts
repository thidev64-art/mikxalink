import tls from 'node:tls';
import {
  IRouterOSBinaryTransport,
  RouterOSRawSentence,
  RouterOSProtocolCodec,
} from './routeros-binary.adapter';
import { MikrotikClientConnectionConfig } from './mikrotik-client.interface';
import {
  MikrotikAuthenticationError,
  MikrotikInvalidResponseError,
  MikrotikTimeoutError,
  MikrotikUnreachableError,
} from './mikrotik.errors';
import { RelayHandshakeResponse } from './mtls-relay.types';
import { redactSensitiveText } from '../../domain/utils/security.utils';

/** Le relais déployé ne connaît pas encore les transferts groupés : repli fichier par fichier. */
export class RelayBatchUnsupportedError extends Error {
  constructor() {
    super('Transferts groupés non pris en charge par ce relais');
    this.name = 'RelayBatchUnsupportedError';
  }
}

/** Découpe une liste pour que chaque trame de négociation reste sous ~3 500 octets (limite relais : 4 096). */
export function chunkByFrameSize<T>(items: T[], weight: (item: T) => number, budget = 3200): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let used = 0;
  for (const item of items) {
    const w = weight(item);
    if (current.length && used + w > budget) {
      chunks.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += w;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export interface MtlsRelayClientOptions {
  relayHost: string;
  relayPort: number;
  ca: Buffer | string;
  cert: Buffer | string;
  key: Buffer | string;
  defaultTimeoutMs?: number;
}

/**
 * Transport binaire RouterOS sécurisé via le Relais TCP mTLS central TikWiFi.
 *
 * Implémente rigoureusement l'interface `IRouterOSBinaryTransport`.
 * Établit une liaison mTLS avec le relais, négocie l'accès au routeur cible
 * via une trame JSON stricte, puis assure le transport binaire RouterOS.
 */
export class MtlsRelayRouterOSTransport implements IRouterOSBinaryTransport {
  private socket: tls.TLSSocket | null = null;
  private incomingBuffer: Buffer = Buffer.alloc(0);
  private currentSentenceWords: string[] = [];
  private currentSentenceWordBuffers: Buffer[] = [];
  private currentCommandSentences: RouterOSRawSentence[] = [];

  private isConnected = false;
  private isAuthenticated = false;
  private isExecuting = false;
  private isRelayHandshakeDone = false;
  private isClosingIntentionally = false;

  private sentenceResolver: ((sentences: RouterOSRawSentence[]) => void) | null = null;
  private sentenceRejecter: ((error: Error) => void) | null = null;
  private commandTimeoutTimer: NodeJS.Timeout | null = null;
  private sessionTimeoutMs: number | null = null;

  constructor(private readonly relayOptions: MtlsRelayClientOptions) {}

  /**
   * Lit un fichier du routeur : le relais le récupère par FTP dans le tunnel SSTP.
   * Contourne la limite de 4095 octets de l'API RouterOS v6, sans aucun accès direct au routeur.
   */
  async readFileViaRelay(
    routerId: string,
    filePath: string,
    credentials: { username: string; password: string },
    maxSizeBytes: number
  ): Promise<Buffer> {
    const { size, payload } = await this.relayFileExchange(
      { action: 'file.read', routerId, path: filePath, ...credentials, maxSizeBytes },
      null,
      true
    );
    if (payload.length !== size) {
      throw new MikrotikInvalidResponseError(
        `Transfert relais incomplet pour "${filePath}" : ${payload.length} octets reçus sur ${size} annoncés`
      );
    }
    return payload;
  }

  /** Écrit un fichier sur le routeur : le relais le dépose par FTP dans le tunnel SSTP. */
  async writeFileViaRelay(
    routerId: string,
    filePath: string,
    credentials: { username: string; password: string },
    content: Buffer
  ): Promise<void> {
    await this.relayFileExchange(
      { action: 'file.write', routerId, path: filePath, ...credentials, size: content.length },
      content,
      false
    );
  }

  /**
   * Lit plusieurs fichiers dans une seule session FTP du relais (lots découpés pour rester sous la limite
   * de la trame de négociation). Retourne null pour un fichier absent.
   * Lève RelayBatchUnsupportedError si le relais n'a pas encore cette fonction (l'appelant revient au fichier par fichier).
   */
  async readFilesViaRelay(
    routerId: string,
    filePaths: string[],
    credentials: { username: string; password: string },
    maxSizeBytes: number,
    onFile?: (path: string) => void
  ): Promise<Map<string, Buffer | null>> {
    const out = new Map<string, Buffer | null>();
    for (const chunk of chunkByFrameSize(filePaths, (p) => p.length + 4)) {
      await this.relayBatchExchange(
        { action: 'file.read_batch', routerId, paths: chunk, ...credentials, maxSizeBytes },
        null,
        (path, content) => {
          out.set(path, content);
          onFile?.(path);
        }
      );
    }
    return out;
  }

  /** Écrit plusieurs fichiers dans une seule session FTP du relais ; onFile après chaque fichier confirmé. */
  async writeFilesViaRelay(
    routerId: string,
    files: Array<{ path: string; content: Buffer }>,
    credentials: { username: string; password: string },
    onFile?: (path: string) => void
  ): Promise<void> {
    for (const chunk of chunkByFrameSize(files, (f) => f.path.length + 24)) {
      await this.relayBatchExchange(
        {
          action: 'file.write_batch',
          routerId,
          files: chunk.map((f) => ({ path: f.path, size: f.content.length })),
          ...credentials,
        },
        Buffer.concat(chunk.map((f) => f.content)),
        (path) => onFile?.(path)
      );
    }
  }

  private relayBatchExchange(
    request: Record<string, unknown>,
    body: Buffer | null,
    onItem: (path: string, content: Buffer | null) => void
  ): Promise<void> {
    // Délai d'inactivité : relancé à chaque fichier reçu ou confirmé (un lot peut durer plusieurs minutes)
    const idleMs = Math.max(this.relayOptions.defaultTimeoutMs ?? 0, 120_000);
    return new Promise((resolve, reject) => {
      let settled = false;
      let buffer = Buffer.alloc(0);
      let pendingFile: { path: string; size: number } | null = null;
      let anyFrame = false;

      const finish = (err: Error | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!socket.destroyed) socket.destroy();
        if (err) reject(err);
        else resolve();
      };
      let timer = setTimeout(() => finish(new MikrotikTimeoutError('Délai dépassé pendant un transfert groupé via le relais mTLS')), idleMs);
      const touch = () => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(new MikrotikTimeoutError('Délai dépassé pendant un transfert groupé via le relais mTLS')), idleMs);
      };

      const socket = tls.connect(
        {
          host: this.relayOptions.relayHost,
          port: this.relayOptions.relayPort,
          ca: this.relayOptions.ca,
          cert: this.relayOptions.cert,
          key: this.relayOptions.key,
          minVersion: 'TLSv1.2',
          rejectUnauthorized: true,
        },
        () => {
          socket.write(JSON.stringify(request) + '\n');
          if (body && body.length > 0) socket.write(body);
        }
      );

      const drain = () => {
        while (!settled) {
          if (pendingFile) {
            if (buffer.length < pendingFile.size) return;
            const content = buffer.subarray(0, pendingFile.size);
            buffer = buffer.subarray(pendingFile.size);
            const done = pendingFile;
            pendingFile = null;
            onItem(done.path, Buffer.from(content));
            continue;
          }
          const idx = buffer.indexOf(0x0a);
          if (idx === -1) {
            if (buffer.length > 8192) finish(new MikrotikUnreachableError('Réponse du relais mTLS trop volumineuse'));
            return;
          }
          let frame: Record<string, any>;
          try {
            frame = JSON.parse(buffer.subarray(0, idx).toString('utf8'));
          } catch {
            finish(new MikrotikUnreachableError('Réponse JSON invalide reçue du relais mTLS'));
            return;
          }
          buffer = buffer.subarray(idx + 1);
          const firstFrame = !anyFrame;
          anyFrame = true;
          touch();
          if (frame.status === 'file') {
            if (frame.missing) onItem(String(frame.path), null);
            else pendingFile = { path: String(frame.path), size: Number(frame.size) || 0 };
          } else if (frame.status === 'progress') {
            onItem(String(frame.path), null);
          } else if (frame.status === 'connected') {
            finish(null);
            return;
          } else {
            const detail = redactSensitiveText(String(frame.message || 'Transfert refusé'));
            // Ancien relais : action inconnue → il répond « action=connect obligatoire » dès la première trame
            if (firstFrame && frame.code === 'INVALID_HANDSHAKE' && /action="connect"/.test(detail)) {
              finish(new RelayBatchUnsupportedError());
              return;
            }
            finish(
              frame.code === 'FILE_AUTH_FAILED'
                ? new MikrotikAuthenticationError(`Transfert de fichier refusé par le routeur : ${detail}`)
                : new MikrotikUnreachableError(
                    `Transfert de fichiers via le relais impossible (${frame.code || 'UNKNOWN'}) : ${detail}`
                  )
            );
            return;
          }
        }
      };

      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        drain();
      });
      socket.on('error', (err: Error) =>
        finish(new MikrotikUnreachableError(`Erreur de liaison avec le relais mTLS : ${err.message}`))
      );
      socket.on('close', () => {
        if (!settled) finish(new MikrotikUnreachableError('Liaison avec le relais mTLS interrompue'));
      });
    });
  }

  private relayFileExchange(
    request: Record<string, unknown>,
    body: Buffer | null,
    expectPayload: boolean
  ): Promise<{ size: number; payload: Buffer }> {
    const timeoutMs = Math.max(this.relayOptions.defaultTimeoutMs ?? 0, 90_000);
    return new Promise((resolve, reject) => {
      let settled = false;
      let header: RelayHandshakeResponse | null = null;
      let buffer = Buffer.alloc(0);

      const finish = (err: Error | null, value?: { size: number; payload: Buffer }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!socket.destroyed) socket.destroy();
        if (err) reject(err);
        else resolve(value!);
      };

      const timer = setTimeout(
        () =>
          finish(
            new MikrotikTimeoutError(
              `Délai dépassé lors du transfert de fichier via le relais mTLS (${this.relayOptions.relayHost}:${this.relayOptions.relayPort})`
            )
          ),
        timeoutMs
      );

      const socket = tls.connect(
        {
          host: this.relayOptions.relayHost,
          port: this.relayOptions.relayPort,
          ca: this.relayOptions.ca,
          cert: this.relayOptions.cert,
          key: this.relayOptions.key,
          minVersion: 'TLSv1.2',
          rejectUnauthorized: true,
        },
        () => {
          socket.write(JSON.stringify(request) + '\n');
          if (body && body.length > 0) socket.write(body);
        }
      );

      const parseHeader = (): boolean => {
        if (header) return true;
        const idx = buffer.indexOf(0x0a);
        if (idx === -1) {
          if (buffer.length > 4096) {
            finish(new MikrotikUnreachableError('Réponse du relais mTLS trop volumineuse'));
          }
          return false;
        }
        try {
          header = JSON.parse(buffer.subarray(0, idx).toString('utf8')) as RelayHandshakeResponse;
        } catch {
          finish(new MikrotikUnreachableError('Réponse JSON invalide reçue du relais mTLS'));
          return false;
        }
        buffer = buffer.subarray(idx + 1);
        if (header.status !== 'connected') {
          const detail = redactSensitiveText(header.message || 'Transfert refusé');
          const err =
            header.code === 'FILE_AUTH_FAILED'
              ? new MikrotikAuthenticationError(`Transfert de fichier refusé par le routeur : ${detail}`)
              : new MikrotikUnreachableError(
                  `Transfert de fichier via le relais impossible (${header.code || 'UNKNOWN'}) : ${detail}`
                );
          finish(err);
          return false;
        }
        return true;
      };

      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (!parseHeader()) return;
        const size = header!.size ?? 0;
        if (!expectPayload) {
          finish(null, { size, payload: Buffer.alloc(0) });
        } else if (buffer.length > size) {
          finish(new MikrotikInvalidResponseError('Le relais a renvoyé plus d’octets que la taille annoncée'));
        } else if (buffer.length === size) {
          finish(null, { size, payload: buffer });
        }
      });
      socket.on('end', () => {
        if (header && header.status === 'connected' && expectPayload) {
          finish(null, { size: header.size ?? 0, payload: buffer });
        } else if (!header) {
          finish(new MikrotikUnreachableError('Le relais mTLS a fermé la connexion sans réponse'));
        }
      });
      socket.on('error', (err: Error) =>
        finish(new MikrotikUnreachableError(`Erreur de liaison avec le relais mTLS : ${err.message}`))
      );
      socket.on('close', () => {
        if (!settled) finish(new MikrotikUnreachableError('Liaison avec le relais mTLS interrompue'));
      });
    });
  }

  /**
   * Établit la socket mTLS vers le relais, valide le routeur cible et s'authentifie sur RouterOS.
   */
  async connectAndAuthenticate(config: MikrotikClientConnectionConfig): Promise<void> {
    if (this.socket && !this.socket.destroyed && this.isAuthenticated) {
      return;
    }

    const timeout = config.timeoutMs || this.relayOptions.defaultTimeoutMs || 5000;
    const rawRouterId = config.routerId;

    if (!rawRouterId || typeof rawRouterId !== 'string' || rawRouterId.trim() === '') {
      throw new MikrotikUnreachableError('Identifiant unique de routeur (routerId) obligatoire pour le transport mTLS');
    }
    const routerId = rawRouterId.trim();

    this.isClosingIntentionally = false;
    this.sessionTimeoutMs = timeout;

    // Étape 1 : Établissement du canal mTLS et négociation initiale avec le relais
    await this.establishMtlsSession(routerId, timeout);

    // Étape 2 : Authentification RouterOS native (/login post-6.43)
    // Si l'authentification échoue après ouverture du tunnel relais, fermer immédiatement la socket
    // pour éviter toute fuite de slot sur le relais VPS (maxConnectionsPerRouter).
    try {
      await this.authenticate(config, timeout);
      this.isAuthenticated = true;
    } catch (err) {
      this.isClosingIntentionally = true;
      this.clearPendingCommand();
      this.closeSocket();
      throw err;
    }
  }

  private establishMtlsSession(routerId: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      let isResolved = false;
      const timer = setTimeout(() => {
        if (!isResolved) {
          isResolved = true;
          this.closeSocket();
          reject(
            new MikrotikTimeoutError(
              `Délai d'attente dépassé lors de la connexion au relais mTLS (${this.relayOptions.relayHost}:${this.relayOptions.relayPort})`
            )
          );
        }
      }, timeoutMs);

      try {
        const socket = tls.connect(
          {
            host: this.relayOptions.relayHost,
            port: this.relayOptions.relayPort,
            ca: this.relayOptions.ca,
            cert: this.relayOptions.cert,
            key: this.relayOptions.key,
            minVersion: 'TLSv1.2',
            rejectUnauthorized: true,
          },
          () => {
            // Envoi de la trame de négociation JSON avec saut de ligne
            const handshakeMsg =
              JSON.stringify({
                action: 'connect',
                routerId,
                protocolVersion: '1.0',
              }) + '\n';
            socket.write(handshakeMsg);
          }
        );

        this.socket = socket;
        this.isConnected = true;
        this.isRelayHandshakeDone = false;
        let handshakeBuffer = Buffer.alloc(0);

        const onData = (chunk: Buffer) => {
          if (!this.isRelayHandshakeDone) {
            handshakeBuffer = Buffer.concat([handshakeBuffer, chunk]);
            const newlineIdx = handshakeBuffer.indexOf(0x0a);

            if (newlineIdx === -1) {
              if (handshakeBuffer.length > 4096) {
                if (!isResolved) {
                  isResolved = true;
                  clearTimeout(timer);
                  this.closeSocket();
                  reject(new MikrotikUnreachableError('Réponse de négociation du relais trop volumineuse'));
                }
              }
              return;
            }

            // Réponse JSON complète reçue
            const lineBuf = handshakeBuffer.subarray(0, newlineIdx);
            const remainingBytes = handshakeBuffer.subarray(newlineIdx + 1);
            this.isRelayHandshakeDone = true;

            let response: RelayHandshakeResponse;
            try {
              response = JSON.parse(lineBuf.toString('utf8'));
            } catch {
              if (!isResolved) {
                isResolved = true;
                clearTimeout(timer);
                this.closeSocket();
                reject(new MikrotikUnreachableError('Réponse JSON invalide reçue du relais mTLS'));
              }
              return;
            }

            if (response.status !== 'connected') {
              if (!isResolved) {
                isResolved = true;
                clearTimeout(timer);
                this.closeSocket();
                reject(
                  new MikrotikUnreachableError(
                    `Rejet par le relais mTLS (${response.code || 'UNKNOWN'}) : ${redactSensitiveText(
                      response.message || 'Connexion refusée'
                    )}`
                  )
                );
              }
              return;
            }

            if (response.routerId !== undefined && response.routerId !== routerId) {
              if (!isResolved) {
                isResolved = true;
                clearTimeout(timer);
                this.closeSocket();
                reject(
                  new MikrotikUnreachableError(
                    `Incohérence de routage du relais mTLS : routeur "${response.routerId}" reçu au lieu de "${routerId}"`
                  )
                );
              }
              return;
            }

            // Négociation réussie !
            if (!isResolved) {
              isResolved = true;
              clearTimeout(timer);
            }

            // S'il y a des octets binaires reçus dans le même paquet après le JSON, les intégrer directement
            if (remainingBytes.length > 0) {
              this.handleIncomingData(remainingBytes);
            }

            resolve();
          } else {
            // Flux binaire direct RouterOS
            this.handleIncomingData(chunk);
          }
        };

        socket.on('data', onData);

        socket.on('error', (err: any) => {
          const safeErrMsg = redactSensitiveText(err?.message || 'Erreur TLS/réseau inconnue');
          const mikrotikErr = new MikrotikUnreachableError(
            `Erreur réseau avec le relais mTLS (${safeErrMsg})`
          );
          if (!isResolved) {
            isResolved = true;
            clearTimeout(timer);
            this.closeSocket();
            reject(mikrotikErr);
          } else {
            this.handleSocketFailure(mikrotikErr);
          }
        });

        socket.on('close', () => {
          this.isConnected = false;
          this.isAuthenticated = false;
          this.isRelayHandshakeDone = false;
          if (this.isClosingIntentionally) {
            return;
          }
          const closeErr = new MikrotikUnreachableError('Connexion fermée par le relais mTLS');
          if (!isResolved) {
            isResolved = true;
            clearTimeout(timer);
            reject(closeErr);
          } else {
            this.handleSocketFailure(closeErr);
          }
        });
      } catch (err: any) {
        if (!isResolved) {
          isResolved = true;
          clearTimeout(timer);
          this.closeSocket();
          const safeInitMsg = redactSensitiveText(err?.message || 'Erreur initialisation TLS');
          reject(new MikrotikUnreachableError(`Impossible d'initialiser la connexion mTLS : ${safeInitMsg}`));
        }
      }
    });
  }

  /**
   * Authentification RouterOS moderne post-6.43 (/login avec name et password).
   */
  private async authenticate(
    config: MikrotikClientConnectionConfig,
    timeoutMs: number
  ): Promise<void> {
    const loginSentences = await this.sendSentenceInternal(
      ['/login', `=name=${config.username}`, `=password=${config.password}`],
      timeoutMs
    );

    const trapSentence = loginSentences.find(
      (s) => s.replyType === '!trap' || s.replyType === '!fatal'
    );
    if (trapSentence) {
      const msg = trapSentence.attributes.message || 'Identifiants invalides';
      throw new MikrotikAuthenticationError(
        `Échec d'authentification sur le routeur ${config.routerId} : ${msg}`
      );
    }

    const doneSentence = loginSentences.find((s) => s.replyType === '!done');
    if (!doneSentence) {
      throw new MikrotikInvalidResponseError(
        `Réponse inattendue lors de l'authentification sur ${config.routerId} (aucun !done)`
      );
    }
  }

  /**
   * Exécute une commande binaire vers le routeur à travers le relais.
   */
  async executeCommand(
    commandPath: string,
    params?: Record<string, string | number>
  ): Promise<RouterOSRawSentence[]> {
    if (!this.isConnected || !this.socket || this.socket.destroyed) {
      throw new MikrotikUnreachableError('Connexion non établie avec le routeur via le relais');
    }

    if (this.isExecuting) {
      throw new MikrotikUnreachableError('Une commande est déjà en cours d\'exécution sur cette session');
    }

    const words: string[] = [commandPath];
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v === undefined || v === null) continue;
        if (k.startsWith('?') || k.startsWith('.') || k.startsWith('=')) {
          words.push(`${k}=${v}`);
        } else {
          words.push(`=${k}=${v}`);
        }
      }
    }

    const timeout = this.sessionTimeoutMs || this.relayOptions.defaultTimeoutMs || 5000;
    return this.sendSentenceInternal(words, timeout);
  }

  private sendSentenceInternal(
    words: string[],
    timeoutMs: number
  ): Promise<RouterOSRawSentence[]> {
    if (!this.socket || this.socket.destroyed) {
      throw new MikrotikUnreachableError('Socket indisponible pour l\'envoi de la commande');
    }

    this.isExecuting = true;
    this.currentCommandSentences = [];

    return new Promise<RouterOSRawSentence[]>((resolve, reject) => {
      this.commandTimeoutTimer = setTimeout(() => {
        this.clearPendingCommand();
        this.closeSocket();
        reject(
          new MikrotikTimeoutError(
            `Délai d'attente dépassé (${timeoutMs}ms) lors de l'exécution de ${words[0]}`
          )
        );
      }, timeoutMs);

      this.sentenceResolver = (sentences) => {
        this.clearPendingCommand();
        resolve(sentences);
      };

      this.sentenceRejecter = (err) => {
        this.clearPendingCommand();
        reject(err);
      };

      try {
        const payload = this.encodeSentence(words);
        this.socket!.write(payload, (writeErr) => {
          if (writeErr) {
            this.clearPendingCommand();
            this.closeSocket();
            reject(
              new MikrotikUnreachableError(
                `Échec d'envoi réseau vers le routeur : ${redactSensitiveText(writeErr.message)}`
              )
            );
          }
        });
      } catch (err: any) {
        this.clearPendingCommand();
        reject(err);
      }
    });
  }

  private encodeSentence(words: string[]): Buffer {
    const parts: Buffer[] = [];
    for (const word of words) {
      const wordBuf = Buffer.from(word, 'utf8');
      const lenBuf = RouterOSProtocolCodec.encodeWordLength(wordBuf.length);
      parts.push(lenBuf, wordBuf);
    }
    parts.push(Buffer.from([0x00])); // Mot vide de fin de phrase
    return Buffer.concat(parts);
  }

  private handleIncomingData(chunk: Buffer): void {
    this.incomingBuffer = Buffer.concat([this.incomingBuffer, chunk]);
    try {
      this.drainIncomingBuffer();
    } catch (err) {
      const protocolErr =
        err instanceof Error
          ? err
          : new MikrotikInvalidResponseError(`Flux binaire RouterOS invalide : ${String(err)}`);
      this.handleSocketFailure(protocolErr);
    }
  }

  private drainIncomingBuffer(): void {
    while (this.incomingBuffer.length > 0) {
      const lenResult = this.decodeWordLength(this.incomingBuffer);
      if (!lenResult) {
        break; // En-tête incomplet
      }

      const { length, headerSize } = lenResult;
      const totalWordSize = headerSize + length;

      if (this.incomingBuffer.length < totalWordSize) {
        break; // Corps du mot incomplet
      }

      if (length === 0) {
        // Fin de phrase reçue
        this.incomingBuffer = this.incomingBuffer.subarray(headerSize);
        this.onSentenceComplete(this.currentSentenceWords, this.currentSentenceWordBuffers);
        this.currentSentenceWords = [];
        this.currentSentenceWordBuffers = [];
      } else {
        const wordBuf = Buffer.from(this.incomingBuffer.subarray(headerSize, totalWordSize));
        const wordStr = wordBuf.toString('utf8');
        this.incomingBuffer = this.incomingBuffer.subarray(totalWordSize);
        this.currentSentenceWords.push(wordStr);
        this.currentSentenceWordBuffers.push(wordBuf);
      }
    }
  }

  private decodeWordLength(buf: Buffer): { length: number; headerSize: number } | null {
    if (buf.length === 0) return null;
    const b0 = buf[0];

    // 1 octet : 0xxxxxxx
    if ((b0 & 0x80) === 0) {
      return { length: b0, headerSize: 1 };
    }

    // 2 octets : 10xxxxxx xxxxxxxx
    if ((b0 & 0xc0) === 0x80) {
      if (buf.length < 2) return null;
      const length = ((b0 & 0x3f) << 8) | buf[1];
      return { length, headerSize: 2 };
    }

    // 3 octets : 110xxxxx xxxxxxxx xxxxxxxx
    if ((b0 & 0xe0) === 0xc0) {
      if (buf.length < 3) return null;
      const length = ((b0 & 0x1f) << 16) | (buf[1] << 8) | buf[2];
      return { length, headerSize: 3 };
    }

    // 4 octets : 1110xxxx xxxxxxxx xxxxxxxx xxxxxxxx
    if ((b0 & 0xf0) === 0xe0) {
      if (buf.length < 4) return null;
      const length = ((b0 & 0x0f) << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3];
      return { length, headerSize: 4 };
    }

    // 5 octets : 11110000 + 4 octets UInt32BE
    if (b0 === 0xf0) {
      if (buf.length < 5) return null;
      const length = buf.readUInt32BE(1);
      return { length, headerSize: 5 };
    }

    throw new MikrotikInvalidResponseError(
      `Format de longueur de mot binaire MikroTik non reconnu (0x${b0.toString(16)})`
    );
  }

  private onSentenceComplete(words: string[], wordBuffers: Buffer[] = []): void {
    if (words.length === 0) {
      return;
    }

    const firstWord = words[0];
    const replyType = (['!re', '!done', '!trap', '!fatal'].includes(firstWord)
      ? firstWord
      : '!re') as '!re' | '!done' | '!trap' | '!fatal';

    const attributes: Record<string, string> = {};
    const rawAttributes: Record<string, Buffer> = {};
    for (let i = 1; i < words.length; i++) {
      const w = words[i];
      const rawBuf = wordBuffers[i];
      if (w.startsWith('=')) {
        const secondEq = w.indexOf('=', 1);
        if (secondEq === -1) {
          const key = w.slice(1);
          attributes[key] = '';
          rawAttributes[key] = Buffer.alloc(0);
        } else {
          const key = w.slice(1, secondEq);
          attributes[key] = w.slice(secondEq + 1);
          if (rawBuf) {
            const keyPrefixByteLen = Buffer.byteLength(`=${key}=`, 'utf8');
            rawAttributes[key] = Buffer.from(rawBuf.subarray(keyPrefixByteLen));
          }
        }
      } else if (w.startsWith('.')) {
        const eq = w.indexOf('=');
        if (eq !== -1) {
          const key = w.slice(0, eq);
          attributes[key] = w.slice(eq + 1);
          if (rawBuf) {
            const keyPrefixByteLen = Buffer.byteLength(`${key}=`, 'utf8');
            rawAttributes[key] = Buffer.from(rawBuf.subarray(keyPrefixByteLen));
          }
        } else {
          attributes[w] = '';
        }
      } else {
        attributes[w] = '';
      }
    }

    const sentence: RouterOSRawSentence = { replyType, attributes, rawAttributes };
    this.currentCommandSentences.push(sentence);

    if (replyType === '!done' || replyType === '!fatal') {
      const collected = [...this.currentCommandSentences];
      this.currentCommandSentences = [];
      if (this.sentenceResolver) {
        const resolve = this.sentenceResolver;
        this.sentenceResolver = null;
        this.sentenceRejecter = null;
        resolve(collected);
      }
    }
  }

  private handleSocketFailure(err: Error): void {
    if (this.sentenceRejecter) {
      this.sentenceRejecter(err);
    }
    this.clearPendingCommand();
    this.closeSocket();
  }

  private clearPendingCommand(): void {
    if (this.commandTimeoutTimer) {
      clearTimeout(this.commandTimeoutTimer);
      this.commandTimeoutTimer = null;
    }
    this.isExecuting = false;
    this.sentenceResolver = null;
    this.sentenceRejecter = null;
  }

  private closeSocket(): void {
    if (this.socket) {
      const sock = this.socket;
      this.socket = null;
      try {
        sock.removeAllListeners();
        sock.destroy();
      } catch {
        // Ignorer
      }
    }
    this.isConnected = false;
    this.isAuthenticated = false;
    this.isRelayHandshakeDone = false;
    this.incomingBuffer = Buffer.alloc(0);
    this.currentSentenceWords = [];
    this.currentSentenceWordBuffers = [];
    this.currentCommandSentences = [];
  }

  async close(): Promise<void> {
    this.isClosingIntentionally = true;
    this.clearPendingCommand();
    this.closeSocket();
    this.incomingBuffer = Buffer.alloc(0);
    this.currentSentenceWords = [];
    this.currentSentenceWordBuffers = [];
    this.currentCommandSentences = [];
  }
}
