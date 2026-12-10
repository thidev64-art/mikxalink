import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { TikWiFiMtlsRelayServer } from '../network/mikrotik/mtls-relay.server';
import { MtlsRelayRouterOSTransport } from '../network/mikrotik/mtls-relay-routeros.transport';
import {
  RouterOSBinaryClientAdapter,
  IRouterOSBinaryTransport,
  RouterOSRawSentence,
} from '../network/mikrotik/routeros-binary.adapter';
import { MikrotikAuthenticationError } from '../network/mikrotik/mikrotik.errors';
import { buildRouterBootstrapScripts } from '../services/router-bootstrap-script.builder';

const certsDir = path.join(__dirname, 'fixtures', 'certs');
const caCert = fs.readFileSync(path.join(certsDir, 'ca.crt'));
const relayKey = fs.readFileSync(path.join(certsDir, 'relay.key'));
const relayCert = fs.readFileSync(path.join(certsDir, 'relay.crt'));
const clientKey = fs.readFileSync(path.join(certsDir, 'client.key'));
const clientCert = fs.readFileSync(path.join(certsDir, 'client.crt'));
const otherClientKey = fs.readFileSync(path.join(certsDir, 'other-client.key'));
const otherClientCert = fs.readFileSync(path.join(certsDir, 'other-client.crt'));

const ROUTER_ID = 'RTR-897ca0a93b804292';
const CREDS = { username: 'miksalink-ops', password: 'p@ss-rotated-256' };
const RELAY_PORT = 18553;

/**
 * Faux service FTP RouterOS : PASV annonce volontairement une adresse fausse (10.9.8.7)
 * pour prouver que le relais l'ignore et vise uniquement l'adresse VPN du registre.
 */
function startMockRouterFtp(files: Map<string, Buffer>): Promise<{ server: net.Server; port: number; dirs: string[] }> {
  const dirs: string[] = [];
  return new Promise((resolve) => {
    const server = net.createServer((ctrl) => {
      let user = '';
      let authed = false;
      let dataServer: net.Server | null = null;
      let dataSocketPromise: Promise<net.Socket> | null = null;
      ctrl.write('220 THIBDEV FTP server (MikroTik 6.49.6) ready\r\n');
      let buf = '';
      ctrl.on('data', async (chunk) => {
        buf += chunk.toString('latin1');
        let idx: number;
        while ((idx = buf.indexOf('\r\n')) !== -1) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const [cmd, ...rest] = line.split(' ');
          const arg = rest.join(' ');
          if (cmd === 'USER') {
            user = arg;
            ctrl.write('331 Password required\r\n');
          } else if (cmd === 'PASS') {
            authed = user === CREDS.username && arg === CREDS.password;
            ctrl.write(authed ? '230 User logged in\r\n' : '530 Login incorrect\r\n');
          } else if (!authed) {
            ctrl.write('530 Not logged in\r\n');
          } else if (cmd === 'TYPE') {
            ctrl.write('200 Type set to I\r\n');
          } else if (cmd === 'MKD') {
            if (dirs.includes(arg)) ctrl.write('550 Directory exists\r\n');
            else {
              dirs.push(arg);
              ctrl.write(`257 "${arg}" created\r\n`);
            }
          } else if (cmd === 'PASV') {
            dataServer = net.createServer();
            dataSocketPromise = new Promise((res) => dataServer!.once('connection', res));
            await new Promise<void>((r) => dataServer!.listen(0, '127.0.0.1', () => r()));
            const p = (dataServer.address() as net.AddressInfo).port;
            ctrl.write(`227 Entering Passive Mode (10,9,8,7,${Math.floor(p / 256)},${p % 256})\r\n`);
          } else if (cmd === 'RETR') {
            const content = files.get(arg);
            if (!content) {
              ctrl.write('550 File not found\r\n');
              continue;
            }
            const ds = await dataSocketPromise!;
            ctrl.write('150 Opening BINARY data connection\r\n');
            ds.end(content, () => {
              dataServer?.close();
              setTimeout(() => ctrl.write('226 Transfer complete\r\n'), 20);
            });
          } else if (cmd === 'STOR') {
            const ds = await dataSocketPromise!;
            ctrl.write('150 Ok to send data\r\n');
            const parts: Buffer[] = [];
            ds.on('data', (c) => parts.push(c));
            ds.on('end', () => {
              files.set(arg, Buffer.concat(parts));
              dataServer?.close();
              ctrl.write('226 Transfer complete\r\n');
            });
          } else if (cmd === 'QUIT') {
            ctrl.end('221 Goodbye\r\n');
          } else {
            ctrl.write('502 Command not implemented\r\n');
          }
        }
      });
      ctrl.on('error', () => undefined);
    });
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: (server.address() as net.AddressInfo).port, dirs })
    );
  });
}

describe('Relais mTLS — transfert de fichiers du portail par FTP dans le tunnel (RouterOS v6 > 4095 octets)', () => {
  const files = new Map<string, Buffer>();
  const bigCss = Buffer.from('a{color:#f60}\n'.repeat(708) + '/*fin*/'); // ~9,9 Ko comme portal.css
  const font = crypto.randomBytes(30_000); // binaire
  let ftp: { server: net.Server; port: number; dirs: string[] };
  let relay: TikWiFiMtlsRelayServer;

  const transport = (cert = clientCert, key = clientKey) =>
    new MtlsRelayRouterOSTransport({
      relayHost: 'localhost',
      relayPort: RELAY_PORT,
      ca: caCert,
      cert,
      key,
      defaultTimeoutMs: 5000,
    });

  beforeAll(async () => {
    files.set('hotspot/css/portal.css', bigCss);
    files.set('hotspot/fonts/fontello.woff2', font);
    ftp = await startMockRouterFtp(files);
    relay = new TikWiFiMtlsRelayServer({
      host: '127.0.0.1',
      port: RELAY_PORT,
      ca: caCert,
      cert: relayCert,
      key: relayKey,
      routerFtpPort: ftp.port,
      fileTransferTimeoutMs: 5000,
    });
    relay.registerRouter({
      routerId: ROUTER_ID,
      vpnIp: '127.0.0.1',
      port: 8728,
      authorizedCertCNs: ['tikwifi-fly-backend'],
      isRevoked: false,
    });
    await relay.start();
  });

  afterAll(async () => {
    await relay.stop();
    ftp.server.close();
  });

  it('lit un fichier texte de 9,9 Ko et une police binaire à l’octet près', async () => {
    const css = await transport().readFileViaRelay(ROUTER_ID, 'hotspot/css/portal.css', CREDS, 1_000_000);
    expect(css.length).toBeGreaterThan(4095);
    expect(css.equals(bigCss)).toBe(true);

    const woff = await transport().readFileViaRelay(ROUTER_ID, 'hotspot/fonts/fontello.woff2', CREDS, 1_000_000);
    expect(woff.equals(font)).toBe(true);
  });

  it('écrit un fichier binaire dans un dossier imbriqué (MKD) puis le relit identique', async () => {
    const img = crypto.randomBytes(12_345);
    await transport().writeFileViaRelay(ROUTER_ID, 'hotspot/img/new/slide-4.png', CREDS, img);
    expect(files.get('hotspot/img/new/slide-4.png')!.equals(img)).toBe(true);
    expect(ftp.dirs).toEqual(expect.arrayContaining(['hotspot', 'hotspot/img', 'hotspot/img/new']));

    const back = await transport().readFileViaRelay(ROUTER_ID, 'hotspot/img/new/slide-4.png', CREDS, 1_000_000);
    expect(back.equals(img)).toBe(true);
  });

  it('remonte un refus d’authentification FTP comme erreur d’authentification', async () => {
    await expect(
      transport().readFileViaRelay(ROUTER_ID, 'hotspot/css/portal.css', { ...CREDS, password: 'faux' }, 1_000_000)
    ).rejects.toBeInstanceOf(MikrotikAuthenticationError);
  });

  it('signale un fichier absent et une taille maximale dépassée', async () => {
    await expect(
      transport().readFileViaRelay(ROUTER_ID, 'hotspot/absent.html', CREDS, 1_000_000)
    ).rejects.toThrow(/FILE_NOT_FOUND/);
    await expect(
      transport().readFileViaRelay(ROUTER_ID, 'hotspot/fonts/fontello.woff2', CREDS, 1000)
    ).rejects.toThrow(/FILE_TOO_LARGE/);
  });

  it('refuse la remontée de dossier, un routeur inconnu et un certificat non autorisé', async () => {
    await expect(
      transport().readFileViaRelay(ROUTER_ID, 'hotspot/../../etc/passwd', CREDS, 1_000_000)
    ).rejects.toThrow(/INVALID_HANDSHAKE/);
    await expect(
      transport().readFileViaRelay('RTR-inconnu', 'hotspot/login.html', CREDS, 1_000_000)
    ).rejects.toThrow(/ROUTER_NOT_FOUND/);
    await expect(
      transport(otherClientCert, otherClientKey).readFileViaRelay(ROUTER_ID, 'hotspot/css/portal.css', CREDS, 1_000_000)
    ).rejects.toThrow(/CERTIFICATE_UNAUTHORIZED_FOR_ROUTER/);
  });
});

describe('Adaptateur RouterOS en mode relais mTLS — fichiers du portail > 4095 octets', () => {
  const big = Buffer.from('x'.repeat(9909));

  const fakeTransport = (
    relayRead: IRouterOSBinaryTransport['readFileViaRelay']
  ): IRouterOSBinaryTransport => ({
    connectAndAuthenticate: async () => undefined,
    close: async () => undefined,
    executeCommand: async (cmd: string): Promise<RouterOSRawSentence[]> => {
      if (cmd === '/file/print') {
        // RouterOS v6 : pas d'attribut « contents » au-delà de 4095 octets
        return [
          {
            replyType: '!re',
            attributes: { '.id': '*A', name: 'hotspot/css/portal.css', type: '.css file', size: String(big.length) },
          },
          { replyType: '!done', attributes: {} },
        ];
      }
      return [{ replyType: '!done', attributes: {} }];
    },
    readFileViaRelay: relayRead,
  });

  const adapter = (t: IRouterOSBinaryTransport) =>
    new RouterOSBinaryClientAdapter(
      {
        routerId: ROUTER_ID,
        host: '10.200.1.20',
        port: 8728,
        username: CREDS.username,
        password: CREDS.password,
        expectedRosVersion: 'v6',
        connectionMode: 'mtls-relay',
      },
      t
    );

  it('récupère le fichier complet via le relais', async () => {
    const calls: string[] = [];
    const file = await adapter(
      fakeTransport(async (routerId, filePath) => {
        calls.push(`${routerId}:${filePath}`);
        return big;
      })
    ).readHotspotFile('css/portal.css', { hotspotDirectory: 'hotspot' });
    expect(calls).toEqual([`${ROUTER_ID}:hotspot/css/portal.css`]);
    expect(file.sizeBytes).toBe(9909);
    expect(file.contentBuffer.equals(big)).toBe(true);
  });

  it('donne à l’administrateur une consigne Winbox prête à coller quand le routeur refuse le transfert', async () => {
    const err = await adapter(
      fakeTransport(async () => {
        throw new Error('Transfert de fichier via le relais impossible (FILE_TRANSFER_FAILED) : Service FTP désactivé ou filtré sur le routeur (10.200.1.20:21)');
      })
    )
      .readHotspotFile('css/portal.css', { hotspotDirectory: 'hotspot' })
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    const msg = (err as Error).message;
    // Pas de jargon ni de faux diagnostic réseau
    expect(msg).not.toMatch(/Impossible de joindre|PASV|4095|relais|mTLS/);
    expect(msg).toContain('Ce routeur n\'autorise pas encore Mikxalink à récupérer les fichiers du portail');
    expect(msg).toContain('« New Terminal »');
    expect(msg).toContain('\n/user group set miksalink-service policy=api,read,write,password,ftp');
    expect(msg).toContain('\n/ip service set ftp disabled=no address=10.200.0.1/32');
    expect(msg).toContain(`comment="miksalink:managed:${ROUTER_ID}:api-ftp-allow"`);
  });

  it('invite simplement à réessayer quand la liaison a été interrompue', async () => {
    await expect(
      adapter(
        fakeTransport(async () => {
          throw new Error('Délai dépassé lors du transfert de fichier via le relais mTLS');
        })
      ).readHotspotFile('css/portal.css', { hotspotDirectory: 'hotspot' })
    ).rejects.toThrow(/liaison avec le routeur est lente ou a été interrompue\. Réessayez/);
  });

  it('donne la même consigne à l’envoi d’un fichier binaire refusé par le routeur', async () => {
    const t = fakeTransport(async () => big);
    t.writeFileViaRelay = async () => {
      throw new MikrotikAuthenticationError('Transfert de fichier refusé par le routeur : Authentification FTP refusée');
    };
    await expect(
      adapter(t).writeHotspotFile('img/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        hotspotDirectory: 'hotspot',
      })
    ).rejects.toThrow(/n'autorise pas encore Mikxalink à envoyer les fichiers du portail[\s\S]*policy=api,read,write,password,ftp/);
  });
});

describe('Récupération du portail — une seule session routeur pour tous les fichiers', () => {
  it('ne ferme la session qu’une fois et rouvre automatiquement après une coupure', async () => {
    let closes = 0;
    let liveSession = false;
    let opens = 0;
    let failNext = false;
    const t: IRouterOSBinaryTransport = {
      connectAndAuthenticate: async () => {
        if (!liveSession) {
          liveSession = true;
          opens++;
        }
      },
      close: async () => {
        closes++;
        liveSession = false;
      },
      executeCommand: async (): Promise<RouterOSRawSentence[]> => {
        if (failNext) {
          failNext = false;
          throw new (await import('../network/mikrotik/mikrotik.errors')).MikrotikUnreachableError('coupure');
        }
        return [
          { replyType: '!re', attributes: { '.id': '*A', name: 'hotspot/a.html', type: '.html file', size: '3', contents: 'abc' } },
          { replyType: '!done', attributes: {} },
        ];
      },
    };
    const a = new RouterOSBinaryClientAdapter(
      {
        routerId: ROUTER_ID,
        host: '10.200.1.20',
        port: 8728,
        username: CREDS.username,
        password: CREDS.password,
        expectedRosVersion: 'v6',
        connectionMode: 'mtls-relay',
      },
      t
    );

    await a.withSharedSession(async () => {
      for (let i = 0; i < 5; i++) {
        await a.readHotspotFile('a.html', { hotspotDirectory: 'hotspot' });
      }
      failNext = true;
      await expect(a.readHotspotFile('a.html', { hotspotDirectory: 'hotspot' })).rejects.toThrow(/coupure/);
      await a.readHotspotFile('a.html', { hotspotDirectory: 'hotspot' });
    });

    // 1 session pour les 5 premiers fichiers, 1 nouvelle après la coupure ; fermetures : coupure + fin
    expect(opens).toBe(2);
    expect(closes).toBe(2);

    // Hors session partagée : comportement historique (une session par appel)
    await a.readHotspotFile('a.html', { hotspotDirectory: 'hotspot' });
    expect(closes).toBe(3);
  });
});

describe('Script d’installation — transfert de fichiers par FTP réservé au VPS', () => {
  it('donne le droit ftp au groupe restreint et n’ouvre FTP qu’au VPS via le tunnel', () => {
    const bundle = buildRouterBootstrapScripts({
      routerId: ROUTER_ID,
      routerName: 'THIBDEV-2',
      targetRosVersion: 'v6',
      vpnUsername: 'rtr-897ca0a93b804292',
      provisionalPppSecret: 'provisoire-ppp',
      provisionalApiPassword: 'provisoire-api',
      apiUsername: CREDS.username,
      sstpServerHost: '139.99.42.51',
      sstpServerPort: 443,
      sstpPublicCaCertPem: fs.readFileSync(path.join(certsDir, 'ca.crt'), 'utf8'),
      quickFetchUrl: 'https://example.test/public/routers/bootstrap/token',
      expiresAtIso: new Date(Date.now() + 20 * 60_000).toISOString(),
      maxFetches: 5,
    });
    const script = bundle.fullScript;
    expect(script).toContain('policy=api,read,write,password,ftp');
    expect(script).toContain('/ip service set ftp disabled=no address=10.200.0.1/32');
    expect(script).toMatch(/in-interface=miksalink-sstp src-address=10\.200\.0\.1 protocol=tcp action=accept[^\n]*:api-ftp-allow/);
    // FTP n'est jamais ouvert à toutes les adresses par le script
    expect(script).not.toMatch(/\/ip service set ftp[^\n]*address=""/);
  });
});
