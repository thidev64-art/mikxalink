#!/bin/bash
# ==============================================================================
# TikWiFi VPS Hetzner CX23 - Script de Restauration
# Exécution : sudo bash restore-vps.sh /chemin/archive.tar.gz
# ==============================================================================
set -euo pipefail

ARCHIVE="${1:-}"

if [ -z "${ARCHIVE}" ] || [ ! -f "${ARCHIVE}" ]; then
    echo "Usage: sudo bash restore-vps.sh <fichier_archive.tar.gz>"
    exit 1
fi

echo "==> Restauration depuis ${ARCHIVE}..."
tar -xzf "${ARCHIVE}" -C /

echo "==> Rétablissement des permissions de sécurité..."
chmod 600 /etc/ppp/chap-secrets || true
chmod 600 /etc/nftables.conf || true
chmod 600 /etc/tikwifi/certs/*.key 2>/dev/null || true
chmod 600 /etc/tikwifi/relay.env 2>/dev/null || true

echo "==> Rechargement des services..."
systemctl restart nftables || true
systemctl restart accel-ppp || true
systemctl restart tikwifi-mtls-relay || true

echo "==> Restauration terminée avec succès."

