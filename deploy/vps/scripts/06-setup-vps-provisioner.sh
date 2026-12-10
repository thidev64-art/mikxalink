#!/bin/bash
# ==============================================================================
# Miksalink VPS Debian 12 - Étape 06 : Installation du Provisioner Local Sécurisé
# Non destructif : ne réinitialise ni ACCEL-PPP, ni nftables, ni THIBDEV.
# Exécution : sudo bash 06-setup-vps-provisioner.sh
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VPS_DIR="${SCRIPT_DIR}/.."
PROVISIONER_SOURCE="${VPS_DIR}/provisioner"
INSTALL_DIR="/opt/tikwifi-provisioner"

echo "==> [1/5] Vérification des prérequis..."
if ! id "tikwifi" &>/dev/null; then
    echo "[ERREUR] L'utilisateur système 'tikwifi' est absent. Exécutez d'abord 04-setup-mtls-relay.sh."
    exit 1
fi
mkdir -p "${INSTALL_DIR}" /run/tikwifi
chown root:tikwifi /run/tikwifi
chmod 750 /run/tikwifi

echo "==> [2/5] Déploiement et compilation du provisioner dans ${INSTALL_DIR}..."
rm -rf "${INSTALL_DIR}/src" "${INSTALL_DIR}/dist"
cp "${PROVISIONER_SOURCE}/package.json" "${PROVISIONER_SOURCE}/tsconfig.json" "${INSTALL_DIR}/"
cp -r "${PROVISIONER_SOURCE}/src" "${INSTALL_DIR}/src"

cd "${INSTALL_DIR}"
npm install
npm run build
if [ ! -f "${INSTALL_DIR}/dist/daemon.js" ]; then
    echo "[ERREUR] Compilation échouée : ${INSTALL_DIR}/dist/daemon.js introuvable."
    exit 1
fi
npm prune --omit=dev

echo "==> [3/6] Configuration de /etc/tikwifi/provisioner.env..."
DETECTED_CHAP="/etc/accel-ppp/chap-secrets"
if [ -f /etc/accel-ppp.conf ]; then
    CONF_CHAP="$(grep -E '^\s*chap-secrets\s*=' /etc/accel-ppp.conf | head -n 1 | cut -d= -f2- | tr -d ' \r' || true)"
    if [ -n "${CONF_CHAP}" ]; then
        DETECTED_CHAP="${CONF_CHAP}"
    fi
elif [ ! -f "${DETECTED_CHAP}" ] && [ -f /etc/ppp/chap-secrets ]; then
    DETECTED_CHAP="/etc/ppp/chap-secrets"
fi
DETECTED_ACCEL_CMD="$(command -v accel-cmd 2>/dev/null || echo /usr/local/bin/accel-cmd)"
DETECTED_IP_CMD="$(command -v ip 2>/dev/null || echo /usr/sbin/ip)"
DETECTED_SYSTEMCTL="$(command -v systemctl 2>/dev/null || echo /usr/bin/systemctl)"

cat << EOF > /etc/tikwifi/provisioner.env
PROVISIONER_SOCKET_PATH=/run/tikwifi/provisioner.sock
CHAP_SECRETS_PATH=${DETECTED_CHAP}
ROUTERS_REGISTRY_PATH=/etc/tikwifi/routers.json
ACCEL_CMD_PATH=${DETECTED_ACCEL_CMD}
IP_CMD_PATH=${DETECTED_IP_CMD}
SYSTEMCTL_PATH=${DETECTED_SYSTEMCTL}
RELAY_SERVICE_NAME=tikwifi-mtls-relay
EOF
chmod 600 /etc/tikwifi/provisioner.env
chown root:root /etc/tikwifi/provisioner.env

echo "==> [4/6] Mise à jour du relais mTLS (code de plan de contrôle sur port 8443)..."
bash "${SCRIPT_DIR}/04-setup-mtls-relay.sh"

echo "==> [5/6] Liaison non destructive avec /etc/tikwifi/relay.env et droits routers.json..."
CONTROL_CNS="${MTLS_CONTROL_CERT_CNS_OVERRIDE:-TikWiFi Backend Staging,TikWiFi Backend Production}"
if [ -f /etc/tikwifi/relay.env ]; then
    grep -q '^PROVISIONER_SOCKET_PATH=' /etc/tikwifi/relay.env || echo 'PROVISIONER_SOCKET_PATH=/run/tikwifi/provisioner.sock' >> /etc/tikwifi/relay.env
    grep -q '^MTLS_CONTROL_CERT_CNS=' /etc/tikwifi/relay.env || echo "MTLS_CONTROL_CERT_CNS=${CONTROL_CNS}" >> /etc/tikwifi/relay.env
    chown tikwifi:tikwifi /etc/tikwifi/relay.env
    chmod 600 /etc/tikwifi/relay.env
fi
if [ -f /etc/tikwifi/routers.json ]; then
    chown root:tikwifi /etc/tikwifi/routers.json
    chmod 640 /etc/tikwifi/routers.json
fi

echo "==> [6/6] Activation de miksalink-vps-provisioner et redémarrage du relais mTLS..."
cp "${VPS_DIR}/config/miksalink-vps-provisioner.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable miksalink-vps-provisioner.service
systemctl restart miksalink-vps-provisioner.service
sleep 1
systemctl restart tikwifi-mtls-relay.service

echo "==> Provisioner VPS & Relais mTLS opérationnels !"
systemctl --no-pager status miksalink-vps-provisioner.service tikwifi-mtls-relay.service | head -n 30
