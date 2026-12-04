import { describe, it, expect, afterEach, vi } from 'vitest';
import net from 'node:net';
import {
  NodeNetRouterOSTransport,
  RouterOSProtocolCodec,
  RouterOSBinaryClientAdapter,
  DelegatingMikrotikClientFactory,
  InMemoryMikrotikClientFactory,
  MikrotikAuthenticationError,
  MikrotikUnreachableError,
  MikrotikTimeoutError,
} from '../network/mikrotik';
import { getDefaultMikrotikFactory } from '../routes/router.routes';

/**
 * Utilitaires pour simuler un serveur MikroTik RouterOS physique sur socket TCP locale.
 */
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

describe('MISSION 05.12-B — Transport TCP Réel RouterOS et Première Connexion Physique', () => {
  let server: net.Server | null = null;
  let serverPort: number;
  const activeSockets = new Set<net.Socket>();

  const createMockServer = (handler: (socket: net.Socket) => void): net.Server => {
    const s = net.createServer((socket) => {
      activeSockets.add(socket);
      socket.on('close', () => activeSockets.delete(socket));
      handler(socket);
    });
    return s;
  };

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const sock of activeSockets) {
      sock.destroy();
    }
    activeSockets.clear();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  // =========================================================================
  // 1. CONNEXION TCP RÉUSSIE ET AUTHENTIFICATION ROUTEROS POST-6.43 (v6 / v7)
  // =========================================================================
  it('1. Établit une connexion TCP réelle, s\'authentifie en post-6.43 et récupère les informations matérielles (/system/identity et /system/resource)', async () => {
    server = createMockServer((socket) => {
      let commandStep = 0;

      socket.on('data', () => {
        commandStep++;

        if (commandStep === 1) {
          // Étape 1 : Réponse à /login avec succès (!done direct post-6.43)
          socket.write(encodeSentence(['!done']));
        } else if (commandStep === 2) {
          // Étape 2 : Réponse à /system/identity/print
          socket.write(encodeSentence(['!re', '=name=MikroTik-Akpakpa-RB951']));
          socket.write(encodeSentence(['!done']));
        } else if (commandStep === 3) {
          // Étape 3 : Réponse à /system/resource/print avec les vraies données matérielles
          socket.write(
            encodeSentence([
              '!re',
              '=uptime=1d04:22:15',
              '=version=6.49.6 (stable)',
              '=free-memory=52428800',
              '=total-memory=67108864',
              '=cpu=MIPS 24KEc V7.4',
              '=cpu-count=1',
              '=cpu-frequency=600',
              '=cpu-load=4',
              '=free-hdd-space=118226944',
              '=total-hdd-space=134217728',
              '=architecture-name=mipsbe',
              '=board-name=RB951Ui-2HnD',
              '=platform=MikroTik',
            ])
          );
          socket.write(encodeSentence(['!done']));
        }
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    serverPort = (server.address() as net.AddressInfo).port;

    const transport = new NodeNetRouterOSTransport(3000);
    const adapter = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-PHYSICAL-01',
        host: '127.0.0.1',
        port: serverPort,
        username: 'admin',
        password: 'TikWiFiSecretPassword123!',
        expectedRosVersion: 'v6',
        timeoutMs: 3000,
      },
      transport
    );

    const result = await adapter.testConnection();

    expect(result.connected).toBe(true);
    expect(result.identity).toBe('MikroTik-Akpakpa-RB951');
    expect(result.rosMajorVersion).toBe('v6');
    expect(result.rawVersion).toBe('6.49.6 (stable)');
    expect(result.model).toBe('RB951Ui-2HnD');
    expect(result.uptimeSeconds).toBe(86400 + 4 * 3600 + 22 * 60 + 15);
    expect(result.cpuLoad).toBe(4);
    expect(result.architecture).toBe('mipsbe');
    expect(result.totalMemoryBytes).toBe(67108864);
    expect(result.freeMemoryBytes).toBe(52428800);
    expect(result.freeHddSpaceBytes).toBe(118226944);
    expect(result.latencyMs).toBeGreaterThanOrEqual(1);
    expect(result.testedAt).toBeInstanceOf(Date);
  });

  // =========================================================================
  // 2. AUTHENTIFICATION REFUSÉE (!trap)
  // =========================================================================
  it('2. Détecte le refus d\'authentification par le routeur (!trap) et lève MikrotikAuthenticationError sans afficher ONLINE', async () => {
    server = createMockServer((socket) => {
      socket.on('data', () => {
        // RouterOS renvoie !trap pour mauvais mot de passe
        socket.write(
          encodeSentence(['!trap', '=message=invalid user name or password (6)', '=category=1'])
        );
        socket.write(encodeSentence(['!done']));
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    serverPort = (server.address() as net.AddressInfo).port;

    const transport = new NodeNetRouterOSTransport(2000);
    const adapter = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-BAD-AUTH',
        host: '127.0.0.1',
        port: serverPort,
        username: 'admin',
        password: 'WrongPassword!',
        expectedRosVersion: 'v6',
      },
      transport
    );

    await expect(adapter.testConnection()).rejects.toThrow(MikrotikAuthenticationError);
  });

  // =========================================================================
  // 3. PORT FERMÉ (ECONNREFUSED / SERVICE API DÉSACTIVÉ)
  // =========================================================================
  it('3. Lève MikrotikUnreachableError explicite lorsque le port API est fermé ou le service désactivé (ECONNREFUSED)', async () => {
    const closedPort = 59876;
    const transport = new NodeNetRouterOSTransport(2000);
    const adapter = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-PORT-CLOSED',
        host: '127.0.0.1',
        port: closedPort,
        username: 'admin',
        password: 'pwd',
        expectedRosVersion: 'v6',
      },
      transport
    );

    await expect(adapter.testConnection()).rejects.toThrow(MikrotikUnreachableError);
    await expect(adapter.testConnection()).rejects.toThrow(/Port API 59876 fermé/i);
  });

  // =========================================================================
  // 4. TIMEOUT DE CONNEXION TCP (HÔTE INACCESSIBLE / IP FICTIVE)
  // =========================================================================
  it('4. Détecte le dépassement de délai d\'attente (timeout) et lève MikrotikTimeoutError', async () => {
    // Serveur qui accepte la connexion mais ne répond jamais (black hole)
    server = createMockServer(() => {
      // Pas de réponse du tout
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    serverPort = (server.address() as net.AddressInfo).port;

    const transport = new NodeNetRouterOSTransport(300); // 300ms de timeout pour le test
    const adapter = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-TIMEOUT',
        host: '127.0.0.1',
        port: serverPort,
        username: 'admin',
        password: 'pwd',
        expectedRosVersion: 'v6',
        timeoutMs: 300,
      },
      transport
    );

    await expect(adapter.testConnection()).rejects.toThrow(MikrotikTimeoutError);
  });

  // =========================================================================
  // 5. FRAGMENTATION TCP ET GESTION DES CHUNKS MULTIPLES
  // =========================================================================
  it('5. Décode fidèlement une réponse RouterOS fragmentée en plusieurs petits paquets TCP', async () => {
    server = createMockServer((socket) => {
      let step = 0;
      socket.on('data', () => {
        step++;
        if (step === 1) {
          socket.write(encodeSentence(['!done']));
        } else if (step === 2) {
          // Découpage artificiel octet par octet pour tester le streaming binaire
          const fullResponse = Buffer.concat([
            encodeSentence(['!re', '=name=RB951-Streaming-Chunked']),
            encodeSentence(['!done']),
          ]);

          // Envoyer par morceaux de 3 octets
          for (let i = 0; i < fullResponse.length; i += 3) {
            socket.write(fullResponse.subarray(i, i + 3));
          }
        } else if (step === 3) {
          socket.write(
            encodeSentence([
              '!re',
              '=version=6.49.6 (stable)',
              '=board-name=RB951Ui-2HnD',
              '=uptime=3h20m',
            ])
          );
          socket.write(encodeSentence(['!done']));
        }
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    serverPort = (server.address() as net.AddressInfo).port;

    const transport = new NodeNetRouterOSTransport(3000);
    const adapter = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-CHUNKED',
        host: '127.0.0.1',
        port: serverPort,
        username: 'admin',
        password: 'pwd',
        expectedRosVersion: 'v6',
      },
      transport
    );

    const result = await adapter.testConnection();
    expect(result.connected).toBe(true);
    expect(result.identity).toBe('RB951-Streaming-Chunked');
    expect(result.rawVersion).toBe('6.49.6 (stable)');
    expect(result.model).toBe('RB951Ui-2HnD');
  });

  // =========================================================================
  // 6. RÉTROCOMPATIBILITÉ CHALLENGE MD5 PRE-6.43
  // =========================================================================
  it('6. Réalise avec succès l\'authentification par challenge MD5 pour les routeurs RouterOS legacy (< 6.43)', async () => {
    const testChallenge = '1234567890abcdef1234567890abcdef';

    server = createMockServer((socket) => {
      let step = 0;
      socket.on('data', (chunk) => {
        step++;
        if (step === 1) {
          // Premier /login : renvoie le challenge MD5 dans =ret=
          socket.write(encodeSentence(['!done', `=ret=${testChallenge}`]));
        } else if (step === 2) {
          // Deuxième /login avec réponse MD5
          const str = chunk.toString('utf8');
          expect(str).toContain('=response=00');
          socket.write(encodeSentence(['!done']));
        } else if (step === 3) {
          socket.write(encodeSentence(['!re', '=name=Legacy-RB-v6']));
          socket.write(encodeSentence(['!done']));
        } else if (step === 4) {
          socket.write(
            encodeSentence([
              '!re',
              '=version=6.42.12 (long-term)',
              '=board-name=RB951Ui-2HnD',
              '=uptime=5m',
            ])
          );
          socket.write(encodeSentence(['!done']));
        }
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    serverPort = (server.address() as net.AddressInfo).port;

    const transport = new NodeNetRouterOSTransport(3000);
    const adapter = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-LEGACY',
        host: '127.0.0.1',
        port: serverPort,
        username: 'admin',
        password: 'legacyPassword',
        expectedRosVersion: 'v6',
      },
      transport
    );

    const result = await adapter.testConnection();
    expect(result.connected).toBe(true);
    expect(result.identity).toBe('Legacy-RB-v6');
    expect(result.rawVersion).toBe('6.42.12 (long-term)');
  });

  // =========================================================================
  // 7. FERMETURE PROPRE DE SOCKET
  // =========================================================================
  it('7. Ferme proprement la socket TCP après la session de test (libération des ressources)', async () => {
    let socketClosedOnServer = false;

    server = createMockServer((socket) => {
      let step = 0;
      socket.on('data', () => {
        step++;
        if (step === 1) socket.write(encodeSentence(['!done']));
        else if (step === 2) {
          socket.write(encodeSentence(['!re', '=name=RB-CloseTest']));
          socket.write(encodeSentence(['!done']));
        } else if (step === 3) {
          socket.write(
            encodeSentence(['!re', '=version=6.49.6 (stable)', '=board-name=RB951Ui-2HnD', '=uptime=1h'])
          );
          socket.write(encodeSentence(['!done']));
        }
      });

      socket.on('close', () => {
        socketClosedOnServer = true;
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    serverPort = (server.address() as net.AddressInfo).port;

    const transport = new NodeNetRouterOSTransport(2000);
    const adapter = new RouterOSBinaryClientAdapter(
      {
        routerId: 'RTR-CLOSE',
        host: '127.0.0.1',
        port: serverPort,
        username: 'admin',
        password: 'pwd',
        expectedRosVersion: 'v6',
      },
      transport
    );

    await adapter.testConnection();

    // Attendre un court instant pour observer l'événement 'close' côté serveur
    await new Promise((r) => setTimeout(r, 50));
    expect(socketClosedOnServer).toBe(true);
  });

  // =========================================================================
  // 8. ABSENCE DE FALLBACK SIMULATEUR EN PRODUCTION
  // =========================================================================
  it('8. Vérifie que la factory par défaut est DelegatingMikrotikClientFactory et refuse le fallback silencieux', () => {
    delete process.env.USE_MIKROTIK_SIMULATOR;

    const factory = getDefaultMikrotikFactory();
    expect(factory).toBeInstanceOf(DelegatingMikrotikClientFactory);

    // Sans allowDirectTcp explicite, la connexion TCP directe est refusée
    expect(() =>
      factory.createClient({
        routerId: 'RTR-NO-FALLBACK',
        host: '192.168.88.1',
        port: 8728,
        username: 'admin',
        password: 'pwd',
        expectedRosVersion: 'v6',
      })
    ).toThrow();

    // Avec autorisation TCP directe explicite, instancie un adaptateur raccordé à NodeNetRouterOSTransport
    const client = factory.createClient({
      routerId: 'RTR-NO-FALLBACK',
      host: '192.168.88.1',
      port: 8728,
      username: 'admin',
      password: 'pwd',
      expectedRosVersion: 'v6',
      connectionMode: 'direct',
      allowDirectTcp: true,
    });

    expect(client).toBeInstanceOf(RouterOSBinaryClientAdapter);

    // L'activation explicite du simulateur ne fonctionne que si configurée
    process.env.USE_MIKROTIK_SIMULATOR = 'true';
    const simFactory = getDefaultMikrotikFactory();
    expect(simFactory).toBeInstanceOf(InMemoryMikrotikClientFactory);
    delete process.env.USE_MIKROTIK_SIMULATOR;
  });

  // =========================================================================
  // 9. GARDE-FOU CONCURRENCE PAR INSTANCE SUR NodeNetRouterOSTransport
  // =========================================================================
  it('9. Rejette les appels concurrents à connectAndAuthenticate() sur une même instance sans écraser le handshake en cours', async () => {
    let connectionCount = 0;

    server = createMockServer((socket) => {
      connectionCount++;
      socket.on('data', () => {
        setTimeout(() => {
          if (!socket.destroyed) {
            socket.write(encodeSentence(['!done']));
          }
        }, 40);
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    serverPort = (server.address() as net.AddressInfo).port;

    const transport = new NodeNetRouterOSTransport(2000);
    const config = {
      routerId: 'RTR-CONC-AUTH',
      host: '127.0.0.1',
      port: serverPort,
      username: 'admin',
      password: 'pwd',
      expectedRosVersion: 'v6' as const,
    };

    const first = transport.connectAndAuthenticate(config);
    const second = transport.connectAndAuthenticate(config);

    await expect(second).rejects.toThrow(MikrotikUnreachableError);
    await expect(first).resolves.toBeUndefined();
    expect(connectionCount).toBe(1);

    await transport.close();
  });

  it('10. Rejette les commandes concurrentes sur la même instance mais autorise les appels séquentiels', async () => {
    server = createMockServer((socket) => {
      let step = 0;
      socket.on('data', () => {
        step++;
        if (step === 1) {
          socket.write(encodeSentence(['!done']));
        } else if (step === 2) {
          setTimeout(() => {
            if (!socket.destroyed) {
              socket.write(encodeSentence(['!re', '=name=THIBDEV']));
              socket.write(encodeSentence(['!done']));
            }
          }, 40);
        } else if (step === 3) {
          socket.write(encodeSentence(['!re', '=version=6.49.6 (stable)']));
          socket.write(encodeSentence(['!done']));
        }
      });
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    serverPort = (server.address() as net.AddressInfo).port;

    const transport = new NodeNetRouterOSTransport(2000);
    await transport.connectAndAuthenticate({
      routerId: 'RTR-CONC-CMD',
      host: '127.0.0.1',
      port: serverPort,
      username: 'admin',
      password: 'pwd',
      expectedRosVersion: 'v6',
    });

    const firstCmd = transport.executeCommand('/system/identity/print');
    const overlappingCmd = transport.executeCommand('/system/resource/print');

    await expect(overlappingCmd).rejects.toThrow(MikrotikUnreachableError);
    const identityRes = await firstCmd;
    expect(identityRes[0].attributes['name']).toBe('THIBDEV');

    const sequentialCmd = await transport.executeCommand('/system/resource/print');
    expect(sequentialCmd[0].attributes['version']).toBe('6.49.6 (stable)');

    await transport.close();
  });
});
