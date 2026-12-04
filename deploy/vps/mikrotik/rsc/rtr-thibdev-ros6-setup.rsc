# ==============================================================================
# TikWiFi Configuration Script - MikroTik RouterOS 6.49.6 Long-Term
# Matériel cible : RB951Ui-2HnD (Site Pilote : THIBDEV - rtr-230a61aeaabe413b)
# Attention : Remplacer <PPP_PASSWORD> et <ROUTEROS_API_PASSWORD> avant exécution.
# ==============================================================================

:log info "==> [1/5] Configuration du client SNTP Cloudflare Anycast (Zero-DNS)..."
/system ntp client set enabled=yes mode=unicast primary-ntp=162.159.200.1 secondary-ntp=162.159.200.123
/system clock set time-zone-name=Africa/Porto-Novo
# Secours en cas de blocage UDP 123 par le FAI
/ip cloud set update-time=yes

:log info "==> [2/5] Création du groupe et compte API de service restreint..."
/user group remove [find name=tikwifi-service]
/user group add name=tikwifi-service policy=api,read,write comment="Groupe restreint TikWiFi Cloud"

/user remove [find name=tikwifi-ops]
/user add name=tikwifi-ops group=tikwifi-service address=10.200.0.1/32 password="CHANGE_ME_ROUTEROS_API_PASSWORD" comment="Compte API TikWiFi Cloud (VPN Uniquement)"

:log info "==> [3/5] Sécurisation du service RouterOS API (Port 8728)..."
/ip service set api address=10.200.0.1/32 disabled=no port=8728

:log info "==> [4/5] Positionnement des règles de pare-feu en tête de chaîne..."
/ip firewall filter add chain=input in-interface=sstp-out1 protocol=tcp dst-port=8728 src-address=10.200.0.1 action=accept place-before=0 comment="TikWiFi VPN API Access"
/ip firewall filter add chain=input protocol=tcp dst-port=8728 action=drop place-before=1 comment="Drop API from other interfaces"

:log info "==> [5/5] Création de l'interface client SSTP sortante..."
/interface sstp-client remove [find name=sstp-out1]
/interface sstp-client add name=sstp-out1 \
    connect-to=vpn.tikwifi.com:443 \
    user=rtr-230a61aeaabe413b \
    password="CHANGE_ME_PPP_PASSWORD_THIBDEV_SECURE_TOKEN" \
    profile=default \
    verify-server-certificate=yes \
    verify-server-address-from-certificate=yes \
    ciphers=aes256-sha \
    pfs=yes \
    keepalive-timeout=20s \
    disabled=no \
    comment="Tunnel VPN de gestion TikWiFi Cloud"

:log info "==> Configuration TikWiFi RouterOS 6 terminée avec succès !"

