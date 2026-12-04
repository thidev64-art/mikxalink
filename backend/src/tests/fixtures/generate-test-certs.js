const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const certsDir = path.join(__dirname, 'certs');
if (!fs.existsSync(certsDir)) {
  fs.mkdirSync(certsDir, { recursive: true });
}

const openssl = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';

function run(cmd) {
  execSync(`"${openssl}" ${cmd}`, { cwd: certsDir, stdio: 'pipe' });
}

console.log('Generating test PKI certificates...');

// 1. Root CA
run('req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 365 -subj "/CN=TikWiFi-Test-CA"');

// 2. Server (Relay)
run('req -newkey rsa:2048 -nodes -keyout relay.key -out relay.csr -subj "/CN=localhost"');
run('x509 -req -in relay.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out relay.crt -days 365');

// 3. Authorized Client (Fly.io Backend)
run('req -newkey rsa:2048 -nodes -keyout client.key -out client.csr -subj "/CN=tikwifi-fly-backend"');
run('x509 -req -in client.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out client.crt -days 365');

// 4. Rogue / Unauthorized Client (Signed by rogue CA)
run('req -x509 -newkey rsa:2048 -nodes -keyout rogue-ca.key -out rogue-ca.crt -days 365 -subj "/CN=Rogue-CA"');
run('req -newkey rsa:2048 -nodes -keyout rogue-client.key -out rogue-client.csr -subj "/CN=rogue-client"');
run('x509 -req -in rogue-client.csr -CA rogue-ca.crt -CAkey rogue-ca.key -CAcreateserial -out rogue-client.crt -days 365');

// 5. Client signed by CA but unauthorized for specific router
run('req -newkey rsa:2048 -nodes -keyout other-client.key -out other-client.csr -subj "/CN=other-unauthorized-client"');
run('x509 -req -in other-client.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out other-client.crt -days 365');

console.log('Test PKI certificates generated successfully in', certsDir);

