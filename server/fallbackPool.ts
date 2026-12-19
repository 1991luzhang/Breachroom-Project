import crypto from 'crypto';
import type { ServerConfig } from './config';
import type { ChallengeDifficulty } from './entitlements';
import {
  AllModelsUnavailableError,
  classifyGeminiError,
  GlobalBudgetExceededError,
  type GeminiGateway,
  type GeneratedScenarioData,
  type GlobalBudgetGuard,
} from './gemini';
import type { StructuredLogger } from './logger';
import {
  ALL_DYNAMIC_DOMAINS,
  DETERMINISTIC_REFERENCE_SCENARIOS,
  DIFFICULTY_STANDARDS,
  type NetworkTopologyData,
  type ScenarioRubricCategory,
} from './scenarioQuality';
import type { SupportingEvidenceFinding } from './scenarioPipeline';
import { buildExpandedSeedScenarioEntries } from './seedPoolCatalog';
import { buildSeedSelectionTasks } from './seedPoolSelectionBuilder';
import type {
  DynamicFieldGradingRule,
  DynamicInvestigationField,
} from './dynamicGrader';
import {
  buildScenarioSignature,
  findDuplicateInHistory,
  type EncounterScenarioSignature,
} from '../shared/scenarioFingerprint';
import type { DynamicEvidenceItem, PersistenceStore } from './store';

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
  investigationFields?: DynamicInvestigationField[];
  gradingRules?: DynamicFieldGradingRule[];
  recommendedReportSections?: string[];
  hints: [string, string, string];
  expectedAnswer: string;
  acceptableAlternativeAnswers?: string[];
  evaluationCriteria: string[];
  rubric?: ScenarioRubricCategory[];
  explanation: string;
  incidentSummary?: string;
  rootCause?: string;
  supportingEvidence?: SupportingEvidenceFinding[];
  stepByStepExplanation?: string[];
  containmentSteps?: string[];
  remediationSteps?: string[];
  recoverySteps?: string[];
  verificationSteps?: string[];
  keyTakeaways?: string[];
  keyEvidenceSupportingSolution?: string[];
  cybersecurityConcepts?: string[];
  defensiveRecommendations?: string[];
  validatedAt: string;
  source: 'seed' | 'live_validated' | 'pregenerated';
  contentVersion?: string;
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
  source: ValidatedPoolScenario['source'] = 'live_validated',
  contentVersion = '1.0'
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
    ...(generated.investigationFields?.length
      ? { investigationFields: generated.investigationFields }
      : {}),
    ...(generated.gradingRules?.length ? { gradingRules: generated.gradingRules } : {}),
    recommendedReportSections:
      generated.recommendedReportSections ?? [...DIFFICULTY_STANDARDS[difficulty].recommendedSections],
    hints: generated.hints,
    expectedAnswer: generated.expectedAnswer,
    acceptableAlternativeAnswers: generated.acceptableAlternativeAnswers,
    evaluationCriteria: generated.evaluationCriteria,
    rubric: generated.rubric,
    explanation: generated.explanation,
    ...(generated.incidentSummary ? { incidentSummary: generated.incidentSummary } : {}),
    ...(generated.rootCause ? { rootCause: generated.rootCause } : {}),
    ...(generated.supportingEvidence?.length
      ? { supportingEvidence: generated.supportingEvidence }
      : {}),
    stepByStepExplanation: generated.stepByStepExplanation,
    ...(generated.containmentSteps?.length ? { containmentSteps: generated.containmentSteps } : {}),
    ...(generated.remediationSteps?.length ? { remediationSteps: generated.remediationSteps } : {}),
    ...(generated.recoverySteps !== undefined ? { recoverySteps: generated.recoverySteps } : {}),
    ...(generated.verificationSteps?.length
      ? { verificationSteps: generated.verificationSteps }
      : {}),
    ...(generated.keyTakeaways?.length ? { keyTakeaways: generated.keyTakeaways } : {}),
    keyEvidenceSupportingSolution: generated.keyEvidenceSupportingSolution,
    cybersecurityConcepts: generated.cybersecurityConcepts,
    defensiveRecommendations: generated.defensiveRecommendations,
    validatedAt: new Date().toISOString(),
    source,
    contentVersion,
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
    ...(scenario.investigationFields?.length
      ? { investigationFields: scenario.investigationFields }
      : {}),
    ...(scenario.gradingRules?.length ? { gradingRules: scenario.gradingRules } : {}),
    recommendedReportSections:
      scenario.recommendedReportSections ??
      [...DIFFICULTY_STANDARDS[scenario.difficulty].recommendedSections],
    hints: scenario.hints,
    expectedAnswer: scenario.expectedAnswer,
    acceptableAlternativeAnswers: scenario.acceptableAlternativeAnswers,
    evaluationCriteria: scenario.evaluationCriteria,
    rubric: scenario.rubric,
    explanation: scenario.explanation,
    ...(scenario.incidentSummary ? { incidentSummary: scenario.incidentSummary } : {}),
    ...(scenario.rootCause ? { rootCause: scenario.rootCause } : {}),
    ...(scenario.supportingEvidence?.length
      ? { supportingEvidence: scenario.supportingEvidence }
      : {}),
    stepByStepExplanation: scenario.stepByStepExplanation,
    ...(scenario.containmentSteps?.length ? { containmentSteps: scenario.containmentSteps } : {}),
    ...(scenario.remediationSteps?.length ? { remediationSteps: scenario.remediationSteps } : {}),
    ...(scenario.recoverySteps !== undefined ? { recoverySteps: scenario.recoverySteps } : {}),
    ...(scenario.verificationSteps?.length
      ? { verificationSteps: scenario.verificationSteps }
      : {}),
    ...(scenario.keyTakeaways?.length ? { keyTakeaways: scenario.keyTakeaways } : {}),
    keyEvidenceSupportingSolution: scenario.keyEvidenceSupportingSolution,
    cybersecurityConcepts: scenario.cybersecurityConcepts,
    defensiveRecommendations: scenario.defensiveRecommendations,
    tokensUsed: 0,
  };
}

function fromReferenceScenario(
  difficulty: ChallengeDifficulty,
  extras: {
    incidentSummary: string;
    rootCause: string;
    supportingEvidence: SupportingEvidenceFinding[];
    stepByStepExplanation: string[];
    containmentSteps: string[];
    remediationSteps: string[];
    recoverySteps?: string[];
    verificationSteps: string[];
    keyTakeaways: string[];
    keyEvidenceSupportingSolution: string[];
    cybersecurityConcepts: string[];
    defensiveRecommendations: string[];
  },
  contentVersion = '1.0'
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
    'seed',
    contentVersion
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
      incidentSummary:
        'Public internet host 198.51.100.77 established an inbound TCP/5432 session to internal database relay 10.40.20.15 through perimeter firewall FW-EDGE-01, while legitimate HTTPS traffic from 203.0.113.45 to 10.40.20.10:443 continued normally.',
      rootCause:
        'FW-EDGE-01 inbound rule 10 permits TCP range 443 through 8443 from any source to the entire 10.40.20.0/24 subnet. Because firewalls enforce first-match top-down evaluation and port 5432 falls inside 443–8443, rule 10 matched PostgreSQL connections and shadowed the explicit deny in rule 30.',
      supportingEvidence: [
        {
          evidenceId: 'ev-1',
          artifactLabel: 'FW-EDGE-01 Inbound ACL Policy',
          finding: 'Rule 10 allows "tcp any 10.40.20.0/24 range 443 8443" ahead of rule 30 ("deny tcp any 10.40.20.0/24 eq 5432 log").',
          supportsConclusion: 'Confirms top-down ACL shadowing because port 5432 is subsumed within the broader port range in rule 10.',
        },
        {
          evidenceId: 'ev-2',
          artifactLabel: 'FW-EDGE-01 Session Traffic Log',
          finding: 'Records PERMIT on rule=10 for external source 198.51.100.77 connecting to 10.40.20.15:5432, alongside legitimate 203.0.113.45 -> 10.40.20.10:443 traffic.',
          supportsConclusion: 'Proves that rule 10 actively permitted unauthorized database exposure and identifies legitimate HTTPS traffic that remediation must preserve.',
        },
      ],
      stepByStepExplanation: [
        'Inspect FW-EDGE-01 Inbound ACL Policy from lowest to highest sequence number to trace first-match rule evaluation.',
        'Identify that rule 10 specifies a continuous TCP port range (443–8443) across 10.40.20.0/24, which silently includes TCP/5432 before rule 30 is ever reached.',
        'Correlate with FW-EDGE-01 Session Traffic Log to verify that 198.51.100.77 -> 10.40.20.15:5432 matched rule=10 rather than hitting rule 30.',
        'Note the concurrent legitimate HTTPS connection to 10.40.20.10:443 so corrective policy changes preserve authorized web traffic.',
      ],
      containmentSteps: [
        'Insert an explicit high-priority deny for inbound TCP/5432 to 10.40.20.0/24 above rule 10 and clear active sessions from 198.51.100.77 to 10.40.20.15:5432.',
        'Audit PostgreSQL authentication logs on 10.40.20.15 to determine whether 198.51.100.77 authenticated or extracted data.',
      ],
      remediationSteps: [
        'Replace the wide port range in rule 10 with explicit service entries (eq 443 and eq 8443) scoped strictly to authorized web hosts such as 10.40.20.10.',
        'Enforce automated ACL shadow-rule analysis in network change pipelines prior to pushing firewall policy updates.',
        'Move database relay 10.40.20.15 behind an internal-only segment or authenticated bastion/VPN boundary.',
      ],
      recoverySteps: [],
      verificationSteps: [
        'Test external TCP/5432 reachability to 10.40.20.15 and confirm FW-EDGE-01 logs explicit deny hits on the database deny rule.',
        'Confirm legitimate external HTTPS traffic to 10.40.20.10:443 continues succeeding without session drops.',
      ],
      keyTakeaways: [
        'Never use broad TCP/UDP port ranges in perimeter firewall policies; explicitly enumerate approved ports and destination hosts to prevent accidental service exposure.',
        'Always evaluate firewall policies top-down for rule shadowing, since a broad permit above a specific deny silently neutralizes the deny.',
      ],
      keyEvidenceSupportingSolution: [
        'FW-EDGE-01 Inbound ACL Policy: rule 10 permits tcp any 10.40.20.0/24 range 443 8443 before rule 30 denies 5432.',
        'FW-EDGE-01 Session Traffic Log: rule=10 action=PERMIT src=198.51.100.77 -> dst=10.40.20.15:5432.',
      ],
      cybersecurityConcepts: [
        'Firewall First-Match Evaluation',
        'ACL Rule Shadowing',
        'Principle of Least Privilege',
      ],
      defensiveRecommendations: [
        'Replace the wide port range in rule 10 with explicit service entries (eq 443 and eq 8443) scoped strictly to authorized web hosts.',
        'Run automated policy-shadowing and rule-audit checks in CI/CD before firewall pushes.',
        'Restrict database relays to internal-only interfaces or authenticated VPN/bastion paths.',
      ],
      tokensUsed: 0,
    },
    'seed'
  ),
  buildPoolScenarioFromGenerated(
    'Easy',
    {
      incidentId: 'INC-POOL-E03',
      environment: 'Enterprise CI/CD Build Runner & Internal Package Registry',
      severity: 'High',
      title: 'Unpinned Caret Dependency Pulling Compromised Package Version in CI',
      domain: 'Supply Chain Security',
      briefing:
        'Fictional training scenario: Egress monitoring alerted on outbound HTTP requests from CI build runner ci-runner-04 to an unapproved external host during a routine build of the internal payments portal, while an adjacent linter package verification completed normally.',
      objective:
        'Determine how the unexpected code executed during the CI build, distinguish the benign linter check, and specify safe dependency-pinning, runner-egress, and verification controls.',
      evidence: [
        {
          id: 'ev-1',
          label: 'ci-runner-04 Build Pipeline Log',
          category: 'CI/CD Log',
          formatHint: 'syslog',
          content: [
            '2026-12-10T10:14:02Z ci-runner-04 build[4120]: Verified eslint@9.12.0 sha256=a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2 status=OK',
            '2026-12-10T10:14:05Z ci-runner-04 build[4120]: Resolved auth-token-helper@^1.4.2 -> fetched version 1.4.9 from upstream-npm.example',
            '2026-12-10T10:14:06Z ci-runner-04 build[4120]: Executing lifecycle hook postinstall in auth-token-helper@1.4.9',
            '2026-12-10T10:14:07Z ci-runner-04 curl[4158]: POST http://198.51.100.66/collect env=CI_DEPLOY_TOKEN_REF status=200',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'Payments Portal Manifest & Runner Egress Rules',
          category: 'Pipeline Config',
          formatHint: 'config',
          content: [
            'dependency: "auth-token-helper": "^1.4.2"',
            'install_command: npm install --no-audit',
            'egress_rule_10: permit tcp 10.30.10.0/24 host 10.30.0.25 eq 443 # internal registry mirror',
            'egress_rule_20: permit tcp 10.30.10.0/24 any eq 80,443 # temporary build egress',
          ].join('\n'),
        },
      ],
      topology: {
        summary: 'CI runner 10.30.10.14 installing dependencies and reaching external HTTP host 198.51.100.66.',
        nodes: [
          { id: 'runner', label: 'ci-runner-04', type: 'server', ipOrCidr: '10.30.10.14', zone: 'Build Subnet', evidenceIds: ['ev-1', 'ev-2'] },
          { id: 'mirror', label: 'Internal Registry Mirror', type: 'server', ipOrCidr: '10.30.0.25', zone: 'Core Services', evidenceIds: ['ev-2'] },
          { id: 'ext', label: 'External HTTP Endpoint', type: 'cloud', ipOrCidr: '198.51.100.66', zone: 'Internet', evidenceIds: ['ev-1'] },
        ],
        links: [
          { from: 'runner', to: 'mirror', label: 'Registry Pull', protocol: 'HTTPS/443' },
          { from: 'runner', to: 'ext', label: 'Outbound HTTP', protocol: 'HTTP/80' },
        ],
      },
      recommendedReportSections: [...DIFFICULTY_STANDARDS.Easy.recommendedSections],
      hints: [
        'Compare the manifest version range for auth-token-helper with the version actually installed in the CI log.',
        'The caret range (^1.4.2) combined with npm install allowed unreviewed version 1.4.9 to run a postinstall lifecycle script that posted CI telemetry to 198.51.100.66 via egress_rule_20.',
        'Revoke CI_DEPLOY_TOKEN_REF, pin dependencies via lockfile (npm ci --ignore-scripts), restrict runner egress to the internal registry mirror 10.30.0.25, and verify outbound HTTP to 198.51.100.66 is blocked.',
      ],
      expectedAnswer:
        'The payments portal manifest uses an unpinned caret range ("auth-token-helper": "^1.4.2") with "npm install", allowing CI runner ci-runner-04 to pull unreviewed version 1.4.9 whose postinstall lifecycle hook sent a POST request with CI_DEPLOY_TOKEN_REF to external host 198.51.100.66 over permissive egress_rule_20 (whereas eslint@9.12.0 matched its SHA-256 digest cleanly). Contain by revoking/rotating CI_DEPLOY_TOKEN_REF, blocking outbound HTTP/HTTPS to 198.51.100.66, and removing auth-token-helper@1.4.9 from caches; remediate by pinning exact versions via lockfile ("npm ci --ignore-scripts"), enforcing internal vetted registry mirror 10.30.0.25, and tightening runner egress rules; verify clean checksum builds and blocked external egress.',
      evaluationCriteria: [
        'Identify unpinned caret dependency (^1.4.2 -> 1.4.9) + npm install postinstall script + permissive egress_rule_20 enabling outbound POST to 198.51.100.66.',
        'Distinguish the verified eslint@9.12.0 package as benign.',
        'Specify safe containment (rotate CI_DEPLOY_TOKEN_REF, block 198.51.100.66) and remediation (lockfile pinning with npm ci --ignore-scripts and scoping runner egress to 10.30.0.25) plus verification.',
      ],
      rubric: [
        {
          category: 'Root-cause identification',
          weight: 40,
          criteria: 'Identifies unpinned caret range (^1.4.2) resolving 1.4.9, lifecycle postinstall execution, and permissive egress_rule_20 while excluding eslint@9.12.0.',
          evidenceRefs: ['ev-1', 'ev-2'],
        },
        {
          category: 'Remediation & verification',
          weight: 60,
          criteria: 'Rotates CI_DEPLOY_TOKEN_REF, enforces lockfile pinning (npm ci --ignore-scripts) and internal registry mirror egress while verifying external HTTP fails.',
          evidenceRefs: ['ev-1', 'ev-2'],
          acceptedAlternatives: ['Pin exact version in package.json, enforce package-lock integrity with npm ci, disable lifecycle scripts globally, and remove egress_rule_20'],
        },
      ],
      explanation:
        'Using loose semver ranges like ^1.4.2 with npm install rather than lockfile-enforced npm ci lets upstream minor/patch updates execute arbitrary postinstall lifecycle scripts inside CI runners with access to build secrets and open egress.',
      incidentSummary:
        'During a payments portal build on ci-runner-04, an unpinned dependency resolved auth-token-helper@1.4.9 and executed a postinstall script that sent CI_DEPLOY_TOKEN_REF via HTTP POST to external endpoint 198.51.100.66, while eslint@9.12.0 passed SHA-256 verification normally.',
      rootCause:
        'The build manifest specifies an unpinned caret version range ("^1.4.2") installed via "npm install" rather than lockfile-locked "npm ci --ignore-scripts", while egress_rule_20 permits unrestricted outbound HTTP/HTTPS from 10.30.10.0/24. This allowed the newly resolved 1.4.9 package to execute its postinstall hook and reach 198.51.100.66.',
      supportingEvidence: [
        {
          evidenceId: 'ev-1',
          artifactLabel: 'ci-runner-04 Build Pipeline Log',
          finding: 'Logs auth-token-helper@^1.4.2 resolving to 1.4.9, executing a postinstall lifecycle hook, and posting CI_DEPLOY_TOKEN_REF to 198.51.100.66, while eslint@9.12.0 passes SHA-256 verification.',
          supportsConclusion: 'Proves the unpinned update introduced the unexpected outbound postinstall behavior and rules out eslint@9.12.0.',
        },
        {
          evidenceId: 'ev-2',
          artifactLabel: 'Payments Portal Manifest & Runner Egress Rules',
          finding: 'Shows caret dependency "^1.4.2" installed via "npm install --no-audit" alongside temporary egress_rule_20 permitting any outbound TCP/80,443.',
          supportsConclusion: 'Explains both why version 1.4.9 was pulled automatically with lifecycle scripts enabled and why the runner could reach 198.51.100.66.',
        },
      ],
      stepByStepExplanation: [
        'Examine ci-runner-04 Build Pipeline Log chronologically and confirm eslint@9.12.0 verified cleanly before auth-token-helper@^1.4.2 resolved to version 1.4.9.',
        'Trace the 10:14:06Z postinstall lifecycle hook directly to the 10:14:07Z outbound HTTP POST from curl to 198.51.100.66 carrying CI_DEPLOY_TOKEN_REF.',
        'Inspect Payments Portal Manifest & Runner Egress Rules to correlate the unpinned caret range and npm install command with permissive egress_rule_20.',
      ],
      containmentSteps: [
        'Immediately revoke and rotate CI_DEPLOY_TOKEN_REF and any secrets exposed to ci-runner-04, and quarantine build artifacts produced by the affected run.',
        'Block outbound traffic to 198.51.100.66 and remove auth-token-helper@1.4.9 from CI caches while preserving internal registry mirror access to 10.30.0.25.',
      ],
      remediationSteps: [
        'Pin dependencies to exact vetted versions in a committed lockfile, replace "npm install" with "npm ci --ignore-scripts", and downgrade/verify auth-token-helper against a trusted checksum.',
        'Remove temporary egress_rule_20 so build subnet 10.30.10.0/24 can only pull packages from vetted internal artifact mirror 10.30.0.25:443.',
        'Enable automated SBOM integrity and unexpected lifecycle-script checks in CI before builds execute.',
      ],
      recoverySteps: [
        'Rebuild ci-runner-04 from an immutable runner image, re-run the payments portal pipeline from the clean locked commit, and verify downstream deployments.',
      ],
      verificationSteps: [
        'Run a test build using "npm ci --ignore-scripts" and confirm exact lockfile versions install with zero lifecycle hook execution.',
        'Test outbound HTTP/HTTPS from 10.30.10.14 to 198.51.100.66 and confirm the egress firewall denies it while pulls from 10.30.0.25:443 succeed.',
      ],
      keyTakeaways: [
        'Always enforce lockfile-pinned installations (npm ci) with lifecycle scripts disabled by default in CI/CD so floating version ranges cannot silently introduce unreviewed package code.',
        'Restrict build-runner network egress strictly to vetted internal artifact mirrors to prevent compromised dependencies from exfiltrating CI credentials.',
      ],
      keyEvidenceSupportingSolution: [
        'ci-runner-04 Build Pipeline Log: auth-token-helper@^1.4.2 -> 1.4.9 postinstall executing curl POST to 198.51.100.66.',
        'Payments Portal Manifest & Runner Egress Rules: unpinned caret range, npm install, and egress_rule_20 permitting any TCP/80,443.',
      ],
      cybersecurityConcepts: [
        'Software Supply Chain Security',
        'Lockfile Pinning & Lifecycle Script Hardening',
        'CI/CD Runner Egress Control',
      ],
      defensiveRecommendations: [
        'Enforce "npm ci --ignore-scripts" and lockfile integrity checks across all CI pipelines.',
        'Restrict build-runner egress strictly to vetted internal package mirrors.',
        'Use short-lived OIDC workload identity instead of static CI deployment tokens.',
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
      incidentSummary:
        'Finance workstation 10.22.4.18 exfiltrated hex-encoded accounting strings ("acct-9841", "settlement") over DNS TXT queries to exfil-metrics.example via internal recursive resolver DNS-RES-01 (10.22.0.53), bypassing corporate web proxy controls, while 10.22.4.99 performed a benign cached CDN lookup.',
      rootCause:
        'Although FW-CAMPUS-01 blocks direct internet egress from campus workstations, rule 30 permits internal resolver DNS-RES-01 (10.22.0.53) unrestricted outbound UDP/53 recursion without RPZ filtering or DNS tunneling controls. This allowed compromised endpoint 10.22.4.18 to tunnel encoded payloads through recursive TXT lookups forwarded to external nameserver 198.51.100.53.',
      supportingEvidence: [
        {
          evidenceId: 'ev-1',
          artifactLabel: 'Campus Tap Packet Summary',
          finding: 'Shows 10.22.4.18 issuing sequential hex-encoded TXT queries (c1/c2.exfil-metrics.example) receiving "ack-01" responses, whereas 10.22.4.99 queries updates.vendor-cdn.example.',
          supportsConclusion: 'Confirms active bidirectional DNS tunneling from 10.22.4.18 and distinguishes normal CDN resolution from 10.22.4.99.',
        },
        {
          evidenceId: 'ev-2',
          artifactLabel: 'DNS-RES-01 Query Telemetry',
          finding: 'Logs DNS-RES-01 recursively forwarding both TXT queries for exfil-metrics.example to external nameserver 198.51.100.53 while serving updates.vendor-cdn.example from cache.',
          supportsConclusion: 'Proves the internal recursive resolver acted as the covert egress relay out of the Finance VLAN.',
        },
        {
          evidenceId: 'ev-3',
          artifactLabel: 'FW-CAMPUS-01 Egress Policy',
          finding: 'Rule 40 blocks direct workstation egress, but rules 20 and 30 permit endpoints to query 10.22.0.53 and allow 10.22.0.53 unrestricted outbound UDP/53.',
          supportsConclusion: 'Explains why web-proxy restrictions did not stop data exfiltration over DNS.',
        },
      ],
      stepByStepExplanation: [
        'Analyze Campus Tap Packet Summary and decode the hex subdomain labels queried by 10.22.4.18 ("616363742d39383431" = "acct-9841"; "736574746c656d656e74" = "settlement") sent via TXT records.',
        'Cross-reference DNS-RES-01 Query Telemetry to confirm DNS-RES-01 forwarded those uncached TXT lookups to 198.51.100.53 while ruling out 10.22.4.99 (cache HIT for updates.vendor-cdn.example) as benign.',
        'Inspect FW-CAMPUS-01 Egress Policy to trace how rule 20 and unrestricted rule 30 enabled DNS recursion to bypass the HTTP proxy on 10.22.0.80:8080.',
      ],
      containmentSteps: [
        'Network-quarantine Finance workstation 10.22.4.18 via EDR or switch port isolation while preserving memory and disk artifacts for forensic triage.',
        'Add a Response Policy Zone (RPZ) sinkhole/NXDOMAIN block for exfil-metrics.example and block upstream DNS traffic to 198.51.100.53 without interrupting normal campus DNS resolution.',
      ],
      remediationSteps: [
        'Deploy DNS RPZ threat feeds and entropy/TXT-volume anomaly detection on DNS-RES-01 to automatically block covert tunneling domains.',
        'Forward complete DNS query and response telemetry (client IP, qtype, qname, response code) to the SIEM with alerting on high-entropy subdomain bursts.',
        'Restrict external TXT/NULL record recursion where not operationally required and enforce EDR inspection across the Finance VLAN.',
      ],
      recoverySteps: [
        'Reimage workstation 10.22.4.18 from a known-good gold image after forensic acquisition, rotate any credentials accessed from the host, and restore it to the Finance VLAN under enhanced monitoring.',
      ],
      verificationSteps: [
        'Query exfil-metrics.example from a test client against DNS-RES-01 and confirm an immediate RPZ NXDOMAIN/sinkhole response with zero forwarding to 198.51.100.53.',
        'Confirm legitimate campus DNS resolution (such as updates.vendor-cdn.example) continues functioning without latency degradation.',
      ],
      keyTakeaways: [
        'Blocking direct outbound HTTP/HTTPS does not prevent data exfiltration when internal recursive DNS resolvers can forward arbitrary external queries unchecked.',
        'Always treat DNS as an inspected egress channel by combining RPZ filtering, query-entropy monitoring, and full resolver logging.',
      ],
      keyEvidenceSupportingSolution: [
        'Campus Tap Packet Summary: Sequential hex-encoded TXT labels c1/c2.exfil-metrics.example from 10.22.4.18.',
        'DNS-RES-01 Query Telemetry: DNS-RES-01 forwarding TXT queries to 198.51.100.53.',
        'FW-CAMPUS-01 Egress Policy: Rule 30 permits 10.22.0.53 -> any UDP/53.',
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
      incidentSummary:
        'Workload analytics-worker (i-0f9e8d7c) copied corp-warehouse-prod/ledger.csv out of an isolated private subnet to external bucket ext-drop-9988 in account 999988887777 via S3 Gateway Endpoint vpce-0a1b2c3d4e, while backup-runner wrote legitimately to corp-backup-vault inside corporate account 111122223333.',
      rootCause:
        'Although the private analytics subnet lacks an internet or NAT gateway, its route table forwards regional S3 traffic to Gateway Endpoint vpce-0a1b2c3d4e, which carries a wildcard policy ("Principal": "*", "Action": "s3:*", "Resource": "*") with no organization boundary. Paired with the analytics-worker IAM role permitting s3:PutObject on Resource: "*", this allowed cross-account object exfiltration over the private AWS backbone.',
      supportingEvidence: [
        {
          evidenceId: 'ev-1',
          artifactLabel: 'Private Subnet Route Table',
          finding: 'Contains only a local VPC route and a prefix-list route (pl-s3-region) pointing to vpce-0a1b2c3d4e, with no IGW or NAT gateway.',
          supportsConclusion: 'Demonstrates that the S3 Gateway Endpoint is the sole data egress path out of the private subnet.',
        },
        {
          evidenceId: 'ev-2',
          artifactLabel: 'S3 Gateway VPC Endpoint Policy (vpce-0a1b2c3d4e)',
          finding: 'Grants Principal "*", Action "s3:*", Resource "*" without an aws:ResourceOrgID or explicit bucket restriction.',
          supportsConclusion: 'Proves the network-layer data perimeter failed to block writes to external AWS accounts.',
        },
        {
          evidenceId: 'ev-3',
          artifactLabel: 'CloudTrail S3 Data Events',
          finding: 'Logs analytics-worker executing CopyObject to external bucket ext-drop-9988 (account 999988887777) via vpce-0a1b2c3d4e, alongside benign backup-runner PutObject to corp-backup-vault (account 111122223333).',
          supportsConclusion: 'Confirms cross-account exfiltration and distinguishes the legitimate nightly backup job.',
        },
        {
          evidenceId: 'ev-4',
          artifactLabel: 'IAM Policy: analytics-worker',
          finding: 'Allows s3:GetObject, s3:PutObject, and s3:ListBucket across Resource "*".',
          supportsConclusion: 'Explains why IAM authorization permitted the role to write to an untrusted external bucket.',
        },
      ],
      stepByStepExplanation: [
        'Inspect Private Subnet Route Table to determine how data could exit an air-gapped subnet without an IGW or NAT gateway, identifying the pl-s3-region route to vpce-0a1b2c3d4e.',
        'Audit S3 Gateway VPC Endpoint Policy (vpce-0a1b2c3d4e) and IAM Policy: analytics-worker to confirm both layers grant unrestricted wildcard s3:* / s3:PutObject access across any bucket.',
        'Correlate CloudTrail S3 Data Events to confirm analytics-worker copied ledger.csv to external account 999988887777 while ruling out backup-runner writes to corporate account 111122223333 as benign.',
      ],
      containmentSteps: [
        'Revoke active STS sessions for the analytics-worker role and isolate instance i-0f9e8d7c via a restrictive security group for forensic investigation.',
        'Add an immediate aws:ResourceOrgID condition to vpce-0a1b2c3d4e so cross-organization S3 writes fail immediately while preserving internal corporate bucket operations.',
      ],
      remediationSteps: [
        'Restrict S3 Gateway VPC Endpoint Policy (vpce-0a1b2c3d4e) using aws:ResourceOrgID and explicit corporate bucket ARNs while retaining access for corp-backup-vault.',
        'Replace Resource "*" in IAM Policy: analytics-worker with least-privilege corporate warehouse bucket ARNs and remove unnecessary s3:PutObject permissions.',
        'Deploy AWS Organizations SCP data-perimeter guardrails and CloudTrail alerting on cross-account S3 CopyObject/PutObject events.',
      ],
      recoverySteps: [
        'Rebuild analytics-worker from a verified AMI after forensic inspection, re-enable scheduled analytics jobs under the least-privilege IAM role, and confirm nightly corp-backup-vault runs succeed.',
      ],
      verificationSteps: [
        'Attempt a test PutObject/CopyObject from the analytics subnet to a non-organization S3 bucket and confirm AccessDenied at the VPC endpoint policy.',
        'Verify legitimate read/write operations to corp-warehouse-prod and nightly backup-runner uploads to corp-backup-vault succeed cleanly.',
      ],
      keyTakeaways: [
        'Private subnets without internet or NAT gateways can still exfiltrate data through cloud service VPC endpoints unless endpoint policies enforce a strict data perimeter.',
        'Always combine least-privilege IAM resource ARNs with aws:ResourceOrgID conditions on VPC endpoints to prevent cross-account data exfiltration.',
      ],
      keyEvidenceSupportingSolution: [
        'Private Subnet Route Table: pl-s3-region routes directly to vpce-0a1b2c3d4e.',
        'S3 Gateway VPC Endpoint Policy (vpce-0a1b2c3d4e): allows Principal:* Action:s3:* Resource:*.',
        'CloudTrail S3 Data Events: CopyObject dst=ext-drop-9988 dstAccount=999988887777 vs benign backup in 111122223333.',
        'IAM Policy: analytics-worker: allows s3:PutObject on Resource:*.',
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
      domain: 'Incident Response and Digital Forensics',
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
          label: 'SIEM Sensor Health Log',
          category: 'Syslog',
          formatHint: 'syslog',
          content: [
            '2026-12-10T02:05:00Z siem-collector-01 healthd[502]: Heartbeat OK; syslog forwarder pipeline latency 18ms',
            '2026-12-10T02:14:30Z siem-collector-01 healthd[502]: Disk buffer 42% utilized; ingestion queue nominal on eth0',
            '2026-12-10T02:20:00Z siem-collector-01 healthd[502]: Zero dropped packets across last 15-minute collection window',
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
      incidentSummary:
        'An external attacker (203.0.113.88) compromised account legacy_net on jump-ops-02 (10.10.88.41), pushed a rogue configuration onto CORE-RTR-02 via SNMPv2c write access, and hijacked R&D subnet 10.70.40.0/24 traffic into GRE Tunnel99 toward 198.51.100.205, creating the observed NetFlow blindspot. Both the ranciid-svc SSH backup and SIEM collector health telemetry were benign.',
      rootCause:
        'Three chained security control failures enabled the hijack: password-authenticated SSH remained enabled for legacy_net on jump-ops-02, CORE-RTR-02 retained an unrestricted SNMPv2c read-write community string ("corp_rw_2024") allowing Cisco-CONFIG-COPY-MIB TFTP config merges, and the edge firewall rule legacy-vpn-any allowed unrestricted outbound GRE (IP protocol 47) to arbitrary external peers.',
      supportingEvidence: [
        {
          evidenceId: 'ev-3',
          artifactLabel: 'Jump Host 10.10.88.41 Auth & Process Log',
          finding: 'Records password SSH login by legacy_net from 203.0.113.88 at 02:09:40Z followed by snmpset using community corp_rw_2024 targeting Cisco-CONFIG-COPY-MIB on 10.10.0.2.',
          supportsConclusion: 'Establishes initial access and proves how unauthorized configuration changes were pushed to CORE-RTR-02.',
        },
        {
          evidenceId: 'ev-2',
          artifactLabel: 'CORE-RTR-02 Syslog Configuration Events',
          finding: 'Logs CORE-RTR-02 merging tftp://10.10.88.41/t99.cfg via SNMP at 02:11:04Z and bringing Tunnel99 up five seconds later, separate from the benign 02:15:00Z ranciid-svc SSH backup from 10.10.90.15.',
          supportsConclusion: 'Links the jump-host SNMP command directly to the creation of Tunnel99 and eliminates the scheduled backup job as a suspect.',
        },
        {
          evidenceId: 'ev-1',
          artifactLabel: 'CORE-RTR-02 Running Config Excerpt',
          finding: 'Contains "snmp-server community corp_rw_2024 RW", GRE Tunnel99 pointing to 198.51.100.205, and "ip route 10.70.40.0 255.255.255.0 Tunnel99 5".',
          supportsConclusion: 'Shows both the exploitable SNMPv2c RW misconfiguration and the low-administrative-distance (AD 5) static route overriding dynamic R&D routing.',
        },
        {
          evidenceId: 'ev-4',
          artifactLabel: 'Edge Firewall GRE & Egress Flow Log',
          finding: 'Shows outbound GRE (IP protocol 47) packets from 10.10.0.2 to 198.51.100.205 permitted under rule legacy-vpn-any.',
          supportsConclusion: 'Confirms why the rogue GRE exfiltration tunnel traversed the network perimeter without being blocked.',
        },
        {
          evidenceId: 'ev-5',
          artifactLabel: 'SIEM Sensor Health Log',
          finding: 'Reports nominal disk buffer (42%) and healthy ingestion queue on siem-collector-01.',
          supportsConclusion: 'Rules out SIEM sensor failure, confirming the alert gap resulted from traffic redirection rather than collector outage.',
        },
      ],
      stepByStepExplanation: [
        'Inspect CORE-RTR-02 Running Config Excerpt and CORE-RTR-02 Syslog Configuration Events to identify rogue interface Tunnel99 (to 198.51.100.205) and the AD-5 static route redirecting 10.70.40.0/24 after a TFTP config merge at 02:11:04Z.',
        'Trace the TFTP/SNMP source 10.10.88.41 back to Jump Host 10.10.88.41 Auth & Process Log to uncover the 02:09:40Z password SSH login by legacy_net from 203.0.113.88 and the subsequent Cisco-CONFIG-COPY-MIB snmpset command.',
        'Correlate Edge Firewall GRE & Egress Flow Log to confirm rule legacy-vpn-any permitted GRE protocol 47 egress to 198.51.100.205.',
        'Eliminate benign operational telemetry: the 02:15:00Z ranciid-svc read-only SSH backup from 10.10.90.15 and the nominal SIEM Sensor Health Log.',
      ],
      containmentSteps: [
        'Remove the rogue AD-5 static route for 10.70.40.0/24 and shut down/delete interface Tunnel99 on CORE-RTR-02 so R&D traffic immediately returns to legitimate dynamic routing.',
        'Block outbound GRE (IP protocol 47) to 198.51.100.205 at the edge firewall and terminate active sessions from 203.0.113.88.',
        'Disable account legacy_net and isolate jump-ops-02 (10.10.88.41) for forensic investigation while keeping legitimate ranciid-svc backups operational.',
      ],
      remediationSteps: [
        'Remove all SNMPv1/v2c read-write communities ("no snmp-server community corp_rw_2024") on CORE-RTR-02 and enforce SNMPv3 authPriv bound to an explicit management-plane ACL.',
        'Disable password SSH on all jump hosts, requiring phishing-resistant MFA and short-lived SSH certificates, and remove legacy accounts.',
        'Replace the permissive legacy-vpn-any firewall rule with peer-specific GRE/IPsec rules restricted to approved tunnel endpoints.',
        'Enable real-time SIEM alerting on router %SYS-5-CONFIG_I events, new tunnel interfaces, and unexpected static route insertions.',
      ],
      recoverySteps: [
        'Confirm R&D 10.70.40.0/24 flows return to normal dynamic paths and NetFlow telemetry resumes across core monitors.',
        'Rebuild jump-ops-02 from a trusted hardened image, rotate all network device credentials accessible from the jump host, and verify ranciid-svc configuration archival.',
      ],
      verificationSteps: [
        'Run "show ip route 10.70.40.0" and "show ip interface brief" on CORE-RTR-02 to confirm Tunnel99 is absent and dynamic routing is restored.',
        'Verify SNMPv2c queries against CORE-RTR-02 time out while authorized SNMPv3 authPriv polling from 10.10.90.20 succeeds.',
        'Confirm edge firewall logs deny any unauthorized GRE protocol 47 traffic to 198.51.100.205.',
      ],
      keyTakeaways: [
        'SNMPv2c read-write access is equivalent to administrative shell access on network infrastructure because MIBs like Cisco-CONFIG-COPY-MIB allow arbitrary configuration merges.',
        'Always restrict tunneling protocols such as GRE (IP protocol 47) at the perimeter to explicitly enumerated peers so compromised routers cannot divert traffic past internal monitoring.',
      ],
      keyEvidenceSupportingSolution: [
        'CORE-RTR-02 Running Config Excerpt: snmp-server community corp_rw_2024 RW, Tunnel99 to 198.51.100.205, ip route 10.70.40.0/24 Tunnel99 5.',
        'CORE-RTR-02 Syslog Configuration Events: Configured from tftp://10.10.88.41/t99.cfg by snmp at 02:11:04Z.',
        'Jump Host 10.10.88.41 Auth & Process Log: SSH password login from 203.0.113.88 and snmpset CONFIG-COPY-MIB command.',
        'Edge Firewall GRE & Egress Flow Log: GRE protocol 47 allowed by legacy-vpn-any.',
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
    'seed',
    '2.0'
  ),
];

const BASE_SEED_FALLBACK_POOL_SCENARIOS: ValidatedPoolScenario[] = [
  fromReferenceScenario('Easy', {
    incidentSummary:
      'During a TACACS+ reachability outage on branch router BR-RTR-01, external source 198.51.100.22 gained unauthenticated privilege-15 SSH access as user ops_temp via AAA fallback method "none".',
    rootCause:
      'BR-RTR-01 is configured with "aaa authentication login default group tacacs+ none" and "aaa authorization exec default group tacacs+ none", with no VTY access-class ACL. When TACACS+ server CORP-ISE-01 (10.10.50.10) became unreachable, Cisco IOS-XE fell back sequentially to method "none", bypassing authentication and granting full exec access without password verification.',
    supportingEvidence: [
      {
        evidenceId: 'ev-1',
        artifactLabel: 'BR-RTR-01 Running AAA Config',
        finding: 'Configures "group tacacs+ none" on both login authentication and exec authorization default lists and lacks an inbound VTY access-class ACL.',
        supportsConclusion: 'Reveals the fail-open AAA fallback misconfiguration and unrestricted VTY exposure.',
      },
      {
        evidenceId: 'ev-2',
        artifactLabel: 'BR-RTR-01 Syslog Auth Events',
        finding: 'Logs TACACS+ server 10.10.50.10 unreachable at 09:14:02Z, followed 16 seconds later by LOGIN_SUCCESS for ops_temp from 198.51.100.22 with [method: none].',
        supportsConclusion: 'Directly proves that the TACACS+ link flap triggered the fail-open authentication bypass.',
      },
    ],
    stepByStepExplanation: [
      'Inspect BR-RTR-01 Running AAA Config to examine the default authentication and exec authorization method lists applied to line vty 0 4.',
      'Identify that both method lists end with "none", which instructs IOS-XE to skip credential checks whenever the TACACS+ group is unreachable, and note the absence of a VTY access-class ACL.',
      'Correlate timestamps in BR-RTR-01 Syslog Auth Events to confirm that 10.10.50.10 became unreachable at 09:14:02Z immediately before 198.51.100.22 authenticated via [method: none] at 09:14:18Z.',
    ],
    containmentSteps: [
      'Terminate active VTY sessions from 198.51.100.22 and immediately apply an inbound VTY access-class ACL permitting SSH only from trusted management subnets.',
      'Audit BR-RTR-01 running configuration and accounting logs for any unauthorized changes made by ops_temp.',
    ],
    remediationSteps: [
      'Replace fallback method "none" with "local" on both "aaa authentication login default" and "aaa authorization exec default" backed by a strong scrypt (type-9) break-glass account.',
      'Configure a redundant secondary TACACS+ server in the AAA group so a single link flap does not force local fallback.',
      'Maintain a strict VTY management-plane access-class ACL blocking untrusted external sources.',
    ],
    recoverySteps: [
      'Restore connectivity to CORP-ISE-01 (10.10.50.10), rotate any local or TACACS+ secrets exposed during the session, and diff BR-RTR-01 against its golden configuration backup.',
    ],
    verificationSteps: [
      'Confirm "show running-config | include aaa" shows "group tacacs+ local" with zero "none" fallback methods.',
      'Test SSH authentication during a simulated TACACS+ outage to verify valid local break-glass credentials are required and invalid logins are rejected.',
    ],
    keyTakeaways: [
      'Never configure "none" as an AAA fallback method on network infrastructure; fail-open authentication turns transient network outages into instant administrative compromises.',
      'Pair centralized AAA redundancy with strong local break-glass credentials and VTY management-plane ACLs for defense in depth.',
    ],
    keyEvidenceSupportingSolution: [
      'BR-RTR-01 Running AAA Config: aaa authentication login default group tacacs+ none',
      'BR-RTR-01 Syslog Auth Events: TACACS+ unreachable followed by Login Success [method: none] from 198.51.100.22',
    ],
    cybersecurityConcepts: ['AAA Fail-Open Misconfiguration', 'TACACS+ Fallback Hardening', 'Management-Plane ACLs'],
    defensiveRecommendations: [
      'Never configure "none" as an AAA fallback method on VTY lines.',
      'Configure redundant TACACS+ servers plus a scrypt/type-9 local break-glass account.',
      'Restrict VTY lines with an inbound access-class ACL allowing only management jump subnets.',
    ],
  }),
  fromReferenceScenario('Medium', {
    incidentSummary:
      'Dual-homed enterprise edge router EDGE-R1 (AS65100) leaked prefixes learned from ISP-A (AS64501) outbound to ISP-B (AS64502), turning AS65100 into an unintended transit AS and saturating Gi0/0/1 at 98% utilization.',
    rootCause:
      'EDGE-R1 activates eBGP neighbors 198.51.100.1 (AS64501) and 203.0.113.1 (AS64502) under IPv4 unicast without outbound prefix-list, route-map, or AS-path (^$) filtering. By default in BGP, a router re-advertises best paths learned from one eBGP peer to another unless explicitly constrained.',
    supportingEvidence: [
      {
        evidenceId: 'ev-1',
        artifactLabel: 'EDGE-R1 BGP Configuration',
        finding: 'Activates both eBGP peers 198.51.100.1 and 203.0.113.1 with no outbound prefix-list, route-map, or filter-list.',
        supportsConclusion: 'Identifies the missing outbound eBGP routing policy that enabled route re-advertisement.',
      },
      {
        evidenceId: 'ev-2',
        artifactLabel: 'Advertised Routes to AS64502',
        finding: 'Shows EDGE-R1 advertising external prefixes 198.51.100.0/24 and 203.0.113.128/25 (AS-paths starting with 64501) to AS64502 alongside local 192.0.2.0/24.',
        supportsConclusion: 'Directly proves AS65100 is leaking AS64501 routes to AS64502.',
      },
      {
        evidenceId: 'ev-3',
        artifactLabel: 'WAN Interface Utilization Log',
        finding: 'Records Gi0/0/1 outbound utilization hitting 98% with transit flows AS64501 -> AS64502 35 seconds after peer 203.0.113.1 came up.',
        supportsConclusion: 'Confirms operational bandwidth saturation caused directly by the BGP route leak.',
      },
    ],
    stepByStepExplanation: [
      'Review EDGE-R1 BGP Configuration and note that AS65100 originates only 192.0.2.0/24 yet peers with two upstream ISPs (AS64501 and AS64502) without any outbound route filtering.',
      'Examine Advertised Routes to AS64502 to confirm EDGE-R1 is advertising AS64501-learned prefixes (198.51.100.0/24 and 203.0.113.128/25) to 203.0.113.1.',
      'Correlate WAN Interface Utilization Log timestamps showing Gi0/0/1 saturating to 98% immediately after neighbor 203.0.113.1 established.',
    ],
    containmentSteps: [
      'Apply an outbound prefix-list permitting only local 192.0.2.0/24 (and/or AS-path filter ^$) to both eBGP neighbors and execute a non-disruptive soft outbound reset ("clear bgp ipv4 unicast * soft out") to withdraw leaked routes immediately.',
    ],
    remediationSteps: [
      'Standardize explicit outbound prefix-lists and AS-path ^$ filters on every non-transit enterprise eBGP session.',
      'Configure inbound maximum-prefix limits and RPKI Route Origin Validation (ROV) on upstream BGP peers.',
      'Enforce pre-deployment BGP policy validation in CI/CD so new eBGP neighbors cannot be activated without explicit export policies.',
    ],
    recoverySteps: [],
    verificationSteps: [
      'Run "show bgp ipv4 unicast neighbors 203.0.113.1 advertised-routes" and verify only 192.0.2.0/24 is advertised to both ISPs.',
      'Monitor Gi0/0/1 interface utilization to confirm transit flows cease and WAN bandwidth returns to baseline.',
    ],
    keyTakeaways: [
      'Dual-homed enterprise networks must always apply explicit outbound prefix-lists and local-only AS-path (^$) filters to prevent accidental BGP route leaks.',
      'Use soft outbound BGP reconfiguration rather than hard session resets to withdraw leaked prefixes without dropping legitimate connectivity.',
    ],
    keyEvidenceSupportingSolution: [
      'EDGE-R1 BGP Configuration: neighbor 198.51.100.1 and 203.0.113.1 lack outbound prefix-list / route-map.',
      'Advertised Routes to AS64502: AS64501 prefixes advertised to AS64502.',
      'WAN Interface Utilization Log: Gi0/0/1 98% outbound transit saturation.',
    ],
    cybersecurityConcepts: ['BGP Route Leak Prevention', 'eBGP Outbound Prefix-Lists', 'AS-Path Filtering (^$)'],
    defensiveRecommendations: [
      'Enforce explicit outbound prefix-lists and AS-path ^$ filters on all non-transit eBGP sessions.',
      'Deploy maximum-prefix limits and RPKI Route Origin Validation (ROV).',
      'Validate BGP policy changes in pre-production and monitor advertised-routes continuously.',
    ],
  }),
  fromReferenceScenario('Hard', {
    incidentSummary:
      'A post-change bidirectional route-target import error on PE-LEAF-01 leaked management subnet 10.250.99.0/24 into VRF-GUEST, allowing guest host 10.100.10.54 to probe SSH on mgmt-bastion, while the VRF-APP Prometheus latency message was benign operational noise.',
    rootCause:
      'On PE-LEAF-01, Junos policy-statement IMP-GUEST imports community RT-MGMT and policy-statement IMP-MGMT imports community RT-GUEST. Importing each other’s route targets collapsed Layer 3 VRF isolation between the untrusted guest tenant (10.100.10.0/24) and the out-of-band management plane (10.250.99.0/24).',
    supportingEvidence: [
      {
        evidenceId: 'ev-1',
        artifactLabel: 'PE-LEAF-01 VRF Config (Junos)',
        finding: 'IMP-GUEST accepts [ RT-GUEST RT-MGMT ] and IMP-MGMT accepts [ RT-MGMT RT-GUEST ].',
        supportsConclusion: 'Pinpoints the bidirectional route-target misconfiguration breaking VRF segmentation.',
      },
      {
        evidenceId: 'ev-2',
        artifactLabel: 'PE-LEAF-01 VRF Routing Table',
        finding: 'Shows 10.250.99.0/24 installed inside VRF-GUEST.inet.0 as a BGP route imported via community RT-MGMT.',
        supportsConclusion: 'Proves the policy error actively leaked management routes into the guest VRF.',
      },
      {
        evidenceId: 'ev-3',
        artifactLabel: 'MGMT Bastion Auth Log',
        finding: 'Logs failed SSH password login from guest IP 10.100.10.54 alongside legitimate key-based SSH access by netops from 10.250.99.12.',
        supportsConclusion: 'Confirms live cross-VRF reachability from the guest subnet to the management bastion and identifies authorized management access to preserve.',
      },
      {
        evidenceId: 'ev-4',
        artifactLabel: 'VRF-APP Health Monitor',
        finding: 'Shows 210ms Prometheus scrape latency within SLA followed by health check OK.',
        supportsConclusion: 'Rules out VRF-APP as unrelated noise so responders avoid touching healthy production application routing.',
      },
    ],
    stepByStepExplanation: [
      'Audit PE-LEAF-01 VRF Config (Junos) and compare each VRF’s vrf-import policy communities against intended tenant isolation.',
      'Verify in PE-LEAF-01 VRF Routing Table that 10.250.99.0/24 is present inside VRF-GUEST.inet.0 via community RT-MGMT.',
      'Correlate MGMT Bastion Auth Log to confirm guest host 10.100.10.54 reached SSH on mgmt-bastion while netops (10.250.99.12) is legitimate.',
      'Inspect VRF-APP Health Monitor to rule out VRF-APP latency as within-SLA noise unrelated to the segmentation breach.',
    ],
    containmentSteps: [
      'Block source subnet 10.100.10.0/24 on mgmt-bastion host firewall/SSH AllowUsers while preparing the Junos route-target commit, preserving netops access from 10.250.99.12.',
    ],
    remediationSteps: [
      'Remove RT-MGMT from policy-statement IMP-GUEST and remove RT-GUEST from policy-statement IMP-MGMT on PE-LEAF-01 using commit-confirmed without modifying VRF-APP.',
      'Enforce host-level management ACLs and disable password authentication on mgmt-bastion.',
      'Add automated route-target isolation validation tests to network CI/CD pipelines and alert on unexpected prefixes entering untrusted VRFs.',
    ],
    recoverySteps: [],
    verificationSteps: [
      'Inspect "show route table VRF-GUEST.inet.0" and "show route table VRF-MGMT.inet.0" to confirm 10.250.99.0/24 and 10.100.10.0/24 no longer appear in each other’s tables.',
      'Confirm SSH from 10.100.10.54 fails at the network layer while legitimate netops SSH from 10.250.99.12 and VRF-APP services remain uninterrupted.',
    ],
    keyTakeaways: [
      'A single misplaced MPLS/BGP route-target community in a VRF import policy can silently bridge untrusted guest networks directly to out-of-band management planes.',
      'Never rely solely on network-layer VRF isolation to protect management hosts; layer host-level ACLs, key-only SSH, and automated config-drift tests.',
    ],
    keyEvidenceSupportingSolution: [
      'PE-LEAF-01 VRF Config (Junos): Bidirectional cross-VRF RT-MGMT / RT-GUEST imports.',
      'PE-LEAF-01 VRF Routing Table: 10.250.99.0/24 present in VRF-GUEST.inet.0.',
      'MGMT Bastion Auth Log: Failed SSH from 10.100.10.54 to mgmt-bastion.',
      'VRF-APP Health Monitor: VRF-APP latency within SLA (benign noise).',
    ],
    cybersecurityConcepts: ['MPLS/VRF Route-Target Isolation', 'Management-Plane Segmentation', 'Change-Window Drift Verification'],
    defensiveRecommendations: [
      'Enforce automated route-target policy validation in network CI/CD pipelines.',
      'Apply defense-in-depth management ACLs on bastion hosts in addition to VRF isolation.',
      'Alert on unexpected prefixes appearing inside guest or untrusted VRFs.',
    ],
  }, '2.0'),
  fromReferenceScenario('Expert', {
    incidentSummary:
      'Compromised pod web-public/marketing-cms bypassed payments namespace isolation to reach payments/ledger-api:8443, pivoted via SSRF to EC2 node IMDS (169.254.169.254) to steal eks-node-payments IAM credentials, and read corp-settlement-vault/q4.parquet from external IP 198.51.100.99. The staging OOMKill was unrelated stress-test noise.',
    rootCause:
      'Two compound cloud-native security control failures enabled the breach: the payments NetworkPolicy used an empty "namespaceSelector: {}"—which in Kubernetes selects ALL namespaces rather than restricting traffic to payments—and worker nodes allowed unauthenticated pod egress to the node metadata service (169.254.169.254) with an over-privileged node IAM role (eks-node-payments).',
    supportingEvidence: [
      {
        evidenceId: 'ev-1',
        artifactLabel: 'payments Namespace NetworkPolicy',
        finding: 'Defines ingress rule "from: [{ namespaceSelector: {} }]" on TCP/8443 for app=ledger-api with no Egress policy.',
        supportsConclusion: 'Explains why cross-namespace ingress from web-public was permitted and why outbound metadata requests were unrestricted.',
      },
      {
        evidenceId: 'ev-3',
        artifactLabel: 'CNI Flow Telemetry (Cilium/Hubble)',
        finding: 'Logs ALLOW from web-public/marketing-cms (10.42.4.18) to payments/ledger-api:8443 (10.42.9.22), followed five seconds later by ledger-api reaching 169.254.169.254:80 via an SSRF proxy endpoint.',
        supportsConclusion: 'Traces the exact lateral movement and SSRF pivot path inside the cluster.',
      },
      {
        evidenceId: 'ev-4',
        artifactLabel: 'Cloud IAM Audit Log',
        finding: 'Shows eks-node-payments calling sts:GetCallerIdentity from 10.42.9.22 at 16:10:09Z and then executing s3:GetObject on corp-settlement-vault/q4.parquet from external IP 198.51.100.99 at 16:10:41Z.',
        supportsConclusion: 'Proves temporary node IAM credentials were exfiltrated and replayed externally to read sensitive settlement data.',
      },
      {
        evidenceId: 'ev-2',
        artifactLabel: 'Pod Spec: marketing-cms',
        finding: 'Runs in web-public with default serviceAccountName and automountServiceAccountToken: true.',
        supportsConclusion: 'Highlights overly permissive workload identity posture on the public-facing entry pod.',
      },
      {
        evidenceId: 'ev-5',
        artifactLabel: 'Staging Namespace Pod Events',
        finding: 'Records staging/loadgen-02 OOMKilled (Exit Code 137) during a scheduled stress test.',
        supportsConclusion: 'Rules out the staging restart burst as benign operational noise unrelated to the IAM compromise.',
      },
    ],
    stepByStepExplanation: [
      'Inspect payments Namespace NetworkPolicy and identify that an empty "namespaceSelector: {}" matches every namespace in the cluster and lacks any egress restriction.',
      'Trace CNI Flow Telemetry (Cilium/Hubble) chronologically to link web-public/marketing-cms reaching payments/ledger-api:8443 with the subsequent HTTP request to node IMDS 169.254.169.254:80.',
      'Correlate Cloud IAM Audit Log timestamps (16:10:09Z -> 16:10:41Z) proving the eks-node-payments credentials accessed from 10.42.9.22 were replayed from external IP 198.51.100.99 against corp-settlement-vault/q4.parquet.',
      'Review Staging Namespace Pod Events and rule out the scheduled stress-test OOMKill as unrelated noise.',
    ],
    containmentSteps: [
      'Revoke all active STS sessions for eks-node-payments immediately (via an inline deny-before-timestamp policy) to cut off external access from 198.51.100.99.',
      'Isolate web-public/marketing-cms with a quarantine NetworkPolicy and block pod egress to 169.254.169.254/32 without disrupting legitimate payments checkout traffic to ledger-api.',
    ],
    remediationSteps: [
      'Update payments Namespace NetworkPolicy to require explicit namespaceSelector/podSelector matchLabels (authorized payments callers only) and add a default-deny Egress policy blocking 169.254.169.254/32.',
      'Enforce IMDSv2 with http-put-response-hop-limit=1 across all EKS worker nodes so pods cannot query node metadata credentials.',
      'Migrate payments workloads to dedicated least-privilege IRSA service accounts, strip S3 vault access from the shared node role, disable automountServiceAccountToken where unused, and patch the SSRF proxy endpoint in ledger-api.',
    ],
    recoverySteps: [
      'Redeploy marketing-cms and ledger-api from patched, verified container images, rotate affected IAM trust/bucket access policies, and audit corp-settlement-vault access logs for full data-exposure scope.',
    ],
    verificationSteps: [
      'Confirm CNI flow tests block connections from web-public to payments/ledger-api:8443 while authorized payments namespace checkout traffic succeeds.',
      'Verify HTTP requests from pods to 169.254.169.254 fail at both NetworkPolicy and IMDSv2 hop-limit layers, and confirm CloudTrail shows zero further external usage of eks-node-payments.',
    ],
    keyTakeaways: [
      'In Kubernetes NetworkPolicies, an empty selector ("namespaceSelector: {}") means allow all—always specify explicit matchLabels and pair ingress policies with egress controls.',
      'Defense in depth against container SSRF requires both blocking 169.254.169.254/32 egress and enforcing IMDSv2 with hop-limit=1 alongside least-privilege workload IRSA.',
    ],
    keyEvidenceSupportingSolution: [
      'payments Namespace NetworkPolicy: namespaceSelector: {} permits all namespaces to reach ledger-api:8443.',
      'CNI Flow Telemetry (Cilium/Hubble): marketing-cms -> ledger-api:8443 -> 169.254.169.254 IMDS.',
      'Cloud IAM Audit Log: eks-node-payments s3:GetObject from 198.51.100.99.',
      'Staging Namespace Pod Events: Benign staging stress-test OOMKill.',
    ],
    cybersecurityConcepts: ['Kubernetes NetworkPolicy Semantics', 'IMDSv2 Hop-Limit Hardening', 'Least-Privilege IRSA'],
    defensiveRecommendations: [
      'Enforce explicit namespaceSelector matchLabels and default-deny egress policies blocking 169.254.169.254/32.',
      'Require IMDSv2 with http-put-response-hop-limit=1 on all Kubernetes worker nodes.',
      'Use dedicated least-privilege IRSA service accounts and disable automountServiceAccountToken where unused.',
    ],
  }, '2.0'),
  ...ADDITIONAL_CURATED_POOL_SCENARIOS,
];

const EXISTING_SEED_DIFFICULTY_DOMAIN_PAIRS = new Set(
  BASE_SEED_FALLBACK_POOL_SCENARIOS.map(
    (item) => `${item.difficulty.toLowerCase()}::${item.domain.trim().toLowerCase()}`
  )
);

function hydratePoolScenarioSelectionTasks(
  item: ValidatedPoolScenario
): ValidatedPoolScenario {
  if (
    Array.isArray(item.investigationFields) &&
    item.investigationFields.length > 0 &&
    Array.isArray(item.gradingRules) &&
    item.gradingRules.length > 0
  ) {
    return item;
  }
  const selection = buildSeedSelectionTasks({
    difficulty: item.difficulty,
    title: item.title,
    domain: item.domain,
    briefing: item.briefing,
    objective: item.objective,
    evidence: item.evidence,
    rootCause: item.rootCause,
    expectedAnswer: item.expectedAnswer,
    evaluationCriteria: item.evaluationCriteria,
    supportingEvidence: item.supportingEvidence,
    containmentSteps: item.containmentSteps,
    remediationSteps: item.remediationSteps,
    verificationSteps: item.verificationSteps,
    defensiveRecommendations: item.defensiveRecommendations,
  });
  return {
    ...item,
    investigationFields: selection.investigationFields,
    gradingRules: selection.gradingRules,
  };
}

export const SEED_FALLBACK_POOL_SCENARIOS: ValidatedPoolScenario[] = [
  ...BASE_SEED_FALLBACK_POOL_SCENARIOS.map(hydratePoolScenarioSelectionTasks),
  ...buildExpandedSeedScenarioEntries(EXISTING_SEED_DIFFICULTY_DOMAIN_PAIRS).map((entry) =>
    hydratePoolScenarioSelectionTasks({
      ...buildPoolScenarioFromGenerated(
        entry.difficulty,
        entry.scenario,
        'seed',
        entry.contentVersion
      ),
      validatedAt: '2026-01-01T00:00:00.000Z',
    })
  ),
];

export interface FallbackSelectionParams {
  pool: ValidatedPoolScenario[];
  difficulty: ChallengeDifficulty;
  domain?: string;
  completedKeys: Iterable<string>;
  encounteredKeys?: Iterable<string>;
  encounteredSignatures?: Iterable<EncounterScenarioSignature>;
  excludeTitles?: Iterable<string>;
  excludeScenarioIds?: Iterable<string>;
  requireExactDomain?: boolean;
  requireUnseen?: boolean;
  allowedSources?: Array<ValidatedPoolScenario['source']>;
}

export function buildSignatureFromPoolScenario(
  s: ValidatedPoolScenario
): EncounterScenarioSignature {
  return buildScenarioSignature({
    id: s.id,
    difficulty: s.difficulty,
    domain: s.domain,
    title: s.title,
    briefing: s.briefing,
    objective: s.objective,
    evidence: s.evidence,
    rootCause: s.rootCause ?? null,
    expectedAnswer: s.expectedAnswer,
    remediationSteps: s.remediationSteps ?? null,
    containmentSteps: s.containmentSteps ?? null,
    defensiveRecommendations: s.defensiveRecommendations ?? null,
    seenAt: s.validatedAt,
  });
}

const SOURCE_PRIORITY: Record<ValidatedPoolScenario['source'], number> = {
  pregenerated: 0,
  live_validated: 1,
  seed: 2,
};

export function selectBestFallbackScenario(
  params: FallbackSelectionParams
): ValidatedPoolScenario | null {
  const allowedSourceSet =
    params.allowedSources && params.allowedSources.length > 0
      ? new Set(params.allowedSources)
      : null;
  const requestedDomain = params.domain?.trim().toLowerCase() || '';
  const excludedScenarioIdSet = new Set(
    Array.from(params.excludeScenarioIds ?? [], (id) => id.trim().toLowerCase()).filter(Boolean)
  );

  const candidates = params.pool.filter((item) => {
    if (!item || item.difficulty !== params.difficulty) return false;
    if (allowedSourceSet && !allowedSourceSet.has(item.source)) return false;
    const itemIdLower = typeof item.id === 'string' ? item.id.trim().toLowerCase() : '';
    const itemTitle = typeof item.title === 'string' ? item.title : '';
    if (
      excludedScenarioIdSet.size > 0 &&
      ((itemIdLower && excludedScenarioIdSet.has(itemIdLower)) ||
        (itemTitle && excludedScenarioIdSet.has(normalizeScenarioKey(item.difficulty, itemTitle))))
    ) {
      return false;
    }
    if (params.requireExactDomain && requestedDomain) {
      const itemDomainLower =
        typeof item.domain === 'string' ? item.domain.trim().toLowerCase() : '';
      return itemDomainLower === requestedDomain;
    }
    return true;
  });
  if (candidates.length === 0) return null;

  const completedSet = new Set(Array.from(params.completedKeys, (k) => k.toLowerCase()));
  const encounteredSet = new Set(
    Array.from(params.encounteredKeys ?? [], (k) => k.toLowerCase())
  );
  const encounteredSigList = Array.from(params.encounteredSignatures ?? []);
  const excludedTitleSet = new Set(
    Array.from(params.excludeTitles ?? [], (t) => normalizeScenarioKey(params.difficulty, t))
  );

  const sigCache = new Map<string, boolean>();
  const isSignatureDuplicate = (s: ValidatedPoolScenario): boolean => {
    if (encounteredSigList.length === 0) return false;
    const cacheKey = `${s.id ?? ''}::${s.title ?? ''}`;
    const cached = sigCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const dup = findDuplicateInHistory(buildSignatureFromPoolScenario(s), encounteredSigList).duplicate;
    sigCache.set(cacheKey, dup);
    return dup;
  };

  const isCompleted = (s: ValidatedPoolScenario) =>
    completedSet.has(normalizeScenarioKey(s.difficulty, s.title || ''));
  const isEncountered = (s: ValidatedPoolScenario) =>
    encounteredSet.has(normalizeScenarioKey(s.difficulty, s.title || ''));
  const isUnseen = (s: ValidatedPoolScenario) =>
    !isCompleted(s) && !isEncountered(s) && !isSignatureDuplicate(s);
  const isExcluded = (s: ValidatedPoolScenario) =>
    excludedTitleSet.has(normalizeScenarioKey(s.difficulty, s.title || ''));
  const matchesDomain = (s: ValidatedPoolScenario) =>
    Boolean(requestedDomain) &&
    typeof s.domain === 'string' &&
    s.domain.trim().toLowerCase() === requestedDomain;

  // Prefer pregenerated -> live_validated -> seed within the same priority bucket, then newest first
  const sorted = [...candidates].sort((a, b) => {
    const diff = (SOURCE_PRIORITY[a.source] ?? 9) - (SOURCE_PRIORITY[b.source] ?? 9);
    if (diff !== 0) return diff;
    const bValidated = typeof b.validatedAt === 'string' ? b.validatedAt : '';
    const aValidated = typeof a.validatedAt === 'string' ? a.validatedAt : '';
    return bValidated.localeCompare(aValidated);
  });

  // Strict uniqueness invariant: ONLY truly unseen scenarios (never completed, encountered, or content-duplicate)
  // are eligible for new challenge or fallback selection.
  const tiers: Array<(s: ValidatedPoolScenario) => boolean> = [];
  if (requestedDomain) {
    tiers.push(
      (s) => isUnseen(s) && matchesDomain(s) && !isExcluded(s),
      (s) => isUnseen(s) && matchesDomain(s)
    );
  }
  if (!params.requireExactDomain || !requestedDomain) {
    tiers.push(
      (s) => isUnseen(s) && !isExcluded(s),
      (s) => isUnseen(s)
    );
  }

  for (const predicate of tiers) {
    const match = sorted.find(predicate);
    if (match) return match;
  }

  return null;
}

export interface PoolDifficultySummary {
  total: number;
  unseen: number;
  domains: Record<string, { total: number; unseen: number }>;
}

export interface PoolAvailabilitySummary {
  hasUnseenMatch: boolean;
  unseenCount: number;
  totalMatchingCount: number;
  byDifficulty: Record<ChallengeDifficulty, PoolDifficultySummary>;
}

const ALL_DIFFICULTIES: ChallengeDifficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

export function summarizePoolByDifficultyAndDomain(params: {
  pool: ValidatedPoolScenario[];
  difficulty?: ChallengeDifficulty;
  domain?: string;
  completedKeys?: Iterable<string>;
  encounteredKeys?: Iterable<string>;
  encounteredSignatures?: Iterable<EncounterScenarioSignature>;
}): PoolAvailabilitySummary {
  const completedSet = new Set(Array.from(params.completedKeys ?? [], (k) => k.toLowerCase()));
  const encounteredSet = new Set(Array.from(params.encounteredKeys ?? [], (k) => k.toLowerCase()));
  const encounteredSigList = Array.from(params.encounteredSignatures ?? []);
  const isUnseen = (s: ValidatedPoolScenario) => {
    const key = normalizeScenarioKey(s.difficulty, s.title);
    if (completedSet.has(key) || encounteredSet.has(key)) return false;
    if (
      encounteredSigList.length > 0 &&
      findDuplicateInHistory(buildSignatureFromPoolScenario(s), encounteredSigList).duplicate
    ) {
      return false;
    }
    return true;
  };

  const byDifficulty: Record<ChallengeDifficulty, PoolDifficultySummary> = {
    Easy: { total: 0, unseen: 0, domains: {} },
    Medium: { total: 0, unseen: 0, domains: {} },
    Hard: { total: 0, unseen: 0, domains: {} },
    Expert: { total: 0, unseen: 0, domains: {} },
  };

  for (const item of params.pool) {
    const bucket = byDifficulty[item.difficulty];
    if (!bucket) continue;
    const unseen = isUnseen(item);
    bucket.total += 1;
    if (unseen) bucket.unseen += 1;
    const domainKey = item.domain.trim() || 'General';
    if (!bucket.domains[domainKey]) {
      bucket.domains[domainKey] = { total: 0, unseen: 0 };
    }
    bucket.domains[domainKey].total += 1;
    if (unseen) bucket.domains[domainKey].unseen += 1;
  }

  const requestedDomain = params.domain?.trim().toLowerCase() || '';
  const matching = params.pool.filter((item) => {
    if (params.difficulty && item.difficulty !== params.difficulty) return false;
    if (requestedDomain && item.domain.trim().toLowerCase() !== requestedDomain) return false;
    return true;
  });
  const unseenMatching = matching.filter(isUnseen);

  return {
    hasUnseenMatch: unseenMatching.length > 0,
    unseenCount: unseenMatching.length,
    totalMatchingCount: matching.length,
    byDifficulty,
  };
}

export interface PoolReplenishResult {
  generated: number;
  skippedReason?: string;
  bucketsAttempted: string[];
  bucketsSucceeded: string[];
  bucketsFailed: string[];
}

export interface PoolBucketInventoryEntry {
  key: string;
  difficulty: ChallengeDifficulty;
  domain: string;
  total: number;
  seedCount: number;
  liveValidatedCount: number;
  pregeneratedCount: number;
  nonSeedCount: number;
}

export interface PoolInventorySummary {
  totalScenarios: number;
  totalBuckets: number;
  bySource: {
    seed: number;
    live_validated: number;
    pregenerated: number;
  };
  emptyBuckets: string[];
  singleScenarioBuckets: string[];
  belowTargetBuckets: string[];
  buckets: PoolBucketInventoryEntry[];
}

export class ValidatedPoolManager {
  private readonly inFlightBuckets = new Set<string>();
  private activeGenerations = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;

  constructor(
    private readonly deps: {
      config: ServerConfig;
      store: PersistenceStore;
      gemini: GeminiGateway;
      logger: StructuredLogger;
      budgetGuard?: GlobalBudgetGuard;
    }
  ) {}

  getStatus() {
    return {
      autoReplenishEnabled: this.deps.config.poolAutoReplenishEnabled,
      running: Boolean(this.timer),
      activeGenerations: this.activeGenerations,
      inFlightBuckets: Array.from(this.inFlightBuckets),
      targetPerBucket: this.deps.config.poolTargetPerBucket,
      maxPerRun: this.deps.config.poolReplenishMaxPerRun,
      maxConcurrent: this.deps.config.poolReplenishMaxConcurrent,
    };
  }

  async getInventorySummary(): Promise<PoolInventorySummary> {
    const pool = await this.deps.store.getValidatedPoolScenarios();
    const bySource = {
      seed: 0,
      live_validated: 0,
      pregenerated: 0,
    };
    const bucketMap = new Map<string, PoolBucketInventoryEntry>();
    for (const difficulty of ALL_DIFFICULTIES) {
      for (const domain of ALL_DYNAMIC_DOMAINS) {
        const key = `${difficulty}::${domain}`;
        bucketMap.set(key, {
          key,
          difficulty,
          domain,
          total: 0,
          seedCount: 0,
          liveValidatedCount: 0,
          pregeneratedCount: 0,
          nonSeedCount: 0,
        });
      }
    }

    for (const item of pool) {
      if (item.source === 'seed') bySource.seed += 1;
      else if (item.source === 'live_validated') bySource.live_validated += 1;
      else if (item.source === 'pregenerated') bySource.pregenerated += 1;

      const canonicalDomain =
        ALL_DYNAMIC_DOMAINS.find(
          (d) => d.toLowerCase() === item.domain.trim().toLowerCase()
        ) ?? item.domain.trim();
      const key = `${item.difficulty}::${canonicalDomain}`;
      let entry = bucketMap.get(key);
      if (!entry) {
        entry = {
          key,
          difficulty: item.difficulty,
          domain: canonicalDomain,
          total: 0,
          seedCount: 0,
          liveValidatedCount: 0,
          pregeneratedCount: 0,
          nonSeedCount: 0,
        };
        bucketMap.set(key, entry);
      }
      entry.total += 1;
      if (item.source === 'seed') {
        entry.seedCount += 1;
      } else if (item.source === 'live_validated') {
        entry.liveValidatedCount += 1;
        entry.nonSeedCount += 1;
      } else {
        entry.pregeneratedCount += 1;
        entry.nonSeedCount += 1;
      }
    }

    const buckets = Array.from(bucketMap.values());
    const emptyBuckets = buckets.filter((b) => b.total === 0).map((b) => b.key);
    const singleScenarioBuckets = buckets.filter((b) => b.total === 1).map((b) => b.key);
    const belowTargetBuckets = buckets
      .filter((b) => b.nonSeedCount < this.deps.config.poolTargetPerBucket)
      .map((b) => b.key);

    return {
      totalScenarios: pool.length,
      totalBuckets: ALL_DIFFICULTIES.length * ALL_DYNAMIC_DOMAINS.length,
      bySource,
      emptyBuckets,
      singleScenarioBuckets,
      belowTargetBuckets,
      buckets,
    };
  }

  startBackgroundTimer(): void {
    if (!this.deps.config.poolAutoReplenishEnabled || this.stopped || this.timer) {
      return;
    }
    const intervalMs = Math.max(60_000, this.deps.config.poolReplenishIntervalMs);
    this.timer = setInterval(() => {
      void this.replenishOnce({ trigger: 'background' }).catch(() => {});
    }, intervalMs);
    this.timer.unref?.();
    this.deps.logger.info('validated_pool_auto_replenish_started', {
      intervalMs,
      targetPerBucket: this.deps.config.poolTargetPerBucket,
      maxPerRun: this.deps.config.poolReplenishMaxPerRun,
      maxConcurrent: this.deps.config.poolReplenishMaxConcurrent,
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async replenishOnce(options?: {
    difficulty?: ChallengeDifficulty;
    domain?: string;
    maxToGenerate?: number;
    trigger?: 'manual' | 'background';
  }): Promise<PoolReplenishResult> {
    const { config, store, gemini, logger, budgetGuard } = this.deps;
    const trigger = options?.trigger ?? 'manual';

    if (this.stopped) {
      return {
        generated: 0,
        skippedReason: 'manager_stopped',
        bucketsAttempted: [],
        bucketsSucceeded: [],
        bucketsFailed: [],
      };
    }

    if (this.activeGenerations >= config.poolReplenishMaxConcurrent) {
      return {
        generated: 0,
        skippedReason: 'concurrency_limit_reached',
        bucketsAttempted: [],
        bucketsSucceeded: [],
        bucketsFailed: [],
      };
    }

    // Enforce global budget headroom (never let replenishment consume more than 75% of daily/monthly caps)
    const usage = await store.getGlobalGeminiUsage();
    const dailyReqRatio =
      config.globalGeminiDailyRequests > 0
        ? usage.dailyRequests / config.globalGeminiDailyRequests
        : 0;
    const monthlyReqRatio =
      config.globalGeminiMonthlyRequests > 0
        ? usage.monthlyRequests / config.globalGeminiMonthlyRequests
        : 0;
    const dailyTokRatio =
      config.globalGeminiDailyTokens > 0
        ? (usage.dailyTokens + usage.reservedDailyTokens) / config.globalGeminiDailyTokens
        : 0;
    const monthlyTokRatio =
      config.globalGeminiMonthlyTokens > 0
        ? (usage.monthlyTokens + usage.reservedMonthlyTokens) / config.globalGeminiMonthlyTokens
        : 0;

    if (
      dailyReqRatio >= 0.75 ||
      monthlyReqRatio >= 0.75 ||
      dailyTokRatio >= 0.75 ||
      monthlyTokRatio >= 0.75
    ) {
      return {
        generated: 0,
        skippedReason: 'budget_headroom_low',
        bucketsAttempted: [],
        bucketsSucceeded: [],
        bucketsFailed: [],
      };
    }

    const health = gemini.getModelHealthSnapshot?.();
    if (health) {
      const candidateModels = [config.geminiModelGenerate, ...config.geminiFallbackModelsGenerate];
      const anyHealthy = candidateModels.some((m) => health[m]?.available !== false);
      if (!anyHealthy) {
        return {
          generated: 0,
          skippedReason: 'models_unavailable',
          bucketsAttempted: [],
          bucketsSucceeded: [],
          bucketsFailed: [],
        };
      }
    }

    const pool = await store.getValidatedPoolScenarios();
    const targetDifficulties: ChallengeDifficulty[] = options?.difficulty
      ? [options.difficulty]
      : ALL_DIFFICULTIES;
    const requestedDomain = options?.domain?.trim() || undefined;
    const targetDomains: readonly string[] = requestedDomain
      ? [requestedDomain]
      : ALL_DYNAMIC_DOMAINS;

    const neededBuckets: Array<{
      difficulty: ChallengeDifficulty;
      domain: string;
      key: string;
      totalCount: number;
      nonSeedCount: number;
    }> = [];

    for (const diff of targetDifficulties) {
      for (const dom of targetDomains) {
        const domLower = dom.trim().toLowerCase();
        const matchingAll = pool.filter(
          (item) =>
            item.difficulty === diff &&
            typeof item.domain === 'string' &&
            item.domain.trim().toLowerCase() === domLower
        );
        const nonSeedCount = matchingAll.filter((item) => item.source !== 'seed').length;
        const bucketKey = `${diff}::${dom}`;
        const explicitSingleBucketForce =
          trigger === 'manual' && Boolean(options?.difficulty) && Boolean(requestedDomain);
        if (explicitSingleBucketForce || nonSeedCount < config.poolTargetPerBucket) {
          if (!this.inFlightBuckets.has(bucketKey)) {
            neededBuckets.push({
              difficulty: diff,
              domain: dom,
              key: bucketKey,
              totalCount: matchingAll.length,
              nonSeedCount,
            });
          }
        }
      }
    }

    // Prioritize empty/shallowest buckets first so all 92 (difficulty, domain) buckets stay balanced
    neededBuckets.sort((a, b) => {
      if (a.totalCount !== b.totalCount) return a.totalCount - b.totalCount;
      if (a.nonSeedCount !== b.nonSeedCount) return a.nonSeedCount - b.nonSeedCount;
      return (a.key || '').localeCompare(b.key || '');
    });

    if (neededBuckets.length === 0) {
      return {
        generated: 0,
        skippedReason: 'pool_at_target',
        bucketsAttempted: [],
        bucketsSucceeded: [],
        bucketsFailed: [],
      };
    }

    const maxCount = Math.max(
      1,
      Math.min(options?.maxToGenerate ?? config.poolReplenishMaxPerRun, config.poolReplenishMaxPerRun)
    );
    const selected = neededBuckets.slice(0, maxCount);
    const bucketsAttempted: string[] = [];
    const bucketsSucceeded: string[] = [];
    const bucketsFailed: string[] = [];

    for (const bucket of selected) {
      if (this.stopped || this.activeGenerations >= config.poolReplenishMaxConcurrent) break;
      if (this.inFlightBuckets.has(bucket.key)) continue;

      let manualReservation: { reservedDailyTokens: number; reservedMonthlyTokens: number } | null =
        null;
      if (budgetGuard) {
        const reservation = await budgetGuard.reserveAttempt(config.geminiReserveTokensGenerate);
        if (!reservation.allowed) {
          if (bucketsAttempted.length === 0) {
            return {
              generated: 0,
              skippedReason: 'budget_headroom_low',
              bucketsAttempted: [],
              bucketsSucceeded: [],
              bucketsFailed: [],
            };
          }
          break;
        }
        manualReservation = {
          reservedDailyTokens: reservation.reservedDailyTokens,
          reservedMonthlyTokens: reservation.reservedMonthlyTokens,
        };
      }

      this.inFlightBuckets.add(bucket.key);
      this.activeGenerations += 1;
      bucketsAttempted.push(bucket.key);

      try {
        const existingTitles = pool
          .filter(
            (item) =>
              item.difficulty === bucket.difficulty &&
              item.domain.trim().toLowerCase() === bucket.domain.trim().toLowerCase()
          )
          .map((item) => item.title)
          .slice(0, 20);
        const generated = await gemini.generateScenario({
          difficulty: bucket.difficulty as ChallengeDifficulty,
          domain: bucket.domain as never,
          avoidTitles: existingTitles,
          fallbackRecoveryAvailable: true,
          fallbackRecoveryOnValidationOrTimeout: true,
          deadlineMs: config.generationDeadlineMs,
        });
        if (manualReservation && budgetGuard) {
          await budgetGuard
            .reconcileAttempt({
              ...manualReservation,
              chargedTokens: generated.tokensUsed,
            })
            .catch(() => {});
          manualReservation = null;
        }
        const poolItem = buildPoolScenarioFromGenerated(
          bucket.difficulty,
          generated,
          'pregenerated'
        );
        await store.saveValidatedPoolScenario(poolItem);
        bucketsSucceeded.push(bucket.key);
        logger.info('validated_pool_scenario_pregenerated', {
          trigger,
          difficulty: bucket.difficulty,
          domain: poolItem.domain,
          title: poolItem.title,
          tokensUsed: generated.tokensUsed,
        });
      } catch (err) {
        if (manualReservation && budgetGuard) {
          await budgetGuard
            .reconcileAttempt({
              ...manualReservation,
              chargedTokens: config.geminiFailureTokenFloor,
            })
            .catch(() => {});
          manualReservation = null;
        }
        bucketsFailed.push(bucket.key);
        const details = classifyGeminiError(err, [config.geminiApiKey]);
        logger.warn('validated_pool_replenish_failed', {
          trigger,
          bucket: bucket.key,
          category: details.category,
        });
        if (
          err instanceof AllModelsUnavailableError ||
          err instanceof GlobalBudgetExceededError ||
          details.category === 'provider_daily_quota' ||
          details.category === 'auth_error' ||
          details.category === 'configuration_error'
        ) {
          break;
        }
      } finally {
        this.inFlightBuckets.delete(bucket.key);
        this.activeGenerations = Math.max(0, this.activeGenerations - 1);
      }
    }

    return {
      generated: bucketsSucceeded.length,
      bucketsAttempted,
      bucketsSucceeded,
      bucketsFailed,
    };
  }
}

