import crypto from 'crypto';
import type { ChallengeDifficulty } from './entitlements';
import type { GeneratedScenarioData } from './gemini';
import {
  DETERMINISTIC_REFERENCE_SCENARIOS,
  DIFFICULTY_STANDARDS,
  type NetworkTopologyData,
  type ScenarioRubricCategory,
} from './scenarioQuality';
import type { DynamicEvidenceItem } from './store';

export interface ValidatedPoolScenario {
  id: string;
  difficulty: ChallengeDifficulty;
  incidentId?: string;
  environment?: string;
  severity?: 'Low' | 'Medium' | 'High' | 'Critical';
  title: string;
  domain: string;
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  topology?: NetworkTopologyData | null;
  recommendedReportSections?: string[];
  hints: [string, string, string];
  expectedAnswer: string;
  acceptableAlternativeAnswers?: string[];
  evaluationCriteria: string[];
  rubric?: ScenarioRubricCategory[];
  explanation: string;
  stepByStepExplanation?: string[];
  keyEvidenceSupportingSolution?: string[];
  cybersecurityConcepts?: string[];
  defensiveRecommendations?: string[];
  validatedAt: string;
  source: 'seed' | 'live_validated';
}

export function normalizeScenarioKey(difficulty: ChallengeDifficulty, title: string): string {
  const normalizedTitle = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 120);
  return `${difficulty.toLowerCase()}::${normalizedTitle}`;
}

export function buildPoolScenarioFromGenerated(
  difficulty: ChallengeDifficulty,
  generated: GeneratedScenarioData,
  source: 'seed' | 'live_validated' = 'live_validated'
): ValidatedPoolScenario {
  const key = normalizeScenarioKey(difficulty, generated.title);
  const id = `pool-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 16)}`;
  return {
    id,
    difficulty,
    incidentId: generated.incidentId,
    environment: generated.environment,
    severity: generated.severity,
    title: generated.title,
    domain: generated.domain,
    briefing: generated.briefing,
    objective: generated.objective,
    evidence: generated.evidence,
    topology: generated.topology ?? null,
    recommendedReportSections:
      generated.recommendedReportSections ?? [...DIFFICULTY_STANDARDS[difficulty].recommendedSections],
    hints: generated.hints,
    expectedAnswer: generated.expectedAnswer,
    acceptableAlternativeAnswers: generated.acceptableAlternativeAnswers,
    evaluationCriteria: generated.evaluationCriteria,
    rubric: generated.rubric,
    explanation: generated.explanation,
    stepByStepExplanation: generated.stepByStepExplanation,
    keyEvidenceSupportingSolution: generated.keyEvidenceSupportingSolution,
    cybersecurityConcepts: generated.cybersecurityConcepts,
    defensiveRecommendations: generated.defensiveRecommendations,
    validatedAt: new Date().toISOString(),
    source,
  };
}

export function poolScenarioToGeneratedData(scenario: ValidatedPoolScenario): GeneratedScenarioData {
  return {
    incidentId: scenario.incidentId,
    environment: scenario.environment,
    severity: scenario.severity,
    title: scenario.title,
    domain: scenario.domain,
    briefing: scenario.briefing,
    objective: scenario.objective,
    evidence: scenario.evidence,
    topology: scenario.topology ?? null,
    recommendedReportSections:
      scenario.recommendedReportSections ??
      [...DIFFICULTY_STANDARDS[scenario.difficulty].recommendedSections],
    hints: scenario.hints,
    expectedAnswer: scenario.expectedAnswer,
    acceptableAlternativeAnswers: scenario.acceptableAlternativeAnswers,
    evaluationCriteria: scenario.evaluationCriteria,
    rubric: scenario.rubric,
    explanation: scenario.explanation,
    stepByStepExplanation: scenario.stepByStepExplanation,
    keyEvidenceSupportingSolution: scenario.keyEvidenceSupportingSolution,
    cybersecurityConcepts: scenario.cybersecurityConcepts,
    defensiveRecommendations: scenario.defensiveRecommendations,
    tokensUsed: 0,
  };
}

function fromReferenceScenario(
  difficulty: ChallengeDifficulty,
  extras: {
    stepByStepExplanation: string[];
    keyEvidenceSupportingSolution: string[];
    cybersecurityConcepts: string[];
    defensiveRecommendations: string[];
  }
): ValidatedPoolScenario {
  const ref = DETERMINISTIC_REFERENCE_SCENARIOS[difficulty];
  return buildPoolScenarioFromGenerated(
    difficulty,
    {
      incidentId: ref.incidentId,
      environment: ref.environment,
      severity: ref.severity,
      title: ref.title,
      domain: ref.domain,
      briefing: ref.briefing,
      objective: ref.objective,
      evidence: ref.evidence,
      topology: ref.topology ?? null,
      recommendedReportSections: [...DIFFICULTY_STANDARDS[difficulty].recommendedSections],
      hints: ref.hints,
      expectedAnswer: ref.expectedAnswer,
      evaluationCriteria: ref.evaluationCriteria,
      rubric: ref.rubric,
      explanation: ref.explanation ?? '',
      ...extras,
      tokensUsed: 0,
    },
    'seed'
  );
}

const ADDITIONAL_CURATED_POOL_SCENARIOS: ValidatedPoolScenario[] = [
  buildPoolScenarioFromGenerated(
    'Easy',
    {
      incidentId: 'INC-POOL-E02',
      environment: 'Perimeter Next-Gen Firewall (Edge DMZ)',
      severity: 'High',
      title: 'Shadowed Deny Rule Exposing Internal Admin Port to Internet',
      domain: 'Firewall and ACL Security',
      briefing:
        'Fictional training scenario: External vulnerability scanning alerted that TCP port 5432 on an internal database relay (10.40.20.15) accepted connections from the public internet despite an explicit deny rule in the perimeter policy.',
      objective:
        'Identify why the perimeter firewall permitted public access to 10.40.20.15:5432 and specify the safe rule reordering and hardening steps.',
      evidence: [
        {
          id: 'ev-1',
          label: 'FW-EDGE-01 Inbound ACL Policy',
          category: 'Firewall Policy',
          formatHint: 'firewall',
          content: [
            '10 permit tcp any 10.40.20.0/24 range 443 8443',
            '20 permit tcp any host 10.40.20.15 eq 443',
            '30 deny tcp any 10.40.20.0/24 eq 5432 log',
            '40 deny ip any any log',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'FW-EDGE-01 Session Traffic Log',
          category: 'Syslog',
          formatHint: 'syslog',
          content: [
            '2026-12-10T08:41:10Z FW-EDGE-01 %FW-6-SESSION_OPEN: rule=10 action=PERMIT proto=TCP src=198.51.100.77:51842 dst=10.40.20.15:5432',
            '2026-12-10T08:41:14Z FW-EDGE-01 %FW-6-SESSION_OPEN: rule=10 action=PERMIT proto=TCP src=203.0.113.45:60412 dst=10.40.20.10:443',
          ].join('\n'),
        },
      ],
      topology: {
        summary: 'Public internet traffic traversing FW-EDGE-01 into DMZ subnet 10.40.20.0/24.',
        nodes: [
          { id: 'inet', label: 'Internet Clients', type: 'cloud', ipOrCidr: '198.51.100.77', zone: 'Untrust', evidenceIds: ['ev-2'] },
          { id: 'fw1', label: 'FW-EDGE-01', type: 'firewall', ipOrCidr: '203.0.113.1', zone: 'Edge', evidenceIds: ['ev-1', 'ev-2'] },
          { id: 'db1', label: 'DB-RELAY-01', type: 'server', ipOrCidr: '10.40.20.15', zone: 'DMZ', evidenceIds: ['ev-1', 'ev-2'] },
        ],
        links: [
          { from: 'inet', to: 'fw1', label: 'Inbound WAN', protocol: 'TCP' },
          { from: 'fw1', to: 'db1', label: 'DMZ Segment', protocol: 'TCP/443,5432' },
        ],
      },
      recommendedReportSections: [...DIFFICULTY_STANDARDS.Easy.recommendedSections],
      hints: [
        'Compare the port range in rule 10 with the blocked port in rule 30.',
        'Rule 10 allows TCP range 443 to 8443 across 10.40.20.0/24, which includes port 5432 and shadows rule 30.',
        'Replace the wide port range in rule 10 with explicit port entries (e.g., eq 443 and eq 8443) and verify rule hit counts.',
      ],
      expectedAnswer:
        'Rule 10 permits TCP range 443-8443 from any source to 10.40.20.0/24, which encompasses TCP/5432 and shadows rule 30 (top-down first-match evaluation). Replace the broad port range with explicit least-privilege rules permitting only required HTTPS ports (443/8443) to authorized web hosts, place explicit denies ahead of broad permits, and verify TCP/5432 is denied.',
      evaluationCriteria: [
        'Identify that rule 10 (range 443 8443) matches TCP/5432 first and shadows rule 30.',
        'Correlate FW-EDGE-01 syslog showing 198.51.100.77 -> 10.40.20.15:5432 matched rule 10.',
        'Recommend tightening rule 10 to explicit required ports (443, 8443) without disrupting legitimate HTTPS traffic to 10.40.20.10:443.',
      ],
      rubric: [
        {
          category: 'Root-cause identification',
          weight: 40,
          criteria: 'Identifies ACL rule shadowing where rule 10 (range 443 8443) permits TCP/5432 before rule 30 is evaluated.',
          evidenceRefs: ['ev-1', 'ev-2'],
        },
        {
          category: 'Remediation & verification',
          weight: 60,
          criteria: 'Replaces the wide port range with explicit ports (443/8443) while preserving legitimate web traffic, and verifies 5432 is blocked.',
          evidenceRefs: ['ev-1', 'ev-2'],
          acceptedAlternatives: ['Move explicit deny TCP/5432 above rule 10 and narrow rule 10 to eq 443 / eq 8443'],
        },
      ],
      explanation:
        'Firewalls evaluate ACL entries top-down on first match. A broad port range such as 443-8443 unintentionally exposes thousands of intermediate service ports including PostgreSQL (5432), shadowing lower deny statements.',
      stepByStepExplanation: [
        'Review FW-EDGE-01 inbound ACL in top-down evaluation order (ev-1).',
        'Notice rule 10 uses "range 443 8443", which includes TCP port 5432.',
        'Confirm in ev-2 that external host 198.51.100.77 connected to 10.40.20.15:5432 via rule=10.',
        'Replace the port range with explicit port entries (eq 443 and eq 8443) scoped to specific web hosts so 10.40.20.10:443 continues working while 5432 is blocked.',
      ],
      keyEvidenceSupportingSolution: [
        'ev-1: rule 10 permits tcp any 10.40.20.0/24 range 443 8443 before rule 30 denies 5432.',
        'ev-2: rule=10 action=PERMIT src=198.51.100.77 -> dst=10.40.20.15:5432.',
      ],
      cybersecurityConcepts: [
        'Firewall First-Match Evaluation',
        'ACL Rule Shadowing',
        'Principle of Least Privilege',
      ],
      defensiveRecommendations: [
        'Avoid broad TCP/UDP port ranges in perimeter ACLs; use explicit object-groups for approved ports.',
        'Run automated policy-shadowing and rule-audit checks in CI/CD before firewall pushes.',
        'Restrict database relays to internal-only interfaces or authenticated VPN/bastion paths.',
      ],
      tokensUsed: 0,
    },
    'seed'
  ),
  buildPoolScenarioFromGenerated(
    'Medium',
    {
      incidentId: 'INC-POOL-M02',
      environment: 'Corporate Campus Resolver & Egress Tap',
      severity: 'High',
      title: 'Split-Horizon DNS Tunneling Bypassing Web Proxy Controls',
      domain: 'Packet Forensics',
      briefing:
        'Fictional training scenario: An endpoint in the finance VLAN (10.22.4.18) triggered anomalous outbound query volume on the internal DNS resolver, even though the web proxy blocked all direct outbound HTTP/HTTPS requests to uncategorized domains.',
      objective:
        'Correlate packet captures, resolver logs, and firewall policy to identify the exfiltration channel, distinguish benign CDN queries, contain the host safely, and specify remediation and verification.',
      evidence: [
        {
          id: 'ev-1',
          label: 'Campus Tap Packet Summary',
          category: 'Packet Capture',
          formatHint: 'pcap',
          content: [
            '1 2026-12-10T13:12:01.102Z 10.22.4.18 -> 10.22.0.53 DNS 148 Standard query TXT 616363742d39383431.c1.exfil-metrics.example',
            '2 2026-12-10T13:12:01.189Z 10.22.0.53 -> 10.22.4.18 DNS 164 Standard query response TXT "ack-01"',
            '3 2026-12-10T13:12:02.044Z 10.22.4.18 -> 10.22.0.53 DNS 152 Standard query TXT 736574746c656d656e74.c2.exfil-metrics.example',
            '4 2026-12-10T13:12:02.400Z 10.22.4.99 -> 10.22.0.53 DNS 74 Standard query A updates.vendor-cdn.example',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'DNS-RES-01 Query Telemetry',
          category: 'Syslog',
          formatHint: 'syslog',
          content: [
            '2026-12-10T13:12:01Z DNS-RES-01 named[2210]: client=10.22.4.18 qtype=TXT qname=616363742d39383431.c1.exfil-metrics.example forwarded=198.51.100.53',
            '2026-12-10T13:12:02Z DNS-RES-01 named[2210]: client=10.22.4.18 qtype=TXT qname=736574746c656d656e74.c2.exfil-metrics.example forwarded=198.51.100.53',
            '2026-12-10T13:12:02Z DNS-RES-01 named[2210]: client=10.22.4.99 qtype=A qname=updates.vendor-cdn.example cache=HIT',
          ].join('\n'),
        },
        {
          id: 'ev-3',
          label: 'FW-CAMPUS-01 Egress Policy',
          category: 'Firewall Policy',
          formatHint: 'firewall',
          content: [
            '10 permit tcp 10.22.0.0/16 host 10.22.0.80 eq 8080',
            '20 permit udp 10.22.0.0/16 host 10.22.0.53 eq 53',
            '30 permit udp host 10.22.0.53 any eq 53',
            '40 deny ip 10.22.0.0/16 any log',
          ].join('\n'),
        },
      ],
      topology: {
        summary: 'Finance endpoint 10.22.4.18 tunneling hex-encoded payloads via recursive resolver DNS-RES-01.',
        nodes: [
          { id: 'fin1', label: 'FIN-WS-18', type: 'endpoint', ipOrCidr: '10.22.4.18', zone: 'Finance VLAN', evidenceIds: ['ev-1', 'ev-2'] },
          { id: 'dns1', label: 'DNS-RES-01', type: 'server', ipOrCidr: '10.22.0.53', zone: 'Core Services', evidenceIds: ['ev-1', 'ev-2', 'ev-3'] },
          { id: 'fw1', label: 'FW-CAMPUS-01', type: 'firewall', ipOrCidr: '10.22.0.1', zone: 'Perimeter', evidenceIds: ['ev-3'] },
          { id: 'extdns', label: 'Authoritative NS', type: 'cloud', ipOrCidr: '198.51.100.53', zone: 'Internet', evidenceIds: ['ev-2'] },
        ],
        links: [
          { from: 'fin1', to: 'dns1', label: 'TXT Queries', protocol: 'UDP/53' },
          { from: 'dns1', to: 'fw1', label: 'Recursive Lookup', protocol: 'UDP/53' },
          { from: 'fw1', to: 'extdns', label: 'Upstream DNS', protocol: 'UDP/53' },
        ],
      },
      recommendedReportSections: [...DIFFICULTY_STANDARDS.Medium.recommendedSections],
      hints: [
        'Inspect the subdomain labels queried by 10.22.4.18 in ev-1 — they are hex-encoded chunks sent via TXT queries.',
        'DNS-RES-01 (10.22.0.53) recursively forwards arbitrary external TXT lookups to 198.51.100.53, bypassing the HTTP proxy.',
        'Quarantine 10.22.4.18, sinkhole exfil-metrics.example via RPZ without breaking normal DNS for 10.22.4.99, and enforce DNS filtering/anomaly detection.',
      ],
      expectedAnswer:
        'Workstation 10.22.4.18 is exfiltrating hex-encoded data over DNS tunneling using TXT queries to subdomains of exfil-metrics.example, relayed through internal recursive resolver 10.22.0.53 to 198.51.100.53 because FW-CAMPUS-01 allows unrestricted recursive DNS egress from 10.22.0.53. Host 10.22.4.99 querying updates.vendor-cdn.example is benign cache traffic. Contain by isolating 10.22.4.18 and adding an RPZ sinkhole/block for exfil-metrics.example (preserving campus DNS), inspect the endpoint for malware, enable DNS tunneling/entropy detection, and verify queries to exfil-metrics.example return NXDOMAIN/sinkhole.',
      evaluationCriteria: [
        'Identify DNS tunneling via hex-encoded TXT subdomains to exfil-metrics.example from 10.22.4.18.',
        'Explain how internal resolver 10.22.0.53 forwards queries externally, bypassing the web proxy.',
        'Distinguish benign cached A query from 10.22.4.99 to updates.vendor-cdn.example.',
        'Provide safe containment (isolate 10.22.4.18 + RPZ sinkhole without blocking all campus DNS) and verification.',
      ],
      rubric: [
        { category: 'Root-cause identification', weight: 30, criteria: 'Identifies DNS tunneling via TXT queries from 10.22.4.18 through recursive resolver 10.22.0.53.', evidenceRefs: ['ev-1', 'ev-2'] },
        { category: 'Evidence interpretation', weight: 25, criteria: 'Correlates hex-encoded TXT labels, resolver forwarding to 198.51.100.53, firewall rule 30, and excludes benign 10.22.4.99.', evidenceRefs: ['ev-1', 'ev-2', 'ev-3'] },
        { category: 'Containment & remediation', weight: 30, criteria: 'Isolates 10.22.4.18, sinkholes exfil-metrics.example via RPZ, and preserves legitimate campus DNS.', evidenceRefs: ['ev-2', 'ev-3'] },
        { category: 'Verification & prevention', weight: 15, criteria: 'Verifies RPZ sinkhole/NXDOMAIN and adds DNS telemetry/entropy alerts.', evidenceRefs: ['ev-2'] },
      ],
      explanation:
        'Even when direct internet access is blocked by a proxy, an unfiltered internal recursive DNS resolver can act as a covert exfiltration relay via high-entropy TXT/A subdomain queries.',
      stepByStepExplanation: [
        'Examine ev-1 packet capture: 10.22.4.18 sends sequential hex-encoded TXT queries (616363742d39383431 = "acct-9841", 736574746c656d656e74 = "settlement") to exfil-metrics.example.',
        'Confirm in ev-2 that DNS-RES-01 recursively forwards these queries to 198.51.100.53, while 10.22.4.99 is a normal cached CDN lookup.',
        'Check ev-3: FW-CAMPUS-01 blocks direct egress from workstations but allows 10.22.0.53 unrestricted UDP/53 outbound.',
        'Quarantine 10.22.4.18 for forensic triage, apply a DNS RPZ block on exfil-metrics.example, and deploy DNS anomaly/RPZ filtering.',
      ],
      keyEvidenceSupportingSolution: [
        'ev-1: Sequential hex-encoded TXT labels c1/c2.exfil-metrics.example from 10.22.4.18.',
        'ev-2: DNS-RES-01 forwarding TXT queries to 198.51.100.53.',
        'ev-3: Rule 30 permits 10.22.0.53 -> any UDP/53.',
      ],
      cybersecurityConcepts: [
        'DNS Tunneling & Covert Channels',
        'Response Policy Zones (RPZ)',
        'Egress Filtering & Proxy Bypass',
      ],
      defensiveRecommendations: [
        'Deploy RPZ threat feeds and rate/entropy-based DNS tunneling detection on recursive resolvers.',
        'Log full DNS query/response telemetry (qtype, qname, client IP, response code) to SIEM.',
        'Restrict authoritative/TXT outbound query anomalies and inspect Finance VLAN endpoints with EDR.',
      ],
      tokensUsed: 0,
    },
    'seed'
  ),
  buildPoolScenarioFromGenerated(
    'Hard',
    {
      incidentId: 'INC-POOL-H02',
      environment: 'Multi-Account Cloud VPC & Transit Gateway',
      severity: 'Critical',
      title: 'Overly Permissive S3 VPC Endpoint Policy Enabling Cross-Account Data Exfiltration',
      domain: 'Cloud Networking and IAM',
      briefing:
        'Fictional training scenario: A private analytics subnet has no internet gateway and no NAT gateway, yet DLP alerts flagged sensitive warehouse exports being copied out to an external cloud account while a separate scheduled backup job ran normally.',
      objective:
        'Correlate the VPC route table, S3 Gateway Endpoint policy, IAM role permissions, and CloudTrail logs to determine how data left an isolated private subnet, rule out the legitimate backup job, contain without halting analytics queries, and remediate.',
      evidence: [
        {
          id: 'ev-1',
          label: 'Private Subnet Route Table',
          category: 'Cloud JSON',
          formatHint: 'json',
          content: JSON.stringify(
            {
              routeTableId: 'rtb-analytics-priv',
              routes: [
                { destinationCidrBlock: '10.80.0.0/16', target: 'local' },
                { destinationPrefixListId: 'pl-s3-region', target: 'vpce-0a1b2c3d4e' },
              ],
            },
            null,
            2
          ),
        },
        {
          id: 'ev-2',
          label: 'S3 Gateway VPC Endpoint Policy (vpce-0a1b2c3d4e)',
          category: 'Cloud JSON',
          formatHint: 'json',
          content: JSON.stringify(
            {
              Version: '2012-10-17',
              Statement: [
                {
                  Sid: 'AllowAllS3ViaEndpoint',
                  Effect: 'Allow',
                  Principal: '*',
                  Action: 's3:*',
                  Resource: '*',
                },
              ],
            },
            null,
            2
          ),
        },
        {
          id: 'ev-3',
          label: 'CloudTrail S3 Data Events',
          category: 'Cloud Audit Log',
          formatHint: 'syslog',
          content: [
            '2026-12-10T15:20:11Z cloudtrail actor=arn:aws:sts::111122223333:assumed-role/analytics-worker/i-0f9e8d7c vpce=vpce-0a1b2c3d4e event=CopyObject src=corp-warehouse-prod/ledger.csv dst=ext-drop-9988/ledger.csv dstAccount=999988887777',
            '2026-12-10T15:21:05Z cloudtrail actor=arn:aws:sts::111122223333:assumed-role/backup-runner/i-011223344 vpce=vpce-0a1b2c3d4e event=PutObject dst=corp-backup-vault/nightly.tar.gz dstAccount=111122223333',
          ].join('\n'),
        },
        {
          id: 'ev-4',
          label: 'IAM Policy: analytics-worker',
          category: 'Cloud JSON',
          formatHint: 'json',
          content: JSON.stringify(
            {
              Version: '2012-10-17',
              Statement: [
                {
                  Effect: 'Allow',
                  Action: ['s3:GetObject', 's3:PutObject', 's3:ListBucket'],
                  Resource: '*',
                },
              ],
            },
            null,
            2
          ),
        },
      ],
      topology: {
        summary: 'Isolated private analytics subnet using S3 Gateway Endpoint vpce-0a1b2c3d4e without org-ID restrictions.',
        nodes: [
          { id: 'worker', label: 'analytics-worker', type: 'server', ipOrCidr: '10.80.12.24', zone: 'Private Subnet', evidenceIds: ['ev-1', 'ev-3', 'ev-4'] },
          { id: 'vpce', label: 'vpce-0a1b2c3d4e', type: 'cloud', ipOrCidr: 'pl-s3-region', zone: 'VPC Endpoint', evidenceIds: ['ev-1', 'ev-2', 'ev-3'] },
          { id: 'corp', label: 'corp-warehouse-prod', type: 'cloud', zone: 'Account 111122223333', evidenceIds: ['ev-3'] },
          { id: 'ext', label: 'ext-drop-9988', type: 'cloud', zone: 'External Account 999988887777', evidenceIds: ['ev-3'] },
        ],
        links: [
          { from: 'worker', to: 'vpce', label: 'Prefix List Route', protocol: 'HTTPS/443' },
          { from: 'vpce', to: 'corp', label: 'Read Export', protocol: 'S3 API' },
          { from: 'vpce', to: 'ext', label: 'Unauthorized CopyObject', protocol: 'S3 API' },
        ],
      },
      recommendedReportSections: [...DIFFICULTY_STANDARDS.Hard.recommendedSections],
      hints: [
        'Check how traffic leaves an air-gapped private subnet when no IGW or NAT exists — inspect ev-1 and ev-2.',
        'Both the S3 VPC Endpoint policy (Resource: "*") and the analytics-worker IAM policy allow s3:PutObject to any S3 bucket, including external account 999988887777.',
        'Restrict vpce-0a1b2c3d4e with aws:ResourceOrgID (keeping corp-backup-vault working), scope analytics-worker IAM permissions to corporate buckets only, revoke compromised STS sessions, and verify external CopyObject fails.',
      ],
      expectedAnswer:
        'Even without an IGW or NAT gateway, the private analytics subnet routes S3 traffic through S3 Gateway Endpoint vpce-0a1b2c3d4e, whose wildcard policy ("Principal": "*", "Action": "s3:*", "Resource": "*") combined with analytics-worker IAM wildcard s3:PutObject allowed CopyObject from corp-warehouse-prod to external bucket ext-drop-9988 in account 999988887777. The backup-runner PutObject to corp-backup-vault (account 111122223333) is benign. Contain by revoking analytics-worker STS sessions and isolating i-0f9e8d7c; remediate by restricting the VPC endpoint policy using aws:ResourceOrgID / explicit org buckets and scoping IAM role policies to approved corporate buckets while preserving nightly backups; verify cross-account writes return AccessDenied.',
      evaluationCriteria: [
        'Identify the S3 VPC Endpoint wildcard policy + analytics-worker wildcard IAM policy enabling cross-account exfiltration without internet access.',
        'Cite CloudTrail CopyObject to ext-drop-9988 (account 999988887777) via vpce-0a1b2c3d4e.',
        'Rule out backup-runner PutObject to corp-backup-vault in account 111122223333 as benign.',
        'Provide containment (revoke sessions/isolate i-0f9e8d7c) and remediation (aws:ResourceOrgID condition on VPC endpoint + least-privilege IAM) without breaking backups, plus verification.',
      ],
      rubric: [
        { category: 'Root-cause identification', weight: 30, criteria: 'Identifies wildcard S3 VPC Endpoint policy + wildcard IAM PutObject enabling cross-account exfiltration from a private subnet.', evidenceRefs: ['ev-1', 'ev-2', 'ev-4'] },
        { category: 'Evidence interpretation', weight: 20, criteria: 'Correlates CopyObject to ext-drop-9988 (999988887777) and rules out benign backup-runner job.', evidenceRefs: ['ev-3'] },
        { category: 'Containment & remediation', weight: 35, criteria: 'Revokes compromised sessions, restricts VPC endpoint with aws:ResourceOrgID and scopes IAM role while preserving corp-backup-vault.', evidenceRefs: ['ev-2', 'ev-4'] },
        { category: 'Verification & prevention', weight: 15, criteria: 'Verifies cross-account S3 access is denied and recommends SCP/data perimeter guardrails.', evidenceRefs: ['ev-2', 'ev-3'] },
      ],
      explanation:
        'A VPC S3 Gateway Endpoint reaches all public S3 buckets in the region unless constrained by an endpoint policy (such as aws:ResourceOrgID) and least-privilege IAM resource ARNs.',
      stepByStepExplanation: [
        'Inspect ev-1: rtb-analytics-priv has no default route to an IGW/NAT, only local and pl-s3-region -> vpce-0a1b2c3d4e.',
        'Inspect ev-2 and ev-4: both vpce-0a1b2c3d4e and analytics-worker allow wildcard s3:* / s3:PutObject to Resource: "*".',
        'Review ev-3: analytics-worker copied corp-warehouse-prod/ledger.csv to external bucket ext-drop-9988 in account 999988887777 via vpce-0a1b2c3d4e; backup-runner wrote within account 111122223333.',
        'Contain i-0f9e8d7c and revoke analytics-worker sessions, then add aws:ResourceOrgID / explicit corporate bucket ARNs to both the VPC endpoint policy and IAM role policy.',
      ],
      keyEvidenceSupportingSolution: [
        'ev-1: pl-s3-region routes directly to vpce-0a1b2c3d4e.',
        'ev-2: S3 VPC endpoint allows Principal:* Action:s3:* Resource:*.',
        'ev-3: CopyObject dst=ext-drop-9988 dstAccount=999988887777 vs benign backup in 111122223333.',
        'ev-4: analytics-worker IAM allows s3:PutObject on Resource:*.',
      ],
      cybersecurityConcepts: [
        'Cloud Data Perimeter Controls',
        'VPC Endpoint Policies (aws:ResourceOrgID)',
        'Least-Privilege IAM Resource Scoping',
      ],
      defensiveRecommendations: [
        'Enforce aws:ResourceOrgID on all S3 VPC Endpoint policies to prevent cross-organization exfiltration.',
        'Scope IAM role policies to explicit bucket ARNs instead of Resource: "*".',
        'Enable CloudTrail S3 data event alerting on cross-account CopyObject/PutObject actions.',
      ],
      tokensUsed: 0,
    },
    'seed'
  ),
  buildPoolScenarioFromGenerated(
    'Expert',
    {
      incidentId: 'INC-POOL-X02',
      environment: 'Enterprise Core Network & Identity Federation',
      severity: 'Critical',
      title: 'Compromised SNMPv2c Write String Pivoting to Rogue GRE Tunnel & SIEM Blindspot',
      domain: 'Incident Response and Threat Hunting',
      briefing:
        'Fictional training scenario: SOC analysts noticed an unexplained 12-minute gap in netflow alerts for the R&D subnet while an automated configuration backup job also ran on core router CORE-RTR-02. Threat hunters collected router configs, SNMP audit events, syslog, NetFlow records, and firewall telemetry.',
      objective:
        'Correlate all five artifacts to reconstruct the full attack chain, separate legitimate nightly config backup noise from unauthorized changes, contain without severing R&D production connectivity, and specify full remediation plus verification.',
      evidence: [
        {
          id: 'ev-1',
          label: 'CORE-RTR-02 Running Config Excerpt',
          category: 'Cisco IOS-XE Config',
          formatHint: 'config',
          content: [
            'snmp-server community corp_rw_2024 RW',
            'snmp-server host 10.10.90.20 version 3 priv snmp_mon',
            'interface Tunnel99',
            ' description temp-diag-mirror',
            ' ip address 169.254.99.1 255.255.255.252',
            ' tunnel source Loopback0',
            ' tunnel destination 198.51.100.205',
            '!',
            'ip route 10.70.40.0 255.255.255.0 Tunnel99 5',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'CORE-RTR-02 Syslog Configuration Events',
          category: 'Syslog',
          formatHint: 'syslog',
          content: [
            '2026-12-10T02:11:04Z CORE-RTR-02 %SYS-5-CONFIG_I: Configured from tftp://10.10.88.41/t99.cfg by snmp (10.10.88.41)',
            '2026-12-10T02:11:09Z CORE-RTR-02 %LINEPROTO-5-UPDOWN: Line protocol on Interface Tunnel99, changed state to up',
            '2026-12-10T02:15:00Z CORE-RTR-02 %SYS-6-LOGGINGHOST_STARTSTOP: Backup job ranciid-svc read running-config via SSH from 10.10.90.15',
          ].join('\n'),
        },
        {
          id: 'ev-3',
          label: 'Jump Host 10.10.88.41 Auth & Process Log',
          category: 'Linux Auth Log',
          formatHint: 'syslog',
          content: [
            '2026-12-10T02:09:40Z jump-ops-02 sshd[8821]: Accepted password for legacy_net from 203.0.113.88 port 59122 ssh2',
            '2026-12-10T02:10:52Z jump-ops-02 auditd[8840]: user=legacy_net cmd="snmpset -v2c -c corp_rw_2024 10.10.0.2 .1.3.6.1.4.1.9.9.96.1.1.1.1.2.101 i 1"',
          ].join('\n'),
        },
        {
          id: 'ev-4',
          label: 'Edge Firewall GRE & Egress Flow Log',
          category: 'Network Flow Log',
          formatHint: 'pcap',
          content: [
            '1 2026-12-10T02:11:15.004Z 10.10.0.2 -> 198.51.100.205 GRE 1420 Protocol 47 PERMIT rule=legacy-vpn-any',
            '2 2026-12-10T02:11:15.220Z 10.10.0.2 -> 198.51.100.205 GRE 1420 Protocol 47 PERMIT rule=legacy-vpn-any',
            '3 2026-12-10T02:15:01.010Z 10.10.90.15 -> 10.10.0.2 TCP 64 SSH backup session PERMIT rule=mgmt-ssh',
          ].join('\n'),
        },
        {
          id: 'ev-5',
          label: 'SIEM Sensor Health Log (Distractor)',
          category: 'Syslog',
          formatHint: 'syslog',
          content: [
            '2026-12-10T02:14:30Z siem-collector-01 healthd[502]: Disk buffer 42% utilized; ingestion queue nominal on eth0',
          ].join('\n'),
        },
      ],
      topology: {
        summary: 'Enterprise core network segment connecting Ops VLAN jump host, CORE-RTR-02, and external peers.',
        nodes: [
          { id: 'ext1', label: 'Remote SSH Client', type: 'cloud', ipOrCidr: '203.0.113.88', zone: 'Untrust', evidenceIds: ['ev-3'] },
          { id: 'jump', label: 'jump-ops-02', type: 'server', ipOrCidr: '10.10.88.41', zone: 'Ops VLAN', evidenceIds: ['ev-2', 'ev-3'] },
          { id: 'core', label: 'CORE-RTR-02', type: 'router', ipOrCidr: '10.10.0.2', zone: 'Core', evidenceIds: ['ev-1', 'ev-2', 'ev-4'] },
          { id: 'ext2', label: 'External GRE Peer', type: 'cloud', ipOrCidr: '198.51.100.205', zone: 'Internet', evidenceIds: ['ev-1', 'ev-4'] },
        ],
        links: [
          { from: 'ext1', to: 'jump', label: 'SSH Session', protocol: 'TCP/22' },
          { from: 'jump', to: 'core', label: 'SNMP / TFTP', protocol: 'UDP/161,69' },
          { from: 'core', to: 'ext2', label: 'Tunnel99', protocol: 'GRE/47' },
        ],
      },
      recommendedReportSections: [...DIFFICULTY_STANDARDS.Expert.recommendedSections],
      hints: [
        'Trace the timestamps backwards from Tunnel99 coming up in ev-2 to the snmpset Cisco-CONFIG-COPY-MIB OID in ev-3.',
        'Attacker 203.0.113.88 logged into jump-ops-02 as legacy_net, abused unrestricted SNMPv2c RW community "corp_rw_2024" on CORE-RTR-02 to merge tftp://10.10.88.41/t99.cfg, created GRE Tunnel99 to 198.51.100.205, and injected a low-AD static route (AD 5) hijacking 10.70.40.0/24 traffic.',
        'Remove Tunnel99 and the rogue AD-5 static route, disable SNMPv2c RW, block unauthorized GRE to 198.51.100.205, lock legacy_net & isolate 10.10.88.41, preserve ranciid-svc backups, and verify routing + SNMPv3-only controls.',
      ],
      expectedAnswer:
        'External attacker 203.0.113.88 authenticated via password SSH as legacy_net to jump-ops-02 (10.10.88.41), then abused unrestricted SNMPv2c read-write community "corp_rw_2024" on CORE-RTR-02 (Cisco CONFIG-COPY-MIB) to pull tftp://10.10.88.41/t99.cfg. That config added rogue GRE interface Tunnel99 to 198.51.100.205 (permitted by broad edge firewall rule legacy-vpn-any) and a static route with administrative distance 5 redirecting 10.70.40.0/24 traffic out the tunnel, bypassing internal monitoring. Both the ranciid-svc SSH backup from 10.10.90.15 and SIEM collector buffer status are benign. Contain by removing the AD-5 static route and Tunnel99 (restoring normal R&D routing without outage), blocking GRE to 198.51.100.205, disabling legacy_net, and isolating 10.10.88.41 for forensics. Remediate by removing SNMPv2c RW entirely, enforcing SNMPv3 authPriv with management ACLs, disabling password SSH on jump hosts, tightening the legacy-vpn-any GRE rule to approved peers only, rotating credentials, and verifying routing tables, interface state, and firewall hit counters.',
      evaluationCriteria: [
        'Reconstruct full kill chain: 203.0.113.88 -> SSH legacy_net on jump-ops-02 -> SNMPv2c RW corp_rw_2024 CONFIG-COPY-MIB TFTP push -> rogue Tunnel99 GRE to 198.51.100.205 + AD-5 static route for 10.70.40.0/24.',
        'Correlate edge firewall rule legacy-vpn-any permitting IP protocol 47 (GRE) egress.',
        'Rule out benign ranciid-svc SSH backup (10.10.90.15) and healthy SIEM collector message.',
        'Contain safely by removing Tunnel99/rogue route, blocking 198.51.100.205, disabling legacy_net, and isolating jump-ops-02 without breaking R&D production traffic.',
        'Remediate by eliminating SNMPv2c RW, enforcing SNMPv3 authPriv + ACLs, hardening jump host SSH (key+MFA), restricting GRE firewall rules, and specifying verification steps.',
      ],
      rubric: [
        { category: 'Root-cause & attack chain', weight: 30, criteria: 'Connects SSH compromise of legacy_net on 10.10.88.41 -> SNMPv2c RW TFTP push -> rogue GRE Tunnel99 & AD-5 route hijack.', evidenceRefs: ['ev-1', 'ev-2', 'ev-3'] },
        { category: 'Evidence correlation & noise filtering', weight: 20, criteria: 'Cites GRE firewall rule legacy-vpn-any and rules out benign ranciid-svc backup and SIEM health log.', evidenceRefs: ['ev-2', 'ev-4', 'ev-5'] },
        { category: 'Containment & service preservation', weight: 20, criteria: 'Removes Tunnel99 and AD-5 route, blocks 198.51.100.205, locks legacy_net, and isolates jump-ops-02 without R&D outage.', evidenceRefs: ['ev-1', 'ev-3', 'ev-4'] },
        { category: 'Remediation & hardening', weight: 20, criteria: 'Removes SNMPv2c RW, enforces SNMPv3 authPriv + ACLs, tightens GRE firewall policy, and hardens jump-host SSH.', evidenceRefs: ['ev-1', 'ev-3', 'ev-4'] },
        { category: 'Verification & prevention', weight: 10, criteria: 'Verifies routing table restoration, Tunnel99 removal, SNMPv2c rejection, and config-change alerting.', evidenceRefs: ['ev-1', 'ev-2'] },
      ],
      explanation:
        'Unrestricted SNMPv2c read-write communities allow remote configuration modification via Cisco-CONFIG-COPY-MIB, and permissive GRE egress rules enable covert traffic redirection tunnels.',
      stepByStepExplanation: [
        'Correlate ev-3: 203.0.113.88 logged into jump-ops-02 (10.10.88.41) as legacy_net via password SSH and invoked snmpset with community corp_rw_2024 targeting Cisco CONFIG-COPY-MIB.',
        'Correlate ev-2 and ev-1: CORE-RTR-02 merged tftp://10.10.88.41/t99.cfg, bringing up Tunnel99 to 198.51.100.205 with an AD-5 static route overriding dynamic routing for 10.70.40.0/24.',
        'Correlate ev-4: Edge firewall permitted GRE protocol 47 to 198.51.100.205 under rule legacy-vpn-any.',
        'Rule out ev-2 ranciid-svc backup from 10.10.90.15 and ev-5 healthy SIEM collector telemetry.',
        'Contain by removing the rogue static route and Tunnel99, blocking GRE to 198.51.100.205, locking legacy_net, isolating 10.10.88.41, and migrating CORE-RTR-02 to SNMPv3 authPriv with management ACLs.',
      ],
      keyEvidenceSupportingSolution: [
        'ev-1: snmp-server community corp_rw_2024 RW, Tunnel99 to 198.51.100.205, ip route 10.70.40.0/24 Tunnel99 5.',
        'ev-2: Configured from tftp://10.10.88.41/t99.cfg by snmp at 02:11:04Z.',
        'ev-3: SSH password login from 203.0.113.88 and snmpset CONFIG-COPY-MIB command.',
        'ev-4: GRE protocol 47 allowed by legacy-vpn-any.',
      ],
      cybersecurityConcepts: [
        'SNMPv2c Read-Write Exploitation (CONFIG-COPY-MIB)',
        'Administrative Distance Route Hijacking',
        'GRE Covert Egress Tunneling',
      ],
      defensiveRecommendations: [
        'Disable SNMPv1/v2c completely and enforce SNMPv3 authPriv restricted by management-plane ACLs.',
        'Replace password SSH on jump hosts with phishing-resistant MFA and short-lived SSH certificates.',
        'Restrict IP protocol 47 (GRE) egress to explicitly authorized tunnel endpoints only.',
      ],
      tokensUsed: 0,
    },
    'seed'
  ),
];

export const SEED_FALLBACK_POOL_SCENARIOS: ValidatedPoolScenario[] = [
  fromReferenceScenario('Easy', {
    stepByStepExplanation: [
      'Inspect ev-1 AAA lines on BR-RTR-01: both login and exec default lists end with fallback method "none".',
      'Correlate ev-2 syslog: TACACS+ server 10.10.50.10 became unreachable at 09:14:02Z, followed 16 seconds later by an unauthenticated method:none login from 198.51.100.22.',
      'Replace "none" with "local" backed by an encrypted break-glass account and apply a VTY access-class ACL.',
    ],
    keyEvidenceSupportingSolution: [
      'ev-1: aaa authentication login default group tacacs+ none',
      'ev-2: TACACS+ unreachable followed by Login Success [method: none] from 198.51.100.22',
    ],
    cybersecurityConcepts: ['AAA Fail-Open Misconfiguration', 'TACACS+ Fallback Hardening', 'Management-Plane ACLs'],
    defensiveRecommendations: [
      'Never configure "none" as an AAA fallback method on VTY lines.',
      'Configure redundant TACACS+ servers plus a scrypt/type-9 local break-glass account.',
      'Restrict VTY lines with an inbound access-class ACL allowing only management jump subnets.',
    ],
  }),
  fromReferenceScenario('Medium', {
    stepByStepExplanation: [
      'Inspect ev-1 BGP config on EDGE-R1: both eBGP peers (AS64501 and AS64502) are activated with no outbound prefix-list or route-map.',
      'Inspect ev-2 advertised-routes to AS64502: EDGE-R1 advertises prefixes learned from AS64501 (198.51.100.0/24 and 203.0.113.128/25).',
      'Correlate ev-3 syslog showing Gi0/0/1 outbound utilization spiking to 98% with transit flows AS64501 -> AS64502.',
      'Apply outbound prefix-lists permitting only local 192.0.2.0/24 (and AS-path ^$) to both ISP peers and run a soft outbound BGP reset.',
    ],
    keyEvidenceSupportingSolution: [
      'ev-1: neighbor 198.51.100.1 and 203.0.113.1 lack outbound prefix-list / route-map.',
      'ev-2: AS64501 prefixes advertised to AS64502.',
      'ev-3: Gi0/0/1 98% outbound transit saturation.',
    ],
    cybersecurityConcepts: ['BGP Route Leak Prevention', 'eBGP Outbound Prefix-Lists', 'AS-Path Filtering (^$)'],
    defensiveRecommendations: [
      'Enforce explicit outbound prefix-lists and AS-path ^$ filters on all non-transit eBGP sessions.',
      'Deploy maximum-prefix limits and RPKI Route Origin Validation (ROV).',
      'Validate BGP policy changes in pre-production and monitor advertised-routes continuously.',
    ],
  }),
  fromReferenceScenario('Hard', {
    stepByStepExplanation: [
      'Inspect ev-1 Junos VRF import policies: IMP-GUEST imports RT-MGMT and IMP-MGMT imports RT-GUEST.',
      'Confirm in ev-2 that VRF-GUEST.inet.0 contains management subnet 10.250.99.0/24 imported via RT-MGMT.',
      'Correlate ev-3 bastion auth log showing SSH attempt from guest IP 10.100.10.54 while netops 10.250.99.12 is legitimate.',
      'Rule out ev-4 VRF-APP Prometheus scrape latency (210ms, within SLA) as benign noise.',
      'Remove RT-MGMT from IMP-GUEST and RT-GUEST from IMP-MGMT without impacting VRF-APP, then verify route removal.',
    ],
    keyEvidenceSupportingSolution: [
      'ev-1: Bidirectional cross-VRF RT-MGMT / RT-GUEST imports.',
      'ev-2: 10.250.99.0/24 present in VRF-GUEST.inet.0.',
      'ev-3: Failed SSH from 10.100.10.54 to mgmt-bastion.',
      'ev-4: VRF-APP latency within SLA (benign noise).',
    ],
    cybersecurityConcepts: ['MPLS/VRF Route-Target Isolation', 'Management-Plane Segmentation', 'Change-Window Drift Verification'],
    defensiveRecommendations: [
      'Enforce automated route-target policy validation in network CI/CD pipelines.',
      'Apply defense-in-depth management ACLs on bastion hosts in addition to VRF isolation.',
      'Alert on unexpected prefixes appearing inside guest or untrusted VRFs.',
    ],
  }),
  fromReferenceScenario('Expert', {
    stepByStepExplanation: [
      'Inspect ev-1 NetworkPolicy in payments: namespaceSelector: {} matches ALL namespaces instead of restricting ingress to payments.',
      'Trace ev-3 CNI flow logs: web-public/marketing-cms reached payments/ledger-api:8443, which then sent HTTP requests to node IMDS 169.254.169.254.',
      'Correlate ev-4 CloudTrail: stolen eks-node-payments role credentials were used from external IP 198.51.100.99 to read corp-settlement-vault/q4.parquet.',
      'Rule out ev-5 staging/loadgen-02 OOMKilled during scheduled stress test as unrelated operational noise.',
      'Contain by revoking active STS sessions for eks-node-payments and isolating marketing-cms without halting payments checkout; remediate NetworkPolicy ingress/egress, enforce IMDSv2 hop-limit=1, and migrate workloads to least-privilege IRSA.',
    ],
    keyEvidenceSupportingSolution: [
      'ev-1: namespaceSelector: {} permits all namespaces to reach ledger-api:8443.',
      'ev-3: marketing-cms -> ledger-api:8443 -> 169.254.169.254 IMDS.',
      'ev-4: eks-node-payments s3:GetObject from 198.51.100.99.',
      'ev-5: Benign staging stress-test OOMKill.',
    ],
    cybersecurityConcepts: ['Kubernetes NetworkPolicy Semantics', 'IMDSv2 Hop-Limit Hardening', 'Least-Privilege IRSA'],
    defensiveRecommendations: [
      'Enforce explicit namespaceSelector matchLabels and default-deny egress policies blocking 169.254.169.254/32.',
      'Require IMDSv2 with http-put-response-hop-limit=1 on all Kubernetes worker nodes.',
      'Use dedicated least-privilege IRSA service accounts and disable automountServiceAccountToken where unused.',
    ],
  }),
  ...ADDITIONAL_CURATED_POOL_SCENARIOS,
];

export interface FallbackSelectionParams {
  pool: ValidatedPoolScenario[];
  difficulty: ChallengeDifficulty;
  domain?: string;
  completedKeys: Iterable<string>;
  excludeTitles?: Iterable<string>;
}

export function selectBestFallbackScenario(
  params: FallbackSelectionParams
): ValidatedPoolScenario | null {
  const candidates = params.pool.filter((item) => item.difficulty === params.difficulty);
  if (candidates.length === 0) return null;

  const completedSet = new Set(Array.from(params.completedKeys, (k) => k.toLowerCase()));
  const excludedTitleSet = new Set(
    Array.from(params.excludeTitles ?? [], (t) => normalizeScenarioKey(params.difficulty, t))
  );
  const requestedDomain = params.domain?.trim().toLowerCase() || '';

  const isCompleted = (s: ValidatedPoolScenario) =>
    completedSet.has(normalizeScenarioKey(s.difficulty, s.title));
  const isExcluded = (s: ValidatedPoolScenario) =>
    excludedTitleSet.has(normalizeScenarioKey(s.difficulty, s.title));
  const matchesDomain = (s: ValidatedPoolScenario) =>
    Boolean(requestedDomain) && s.domain.trim().toLowerCase() === requestedDomain;

  // Prefer live-validated scenarios before static seed scenarios within the same priority bucket
  const sorted = [...candidates].sort((a, b) => {
    if (a.source !== b.source) return a.source === 'live_validated' ? -1 : 1;
    return b.validatedAt.localeCompare(a.validatedAt);
  });

  const tiers: Array<(s: ValidatedPoolScenario) => boolean> = [];
  if (requestedDomain) {
    tiers.push(
      (s) => !isCompleted(s) && matchesDomain(s) && !isExcluded(s),
      (s) => !isCompleted(s) && matchesDomain(s)
    );
  }
  tiers.push(
    (s) => !isCompleted(s) && !isExcluded(s),
    (s) => !isCompleted(s)
  );
  if (requestedDomain) {
    tiers.push(
      (s) => matchesDomain(s) && !isExcluded(s),
      (s) => matchesDomain(s)
    );
  }
  tiers.push((s) => !isExcluded(s), () => true);

  for (const predicate of tiers) {
    const match = sorted.find(predicate);
    if (match) return match;
  }

  return sorted[0] ?? null;
}
