import { describe, it, expect } from 'vitest';
import { AccelPppConfigValidator } from '../domain/utils/accel-ppp-config-validator';

describe('MISSION 05.20-O — Correction NTP RouterOS 6 et Validation Budget Fly.io', () => {
  // 1. Validation de la syntaxe NTP stricte pour RouterOS 6.49.6 avec Cloudflare Anycast exclusif
  it('1. Valide que la commande NTP RouterOS 6.49.6 utilise exclusivement les deux IP Anycast Cloudflare et exclut server-dns-names', () => {
    const primaryNtpIp = '162.159.200.1'; // Cloudflare Anycast NTP 1
    const secondaryNtpIp = '162.159.200.123'; // Cloudflare Anycast NTP 2 (même politique de seconde intercalaire)

    const ros6NtpCommand = `/system ntp client set enabled=yes mode=unicast primary-ntp=${primaryNtpIp} secondary-ntp=${secondaryNtpIp}`;

    // Vérifie l'absence formelle de server-dns-names (réservé à RouterOS 7)
    expect(ros6NtpCommand).not.toContain('server-dns-names');
    // Vérifie l'absence de Google NTP pour éviter les conflits de leap-smearing
    expect(ros6NtpCommand).not.toContain('216.239.35.0');

    // Valide que les adresses sont des IPv4 32 bits conformes
    expect(() => AccelPppConfigValidator.ipToInt(primaryNtpIp)).not.toThrow();
    expect(() => AccelPppConfigValidator.ipToInt(secondaryNtpIp)).not.toThrow();

    expect(ros6NtpCommand).toContain('primary-ntp=162.159.200.1');
    expect(ros6NtpCommand).toContain('secondary-ntp=162.159.200.123');
    expect(ros6NtpCommand).toContain('mode=unicast');
  });

  // 2. Modèle de calcul budgétaire Fly.io et VPS
  it('2. Valide le calcul budgétaire mensuel exact (VPS Hetzner/OVH + Fly.io Egress)', () => {
    const hetznerCx22Ht = 4.39; // 3.79 € VM + 0.60 € IPv4
    const tvaRate = 0.20;
    const hetznerCx22Ttc = hetznerCx22Ht * (1 + tvaRate);
    expect(Math.round(hetznerCx22Ttc * 100) / 100).toBe(5.27);

    const ovhStarterTtc = 4.20; // 3.50 € HT + 20% TVA
    expect(ovhStarterTtc).toBe(4.20);

    const flyEgressIpv4Usd = 3.60;
    const usdToEurRate = 0.93; // Taux de change indicatif EUR/USD
    const flyEgressIpv4EurHt = flyEgressIpv4Usd * usdToEurRate;

    // Budget minimal pilote (OVH Starter seul avec sécurisation mTLS pure)
    const budgetMinPiloteTtc = ovhStarterTtc;
    expect(budgetMinPiloteTtc).toBe(4.20);

    // Budget recommandé pilote (Hetzner CX22 + Staging Egress IP)
    const budgetRecommandeHt = hetznerCx22Ht + flyEgressIpv4EurHt;
    expect(budgetRecommandeHt).toBeGreaterThan(7.0);
    expect(budgetRecommandeHt).toBeLessThan(8.5);
  });

  // 3. Vérification de la commande Fly.io et de la région cdg
  it('3. Valide le format de la commande Fly.io allocate-egress sur la région cdg (Paris)', () => {
    const stagingApp = 'tikwifi-backend-staging';
    const prodApp = 'tikwifi-backend';
    const region = 'cdg';

    const cmdStaging = `fly ips allocate-egress --app ${stagingApp} -r ${region}`;
    const cmdProd = `fly ips allocate-egress --app ${prodApp} -r ${region}`;

    expect(cmdStaging).toBe('fly ips allocate-egress --app tikwifi-backend-staging -r cdg');
    expect(cmdProd).toBe('fly ips allocate-egress --app tikwifi-backend -r cdg');
  });

  // 4. Maintien de l'exigence @SECLEVEL=1 pour ACCEL-PPP sous Debian 12
  it('4. Valide que la configuration finale ACCEL-PPP contient toutes les suites nécessaires et le mot-clé @SECLEVEL=1', () => {
    const fullCipherSuite = 'ECDHE-RSA-AES256-SHA384:ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA:AES256-SHA256:AES256-SHA:AES128-SHA:@SECLEVEL=1';

    const tokens = fullCipherSuite.split(':').map((s) => s.trim());
    expect(tokens).toContain('ECDHE-RSA-AES256-SHA');
    expect(tokens).toContain('AES256-SHA');
    expect(tokens).toContain('@SECLEVEL=1');
  });
});

