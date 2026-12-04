#!/bin/bash
# ==============================================================================
# TikWiFi VPS Hetzner CX23 - Étape 04 : Installation & Déploiement Relais mTLS
# Exécution : sudo bash 04-setup-mtls-relay.sh
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VPS_DIR="${SCRIPT_DIR}/.."
RELAY_SOURCE="${VPS_DIR}/relay"
INSTALL_DIR="/opt/tikwifi-relay"

echo "==> [1/5] Vérification / Installation de Node.js 20 LTS..."
if ! command -v node &>/dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y nodejs
fi
echo "Node.js version : $(node -v)"

echo "==> [2/5] Déploiement et compilation stricte du relais dans ${INSTALL_DIR}..."
mkdir -p "${INSTALL_DIR}"
rm -rf "${INSTALL_DIR}/src" "${INSTALL_DIR}/dist"
cp "${RELAY_SOURCE}/package.json" "${RELAY_SOURCE}/tsconfig.json" "${INSTALL_DIR}/"
if [ -f "${RELAY_SOURCE}/package-lock.json" ]; then
    cp "${RELAY_SOURCE}/package-lock.json" "${INSTALL_DIR}/"
fi
cp -r "${RELAY_SOURCE}/src" "${INSTALL_DIR}/src"

cd "${INSTALL_DIR}"
if [ -f package-lock.json ]; then
    npm ci
else
    npm install
fi
npm run build

if [ ! -f "${INSTALL_DIR}/dist/daemon.js" ]; then
    echo "[ERREUR] Compilation échouée : ${INSTALL_DIR}/dist/daemon.js introuvable."
    exit 1
fi

npm prune --omit=dev

echo "==> [3/5] Déploiement du registre de routeurs et fichier d'environnement..."
if [ ! -f /etc/tikwifi/routers.json ]; then
    cp "${VPS_DIR}/config/routers.json.template" /etc/tikwifi/routers.json
    chmod 600 /etc/tikwifi/routers.json
fi

cat << 'EOF' > /etc/tikwifi/relay.env
MTLS_RELAY_HOST=0.0.0.0
MTLS_RELAY_PORT=8443
MTLS_RELAY_CA_PATH=/etc/tikwifi/certs/ca.crt
MTLS_RELAY_CERT_PATH=/etc/tikwifi/certs/relay-server.crt
MTLS_RELAY_KEY_PATH=/etc/tikwifi/certs/relay-server.key
ROUTERS_REGISTRY_PATH=/etc/tikwifi/routers.json
EOF
chmod 600 /etc/tikwifi/relay.env

echo "==> [4/5] Installation du service systemd..."
cp "${VPS_DIR}/config/tikwifi-mtls-relay.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable tikwifi-mtls-relay.service

echo "==> [5/5] Ajustement des droits (principe du moindre privilège)..."
chown -R tikwifi:tikwifi "${INSTALL_DIR}" /var/log/tikwifi
chown root:tikwifi /etc/tikwifi /etc/tikwifi/certs
chmod 750 /etc/tikwifi /etc/tikwifi/certs
chown tikwifi:tikwifi /etc/tikwifi/routers.json /etc/tikwifi/relay.env
chmod 600 /etc/tikwifi/routers.json /etc/tikwifi/relay.env

# Le démon relais a besoin uniquement de ca.crt, relay-server.crt et relay-server.key
for f in /etc/tikwifi/certs/ca.crt /etc/tikwifi/certs/relay-server.crt; do
    if [ -f "$f" ]; then
        chown root:tikwifi "$f"
        chmod 640 "$f"
    fi
done
if [ -f /etc/tikwifi/certs/relay-server.key ]; then
    chown tikwifi:tikwifi /etc/tikwifi/certs/relay-server.key
    chmod 600 /etc/tikwifi/certs/relay-server.key
fi
# La clé privée de l'autorité CA et les clés clientes Fly.io restent strictement réservées à root
for root_only in /etc/tikwifi/certs/ca.key /etc/tikwifi/certs/flyio-staging.key /etc/tikwifi/certs/flyio-prod.key; do
    if [ -f "$root_only" ]; then
        chown root:root "$root_only"
        chmod 600 "$root_only"
    fi
done

echo "==> Relais mTLS installé. Démarrez-le avec: sudo systemctl start tikwifi-mtls-relay"

