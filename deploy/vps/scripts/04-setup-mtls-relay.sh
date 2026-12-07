#!/bin/bash
# ==============================================================================
# TikWiFi VPS Debian 12 - Étape 04 : Installation & Déploiement Relais mTLS
# Autonome : crée l'utilisateur 'tikwifi' et les répertoires si absents,
# sans modifier ACCEL-PPP, le tunnel SSTP existant ni nftables.
# Exécution : sudo bash 04-setup-mtls-relay.sh
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VPS_DIR="${SCRIPT_DIR}/.."
RELAY_SOURCE="${VPS_DIR}/relay"
INSTALL_DIR="/opt/tikwifi-relay"

echo "==> [1/6] Préparation de l'utilisateur système 'tikwifi' et des dossiers..."
if ! id "tikwifi" &>/dev/null; then
    useradd -r -s /usr/sbin/nologin -d "${INSTALL_DIR}" tikwifi
    echo "Utilisateur système 'tikwifi' créé."
fi
mkdir -p /etc/tikwifi/certs "${INSTALL_DIR}" /var/log/tikwifi

echo "==> [2/6] Vérification / Installation de Node.js 22 LTS..."
NEED_NODE=0
if ! command -v node &>/dev/null; then
    NEED_NODE=1
else
    NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
    if [ "${NODE_MAJOR}" -lt 20 ]; then
        NEED_NODE=1
    fi
fi
if [ "${NEED_NODE}" -eq 1 ]; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update
    apt-get install -y curl ca-certificates gnupg
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
fi
echo "Node.js version : $(node -v) | npm version : $(npm -v)"

echo "==> [3/6] Déploiement et compilation stricte du relais dans ${INSTALL_DIR}..."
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

echo "==> [4/6] Déploiement du registre de routeurs et du fichier d'environnement..."
if [ ! -f /etc/tikwifi/routers.json ]; then
    cp "${VPS_DIR}/config/routers.json.template" /etc/tikwifi/routers.json
    chmod 600 /etc/tikwifi/routers.json
    echo "Registre initial déployé : /etc/tikwifi/routers.json"
else
    echo "Registre existant conservé : /etc/tikwifi/routers.json"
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

echo "==> [5/6] Installation du service systemd tikwifi-mtls-relay..."
cp "${VPS_DIR}/config/tikwifi-mtls-relay.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable tikwifi-mtls-relay.service

echo "==> [6/6] Ajustement des droits (principe du moindre privilège)..."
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

MISSING_CERTS=0
for required in /etc/tikwifi/certs/ca.crt /etc/tikwifi/certs/relay-server.crt /etc/tikwifi/certs/relay-server.key; do
    if [ ! -f "${required}" ]; then
        echo "[ATTENTION] Certificat manquant avant démarrage : ${required}"
        MISSING_CERTS=1
    fi
done

if [ "${MISSING_CERTS}" -eq 1 ]; then
    echo "==> Générez d'abord les certificats mTLS :"
    echo "    sudo bash ${SCRIPT_DIR}/generate-mtls-certs.sh /etc/tikwifi/certs 139.99.42.51"
    echo "    puis relancez : sudo bash ${SCRIPT_DIR}/04-setup-mtls-relay.sh"
    echo "    puis démarrez : sudo systemctl start tikwifi-mtls-relay"
else
    echo "==> Relais mTLS installé et prêt. Démarrez-le avec :"
    echo "    sudo systemctl restart tikwifi-mtls-relay"
fi
