async function testPublicOrderJourney() {
  const baseUrl = 'https://tikwifi-backend.fly.dev/api/v1/public';
  const vercelOrigin = 'https://frontend-47k68jiyt-thidev64-4136.vercel.app';

  console.log('===============================================================');
  console.log('🛒 TEST DU PARCOURS D\'ACHAT PUBLIC EN LIGNE (FLY.IO + VERCEL)');
  console.log('===============================================================\n');

  // 1. Consultation du catalogue public
  console.log('[1] Test: GET /api/v1/public/plans');
  const catResp = await fetch(`${baseUrl}/plans`, {
    headers: { Origin: vercelOrigin },
  });
  const catData = await catResp.json();
  console.log(`    Statut HTTP : ${catResp.status}`);
  console.log(`    CORS Origin : ${catResp.headers.get('access-control-allow-origin')}`);
  console.log(`    Catalogue   : ${JSON.stringify(catData)}\n`);

  // 2. Test: Tentative de création de commande avec forfait inactif / inexistant
  console.log('[2] Test: POST /api/v1/public/orders (validation & rejet forfait inexistant)');
  const orderResp = await fetch(`${baseUrl}/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: vercelOrigin,
    },
    body: JSON.stringify({
      idempotencyKey: `test-${Date.now()}`,
      planId: 'PLN-216319ab195b4906', // Forfait inactif en base
      phoneNumber: '+22890123456',
      routerId: 'RTR-230a61aeaabe413b',
      zoneId: 'ZON-68ee12f4c0004584',
      linkLoginOnly: 'http://10.0.0.2/login',
    }),
  });
  const orderData = await orderResp.json();
  console.log(`    Statut HTTP : ${orderResp.status}`);
  console.log(`    Réponse     : ${JSON.stringify(orderData)}\n`);

  // 3. Test: Consultation du statut d'une commande inconnue
  console.log('[3] Test: GET /api/v1/public/orders/ORD-000000000000/status');
  const statusResp = await fetch(`${baseUrl}/orders/ORD-000000000000/status`, {
    headers: {
      Origin: vercelOrigin,
      'X-Order-Token': 'tok_invalid_test',
    },
  });
  const statusData = await statusResp.json();
  console.log(`    Statut HTTP : ${statusResp.status}`);
  console.log(`    Réponse     : ${JSON.stringify(statusData)}\n`);

  // 4. Test: Récupération de ticket sans confirmation
  console.log('[4] Test: GET /api/v1/public/orders/ORD-000000000000/ticket');
  const ticketResp = await fetch(`${baseUrl}/orders/ORD-000000000000/ticket`, {
    headers: {
      Origin: vercelOrigin,
      'X-Order-Token': 'tok_invalid_test',
    },
  });
  const ticketData = await ticketResp.json();
  console.log(`    Statut HTTP : ${ticketResp.status}`);
  console.log(`    Réponse     : ${JSON.stringify(ticketData)}\n`);

  console.log('===============================================================');
  console.log('✅ TESTS DU PARCOURS D\'ACHAT TERMINÉS');
  console.log('===============================================================');
}

testPublicOrderJourney().catch(console.error);
