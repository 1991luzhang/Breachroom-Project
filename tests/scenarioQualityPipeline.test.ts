import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import {
  CUSTOMER_QUALITY_GATE_FAILED_MESSAGE,
  createGeminiGateway,
  ScenarioQualityGateError,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import {
  BLIND_SOLVE_RESPONSE_SCHEMA,
  buildCanonicalDesignSchema,
  evaluateQualityGate,
  mergeTargetedCorrectionPatch,
  runDeterministicQualityChecks,
  TARGETED_CORRECTION_RESPONSE_SCHEMA,
  TECHNICAL_REVIEW_RESPONSE_SCHEMA,
  validateCanonicalScenario,
  type CanonicalScenario,
  type TechnicalReviewResult,
} from '../server/scenarioPipeline';
import {
  DETERMINISTIC_REFERENCE_SCENARIOS,
  type ScenarioQualityCandidate,
} from '../server/scenarioQuality';
import { LocalAtomicStore } from '../server/store';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
  toRawSelectionTasks,
  withRawSelectionTasks,
} from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-qa-pipeline-'));
}

function makeBaselineCanonical(): CanonicalScenario {
  const ref = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
  return {
    incidentId: 'INC-QA-E01',
    domain: ref.domain,
    difficulty: 'Easy',
    severity: 'Medium',
    title: ref.title,
    technicalEnvironment: {
      organizationType: 'Multi-site Financial Enterprise',
      vendorPlatforms: ['Cisco IOS-XE 17.9', 'Cisco ISE 3.2'],
      architectureSummary:
        'Branch router BR-RTR-01 authenticates VTY management logins via TACACS+ server CORP-ISE-01 (10.10.50.10).',
      networkSegments: [
        { name: 'Branch Mgmt', cidr: '10.10.50.0/24', zone: 'corp-mgmt', purpose: 'AAA & management' },
        { name: 'DMZ Untrusted', cidr: '198.51.100.0/24', zone: 'external', purpose: 'External peer' },
      ],
    },
    networkTopology: {
      summary: 'Branch router BR-RTR-01 connected to AAA server CORP-ISE-01',
      nodes: [
        { id: 'n1', label: 'BR-RTR-01', type: 'router', zone: 'corp-mgmt', ipOrCidr: '10.10.50.1' },
        { id: 'n2', label: 'CORP-ISE-01', type: 'server', zone: 'corp-mgmt', ipOrCidr: '10.10.50.10' },
      ],
      links: [{ from: 'n1', to: 'n2', label: 'TACACS+ TCP/49' }],
    },
    intendedSecurityRequirements: [
      'Enforce centralized TACACS+ authentication on VTY management plane.',
      'Permit local break-glass authentication only with encrypted local secret and VTY ACL.',
    ],
    actualDeviceState: [
      {
        deviceName: 'BR-RTR-01',
        platform: 'Cisco IOS-XE 17.9',
        role: 'Branch Gateway Router',
        interfacesOrEndpoints: ['GigabitEthernet0/0 (198.51.100.1)', 'Loopback0 (10.10.50.1)'],
        actualConfigurationState: 'aaa authentication login default group tacacs+ none',
        deviationFromPolicy: 'Uses "none" fallback method instead of "local" and lacks VTY ACL.',
      },
    ],
    incidentTimeline: [
      {
        timestamp: '2026-12-10T09:14:02Z',
        actorOrDevice: 'BR-RTR-01',
        event: 'TACACS+ server 10.10.50.10 became unreachable',
        evidenceId: 'ev-2',
      },
      {
        timestamp: '2026-12-10T09:14:18Z',
        actorOrDevice: '198.51.100.22',
        event: 'SSH login succeeded with method none for user ops_temp',
        evidenceId: 'ev-2',
      },
    ],
    rootCause: {
      summary:
        'BR-RTR-01 AAA authentication list falls back to "none" when TACACS+ 10.10.50.10 is unreachable.',
      mechanism:
        'Cisco IOS-XE falls back sequentially through aaa authentication methods and grants access without password verification upon reaching "none".',
      primaryDeviceOrComponent: 'BR-RTR-01',
      exploitedOrBrokenControl: 'AAA fallback method list on default VTY login authentication',
    },
    evidenceRelationships: [
      {
        evidenceId: 'ev-1',
        artifactType: 'Cisco IOS-XE Config',
        sourceDevice: 'BR-RTR-01',
        provesWhat: 'Shows aaa authentication login default group tacacs+ none and missing VTY access-class',
        correlatesWithIds: ['ev-2'],
      },
      {
        evidenceId: 'ev-2',
        artifactType: 'Syslog',
        sourceDevice: 'BR-RTR-01',
        provesWhat: 'Records TACACS+ 10.10.50.10 unreachable followed by method: none SSH login from 198.51.100.22',
        correlatesWithIds: ['ev-1'],
      },
    ],
    expectedAnswers: {
      primaryAnswer: ref.expectedAnswer,
      requiredFindings: [
        'group tacacs+ none fallback misconfiguration on BR-RTR-01',
        'TACACS+ 10.10.50.10 unreachable correlated with method: none login from 198.51.100.22',
        'Replace none with local break-glass secret and restrict VTY access',
      ],
      acceptableAlternativeAnswers: [
        'Use local-case fallback alongside a secondary redundant TACACS+ server and VTY access-class ACL.',
      ],
    },
    remediationSteps: [
      {
        stepOrder: 1,
        targetDeviceOrControl: 'BR-RTR-01',
        action: 'Configure encrypted break-glass local user and replace fallback "none" with "local"',
        vendorCommandsOrControls: [
          'aaa authentication login default group tacacs+ local',
          'aaa authorization exec default group tacacs+ local',
        ],
        operationalImpactNote: 'Ensure local secret works on console before removing fallback none.',
      },
      {
        stepOrder: 2,
        targetDeviceOrControl: 'BR-RTR-01',
        action: 'Apply restrictive inbound access-class on line vty 0 4 and add secondary TACACS+ peer',
        vendorCommandsOrControls: ['access-class VTY-MGMT-ONLY in'],
        operationalImpactNote: 'Preserve management bastion subnet so active SSH session is not severed.',
      },
    ],
    expectedPostRemediationBehavior: [
      'Unauthenticated logins fail even if CORP-ISE-01 (10.10.50.10) becomes unreachable.',
      'VTY SSH connections from unauthorized public IPs such as 198.51.100.22 are blocked.',
    ],
  };
}

function makePassingCriteriaScores(): TechnicalReviewResult['criteriaScores'] {
  return [
    { criterion: 'technical_accuracy', status: 'pass', rationale: 'Verified CLI and protocol semantics.' },
    { criterion: 'evidence_consistency', status: 'pass', rationale: 'All IPs, timestamps, and hostnames align.' },
    { criterion: 'logical_reasoning', status: 'pass', rationale: 'Root cause follows strictly from telemetry.' },
    { criterion: 'question_clarity', status: 'pass', rationale: 'Objective is clear and non-revealing.' },
    { criterion: 'answer_correctness', status: 'pass', rationale: 'Expected answer and rubric are accurate.' },
    { criterion: 'challenge_solvability', status: 'pass', rationale: 'Blind solve derived root cause independently.' },
    { criterion: 'operational_realism', status: 'pass', rationale: 'Realistic artifacts and telemetry.' },
    { criterion: 'difficulty_alignment', status: 'pass', rationale: 'Appropriate artifact count and depth.' },
    { criterion: 'remediation_effectiveness', status: 'pass', rationale: 'Operationally safe and effective fix.' },
  ];
}

function cloneCandidate(base: ScenarioQualityCandidate): ScenarioQualityCandidate & {
  defensiveRecommendations?: string[];
  acceptableAlternativeAnswers?: string[];
} {
  return {
    ...base,
    evidence: base.evidence.map((e) => ({ ...e })),
    hints: [...base.hints] as [string, string, string],
    evaluationCriteria: [...base.evaluationCriteria],
    rubric: base.rubric?.map((r) => ({
      ...r,
      evidenceRefs: [...(r.evidenceRefs ?? [])],
      acceptedAlternatives: r.acceptedAlternatives ? [...r.acceptedAlternatives] : undefined,
    })),
    topology: base.topology
      ? {
          summary: base.topology.summary,
          nodes: base.topology.nodes.map((n) => ({ ...n })),
          links: base.topology.links.map((l) => ({ ...l })),
        }
      : null,
    defensiveRecommendations: [
      'Replace AAA fallback none with local using an encrypted break-glass account.',
      'Apply an inbound VTY access-class ACL permitting only management jump hosts.',
    ],
  };
}

describe('Dynamic Challenge AI Technical Accuracy & Multi-Stage Quality Assurance Pipeline', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('Deterministic Technical, Cross-Evidence, Question & Remediation Validation', () => {
    it('keeps all Gemini responseSchemas compact without array minItems/maxItems bounds that can exceed serving states', () => {
      const serialized = JSON.stringify([
        buildCanonicalDesignSchema('Expert'),
        BLIND_SOLVE_RESPONSE_SCHEMA,
        TECHNICAL_REVIEW_RESPONSE_SCHEMA,
        TARGETED_CORRECTION_RESPONSE_SCHEMA,
      ]);
      expect(serialized).not.toContain('"minItems"');
      expect(serialized).not.toContain('"maxItems"');
    });

    it('detects Cisco ASA wildcard-mask syntax errors and Cisco IOS subnet-mask / duplicate-seq ACL errors', () => {
      const asaBad = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);
      asaBad.environment = 'Cisco ASA 9.16 Perimeter Firewall';
      asaBad.evidence[0] = {
        id: 'ev-1',
        label: 'Cisco ASA Outside ACL',
        category: 'Cisco ASA Firewall Config',
        formatHint: 'firewall',
        content: [
          'nameif outside',
          'security-level 0',
          'access-list OUTSIDE-IN extended permit tcp 198.51.100.0 0.0.0.255 host 10.10.50.10 eq 49',
          'access-group OUTSIDE-IN in interface outside',
        ].join('\n'),
      };
      const asaCheck = runDeterministicQualityChecks(asaBad);
      expect(
        asaCheck.issues.some(
          (i) =>
            i.severity === 'critical' &&
            i.criterion === 'technical_accuracy' &&
            i.evidenceId === 'ev-1' &&
            /ASA.*wildcard mask/i.test(i.description)
        )
      ).toBe(true);

      const iosBad = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);
      iosBad.environment = 'Cisco IOS-XE Core Router';
      iosBad.evidence[0] = {
        id: 'ev-1',
        label: 'Cisco IOS Extended ACL',
        category: 'Cisco IOS-XE Config',
        formatHint: 'firewall',
        content: [
          'ip access-list extended VTY-PROTECT',
          ' 10 permit tcp 10.10.50.0 255.255.255.0 any eq 22',
          ' 10 deny ip any any log',
        ].join('\n'),
      };
      const iosCheck = runDeterministicQualityChecks(iosBad);
      expect(
        iosCheck.issues.some(
          (i) =>
            i.criterion === 'technical_accuracy' &&
            i.evidenceId === 'ev-1' &&
            /subnet mask.*wildcard mask/i.test(i.description)
        )
      ).toBe(true);
      expect(
        iosCheck.issues.some(
          (i) =>
            i.criterion === 'evidence_consistency' &&
            i.evidenceId === 'ev-1' &&
            /duplicate sequence number 10/i.test(i.description)
        )
      ).toBe(true);
    });

    it('detects malformed JSON, impossible calendar dates (Feb 30), and non-RFC5737 routable public IPs', () => {
      const badCandidate = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);
      badCandidate.evidence[1] = {
        id: 'ev-2',
        label: 'IAM Audit Event',
        category: 'CloudTrail JSON',
        formatHint: 'json',
        content: '{ "eventTime": "2026-02-30T10:15:00Z", "sourceIPAddress": "8.8.4.4", unquotedKey: true }',
      };

      const check = runDeterministicQualityChecks(badCandidate);
      expect(check.issues.some((i) => i.criterion === 'technical_accuracy' && /JSON/i.test(i.description))).toBe(true);
      expect(check.issues.some((i) => i.criterion === 'evidence_consistency' && /2026-02-30/i.test(i.description))).toBe(
        true
      );
      expect(check.issues.some((i) => i.criterion === 'operational_realism' && /8\.8\.4\.4/.test(i.description))).toBe(true);
    });

    it('auto-normalizes pretty-printed multi-object JSON Kubernetes Audit Logs to valid NDJSON and corroborates pod CIDR in rootCause', () => {
      const k8sCandidate = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);
      k8sCandidate.evidence[1] = {
        id: 'ev-2',
        label: 'Kubernetes Audit Log',
        category: 'Audit JSON',
        formatHint: 'json',
        content: [
          '```json',
          '{',
          '  "kind": "Event",',
          '  "auditID": "a1b2c3",',
          '  "stageTimestamp": "2026-12-10T10:15:00Z",',
          '  "sourceIPs": ["10.244.2.15"],',
          '  "verb": "get",',
          '}',
          '{',
          '  "kind": "Event",',
          '  "auditID": "d4e5f6",',
          '  "stageTimestamp": "2026-12-10T10:15:05Z",',
          '  "sourceIPs": ["10.244.2.15"],',
          '  "verb": "list"',
          '}',
          '```',
        ].join('\n'),
      };

      const check = runDeterministicQualityChecks({
        ...k8sCandidate,
        rootCause:
          'A misconfigured ClusterRoleBinding allowed pods in 10.244.0.0/16 to list cluster-wide secrets without namespace isolation.',
      });

      expect(check.issues.some((i) => /JSON/i.test(i.description))).toBe(false);
      expect(check.issues.some((i) => /10\.244\.0\.0\/16/.test(i.description))).toBe(false);
      // Normalized into valid single-line NDJSON
      const normalizedLines = k8sCandidate.evidence[1].content.split('\n');
      expect(normalizedLines).toHaveLength(2);
      expect(() => JSON.parse(normalizedLines[0])).not.toThrow();
      expect(() => JSON.parse(normalizedLines[1])).not.toThrow();
    });

    it('detects missing canonical evidence, uncorroborated briefing IPs, and chronological timeline defects', () => {
      const canonical = makeBaselineCanonical();
      canonical.incidentTimeline = [
        { timestamp: '2026-12-10T09:15:00Z', actorOrDevice: 'BR-RTR-01', event: 'Later event', evidenceId: 'ev-2' },
        { timestamp: '2026-12-10T09:14:00Z', actorOrDevice: 'BR-RTR-01', event: 'Earlier event', evidenceId: 'ev-2' },
      ];
      const canonicalIssues = validateCanonicalScenario(canonical, 'Easy');
      expect(canonicalIssues.some((i) => /out of chronological order/i.test(i.description))).toBe(true);

      const candidate = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);
      candidate.briefing += ' Monitoring also observed probing from 198.51.100.99.';
      candidate.evidence = [candidate.evidence[0]]; // omits ev-2 planned in canonical!

      const check = runDeterministicQualityChecks(candidate, canonical);
      expect(
        check.issues.some(
          (i) => i.severity === 'critical' && /omitted planned canonical evidence artifact "ev-2"/i.test(i.description)
        )
      ).toBe(true);
      expect(
        check.issues.some(
          (i) => i.criterion === 'evidence_consistency' && /198\.51\.100\.99/.test(i.description)
        )
      ).toBe(true);
    });

    it('corroborates briefing CIDR subnets via host IPs in evidence while still flagging truly uncorroborated CIDRs or host IPs', () => {
      const candidate = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);
      candidate.briefing =
        'Alerts indicate anomalous flows from external range 198.51.100.0/24 through DMZ 172.16.10.0/24 toward internal segment 10.20.30.0.';
      candidate.evidence[0] = {
        ...candidate.evidence[0],
        content: [
          '2026-12-10T09:10:00Z fw-01 %ASA-4-106023: Deny tcp src outside:198.51.100.42/51422 dst dmz:172.16.10.15/443 by access-group OUTSIDE-IN',
          '2026-12-10T09:11:00Z fw-01 %ASA-6-302013: Built outbound TCP connection for dmz:172.16.10.15/443 to inside:10.20.30.25/8443',
          '2026-12-10T09:12:00Z sw-01 %SEC-5-POLICY: Traffic observed from 10.20.30.25 toward TACACS+ 10.10.50.10',
        ].join('\n'),
      };

      const corroboratedCheck = runDeterministicQualityChecks(candidate);
      expect(
        corroboratedCheck.issues.filter((i) => /Incident briefing references IP/i.test(i.description))
      ).toHaveLength(0);

      const uncorroboratedCandidate = cloneCandidate(candidate);
      uncorroboratedCandidate.briefing += ' Additional scans hit 203.0.113.0/24.';
      const missingCidrCheck = runDeterministicQualityChecks(uncorroboratedCandidate);
      expect(
        missingCidrCheck.issues.some(
          (i) => i.criterion === 'evidence_consistency' && /203\.0\.113\.0/.test(i.description)
        )
      ).toBe(true);

      // Missing-route / omitted-ACL scenario: briefing states the target policy subnet 198.51.100.0/24
      // and expectedAnswer requires restoring it, even though the broken device config omits 198.51.100.x entirely.
      const omittedSubnetCandidate = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);
      omittedSubnetCandidate.briefing =
        'After maintenance on BR-RTR-01, partner traffic from 198.51.100.0/24 fails to reach internal management services.';
      omittedSubnetCandidate.expectedAnswer =
        'Restore the missing ACL permit and route entry for partner subnet 198.51.100.0/24 on BR-RTR-01.';
      omittedSubnetCandidate.evidence = [
        {
          id: 'ev-1',
          label: 'BR-RTR-01 Config',
          category: 'Cisco IOS-XE Config',
          formatHint: 'config',
          content: [
            'hostname BR-RTR-01',
            'ip access-list extended PARTNER-IN',
            ' 10 permit tcp 10.10.50.0 0.0.0.255 any eq 443',
            ' 20 deny ip any any log',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'BR-RTR-01 Routing Table',
          category: 'Route Table',
          formatHint: 'text',
          content: [
            'C 10.10.50.0/24 is directly connected, GigabitEthernet0/1',
            'S* 0.0.0.0/0 [1/0] via 10.10.50.254',
            'Gateway of last resort is 10.10.50.254 to network 0.0.0.0',
          ].join('\n'),
        },
      ];
      const omittedCheck = runDeterministicQualityChecks(omittedSubnetCandidate);
      expect(
        omittedCheck.issues.filter(
          (i) =>
            /Incident briefing references IP/i.test(i.description) ||
            /Expected answer requires identifying IP/i.test(i.description)
        )
      ).toHaveLength(0);
    });

    it('catches ambiguous/spoiler objectives, premature Hint 1 spoilers, ungrounded solution IPs, and unsafe remediation', () => {
      const candidate = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);
      candidate.objective =
        'Confirm that AAA authentication and authorization default lists use fallback method "none", allowing unauthenticated VTY logins when TACACS+ 10.10.50.10 is unreachable.';
      candidate.hints[0] =
        'AAA authentication and authorization default lists use fallback method "none", allowing unauthenticated VTY logins when TACACS+ 10.10.50.10 is unreachable.';
      candidate.expectedAnswer += ' Block indicator IP 203.0.113.77.';
      candidate.defensiveRecommendations = [
        'Apply permit ip any any on the outside ACL so management traffic is never interrupted.',
      ];

      const check = runDeterministicQualityChecks(candidate);
      expect(check.issues.some((i) => i.targetSection === 'objective' && /expectedAnswer/i.test(i.description))).toBe(
        true
      );
      expect(check.issues.some((i) => i.targetSection === 'hints' && /Hint 1/i.test(i.description))).toBe(true);
      expect(
        check.issues.some(
          (i) => i.criterion === 'challenge_solvability' && /203\.0\.113\.77/.test(i.description)
        )
      ).toBe(true);
      expect(
        check.issues.some(
          (i) =>
            i.severity === 'critical' &&
            i.criterion === 'remediation_effectiveness' &&
            /unsafe\/overly permissive control/i.test(i.description)
        )
      ).toBe(true);
    });
  });

  describe('Authoritative Server-Side Quality Gate Rules', () => {
    it('blocks release when blind solve fails solvability, diverges from expectedAnswer, or reports low confidence—even if reviewer marked approved=true', () => {
      const unsolvableVerdict = evaluateQualityGate({
        deterministicIssues: [],
        blindSolve: {
          derivedRootCause: 'Insufficient data to confirm cause.',
          supportingEvidenceCitations: ['ev-1'],
          proposedRemediation: 'Cannot determine safe fix.',
          competingHypotheses: ['TACACS+ down vs local privilege escalation'],
          missingInformationGaps: ['Missing syslog showing actual auth fallback decision'],
          solvableFromEvidenceAlone: false,
          confidence: 'medium',
          tokensUsed: 100,
        },
        technicalReview: {
          approved: true,
          blindSolveAligned: true,
          confidenceLevel: 'high',
          discoveredValidAlternatives: [],
          criteriaScores: makePassingCriteriaScores(),
          issues: [],
          tokensUsed: 120,
        },
      });
      expect(unsolvableVerdict.passed).toBe(false);
      expect(unsolvableVerdict.criticalCount).toBeGreaterThanOrEqual(1);

      const misalignedVerdict = evaluateQualityGate({
        deterministicIssues: [],
        blindSolve: {
          derivedRootCause: 'Misconfigured OSPF area ID on edge router.',
          supportingEvidenceCitations: ['ev-1'],
          proposedRemediation: 'Set matching OSPF area 0.',
          competingHypotheses: [],
          missingInformationGaps: [],
          solvableFromEvidenceAlone: true,
          confidence: 'high',
          tokensUsed: 100,
        },
        technicalReview: {
          approved: true,
          blindSolveAligned: false,
          confidenceLevel: 'medium',
          discoveredValidAlternatives: [],
          criteriaScores: makePassingCriteriaScores(),
          issues: [],
          tokensUsed: 120,
        },
      });
      expect(misalignedVerdict.passed).toBe(false);
      expect(misalignedVerdict.blockingIssues.some((i) => i.criterion === 'answer_correctness')).toBe(true);

      const lowConfidenceVerdict = evaluateQualityGate({
        deterministicIssues: [],
        blindSolve: {
          derivedRootCause: 'Likely AAA fallback issue.',
          supportingEvidenceCitations: ['ev-1'],
          proposedRemediation: 'Replace none with local.',
          competingHypotheses: [],
          missingInformationGaps: [],
          solvableFromEvidenceAlone: true,
          confidence: 'high',
          tokensUsed: 100,
        },
        technicalReview: {
          approved: true,
          blindSolveAligned: true,
          confidenceLevel: 'low',
          discoveredValidAlternatives: [],
          criteriaScores: makePassingCriteriaScores(),
          issues: [],
          tokensUsed: 120,
        },
      });
      expect(lowConfidenceVerdict.passed).toBe(false);
    });

    it('permits release when only minor issues remain and all critical/major checks pass', () => {
      const verdict = evaluateQualityGate({
        deterministicIssues: [
          {
            id: 'det-minor-1',
            severity: 'minor',
            criterion: 'operational_realism',
            targetSection: 'evidence',
            description: 'Artifact ev-2 uses short timestamp style.',
            suggestedFix: 'Optionally use full RFC 3339 timestamps.',
            source: 'deterministic',
          },
        ],
        blindSolve: {
          derivedRootCause: 'AAA fallback method none permits unauthenticated VTY logins.',
          supportingEvidenceCitations: ['ev-1', 'ev-2'],
          proposedRemediation: 'Replace fallback none with local and apply VTY ACL.',
          competingHypotheses: [],
          missingInformationGaps: [],
          solvableFromEvidenceAlone: true,
          confidence: 'high',
          tokensUsed: 90,
        },
        technicalReview: {
          approved: true,
          blindSolveAligned: true,
          confidenceLevel: 'high',
          discoveredValidAlternatives: ['Enable local-case fallback with secondary TACACS+ host.'],
          criteriaScores: makePassingCriteriaScores(),
          issues: [],
          tokensUsed: 110,
        },
      });

      expect(verdict.passed).toBe(true);
      expect(verdict.minorCount).toBe(1);
      expect(verdict.blockingIssues).toEqual([]);
    });
  });

  describe('End-to-End 4-Stage Pipeline, Blind Solve Isolation, Targeted Correction & Revalidation', () => {
    it('executes Design -> Generate -> Targeted Correction -> Blind Solve (with NO hidden answers/hints) -> Review, merging discovered alternatives', async () => {
      const dataDir = createTempDir();
      tempDirs.push(dataDir);
      const config = loadServerConfig({
        dataDir,
        geminiApiKey: 'test-key-mocked',
        aiReviewMode: 'always',
        generationPipelineMode: 'multi_stage',
        strictQualityGate: true,
        maxScenarioCorrectionRounds: 2,
        maxScenarioQcAttempts: 2,
      });

      const canonical = makeBaselineCanonical();
      const easyRef = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);
      const stagesObserved: string[] = [];
      let blindSolvePromptSeen = '';

      const sdkMock = vi.fn(
        async (params: {
          contents: string;
          config?: { systemInstruction?: string; responseSchema?: { required?: string[] } };
        }) => {
          const req = params.config?.responseSchema?.required ?? [];

          // Stage 1: Canonical Scenario Design
          if (req.includes('technicalEnvironment') && req.includes('rootCause')) {
            stagesObserved.push('stage1_design');
            return {
              text: JSON.stringify(canonical),
              usageMetadata: { totalTokenCount: 300 },
            };
          }

          // Stage 2: Content Generation — inject a targeted Cisco IOS ACL syntax defect in ev-1 + missing ev-2? Keep ev-1 bad IP/JSON or unsafe remediation on ev-2 so deterministic check triggers targeted correction BEFORE spending Stage 3 review tokens!
          if (req.includes('evidence')) {
            stagesObserved.push('stage2_generate');
            const flawed = cloneCandidate(easyRef);
            // Inject an impossible calendar timestamp in ev-2 to force deterministic correction without wasting AI review tokens
            flawed.evidence[1] = {
              ...flawed.evidence[1],
              content:
                '2026-02-30T09:14:02Z BR-RTR-01 %AAA-4-SERV_UNREACH: TACACS+ server 10.10.50.10 unreachable\n' +
                '2026-02-30T09:14:18Z BR-RTR-01 %SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: ops_temp] [Source: 198.51.100.22] [method: none]',
            };
            return {
              text: JSON.stringify(withRawSelectionTasks(flawed, 'Easy')),
              usageMetadata: { totalTokenCount: 400 },
            };
          }

          // Stage 4: Targeted Correction — patch ONLY ev-2, preserving ev-1 untouched
          const contentsStr =
            typeof params.contents === 'string'
              ? params.contents
              : JSON.stringify(params.contents ?? '');
          if (
            params.config?.systemInstruction?.includes('surgical QA corrections') ||
            contentsStr.includes('STAGE 4')
          ) {
            stagesObserved.push('stage4_targeted_correction');
            return {
              text: JSON.stringify({
                evidencePatches: [
                  {
                    id: 'ev-2',
                    content: easyRef.evidence[1].content,
                  },
                ],
              }),
              usageMetadata: { totalTokenCount: 150 },
            };
          }

          // Stage 3A: Blind Solve (MUST NOT contain private expectedAnswer, hints, or canonicalScenario!)
          if (req.includes('derivedRootCause') && req.includes('solvableFromEvidenceAlone')) {
            stagesObserved.push('stage3a_blind_solve');
            blindSolvePromptSeen = `${params.config?.systemInstruction ?? ''}\n${contentsStr}`;
            return {
              text: JSON.stringify({
                derivedRootCause:
                  'BR-RTR-01 AAA authentication and authorization default lists fall back to method none when TACACS+ 10.10.50.10 is unreachable.',
                supportingEvidenceCitations: ['ev-1', 'ev-2'],
                proposedRemediation:
                  'Replace fallback method none with local break-glass secret and restrict VTY SSH via access-class ACL.',
                competingHypotheses: [],
                missingInformationGaps: [],
                solvableFromEvidenceAlone: true,
                confidence: 'high',
              }),
              usageMetadata: { totalTokenCount: 180 },
            };
          }

          // Stage 3B: Technical Review — approves & adds a discovered valid alternative
          if (req.includes('blindSolveAligned') && req.includes('criteriaScores')) {
            stagesObserved.push('stage3b_technical_review');
            return {
              text: JSON.stringify({
                approved: true,
                blindSolveAligned: true,
                confidenceLevel: 'high',
                discoveredValidAlternatives: [
                  'Add redundant TACACS+ server group member and replace fallback none with local-case.',
                ],
                criteriaScores: makePassingCriteriaScores(),
                issues: [],
              }),
              usageMetadata: { totalTokenCount: 200 },
            };
          }

          throw new Error(`Unexpected schema call: ${req.join(',')}`);
        }
      );

      const gateway = createGeminiGateway(
        config,
        new StructuredLogger(true),
        new MetricsRegistry(),
        sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
      );

      const generated = await gateway.generateScenario({
        difficulty: 'Easy',
        domain: 'AAA, TACACS+ and RADIUS',
        avoidTitles: [],
      });

      // Deterministic check caught Feb 30 BEFORE spending Stage 3 review calls, then targeted correction fixed ev-2, then Blind Solve + Technical Review passed!
      expect(stagesObserved).toEqual([
        'stage1_design',
        'stage2_generate',
        'stage4_targeted_correction',
        'stage3a_blind_solve',
        'stage3b_technical_review',
      ]);

      // Sound artifact ev-1 remained untouched without regenerating the whole scenario
      expect(generated.evidence[0].content).toBe(easyRef.evidence[0].content);
      expect(generated.evidence[1].content).toBe(easyRef.evidence[1].content);

      // Verify Stage 3A blind solver was strictly isolated from private answers/hints/canonical design
      expect(blindSolvePromptSeen).not.toContain(canonical.rootCause.mechanism);
      expect(blindSolvePromptSeen).not.toContain('When CORP-ISE-01 became unreachable, the router fell back');
      expect(blindSolvePromptSeen).not.toContain('Identify the "group tacacs+ none" fallback misconfiguration on BR-RTR-01.');
      expect(blindSolvePromptSeen).toContain('BR-RTR-01 Running AAA Config');

      // Alternative answers merged from both canonical scenario & technical review
      expect(generated.acceptableAlternativeAnswers).toEqual(
        expect.arrayContaining([
          'Use local-case fallback alongside a secondary redundant TACACS+ server and VTY access-class ACL.',
          'Add redundant TACACS+ server group member and replace fallback none with local-case.',
        ])
      );

      // Audit trail populated for server-side storage
      expect(generated.canonicalScenario?.incidentId).toBe('INC-QA-E01');
      expect(generated.qualityAssurance?.pipelineMode).toBe('multi_stage');
      expect(generated.qualityAssurance?.correctionRoundsUsed).toBe(1);
      expect(generated.qualityAssurance?.blindSolveAligned).toBe(true);
      expect(generated.qualityAssurance?.stagesCompleted).toEqual([
        'scenario_design',
        'content_generation',
        'deterministic_validation',
        'targeted_correction_1',
        'independent_blind_solve',
        'independent_technical_review',
        'quality_gate_passed',
      ]);

      // Helper check: targeted patch merges cleanly without clobbering unrelated fields
      const repatched = mergeTargetedCorrectionPatch(
        generated,
        { objective: 'Updated neutral objective text.', tokensUsed: 50 },
        3
      );
      expect(repatched.objective).toBe('Updated neutral objective text.');
      expect(repatched.evidence.length).toBe(2);
    });

    it('terminates boundedly with ScenarioQualityGateError on unfixable quality failures without deducting user quota, saving unverified challenges, or leaking private fields', async () => {
      const dataDir = createTempDir();
      tempDirs.push(dataDir);
      const config = loadServerConfig({
        dataDir,
        geminiApiKey: 'test-key-mocked',
        aiReviewMode: 'always',
        generationPipelineMode: 'multi_stage',
        strictQualityGate: true,
        maxScenarioCorrectionRounds: 1,
        maxScenarioQcAttempts: 1,
        fallbackChallengePoolEnabled: true,
        quotaFreeDaily: 5,
        rateLimitGenPerMin: 50,
        rateLimitEvalPerMin: 50,
      });
      const store = new LocalAtomicStore(config);
      const metrics = new MetricsRegistry();
      const logger = new StructuredLogger(true);

      const canonical = makeBaselineCanonical();
      const easyRef = cloneCandidate(DETERMINISTIC_REFERENCE_SCENARIOS.Easy);

      let shouldFailGate = true;
      const sdkMock = vi.fn(
        async (params: {
          contents: unknown;
          config?: { systemInstruction?: string; responseSchema?: { required?: string[] } };
        }) => {
          const req = params.config?.responseSchema?.required ?? [];
          if (req.includes('technicalEnvironment')) {
            return { text: JSON.stringify(canonical), usageMetadata: { totalTokenCount: 200 } };
          }
          if (req.includes('evidence')) {
            return {
              text: JSON.stringify({
                ...easyRef,
                selectionTasks: toRawSelectionTasks(
                  SAMPLE_DYNAMIC_SELECTION_FIELDS,
                  SAMPLE_DYNAMIC_SELECTION_RULES
                ),
              }),
              usageMetadata: { totalTokenCount: 300 },
            };
          }
          if (params.config?.systemInstruction?.includes('surgical QA corrections')) {
            return {
              text: JSON.stringify({
                briefing: easyRef.briefing,
              }),
              usageMetadata: { totalTokenCount: 100 },
            };
          }
          if (req.includes('derivedRootCause')) {
            return {
              text: JSON.stringify({
                derivedRootCause: shouldFailGate
                  ? 'Completely different unresolved conclusion'
                  : 'BR-RTR-01 AAA authentication falls back to none during TACACS+ 10.10.50.10 outage.',
                supportingEvidenceCitations: ['ev-1', 'ev-2'],
                proposedRemediation: 'Replace none with local and restrict VTY.',
                competingHypotheses: [],
                missingInformationGaps: shouldFailGate ? ['Critical correlation missing'] : [],
                solvableFromEvidenceAlone: !shouldFailGate,
                confidence: shouldFailGate ? 'low' : 'high',
              }),
              usageMetadata: { totalTokenCount: 140 },
            };
          }
          if (req.includes('blindSolveAligned')) {
            return {
              text: JSON.stringify({
                approved: !shouldFailGate,
                blindSolveAligned: !shouldFailGate,
                confidenceLevel: shouldFailGate ? 'low' : 'high',
                discoveredValidAlternatives: shouldFailGate
                  ? []
                  : ['Alternate valid TACACS+ local-case break-glass fix'],
                criteriaScores: makePassingCriteriaScores(),
                issues: shouldFailGate
                  ? [
                      {
                        severity: 'critical',
                        criterion: 'challenge_solvability',
                        targetSection: 'evidence',
                        description: 'Evidence gaps prevent unambiguous root cause derivation.',
                        suggestedFix: 'Add missing AAA authentication log trace.',
                      },
                    ]
                  : [],
              }),
              usageMetadata: { totalTokenCount: 150 },
            };
          }
          // Evaluate submission mock
          return {
            text: JSON.stringify({
              resultStatus: 'correct',
              correct: true,
              scorePercent: 95,
              feedback: 'Accepted valid alternative remediation approach.',
              whatYouGotRight: ['Recognized valid alternative AAA fallback architecture'],
              whatYouMissed: [],
              rubricBreakdown: [
                {
                  category: 'Root-cause identification',
                  scorePercent: 95,
                  maxWeight: 40,
                  assessment: 'strong',
                  rationale: 'Accurate.',
                },
                {
                  category: 'Remediation & hardening',
                  scorePercent: 95,
                  maxWeight: 60,
                  assessment: 'strong',
                  rationale: 'Accurate alternative accepted.',
                },
              ],
            }),
            usageMetadata: { totalTokenCount: 120 },
          };
        }
      );

      const gateway = createGeminiGateway(
        config,
        logger,
        metrics,
        sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const tokenVerifier: TokenVerifier = vi.fn(async () => ({
        uid: 'qa-engineer-1',
        email: 'qa@example.com',
        emailVerified: true,
        name: 'QA Engineer',
      }));
      const { app } = await createApp({
        config,
        store,
        gemini: gateway,
        tokenVerifier: wrapTokenVerifierWithTestEligibility(tokenVerifier, store),
        logger,
        metrics,
      });

      // 1. Unfixable quality gate rejection must return friendly 502 error, refund player quota, and save NOTHING to Challenge Library
      const rejectedRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer valid-token')
        .send({ difficulty: 'Easy', domain: 'AAA, TACACS+ and RADIUS' });

      expect(rejectedRes.status).toBe(502);
      expect(rejectedRes.body.errorCode).toBe('quality_gate_rejected');
      expect(rejectedRes.body.error).toBe(CUSTOMER_QUALITY_GATE_FAILED_MESSAGE);
      expect(JSON.stringify(rejectedRes.body)).not.toContain('canonicalScenario');

      const entAfterReject = await request(app)
        .get('/api/account/entitlements')
        .set('Authorization', 'Bearer valid-token');
      expect(entAfterReject.body.dailyUsed).toBe(0);

      const libAfterReject = await request(app)
        .get('/api/dynamic-challenges/library')
        .set('Authorization', 'Bearer valid-token');
      expect(libAfterReject.body.summary.total).toBe(0);

      // 2. Now pass validation: verify zero leaks of private canonicalScenario / qualityAssurance / expectedAnswer / acceptableAlternativeAnswers / rubric
      shouldFailGate = false;
      const acceptedRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer valid-token')
        .send({ difficulty: 'Easy', domain: 'AAA, TACACS+ and RADIUS' });

      expect(acceptedRes.status).toBe(200);
      expect(acceptedRes.body.challengeId).toBeTruthy();
      expect(acceptedRes.body.canonicalScenario).toBeUndefined();
      expect(acceptedRes.body.qualityAssurance).toBeUndefined();
      expect(acceptedRes.body.acceptableAlternativeAnswers).toBeUndefined();
      expect(acceptedRes.body.expectedAnswer).toBeUndefined();
      expect(acceptedRes.body.rubric).toBeUndefined();

      // Verify server stored canonicalScenario, qualityAssurance, and acceptableAlternativeAnswers on the server record
      const storedRecord = await store.getSavedChallengeForOwner('qa-engineer-1', acceptedRes.body.challengeId);
      expect(storedRecord.status).toBe('ok');
      expect(storedRecord.scenario?.canonicalScenario?.incidentId).toBe('INC-QA-E01');
      expect(storedRecord.scenario?.qualityAssurance?.blindSolveAligned).toBe(true);
      expect(storedRecord.scenario?.acceptableAlternativeAnswers).toContain(
        'Alternate valid TACACS+ local-case break-glass fix'
      );

      // Verify deterministic grading solves with 0 additional Gemini calls and /resume never leaks private data
      const callsBeforeSubmit = sdkMock.mock.calls.length;
      const submitRes = await request(app)
        .post(`/api/dynamic-challenges/${acceptedRes.body.sessionId}/submit`)
        .set('Authorization', 'Bearer valid-token')
        .send({ answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS });

      expect(submitRes.status).toBe(200);
      expect(submitRes.body.correct).toBe(true);
      expect(sdkMock.mock.calls.length).toBe(callsBeforeSubmit);

      const replayRes = await request(app)
        .post(`/api/dynamic-challenges/library/${acceptedRes.body.challengeId}/replay`)
        .set('Authorization', 'Bearer valid-token');
      expect(replayRes.status).toBe(200);
      expect(replayRes.body.challenge.canonicalScenario).toBeUndefined();
      expect(replayRes.body.challenge.qualityAssurance).toBeUndefined();
      expect(replayRes.body.challenge.acceptableAlternativeAnswers).toBeUndefined();
      expect(replayRes.body.challenge.expectedAnswer).toBeUndefined();

      // Ensure ScenarioQualityGateError maps cleanly via constructor check
      expect(new ScenarioQualityGateError([], 'rejected').status).toBe(502);
    });
  });
});
