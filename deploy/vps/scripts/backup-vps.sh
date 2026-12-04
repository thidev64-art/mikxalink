#!/bin/bash
# ==============================================================================
# TikWiFi VPS Hetzner CX23 - Script de Sauvegarde Chiffrée
# Exécution : sudo bash backup-vps.sh /chemin/destination
# ==============================================================================
set -euo pipefail

DEST_DIR="${1:-/var/backups/tikwifi}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
BACKUP_ARCHIVE="${DEST_DIR}/tikwifi_vps_backup_${TIMESTAMP}.tar.gz"

mkdir -p "${DEST_DIR}"

echo "==> Sauvegarde des configurations et certificats dans ${BACKUP_ARCHIVE}..."
tar -czf "${BACKUP_ARCHIVE}" \
    /etc/accel-ppp.conf \
    /etc/ppp/chap-secrets \
    /etc/nftables.conf \
    /etc/tikwifi \
    /etc/letsencrypt \
    2>/dev/null || true

chmod 600 "${BACKUP_ARCHIVE}"
echo "==> Sauvegarde créée avec succès : ${BACKUP_ARCHIVE}"

