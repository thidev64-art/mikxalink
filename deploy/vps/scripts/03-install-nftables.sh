#!/bin/bash
# ==============================================================================
# TikWiFi VPS Hetzner CX23 - Étape 03 : Déploiement et Activation du Pare-feu nftables
# Exécution : sudo bash 03-install-nftables.sh
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_DIR="${SCRIPT_DIR}/../config"

echo "==> [1/3] Copie de la configuration nftables..."
cp "${CONFIG_DIR}/nftables.conf" /etc/nftables.conf
chmod 600 /etc/nftables.conf

echo "==> [2/3] Validation syntaxique du ruleset nftables..."
nft -c -f /etc/nftables.conf

echo "==> [3/3] Application et activation au démarrage système..."
systemctl enable nftables
systemctl restart nftables

echo "==> Pare-feu nftables actif et vérifié :"
nft list ruleset | head -n 30

