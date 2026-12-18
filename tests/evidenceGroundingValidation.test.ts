import { describe, expect, it, vi } from 'vitest';
import {
  detectsInsufficientEvidenceQualification,
  validateEvidenceGrounding,
  type EvidenceGroundingInput,
} from '../server/evidenceGroundingValidator';
import { runDeterministicQualityChecks } from '../server/scenarioPipeline';
import { gradeAcademySubmission } from '../server/academy/grader';
import { getAcademyChallengeById, getAllAcademyChallenges } from '../server/academy/index';
import { validateAcademyChallenges } from '../server/academy/validator';
import { CAMPAIGN_TUTOR_SPECS } from '../server/campaignSpecs';
import { ROOMS } from '../src/data/levels';
import {
  poolScenarioToGeneratedData,
  SEED_FALLBACK_POOL_SCENARIOS,
} from '../server/fallbackPool';

function createValidBaseInput(): EvidenceGroundingInput {
  return {
    mode: 'dynamic',
    id: 'INC-TEST-GROUNDING-01',
    title: 'Unexpected External RDP Connections Reaching Internal Finance Host',
    briefing:
      'SOC telemetry alerted that external host 198.51.100.77 established TCP/3389 sessions to internal finance workstation 10.40.20.15 through edge router FW-EDGE-01 (203.0.113.1).',
    objective:
      'Determine which firewall rule permitted external TCP/3389 access to 10.40.20.15 and provide a safe remediation.',
    topology: {
      summary: 'External host 198.51.100.77 traversing FW-EDGE-01 (203.0.113.1) to 10.40.20.15.',
      nodes: [
        { id: 'ext', label: 'External Host', type: 'endpoint', ipOrCidr: '198.51.100.77', zone: 'Internet' },
        { id: 'fw1', label: 'FW-EDGE-01', type: 'firewall', ipOrCidr: '203.0.113.1', zone: 'Perimeter' },
        { id: 'fin1', label: 'FIN-WS-15', type: 'endpoint', ipOrCidr: '10.40.20.15', zone: 'Finance VLAN' },
      ],
      links: [
        { from: 'ext', to: 'fw1', label: 'WAN', protocol: 'TCP/3389' },
        { from: 'fw1', to: 'fin1', label: 'Finance', protocol: 'TCP/3389' },
      ],
    },
    evidence: [
      {
        id: 'ev-1',
        label: 'FW-EDGE-01 Ingress ACL',
        category: 'Firewall Policy',
        content: [
          'ip access-list extended WAN_IN',
          ' 10 permit tcp any host 10.40.20.15 eq 3389 log',
          ' 20 deny tcp any 10.40.20.0 0.0.0.255 eq 3389 log',
          ' 30 permit tcp any host 10.40.20.10 eq 443',
          ' 40 deny ip any any log',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'FW-EDGE-01 Connection Syslog',
        category: 'Firewall Log',
        content: [
          '2026-12-10T09:14:02Z FW-EDGE-01 %FW-6-PERMIT: acl=WAN_IN rule=10 proto=TCP src=198.51.100.77:51422 dst=10.40.20.15:3389 action=PERMIT',
          '2026-12-10T09:14:09Z FW-EDGE-01 %FW-6-STATS: rule=10 hits=42 rule=20 hits=0',
        ].join('\n'),
      },
    ],
    incidentSummary:
      'External host 198.51.100.77 reached TCP/3389 on 10.40.20.15 because rule 10 in WAN_IN permitted RDP from any source ahead of rule 20.',
    rootCause:
      'Rule 10 on FW-EDGE-01 (`10 permit tcp any host 10.40.20.15 eq 3389 log`) matched external RDP connections first under top-down ACL evaluation, shadowing rule 20 (`deny tcp any 10.40.20.0 0.0.0.255 eq 3389 log`).',
    expectedAnswer:
      'Rule 10 in WAN_IN on FW-EDGE-01 permitted TCP/3389 from any source to 10.40.20.15, shadowing rule 20 (hits=0). Remove rule 10 (`no 10`), terminate active sessions from 198.51.100.77, and restrict administrative RDP strictly to a VPN jump subnet with MFA.',
    supportingEvidence: [
      {
        evidenceId: 'ev-1',
        artifactLabel: 'FW-EDGE-01 Ingress ACL',
        finding:
          'Line 2 configures `10 permit tcp any host 10.40.20.15 eq 3389 log` above line 3 (`20 deny tcp any 10.40.20.0 0.0.0.255 eq 3389 log`).',
        supportsConclusion: 'Shows rule 10 shadows rule 20 under first-match evaluation.',
      },
      {
        evidenceId: 'ev-2',
        artifactLabel: 'FW-EDGE-01 Connection Syslog',
        finding:
          'Line 1 logs rule=10 permitting 198.51.100.77 to 10.40.20.15:3389 while line 2 reports rule=10 hits=42 and rule=20 hits=0.',
        supportsConclusion: 'Confirms external RDP packets matched rule 10 and bypassed rule 20.',
      },
    ],
    stepByStepExplanation: [
      'Inspect ev-1 line 2 to identify the overbroad permit rule at sequence 10.',
      'Correlate ev-2 line 1 and line 2 confirming 198.51.100.77 matched rule 10 (42 hits) while rule 20 stayed at 0 hits.',
    ],
    evaluationCriteria: [
      'Identify rule 10 in WAN_IN on FW-EDGE-01 permitting TCP/3389 from any source to 10.40.20.15 and shadowing rule 20.',
      'Correlate FW-EDGE-01 syslog showing 198.51.100.77 matching rule 10 with 42 hits and rule 20 at 0 hits.',
      'Specify removing rule 10, terminating active external RDP sessions, and enforcing VPN/MFA-gated administrative access.',
    ],
    rubric: [
      {
        category: 'Root Cause Identification',
        criteria: 'Identify rule 10 permitting TCP/3389 to 10.40.20.15 ahead of rule 20 on FW-EDGE-01.',
        evidenceRefs: ['ev-1', 'ev-2'],
      },
      {
        category: 'Evidence Correlation',
        criteria: 'Correlate 198.51.100.77 matching rule 10 (42 hits) while rule 20 has 0 hits.',
        evidenceRefs: ['ev-2'],
      },
      {
        category: 'Remediation & Verification',
        criteria: 'Remove rule 10, terminate active sessions, and verify external TCP/3389 probes hit rule 20.',
        evidenceRefs: ['ev-1'],
      },
    ],
    containmentSteps: [
      'Remove rule 10 (`no 10`) from WAN_IN on FW-EDGE-01 and clear active sessions from 198.51.100.77.',
    ],
    remediationSteps: [
      'Require VPN bastion ingress with MFA and enforce `ip ssh version 2` plus `Network Level Authentication (NLA)` on 10.40.20.15.',
      'Configure `access-class MGMT_ONLY in` and enable automated shadow-rule checks in firewall CI/CD.',
    ],
    verificationSteps: [
      'Send a test TCP/3389 probe toward 10.40.20.15 from outside FW-EDGE-01 and confirm rule 20 increments deny hit counters.',
    ],
  };
}

describe('Comprehensive Evidence-Grounded Solution Validation System', () => {
  it('1. rejects solutions referencing a nonexistent IP address', () => {
    const input = createValidBaseInput();
    input.rootCause =
      'Rule 10 on FW-EDGE-01 allowed attacker jump host 203.0.113.249 to pivot directly into 10.40.20.15 over TCP/3389.';
    const report = validateEvidenceGrounding(input);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.code === 'UNGROUNDED_IP_ADDRESS' && i.description.includes('203.0.113.249'))).toBe(true);
  });

  it('2. rejects solutions referencing an unavailable configuration setting or nonexistent rule number', () => {
    const input = createValidBaseInput();
    input.rootCause =
      'FW-EDGE-01 is configured with `permit_rdp_global=true` on rule 99, which allowed 198.51.100.77 to reach 10.40.20.15.';
    const report = validateEvidenceGrounding(input);
    expect(report.valid).toBe(false);
    const configIssues = report.issues.filter((i) => i.code === 'UNGROUNDED_CONFIG_SETTING');
    expect(configIssues.length).toBeGreaterThanOrEqual(2);
    expect(configIssues.some((i) => i.description.includes('rule/sequence 99'))).toBe(true);
    expect(configIssues.some((i) => i.description.includes('permit_rdp_global=true'))).toBe(true);
  });

  it('3. rejects solutions claiming historical monitoring results or external audits never provided', () => {
    const input = createValidBaseInput();
    input.incidentSummary =
      'Historical monitoring showed 198.51.100.77 probing FW-EDGE-01 for weeks, and last quarter\'s compliance report confirmed RDP was exposed.';
    const report = validateEvidenceGrounding(input);
    expect(report.valid).toBe(false);
    const histIssues = report.issues.filter((i) => i.code === 'FABRICATED_HISTORICAL_OR_EXTERNAL_SOURCE');
    expect(histIssues.length).toBeGreaterThanOrEqual(2);
  });

  it('4. rejects unsupported root causes (zero evidence overlap and log-absence fallacies)', () => {
    const unrelated = createValidBaseInput();
    unrelated.rootCause =
      'BGP autonomous system route hijacking caused DNSSEC key rollover failures across satellite transponders.';
    const unrelatedReport = validateEvidenceGrounding(unrelated);
    expect(unrelatedReport.valid).toBe(false);
    expect(unrelatedReport.issues.some((i) => i.code === 'UNSUPPORTED_ROOT_CAUSE')).toBe(true);

    const logAbsence = createValidBaseInput();
    logAbsence.rootCause =
      'Rule 10 permitted TCP/3389 from 198.51.100.77; the absence of a log entry proves that no attacker never accessed 10.40.20.15.';
    const fallacyReport = validateEvidenceGrounding(logAbsence);
    expect(fallacyReport.valid).toBe(false);
    expect(fallacyReport.issues.some((i) => i.code === 'UNSUPPORTED_ROOT_CAUSE')).toBe(true);
  });

  it('5. rejects solutions citing nonexistent evidence artifacts (ID or label)', () => {
    const input = createValidBaseInput();
    input.supportingEvidence = [
      ...(input.supportingEvidence ?? []),
      {
        evidenceId: 'ev-9',
        artifactLabel: 'EDR Endpoint Forensics Report',
        finding: 'Confirms malware execution on 10.40.20.15.',
        supportsConclusion: 'Establishes endpoint takeover.',
      },
    ];
    const report = validateEvidenceGrounding(input);
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.code === 'NONEXISTENT_EVIDENCE_ARTIFACT' && i.evidenceId === 'ev-9')).toBe(true);
  });

  it('6. rejects solutions referencing incorrect line numbers (out-of-range and wrong-line mismatch)', () => {
    const outOfRange = createValidBaseInput();
    outOfRange.supportingEvidence![0].finding =
      'Line 42 configures `10 permit tcp any host 10.40.20.15 eq 3389 log`.';
    const outOfRangeReport = validateEvidenceGrounding(outOfRange);
    expect(outOfRangeReport.valid).toBe(false);
    expect(
      outOfRangeReport.issues.some(
        (i) => i.code === 'INVALID_LINE_REFERENCE' && i.description.includes('only has 5 lines')
      )
    ).toBe(true);

    const wrongLine = createValidBaseInput();
    wrongLine.supportingEvidence![0].finding =
      'Line 4 shows `10 permit tcp any host 10.40.20.15 eq 3389 log`.';
    const wrongLineReport = validateEvidenceGrounding(wrongLine);
    expect(wrongLineReport.valid).toBe(false);
    expect(
      wrongLineReport.issues.some(
        (i) => i.code === 'INVALID_LINE_REFERENCE' && i.description.includes('actually appears on line 2')
      )
    ).toBe(true);
  });

  it('7. rejects solutions contradicting displayed ACL actions or key-value configurations', () => {
    const aclContradiction = createValidBaseInput();
    aclContradiction.rootCause =
      'Rule 10 denies all external TCP/3389 traffic to 10.40.20.15 on FW-EDGE-01.';
    const aclReport = validateEvidenceGrounding(aclContradiction);
    expect(aclReport.valid).toBe(false);
    expect(aclReport.issues.some((i) => i.code === 'EVIDENCE_CONTRADICTION')).toBe(true);

    const kvContradiction = createValidBaseInput();
    kvContradiction.evidence.push({
      id: 'ev-3',
      label: 'EC2 Metadata Config',
      category: 'Cloud Config',
      content: 'HttpTokens: optional\nPermitRootLogin yes',
    });
    kvContradiction.rootCause =
      'Rule 10 permitted 198.51.100.77 to 10.40.20.15 while HttpTokens is set to required on the host.';
    const kvReport = validateEvidenceGrounding(kvContradiction);
    expect(kvReport.valid).toBe(false);
    expect(
      kvReport.issues.some(
        (i) => i.code === 'EVIDENCE_CONTRADICTION' && i.description.includes('httptokens')
      )
    ).toBe(true);
  });

  it('8. rejects hypothetical impact presented as confirmed incident, while permitting conditional potential impact', () => {
    const confirmedImpact = createValidBaseInput();
    confirmedImpact.incidentSummary =
      'External host 198.51.100.77 connected via rule 10 and attackers exfiltrated all customer PII from 10.40.20.15.';
    const confirmedReport = validateEvidenceGrounding(confirmedImpact);
    expect(confirmedReport.valid).toBe(false);
    expect(confirmedReport.issues.some((i) => i.code === 'HYPOTHETICAL_AS_CONFIRMED_FACT')).toBe(true);

    const conditionalImpact = createValidBaseInput();
    conditionalImpact.incidentSummary =
      'External host 198.51.100.77 connected via rule 10; without endpoint authentication logs, potential impact could allow unauthorized RDP access if valid credentials were obtained.';
    const conditionalReport = validateEvidenceGrounding(conditionalImpact);
    expect(conditionalReport.valid).toBe(true);
  });

  it('9. rejects grading rubrics and Academy rules requiring unavailable evidence', () => {
    const dynRubric = createValidBaseInput();
    dynRubric.evaluationCriteria = [
      'Identify hidden attacker relay 198.51.100.250 and confirm prior security audit findings.',
    ];
    const dynReport = validateEvidenceGrounding(dynRubric);
    expect(dynReport.valid).toBe(false);
    expect(
      dynReport.issues.filter((i) => i.code === 'RUBRIC_REQUIRES_UNAVAILABLE_EVIDENCE').length
    ).toBeGreaterThanOrEqual(2);

    const acadInput = createValidBaseInput();
    acadInput.mode = 'academy';
    acadInput.academyRules = [
      {
        fieldId: 'attacker_ip',
        fieldLabel: 'Attacker IP',
        fieldType: 'ip_cidr',
        canonicalAnswer: '203.0.113.200',
      },
      {
        fieldId: 'primary_evidence',
        fieldLabel: 'Supporting Artifact',
        fieldType: 'evidence_ref',
        canonicalAnswer: 'ev-99',
      },
    ];
    const acadReport = validateEvidenceGrounding(acadInput);
    expect(acadReport.valid).toBe(false);
    expect(acadReport.issues.some((i) => i.code === 'RUBRIC_REQUIRES_UNAVAILABLE_EVIDENCE')).toBe(true);
    expect(acadReport.issues.some((i) => i.code === 'NONEXISTENT_EVIDENCE_ARTIFACT')).toBe(true);
  });

  it('10. accepts technically valid alternative answers in Academy grading', () => {
    const fw01 = getAcademyChallengeById('fw-01');
    expect(fw01).toBeDefined();
    const canonical = { ...fw01!.solution.canonicalAnswersByField };
    // Submit valid alternative vendor-equivalent Cisco syntax & phrasing (e.g. prefix notation, sequence label, alt CLI)
    const result = gradeAcademySubmission(fw01!, {
      ...canonical,
      shadowing_rule: 'seq 15',
      exposed_port: '3389/tcp',
    });
    expect(result.correct).toBe(true);
    expect(result.scorePercent).toBeGreaterThanOrEqual(80);
  });

  it('11. recognizes and does not falsely penalize players who correctly identify insufficient evidence', () => {
    expect(
      detectsInsufficientEvidenceQualification(
        'There is insufficient evidence in the provided logs to confirm whether data exfiltration occurred; additional endpoint logs are required.'
      )
    ).toBe(true);
    expect(
      detectsInsufficientEvidenceQualification(
        'Cannot be confirmed from the provided evidence without firewall session telemetry.'
      )
    ).toBe(true);

    // Ensure Academy grader does NOT trigger a disqualifying "negated" rejection when a player
    // includes a legitimate epistemic qualification about insufficient evidence alongside their finding
    const fw05 = getAcademyChallengeById('fw-05');
    expect(fw05).toBeDefined();
    const canonical = { ...fw05!.solution.canonicalAnswersByField };
    const result = gradeAcademySubmission(fw05!, {
      ...canonical,
      bypass_mechanism:
        'Stateless established checks ACK or RST TCP flags without tracking a session table; however, the provided evidence alone does not prove whether internal databases were compromised without host logs.',
    });
    expect(result.correct).toBe(true);
    const bypassField = result.fieldResults.find((f) => f.fieldId === 'bypass_mechanism');
    expect(bypassField?.rejectionReason).toBeUndefined();
    expect(bypassField?.status).toBe('correct');
  });

  it('12. passes valid challenge validation with zero Gemini API calls and zero network fetch calls', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const input = createValidBaseInput();
    const report = validateEvidenceGrounding(input);
    expect(report.valid).toBe(true);
    expect(report.criticalCount).toBe(0);
    expect(report.majorCount).toBe(0);

    // Also run the Dynamic deterministic pipeline quality gate directly on a pool scenario
    const sampleEntry = SEED_FALLBACK_POOL_SCENARIOS[0];
    const generated = poolScenarioToGeneratedData(sampleEntry);
    const detResult = runDeterministicQualityChecks({
      ...generated,
      difficulty: sampleEntry.difficulty,
    });
    expect(detResult.issues.filter((i) => i.severity === 'critical')).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('13. does NOT falsely reject legitimate remediation recommendations proposing configs not present in broken evidence', () => {
    const input = createValidBaseInput();
    input.remediationSteps = [
      'Enforce `HttpTokens: required` and `HttpPutResponseHopLimit: 1` on EC2 metadata services.',
      'Configure `PermitRootLogin no`, `PasswordAuthentication no`, and `transport input ssh` on management planes.',
      'Attach an S3 bucket policy requiring `aws:SourceVpce` and blocking link-local `169.254.0.0/16` and CGNAT `100.64.0.0/10` egress.',
      'Deploy `no ip http server` and SNMPv3 `authPriv` restricted to management bastion 10.250.99.5.',
    ];
    input.expectedAnswer =
      'Rule 10 in WAN_IN on FW-EDGE-01 permitted TCP/3389 from 198.51.100.77 to 10.40.20.15, shadowing rule 20. Immediately remove rule 10 (`no 10`), explicitly block link-local `169.254.0.0/16` where inapplicable, and enforce `Network Level Authentication (NLA)` with VPN MFA.';
    const report = validateEvidenceGrounding(input);
    expect(report.valid).toBe(true);
    expect(report.issues).toHaveLength(0);
  });

  it('14. verifies full-catalog evidence grounding across all 10 Campaign rooms, all 100 Academy challenges, and all 92 Dynamic fallback/seed scenarios', () => {
    // Campaign: all 10 rooms
    expect(ROOMS).toHaveLength(10);
    for (const room of ROOMS) {
      const spec = CAMPAIGN_TUTOR_SPECS[room.id];
      const report = validateEvidenceGrounding({
        mode: 'campaign',
        id: `room-${room.id}`,
        title: room.title,
        briefing: room.briefing,
        objective: room.objective,
        topologySummary: spec?.topologySummary,
        evidence: (spec?.visibleArtifacts ?? []).map((a) => ({
          id: a.id,
          label: a.label,
          category: a.category,
          content: a.content,
        })),
        incidentSummary: room.solutionAnalysis.incidentSummary,
        rootCause: room.solutionAnalysis.rootCause ?? undefined,
        supportingEvidence: room.solutionAnalysis.supportingEvidence,
        stepByStepExplanation: room.solutionAnalysis.stepByStepSolution,
        expectedAnswer: spec?.expectedSolution,
        containmentSteps: room.solutionAnalysis.containment,
        remediationSteps: room.solutionAnalysis.remediation,
        recoverySteps: room.solutionAnalysis.recovery,
        verificationSteps: room.solutionAnalysis.verification,
        keyTakeaways: room.solutionAnalysis.keyTakeaways,
      });
      expect(report.valid, `Campaign Room ${room.id} failed grounding: ${JSON.stringify(report.issues)}`).toBe(true);
    }

    // Academy: all 100 challenges
    const academyChallenges = getAllAcademyChallenges();
    expect(academyChallenges).toHaveLength(100);
    const academyReport = validateAcademyChallenges(academyChallenges, {
      enforceFullCatalogCount: true,
    });
    expect(academyReport.errors).toEqual([]);
    expect(academyReport.warnings).toEqual([]);

    // Dynamic fallback & seed pool: all 92 scenarios
    expect(SEED_FALLBACK_POOL_SCENARIOS.length).toBeGreaterThanOrEqual(92);
    for (const entry of SEED_FALLBACK_POOL_SCENARIOS) {
      const s = poolScenarioToGeneratedData(entry);
      const report = validateEvidenceGrounding({
        mode: 'dynamic',
        id: s.incidentId,
        title: s.title,
        briefing: s.briefing,
        objective: s.objective,
        topology: s.topology,
        evidence: s.evidence,
        incidentSummary: s.incidentSummary,
        rootCause: s.rootCause,
        explanation: s.explanation,
        expectedAnswer: s.expectedAnswer,
        supportingEvidence: s.supportingEvidence,
        stepByStepExplanation: s.stepByStepExplanation,
        evaluationCriteria: s.evaluationCriteria,
        rubric: s.rubric,
        containmentSteps: s.containmentSteps,
        remediationSteps: s.remediationSteps,
        recoverySteps: s.recoverySteps,
        verificationSteps: s.verificationSteps,
        keyTakeaways: s.keyTakeaways,
      });
      expect(
        report.valid,
        `Dynamic scenario ${s.incidentId} (${entry.difficulty}) failed grounding: ${JSON.stringify(report.issues)}`
      ).toBe(true);
    }
  });
});
