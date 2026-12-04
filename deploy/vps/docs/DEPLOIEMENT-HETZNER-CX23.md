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
```bash
apt-get install -y certbot
certbot certonly --standalone -d vpn.tikwifi.com --key-type rsa --rsa-key-size 2048 --register-unsafely-without-email --agree-tos

# Hook de renouvellement
cp /root/tikwifi-deploy/deploy/vps/scripts/certbot-renew-hook.sh /etc/letsencrypt/renewal-hooks/post/
chmod +x /etc/letsencrypt/renewal-hooks/post/certbot-renew-hook.sh
```

### B. Certificats Privés mTLS (Port 8443)
```bash
cd /root/tikwifi-deploy/deploy/vps/scripts
sudo bash generate-mtls-certs.sh /etc/tikwifi/certs
```

---

## 5. Configuration et Démarrage des Services

```bash
# Déploiement de la configuration ACCEL-PPP
cp /root/tikwifi-deploy/deploy/vps/config/accel-ppp.conf /etc/accel-ppp.conf
cp /root/tikwifi-deploy/deploy/vps/config/chap-secrets.template /etc/ppp/chap-secrets
chmod 600 /etc/ppp/chap-secrets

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
