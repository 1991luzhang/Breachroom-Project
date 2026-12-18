import type {
  Difficulty,
  DynamicEvidenceItem,
  NetworkTopologyData,
  SupportingEvidenceItem,
} from '../src/types/game';

export type AcademyTopicSlug =
  | 'aaa-tacacs-radius'
  | 'network-device-hardening'
  | 'firewall-acl-security'
  | 'vlan-vrf-layer2-security'
  | 'routing-bgp-security'
  | 'dns-tls-pki'
  | 'vulnerability-patch-management'
  | 'syslog-siem-ir'
  | 'cloud-iam-zero-trust'
  | 'kubernetes-container-security';

export interface AcademyTopicMetadata {
  order: number;
  slug: AcademyTopicSlug;
  title: string;
  shortTitle: string;
  description: string;
  focusAreas: string[];
  recommendedOrderNote: string;
}

export const ACADEMY_TOPICS: readonly AcademyTopicMetadata[] = [
  {
    order: 1,
    slug: 'aaa-tacacs-radius',
    title: 'AAA, TACACS+ and RADIUS',
    shortTitle: 'AAA, TACACS+ & RADIUS',
    description:
      'Audit device authentication, privilege escalation, accounting trails, shared secrets, and fallback misconfigurations across TACACS+, RADIUS, and local AAA.',
    focusAreas: [
      'AAA method-list ordering',
      'TACACS+ vs RADIUS authorization',
      'Shared-secret hygiene & RadSec',
      'CoA & accounting spoofing',
    ],
    recommendedOrderNote: 'Start with authentication order and fallback logic.',
  },
  {
    order: 2,
    slug: 'network-device-hardening',
    title: 'Network Device Hardening',
    shortTitle: 'Device Hardening',
    description:
      'Investigate exposed management planes, weak SNMP/SSH/VTY controls, insecure boot variables, CDP/LLDP leakage, and control-plane policing gaps.',
    focusAreas: [
      'SSH & VTY ACL restrictions',
      'SNMPv3 authPriv vs v2c',
      'Control Plane Policing (CoPP)',
      'Service minimization & boot integrity',
    ],
    recommendedOrderNote: 'Lock down management plane access before auditing services.',
  },
  {
    order: 3,
    slug: 'firewall-acl-security',
    title: 'Firewall and ACL Security',
    shortTitle: 'Firewall & ACLs',
    description:
      'Analyze rule ordering, shadowed ACEs, asymmetric routing drops, NAT order-of-operations, zone bypasses, and egress C2 filtering across multi-vendor firewalls.',
    focusAreas: [
      'First-match & rule shadowing',
      'NAT vs ACL evaluation order',
      'Stateful zone & SG/NACL asymmetry',
      'Egress filtering & implicit permits',
    ],
    recommendedOrderNote: 'Trace packet flow and interface direction first.',
  },
  {
    order: 4,
    slug: 'vlan-vrf-layer2-security',
    title: 'VLAN, VRF and Layer 2 Security',
    shortTitle: 'VLAN, VRF & L2',
    description:
      'Uncover VLAN hopping, DTP/trunk misconfigurations, ARP spoofing, DHCP starvation, STP root hijacking, and VRF route-leaking isolation failures.',
    focusAreas: [
      '802.1Q native VLAN & DTP',
      'DAI, DHCP snooping & Port Security',
      'BPDU Guard & Root Guard',
      'VRF route-target isolation',
    ],
    recommendedOrderNote: 'Verify trunk encapsulation, CAM bindings, and VRF imports.',
  },
  {
    order: 5,
    slug: 'routing-bgp-security',
    title: 'Routing and BGP Security',
    shortTitle: 'Routing & BGP',
    description:
      'Diagnose BGP prefix hijacks, route leaks, missing RPKI ROA validation, OSPF/EIGRP neighbor auth bypasses, TTL GTSM gaps, and malicious route redistribution.',
    focusAreas: [
      'BGP RPKI & prefix-list filtering',
      'OSPF/BGP peer authentication',
      'GTSM (TTL Security) & max-prefix',
      'Route leaks & redistribution loops',
    ],
    recommendedOrderNote: 'Correlate RIB/BGP tables with peer policy and RPKI state.',
  },
  {
    order: 6,
    slug: 'dns-tls-pki',
    title: 'DNS, TLS and PKI',
    shortTitle: 'DNS, TLS & PKI',
    description:
      'Investigate DNS cache poisoning, unauthorized zone transfers, DNS tunneling, expired or rogue PKI certificates, weak TLS ciphers, and mTLS validation bypasses.',
    focusAreas: [
      'DNSSEC, AXFR & split-horizon leaks',
      'DNS tunneling & NXDOMAIN anomalies',
      'TLS 1.3 / cipher suite downgrade',
      'X.509 EKU, SAN & CRL/OCSP validation',
    ],
    recommendedOrderNote: 'Inspect DNS records, trust chains, and handshake parameters.',
  },
  {
    order: 7,
    slug: 'vulnerability-patch-management',
    title: 'Vulnerability and Patch Management',
    shortTitle: 'Vuln & Patch Mgmt',
    description:
      'Triage CVEs with EPSS/KEV context, detect unpatched edge appliances, verify compensating controls, trace stalled patch pipelines, and spot dependency backdoors.',
    focusAreas: [
      'CVSS vs KEV exploitability triage',
      'Compensating controls & virtual patching',
      'Artifact tampering & unsigned packages',
      'Version skew & vulnerable daemons',
    ],
    recommendedOrderNote: 'Distinguish actively exploited assets from low-risk noise.',
  },
  {
    order: 8,
    slug: 'syslog-siem-ir',
    title: 'Syslog, SIEM and Incident Response',
    shortTitle: 'Syslog, SIEM & IR',
    description:
      'Correlate multi-timezone syslogs, detect log-forwarding blind spots, reconstruct lateral movement timelines, and validate detection engineering rules.',
    focusAreas: [
      'Timeline normalization & log gaps',
      'SIEM correlation & Sigma logic',
      'Syslog TLS/drop resilience',
      'Persistence & lateral movement triage',
    ],
    recommendedOrderNote: 'Align timestamps to UTC before linking host and network events.',
  },
  {
    order: 9,
    slug: 'cloud-iam-zero-trust',
    title: 'Cloud, IAM and Zero Trust',
    shortTitle: 'Cloud, IAM & ZT',
    description:
      'Hunt IAM privilege escalation paths, IMDSv1 SSRF exposure, over-permissive cross-account trust policies, bucket leaks, and Zero Trust policy bypasses.',
    focusAreas: [
      'IAM trust & AssumeRole chains',
      'IMDSv2 & workload identity',
      'Cloud storage & KMS boundary policy',
      'Zero Trust device/mTLS attestation',
    ],
    recommendedOrderNote: 'Trace effective permissions across Trust, Identity, and SCP.',
  },
  {
    order: 10,
    slug: 'kubernetes-container-security',
    title: 'Kubernetes and Container Security',
    shortTitle: 'Kubernetes & Containers',
    description:
      'Audit privileged pods, hostPath mounts, RBAC cluster-admin bindings, NetworkPolicy gaps, kubelet/API-server exposures, and malicious container image layers.',
    focusAreas: [
      'Pod Security & hostPath escapes',
      'RBAC escalation & serviceAccount tokens',
      'NetworkPolicy ingress/egress gaps',
      'Admission control & image provenance',
    ],
    recommendedOrderNote: 'Check Pod specs, RBAC bindings, and NetworkPolicies together.',
  },
] as const;

export const ACADEMY_TOPIC_BY_SLUG: Record<AcademyTopicSlug, AcademyTopicMetadata> =
  Object.fromEntries(ACADEMY_TOPICS.map((t) => [t.slug, t])) as Record<
    AcademyTopicSlug,
    AcademyTopicMetadata
  >;

export const ACADEMY_TOTAL_CHALLENGES = 100;
export const ACADEMY_PASSING_SCORE_PERCENT = 80;

export const ACADEMY_DIFFICULTY_ARTIFACT_LIMITS: Record<
  Difficulty,
  { min: number; max: number; label: string }
> = {
  Easy: { min: 1, max: 3, label: '1-3 artifacts · Focused root cause' },
  Medium: { min: 3, max: 5, label: '3-5 artifacts · Multi-source correlation' },
  Hard: { min: 4, max: 7, label: '4-7 artifacts · Interacting conditions' },
  Expert: { min: 5, max: 10, label: '5-10 artifacts · Multi-stage enterprise incident' },
};

export type AcademyFieldType = 'single_select' | 'multi_select';

export interface AcademyFieldOption {
  id: string;
  label: string;
  description?: string;
}

export interface AcademyInvestigationField {
  id: string;
  label: string;
  prompt: string;
  type: AcademyFieldType;
  weight: number;
  required?: boolean;
  options: AcademyFieldOption[];
  /**
   * Exact number of correct selections expected (1 for single_select, >=2 for multi_select).
   * Safe player-facing metadata that clarifies selection expectations without revealing answers.
   */
  expectedSelectionCount?: number;
}

export interface AcademyChallengeSummary {
  challengeId: string;
  incidentId: string;
  topicSlug: AcademyTopicSlug;
  topicTitle: string;
  topicOrder: number;
  orderInTopic: number;
  title: string;
  difficulty: Difficulty;
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  environment: string;
  artifactCount: number;
  estimatedMinutes: number;
  tags: string[];
  learningObjectives: string[];
  contentVersion?: string;
}

export interface AcademyChallengePublic {
  challengeId: string;
  incidentId: string;
  topicSlug: AcademyTopicSlug;
  topicTitle: string;
  topicOrder: number;
  orderInTopic: number;
  title: string;
  difficulty: Difficulty;
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  environment: string;
  estimatedMinutes: number;
  tags: string[];
  learningObjectives: string[];
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  topology: NetworkTopologyData | null;
  investigationFields: AcademyInvestigationField[];
  hintsTotal: number;
  /**
   * Intentionally omitted pre-submission to prevent answer leakage;
   * full MITRE ATT&CK mappings and references are included in solutionBreakdown after completion/unlock.
   */
  references?: Array<{ title: string; identifier: string }>;
  mitreTechniques?: string[];
  contentVersion?: string;
}

export interface AcademyCatalogResponse {
  totalChallenges: number;
  topics: AcademyTopicMetadata[];
  challenges: AcademyChallengeSummary[];
}

export interface AcademyFieldEvaluation {
  fieldId: string;
  label: string;
  earnedWeight: number;
  maxWeight: number;
  scorePercent: number;
  status: 'correct' | 'partial' | 'incorrect' | 'missing';
  feedback: string;
  critical?: boolean;
}

export interface AcademyOptionExplanation {
  optionId: string;
  label: string;
  correct: boolean;
  explanation: string;
}

export interface AcademySolutionBreakdown {
  canonicalAnswersByField: Record<string, string | string[]>;
  /**
   * Populated exclusively server-side upon challenge completion or explicit solution reveal.
   * Explains why each correct and incorrect option is right or wrong.
   */
  optionExplanationsByField?: Record<string, AcademyOptionExplanation[]>;
  incidentSummary: string;
  rootCause: string;
  supportingEvidence: SupportingEvidenceItem[];
  stepByStepWalkthrough: string[];
  containmentSteps: string[];
  remediationSteps: string[];
  verificationSteps: string[];
  keyTakeaways: string[];
  mitreTechniques: string[];
  references: Array<{ title: string; identifier: string }>;
}

export interface AcademySubmitResponse {
  challengeId: string;
  correct: boolean;
  scorePercent: number;
  passingScorePercent: number;
  criticalGateFailed?: boolean;
  criticalRequirementsFailed?: string[];
  feedbackSummary: string;
  fieldResults: AcademyFieldEvaluation[];
  whatYouGotRight: string[];
  whatYouMissed: string[];
  recommendedNextSteps: string[];
  solutionBreakdown: AcademySolutionBreakdown | null;
  evaluatedAt: string;
}

export interface AcademyRevealHintResponse {
  challengeId: string;
  hintIndex: number;
  hintText: string;
  hintsTotal: number;
}

export interface AcademyRevealSolutionResponse {
  challengeId: string;
  solutionBreakdown: AcademySolutionBreakdown;
  revealedAt: string;
}

export type AcademyChallengeStatus = 'not_started' | 'in_progress' | 'completed';

export interface AcademyAttemptSnapshot {
  attemptNumber: number;
  scorePercent: number;
  passed: boolean;
  submittedAt: string;
  answers: Record<string, string | string[]>;
  practiceMode: boolean;
}

export interface AcademyDraftState {
  answers: Record<string, string | string[]>;
  /**
   * Persisted randomized option order per field ID so option ordering remains stable
   * across retries, page refreshes, navigation, and logout/login sessions.
   */
  optionOrderByField?: Record<string, string[]>;
  notes: string;
  bookmarkedEvidenceIds: string[];
  markedLines: Record<string, number[]>;
  updatedAt: string;
  practiceMode?: boolean;
}

export interface AcademyChallengeProgress {
  uid?: string;
  challengeId: string;
  topicSlug: AcademyTopicSlug;
  status: AcademyChallengeStatus;
  completed: boolean;
  solutionViewed: boolean;
  favorite: boolean;
  attemptsCount: number;
  bestScorePercent: number;
  firstAttempt: AcademyAttemptSnapshot | null;
  bestAttempt: AcademyAttemptSnapshot | null;
  latestAttempt: AcademyAttemptSnapshot | null;
  revealedHintIndexes: number[];
  revealedHints: string[];
  draft: AcademyDraftState;
  lastPlayedAt: string;
  firstCompletedAt: string | null;
  updatedAt: string;
}

export function createEmptyAcademyProgress(
  challengeId: string,
  topicSlug: AcademyTopicSlug
): AcademyChallengeProgress {
  const now = new Date().toISOString();
  return {
    challengeId,
    topicSlug,
    status: 'not_started',
    completed: false,
    solutionViewed: false,
    favorite: false,
    attemptsCount: 0,
    bestScorePercent: 0,
    firstAttempt: null,
    bestAttempt: null,
    latestAttempt: null,
    revealedHintIndexes: [],
    revealedHints: [],
    draft: {
      answers: {},
      notes: '',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      updatedAt: now,
    },
    lastPlayedAt: now,
    firstCompletedAt: null,
    updatedAt: now,
  };
}
