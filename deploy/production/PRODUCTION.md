# Mise en production du serveur Mikxalink

Situation de départ (vérifiée le 11/12/2026) :

- La base de données est déjà la nouvelle (projet Firebase `mikxalink`).
- L'application web `tikwifi.vercel.app` parle aujourd'hui au serveur **`tikwifi-backend-staging-v2`**, qui tourne donc déjà sur les vraies données.
- L'application Fly de production `tikwifi-backend` **n'existe pas encore** : il faut la créer.
- Les routeurs ne parlent pas directement au serveur : ils passent par le tunnel SSTP et le relais mTLS du VPS. Changer de serveur ne touche ni aux routeurs ni au relais.

Rien ci-dessous n'a été exécuté. Chaque étape se fait avec l'accord explicite du propriétaire.

## 1. Créer le serveur de production (sans trafic)

```powershell
cd backend
fly apps create tikwifi-backend --org personal
fly volumes create portal_storage -a tikwifi-backend -r cdg -s 1 --yes
```

## 2. Copier les secrets du staging (sans les afficher)

```powershell
node ../deploy/production/copy-staging-secrets.mjs tikwifi-backend-staging-v2 tikwifi-backend https://tikwifi-backend.fly.dev
```

Le script :

- reprend Firebase, Clerk, MoneyFusion, le relais mTLS, SSTP et la clé maîtresse des routeurs ;
- met `APP_ENV=production` ;
- crée de nouvelles clés de notifications push ;
- fait pointer `PUBLIC_API_BASE_URL` et `PAYMENT_WEBHOOK_BASE_URL` vers la production.

Les secrets sont seulement mis en attente : rien ne démarre.

Points à décider avant la bascule :

- `PAYMENT_TEST_MODE` doit valoir `false` pour encaisser réellement.
- `CORS_ORIGIN` et `PUBLIC_APP_URL` restent sur `https://tikwifi.vercel.app`, ou passent sur votre domaine définitif.

## 3. Copier les portails captifs (brouillons et sauvegardes)

Ils sont sur le disque du staging (`/app/storage`), pas dans Firestore.

```powershell
fly ssh console -a tikwifi-backend-staging-v2 -C "tar czf /tmp/storage.tgz -C /app storage"
fly ssh sftp get /tmp/storage.tgz storage.tgz -a tikwifi-backend-staging-v2
```

Ensuite, après le premier déploiement (étape 4) :

```powershell
fly ssh sftp shell -a tikwifi-backend
```

Dans le shell sftp : `put storage.tgz /tmp/storage.tgz`, puis :

```powershell
fly ssh console -a tikwifi-backend -C "tar xzf /tmp/storage.tgz -C /app"
```

## 4. Bascule (5 minutes, de préférence le soir, peu de ventes)

**Un seul serveur doit faire tourner la synchronisation sur la base.** Deux serveurs en même temps doubleraient les lectures et écritures Firestore.

1. Couper les tâches de fond du staging :
   ```powershell
   fly secrets set -a tikwifi-backend-staging-v2 TICKET_USAGE_SYNC_ENABLED=false
   ```
2. Déployer la production :
   ```powershell
   fly deploy -c fly.toml --remote-only
   ```
   Vérifier `https://tikwifi-backend.fly.dev/api/v1/health` et les journaux : « Sync MikroTik : Actif (intervalle 120s) » et « Push : Actif ».
3. Copier les portails (fin de l'étape 3).
4. Faire pointer l'application web vers la production :
   - `npx vercel env rm VITE_API_URL production`
   - `npx vercel env add VITE_API_URL production` avec la valeur `https://tikwifi-backend.fly.dev/api/v1`
   - `npx vercel deploy --prod`
5. Laisser le staging allumé 24 h. Les paiements MoneyFusion déjà commencés rappellent encore l'ancienne adresse ; les nouveaux rappellent la production.

## 5. Après la bascule

- Sur chaque routeur, « Configurer Wallet Garden » puis republier le portail. Les portails déjà publiés appellent encore l'adresse du staging (achat en ligne, « Retrouver mon ticket »).
- Notifications push : chaque appareil doit les réactiver une fois (nouvelles clés).
- Staging : après 24 h, l'arrêter (`fly scale count 0 -a tikwifi-backend-staging-v2`). Ou le rebrancher sur un projet Firebase de test, pour ne plus jamais toucher aux vraies données.

## Retour arrière

Remettre `VITE_API_URL` sur le staging et redéployer Vercel, puis remettre `TICKET_USAGE_SYNC_ENABLED=true` sur le staging et arrêter la production (`fly scale count 0 -a tikwifi-backend`). La base étant commune, aucune donnée n'est perdue.

## Configuration de production (`backend/fly.toml`)

- Machine toujours allumée (`min_machines_running = 1`, `auto_stop_machines = "off"`) : sans cela, Fly endort le serveur la nuit et la synchronisation des tickets s'arrête.
- **Une seule machine** : les verrous de publication et les caches de synchronisation sont en mémoire.
- Disque `portal_storage` monté sur `/app/storage`.
