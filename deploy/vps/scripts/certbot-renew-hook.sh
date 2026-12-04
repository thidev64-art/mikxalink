#!/bin/bash
# ==============================================================================
# TikWiFi - Hook post-renouvellement Certbot pour recharger ACCEL-PPP
# Fichier cible : /etc/letsencrypt/renewal-hooks/post/reload-accel-ppp.sh
# ==============================================================================
set -euo pipefail

echo "==> Certificat TLS renouvelé : rechargement d'ACCEL-PPP..."
systemctl restart accel-ppp || true
systemctl restart tikwifi-mtls-relay || true
echo "==> Services rechargés avec le nouveau certificat."

