import { initializeFirebase } from '../config/firebase';
import { FirestoreRouterRepository } from '../repositories/firestore';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { NodeNetRouterOSTransport } from '../network/mikrotik/node-net-routeros.transport';
import { RouterOSBinaryClientAdapter } from '../network/mikrotik/routeros-binary.adapter';

async function checkRouterLoginHtml() {
  initializeFirebase();
  const routerRepo = new FirestoreRouterRepository();
  const router = await routerRepo.findById('RTR-230a61aeaabe413b');
  const creds = RouterCryptoUtil.decryptCredentials(router!.credentialsEncrypted);

  const transport = new NodeNetRouterOSTransport(8000);
  const client = new RouterOSBinaryClientAdapter(
    {
      routerId: router!.id,
      host: router!.ipAddress,
      port: router!.apiPort,
      username: creds.username,
      password: creds.password,
      expectedRosVersion: router!.rosVersion,
      timeoutMs: 8000,
    },
    transport
  );

  console.log('--- LECTURE DU FICHIER login.html SUR LE MIKROTIK PHYSIQUE ---');
  try {
    const file = await client.readHotspotFile('login.html', { hotspotDirectory: 'hotspot' });
    console.log(`Taille : ${file.sizeBytes} octets`);
    console.log(`SHA256 : ${file.sha256}`);
    const content = file.contentBuffer.toString('utf8');
    console.log('\n--- EXTRAIT DU CONTENU login.html ---');
    console.log(content.slice(0, 1000));
    console.log('...\n[Dernières lignes]');
    console.log(content.slice(-500));
  } catch (err: any) {
    console.error('Erreur lecture login.html:', err.message);
  }
}

checkRouterLoginHtml().catch(console.error);

