import net from 'node:net';

/**
 * Client FTP minimal (RFC 959, mode passif binaire) exécuté PAR LE RELAIS, à l'intérieur du tunnel SSTP.
 *
 * Pourquoi : l'API RouterOS v6 ne lit / n'écrit pas les fichiers de plus de 4095 octets ni les fichiers
 * binaires. Le relais n'expose que le port API au backend ; il réalise donc lui-même l'échange FTP
 * avec le routeur (VPS 10.200.0.1 -> routeur 10.200.x.y), sans aucun nouvel accès depuis Internet.
 *
 * Sécurité :
 *  - l'hôte est TOUJOURS l'adresse VPN du registre (jamais fournie par le client) ;
 *  - l'adresse annoncée par la réponse PASV est ignorée : le canal de données vise la même adresse VPN ;
 *  - aucune commande FTP libre : uniquement USER/PASS/TYPE/PASV/MKD/RETR/STOR/QUIT.
 */

export class RouterFtpError extends Error {
  constructor(
    message: string,
    public readonly code: 'FTP_AUTH_FAILED' | 'FTP_NOT_FOUND' | 'FTP_UNREACHABLE' | 'FTP_TIMEOUT' | 'FTP_TOO_LARGE' | 'FTP_PROTOCOL'
  ) {
    super(message);
    this.name = 'RouterFtpError';
  }
}

export interface RouterFtpTarget {
  host: string;
  port?: number;
  username: string;
  password: string;
  timeoutMs?: number;
}

interface FtpReply {
  code: number;
  text: string;
}

/** Valide un chemin de fichier routeur : relatif, sans « .. », sans caractère de contrôle. */
export function validateRouterFilePath(filePath: unknown): string {
  if (typeof filePath !== 'string') {
    throw new RouterFtpError('Chemin de fichier manquant', 'FTP_PROTOCOL');
  }
  const p = filePath.trim().replace(/^\/+/, '');
  if (
    p.length === 0 ||
    p.length > 255 ||
    /[\x00-\x1f\x7f]/.test(p) ||
    p.split('/').some((seg) => seg === '..' || seg === '.' || seg.length === 0)
  ) {
    throw new RouterFtpError(`Chemin de fichier refusé : "${filePath}"`, 'FTP_PROTOCOL');
  }
  return p;
}

class FtpControlChannel {
  private socket: net.Socket;
  private buffer = '';
  private pending: { resolve: (r: FtpReply) => void; reject: (e: Error) => void } | null = null;
  private queued: FtpReply[] = [];
  private failure: Error | null = null;

  constructor(target: Required<Pick<RouterFtpTarget, 'host' | 'port'>>) {
    this.socket = net.createConnection({ host: target.host, port: target.port });
    // L'API du même routeur répond déjà : un port 21 muet signifie un service FTP désactivé
    // ou filtré par le pare-feu, pas une liaison lente. On le signale vite et clairement.
    const connectTimer = setTimeout(() => {
      this.fail(
        new RouterFtpError(
          `Service FTP désactivé ou filtré sur le routeur (${target.host}:${target.port}) : aucune réponse`,
          'FTP_UNREACHABLE'
        )
      );
      this.socket.destroy();
    }, 15_000);
    this.socket.once('connect', () => clearTimeout(connectTimer));
    this.socket.once('close', () => clearTimeout(connectTimer));
    this.socket.on('data', (chunk) => this.onData(chunk));
    this.socket.on('error', (err: NodeJS.ErrnoException) => {
      this.fail(
        new RouterFtpError(
          err.code === 'ECONNREFUSED'
            ? `Service FTP désactivé ou filtré sur le routeur (${target.host}:${target.port})`
            : `Erreur réseau FTP vers ${target.host}:${target.port} : ${err.message}`,
          'FTP_UNREACHABLE'
        )
      );
    });
    this.socket.on('close', () => {
      this.fail(new RouterFtpError('Connexion FTP fermée par le routeur', 'FTP_UNREACHABLE'));
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString('latin1');
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);
      // Seule la dernière ligne d'une réponse (« 226 ... ») la termine ; « 220-... » est une continuation
      const m = /^(\d{3}) (.*)$/.exec(line);
      if (!m) continue;
      const reply = { code: parseInt(m[1], 10), text: line };
      if (this.pending) {
        const p = this.pending;
        this.pending = null;
        p.resolve(reply);
      } else {
        this.queued.push(reply);
      }
    }
  }

  private fail(err: Error): void {
    if (this.failure) return;
    this.failure = err;
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      p.reject(err);
    }
  }

  read(): Promise<FtpReply> {
    const next = this.queued.shift();
    if (next) return Promise.resolve(next);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
    });
  }

  async send(command: string): Promise<FtpReply> {
    if (/[\r\n]/.test(command)) {
      throw new RouterFtpError('Commande FTP invalide', 'FTP_PROTOCOL');
    }
    this.socket.write(`${command}\r\n`);
    return this.read();
  }

  close(): void {
    try {
      if (!this.socket.destroyed) this.socket.end('QUIT\r\n');
    } catch {
      // ignore
    }
    setTimeout(() => this.socket.destroy(), 200).unref();
  }

  destroy(): void {
    this.socket.destroy();
  }
}

function expect(reply: FtpReply, accepted: number[], context: string): void {
  if (accepted.includes(reply.code)) return;
  if (reply.code === 530) {
    throw new RouterFtpError(`Authentification FTP refusée par le routeur (${context})`, 'FTP_AUTH_FAILED');
  }
  if (reply.code === 550) {
    throw new RouterFtpError(`Fichier introuvable sur le routeur (${context})`, 'FTP_NOT_FOUND');
  }
  throw new RouterFtpError(`Réponse FTP inattendue (${context}) : ${reply.text}`, 'FTP_PROTOCOL');
}

async function withSession<T>(
  target: RouterFtpTarget,
  description: string,
  run: (ctrl: FtpControlChannel, openData: () => Promise<net.Socket>) => Promise<T>
): Promise<T> {
  const host = target.host;
  const port = target.port ?? 21;
  const timeoutMs = target.timeoutMs ?? 60_000;
  const ctrl = new FtpControlChannel({ host, port });
  let dataSocket: net.Socket | null = null;

  const openData = async (): Promise<net.Socket> => {
    const pasv = await ctrl.send('PASV');
    expect(pasv, [227], 'PASV');
    const m = /\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/.exec(pasv.text);
    if (!m) throw new RouterFtpError(`Réponse PASV invalide : ${pasv.text}`, 'FTP_PROTOCOL');
    const dataPort = parseInt(m[5], 10) * 256 + parseInt(m[6], 10);
    // Adresse annoncée ignorée : le canal de données vise exclusivement l'adresse VPN du registre
    return new Promise<net.Socket>((resolve, reject) => {
      const s = net.createConnection({ host, port: dataPort }, () => resolve(s));
      dataSocket = s;
      s.once('error', (err) =>
        reject(new RouterFtpError(`Canal de données FTP injoignable : ${err.message}`, 'FTP_UNREACHABLE'))
      );
    });
  };

  let timer: NodeJS.Timeout | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new RouterFtpError(`Délai FTP dépassé (${timeoutMs} ms) : ${description}`, 'FTP_TIMEOUT')),
      timeoutMs
    );
  });

  const session = (async () => {
    expect(await ctrl.read(), [220], 'accueil');
    let reply = await ctrl.send(`USER ${target.username}`);
    if (reply.code === 331) {
      reply = await ctrl.send(`PASS ${target.password}`);
    }
    expect(reply, [230], 'connexion');
    expect(await ctrl.send('TYPE I'), [200], 'TYPE I');
    return run(ctrl, openData);
  })();

  try {
    return await Promise.race([session, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    session.catch(() => undefined);
    const ds = dataSocket as net.Socket | null;
    if (ds && !ds.destroyed) ds.destroy();
    ctrl.close();
  }
}

type OpenData = () => Promise<net.Socket>;

async function retrieveInSession(
  ctrl: FtpControlChannel,
  openData: OpenData,
  remote: string,
  maxSizeBytes: number
): Promise<Buffer> {
  const data = await openData();
  const chunks: Buffer[] = [];
  let total = 0;
  let tooLarge = false;
  const dataDone = new Promise<void>((resolve, reject) => {
    data.on('data', (c: Buffer) => {
      total += c.length;
      if (total > maxSizeBytes) {
        tooLarge = true;
        data.destroy();
        return;
      }
      chunks.push(c);
    });
    data.on('end', () => resolve());
    data.on('close', () => resolve());
    data.on('error', (err) => reject(new RouterFtpError(`Transfert interrompu : ${err.message}`, 'FTP_UNREACHABLE')));
  });
  // Évite tout rejet non géré si RETR échoue avant que le flux ne soit attendu (le démon ne doit jamais tomber)
  dataDone.catch(() => undefined);

  const retr = await ctrl.send(`RETR ${remote}`);
  if (!([125, 150] as number[]).includes(retr.code)) {
    data.destroy();
    expect(retr, [125, 150], `RETR ${remote}`);
  }
  await dataDone;
  if (tooLarge) {
    throw new RouterFtpError(`Fichier "${remote}" supérieur à ${maxSizeBytes} octets`, 'FTP_TOO_LARGE');
  }
  expect(await ctrl.read(), [226, 250], `fin de RETR ${remote}`);
  return Buffer.concat(chunks);
}

async function storeInSession(
  ctrl: FtpControlChannel,
  openData: OpenData,
  remote: string,
  content: Buffer,
  knownDirs: Set<string>
): Promise<void> {
  const segments = remote.split('/');
  for (let i = 1; i < segments.length; i++) {
    const dir = segments.slice(0, i).join('/');
    if (knownDirs.has(dir)) continue;
    // 257 = créé ; 550/521 = déjà présent sur RouterOS : on poursuit
    const r = await ctrl.send(`MKD ${dir}`);
    if (r.code === 530) expect(r, [257], 'MKD');
    knownDirs.add(dir);
  }
  const data = await openData();
  const stor = await ctrl.send(`STOR ${remote}`);
  if (!([125, 150] as number[]).includes(stor.code)) {
    data.destroy();
    expect(stor, [125, 150], `STOR ${remote}`);
  }
  await new Promise<void>((resolve, reject) => {
    data.on('error', (err) => reject(new RouterFtpError(`Transfert interrompu : ${err.message}`, 'FTP_UNREACHABLE')));
    data.end(content, () => resolve());
  });
  expect(await ctrl.read(), [226, 250], `fin de STOR ${remote}`);
}

/** Délai d'une session de plusieurs fichiers : le délai de base, plus une marge par fichier. */
function batchTimeout(target: RouterFtpTarget, count: number): number {
  const base = target.timeoutMs ?? 60_000;
  return Math.min(base + count * 20_000, 30 * 60_000);
}

/** Télécharge un fichier du routeur (RETR binaire). */
export function ftpRetrieve(target: RouterFtpTarget, filePath: string, maxSizeBytes: number): Promise<Buffer> {
  const remote = validateRouterFilePath(filePath);
  return withSession(target, `lecture de "${remote}"`, (ctrl, openData) =>
    retrieveInSession(ctrl, openData, remote, maxSizeBytes)
  );
}

/** Téléverse un fichier sur le routeur (STOR binaire), en créant les dossiers parents. */
export function ftpStore(target: RouterFtpTarget, filePath: string, content: Buffer): Promise<void> {
  const remote = validateRouterFilePath(filePath);
  return withSession(target, `écriture de "${remote}"`, (ctrl, openData) =>
    storeInSession(ctrl, openData, remote, content, new Set())
  );
}

/**
 * Lit plusieurs fichiers dans UNE seule session FTP (une connexion, une authentification).
 * À travers le tunnel, chaque session coûte plusieurs allers-retours : c'est le principal gain de temps.
 * Un fichier absent (550) est signalé par null sans interrompre les autres.
 */
export async function ftpRetrieveMany(
  target: RouterFtpTarget,
  filePaths: string[],
  maxSizeBytes: number,
  onFile: (path: string, content: Buffer | null) => void | Promise<void>
): Promise<void> {
  const remotes = filePaths.map((p) => validateRouterFilePath(p));
  await withSession(
    { ...target, timeoutMs: batchTimeout(target, remotes.length) },
    `lecture de ${remotes.length} fichier(s)`,
    async (ctrl, openData) => {
      for (const remote of remotes) {
        let content: Buffer | null;
        try {
          content = await retrieveInSession(ctrl, openData, remote, maxSizeBytes);
        } catch (err) {
          if (err instanceof RouterFtpError && err.code === 'FTP_NOT_FOUND') content = null;
          else throw err;
        }
        await onFile(remote, content);
      }
    }
  );
}

/** Écrit plusieurs fichiers dans UNE seule session FTP ; onFile est appelé après chaque fichier confirmé. */
export async function ftpStoreMany(
  target: RouterFtpTarget,
  files: Array<{ path: string; content: Buffer }>,
  onFile: (path: string, index: number) => void | Promise<void>
): Promise<void> {
  const items = files.map((f) => ({ remote: validateRouterFilePath(f.path), content: f.content }));
  await withSession(
    { ...target, timeoutMs: batchTimeout(target, items.length) },
    `écriture de ${items.length} fichier(s)`,
    async (ctrl, openData) => {
      const knownDirs = new Set<string>();
      for (let i = 0; i < items.length; i++) {
        await storeInSession(ctrl, openData, items[i].remote, items[i].content, knownDirs);
        await onFile(items[i].remote, i);
      }
    }
  );
}
