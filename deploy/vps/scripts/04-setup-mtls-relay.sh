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

echo "==> [2/5] Déploiement des fichiers du relais dans ${INSTALL_DIR}..."
mkdir -p "${INSTALL_DIR}"
cp -r "${RELAY_SOURCE}"/* "${INSTALL_DIR}/"

cd "${INSTALL_DIR}"
npm install --omit=dev || true
npm run build || true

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

echo "==> [5/5] Ajustement des droits..."
chown -R tikwifi:tikwifi "${INSTALL_DIR}" /etc/tikwifi /var/log/tikwifi

echo "==> Relais mTLS installé. Démarrez-le avec: sudo systemctl start tikwifi-mtls-relay"

