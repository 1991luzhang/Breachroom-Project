export interface DynamicDomainCategory {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  domains: readonly string[];
}

/**
 * Single canonical source of truth for Dynamic Challenge Mode domains across
 * both frontend selection UI and backend validation/generation.
 *
 * Overlapping legacy names are consolidated into canonical entries and mapped
 * via LEGACY_DOMAIN_ALIASES so older clients and historical records keep working.
 */
export const DYNAMIC_DOMAIN_CATEGORIES: readonly DynamicDomainCategory[] = [
  {
    id: 'network-infra',
    label: 'Network Infrastructure & Routing',
    shortLabel: 'Routing & Core',
    description: 'BGP, Layer 2 switching, VLAN/VRF isolation, router hardening, and telecom cores.',
    domains: [
      'Routing Security and BGP',
      'Layer 2 Security, ARP and DHCP',
      'VLAN and VRF Segmentation',
      'Network Device Hardening',
      'Telecom and Broadband Network Security',
    ],
  },
  {
    id: 'perimeter-transport',
    label: 'Perimeter, Firewall & Transport',
    shortLabel: 'Perimeter & Traffic',
    description: 'Stateful/stateless ACLs, DNS/TLS trust, and deep packet forensics.',
    domains: [
      'Firewall and ACL Security',
      'DNS and TLS Security',
      'Packet Forensics',
    ],
  },
  {
    id: 'identity-pki',
    label: 'Identity, Access & PKI',
    shortLabel: 'Identity & PKI',
    description: 'AAA (TACACS+/RADIUS), X.509 PKI, JWT/OAuth, password storage, and email auth.',
    domains: [
      'AAA, TACACS+ and RADIUS',
      'PKI and Certificate Management',
      'Identity & JWT',
      'Password Hashing & Crypto',
      'Phishing & Email Auth',
    ],
  },
  {
    id: 'cloud-zero-trust',
    label: 'Cloud, Containers & Zero Trust',
    shortLabel: 'Cloud & Zero Trust',
    description: 'Cloud VPC/IAM, SSRF/IMDS, microsegmentation, and Kubernetes networking.',
    domains: [
      'Cloud Networking and IAM',
      'Zero Trust and Microsegmentation',
      'Kubernetes and Container Network Security',
    ],
  },
  {
    id: 'soc-appsec',
    label: 'SOC, Forensics & AppSec',
    shortLabel: 'SOC & AppSec',
    description: 'IR forensics, SIEM/Syslog correlation, compliance drift, patching, AppSec, and supply chain.',
    domains: [
      'Incident Response and Digital Forensics',
      'Security Logging, Syslog and SIEM',
      'Vulnerability and Patch Management',
      'Configuration Compliance and Drift',
      'Ransomware Containment',
      'SQL Injection & AppSec',
      'Supply Chain Security',
    ],
  },
] as const;

export const ALL_DYNAMIC_DOMAINS: readonly string[] = DYNAMIC_DOMAIN_CATEGORIES.flatMap(
  (group) => group.domains
);

/**
 * Backward-compatible alias map for consolidated domain labels used by
 * historical sessions or legacy API clients.
 */
export const LEGACY_DOMAIN_ALIASES: Readonly<Record<string, string>> = {
  'Firewall & Network ACLs': 'Firewall and ACL Security',
  'DNS & TLS Trust': 'DNS and TLS Security',
  'Cloud SSRF & IAM': 'Cloud Networking and IAM',
  'Incident Response and Threat Hunting': 'Incident Response and Digital Forensics',
};

const CANONICAL_DOMAIN_LOOKUP = new Map<string, string>();
for (const domain of ALL_DYNAMIC_DOMAINS) {
  CANONICAL_DOMAIN_LOOKUP.set(domain.toLowerCase(), domain);
}
for (const [legacy, canonical] of Object.entries(LEGACY_DOMAIN_ALIASES)) {
  CANONICAL_DOMAIN_LOOKUP.set(legacy.toLowerCase(), canonical);
}

/**
 * Resolves a player-supplied or legacy domain name into its canonical domain string,
 * or returns null when unrecognized.
 */
export function resolveCanonicalDynamicDomain(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return CANONICAL_DOMAIN_LOOKUP.get(trimmed.toLowerCase()) ?? null;
}

export function pickRandomDynamicDomain(categoryId?: string): string {
  const pool = categoryId
    ? DYNAMIC_DOMAIN_CATEGORIES.find((group) => group.id === categoryId)?.domains ??
      ALL_DYNAMIC_DOMAINS
    : ALL_DYNAMIC_DOMAINS;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function getCategoryForDomain(domain: string): DynamicDomainCategory | null {
  const canonical = resolveCanonicalDynamicDomain(domain) ?? domain;
  return (
    DYNAMIC_DOMAIN_CATEGORIES.find((group) => group.domains.includes(canonical)) ?? null
  );
}
