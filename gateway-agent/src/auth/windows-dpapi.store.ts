import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ICredentialStore } from './credential-store.interface';
import { logger } from '../core/agent-logger';

const execFileAsync = promisify(execFile);

/**
 * Stockage des secrets sous Windows sécurisé par DPAPI (CurrentUser).
 * Le secret est chiffré par la clé maîtresse du compte utilisateur Windows connecté.
 * Même si le fichier est copié sur un autre compte ou PC, il ne peut pas être déchiffré.
 */
export class WindowsDpapiCredentialStore implements ICredentialStore {
  private readonly storageFilePath: string;

  constructor(customPath?: string) {
    if (customPath) {
      this.storageFilePath = customPath;
    } else {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      const dir = path.join(localAppData, 'TikWiFiAgent');
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      this.storageFilePath = path.join(dir, 'credentials.dpapi');
    }
  }

  async getSecret(key: string): Promise<string | null> {
    const data = await this.loadAll();
    return data[key] ?? null;
  }

  async setSecret(key: string, secret: string): Promise<void> {
    const data = await this.loadAll();
    data[key] = secret;
    await this.saveAll(data);
  }

  async deleteSecret(key: string): Promise<void> {
    const data = await this.loadAll();
    if (data[key]) {
      delete data[key];
      await this.saveAll(data);
    }
  }

  private async loadAll(): Promise<Record<string, string>> {
    if (!fs.existsSync(this.storageFilePath)) {
      return {};
    }

    try {
      const encryptedBase64 = fs.readFileSync(this.storageFilePath, 'utf-8').trim();
      if (!encryptedBase64) return {};

      const plainText = await this.dpapiUnprotect(encryptedBase64);
      return JSON.parse(plainText);
    } catch (err: any) {
      logger.error('Échec du déchiffrement du coffre DPAPI local', { error: err.message });
      throw new Error(`Impossible de déchiffrer le coffre de secrets local DPAPI: ${err.message}`);
    }
  }

  private async saveAll(data: Record<string, string>): Promise<void> {
    try {
      const jsonStr = JSON.stringify(data);
      const encryptedBase64 = await this.dpapiProtect(jsonStr);
      fs.writeFileSync(this.storageFilePath, encryptedBase64, 'utf-8');
    } catch (err: any) {
      logger.error('Échec du chiffrement du coffre DPAPI local', { error: err.message });
      throw new Error(`Impossible d'enregistrer le secret dans le coffre DPAPI: ${err.message}`);
    }
  }

  private async dpapiProtect(plainText: string): Promise<string> {
    if (process.platform !== 'win32') {
      throw new Error('DPAPI est disponible uniquement sous le système d\'exploitation Windows');
    }

    // Encoder en base64 le texte en clair pour éviter tout problème d'échappement en ligne de commande
    const plainBase64 = Buffer.from(plainText, 'utf-8').toString('base64');
    const psScript = `
      Add-Type -AssemblyName System.Security
      $plainBytes = [System.Convert]::FromBase64String('${plainBase64}')
      $encBytes = [System.Security.Cryptography.ProtectedData]::Protect($plainBytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
      [System.Convert]::ToBase64String($encBytes)
    `.trim();

    const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript]);
    return stdout.trim();
  }

  private async dpapiUnprotect(encryptedBase64: string): Promise<string> {
    if (process.platform !== 'win32') {
      throw new Error('DPAPI est disponible uniquement sous le système d\'exploitation Windows');
    }

    const psScript = `
      Add-Type -AssemblyName System.Security
      $encBytes = [System.Convert]::FromBase64String('${encryptedBase64.replace(/\r?\n/g, '')}')
      $plainBytes = [System.Security.Cryptography.ProtectedData]::Unprotect($encBytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
      [System.Text.Encoding]::UTF8.GetString($plainBytes)
    `.trim();

    const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript]);
    return stdout.trim();
  }
}

