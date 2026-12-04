# GUIDE OPÉRATIONNEL : DÉPLOIEMENT DU VPS HETZNER CX23 POUR TIKWIFI

Ce guide détaille la mise en service pas-à-pas de la passerelle centrale SSTP et du relais mTLS dès que l'autorisation de provisionnement est accordée.

---

## 1. Commande et Création de l'Instance Hetzner Cloud CX23

1. Connectez-vous à la console [Hetzner Cloud Console](https://console.hetzner.cloud).
2. Créez un projet nommé `TikWiFi-Infrastructure`.
3. Cliquez sur **Add Server** et sélectionnez :
   - **Localisation :** Nuremberg (`nbg1`) ou Falkenstein (`fsn1`) (Allemagne) ou Helsinki (Finlande).
   - **Image :** Debian 12 (Bookworm).
   - **Type :** Standard (x86) -> **CX23** (2 vCPU Intel, 4 Go RAM, 40 Go NVMe).
   - **Networking :** Activer l'adresse IPv4 publique dédiée.
   - **Clé SSH :** Ajoutez votre clé SSH publique administrateur (obligatoire).
   - **Nom du serveur :** `vpn-gateway-01.tikwifi.com`.
4. Notez l'adresse IPv4 publique attribuée au VPS (ex: `159.69.x.x`).

---

## 2. Configuration DNS

Chez votre registrar (Cloudflare / Gandi / OVH) :
- Créez un enregistrement DNS de type `A` :
  - **Nom :** `vpn.tikwifi.com`
  - **Valeur :** `<IPv4_PUBLIQUE_VPS>`
  - **TTL :** 300 secondes (ou automatique).
  - *Note : Si Cloudflare est utilisé, désactivez le proxy orange (DNS Only / Grey Cloud) pour autoriser le trafic SSTP sur le port 443.*

---

## 3. Déploiement Initial sur le VPS

Connectez-vous en SSH sur le nouveau serveur :
```bash
ssh root@<IPv4_PUBLIQUE_VPS>
```

Clonez ou transférez le dossier `deploy/vps` sur le serveur :
```bash
mkdir -p /root/tikwifi-deploy
# Transférer les scripts ou cloner le repo
cd /root/tikwifi-deploy/deploy/vps/scripts

# 1. Base système et durcissement
sudo bash 01-setup-base.sh

# 2. Installation ACCEL-PPP 1.12
sudo bash 02-install-accel-ppp.sh

# 3. Activation du pare-feu nftables
sudo bash 03-install-nftables.sh
```

---

## 4. Génération des Certificats TLS

### A. Certificat Public SSTP Let's Encrypt (Port 443)
> **Important (Pare-feu nftables)** : `nftables.conf` n'ouvre pas le port TCP 80. Utilisez de préférence un challenge **DNS-01** (`--manual --preferred-challenges dns` ou plugin registrar Cloudflare/OVH) afin de ne jamais ouvrir le port 80 ; si vous utilisez `--standalone` (HTTP-01), une ouverture temporaire du port 80 pendant l'émission/le renouvellement est indispensable.

```bash
apt-get install -y certbot
# Option recommandée sans port 80 : DNS-01 (adapter au plugin registrar)
# ou HTTP-01 temporaire si port 80 ouvert le temps du challenge :
certbot certonly --standalone -d vpn.tikwifi.com --key-type rsa --rsa-key-size 2048 --agree-tos -m admin@tikwifi.com

# Hook de renouvellement
cp /root/tikwifi-deploy/deploy/vps/scripts/certbot-renew-hook.sh /etc/letsencrypt/renewal-hooks/post/
chmod +x /etc/letsencrypt/renewal-hooks/post/certbot-renew-hook.sh
```

### A bis. Import du Certificat Racine ISRG Root X1 sur MikroTik RouterOS 6.49.6 (Obligatoire)
RouterOS 6.49.6 ne contient pas d'autorité racine préinstallée. Avant d'activer `sstp-out1` avec `verify-server-certificate=yes`, importer `isrgrootx1.pem` (Let's Encrypt) sur THIBDEV :
```routeros
# 1. Télécharger isrgrootx1.pem sur le poste d'administration depuis https://letsencrypt.org/certs/isrgrootx1.pem
#    et le transférer sur le routeur (WinBox / SCP / SFTP / FTP local), puis exécuter :
/certificate import file-name=isrgrootx1.pem passphrase=""
/certificate print detail where name~"isrg"
# Vérifier que le drapeau "T" (Trusted) est présent et que l'horloge NTP (/system clock print) est à l'heure.
```

### B. Certificats Privés mTLS (Port 8443)
```bash
cd /root/tikwifi-deploy/deploy/vps/scripts
sudo bash generate-mtls-certs.sh /etc/tikwifi/certs
```

---

## 5. Configuration et Démarrage des Services

```bash
# Déploiement de la configuration et du service systemd ACCEL-PPP
cp /root/tikwifi-deploy/deploy/vps/config/accel-ppp.conf /etc/accel-ppp.conf
cp /root/tikwifi-deploy/deploy/vps/config/chap-secrets.template /etc/ppp/chap-secrets
chmod 600 /etc/ppp/chap-secrets
if [ ! -f /lib/systemd/system/accel-ppp.service ] && [ ! -f /etc/systemd/system/accel-ppp.service ]; then
  cp /root/tikwifi-deploy/deploy/vps/config/accel-ppp.service /etc/systemd/system/accel-ppp.service
  systemctl daemon-reload
fi

# Démarrage d'ACCEL-PPP
systemctl enable accel-ppp
systemctl start accel-ppp

# Déploiement et démarrage du relais mTLS
cd /root/tikwifi-deploy/deploy/vps/scripts
sudo bash 04-setup-mtls-relay.sh
systemctl start tikwifi-mtls-relay

# Contrôle de santé
sudo bash 05-health-check.sh
```

---

## 6. Injection des Secrets dans Fly.io Staging

Pour connecter `tikwifi-backend-staging-v2` au relais mTLS :
```bash
# Optionnel : Allouer l'Egress IP
fly ips allocate-egress --app tikwifi-backend-staging-v2 -r cdg

# Injecter les secrets mTLS
fly secrets set \
  MTLS_RELAY_ENABLED="true" \
  MTLS_RELAY_HOST="vpn.tikwifi.com" \
  MTLS_RELAY_PORT="8443" \
  MTLS_RELAY_CA_CERT="$(cat /etc/tikwifi/certs/ca.crt)" \
  MTLS_RELAY_CLIENT_CERT="$(cat /etc/tikwifi/certs/flyio-staging.crt)" \
  MTLS_RELAY_CLIENT_KEY="$(cat /etc/tikwifi/certs/flyio-staging.key)" \
  --app tikwifi-backend-staging-v2
```
