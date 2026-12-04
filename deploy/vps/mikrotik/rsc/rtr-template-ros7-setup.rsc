# ==============================================================================
# TikWiFi Configuration Template - MikroTik RouterOS 7.x
# Matériel cible : Routeurs modernes RouterOS v7 (Architecture ARM, ARM64, MMIPS, TILE)
# Attention : Remplacer <ROUTER_ID>, <PPP_PASSWORD> et <ROUTEROS_API_PASSWORD>
# ==============================================================================

:log info "==> [1/5] Configuration NTP RouterOS v7..."
/system ntp client set enabled=yes
/system ntp client servers remove [find]
/system ntp client servers add address=162.159.200.1
/system ntp client servers add address=162.159.200.123
/system clock set time-zone-name=Africa/Porto-Novo

:log info "==> [2/5] Création du groupe et compte API de service restreint..."
/user group remove [find name=tikwifi-service]
/user group add name=tikwifi-service policy=api,read,write comment="Groupe restreint TikWiFi Cloud"

/user remove [find name=tikwifi-ops]
/user add name=tikwifi-ops group=tikwifi-service address=10.200.0.1/32 password="CHANGE_ME_ROUTEROS_API_PASSWORD" comment="Compte API TikWiFi Cloud (VPN Uniquement)"

:log info "==> [3/5] Sécurisation du service RouterOS API (Port 8728)..."
/ip service set api address=10.200.0.1/32 disabled=no port=8728

:log info "==> [4/5] Positionnement des règles de pare-feu..."
/ip firewall filter add chain=input in-interface=sstp-out1 protocol=tcp dst-port=8728 src-address=10.200.0.1 action=accept place-before=0 comment="TikWiFi VPN API Access"
/ip firewall filter add chain=input protocol=tcp dst-port=8728 action=drop place-before=1 comment="Drop API from other interfaces"

:log info "==> [5/5] Création de l'interface client SSTP sortante..."
/interface sstp-client remove [find name=sstp-out1]
/interface sstp-client add name=sstp-out1 \
    connect-to=vpn.tikwifi.com:443 \
    user="CHANGE_ME_ROUTER_ID" \
    password="CHANGE_ME_PPP_PASSWORD" \
    profile=default \
    verify-server-certificate=yes \
    verify-server-address-from-certificate=yes \
    ciphers=aes256-gcm-sha384,aes256-sha \
    pfs=yes \
    keepalive-timeout=20s \
    disabled=no \
    comment="Tunnel VPN de gestion TikWiFi Cloud (ROS 7)"

:log info "==> Configuration TikWiFi RouterOS 7 terminée avec succès !"
