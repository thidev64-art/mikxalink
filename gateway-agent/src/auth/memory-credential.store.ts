import { ICredentialStore } from './credential-store.interface';

export class MemoryCredentialStore implements ICredentialStore {
  private readonly store = new Map<string, string>();

  constructor(initialCredentials?: Record<string, string>) {
    if (initialCredentials) {
      for (const [key, value] of Object.entries(initialCredentials)) {
        this.store.set(key, value);
      }
    }
  }

  async getSecret(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async setSecret(key: string, secret: string): Promise<void> {
    this.store.set(key, secret);
  }

  async deleteSecret(key: string): Promise<void> {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

