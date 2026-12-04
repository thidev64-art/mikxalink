#!/bin/bash
# ==============================================================================
# TikWiFi VPS Hetzner CX23 - Script de Vérification de Santé (Health Check)
# Exécution : sudo bash 05-health-check.sh
# ==============================================================================
set -euo pipefail

echo "================================================================"
echo "          TIKWIFI GATEWAY VPS — BILAN DE SANTÉ SYSTÈME          "
echo "================================================================"

PASS=0
FAIL=0

check_service() {
    local name="$1"
    if systemctl is-active --quiet "${name}"; then
        echo " [OK] Service ${name} : ACTIF"
        PASS=$((PASS + 1))
    else
        echo " [FAIL] Service ${name} : INACTIF"
        FAIL=$((FAIL + 1))
    fi
}

check_port() {
    local port="$1"
    local desc="$2"
    if ss -tlpn | grep -q ":${port} "; then
        echo " [OK] Port ${port} (${desc}) : EN ÉCOUTE"
        PASS=$((PASS + 1))
    else
        echo " [FAIL] Port ${port} (${desc}) : FERMÉ / NON DÉTECTÉ"
        FAIL=$((FAIL + 1))
    fi
}

echo "--- 1. ÉTAT DES SERVICES SYSTEMD ---"
check_service "nftables"
check_service "accel-ppp"
check_service "tikwifi-mtls-relay"

echo "--- 2. PORTS EN ÉCOUTE ---"
check_port "443" "SSTP Gateway"
check_port "8443" "Relais TCP mTLS"
check_port "2001" "CLI locale ACCEL-PPP"

echo "--- 3. TUNNELS SSTP CONNECTÉS ---"
if command -v accel-cmd &>/dev/null; then
    echo "Sessions actives d'après accel-cmd :"
    accel-cmd show sessions || echo "Aucune session active actuellement."
else
    echo "accel-cmd introuvable."
fi

echo "--- 4. STATISTIQUES PARE-FEU NFTABLES ---"
nft list chain inet filter forward | grep -E "drop|accept" || true

echo "================================================================"
echo "Résultat : ${PASS} tests réussis, ${FAIL} échecs."
if [ ${FAIL} -eq 0 ]; then
    echo "STATUT GLOBAL : SAIN (HEALTHY)"
    exit 0
else
    echo "STATUT GLOBAL : ANOMALIES DÉTECTÉES"
    exit 1
fi

