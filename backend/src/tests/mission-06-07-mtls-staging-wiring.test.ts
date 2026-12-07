import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import {
  TikWiFiMtlsRelayServer,
  MtlsRelayRouterOSTransport,
  RouterOSProtocolCodec,
  MikrotikAuthenticationError,
  MikrotikInvalidResponseError,
  MikrotikTimeoutError,
  MikrotikUnreachableError,
  getDefaultMikrotikClientFactory,
  resolveMtlsRelayClientOptionsFromEnv,
  normalizePemEnvValue,
} from '../network/mikrotik';
import { redactSensitiveText, sanitizeForAudit } from '../domain/utils/security.utils';
import { errorHandler } from '../middlewares/errorHandler';

const certsDir = path.join(__dirname, 'fixtures', 'certs');
const caCert = fs.readFileSync(path.join(certsDir, 'ca.crt'));
const relayKey = fs.readFileSync(path.join(certsDir, 'relay.key'));
const relayCert = fs.readFileSync(path.join(certsDir, 'relay.crt'));
const clientKey = fs.readFileSync(path.join(certsDir, 'client.key'));
const clientCert = fs.readFileSync(path.join(certsDir, 'client.crt'));

function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const word of words) {
    const wordBuf = Buffer.from(word, 'utf8');
    const lenBuf = RouterOSProtocolCodec.encodeWordLength(wordBuf.length);
    parts.push(lenBuf, wordBuf);
  }
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

function startCustomRouterServer(
  handler: (words: string[], socket: net.Socket) => void
): Promise<{ server: net.Server; port: number; sockets: Set<net.Socket> }> {
  const sockets = new Set<net.Socket>();
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => {});

      let buf = Buffer.alloc(0);
      let words: string[] = [];

      socket.on('data', (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length > 0) {
          const len = buf[0];
          if ((len & 0x80) !== 0) break;
          if (buf.length < 1 + len) break;
          if (len === 0) {
            buf = buf.subarray(1);
            const sentence = [...words];
            words = [];
            if (sentence.length > 0) {
              handler(sentence, socket);
            }
          } else {
            words.push(buf.subarray(1, 1 + len).toString('utf8'));
            buf = buf.subarray(1 + len);
          }
        }
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, port, sockets });
    });
  });
}

describe('Raccordement Backend Staging <-> Relais mTLS VPS (Protocole, Résilience, Sécurité & Secrets)', () => {
  const activeRelays: TikWiFiMtlsRelayServer[] = [];
  const activeTcpServers: Array<{ server: net.Server; sockets: Set<net.Socket> }> = [];
  const activeTlsServers: tls.Server[] = [];

  afterEach(async () => {
    while (activeRelays.length > 0) {
      const r = activeRelays.pop()!;
      await r.stop();
    }
    while (activeTlsServers.length > 0) {
      const s = activeTlsServers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
    while (activeTcpServers.length > 0) {
      const item = activeTcpServers.pop()!;
      for (const sock of item.sockets) {
        if (!sock.destroyed) sock.destroy();
      }
      await new Promise<void>((resolve) => item.server.close(() => resolve()));
    }
  });

  it('1. Vérifie le format exact du handshake JSON (\\n, action=connect, casse routerId) et rejette toute incohérence response.routerId', async () => {
    let capturedRawLine = '';
    let respondWithWrongRouterId = false;

    const tlsServer = tls.createServer(
      {
        ca: caCert,
        cert: relayCert,
        key: relayKey,
        requestCert: true,
        rejectUnauthorized: true,
      },
      (sock) => {
        let buf = Buffer.alloc(0);
        let handshakeDone = false;
        sock.on('data', (chunk) => {
          if (!handshakeDone) {
            buf = Buffer.concat([buf, chunk]);
            const idx = buf.indexOf(0x0a);
            if (idx === -1) return;
            handshakeDone = true;
            capturedRawLine = buf.subarray(0, idx).toString('utf8');
            if (respondWithWrongRouterId) {
              sock.write(JSON.stringify({ status: 'connected', routerId: 'RTR-WRONG-ID' }) + '\n');
            } else {
              sock.write(
                JSON.stringify({ status: 'connected', routerId: 'RTR-230a61aeaabe413b' }) + '\n'
              );
            }
          } else {
            // Répond !done à /login et !re + !done à /system/identity/print
            const txt = chunk.toString('utf8');
            if (txt.includes('/login')) {
              sock.write(encodeSentence(['!done']));
            } else if (txt.includes('/system/identity/print')) {
              sock.write(encodeSentence(['!re', '=name=THIBDEV']));
              sock.write(encodeSentence(['!done']));
            }
          }
        });
      }
    );
    activeTlsServers.push(tlsServer);

    const port = await new Promise<number>((resolve) => {
      tlsServer.listen(0, '127.0.0.1', () => {
        const addr = tlsServer.address();
        resolve(typeof addr === 'object' && addr ? addr.port : 0);
      });
    });

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: port,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2500,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: '10.200.1.10',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'super-secret-router-password',
      expectedRosVersion: 'v6',
      connectionMode: 'mtls-relay',
    });

    const parsedHandshake = JSON.parse(capturedRawLine);
    expect(parsedHandshake).toEqual({
      action: 'connect',
      routerId: 'RTR-230a61aeaabe413b',
      protocolVersion: '1.0',
    });
    expect(parsedHandshake.host).toBeUndefined();
    expect(parsedHandshake.ip).toBeUndefined();
    expect(parsedHandshake.port).toBeUndefined();

    const idRes = await transport.executeCommand('/system/identity/print');
    expect(idRes.find((s) => s.replyType === '!re')?.attributes.name).toBe('THIBDEV');
    await transport.close();

    // Cas défense en profondeur : le relais répond avec un autre routerId -> rejet fail-closed
    respondWithWrongRouterId = true;
    await expect(
      transport.connectAndAuthenticate({
        routerId: 'RTR-230a61aeaabe413b',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'super-secret-router-password',
        expectedRosVersion: 'v6',
        connectionMode: 'mtls-relay',
      })
    ).rejects.toThrow(/Incohérence de routage/);
  });

  it('2. Vérifie que la validation TLS stricte (rejectUnauthorized: true) contrôle le SAN IP lorsque relayHost est une IP littérale', async () => {
    const relayPort = 19543;
    const relay = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: relayPort,
      ca: caCert,
      cert: relayCert, // CN=localhost sans IP SAN 127.0.0.1
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: 19999,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ],
    });
    activeRelays.push(relay);
    await relay.start();

    const ipTransport = new MtlsRelayRouterOSTransport({
      relayHost: '127.0.0.1',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2500,
    });

    // Doit échouer strictement car relay.crt de fixture n'inclut pas IP:127.0.0.1 dans son SAN
    // (sur le VPS réel, relay-server.crt inclut IP.1=127.0.0.1, IP.2=139.99.42.51 et DNS.1=vpn.tikwifi.com)
    await expect(
      ipTransport.connectAndAuthenticate({
        routerId: 'RTR-230a61aeaabe413b',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: 'secret',
        expectedRosVersion: 'v6',
        connectionMode: 'mtls-relay',
      })
    ).rejects.toThrow(/IP: 127\.0\.0\.1|altnames|hostname/i);
  });

  it('3. Ferme immédiatement la session mTLS sur le relais si /login RouterOS échoue (aucune fuite de slot)', async () => {
    const mockRouter = await startCustomRouterServer((words, socket) => {
      if (words[0] === '/login') {
        socket.write(encodeSentence(['!trap', '=message=invalid user name or password (6)']));
        socket.write(encodeSentence(['!done']));
      }
    });
    activeTcpServers.push(mockRouter);

    const relayPort = 19544;
    const relay = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: relayPort,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: mockRouter.port,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ],
    });
    activeRelays.push(relay);
    await relay.start();

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2500,
    });

    const wrongPassword = 'TOP_SECRET_MIKROTIK_PASSWORD_999';
    let caughtError: Error | null = null;
    try {
      await transport.connectAndAuthenticate({
        routerId: 'RTR-230a61aeaabe413b',
        host: '10.200.1.10',
        port: 8728,
        username: 'tikwifi-ops',
        password: wrongPassword,
        expectedRosVersion: 'v6',
        connectionMode: 'mtls-relay',
      });
    } catch (err) {
      caughtError = err as Error;
    }

    expect(caughtError).toBeInstanceOf(MikrotikAuthenticationError);
    expect(caughtError?.message).not.toContain(wrongPassword);

    // Sans même appeler transport.close(), la session sur le relais doit être libérée
    await waitForCondition(() => relay.getActiveSessionsCount() === 0);
    expect(relay.getActiveSessionsCount()).toBe(0);
  });

  it('4. Gère une trame binaire corrompue sans planter le processus et permet une reconnexion propre', async () => {
    let corruptNextIdentity = true;
    const mockRouter = await startCustomRouterServer((words, socket) => {
      if (words[0] === '/login') {
        socket.write(encodeSentence(['!done']));
      } else if (words[0] === '/system/identity/print') {
        if (corruptNextIdentity) {
          corruptNextIdentity = false;
          // Octet de longueur invalide (0xff) qui déclenche decodeWordLength error
          socket.write(Buffer.from([0xff, 0x01, 0x02]));
        } else {
          socket.write(encodeSentence(['!re', '=name=THIBDEV']));
          socket.write(encodeSentence(['!done']));
        }
      }
    });
    activeTcpServers.push(mockRouter);

    const relayPort = 19545;
    const relay = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: relayPort,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: mockRouter.port,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ],
    });
    activeRelays.push(relay);
    await relay.start();

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 2500,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: '10.200.1.10',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'secret',
      expectedRosVersion: 'v6',
      connectionMode: 'mtls-relay',
    });

    await expect(transport.executeCommand('/system/identity/print')).rejects.toBeInstanceOf(
      MikrotikInvalidResponseError
    );

    await waitForCondition(() => relay.getActiveSessionsCount() === 0);
    expect(relay.getActiveSessionsCount()).toBe(0);

    // Reconnexion sur la même instance après réinitialisation des buffers internes
    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: '10.200.1.10',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'secret',
      expectedRosVersion: 'v6',
      connectionMode: 'mtls-relay',
    });
    const okRes = await transport.executeCommand('/system/identity/print');
    expect(okRes.find((s) => s.replyType === '!re')?.attributes.name).toBe('THIBDEV');
    await transport.close();
  });

  it('5. Respecte config.timeoutMs sur executeCommand et libère la session en cas de timeout', async () => {
    const mockRouter = await startCustomRouterServer((words, socket) => {
      if (words[0] === '/login') {
        socket.write(encodeSentence(['!done']));
      }
      // Ne répond jamais à /system/resource/print
    });
    activeTcpServers.push(mockRouter);

    const relayPort = 19546;
    const relay = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: relayPort,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: mockRouter.port,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ],
    });
    activeRelays.push(relay);
    await relay.start();

    const transport = new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort,
      ca: caCert,
      cert: clientCert,
      key: clientKey,
      defaultTimeoutMs: 5000,
    });

    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: '10.200.1.10',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'secret',
      expectedRosVersion: 'v6',
      connectionMode: 'mtls-relay',
      timeoutMs: 250,
    });

    const start = Date.now();
    await expect(transport.executeCommand('/system/resource/print')).rejects.toBeInstanceOf(
      MikrotikTimeoutError
    );
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(2000);

    await waitForCondition(() => relay.getActiveSessionsCount() === 0);
    expect(relay.getActiveSessionsCount()).toBe(0);
  });

  it('6. Résout correctement les variables Staging (IP 139.99.42.51, Base64 multiligne/CRLF, \\n échappé) en mode fail-closed', () => {
    const wrappedBase64Key = clientKey
      .toString('base64')
      .match(/.{1,64}/g)!
      .join('\r\n');
    const escapedCa = caCert.toString('utf8').replace(/\r?\n/g, '\\r\\n');
    const crlfCert = clientCert.toString('utf8').replace(/\r?\n/g, '\r\n');

    const opts = resolveMtlsRelayClientOptionsFromEnv({
      MTLS_RELAY_ENABLED: ' true ',
      MTLS_RELAY_HOST: '139.99.42.51',
      MTLS_RELAY_PORT: '8443',
      MTLS_RELAY_TIMEOUT_MS: '12000',
      MTLS_RELAY_CA_CERT: escapedCa,
      MTLS_RELAY_CLIENT_CERT: crlfCert,
      MTLS_RELAY_CLIENT_KEY: wrappedBase64Key,
    });

    expect(opts).toBeDefined();
    expect(opts?.relayHost).toBe('139.99.42.51');
    expect(opts?.relayPort).toBe(8443);
    expect(opts?.defaultTimeoutMs).toBe(12000);
    expect(String(opts?.ca)).toContain('-----BEGIN CERTIFICATE-----');
    expect(String(opts?.cert)).toContain('-----BEGIN CERTIFICATE-----');
    expect(String(opts?.key)).toContain('-----BEGIN ');
    expect(String(opts?.key)).not.toContain('\r');

    // Fail-closed si un certificat ou le port est invalide
    expect(normalizePemEnvValue('not-a-pem-or-valid-base64-pem')).toBeUndefined();
    expect(
      resolveMtlsRelayClientOptionsFromEnv({
        MTLS_RELAY_ENABLED: 'true',
        MTLS_RELAY_HOST: '139.99.42.51',
        MTLS_RELAY_PORT: '70000',
        MTLS_RELAY_CA_CERT: caCert.toString('base64'),
        MTLS_RELAY_CLIENT_CERT: clientCert.toString('base64'),
        MTLS_RELAY_CLIENT_KEY: clientKey.toString('base64'),
      })
    ).toBeUndefined();

    // Sans MTLS_RELAY_ENABLED=true, getDefaultMikrotikClientFactory refuse mtls-relay sans aucun fallback TCP direct
    const prevEnabled = process.env.MTLS_RELAY_ENABLED;
    const prevSim = process.env.USE_MIKROTIK_SIMULATOR;
    try {
      delete process.env.USE_MIKROTIK_SIMULATOR;
      process.env.MTLS_RELAY_ENABLED = 'false';
      const factory = getDefaultMikrotikClientFactory();
      expect(() =>
        factory.createClient({
          routerId: 'RTR-230a61aeaabe413b',
          host: '10.200.1.10',
          port: 8728,
          username: 'tikwifi-ops',
          password: 'secret',
          expectedRosVersion: 'v6',
          connectionMode: 'mtls-relay',
        })
      ).toThrow(MikrotikUnreachableError);
    } finally {
      if (prevEnabled === undefined) delete process.env.MTLS_RELAY_ENABLED;
      else process.env.MTLS_RELAY_ENABLED = prevEnabled;
      if (prevSim !== undefined) process.env.USE_MIKROTIK_SIMULATOR = prevSim;
    }
  });

  it('7. Garantit qu aucun certificat ni clé privée ne fuite dans redactSensitiveText, sanitizeForAudit ni errorHandler', () => {
    const keyPem = clientKey.toString('utf8');
    const certPem = clientCert.toString('utf8');

    const rawText = `TLS error MTLS_RELAY_CLIENT_KEY=abc123 raw=${keyPem} cert=${certPem}`;
    const redacted = redactSensitiveText(rawText);

    expect(redacted).not.toContain('BEGIN PRIVATE KEY');
    expect(redacted).not.toContain('BEGIN RSA PRIVATE KEY');
    expect(redacted).not.toContain('BEGIN CERTIFICATE');
    expect(redacted).not.toContain('abc123');
    expect(redacted).toContain('[REDACTED_PRIVATE_KEY]');
    expect(redacted).toContain('[REDACTED_CERTIFICATE]');

    const sanitized = sanitizeForAudit({
      mtlsRelayClientKey: keyPem,
      clientCert: certPem,
      nested: { detail: `leak ${keyPem}` },
    }) as Record<string, any>;

    expect(sanitized.mtlsRelayClientKey).toBe('[MASKED_SECRET]');
    expect(sanitized.clientCert).toBe('[MASKED_SECRET]');
    expect(sanitized.nested.detail).not.toContain('PRIVATE KEY-----');
    expect(sanitized.nested.detail).toContain('[REDACTED_PRIVATE_KEY]');

    // Vérifie que errorHandler ne journalise jamais un bloc PEM dans console.error
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const mockReq: any = { method: 'POST', originalUrl: '/api/v1/routers/RTR-230a61aeaabe413b/test-connection' };
      const mockRes: any = { status: vi.fn().mockReturnThis(), json: vi.fn() };
      errorHandler(new Error(`Crash with ${keyPem}`), mockReq, mockRes, vi.fn());

      const loggedOutput = consoleErrSpy.mock.calls.flat().join(' ');
      expect(loggedOutput).not.toContain('PRIVATE KEY-----');
      expect(loggedOutput).toContain('[REDACTED_PRIVATE_KEY]');
    } finally {
      consoleErrSpy.mockRestore();
    }
  });

  it('8. Décode les 3 PEM (CA, cert, key) fournis en Base64 sur une ligne en contexte TLS valide et ne logue jamais les secrets en cas d échec de décodage', async () => {
    const caB64 = caCert.toString('base64');
    const certB64 = clientCert.toString('base64');
    const keyB64 = clientKey.toString('base64');

    // Confirme qu'il s'agit bien de 3 chaînes Base64 strictement sur une seule ligne (sans PEM brut)
    for (const val of [caB64, certB64, keyB64]) {
      expect(val).not.toContain('\n');
      expect(val).not.toContain('\r');
      expect(val).not.toContain('-----BEGIN ');
    }

    const opts = resolveMtlsRelayClientOptionsFromEnv({
      MTLS_RELAY_ENABLED: 'true',
      MTLS_RELAY_HOST: 'localhost',
      MTLS_RELAY_PORT: '19547',
      MTLS_RELAY_CA_CERT: caB64,
      MTLS_RELAY_CLIENT_CERT: certB64,
      MTLS_RELAY_CLIENT_KEY: keyB64,
    });

    expect(opts).toBeDefined();
    expect(Buffer.from(opts!.ca).toString('utf8')).toBe(
      caCert.toString('utf8').replace(/\r\n/g, '\n').trim()
    );
    expect(Buffer.from(opts!.cert).toString('utf8')).toBe(
      clientCert.toString('utf8').replace(/\r\n/g, '\n').trim()
    );
    expect(Buffer.from(opts!.key).toString('utf8')).toBe(
      clientKey.toString('utf8').replace(/\r\n/g, '\n').trim()
    );

    // Validation cryptographique directe par OpenSSL / Node TLS (paire cert/clé + CA valides)
    const secureCtx = tls.createSecureContext({
      ca: opts!.ca,
      cert: opts!.cert,
      key: opts!.key,
    });
    expect(secureCtx).toBeDefined();

    // Validation en conditions réelles : handshake mTLS complet avec les 3 secrets issus du Base64
    const mockRouter = await startCustomRouterServer((words, socket) => {
      if (words[0] === '/login') {
        socket.write(encodeSentence(['!done']));
      } else if (words[0] === '/system/identity/print') {
        socket.write(encodeSentence(['!re', '=name=THIBDEV']));
        socket.write(encodeSentence(['!done']));
      }
    });
    activeTcpServers.push(mockRouter);

    const relay = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: 19547,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      authorizedRouters: [
        {
          routerId: 'RTR-230a61aeaabe413b',
          vpnIp: '127.0.0.1',
          port: mockRouter.port,
          authorizedCertCNs: ['tikwifi-fly-backend'],
          isRevoked: false,
        },
      ],
    });
    activeRelays.push(relay);
    await relay.start();

    const transport = new MtlsRelayRouterOSTransport(opts!);
    await transport.connectAndAuthenticate({
      routerId: 'RTR-230a61aeaabe413b',
      host: '10.200.1.10',
      port: 8728,
      username: 'tikwifi-ops',
      password: 'secret',
      expectedRosVersion: 'v6',
      connectionMode: 'mtls-relay',
    });
    const identityRes = await transport.executeCommand('/system/identity/print');
    expect(identityRes.find((s) => s.replyType === '!re')?.attributes.name).toBe('THIBDEV');
    await transport.close();

    // Vérification stricte : en cas d'échec de décodage Base64, aucun log n'est émis et aucun secret ne fuite
    const secretSentinel = 'SECRET_BASE64_SENTINEL_NEVER_LOG_987654321';
    const invalidBase64Secret = Buffer.from(secretSentinel, 'utf8').toString('base64');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const prevEnv = {
      MTLS_RELAY_ENABLED: process.env.MTLS_RELAY_ENABLED,
      MTLS_RELAY_HOST: process.env.MTLS_RELAY_HOST,
      MTLS_RELAY_PORT: process.env.MTLS_RELAY_PORT,
      MTLS_RELAY_CA_CERT: process.env.MTLS_RELAY_CA_CERT,
      MTLS_RELAY_CLIENT_CERT: process.env.MTLS_RELAY_CLIENT_CERT,
      MTLS_RELAY_CLIENT_KEY: process.env.MTLS_RELAY_CLIENT_KEY,
      USE_MIKROTIK_SIMULATOR: process.env.USE_MIKROTIK_SIMULATOR,
    };

    try {
      expect(normalizePemEnvValue(invalidBase64Secret)).toBeUndefined();
      expect(normalizePemEnvValue(`%%%CORRUPT_${secretSentinel}%%%`)).toBeUndefined();

      const failedOpts = resolveMtlsRelayClientOptionsFromEnv({
        MTLS_RELAY_ENABLED: 'true',
        MTLS_RELAY_HOST: '139.99.42.51',
        MTLS_RELAY_PORT: '8443',
        MTLS_RELAY_CA_CERT: caB64,
        MTLS_RELAY_CLIENT_CERT: certB64,
        MTLS_RELAY_CLIENT_KEY: invalidBase64Secret,
      });
      expect(failedOpts).toBeUndefined();

      // Vérifie aussi que l'erreur levée par la fabrique ne contient jamais la valeur du secret
      delete process.env.USE_MIKROTIK_SIMULATOR;
      process.env.MTLS_RELAY_ENABLED = 'true';
      process.env.MTLS_RELAY_HOST = '139.99.42.51';
      process.env.MTLS_RELAY_PORT = '8443';
      process.env.MTLS_RELAY_CA_CERT = caB64;
      process.env.MTLS_RELAY_CLIENT_CERT = certB64;
      process.env.MTLS_RELAY_CLIENT_KEY = invalidBase64Secret;

      let factoryError: Error | null = null;
      try {
        getDefaultMikrotikClientFactory().createClient({
          routerId: 'RTR-230a61aeaabe413b',
          host: '10.200.1.10',
          port: 8728,
          username: 'tikwifi-ops',
          password: 'secret',
          expectedRosVersion: 'v6',
          connectionMode: 'mtls-relay',
        });
      } catch (err) {
        factoryError = err as Error;
      }

      expect(factoryError).toBeInstanceOf(MikrotikUnreachableError);
      expect(factoryError?.message).not.toContain(secretSentinel);
      expect(factoryError?.message).not.toContain(invalidBase64Secret);

      expect(logSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errSpy).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errSpy.mockRestore();
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
