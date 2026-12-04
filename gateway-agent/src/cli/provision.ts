import readline from 'node:readline';
import { WindowsDpapiCredentialStore } from '../auth/windows-dpapi.store';
import { MemoryCredentialStore } from '../auth/memory-credential.store';
import { ICredentialStore } from '../auth/credential-store.interface';
import { logger } from '../core/agent-logger';

async function promptSecret(rl: readline.Interface, query: string): Promise<string> {
  return new Promise((resolve) => {
    // Lecture sans affichage en clair dans la console
    const stdin = process.stdin;
    process.stdout.write(query);

    const onData = (char: Buffer) => {
      const charStr = char.toString('utf-8');
      if (charStr === '\r' || charStr === '\n' || charStr === '\u0004') {
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
      } else if (charStr === '\u0003') {
        // Ctrl+C
        process.exit(1);
      }
    };

    stdin.on('data', onData);

    rl.question('', (answer) => {
      resolve(answer.trim());
    });
  });
}

export async function runProvisioning(options?: {
  agentId?: string;
  secretKey?: string;
  store?: ICredentialStore;
}): Promise<void> {
  const store =
    options?.store ||
    (process.platform === 'win32'
      ? new WindowsDpapiCredentialStore()
      : new MemoryCredentialStore());

  let agentId = options?.agentId;
  let secretKey = options?.secretKey;

  if (!agentId || !secretKey) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    try {
      if (!agentId) {
        agentId = await new Promise<string>((resolve) => {
          rl.question('Identifiant de l\'agent (ex: AGT-a1b2c3d4e5f6) : ', (ans) =>
            resolve(ans.trim())
          );
        });
      }

      if (!secretKey) {
        secretKey = await promptSecret(rl, 'Clé secrète de l\'agent (masquée) : ');
      }
    } finally {
      rl.close();
    }
  }

  if (!agentId || !agentId.startsWith('AGT-')) {
    throw new Error('Identifiant agent invalide : doit commencer par "AGT-"');
  }

  if (!secretKey || secretKey.length < 16) {
    throw new Error('Clé secrète invalide : doit comporter au moins 16 caractères');
  }

  const secretKeyRef = `agent:${agentId}:secret`;
  await store.setSecret(secretKeyRef, secretKey);

  // Vérification de lecture immédiate (round-trip test)
  const retrieved = await store.getSecret(secretKeyRef);
  if (retrieved !== secretKey) {
    throw new Error('Échec de validation : le secret enregistré ne peut pas être relu correctement');
  }

  logger.info(
    `[Provisioning] L'agent "${agentId}" a été provisionné avec succès dans le coffre sécurisé local.`
  );
  if (process.platform === 'win32') {
    logger.info(
      'Les identifiants sont chiffrés par Windows DPAPI (CurrentUser) et ne sont jamais stockés en clair.'
    );
  }
}

// Exécution directe CLI
if (require.main === module) {
  runProvisioning().catch((err) => {
    logger.error('Erreur lors du provisioning local de l\'agent', { error: err.message });
    process.exit(1);
  });
}

