import net from 'node:net';
import {
  MikrotikAuthenticationError,
  MikrotikTimeoutError,
  MikrotikUnreachableError,
} from './mikrotik.errors';
import { BadRequestError } from '../../errors/AppError';

export interface MikrotikFtpConfig {
  host: string;
  port?: number;
  username: string;
  password: string;
  timeoutMs?: number;
}

/**
 * Transport de téléchargement de fichiers MikroTik RouterOS basé sur le protocole FTP standard (RFC 959).
 *
 * Justification technique :
 * L'API binaire RouterOS v6 (/file/print) ne fournit pas l'attribut "contents" pour les fichiers > 4095 octets.
 * Le service FTP RouterOS (port 21) permet le transfert binaire en flux continu de fichiers de toute taille
 * (HTML, CSS, JS, images, polices) avec intégrité absolue et sans altération.
 */
export class MikrotikFtpTransport {
  static async downloadFile(
    config: MikrotikFtpConfig,
    remoteFilePath: string,
    maxSizeBytes: number = 20 * 1024 * 1024 // 20 Mo
  ): Promise<Buffer> {
    const host = config.host;
    const port = config.port || 21;
    const timeoutMs = config.timeoutMs || 10000;
    const username = config.username;
    const password = config.password;

    return new Promise<Buffer>((resolve, reject) => {
      let isSettled = false;
      let dataSocket: net.Socket | null = null;
      let ctrlSocket: net.Socket | null = null;
      const chunks: Buffer[] = [];
      let totalReceivedBytes = 0;
      let state:
        | 'INIT'
        | 'WAIT_GREETING'
        | 'SENT_USER'
        | 'SENT_PASS'
        | 'SENT_TYPE'
        | 'SENT_PASV'
        | 'SENT_RETR'
        | 'TRANSFER_DONE' = 'INIT';

      const cleanup = () => {
        if (dataSocket) {
          dataSocket.removeAllListeners();
          dataSocket.destroy();
          dataSocket = null;
        }
        if (ctrlSocket) {
          ctrlSocket.removeAllListeners();
          try {
            ctrlSocket.write('QUIT\r\n');
          } catch {
            // ignore
          }
          ctrlSocket.destroy();
          ctrlSocket = null;
        }
      };

      const fail = (err: Error) => {
        if (isSettled) return;
        isSettled = true;
        cleanup();
        reject(err);
      };

      const succeed = (buf: Buffer) => {
        if (isSettled) return;
        isSettled = true;
        cleanup();
        resolve(buf);
      };

      const timer = setTimeout(() => {
        fail(
          new MikrotikTimeoutError(
            `Délai d'attente FTP dépassé (${timeoutMs}ms) lors du transfert de "${remoteFilePath}" sur ${host}:${port}`
          )
        );
      }, timeoutMs);

      try {
        ctrlSocket = net.createConnection({ host, port }, () => {
          state = 'WAIT_GREETING';
        });

        ctrlSocket.setTimeout(timeoutMs);

        ctrlSocket.on('error', (err: any) => {
          clearTimeout(timer);
          const msg = String(err?.message || '');
          if (err?.code === 'ECONNREFUSED') {
            fail(
              new MikrotikUnreachableError(
                `Service FTP MikroTik désactivé ou injoignable sur ${host}:${port}`
              )
            );
          } else {
            fail(new MikrotikUnreachableError(`Erreur réseau FTP vers ${host}:${port} : ${msg}`));
          }
        });

        let lineBuffer = '';

        ctrlSocket.on('data', (buf: Buffer) => {
          lineBuffer += buf.toString('utf-8');
          const lines = lineBuffer.split('\r\n');
          lineBuffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.trim()) continue;
            const code = parseInt(line.substring(0, 3), 10);

            if (code >= 500 && code < 600) {
              clearTimeout(timer);
              if (code === 530) {
                return fail(
                  new MikrotikAuthenticationError(
                    `Authentification FTP refusée pour l'utilisateur "${username}" sur ${host}`
                  )
                );
              }
              if (code === 550) {
                return fail(
                  new BadRequestError(
                    `Fichier Hotspot introuvable sur le routeur MikroTik via FTP : "${remoteFilePath}"`
                  )
                );
              }
              return fail(new BadRequestError(`Erreur FTP MikroTik (${line.trim()})`));
            }

            if (code === 421) {
              clearTimeout(timer);
              return fail(
                new MikrotikUnreachableError(
                  `Service FTP MikroTik saturé ou indisponible : ${line.trim()}`
                )
              );
            }

            switch (state) {
              case 'WAIT_GREETING':
                if (code === 220) {
                  state = 'SENT_USER';
                  ctrlSocket?.write(`USER ${username}\r\n`);
                }
                break;

              case 'SENT_USER':
                if (code === 331) {
                  state = 'SENT_PASS';
                  ctrlSocket?.write(`PASS ${password}\r\n`);
                } else if (code === 230) {
                  state = 'SENT_TYPE';
                  ctrlSocket?.write('TYPE I\r\n');
                }
                break;

              case 'SENT_PASS':
                if (code === 230) {
                  state = 'SENT_TYPE';
                  ctrlSocket?.write('TYPE I\r\n');
                }
                break;

              case 'SENT_TYPE':
                if (code === 200) {
                  state = 'SENT_PASV';
                  ctrlSocket?.write('PASV\r\n');
                }
                break;

              case 'SENT_PASV':
                if (code === 227) {
                  // Format RFC: 227 Entering Passive Mode (h1,h2,h3,h4,p1,p2)
                  const match = line.match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/);
                  if (!match) {
                    clearTimeout(timer);
                    return fail(
                      new BadRequestError(
                        `Réponse passive FTP MikroTik invalide : "${line.trim()}"`
                      )
                    );
                  }

                  const dataPort = parseInt(match[5], 10) * 256 + parseInt(match[6], 10);
                  const pasvHost = `${match[1]}.${match[2]}.${match[3]}.${match[4]}`;
                  // Pour les réseaux NAT/privés, utiliser l'hôte de connexion si différent
                  const targetDataHost =
                    pasvHost === '127.0.0.1' || pasvHost === '0.0.0.0' ? host : pasvHost;

                  dataSocket = net.createConnection(
                    { host: targetDataHost, port: dataPort },
                    () => {
                      state = 'SENT_RETR';
                      ctrlSocket?.write(`RETR ${remoteFilePath}\r\n`);
                    }
                  );

                  dataSocket.setTimeout(timeoutMs);

                  dataSocket.on('data', (dataChunk: Buffer) => {
                    chunks.push(dataChunk);
                    totalReceivedBytes += dataChunk.length;
                    if (totalReceivedBytes > maxSizeBytes) {
                      clearTimeout(timer);
                      fail(
                        new BadRequestError(
                          `Le fichier "${remoteFilePath}" dépasse la taille maximale autorisée (${maxSizeBytes} octets)`
                        )
                      );
                    }
                  });

                  dataSocket.on('error', (err: any) => {
                    clearTimeout(timer);
                    fail(
                      new MikrotikUnreachableError(
                        `Erreur sur le canal de données FTP MikroTik (${host}:${dataPort}) : ${
                          err?.message || ''
                        }`
                      )
                    );
                  });

                  dataSocket.on('end', () => {
                    // Les données du fichier sont intégralement reçues
                  });
                }
                break;

              case 'SENT_RETR':
                if (code === 226 || code === 250) {
                  clearTimeout(timer);
                  state = 'TRANSFER_DONE';
                  const completeBuffer = Buffer.concat(chunks);
                  succeed(completeBuffer);
                }
                break;
            }
          }
        });
      } catch (err: any) {
        clearTimeout(timer);
        fail(err);
      }
    });
  }

  /**
   * Téléverse un fichier en mode binaire (TYPE I + PASV + STOR) vers le routeur MikroTik via FTP (RFC 959).
   * Crée automatiquement les dossiers parents manquants (MKD) avant le transfert.
   */
  static async uploadFile(
    config: MikrotikFtpConfig,
    remoteFilePath: string,
    contentBuffer: Buffer,
    maxSizeBytes: number = 20 * 1024 * 1024
  ): Promise<void> {
    if (!remoteFilePath || /[\r\n\0]/.test(remoteFilePath)) {
      throw new BadRequestError(`Chemin FTP invalide : "${remoteFilePath}"`);
    }
    if (contentBuffer.length > maxSizeBytes) {
      throw new BadRequestError(
        `Le fichier "${remoteFilePath}" (${contentBuffer.length} octets) dépasse la taille maximale autorisée (${maxSizeBytes} octets)`
      );
    }

    const host = config.host;
    const port = config.port || 21;
    const timeoutMs = config.timeoutMs || 15000;
    const username = config.username;
    const password = config.password;

    const segments = remoteFilePath.split('/').filter(Boolean);
    const parentDirsToEnsure: string[] = [];
    for (let i = 0; i < segments.length - 1; i++) {
      parentDirsToEnsure.push(segments.slice(0, i + 1).join('/'));
    }

    return new Promise<void>((resolve, reject) => {
      let isSettled = false;
      let dataSocket: net.Socket | null = null;
      let ctrlSocket: net.Socket | null = null;
      let dirIndex = 0;
      let state:
        | 'WAIT_GREETING'
        | 'SENT_USER'
        | 'SENT_PASS'
        | 'SENT_TYPE'
        | 'CREATING_DIRS'
        | 'SENT_PASV'
        | 'SENT_STOR'
        | 'DATA_SENT'
        | 'TRANSFER_DONE' = 'WAIT_GREETING';

      const cleanup = () => {
        if (dataSocket) {
          dataSocket.removeAllListeners();
          dataSocket.destroy();
          dataSocket = null;
        }
        if (ctrlSocket) {
          ctrlSocket.removeAllListeners();
          try {
            ctrlSocket.write('QUIT\r\n');
          } catch {
            // ignore
          }
          ctrlSocket.destroy();
          ctrlSocket = null;
        }
      };

      const fail = (err: Error) => {
        if (isSettled) return;
        isSettled = true;
        cleanup();
        reject(err);
      };

      const succeed = () => {
        if (isSettled) return;
        isSettled = true;
        cleanup();
        resolve();
      };

      const timer = setTimeout(() => {
        fail(
          new MikrotikTimeoutError(
            `Délai d'attente FTP dépassé (${timeoutMs}ms) lors de l'envoi de "${remoteFilePath}" sur ${host}:${port}`
          )
        );
      }, timeoutMs);

      const proceedToPasvOrNextDir = () => {
        if (dirIndex < parentDirsToEnsure.length) {
          state = 'CREATING_DIRS';
          const dirToMake = parentDirsToEnsure[dirIndex++];
          ctrlSocket?.write(`MKD ${dirToMake}\r\n`);
        } else {
          state = 'SENT_PASV';
          ctrlSocket?.write('PASV\r\n');
        }
      };

      try {
        ctrlSocket = net.createConnection({ host, port }, () => {
          state = 'WAIT_GREETING';
        });
        ctrlSocket.setTimeout(timeoutMs);

        ctrlSocket.on('error', (err: any) => {
          clearTimeout(timer);
          const msg = String(err?.message || '');
          if (err?.code === 'ECONNREFUSED') {
            fail(
              new MikrotikUnreachableError(
                `Service FTP MikroTik désactivé ou injoignable sur ${host}:${port}`
              )
            );
          } else {
            fail(new MikrotikUnreachableError(`Erreur réseau FTP vers ${host}:${port} : ${msg}`));
          }
        });

        let lineBuffer = '';

        ctrlSocket.on('data', (buf: Buffer) => {
          lineBuffer += buf.toString('utf-8');
          const lines = lineBuffer.split('\r\n');
          lineBuffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.trim()) continue;
            const code = parseInt(line.substring(0, 3), 10);

            if (code === 421) {
              clearTimeout(timer);
              return fail(
                new MikrotikUnreachableError(
                  `Service FTP MikroTik saturé ou indisponible : ${line.trim()}`
                )
              );
            }

            if (code >= 500 && code < 600) {
              // MKD renvoie souvent 550 ou 521 si le dossier existe déjà sur RouterOS : on poursuit
              if (state === 'CREATING_DIRS' && (code === 550 || code === 521)) {
                proceedToPasvOrNextDir();
                continue;
              }
              clearTimeout(timer);
              if (code === 530) {
                return fail(
                  new MikrotikAuthenticationError(
                    `Authentification FTP refusée pour l'utilisateur "${username}" sur ${host}`
                  )
                );
              }
              return fail(
                new BadRequestError(`Erreur FTP MikroTik lors de l'envoi de "${remoteFilePath}" (${line.trim()})`)
              );
            }

            if (code >= 400 && code < 500) {
              clearTimeout(timer);
              return fail(
                new MikrotikUnreachableError(`Échec temporaire FTP MikroTik (${line.trim()})`)
              );
            }

            switch (state) {
              case 'WAIT_GREETING':
                if (code === 220) {
                  state = 'SENT_USER';
                  ctrlSocket?.write(`USER ${username}\r\n`);
                }
                break;

              case 'SENT_USER':
                if (code === 331) {
                  state = 'SENT_PASS';
                  ctrlSocket?.write(`PASS ${password}\r\n`);
                } else if (code === 230) {
                  state = 'SENT_TYPE';
                  ctrlSocket?.write('TYPE I\r\n');
                }
                break;

              case 'SENT_PASS':
                if (code === 230) {
                  state = 'SENT_TYPE';
                  ctrlSocket?.write('TYPE I\r\n');
                }
                break;

              case 'SENT_TYPE':
                if (code === 200) {
                  proceedToPasvOrNextDir();
                }
                break;

              case 'CREATING_DIRS':
                if (code === 257 || code === 250 || code === 200) {
                  proceedToPasvOrNextDir();
                }
                break;

              case 'SENT_PASV':
                if (code === 227) {
                  const match = line.match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/);
                  if (!match) {
                    clearTimeout(timer);
                    return fail(
                      new BadRequestError(`Réponse passive FTP MikroTik invalide : "${line.trim()}"`)
                    );
                  }

                  const dataPort = parseInt(match[5], 10) * 256 + parseInt(match[6], 10);
                  const pasvHost = `${match[1]}.${match[2]}.${match[3]}.${match[4]}`;
                  const targetDataHost =
                    pasvHost === '127.0.0.1' || pasvHost === '0.0.0.0' ? host : pasvHost;

                  dataSocket = net.createConnection({ host: targetDataHost, port: dataPort }, () => {
                    state = 'SENT_STOR';
                    ctrlSocket?.write(`STOR ${remoteFilePath}\r\n`);
                  });

                  dataSocket.setTimeout(timeoutMs);

                  dataSocket.on('error', (err: any) => {
                    clearTimeout(timer);
                    fail(
                      new MikrotikUnreachableError(
                        `Erreur sur le canal de données FTP MikroTik (${host}:${dataPort}) : ${err?.message || ''}`
                      )
                    );
                  });
                }
                break;

              case 'SENT_STOR':
                if (code === 150 || code === 125) {
                  state = 'DATA_SENT';
                  if (dataSocket && !dataSocket.destroyed) {
                    dataSocket.end(contentBuffer);
                  }
                } else if (code === 226 || code === 250) {
                  clearTimeout(timer);
                  state = 'TRANSFER_DONE';
                  succeed();
                }
                break;

              case 'DATA_SENT':
                if (code === 226 || code === 250) {
                  clearTimeout(timer);
                  state = 'TRANSFER_DONE';
                  succeed();
                }
                break;
            }
          }
        });
      } catch (err: any) {
        clearTimeout(timer);
        fail(err);
      }
    });
  }
}

