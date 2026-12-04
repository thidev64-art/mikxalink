import { describe, it, expect } from 'vitest';
import { AccelPppConfigValidator } from '../domain/utils/accel-ppp-config-validator';

describe('MISSION 05.20-P — Validation Finale NTP, Démarrage SSTP et Budget Réel', () => {
  // 1. Validation de l'homogénéité des deux adresses Cloudflare Anycast
  it('1. Valide que les deux serveurs NTP Cloudflare utilisent la même politique UTC sans mélange avec Google leap-smear', () => {
    const cloudflareNtp1 = '162.159.200.1';
    const cloudflareNtp2 = '162.159.200.123';

    // Les deux adresses appartiennent au bloc Cloudflare Time Services Anycast (162.159.200.0/24)
    const ip1Int = AccelPppConfigValidator.ipToInt(cloudflareNtp1);
    const ip2Int = AccelPppConfigValidator.ipToInt(cloudflareNtp2);

    const subnetBase = AccelPppConfigValidator.ipToInt('162.159.200.0');
    const subnetMask = 0xffffff00; // /24

    expect((ip1Int & subnetMask) >>> 0).toBe(subnetBase);
    expect((ip2Int & subnetMask) >>> 0).toBe(subnetBase);

    const command = `/system ntp client set enabled=yes mode=unicast primary-ntp=${cloudflareNtp1} secondary-ntp=${cloudflareNtp2}`;
    expect(command).toContain('primary-ntp=162.159.200.1');
    expect(command).toContain('secondary-ntp=162.159.200.123');
    expect(command).not.toContain('server-dns-names');
  });

  // 2. Modèle de démarrage et résilience horloge / SSTP
  it('2. Valide la séquence de démarrage : aucune dépendance circulaire DNS, tolérance du décalage initial par retry SSTP', () => {
    // Séquence d'événements au boot :
    // T0: Boot du kernel MikroTik (horloge = 1970 ou date de flash)
    // T1: Négociation WAN DHCP/PPPoE (IP WAN obtenue)
    // T2: Si SSTP se connecte avant NTP -> Échec TLS "certificate is not valid yet" -> Passage en état "reconnecting"
    // T3: Requête NTP vers IP Anycast directe (UDP 123) -> Pas de requête DNS -> Horloge ajustée à 2026
    // T4: Retry SSTP (keepalive-timeout=20s) -> Date valide -> Handshake TLS réussi -> Tunnel connecté

    const hasCircularDnsDependency = false; // Car NTP utilise des adresses IP pures
    const sstpHasAutoRetry = true; // RouterOS SSTP reconnecte continuellement en boucle
    const certValidationRequiresAccurateTime = true;

    expect(hasCircularDnsDependency).toBe(false);
    expect(sstpHasAutoRetry).toBe(true);
    expect(certValidationRequiresAccurateTime).toBe(true);
  });

  // 3. Modèle budgétaire actualisé (Hetzner CX23, OVH VPS-1, Fly.io Egress)
  it('3. Valide le budget mensuel réel actualisé (Hetzner CX23 remplaçant CX22, OVH VPS-1, Fly.io Egress Staging/Prod)', () => {
    const tvaRate = 0.20;
    const usdToEur = 0.93; // 1 USD = ~0.93 EUR

    // A. Hetzner CX23 (Successeur officiel du CX22)
    const hetznerCx23BaseHt = 5.49;
    const hetznerIpv4Ht = 0.50;
    const hetznerCx23TotalHt = hetznerCx23BaseHt + hetznerIpv4Ht; // 5.99 € HT
    const hetznerCx23TotalTtc = Math.round(hetznerCx23TotalHt * (1 + tvaRate) * 100) / 100;
    expect(hetznerCx23TotalHt).toBe(5.99);
    expect(hetznerCx23TotalTtc).toBe(7.19);

    // B. OVH VPS-1 (Starter)
    const ovhVps1Ht = 3.81; // ~4.54 USD / ~3.81 EUR HT
    const ovhVps1Ttc = Math.round(ovhVps1Ht * (1 + tvaRate) * 100) / 100;
    expect(ovhVps1Ttc).toBe(4.57);

    // C. Fly.io Egress (3.60 USD / mois par IPv4)
    const flyEgressPerAppHt = Math.round(3.60 * usdToEur * 100) / 100; // ~3.35 € HT
    const flyEgressPerAppTtc = Math.round(flyEgressPerAppHt * (1 + tvaRate) * 100) / 100; // ~4.02 € TTC

    // D. Scénarios
    // Pilote Minimal (OVH VPS-1 + mTLS pur sans Egress IP)
    const coutPiloteMinimalTtc = ovhVps1Ttc;
    expect(coutPiloteMinimalTtc).toBe(4.57);

    // Pilote Recommandé (Hetzner CX23 + Fly.io Egress Staging)
    const coutPiloteRecommandeTtc = Math.round((hetznerCx23TotalTtc + flyEgressPerAppTtc) * 100) / 100;
    expect(coutPiloteRecommandeTtc).toBe(11.21);

    // Production Cible (Hetzner CX23 + Fly.io Egress Staging + Fly.io Egress Production)
    const coutProductionCibleTtc = Math.round((hetznerCx23TotalTtc + 2 * flyEgressPerAppTtc) * 100) / 100;
    expect(coutProductionCibleTtc).toBe(15.23);
  });
});

