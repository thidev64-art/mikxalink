import { describe, it, expect, vi } from 'vitest';
import * as path from 'path';
import { FirebaseCloudStoragePortalAdapter } from '../services/storage/firebase-cloud-storage.adapter';
import { CaptivePortalStorageMigrationService } from '../services/storage/portal-storage-migration.service';

describe('Mission 05.16-D — Adaptateur Firebase Cloud Storage et Migration Dry-Run', () => {
  it('construit des chemins cloud privés et empêche strictement la traversée de répertoire', () => {
    const adapter = new FirebaseCloudStoragePortalAdapter({
      bucketName: 'tikwifi-8c838.firebasestorage.app',
      customStorage: {} as any,
    });

    expect(adapter.getBucketName()).toBe('tikwifi-8c838.firebasestorage.app');
    expect(
      adapter.getStorageLocationDescriptor('RTR-230a61aeaabe413b', 'v5-CPB-a1fc939c13144dc8')
    ).toBe(
      'gs://tikwifi-8c838.firebasestorage.app/captive-portals/RTR-230a61aeaabe413b/v5-CPB-a1fc939c13144dc8'
    );
  });

  it('rejette les chemins relatifs contenant des traversées (..) ou caractères invalides', async () => {
    const adapter = new FirebaseCloudStoragePortalAdapter({
      bucketName: 'tikwifi-test.appspot.com',
      customStorage: {} as any,
    });

    await expect(
      adapter.saveBackupFile('RTR-1', 1, 'CPB-1', '../evil.html', Buffer.from('test'), 'sha')
    ).rejects.toThrow('Traversée de répertoire interdite');

    await expect(
      adapter.saveBackupFile('RTR-1', 1, 'CPB-1', '/absolute/path.html', Buffer.from('test'), 'sha')
    ).rejects.toThrow('Chemin relatif de fichier de portail invalide');

    await expect(
      adapter.saveBackupFile('RTR-1', 1, 'CPB-1', 'sub\\path.html', Buffer.from('test'), 'sha')
    ).rejects.toThrow('Chemin relatif de fichier de portail invalide');
  });

  it('exécute un scan local et génère un rapport dry-run sans aucune altération', async () => {
    const localDir = path.resolve(__dirname, '../../storage/captive-portals');
    const mockDb = {
      collection: vi.fn().mockReturnValue({
        get: vi.fn().mockResolvedValue({
          size: 5,
          docs: [
            {
              id: 'CPB-a1fc939c13144dc8',
              data: () => ({
                version: 5,
                routerId: 'RTR-230a61aeaabe413b',
              }),
            },
          ],
        }),
      }),
    } as any;

    const migrationService = new CaptivePortalStorageMigrationService(
      localDir,
      undefined,
      mockDb
    );

    const plan = await migrationService.runDryRun();

    expect(plan.dryRun).toBe(true);
    expect(plan.status).toBe('dry_run_ready');
    expect(plan.totalRouters).toBeGreaterThanOrEqual(1);
    expect(plan.totalBackups).toBeGreaterThanOrEqual(1);
    expect(plan.totalFiles).toBeGreaterThanOrEqual(1);
    expect(plan.filesToTransfer.length).toBe(plan.totalFiles);

    // Vérifie que les fichiers trouvés ont bien une empreinte SHA-256 de 64 hex
    const firstFile = plan.filesToTransfer[0];
    expect(firstFile.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(firstFile.cloudDestination).toContain('captive-portals/RTR-230a61aeaabe413b');
  });
});
