import type {
  DynamicChallengePublic,
  DynamicEvidenceItem,
  DynamicInvestigationField,
  NetworkTopologyData,
  SavedChallengeSummary,
} from '../src/types/game';
import {
  GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
  GUEST_DYNAMIC_SAMPLE_INCIDENT_ID,
} from './guestEntitlements';

export const GUEST_SAMPLE_CHALLENGE_METADATA = {
  challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
  incidentId: GUEST_DYNAMIC_SAMPLE_INCIDENT_ID,
  title: 'Shadowed Split-Horizon DNS Tunneling Exfiltration',
  domain: 'DNS, Protocol Abuse and Tunneling',
  difficulty: 'Medium' as const,
  severity: 'High' as const,
  environment: 'Corporate Hybrid DNS & Egress Perimeter (10.42.0.0/16)',
  maxScore: 1000,
  hintsTotal: 3,
  hintPenaltyPerHint: 50,
  maxAttempts: 3,
  generatedAt: '2026-12-01T09:00:00.000Z',
};

export const GUEST_SAMPLE_BRIEFING =
  'Perimeter telemetry flagged sustained overnight outbound UDP/53 queries from finance workstation FIN-WKST-09 (10.42.18.44) targeting subdomains beneath cdn-metrics-sync[.]net, an unapproved external domain outside the corporate recursive resolver policy. Internal AD-integrated DNS logs, CoreDNS split-horizon zone configuration, and firewall flow captures suggest staged data exfiltration bypassing HTTPS inspection. Correlate the artifacts to determine the true exfiltration channel, corroborating evidence, and immediate containment actions.';

export const GUEST_SAMPLE_OBJECTIVE =
  'Inspect the CoreDNS forwarder config, internal DNS query log, egress firewall session ledger, and endpoint process tree to identify: (1) the exfiltration channel & policy bypass mechanism, (2) the corroborating forensic artifacts confirming staged data exfiltration, and (3) the required immediate containment & hardening actions.';

export const GUEST_SAMPLE_EVIDENCE: DynamicEvidenceItem[] = [
  {
    id: 'ev-1',
    label: 'Internal DNS Query Log (infoblox-dns01)',
    category: 'DNS Telemetry',
    sourceDevice: 'infoblox-dns01.corp.internal',
    timezone: 'UTC',
    formatHint: 'syslog',
    content: [
      '2026-12-01T02:11:04Z src=10.42.18.44 dst=10.42.2.10 qtype=TXT qname=a19f8c2d7701.telemetry-edge.corp.internal rcode=NOERROR',
      '2026-12-01T02:11:09Z src=10.42.18.44 dst=10.42.2.10 qtype=A qname=portal.corp.internal rcode=NOERROR',
      '2026-12-01T02:14:21Z src=10.42.18.44 dst=10.42.2.10 qtype=TXT qname=4a534f4e7b227461626c65223a22706179726f6c6c227d.cdn-metrics-sync.net rcode=NOERROR',
      '2026-12-01T02:14:24Z src=10.42.18.44 dst=10.42.2.10 qtype=TXT qname=736567323d414343542d393034312d42414e4b.cdn-metrics-sync.net rcode=NOERROR',
      '2026-12-01T02:14:27Z src=10.42.18.44 dst=10.42.2.10 qtype=TXT qname=736567333d46494e414c2d43484b53554d.cdn-metrics-sync.net rcode=NOERROR',
      '2026-12-01T02:15:02Z src=10.42.31.12 dst=10.42.2.10 qtype=AAAA qname=updates.vendor-backup.example rcode=NOERROR',
    ].join('\n'),
  },
  {
    id: 'ev-2',
    label: 'CoreDNS Forwarder & Resolver Policy (dns-edge01)',
    category: 'DNS Configuration',
    sourceDevice: 'dns-edge01.corp.internal',
    timezone: 'UTC',
    formatHint: 'config',
    content: [
      '.:53 {',
      '    errors',
      '    log',
      '    forward corp.internal 10.42.2.10 {',
      '        policy sequential',
      '    }',
      '    # Legacy exception retained during analytics migration:',
      '    forward cdn-metrics-sync.net 198.51.100.77 {',
      '        force_tcp',
      '        expire 10s',
      '    }',
      '    forward . 10.42.2.20 {',
      '        except corp.internal cdn-metrics-sync.net',
      '    }',
      '}',
    ].join('\n'),
  },
  {
    id: 'ev-3',
    label: 'Perimeter Firewall Flow Capture (fw-egress01)',
    category: 'Firewall Logs',
    sourceDevice: 'fw-egress01.corp.internal',
    timezone: 'UTC',
    formatHint: 'table',
    content: [
      'timestamp            | src_ip      | dst_ip        | proto | dport | action | bytes_out | rule_id',
      '2026-12-01T02:14:21Z | 10.42.18.44 | 10.42.2.10    | udp   | 53    | ALLOW  | 142       | ACL-INT-DNS',
      '2026-12-01T02:14:22Z | 10.42.2.15  | 198.51.100.77 | tcp   | 53    | ALLOW  | 318       | ACL-LEGACY-EDGE-DNS',
      '2026-12-01T02:14:25Z | 10.42.2.15  | 198.51.100.77 | tcp   | 53    | ALLOW  | 344       | ACL-LEGACY-EDGE-DNS',
      '2026-12-01T02:14:28Z | 10.42.2.15  | 198.51.100.77 | tcp   | 53    | ALLOW  | 336       | ACL-LEGACY-EDGE-DNS',
      '2026-12-01T02:15:10Z | 10.42.18.44 | 203.0.113.88  | tcp   | 443   | DENY   | 0         | ACL-BLOCK-UNAPPROVED-TLS',
    ].join('\n'),
  },
  {
    id: 'ev-4',
    label: 'Endpoint EDR Process Tree (FIN-WKST-09)',
    category: 'Endpoint Telemetry',
    sourceDevice: 'FIN-WKST-09',
    timezone: 'UTC',
    formatHint: 'json',
    content: JSON.stringify(
      {
        host: 'FIN-WKST-09',
        ip: '10.42.18.44',
        user: 'svc_payroll_sync',
        parentProcess: { pid: 4120, name: 'taskhostw.exe', commandLine: 'taskhostw.exe -Schedule' },
        childProcess: {
          pid: 6894,
          name: 'powershell.exe',
          commandLine:
            'powershell.exe -NoP -W Hidden -Enc JABkACA9ACAAWwBCAGkAdABDAG8AbgB2AGUAcgB0AGUAcgBdADoAOgBUAG8AUwB0AHIAaQBuAGcAKAAuAC4ALgApAA==',
          loadedModules: ['dnsapi.dll', 'System.Management.Automation.dll'],
        },
        accessedFile: 'C:\\Finance\\Exports\\payroll_ledger_q4.csv',
      },
      null,
      2
    ),
  },
];

export const GUEST_SAMPLE_TOPOLOGY: NetworkTopologyData = {
  summary: 'Corporate workstation DNS resolution path across internal Infoblox resolver, CoreDNS forwarder, and perimeter firewall.',
  nodes: [
    {
      id: 'wkst-fin',
      label: 'FIN-WKST-09',
      type: 'endpoint',
      zone: 'Corporate LAN',
      ipOrCidr: '10.42.18.44',
      role: 'Finance Workstation',
      evidenceIds: ['ev-1', 'ev-4'],
    },
    {
      id: 'dns-int',
      label: 'infoblox-dns01',
      type: 'server',
      zone: 'Core Services',
      ipOrCidr: '10.42.2.10',
      role: 'Internal Recursive Resolver',
      evidenceIds: ['ev-1'],
    },
    {
      id: 'dns-edge',
      label: 'dns-edge01',
      type: 'server',
      zone: 'DMZ',
      ipOrCidr: '10.42.2.15',
      role: 'Split-Horizon CoreDNS Forwarder',
      evidenceIds: ['ev-2', 'ev-3'],
    },
    {
      id: 'fw-egress',
      label: 'fw-egress01',
      type: 'firewall',
      zone: 'Perimeter',
      ipOrCidr: '10.42.0.1',
      role: 'Perimeter Firewall',
      evidenceIds: ['ev-3'],
    },
    {
      id: 'ext-ns',
      label: 'ns1.cdn-metrics-sync.net',
      type: 'cloud',
      zone: 'External Internet',
      ipOrCidr: '198.51.100.77',
      role: 'External Forwarder Target',
      evidenceIds: ['ev-2', 'ev-3'],
    },
  ],
  links: [
    {
      from: 'wkst-fin',
      to: 'dns-int',
      label: 'UDP/53',
      protocol: 'DNS/UDP 53',
    },
    {
      from: 'dns-int',
      to: 'dns-edge',
      label: 'Forwarding',
      protocol: 'DNS 53',
    },
    {
      from: 'dns-edge',
      to: 'fw-egress',
      label: 'TCP/53',
      protocol: 'DNS/TCP 53',
    },
    {
      from: 'fw-egress',
      to: 'ext-ns',
      label: 'TCP/53 Egress',
      protocol: 'DNS/TCP 53',
    },
  ],
};

export const GUEST_SAMPLE_PUBLIC_FIELDS: DynamicInvestigationField[] = [
  {
    id: 'exfil_mechanism',
    label: 'Primary Exfiltration Mechanism',
    prompt: 'Select the root exfiltration channel and policy bypass exploited in this incident.',
    type: 'single_select',
    weight: 35,
    required: true,
    expectedSelectionCount: 1,
    options: [
      {
        id: 'opt_dns_txt_forwarder',
        label: 'Hex-encoded DNS TXT tunneling routed through the legacy cdn-metrics-sync.net forwarder (TCP/53 to 198.51.100.77)',
      },
      {
        id: 'opt_https_bypass',
        label: 'Direct HTTPS TLS upload from FIN-WKST-09 to 203.0.113.88 bypassing ACL-BLOCK-UNAPPROVED-TLS',
      },
      {
        id: 'opt_aaaa_backup',
        label: 'AAAA DNS amplification originating from 10.42.31.12 toward updates.vendor-backup.example',
      },
      {
        id: 'opt_internal_txt',
        label: 'Routine internal telemetry beacons against telemetry-edge.corp.internal causing resolver cache exhaustion',
      },
    ],
  },
  {
    id: 'corroborating_artifacts',
    label: 'Corroborating Forensics Artifacts',
    prompt: 'Select ALL artifacts that directly establish staged exfiltration from FIN-WKST-09.',
    type: 'multi_select',
    weight: 35,
    required: true,
    expectedSelectionCount: 2,
    options: [
      {
        id: 'opt_hex_txt_queries',
        label: 'Hex-encoded TXT subdomain queries to cdn-metrics-sync.net from 10.42.18.44 in infoblox-dns01 logs',
      },
      {
        id: 'opt_edr_ps_payroll',
        label: 'Hidden PowerShell child process under svc_payroll_sync reading payroll_ledger_q4.csv with dnsapi.dll loaded',
      },
      {
        id: 'opt_portal_lookup',
        label: 'Single A record query from 10.42.18.44 for portal.corp.internal at 02:11:09Z',
      },
      {
        id: 'opt_denied_443',
        label: 'Blocked TCP/443 connection to 203.0.113.88 recorded by ACL-BLOCK-UNAPPROVED-TLS',
      },
    ],
  },
  {
    id: 'immediate_containment',
    label: 'Immediate Containment & Hardening',
    prompt: 'Select ALL required containment and remediation actions to stop exfiltration and eliminate the bypass path.',
    type: 'multi_select',
    weight: 30,
    required: true,
    expectedSelectionCount: 2,
    options: [
      {
        id: 'opt_isolate_and_revoke',
        label: 'Isolate FIN-WKST-09 (10.42.18.44) and rotate/disable compromised credentials for svc_payroll_sync',
      },
      {
        id: 'opt_remove_forwarder_acl',
        label: 'Remove the cdn-metrics-sync.net CoreDNS forwarder exception and revoke ACL-LEGACY-EDGE-DNS egress to 198.51.100.77',
      },
      {
        id: 'opt_open_443_rule',
        label: 'Permit TCP/443 egress from FIN-WKST-09 to 203.0.113.88 so TLS traffic does not fall back to DNS',
      },
      {
        id: 'opt_block_corp_internal',
        label: 'Disable internal forwarding to 10.42.2.10 for corp.internal to halt all local domain resolution',
      },
    ],
  },
];

export function buildGuestSamplePublicChallenge(overrides?: {
  sessionId?: string;
  expiresAt?: string;
  hintsRevealed?: number;
  revealedHints?: string[];
  attemptsUsed?: number;
  attemptsRemaining?: number;
  isReplay?: boolean;
  unrankedPractice?: boolean;
}): DynamicChallengePublic {
  return {
    sessionId: overrides?.sessionId ?? GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
    challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
    incidentId: GUEST_SAMPLE_CHALLENGE_METADATA.incidentId,
    title: GUEST_SAMPLE_CHALLENGE_METADATA.title,
    domain: GUEST_SAMPLE_CHALLENGE_METADATA.domain,
    difficulty: GUEST_SAMPLE_CHALLENGE_METADATA.difficulty,
    severity: GUEST_SAMPLE_CHALLENGE_METADATA.severity,
    environment: GUEST_SAMPLE_CHALLENGE_METADATA.environment,
    briefing: GUEST_SAMPLE_BRIEFING,
    objective: GUEST_SAMPLE_OBJECTIVE,
    evidence: GUEST_SAMPLE_EVIDENCE.map((item) => ({ ...item })),
    topology: {
      summary: GUEST_SAMPLE_TOPOLOGY.summary,
      nodes: GUEST_SAMPLE_TOPOLOGY.nodes.map((node) => ({
        ...node,
        ...(node.evidenceIds ? { evidenceIds: [...node.evidenceIds] } : {}),
      })),
      links: GUEST_SAMPLE_TOPOLOGY.links.map((link) => ({ ...link })),
    },
    investigationFields: GUEST_SAMPLE_PUBLIC_FIELDS.map((field) => ({
      ...field,
      options: field.options.map((opt) => ({ ...opt })),
    })),
    maxScore: GUEST_SAMPLE_CHALLENGE_METADATA.maxScore,
    hintsTotal: GUEST_SAMPLE_CHALLENGE_METADATA.hintsTotal,
    hintsRevealed: overrides?.hintsRevealed ?? 0,
    revealedHints: overrides?.revealedHints ?? [],
    hintPenaltyPerHint: GUEST_SAMPLE_CHALLENGE_METADATA.hintPenaltyPerHint,
    attemptsUsed: overrides?.attemptsUsed ?? 0,
    maxAttempts: GUEST_SAMPLE_CHALLENGE_METADATA.maxAttempts,
    attemptsRemaining: overrides?.attemptsRemaining ?? GUEST_SAMPLE_CHALLENGE_METADATA.maxAttempts,
    generatedAt: GUEST_SAMPLE_CHALLENGE_METADATA.generatedAt,
    expiresAt: overrides?.expiresAt ?? '2099-12-31T23:59:59.000Z',
    isOfflinePractice: true,
    savedToLibrary: true,
    isReplay: overrides?.isReplay ?? false,
    unrankedPractice: overrides?.unrankedPractice ?? false,
  };
}

export function buildGuestSampleSavedSummary(
  overrides?: Partial<SavedChallengeSummary>
): SavedChallengeSummary {
  return {
    challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
    incidentId: GUEST_SAMPLE_CHALLENGE_METADATA.incidentId,
    title: GUEST_SAMPLE_CHALLENGE_METADATA.title,
    domain: GUEST_SAMPLE_CHALLENGE_METADATA.domain,
    difficulty: GUEST_SAMPLE_CHALLENGE_METADATA.difficulty,
    severity: GUEST_SAMPLE_CHALLENGE_METADATA.severity,
    environment: GUEST_SAMPLE_CHALLENGE_METADATA.environment,
    maxScore: GUEST_SAMPLE_CHALLENGE_METADATA.maxScore,
    source: 'offline_practice',
    version: 1,
    generatedAt: GUEST_SAMPLE_CHALLENGE_METADATA.generatedAt,
    status: 'unfinished',
    solved: false,
    gaveUp: false,
    solutionUnlocked: false,
    bestScore: 0,
    bestScorePercent: 0,
    attemptsCount: 0,
    maxAttempts: GUEST_SAMPLE_CHALLENGE_METADATA.maxAttempts,
    replayCount: 0,
    hintsRevealed: 0,
    favorite: false,
    lastPlayedAt: GUEST_SAMPLE_CHALLENGE_METADATA.generatedAt,
    completedAt: null,
    hasDraft: false,
    ...overrides,
  };
}
