import net from 'node:net';
import crypto from 'node:crypto';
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

/**
 * Implémentation officielle du transport binaire MikroTik basée sur les sockets TCP natifs Node.js (`node:net`).
 *
 * Responsabilités :
 * 1. Établissement et supervision de la socket TCP vers l'adresse IP et le port configurés (défaut : 8728).
 * 2. Gestion stricte des délais d'attente (timeout) à la connexion et à l'exécution de chaque commande.
 * 3. Encodage et décodage robuste des mots selon la spécification de longueur binaire MikroTik (1 à 5 octets).
 * 4. Gestion de la fragmentation réseau (reconstitution des flux fractionnés et découpage de phrases multiples).
 * 5. Authentification post-6.43 (RouterOS 6.43+ et RouterOS 7.x) avec rétrocompatibilité challenge MD5 pre-6.43.
 * 6. Protection absolue des identifiants (aucun mot de passe n'est journalisé en clair).
 * 7. Libération immédiate des ressources et fermeture propre des sockets.
 */
export class NodeNetRouterOSTransport implements IRouterOSBinaryTransport {
  private socket: net.Socket | null = null;
  private incomingBuffer: Buffer = Buffer.alloc(0);
  private currentSentenceWords: string[] = [];
  private currentSentenceWordBuffers: Buffer[] = [];
  private currentCommandSentences: RouterOSRawSentence[] = [];

  private isConnected = false;
  private isConnecting = false;
  private isAuthenticated = false;
  private isExecuting = false;

  private sentenceResolver: ((sentences: RouterOSRawSentence[]) => void) | null = null;
  private sentenceRejecter: ((error: Error) => void) | null = null;
  private commandTimeoutTimer: NodeJS.Timeout | null = null;

  constructor(private readonly defaultTimeoutMs: number = 5000) {}

  /**
   * Établit la socket TCP puis réalise l'authentification RouterOS.
   */
  async connectAndAuthenticate(config: MikrotikClientConnectionConfig): Promise<void> {
    if (this.isConnecting) {
      throw new MikrotikUnreachableError(
        'Une connexion RouterOS est déjà en cours d\'ouverture sur ce transport'
      );
    }

    if (this.isExecuting) {
      throw new MikrotikUnreachableError(
        'Une commande RouterOS est déjà en cours d\'exécution sur ce transport'
      );
    }

    if (this.socket && !this.socket.destroyed && this.isAuthenticated) {
      return;
    }

    const timeout = config.timeoutMs || this.defaultTimeoutMs;
    const port = config.port || 8728;
    const host = config.host;

    if (!host || typeof host !== 'string' || host.trim() === '') {
      throw new MikrotikUnreachableError('Adresse IP ou nom d\'hôte du routeur manquant');
    }

    this.isConnecting = true;
    try {
      // 1. Établissement de la connexion socket TCP
      await this.connectSocket(host, port, timeout);

      // 2. Authentification auprès de l'API RouterOS
      await this.authenticate(config, timeout);
    } catch (err) {
      this.clearPendingCommand();
      this.closeSocket();
      throw err;
    } finally {
      this.isConnecting = false;
    }
  }

  /**
   * Ouvre la connexion TCP avec gestion fine des erreurs réseau et délais d'attente.
   */
  private connectSocket(host: string, port: number, timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let isResolved = false;

      const timer = setTimeout(() => {
        if (!isResolved) {
          isResolved = true;
          this.closeSocket();
          reject(
            new MikrotikTimeoutError(
              `Délai d'attente dépassé (${timeoutMs}ms) lors de la connexion TCP à ${host}:${port}`
            )
          );
        }
      }, timeoutMs);

      try {
        const socket = net.createConnection({ host, port });
        this.socket = socket;
        socket.setNoDelay(true);
        socket.setKeepAlive(true, 10000);

        socket.once('connect', () => {
          if (!isResolved) {
            isResolved = true;
            clearTimeout(timer);
            this.isConnected = true;
            resolve();
          }
        });

        socket.on('data', (chunk: Buffer) => {
          this.handleIncomingData(chunk);
        });

        socket.on('error', (err: any) => {
          const code = err?.code || '';
          let mikrotikErr: Error;

          if (code === 'ECONNREFUSED') {
            mikrotikErr = new MikrotikUnreachableError(
              `Port API ${port} fermé ou service API désactivé sur le routeur ${host}`
            );
          } else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
            mikrotikErr = new MikrotikUnreachableError(
              `Routeur MikroTik inaccessible sur le réseau (${host}:${port})`
            );
          } else if (code === 'ETIMEDOUT') {
            mikrotikErr = new MikrotikTimeoutError(
              `Délai d'attente dépassé lors de la connexion à ${host}:${port}`
            );
          } else if (code === 'ECONNRESET') {
            mikrotikErr = new MikrotikUnreachableError(
              `Connexion TCP réinitialisée par le routeur ${host}:${port}`
            );
          } else {
            mikrotikErr = new MikrotikUnreachableError(
              `Erreur réseau avec le routeur ${host}:${port} (${err.message})`
            );
          }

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
          const closeErr = new MikrotikUnreachableError(
            `Connexion TCP fermée prématurément par le routeur ${host}:${port}`
          );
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
          reject(
            new MikrotikUnreachableError(
              `Impossible d'initialiser la socket TCP vers ${host}:${port} : ${err.message}`
            )
          );
        }
      }
    });
  }

  /**
   * Protocole d'authentification RouterOS compatible post-6.43 et RouterOS v7.
   */
  private async authenticate(
    config: MikrotikClientConnectionConfig,
    timeoutMs: number
  ): Promise<void> {
    // Étape 1 : Tentative de connexion directe moderne (/login avec name et password)
    const loginSentences = await this.sendSentenceInternal(
      ['/login', `=name=${config.username}`, `=password=${config.password}`],
      timeoutMs
    );

    const trapSentence = loginSentences.find(
      (s) => s.replyType === '!trap' || s.replyType === '!fatal'
    );
    if (trapSentence) {
      const msg = trapSentence.attributes.message || 'Identifiants invalides ou service API restreint';
      throw new MikrotikAuthenticationError(
        `Échec d'authentification sur le routeur ${config.host} : ${msg}`
      );
    }

    const doneSentence = loginSentences.find((s) => s.replyType === '!done');
    if (!doneSentence) {
      throw new MikrotikInvalidResponseError(
        `Réponse inattendue lors de l'authentification sur ${config.host} (aucun !done reçu)`
      );
    }

    // Étape 2 : Vérification du cas legacy (RouterOS < 6.43 retournant un challenge hexadécimal dans =ret=)
    const challengeHex = doneSentence.attributes.ret;
    if (challengeHex && !challengeHex.startsWith('*') && /^[0-9a-fA-F]{32}$/.test(challengeHex)) {
      const challengeBuf = Buffer.from(challengeHex, 'hex');
      const passBuf = Buffer.from(config.password, 'utf8');
      const hash = crypto
        .createHash('md5')
        .update(Buffer.concat([Buffer.from([0]), passBuf, challengeBuf]))
        .digest('hex');

      const challengeSentences = await this.sendSentenceInternal(
        ['/login', `=name=${config.username}`, `=response=00${hash}`],
        timeoutMs
      );

      const challengeTrap = challengeSentences.find(
        (s) => s.replyType === '!trap' || s.replyType === '!fatal'
      );
      if (challengeTrap) {
        const msg = challengeTrap.attributes.message || 'Identifiants refusés par le routeur';
        throw new MikrotikAuthenticationError(
          `Échec d'authentification challenge-response sur le routeur ${config.host} : ${msg}`
        );
      }
    }

    this.isAuthenticated = true;
  }

  /**
   * Exécute une commande RouterOS en mode connecté et authentifié.
   */
  async executeCommand(
    commandPath: string,
    params?: Record<string, string | number>
  ): Promise<RouterOSRawSentence[]> {
    if (!this.socket || this.socket.destroyed || !this.isConnected) {
      throw new MikrotikUnreachableError('Transport TCP non connecté ou socket déjà fermée');
    }

    if (!this.isAuthenticated) {
      throw new MikrotikAuthenticationError('Session RouterOS non authentifiée');
    }

    if (this.isConnecting) {
      throw new MikrotikUnreachableError(
        'Une connexion RouterOS est déjà en cours d\'ouverture sur ce transport'
      );
    }

    if (this.isExecuting) {
      throw new MikrotikUnreachableError(
        'Une commande RouterOS est déjà en cours d\'exécution sur ce transport'
      );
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

    return this.sendSentenceInternal(words, this.defaultTimeoutMs);
  }

  /**
   * Envoi unifié d'une phrase binaire et attente de la complétion (!done ou !fatal).
   */
  private sendSentenceInternal(
    words: string[],
    timeoutMs: number
  ): Promise<RouterOSRawSentence[]> {
    if (!this.socket || this.socket.destroyed) {
      throw new MikrotikUnreachableError('Socket TCP indisponible pour l\'envoi de la commande');
    }

    if (this.isExecuting) {
      throw new MikrotikUnreachableError(
        'Une commande RouterOS est déjà en cours d\'exécution sur ce transport'
      );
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
            reject(
              new MikrotikUnreachableError(
                `Échec d'envoi réseau vers le routeur : ${writeErr.message}`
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

  /**
   * Encode une phrase complète (mots + longueur préfixée + mot vide de terminaison 0x00).
   */
  private encodeSentence(words: string[]): Buffer {
    const parts: Buffer[] = [];
    for (const word of words) {
      const wordBuf = Buffer.from(word, 'utf8');
      const lenBuf = RouterOSProtocolCodec.encodeWordLength(wordBuf.length);
      parts.push(lenBuf, wordBuf);
    }
    // Mot vide de terminaison de phrase : 1 octet 0x00 (longueur = 0)
    parts.push(Buffer.from([0x00]));
    return Buffer.concat(parts);
  }

  /**
   * Traite le flux continu de données binaires brutes arrivant sur la socket.
   */
  private handleIncomingData(chunk: Buffer): void {
    this.incomingBuffer = Buffer.concat([this.incomingBuffer, chunk]);
    this.drainIncomingBuffer();
  }

  /**
   * Décode les mots et phrases dans le buffer accumulateur jusqu'à épuisement des phrases complètes.
   */
  private drainIncomingBuffer(): void {
    while (this.incomingBuffer.length > 0) {
      const lenResult = this.decodeWordLength(this.incomingBuffer);
      if (!lenResult) {
        // En-tête de longueur incomplet, attendre plus de données
        break;
      }

      const { length, headerSize } = lenResult;
      const totalWordSize = headerSize + length;

      if (this.incomingBuffer.length < totalWordSize) {
        // Charge utile du mot incomplète, attendre plus de données
        break;
      }

      // Mot complet disponible
      if (length === 0) {
        // Fin de phrase !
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

  /**
   * Décode la longueur d'un mot selon l'encodage binaire officiel MikroTik :
   * - 0x00..0x7F : 1 octet (0..127)
   * - 0x80..0xBF : 2 octets (128..16383)
   * - 0xC0..0xDF : 3 octets (16384..2097151)
   * - 0xE0..0xEF : 4 octets (2097152..268435455)
   * - 0xF0       : 5 octets (268435456+)
   */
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

  /**
   * Traitement d'une phrase complète reconstituée depuis le flux binaire.
   */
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

    // Une commande est achevée lorsque !done ou !fatal est reçu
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
    this.clearPendingCommand();
    if (this.sentenceRejecter) {
      const reject = this.sentenceRejecter;
      this.sentenceResolver = null;
      this.sentenceRejecter = null;
      reject(err);
    }
    this.closeSocket();
  }

  private clearPendingCommand(): void {
    this.isExecuting = false;
    if (this.commandTimeoutTimer) {
      clearTimeout(this.commandTimeoutTimer);
      this.commandTimeoutTimer = null;
    }
  }

  private closeSocket(): void {
    this.isConnected = false;
    this.isAuthenticated = false;
    this.isExecuting = false;
    if (this.socket) {
      const s = this.socket;
      this.socket = null;
      s.removeAllListeners();
      s.on('error', () => {});
      try {
        s.end();
        s.destroy();
      } catch {
        // Ignoré lors de la fermeture
      }
    }
    this.incomingBuffer = Buffer.alloc(0);
    this.currentSentenceWords = [];
    this.currentSentenceWordBuffers = [];
    this.currentCommandSentences = [];
  }

  /**
   * Fermeture propre et libération de la socket.
   */
  async close(): Promise<void> {
    this.clearPendingCommand();
    this.closeSocket();
  }
}

