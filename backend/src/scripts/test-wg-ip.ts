import { initializeFirebase } from '../config/firebase';
import { FirestoreRouterRepository } from '../repositories/firestore';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { NodeNetRouterOSTransport } from '../network/mikrotik/node-net-routeros.transport';

async function testWalledGardenIpDetails() {
  initializeFirebase();
  const routerRepo = new FirestoreRouterRepository();
  const router = await routerRepo.findById('RTR-230a61aeaabe413b');
  const creds = RouterCryptoUtil.decryptCredentials(router!.credentialsEncrypted);

  const transport = new NodeNetRouterOSTransport(8000);
  await transport.connectAndAuthenticate({
    routerId: router!.id,
    host: router!.ipAddress,
    port: router!.apiPort,
    username: creds.username,
    password: creds.password,
    expectedRosVersion: router!.rosVersion,
    timeoutMs: 8000,
  });

  // Remove rule *1
  try {
    await transport.executeCommand('/ip/hotspot/walled-garden/ip/remove', {
      '.id': '*1',
    });
  } catch {}

  // Test with server=hotspot1
  console.log('Adding with server=hotspot1...');
  await transport.executeCommand('/ip/hotspot/walled-garden/ip/add', {
    server: 'hotspot1',
    action: 'accept',
    'dst-host': 'tikwifi-backend.fly.dev',
    comment: 'test-with-server',
  });

  const list = await transport.executeCommand('/ip/hotspot/walled-garden/ip/print');
  console.log('IP list with server:', list.filter(s => s.replyType === '!re').map(s => s.attributes));

  await transport.close();
}

testWalledGardenIpDetails().catch(console.error);
