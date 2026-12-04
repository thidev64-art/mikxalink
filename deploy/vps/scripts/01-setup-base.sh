#!/bin/bash
# ==============================================================================
# TikWiFi VPS Hetzner CX23 - Étape 01 : Préparation & Durcissement Base Debian 12
# Exécution : sudo bash 01-setup-base.sh
# ==============================================================================
set -euo pipefail

echo "==> [1/6] Mise à jour des dépôts et paquets Debian 12..."
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get upgrade -y
apt-get install -y curl wget git ufw nftables build-essential cmake pkg-config \
    libssl-dev libpcre3-dev zlib1g-dev libnl-3-dev libnl-genl-3-dev ca-certificates \
    socat jq logrotate htop

echo "==> [2/6] Création de l'utilisateur de service sans privilège 'tikwifi'..."
if ! id "tikwifi" &>/dev/null; then
    useradd -r -s /usr/sbin/nologin -d /opt/tikwifi-relay tikwifi
    echo "Utilisateur tikwifi créé."
fi

echo "==> [3/6] Configuration des dossiers applicatifs..."
mkdir -p /etc/tikwifi/certs
mkdir -p /opt/tikwifi-relay
mkdir -p /var/log/tikwifi
mkdir -p /var/log/accel-ppp
chown -R tikwifi:tikwifi /opt/tikwifi-relay /var/log/tikwifi /etc/tikwifi
chmod 700 /etc/tikwifi/certs

echo "==> [4/6] Optimisations réseau noyau (/etc/sysctl.d/99-tikwifi.conf)..."
cat << 'EOF' > /etc/sysctl.d/99-tikwifi.conf
# Désactivation du routage de transit (sécurité stricte relais uniquement)
net.ipv4.ip_forward = 0
net.ipv4.conf.all.forwarding = 0

# Protection anti-spoofing (Reverse Path Filtering)
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1

# Protection contre les attaques SYN Flood
net.ipv4.tcp_syncookies = 1
net.ipv4.tcp_max_syn_backlog = 4096

# Rejet des redirections ICMP malveillantes
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv6.conf.all.accept_redirects = 0

# Augmentation de la mémoire tampon réseau pour 100+ routeurs
net.core.rmem_max = 16777216
net.core.wmem_max = 16777216
EOF
sysctl --system > /dev/null

echo "==> [5/6] Durcissement SSH (/etc/ssh/sshd_config.d/99-hardening.conf)..."
mkdir -p /etc/ssh/sshd_config.d
cat << 'EOF' > /etc/ssh/sshd_config.d/99-hardening.conf
# Désactivation de l'authentification par mot de passe
PasswordAuthentication no
ChallengeResponseAuthentication no
PubkeyAuthentication yes

# Sécurisation session root
PermitRootLogin prohibit-password

# Timers de déconnexion automatique
ClientAliveInterval 300
ClientAliveCountMax 2
MaxAuthTries 3
X11Forwarding no
EOF
systemctl reload ssh || systemctl reload sshd || true

echo "==> [6/6] Configuration terminée avec succès."
