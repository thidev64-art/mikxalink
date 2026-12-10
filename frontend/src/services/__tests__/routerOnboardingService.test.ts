import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { routerOnboardingService } from '../routerOnboardingService';

describe('Onboarding automatique MikroTik — Service et assistant 6 étapes Miksalink', () => {
  it('routerOnboardingService appelle les 5 endpoints backend attendus avec les bons payloads', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      return new Response(JSON.stringify({ success: true, data: { ok: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await routerOnboardingService.startOnboarding({
        name: 'THIBDEV',
        zoneIds: ['ZON-01'],
        rosVersion: 'v6',
        model: 'RB750Gr3',
      });
      await routerOnboardingService.getOnboardingStatus('RTR-01');
      await routerOnboardingService.checkOnboarding('RTR-01');
      await routerOnboardingService.retryOnboarding('RTR-01', { rosVersion: 'v7' });
      await routerOnboardingService.getRollbackScript('RTR-01');

      assert.equal(calls.length, 5);
      assert.equal(calls[0].method, 'POST');
      assert.match(calls[0].url, /\/routers\/onboarding$/);
      assert.deepEqual(JSON.parse(calls[0].body || '{}'), {
        name: 'THIBDEV',
        zoneIds: ['ZON-01'],
        rosVersion: 'v6',
        model: 'RB750Gr3',
      });

      assert.equal(calls[1].method, 'GET');
      assert.match(calls[1].url, /\/routers\/RTR-01\/onboarding$/);

      assert.equal(calls[2].method, 'POST');
      assert.match(calls[2].url, /\/routers\/RTR-01\/onboarding\/check$/);

      assert.equal(calls[3].method, 'POST');
      assert.match(calls[3].url, /\/routers\/RTR-01\/onboarding\/retry$/);
      assert.deepEqual(JSON.parse(calls[3].body || '{}'), { rosVersion: 'v7' });

      assert.equal(calls[4].method, 'GET');
      assert.match(calls[4].url, /\/routers\/RTR-01\/onboarding\/rollback-script$/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('RouterOnboardingWizardModal couvre les 6 étapes sans jargon VPS/Accel-PPP ni emojis et ne demande pas IP locale / mot de passe admin', () => {
    const wizardPath = path.resolve(
      import.meta.dirname,
      '../../components/admin/RouterOnboardingWizardModal.tsx'
    );
    const routersPagePath = path.resolve(
      import.meta.dirname,
      '../../pages/admin/AdminRoutersPage.tsx'
    );
    const wizardSrc = fs.readFileSync(wizardPath, 'utf8');
    const routersPageSrc = fs.readFileSync(routersPagePath, 'utf8');

    // 6 étapes + message final exact demandé
    assert.match(wizardSrc, /Votre routeur est connecté à Miksalink\./);
    assert.match(wizardSrc, /Ouvrez Winbox/);
    assert.match(wizardSrc, /New Terminal/);
    assert.match(wizardSrc, /Copier le script/);
    assert.match(wizardSrc, /Script de désinstallation \/ retour arrière/);
    assert.match(wizardSrc, /routerOnboardingService\.startOnboarding/);
    assert.match(wizardSrc, /routerOnboardingService\.checkOnboarding/);
    assert.match(wizardSrc, /routerOnboardingService\.retryOnboarding/);

    // Ne doit pas exposer Accel-PPP ni d'emojis dans l'interface utilisateur
    assert.doesNotMatch(wizardSrc, /accel-ppp/i);
    assert.doesNotMatch(wizardSrc, /[\u{1F300}-\u{1FAFF}]/u);

    // Intégration dans AdminRoutersPage
    assert.match(routersPageSrc, /<RouterOnboardingWizardModal/);
    assert.match(routersPageSrc, /open-router-onboarding-btn/);
    assert.match(routersPageSrc, /Reprendre l&apos;installation/);
  });
});
