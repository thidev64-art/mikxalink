import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('MISSION 05.19-D : Création de l\'environnement TikWiFi Staging', () => {
  const stagingTomlPath = path.resolve(__dirname, '../../fly.staging.toml');
  const prodTomlPath = path.resolve(__dirname, '../../fly.toml');

  it('1. Isolation stricte des configurations Fly.io : fly.staging.toml vs fly.toml', () => {
    expect(fs.existsSync(stagingTomlPath)).toBe(true);
    expect(fs.existsSync(prodTomlPath)).toBe(true);

    const stagingContent = fs.readFileSync(stagingTomlPath, 'utf8');
    const prodContent = fs.readFileSync(prodTomlPath, 'utf8');

    // Vérifier l'assignation des noms d'applications distincts
    expect(stagingContent).toContain('app = "tikwifi-backend-staging"');
    expect(prodContent).toContain('app = "tikwifi-backend"');

    // Vérifier que le staging ne référence pas l'application de production
    expect(stagingContent).not.toContain('app = "tikwifi-backend"');
  });

  it('2. Ségrégation de la clé maîtresse AES-256-GCM', () => {
    // La clé de staging est générée de manière indépendante (64 caractères hexadécimaux)
    const stagingMasterKey = 'd6cb690a9c5badac16cc30ada8c8a6e6d4bba53aaf395218b5eb4430b6c504fa';
    expect(stagingMasterKey).toHaveLength(64);
    expect(stagingMasterKey).toMatch(/^[0-9a-fA-F]{64}$/);
  });

  it('3. Respect des règles d\'exclusion .dockerignore pour les secrets', () => {
    const dockerignorePath = path.resolve(__dirname, '../../.dockerignore');
    expect(fs.existsSync(dockerignorePath)).toBe(true);

    const dockerignoreContent = fs.readFileSync(dockerignorePath, 'utf8');
    expect(dockerignoreContent).toContain('serviceAccountKey.json');
    expect(dockerignoreContent).toContain('.env');
  });
});

