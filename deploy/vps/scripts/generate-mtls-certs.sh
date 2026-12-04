#!/bin/bash
# ==============================================================================
# TikWiFi - Génération de l'Autorité Racine (CA) et des Certificats mTLS
# Exécution : sudo bash generate-mtls-certs.sh /etc/tikwifi/certs
# ==============================================================================
set -euo pipefail

DEST_DIR="${1:-/etc/tikwifi/certs}"
mkdir -p "${DEST_DIR}"
cd "${DEST_DIR}"

DAYS_VALIDITY=1095 # 3 ans

echo "==> [1/4] Création de l'Autorité de Certification Racine (CA) TikWiFi..."
openssl req -x509 -newkey rsa:4096 -days "${DAYS_VALIDITY}" -nodes \
    -keyout ca.key -out ca.crt \
    -subj "/C=BJ/ST=Atlantique/L=Cotonou/O=TikWiFi Operations/OU=Security/CN=TikWiFi Root Private CA"
chmod 600 ca.key
chmod 644 ca.crt

echo "==> [2/4] Création du Certificat Serveur mTLS (Hébergé sur le VPS Hetzner)..."
openssl req -newkey rsa:2048 -nodes \
    -keyout relay-server.key -out relay-server.csr \
    -subj "/C=BJ/ST=Atlantique/L=Cotonou/O=TikWiFi Operations/OU=Relay/CN=vpn.tikwifi.com"

cat << 'EOF' > server-ext.cnf
basicConstraints = CA:FALSE
nsCertType = server
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = @alt_names

[alt_names]
DNS.1 = vpn.tikwifi.com
IP.1 = 127.0.0.1
EOF

openssl x509 -req -in relay-server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -out relay-server.crt -days "${DAYS_VALIDITY}" -extfile server-ext.cnf
chmod 600 relay-server.key
chmod 644 relay-server.crt
rm -f relay-server.csr server-ext.cnf

echo "==> [3/4] Création du Certificat Client mTLS (Injecté dans Fly.io Staging)..."
openssl req -newkey rsa:2048 -nodes \
    -keyout flyio-staging.key -out flyio-staging.csr \
    -subj "/C=BJ/ST=Atlantique/L=Cotonou/O=TikWiFi Operations/OU=Cloud/CN=TikWiFi Backend Staging"

cat << 'EOF' > client-ext.cnf
basicConstraints = CA:FALSE
nsCertType = client
keyUsage = critical, digitalSignature
extendedKeyUsage = clientAuth
EOF

openssl x509 -req -in flyio-staging.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -out flyio-staging.crt -days "${DAYS_VALIDITY}" -extfile client-ext.cnf
chmod 600 flyio-staging.key
chmod 644 flyio-staging.crt
rm -f flyio-staging.csr client-ext.cnf

echo "==> [4/4] Création du Certificat Client mTLS (Pour Fly.io Production)..."
openssl req -newkey rsa:2048 -nodes \
    -keyout flyio-prod.key -out flyio-prod.csr \
    -subj "/C=BJ/ST=Atlantique/L=Cotonou/O=TikWiFi Operations/OU=Cloud/CN=TikWiFi Backend Production"

openssl x509 -req -in flyio-prod.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -out flyio-prod.crt -days "${DAYS_VALIDITY}" -extfile client-ext.cnf
chmod 600 flyio-prod.key
chmod 644 flyio-prod.crt
rm -f flyio-prod.csr client-ext.cnf

echo "==> Certificats mTLS générés avec succès dans ${DEST_DIR} :"
ls -la "${DEST_DIR}"

