# Déploiement de l'onboarding automatique des routeurs (Miksalink)

Procédure à suivre **dans l'ordre**. Rien n'est déployé automatiquement : chaque étape est lancée à la main
par l'exploitant. Durée estimée : 30 à 45 minutes.

## État constaté le 10/12/2026 (vérification depuis Internet)

| Élément | Constat |
|---|---|
| SSTP `139.99.42.51:443` | Actif. Certificat `CN=139.99.42.51` (SAN IP) signé par la CA privée **« TikWiFi SSTP Root CA »** (pas Let's Encrypt). |
| Relais mTLS `139.99.42.51:8443` | Actif. Exige un certificat client (`certificate required`). |
| `vpn.tikwifi.com` | **N'existe pas dans le DNS.** Ne pas l'utiliser comme `SSTP_SERVER_HOST`. |

Conséquence : le script RouterOS doit se connecter à l'IP `139.99.42.51` et importer la CA privée
« TikWiFi SSTP Root CA ». Sans `SSTP_PUBLIC_CA_CERT`, la vérification du certificat échouera sur le routeur.

---

## 1. VPS — installer le provisioner et mettre à jour le relais

```bash
ssh root@139.99.42.51
cd /root/tikwifi-deploy && git pull            # ou transférer le dossier deploy/vps à jour
cd deploy/vps/scripts
sudo bash 06-setup-vps-provisioner.sh          # compile le provisioner, met à jour le relais, crée le socket
sudo bash 05-health-check.sh
```

Vérifications :

```bash
systemctl status miksalink-vps-provisioner tikwifi-mtls-relay accel-ppp --no-pager
ls -l /run/tikwifi/provisioner.sock            # doit exister et être accessible au groupe tikwifi
grep -E 'PROVISIONER_SOCKET_PATH|MTLS_CONTROL_CERT_CNS' /etc/tikwifi/relay.env
```

`MTLS_CONTROL_CERT_CNS` doit contenir **exactement** le CN du certificat client utilisé par le backend Fly.io
(sinon le relais refuse les commandes `admin.provision_router`).

## 2. VPS — récupérer le certificat PUBLIC de la CA SSTP

```bash
# Repérer le fichier de la CA (certificat public uniquement, jamais la clé privée)
grep -rl "BEGIN CERTIFICATE" /etc/accel-ppp /etc/tikwifi /etc/ssl 2>/dev/null | while read f; do
  openssl x509 -in "$f" -noout -subject 2>/dev/null | grep -q "TikWiFi SSTP Root CA" && echo "$f"
done
openssl x509 -in <FICHIER_TROUVE> -noout -subject -fingerprint -sha256
```

Le contenu de ce fichier (`-----BEGIN CERTIFICATE----- …`) devient la valeur de `SSTP_PUBLIC_CA_CERT`.

## 3. Fly.io — secrets du backend

Application concernée : celle appelée par le frontend de production (aujourd'hui `tikwifi-backend-staging-v2`).

```bash
fly secrets set -a tikwifi-backend-staging-v2 \
  SSTP_SERVER_HOST=139.99.42.51 \
  SSTP_SERVER_PORT=443 \
  SSTP_SERVER_VERIFY_CERT=true \
  SSTP_PUBLIC_CA_CERT="$(cat sstp-root-ca.pem)" \
  PUBLIC_API_BASE_URL=https://tikwifi-backend-staging-v2.fly.dev \
  MTLS_RELAY_AUTHORIZED_CLIENT_CNS="TikWiFi Backend Staging,TikWiFi Backend Production" \
  ONBOARDING_ENROLLMENT_TTL_MINUTES=20
```

Déjà requis et à vérifier (`fly secrets list`) : `MTLS_RELAY_ENABLED=true`, `MTLS_RELAY_HOST=139.99.42.51`,
`MTLS_RELAY_PORT=8443`, `MTLS_RELAY_CA_CERT`, `MTLS_RELAY_CLIENT_CERT`, `MTLS_RELAY_CLIENT_KEY`,
`ROUTER_CREDENTIALS_MASTER_KEY`, et les identifiants Firebase du **nouveau projet `mikxalink`**
(à basculer au moment de la migration de base, pas avant).

> `MTLS_RELAY_HOST` doit être `139.99.42.51` tant que `vpn.tikwifi.com` n'existe pas dans le DNS,
> et le certificat serveur du relais doit couvrir cette adresse.

## 4. Déploiement applicatif (uniquement après accord explicite)

```bash
cd backend && fly deploy -c fly.staging-v2.toml
cd ../frontend && vercel --prod
```

## 5. Test de bout en bout avec THIBDEV (traité comme neuf)

1. Sur THIBDEV, désactiver l'ancien tunnel pour éviter deux sessions : `/interface sstp-client disable sstp-out1`.
2. Miksalink → Routeurs → **Ajouter un routeur** → nom, zone, version RouterOS (`auto` accepté).
3. L'assistant doit afficher « Passerelle provisionnée » **en vert** (preuve : réponse vérifiée du provisioner).
4. Copier le script → Winbox → **New Terminal** → coller.
5. Le terminal doit afficher `[OK] Tunnel sécurisé actif`.
6. Dans l'assistant : tunnel détecté → mTLS → API → rotation des identifiants → Hotspot / profils / Walled Garden.
7. Le routeur apparaît **en ligne** dans le tableau de bord.

Retour arrière : le bouton « Script de retour arrière » de l'assistant supprime uniquement les ressources
marquées `miksalink:managed` (tunnel, compte API, règles pare-feu, Walled Garden).
