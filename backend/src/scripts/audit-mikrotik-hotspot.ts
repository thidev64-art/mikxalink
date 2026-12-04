import { initializeFirebase } from '../config/firebase';
import { FirestoreRouterRepository } from '../repositories/firestore';
import { RouterCryptoUtil } from '../domain/utils/router-crypto.utils';
import { NodeNetRouterOSTransport } from '../network/mikrotik/node-net-routeros.transport';

async function auditMikrotik() {
  console.log('===============================================================');
  console.log('🔍 TIKWIFI — MISSION 05.17-A : AUDIT DU MIKROTIK (THIBDEV)');
  console.log('===============================================================\n');

  initializeFirebase();

  const routerRepo = new FirestoreRouterRepository();
  const router = await routerRepo.findById('RTR-230a61aeaabe413b');

  if (!router) {
    throw new Error('Routeur RTR-230a61aeaabe413b introuvable dans Firestore !');
  }

  console.log(`Routeur : ${router.name} (${router.id})`);
  console.log(`IP      : ${router.ipAddress}:${router.apiPort}`);

  const creds = RouterCryptoUtil.decryptCredentials(router.credentialsEncrypted);

  const transport = new NodeNetRouterOSTransport(8000);
  await transport.connectAndAuthenticate({
    routerId: router.id,
    host: router.ipAddress,
    port: router.apiPort,
    username: creds.username,
    password: creds.password,
    expectedRosVersion: router.rosVersion,
    timeoutMs: 8000,
  });

  console.log('✅ Connecté et authentifié avec succès sur RouterOS !\n');

  // 1. Identité et ressources système
  const identityResp = await transport.executeCommand('/system/identity/print');
  console.log('--- 1. IDENTITÉ DU ROUTEUR ---');
  console.log(identityResp.filter(s => s.replyType === '!re').map(s => s.attributes));

  const resourceResp = await transport.executeCommand('/system/resource/print');
  console.log('\n--- RESSOURCES & VERSION ROUTEROS ---');
  console.log(resourceResp.filter(s => s.replyType === '!re').map(s => ({
    version: s.attributes.version,
    boardName: s.attributes['board-name'],
    cpu: s.attributes.cpu,
    freeMemory: s.attributes['free-memory'],
    uptime: s.attributes.uptime,
  })));

  // 2. Configuration Hotspot Serveurs & Profils
  console.log('\n--- 2. SERVEURS HOTSPOT (/ip/hotspot/print) ---');
  const hsResp = await transport.executeCommand('/ip/hotspot/print');
  console.log(hsResp.filter(s => s.replyType === '!re').map(s => s.attributes));

  console.log('\n--- PROFILS DE SERVEURS HOTSPOT (/ip/hotspot/profile/print) ---');
  const hsProfResp = await transport.executeCommand('/ip/hotspot/profile/print');
  console.log(hsProfResp.filter(s => s.replyType === '!re').map(s => ({
    name: s.attributes.name,
    hotspotAddress: s.attributes['hotspot-address'],
    htmlDirectory: s.attributes['html-directory'],
    loginBy: s.attributes['login-by'],
    httpCookieLifetime: s.attributes['http-cookie-lifetime'],
    useRadius: s.attributes['use-radius'],
    dnsName: s.attributes['dns-name'],
  })));

  console.log('\n--- PROFILS D\'UTILISATEURS HOTSPOT (/ip/hotspot/user/profile/print) ---');
  const userProfResp = await transport.executeCommand('/ip/hotspot/user/profile/print');
  console.log(userProfResp.filter(s => s.replyType === '!re').map(s => ({
    name: s.attributes.name,
    sharedUsers: s.attributes['shared-users'],
    rateLimit: s.attributes['rate-limit'],
    statusAutorefresh: s.attributes['status-autorefresh'],
  })));

  // 3. Walled Garden Existant
  console.log('\n--- 3. WALLED GARDEN WEB (/ip/hotspot/walled-garden/print) ---');
  const wgResp = await transport.executeCommand('/ip/hotspot/walled-garden/print');
  const wgRules = wgResp.filter(s => s.replyType === '!re').map(s => s.attributes);
  console.log(`Nombre de règles Walled Garden Web : ${wgRules.length}`);
  console.log(wgRules);

  console.log('\n--- WALLED GARDEN IP (/ip/hotspot/walled-garden/ip/print) ---');
  const wgIpResp = await transport.executeCommand('/ip/hotspot/walled-garden/ip/print');
  const wgIpRules = wgIpResp.filter(s => s.replyType === '!re').map(s => s.attributes);
  console.log(`Nombre de règles Walled Garden IP : ${wgIpRules.length}`);
  console.log(wgIpRules);

  // 4. DNS & DHCP
  console.log('\n--- 4. DNS (/ip/dns/print) ---');
  const dnsResp = await transport.executeCommand('/ip/dns/print');
  console.log(dnsResp.filter(s => s.replyType === '!re').map(s => ({
    servers: s.attributes.servers,
    dynamicServers: s.attributes['dynamic-servers'],
    allowRemoteRequests: s.attributes['allow-remote-requests'],
    cacheSize: s.attributes['cache-size'],
  })));

  console.log('\n--- SERVEURS DHCP (/ip/dhcp-server/print) ---');
  const dhcpResp = await transport.executeCommand('/ip/dhcp-server/print');
  console.log(dhcpResp.filter(s => s.replyType === '!re').map(s => s.attributes));

  console.log('\n--- RÉSEAUX DHCP (/ip/dhcp-server/network/print) ---');
  const dhcpNetResp = await transport.executeCommand('/ip/dhcp-server/network/print');
  console.log(dhcpNetResp.filter(s => s.replyType === '!re').map(s => s.attributes));

  // 5. Pare-feu et NAT
  console.log('\n--- 5. FIREWALL NAT (/ip/firewall/nat/print) ---');
  const natResp = await transport.executeCommand('/ip/firewall/nat/print');
  console.log(natResp.filter(s => s.replyType === '!re').map(s => ({
    chain: s.attributes.chain,
    action: s.attributes.action,
    toAddresses: s.attributes['to-addresses'],
    toPorts: s.attributes['to-ports'],
    protocol: s.attributes.protocol,
    dstPort: s.attributes['dst-port'],
    comment: s.attributes.comment,
    disabled: s.attributes.disabled,
  })));

  await transport.close();
  console.log('\n===============================================================');
  console.log('✅ AUDIT PRÉALABLE MIKROTIK TERMINÉ AVEC SUCCÈS');
  console.log('===============================================================');
}

auditMikrotik()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Erreur lors de l\'audit MikroTik :', err);
    process.exit(1);
  });
