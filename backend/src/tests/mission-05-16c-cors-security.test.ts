import { describe, it, expect } from 'vitest';
import { isOriginAllowed } from '../middlewares/security';

describe('Mission 05.16-C — Sécurité CORS & Filtrage strict des origines', () => {
  const customConfig = {
    allowedOrigins: [
      'https://frontend-47k68jiyt-thidev64-4136.vercel.app',
      'https://custom-production.tikwifi.com',
    ],
    publicAppUrl: 'https://frontend-47k68jiyt-thidev64-4136.vercel.app',
  };

  it('autorise les requêtes sans en-tête Origin (outils serveur, curl, healthcheck)', () => {
    expect(isOriginAllowed(undefined)).toBe(true);
    expect(isOriginAllowed('')).toBe(true);
  });

  it('autorise les origines explicitement configurées dans CORS_ORIGIN', () => {
    expect(
      isOriginAllowed('https://frontend-47k68jiyt-thidev64-4136.vercel.app', {
        ...customConfig,
        nodeEnv: 'production',
      })
    ).toBe(true);

    expect(
      isOriginAllowed('https://custom-production.tikwifi.com', {
        ...customConfig,
        nodeEnv: 'production',
      })
    ).toBe(true);
  });

  it('autorise localhost en environnement development et test', () => {
    expect(
      isOriginAllowed('http://localhost:3000', {
        nodeEnv: 'development',
        allowedOrigins: [],
      })
    ).toBe(true);

    expect(
      isOriginAllowed('http://127.0.0.1:5173', {
        nodeEnv: 'test',
        allowedOrigins: [],
      })
    ).toBe(true);
  });

  it('refuse localhost en environnement de production pure', () => {
    expect(
      isOriginAllowed('http://localhost:3000', {
        nodeEnv: 'production',
        allowedOrigins: ['https://custom-production.tikwifi.com'],
      })
    ).toBe(false);
  });

  it('refuse formellement les sous-domaines tiers sur vercel.app (suppression du wildcard global)', () => {
    // Un attaquant déployant son propre site sur Vercel
    expect(
      isOriginAllowed('https://malicious-app.vercel.app', {
        ...customConfig,
        nodeEnv: 'production',
      })
    ).toBe(false);

    expect(
      isOriginAllowed('https://random-user-frontend.vercel.app', {
        ...customConfig,
        nodeEnv: 'development',
      })
    ).toBe(false);

    expect(
      isOriginAllowed('https://tikwifi-fake.vercel.app', {
        ...customConfig,
        nodeEnv: 'production',
      })
    ).toBe(false);
  });

  it('autorise uniquement les sous-domaines légitimes du projet TikWiFi en mode preview', () => {
    // Préview officielle TikWiFi autorisée par défaut
    expect(
      isOriginAllowed('https://frontend-47k68jiyt-thidev64-4136.vercel.app', {
        nodeEnv: 'production',
        allowTikWiFiPreview: true,
      })
    ).toBe(true);

    expect(
      isOriginAllowed('https://frontend-abc123xyz-thidev64-4136.vercel.app', {
        nodeEnv: 'development',
        allowTikWiFiPreview: true,
      })
    ).toBe(true);

    // Projet ou compte différent : formellement refusé
    expect(
      isOriginAllowed('https://frontend-abc123xyz-otheruser-9999.vercel.app', {
        nodeEnv: 'development',
        allowTikWiFiPreview: true,
      })
    ).toBe(false);

    // En production stricte avec désactivation des previews (allowTikWiFiPreview: false)
    expect(
      isOriginAllowed('https://frontend-47k68jiyt-thidev64-4136.vercel.app', {
        nodeEnv: 'production',
        allowTikWiFiPreview: false,
        allowedOrigins: ['https://custom-production.tikwifi.com'],
      })
    ).toBe(false);
  });

  it('refuse toute origine externe non approuvée', () => {
    expect(
      isOriginAllowed('https://google.com', {
        ...customConfig,
        nodeEnv: 'production',
      })
    ).toBe(false);

    expect(
      isOriginAllowed('https://hacker.ru', {
        ...customConfig,
        nodeEnv: 'production',
      })
    ).toBe(false);
  });
});
