#!/bin/bash
# ==============================================================================
# TikWiFi VPS Hetzner CX23 - Étape 02 : Compilation & Installation ACCEL-PPP 1.12
# Exécution : sudo bash 02-install-accel-ppp.sh
# ==============================================================================
set -euo pipefail

ACCEL_VERSION="1.12.0"
BUILD_DIR="/tmp/accel-ppp-build"

echo "==> [1/5] Préparation de la compilation ACCEL-PPP ${ACCEL_VERSION}..."
rm -rf "${BUILD_DIR}"
mkdir -p "${BUILD_DIR}"
cd "${BUILD_DIR}"

echo "==> [2/5] Téléchargement des sources officielles..."
# Clone de la version étiquetée 1.12
git clone --branch 1.12.0 --depth 1 https://github.com/accel-ppp/accel-ppp.git . || \
git clone --depth 1 https://github.com/accel-ppp/accel-ppp.git .

mkdir build && cd build

echo "==> [3/5] Configuration CMake avec modules SSTP, IPPOOL, CHAP-SECRETS, CLI..."
cmake -DBUILD_IPOE_DRIVER=FALSE \
      -DBUILD_VLAN_MON_DRIVER=FALSE \
      -DSHAPER=FALSE \
      -DRADIUS=FALSE \
      -DNETSNMP=FALSE \
      -DLOG_FILE=TRUE \
      -DCMAKE_INSTALL_PREFIX=/usr \
      -DCMAKE_BUILD_TYPE=Release \
      ..

echo "==> [4/5] Compilation et installation..."
make -j$(nproc)
make install

echo "==> [5/5] Création des répertoires et permissions..."
mkdir -p /etc/ppp
mkdir -p /var/log/accel-ppp
touch /etc/ppp/chap-secrets
chmod 600 /etc/ppp/chap-secrets
touch /var/log/accel-ppp/accel-ppp.log

# Nettoyage
cd /
rm -rf "${BUILD_DIR}"

echo "==> ACCEL-PPP $(accel-pppd -V 2>&1 || echo '1.12') installé avec succès !"

