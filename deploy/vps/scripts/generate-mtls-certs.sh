#!/bin/bash
# ==============================================================================
# TikWiFi - Génération de l'Autorité Racine (CA) et des Certificats mTLS
# Exécution : sudo bash generate-mtls-certs.sh [/etc/tikwifi/certs] [139.99.42.51]
# ==============================================================================
set -euo pipefail

DEST_DIR="${1:-/etc/tikwifi/certs}"
RELAY_PUBLIC_IP="${2:-${RELAY_PUBLIC_IP:-139.99.42.51}}"
RELAY_DNS_NAME="${RELAY_DNS_NAME:-vpn.tikwifi.com}"
DAYS_VALIDITY=1095 # 3 ans

mkdir -p "${DEST_DIR}"
cd "${DEST_DIR}"

if [ -f ca.crt ] && [ -f ca.key ]; then
    echo "[INFO] CA existante détectée dans ${DEST_DIR} (ca.crt / ca.key conservées)."
else
    echo "==> [1/4] Création de l'Autorité de Certification Racine (CA) TikWiFi..."
    openssl req -x509 -newkey rsa:4096 -days "${DAYS_VALIDITY}" -nodes \
        -keyout ca.key -out ca.crt \
        -subj "/C=BJ/ST=Atlantique/L=Cotonou/O=TikWiFi Operations/OU=Security/CN=TikWiFi Root Private CA" \
        -addext "basicConstraints=critical,CA:TRUE" \
        -addext "keyUsage=critical,keyCertSign,cRLSign"
    chmod 600 ca.key
    chmod 644 ca.crt
fi

echo "==> [2/4] Création du Certificat Serveur mTLS (DNS=${RELAY_DNS_NAME}, IP=${RELAY_PUBLIC_IP})..."
openssl req -newkey rsa:2048 -nodes \
    -keyout relay-server.key -out relay-server.csr \
    -subj "/C=BJ/ST=Atlantique/L=Cotonou/O=TikWiFi Operations/OU=Relay/CN=${RELAY_DNS_NAME}"

cat << EOF > server-ext.cnf
basicConstraints = CA:FALSE
nsCertType = server
keyUsage = critical, digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = @alt_names

[alt_names]
DNS.1 = ${RELAY_DNS_NAME}
IP.1 = 127.0.0.1
IP.2 = ${RELAY_PUBLIC_IP}
EOF

openssl x509 -req -in relay-server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -out relay-server.crt -days "${DAYS_VALIDITY}" -extfile server-ext.cnf
chmod 600 relay-server.key
chmod 644 relay-server.crt
rm -f relay-server.csr server-ext.cnf

cat << 'EOF' > client-ext.cnf
basicConstraints = CA:FALSE
nsCertType = client
keyUsage = critical, digitalSignature
extendedKeyUsage = clientAuth
EOF

echo "==> [3/4] Création du Certificat Client mTLS (Injecté dans Fly.io Staging)..."
openssl req -newkey rsa:2048 -nodes \
    -keyout flyio-staging.key -out flyio-staging.csr \
    -subj "/C=BJ/ST=Atlantique/L=Cotonou/O=TikWiFi Operations/OU=Cloud/CN=TikWiFi Backend Staging"

openssl x509 -req -in flyio-staging.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -out flyio-staging.crt -days "${DAYS_VALIDITY}" -extfile client-ext.cnf
chmod 600 flyio-staging.key
chmod 644 flyio-staging.crt
rm -f flyio-staging.csr

echo "==> [4/4] Création du Certificat Client mTLS (Pour Fly.io Production)..."
openssl req -newkey rsa:2048 -nodes \
    -keyout flyio-prod.key -out flyio-prod.csr \
    -subj "/C=BJ/ST=Atlantique/L=Cotonou/O=TikWiFi Operations/OU=Cloud/CN=TikWiFi Backend Production"

openssl x509 -req -in flyio-prod.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -out flyio-prod.crt -days "${DAYS_VALIDITY}" -extfile client-ext.cnf
chmod 600 flyio-prod.key
chmod 644 flyio-prod.crt
rm -f flyio-prod.csr client-ext.cnf

echo "==> Vérification OpenSSL de la chaîne mTLS :"
openssl verify -CAfile ca.crt relay-server.crt
openssl verify -CAfile ca.crt flyio-staging.crt
openssl verify -CAfile ca.crt flyio-prod.crt
echo "==> SAN du certificat serveur :"
openssl x509 -in relay-server.crt -noout -ext subjectAltName
echo "==> Certificats mTLS générés avec succès dans ${DEST_DIR} :"
ls -la "${DEST_DIR}"
