import { GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID } from '../shared/guestEntitlements';
import {
  GUEST_SAMPLE_BRIEFING,
  GUEST_SAMPLE_CHALLENGE_METADATA,
  GUEST_SAMPLE_EVIDENCE,
  GUEST_SAMPLE_OBJECTIVE,
  GUEST_SAMPLE_PUBLIC_FIELDS,
  GUEST_SAMPLE_TOPOLOGY,
} from '../shared/guestSamplePublic';
import {
  type DynamicFieldGradingRule,
  validateDynamicSelectionTasks,
} from './dynamicGrader';
import type { DynamicChallengeSession } from './store';

export const GUEST_SAMPLE_HINTS: [string, string, string] = [
  'Compare the subdomain labels on cdn-metrics-sync.net queries in infoblox-dns01 (ev-1) with CoreDNS forwarder exceptions in dns-edge01 (ev-2).',
  'Decode the leading hex subdomain strings (for example 4a534f4e7b227461626c65223a22706179726f6c6c227d) and inspect fw-egress01 (ev-3) for outbound TCP/53 to 198.51.100.77.',
  'Correlate the FIN-WKST-09 EDR process tree (ev-4) showing hidden PowerShell under svc_payroll_sync loading dnsapi.dll and accessing payroll_ledger_q4.csv, then contain both the host/account and the CoreDNS/ACL bypass path.',
];

export const GUEST_SAMPLE_GRADING_RULES: DynamicFieldGradingRule[] = [
  {
    fieldId: 'exfil_mechanism',
    canonicalAnswer: 'opt_dns_txt_forwarder',
    critical: true,
    correctFeedback:
      'Confirmed: the attacker bypassed blocked direct TLS egress by encoding stolen CSV chunks as hex DNS TXT queries to cdn-metrics-sync.net, which dns-edge01 forwarded over TCP/53 to 198.51.100.77.',
    missedGuidance:
      'Direct TCP/443 egress was blocked (ACL-BLOCK-UNAPPROVED-TLS). Re-examine ev-1, ev-2, and ev-3 to trace how DNS TXT queries traversed the legacy CoreDNS forwarder.',
    optionExplanations: {
      opt_dns_txt_forwarder:
        'Correct: hex-encoded TXT queries (e.g., 4a534f4e... = JSON{"table":"payroll"}) routed via dns-edge01 forwarder to 198.51.100.77 over TCP/53.',
      opt_https_bypass:
        'Incorrect: fw-egress01 explicitly logged DENY on TCP/443 to 203.0.113.88 via ACL-BLOCK-UNAPPROVED-TLS.',
      opt_aaaa_backup:
        'Incorrect: 10.42.31.12 made a single standard AAAA lookup to updates.vendor-backup.example with no chunked payload.',
      opt_internal_txt:
        'Incorrect: 10.42.18.44 querying telemetry-edge.corp.internal stayed inside the corporate zone without external egress.',
    },
  },
  {
    fieldId: 'corroborating_artifacts',
    canonicalAnswer: ['opt_hex_txt_queries', 'opt_edr_ps_payroll'],
    critical: true,
    correctFeedback:
      'Both forensic artifacts link host process execution (powershell.exe reading payroll_ledger_q4.csv with dnsapi.dll) directly to the hex-encoded external TXT queries.',
    missedGuidance:
      'Select both the DNS log evidence of hex-encoded cdn-metrics-sync.net TXT queries and the EDR evidence tying svc_payroll_sync powershell.exe to payroll_ledger_q4.csv and dnsapi.dll.',
    optionExplanations: {
      opt_hex_txt_queries:
        'Correct: three sequential hex-encoded TXT subdomains under cdn-metrics-sync.net encode JSON payroll metadata and segment checksums.',
      opt_edr_ps_payroll:
        'Correct: hidden PowerShell running under svc_payroll_sync loaded dnsapi.dll immediately while accessing payroll_ledger_q4.csv.',
      opt_portal_lookup:
        'Incorrect: portal.corp.internal A lookup at 02:11:09Z is routine internal web portal resolution.',
      opt_denied_443:
        'Incorrect: ACL-BLOCK-UNAPPROVED-TLS blocked TCP/443 to 203.0.113.88, showing HTTPS failed rather than confirming data exfiltration.',
    },
  },
  {
    fieldId: 'immediate_containment',
    canonicalAnswer: ['opt_isolate_and_revoke', 'opt_remove_forwarder_acl'],
    critical: true,
    correctFeedback:
      'Sound containment: isolating FIN-WKST-09 and rotating svc_payroll_sync halts the endpoint implant while removing the CoreDNS forwarder and ACL-LEGACY-EDGE-DNS closes the exfiltration channel.',
    missedGuidance:
      'Effective containment requires both endpoint/identity isolation (FIN-WKST-09 & svc_payroll_sync) and closing the split-horizon forwarder + firewall path to 198.51.100.77.',
    optionExplanations: {
      opt_isolate_and_revoke:
        'Correct: isolates the compromised workstation and revokes/rotates the abused service account credentials.',
      opt_remove_forwarder_acl:
        'Correct: removes the unapproved CoreDNS cdn-metrics-sync.net forwarder exception and blocks TCP/53 egress to 198.51.100.77.',
      opt_open_443_rule:
        'Incorrect: opening TCP/443 to an unapproved IP (203.0.113.88) weakens perimeter controls and aids exfiltration.',
      opt_block_corp_internal:
        'Incorrect: breaking corp.internal resolution disrupts legitimate Active Directory and enterprise services without targeting the external tunnel.',
    },
  },
];

export const GUEST_SAMPLE_EXPECTED_ANSWER =
  'Hex-encoded DNS TXT tunneling from FIN-WKST-09 (10.42.18.44) running hidden powershell.exe under svc_payroll_sync with dnsapi.dll, reading payroll_ledger_q4.csv and exfiltrating chunks through legacy CoreDNS forwarder cdn-metrics-sync.net to 198.51.100.77 over TCP/53 (ACL-LEGACY-EDGE-DNS).';

const GUEST_SAMPLE_VALIDATION = validateDynamicSelectionTasks({
  difficulty: GUEST_SAMPLE_CHALLENGE_METADATA.difficulty,
  investigationFields: GUEST_SAMPLE_PUBLIC_FIELDS,
  gradingRules: GUEST_SAMPLE_GRADING_RULES,
  evidenceTexts: GUEST_SAMPLE_EVIDENCE.map((ev) => `${ev.label}\n${ev.content}`),
});

if (!GUEST_SAMPLE_VALIDATION.valid) {
  throw new Error(
    `Predefined guest dynamic sample challenge failed validation: ${GUEST_SAMPLE_VALIDATION.issues
      .map((issue) => `${issue.code}: ${issue.message}`)
      .join('; ')}`
  );
}

export function createGuestSampleDynamicSession(params: {
  sessionId: string;
  actorSubjectKey: string;
  nowMs?: number;
  sessionTtlMs: number;
  replay?: boolean;
  hintsRevealed?: number;
}): DynamicChallengeSession {
  const nowMs = params.nowMs ?? Date.now();
  const hintsRevealed = Math.max(
    0,
    Math.min(GUEST_SAMPLE_HINTS.length, Math.round(params.hintsRevealed ?? 0))
  );
  return {
    sessionId: params.sessionId,
    challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
    runMode: params.replay ? 'replay' : 'primary',
    isReplay: Boolean(params.replay),
    generatedAt: GUEST_SAMPLE_CHALLENGE_METADATA.generatedAt,
    version: 1,
    incidentId: GUEST_SAMPLE_CHALLENGE_METADATA.incidentId,
    environment: GUEST_SAMPLE_CHALLENGE_METADATA.environment,
    severity: GUEST_SAMPLE_CHALLENGE_METADATA.severity,
    ownerType: 'guest',
    ownerId: params.actorSubjectKey,
    createdAt: nowMs,
    expiresAt: nowMs + params.sessionTtlMs,
    difficulty: GUEST_SAMPLE_CHALLENGE_METADATA.difficulty,
    domain: GUEST_SAMPLE_CHALLENGE_METADATA.domain,
    title: GUEST_SAMPLE_CHALLENGE_METADATA.title,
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
    gradingRules: GUEST_SAMPLE_GRADING_RULES.map((rule) => ({
      ...rule,
      canonicalAnswer: Array.isArray(rule.canonicalAnswer)
        ? [...rule.canonicalAnswer]
        : rule.canonicalAnswer,
      optionExplanations: { ...rule.optionExplanations },
    })),
    hints: [...GUEST_SAMPLE_HINTS] as [string, string, string],
    hintsRevealed,
    expectedAnswer: GUEST_SAMPLE_EXPECTED_ANSWER,
    evaluationCriteria: [
      'Identify hex-encoded DNS TXT tunneling through the legacy cdn-metrics-sync.net CoreDNS forwarder over TCP/53 to 198.51.100.77',
      'Correlate infoblox-dns01 hex TXT queries with FIN-WKST-09 EDR process telemetry (powershell.exe + dnsapi.dll + payroll_ledger_q4.csv)',
      'Isolate FIN-WKST-09, rotate svc_payroll_sync credentials, and remove the CoreDNS forwarder exception + ACL-LEGACY-EDGE-DNS egress',
    ],
    explanation:
      'Because perimeter firewall rule ACL-BLOCK-UNAPPROVED-TLS blocked direct HTTPS exfiltration to 203.0.113.88, the script running under svc_payroll_sync chunked payroll_ledger_q4.csv into hex-encoded DNS TXT lookups beneath cdn-metrics-sync.net. Split-horizon forwarder dns-edge01 still held a stale CoreDNS forward directive sending cdn-metrics-sync.net over TCP/53 to external resolver 198.51.100.77, permitted by ACL-LEGACY-EDGE-DNS.',
    incidentSummary:
      'Data exfiltration from finance workstation FIN-WKST-09 via hex-encoded DNS TXT tunneling exploiting a stale split-horizon CoreDNS forwarder exception and permissive perimeter DNS egress rule.',
    rootCause:
      'Legacy CoreDNS split-horizon forwarder exception for cdn-metrics-sync.net paired with ACL-LEGACY-EDGE-DNS TCP/53 egress allowed compromised service account svc_payroll_sync on FIN-WKST-09 to tunnel payroll data externally via DNS TXT queries.',
    supportingEvidence: [
      {
        evidenceId: 'ev-1',
        artifactLabel: 'Internal DNS Query Log (infoblox-dns01)',
        finding:
          'FIN-WKST-09 (10.42.18.44) issued three hex-encoded TXT queries beneath cdn-metrics-sync.net encoding JSON payroll export segments.',
        supportsConclusion: 'Establishes DNS TXT query channel and chunked data payload.',
      },
      {
        evidenceId: 'ev-2',
        artifactLabel: 'CoreDNS Forwarder & Resolver Policy (dns-edge01)',
        finding:
          'Legacy forward exception explicitly routed cdn-metrics-sync.net over TCP/53 to external server 198.51.100.77.',
        supportsConclusion: 'Explains how queries left the internal DNS tier toward an external rogue server.',
      },
      {
        evidenceId: 'ev-3',
        artifactLabel: 'Perimeter Firewall Flow Capture (fw-egress01)',
        finding:
          'ACL-LEGACY-EDGE-DNS permitted TCP/53 flows from 10.42.2.15 to 198.51.100.77 immediately after each TXT query while direct TCP/443 to 203.0.113.88 was denied.',
        supportsConclusion: 'Confirms egress path and explains why HTTPS fallback triggered DNS tunneling.',
      },
      {
        evidenceId: 'ev-4',
        artifactLabel: 'Endpoint EDR Process Tree (FIN-WKST-09)',
        finding:
          'Hidden powershell.exe under svc_payroll_sync loaded dnsapi.dll while accessing C:\\Finance\\Exports\\payroll_ledger_q4.csv.',
        supportsConclusion: 'Links endpoint compromise directly to outbound DNS queries.',
      },
    ],
    stepByStepExplanation: [
      'EDR process telemetry on FIN-WKST-09 (ev-4) reveals hidden PowerShell running under svc_payroll_sync reading payroll_ledger_q4.csv with dnsapi.dll loaded.',
      'Direct HTTPS upload attempts from 10.42.18.44 to 203.0.113.88 were blocked by fw-egress01 rule ACL-BLOCK-UNAPPROVED-TLS (ev-3).',
      'The script pivoted to encoding file chunks in hex inside DNS TXT queries toward cdn-metrics-sync.net (ev-1).',
      'CoreDNS edge forwarder dns-edge01 still contained a legacy migration exception forwarding cdn-metrics-sync.net to external IP 198.51.100.77 over force_tcp (ev-2), permitted through ACL-LEGACY-EDGE-DNS (ev-3).',
    ],
    containmentSteps: [
      'Network-isolate FIN-WKST-09 (10.42.18.44) and revoke/rotate credentials for svc_payroll_sync.',
      'Remove the cdn-metrics-sync.net forwarder block from dns-edge01 and revoke firewall rule ACL-LEGACY-EDGE-DNS to 198.51.100.77.',
    ],
    remediationSteps: [
      'Audit all CoreDNS and recursive resolver conditional forwarders to eliminate stale external exceptions.',
      'Enforce DNS firewall / RPZ inspection and alert on high-entropy or hex-encoded TXT/NULL queries.',
    ],
    keyEvidenceSupportingSolution: [
      'ev-1: Hex-encoded TXT queries to cdn-metrics-sync.net from 10.42.18.44',
      'ev-2: CoreDNS forward cdn-metrics-sync.net 198.51.100.77 force_tcp exception',
      'ev-3: fw-egress01 ALLOW TCP/53 via ACL-LEGACY-EDGE-DNS vs DENY TCP/443',
      'ev-4: powershell.exe under svc_payroll_sync accessing payroll_ledger_q4.csv with dnsapi.dll',
    ],
    cybersecurityConcepts: [
      'DNS Tunneling & Protocol Abuse',
      'Split-Horizon DNS Forwarder Hardening',
      'Egress Filtering & Defense in Depth',
      'Endpoint Process & Network Telemetry Correlation',
    ],
    defensiveRecommendations: [
      'Remove unused conditional DNS forwarders immediately after migrations and restrict external DNS egress exclusively to hardened recursive resolvers.',
      'Enable DNS query length, entropy, and record-type (TXT/NULL) anomaly detection alongside endpoint DLP monitoring for sensitive finance exports.',
    ],
    maxScore: GUEST_SAMPLE_CHALLENGE_METADATA.maxScore,
    attemptsUsed: 0,
    maxAttempts: GUEST_SAMPLE_CHALLENGE_METADATA.maxAttempts,
    bestPointsAwarded: 0,
    bestScorePercent: 0,
    statsAttemptRecorded: false,
    statsSolvedRecorded: false,
    gaveUp: false,
    servedFromFallbackPool: false,
    servedFromValidatedPool: false,
    status: 'active',
    gradingStartedAt: null,
    gradingLockExpiresAt: null,
    gradingLockId: null,
    retryCount: 0,
    cachedEvaluation: null,
  };
}
