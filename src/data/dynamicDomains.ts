import type { Difficulty } from '../types/game';

export interface DynamicDomainCategory {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  domains: readonly string[];
}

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
      'Firewall & Network ACLs',
      'DNS & TLS Trust',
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
      'Cloud SSRF & IAM',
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

export function pickRandomDynamicDomain(categoryId?: string): string {
  const pool = categoryId
    ? DYNAMIC_DOMAIN_CATEGORIES.find((group) => group.id === categoryId)?.domains ??
      ALL_DYNAMIC_DOMAINS
    : ALL_DYNAMIC_DOMAINS;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function getCategoryForDomain(domain: string): DynamicDomainCategory | null {
  return (
    DYNAMIC_DOMAIN_CATEGORIES.find((group) => group.domains.includes(domain)) ?? null
  );
}

export const DIFFICULTY_METADATA: Record<
  Difficulty,
  {
    artifactsRange: string;
    summary: string;
  }
> = {
  Easy: {
    artifactsRange: '2–3 artifacts',
    summary: 'Single focused misconfiguration or flaw with minimal noise.',
  },
  Medium: {
    artifactsRange: '3–5 artifacts',
    summary: 'Multi-source log and configuration correlation with routine operational traffic.',
  },
  Hard: {
    artifactsRange: '4–7 artifacts',
    summary: 'Layered multi-hop investigation with realistic distractors and service trade-offs.',
  },
  Expert: {
    artifactsRange: '5–10 artifacts',
    summary: 'Senior engineering incident across configs, telemetry, containment, and verification.',
  },
};
