import { describe, it, expect } from 'vitest';
import { CaptivePortalPublishService } from '../services/captive-portal-publish.service';
import { InMemoryHotspotPortalPublicationRepository } from '../repositories/firestore/captive-portal-publication.repository';

function makePub(overrides: Record<string, unknown>) {
  return {
    routerId: 'RTR-1', routerName: 'THIBDEV-2', routerIdentity: null, rosVersion: 'v6', hotspotDirectory: 'hotspot',
    serverProfileName: 'hsprof1', operation: 'restore', status: 'in_progress', sourceDraftId: null, sourceBackupId: null,
    preOperationBackupId: null, preOperationBackupVersion: null, packageHash: 'h', filesPlannedCount: 1,
    filesUploadedCount: 0, filesVerifiedCount: 0, filesRemovedOnRollbackCount: 0, totalBytesTransferred: 0,
    files: [], warnings: [], errorMessage: null, rollbackStatus: 'not_needed', rollbackMessage: null,
    actorId: 'a', actorRole: 'admin', notes: null, startedAt: new Date(), completedAt: null,
    ...overrides,
  } as any;
}

describe('Opérations de portail interrompues', () => {
  it("clôt une restauration restée « en cours » après un redémarrage, sans toucher à une opération récente", async () => {
    const pubs = new InMemoryHotspotPortalPublicationRepository();
    const old = await pubs.create(makePub({ startedAt: new Date(Date.now() - 60 * 60 * 1000) }));
    const recent = await pubs.create(makePub({ operation: 'publish', startedAt: new Date(Date.now() - 60 * 1000) }));
    const router = { id: 'RTR-1', name: 'THIBDEV-2', zoneIds: [] } as any;
    const service = new CaptivePortalPublishService(
      { findById: async () => router } as any,
      {} as any,
      { findByRouterId: async () => null } as any,
      pubs,
      { createLog: async (l: any) => l } as any,
      {} as any,
      {} as any
    );
    const summary = await service.getPublicationStatusAndHistory('RTR-1', { actorId: 'a', actorRole: 'admin' });
    const after = await pubs.findById(old.id);
    expect(after?.status).toBe('failed');
    expect(after?.errorMessage).toMatch(/restauration a été interrompue/);
    expect((await pubs.findById(recent.id))?.status).toBe('in_progress');
    // L'opération récente est peut-être vraiment en cours : on reste prudent
    expect(summary.effectiveState).toBe('publishing');

    await pubs.update(recent.id, { status: 'succeeded', completedAt: new Date() });
    const later = await service.getPublicationStatusAndHistory('RTR-1', { actorId: 'a', actorRole: 'admin' });
    expect(later.effectiveState).not.toBe('publishing');
  });
});
