import { describe, expect, it } from 'vitest';
import {
  applySafeDeterministicConsistencyFixes,
  cidrContainsIpv4,
  reconcileEvaluationFeedback,
  validateChallengeConsistency,
  type ChallengeConsistencyInput,
} from '../server/challengeConsistencyValidator';
import { runDeterministicQualityChecks } from '../server/scenarioPipeline';
import { ROOMS } from '../src/data/levels';
import {
  getCampaignRoomHints,
  getCampaignRoomSolutionAnalysis,
} from '../server/campaignSolutions';
import { CAMPAIGN_TUTOR_SPECS } from '../server/campaignSpecs';
import { getAllAcademyChallenges } from '../server/academy/index';
import { validateAcademyChallenges } from '../server/academy/validator';
import { gradeAcademySubmission } from '../server/academy/grader';
import {
  SEED_FALLBACK_POOL_SCENARIOS,
  poolScenarioToGeneratedData,
} from '../server/fallbackPool';

function makeValidFirewallScenario(
  overrides: Partial<ChallengeConsistencyInput> = {}
): ChallengeConsistencyInput {
  return {
    mode: 'dynamic',
    id: 'INC-CONSISTENCY-BASE-01',
    difficulty: 'Medium',
    domain: 'Firewall & ACL Security',
    title: 'Unexpected External RDP Access Reaching Finance Host',
    briefing:
      'SOC telemetry alerted that external host 198.51.100.77 established TCP/3389 sessions to finance workstation 10.40.20.15 (in subnet 10.40.20.0/24) through perimeter firewall FW-EDGE-01 (203.0.113.1).',
    objective:
      'Determine which firewall rule permitted external TCP/3389 access to 10.40.20.15 and provide a safe remediation.',
    topology: {
      summary:
        'External host 198.51.100.77 traversing FW-EDGE-01 (203.0.113.1) to finance host 10.40.20.15 in 10.40.20.0/24.',
      nodes: [
        { id: 'ext', label: 'External Host', type: 'endpoint', ipOrCidr: '198.51.100.77', zone: 'Internet', evidenceIds: ['ev-2'] },
        { id: 'fw1', label: 'FW-EDGE-01', type: 'firewall', ipOrCidr: '203.0.113.1', zone: 'Perimeter', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'fin1', label: 'FIN-WS-15', type: 'endpoint', ipOrCidr: '10.40.20.15', zone: 'Finance VLAN', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'ext', to: 'fw1', label: 'WAN', protocol: 'TCP/3389' },
        { from: 'fw1', to: 'fin1', label: 'Finance', protocol: 'TCP/3389' },
      ],
    },
    evidence: [
      {
        id: 'ev-1',
        label: 'FW-EDGE-01 Ingress ACL Config',
        category: 'Firewall Policy',
        content: [
          'hostname FW-EDGE-01',
          'interface GigabitEthernet0/0',
          ' ip address 203.0.113.1 255.255.255.252',
          ' ip access-group WAN_IN in',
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
    hints: [
      'Inspect the FW-EDGE-01 Ingress ACL Config top-to-bottom and note how first-match processing orders rules for TCP/3389.',
      'Correlate FW-EDGE-01 Connection Syslog rule hit counters with sequence 10 and sequence 20 in WAN_IN.',
      'Removing sequence 10 while keeping sequence 20 and sequence 30 preserves HTTPS on TCP/443 and blocks external RDP.',
    ],
    incidentSummary:
      'External host 198.51.100.77 connected over RDP (TCP/3389) to 10.40.20.15 in 10.40.20.0/24 because sequence 10 in WAN_IN matched first.',
    rootCause:
      'Sequence 10 on FW-EDGE-01 permitted TCP/3389 from any source to 10.40.20.15 ahead of sequence 20, shadowing the finance subnet RDP deny rule under top-down evaluation.',
    expectedAnswer:
      'Remove rule 10 from WAN_IN on FW-EDGE-01 so rule 20 denies external RDP to 10.40.20.15, terminate active sessions from 198.51.100.77, and verify TCP/443 to 10.40.20.10 remains operational.',
    supportingEvidence: [
      {
        evidenceId: 'ev-1',
        artifactLabel: 'FW-EDGE-01 Ingress ACL Config',
        finding: 'Line 6 configures sequence 10 permitting TCP/3389 to 10.40.20.15 ahead of line 7 denying 10.40.20.0/24.',
        supportsConclusion: 'Establishes top-down ACL shadowing.',
      },
      {
        evidenceId: 'ev-2',
        artifactLabel: 'FW-EDGE-01 Connection Syslog',
        finding: 'Line 1 shows rule=10 permitting 198.51.100.77 to 10.40.20.15:3389 and line 2 reports rule=10 hits=42, rule=20 hits=0.',
        supportsConclusion: 'Confirms live traffic matched sequence 10.',
      },
    ],
    stepByStepExplanation: [
      'Review WAN_IN ACL entries in FW-EDGE-01 Ingress ACL Config top-down.',
      'Confirm in FW-EDGE-01 Connection Syslog that 198.51.100.77 matched rule 10.',
    ],
    evaluationCriteria: [
      'Identify sequence 10 in WAN_IN permitting external TCP/3389 to 10.40.20.15 ahead of sequence 20.',
      'Correlate FW-EDGE-01 syslog showing 198.51.100.77 matching rule 10 with 42 hits.',
      'Remove rule 10 and clear active sessions from 198.51.100.77 while preserving HTTPS.',
    ],
    rubric: [
      {
        category: 'Root Cause',
        criteria: 'Identify rule 10 permitting external TCP/3389 to 10.40.20.15 and shadowing rule 20.',
        evidenceRefs: ['ev-1', 'ev-2'],
      },
      {
        category: 'Remediation',
        criteria: 'Remove rule 10 on FW-EDGE-01 and clear sessions from 198.51.100.77.',
        evidenceRefs: ['ev-1'],
      },
    ],
    remediationSteps: [
      'Remove rule 10 (`no 10`) in `ip access-list extended WAN_IN` and clear active sessions from 198.51.100.77.',
    ],
    verificationSteps: [
      'Confirm external TCP/3389 probes to 10.40.20.15 increment sequence 20 deny counters while TCP/443 to 10.40.20.10 succeeds.',
    ],
    ...overrides,
  };
}

describe('Comprehensive Challenge Consistency Validation System', () => {
  it('1. rejects a challenge title that contradicts configuration/evidence', () => {
    const report = validateChallengeConsistency(
      makeValidFirewallScenario({
        title: 'Unauthorized External SSH Access on Port 22 to Finance Workstation',
      })
    );
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.code === 'TITLE_CONTRADICTS_EVIDENCE')).toBe(true);
  });

  it('2. rejects firewall logs that conflict with applicable top-down ACL behavior', () => {
    // Case A: Logged rule sequence action contradicts ACL sequence action
    const seqConflict = validateChallengeConsistency(
      makeValidFirewallScenario({
        evidence: [
          makeValidFirewallScenario().evidence[0],
          {
            id: 'ev-2',
            label: 'FW-EDGE-01 Connection Syslog',
            category: 'Firewall Log',
            content:
              '2026-12-10T09:14:02Z FW-EDGE-01 %FW-6-PERMIT: acl=WAN_IN rule=20 proto=TCP src=198.51.100.77:51422 dst=10.40.20.15:3389 action=PERMIT',
          },
        ],
      })
    );
    expect(seqConflict.valid).toBe(false);
    expect(seqConflict.issues.some((i) => i.code === 'FIREWALL_ACL_LOG_CONFLICT')).toBe(true);

    // Case B: Top-down first-match ACL denies traffic, yet log claims PERMIT
    const firstMatchConflict = validateChallengeConsistency(
      makeValidFirewallScenario({
        evidence: [
          {
            id: 'ev-1',
            label: 'FW-EDGE-01 Ingress ACL Config',
            category: 'Firewall Policy',
            content: [
              'hostname FW-EDGE-01',
              'ip access-list extended WAN_IN',
              ' 10 deny tcp any 10.40.20.0 0.0.0.255 eq 3389 log',
              ' 20 permit tcp any host 10.40.20.15 eq 3389 log',
              ' 30 deny ip any any log',
            ].join('\n'),
          },
          {
            id: 'ev-2',
            label: 'FW-EDGE-01 Connection Syslog',
            category: 'Firewall Log',
            content:
              '2026-12-10T09:14:02Z FW-EDGE-01 %FW-6-PERMIT: acl=WAN_IN proto=TCP src=198.51.100.77:51422 dst=10.40.20.15:3389 action=PERMIT',
          },
        ],
      })
    );
    expect(firstMatchConflict.valid).toBe(false);
    expect(firstMatchConflict.issues.some((i) => i.code === 'FIREWALL_ACL_LOG_CONFLICT')).toBe(true);
  });

  it('3. rejects incorrect protocol-to-port mappings', () => {
    const report = validateChallengeConsistency(
      makeValidFirewallScenario({
        incidentSummary: 'External host 198.51.100.77 connected using SSH on port 3389 and UDP/443 (DNS).',
      })
    );
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.code === 'PROTOCOL_PORT_MISMATCH')).toBe(true);
  });

  it('4. rejects IP addresses that do not belong to their stated CIDR subnet (positive & negative CIDR math)', () => {
    expect(cidrContainsIpv4('10.40.20.0/24', '10.40.20.15')).toBe(true);
    expect(cidrContainsIpv4('192.168.10.0/27', '192.168.10.30')).toBe(true);
    expect(cidrContainsIpv4('192.168.10.0/27', '192.168.10.50')).toBe(false);

    const report = validateChallengeConsistency(
      makeValidFirewallScenario({
        briefing:
          'Finance workstation 10.40.99.15 in subnet 10.40.20.0/24 received external RDP connections from 198.51.100.77.',
      })
    );
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.code === 'SUBNET_CIDR_MISMATCH')).toBe(true);
  });

  it('5. rejects network topology that contradicts device configuration or references missing evidence', () => {
    const base = makeValidFirewallScenario();
    const report = validateChallengeConsistency({
      ...base,
      topology: {
        ...base.topology!,
        nodes: [
          { id: 'ext', label: 'External Host', type: 'endpoint', ipOrCidr: '198.51.100.77', zone: 'Internet', evidenceIds: ['ev-99'] },
          { id: 'fw1', label: 'FW-EDGE-01', type: 'firewall', ipOrCidr: '192.0.2.99', zone: 'Perimeter', evidenceIds: ['ev-1'] },
          { id: 'fin1', label: 'FIN-WS-15', type: 'endpoint', ipOrCidr: '10.40.20.15', zone: 'Finance VLAN', evidenceIds: ['ev-2'] },
        ],
      },
    });
    expect(report.valid).toBe(false);
    const topoIssues = report.issues.filter((i) => i.code === 'TOPOLOGY_CONFIG_CONFLICT');
    expect(topoIssues.length).toBeGreaterThanOrEqual(2);
  });

  it('6. rejects AAA authentication fallback claims contradicting explicit server rejection', () => {
    const report = validateChallengeConsistency({
      mode: 'dynamic',
      id: 'INC-AAA-TEST-01',
      domain: 'AAA & Authentication',
      title: 'Unexpected Local Admin Login on Core Switch',
      briefing: 'Core switch SW-CORE-01 logged an administrative login session.',
      objective: 'Analyze the AAA configuration and authentication logs.',
      evidence: [
        {
          id: 'ev-1',
          label: 'SW-CORE-01 AAA Config',
          content: [
            'aaa new-model',
            'aaa authentication login default group tacacs+ local',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'TACACS+ Server Audit Log',
          content: '2026-12-10T10:00:05Z TACACS-01: user=netops status=FAIL reason=invalid password (Access-Reject)',
        },
      ],
      rootCause:
        'After TACACS-01 returned FAIL for user netops, Cisco IOS automatically fell back to local database authentication and granted access.',
    });
    expect(report.valid).toBe(false);
    expect(report.issues.some((i) => i.code === 'AAA_FALLBACK_CONFLICT')).toBe(true);

    // Positive case: TACACS+ UNREACHABLE -> local fallback IS technically valid
    const validFallback = validateChallengeConsistency({
      mode: 'dynamic',
      id: 'INC-AAA-TEST-02',
      domain: 'AAA & Authentication',
      title: 'Unexpected Local Admin Login on Core Switch',
      briefing: 'Core switch SW-CORE-01 logged an administrative login session during TACACS+ outage.',
      objective: 'Analyze the AAA configuration and authentication logs.',
      evidence: [
        {
          id: 'ev-1',
          label: 'SW-CORE-01 AAA Config',
          content: 'aaa new-model\naaa authentication login default group tacacs+ local',
        },
        {
          id: 'ev-2',
          label: 'SW-CORE-01 AAA Syslog',
          content: '2026-12-10T10:00:05Z SW-CORE-01: TACACS+ server 10.10.5.5 UNREACHABLE (timeout); fell back to local database.',
        },
      ],
      rootCause:
        'Because TACACS+ server 10.10.5.5 was unreachable (timeout), Cisco IOS fell back to local database authentication.',
    });
    expect(validFallback.issues.some((i) => i.code === 'AAA_FALLBACK_CONFLICT')).toBe(false);
  });

  it('7. rejects DNS/SPF/DMARC/DKIM records that contradict the expected answer', () => {
    const report = validateChallengeConsistency({
      mode: 'dynamic',
      id: 'INC-DNS-TEST-01',
      domain: 'Phishing & Email Auth',
      title: 'Spoofed Invoice Email Delivered to Finance Mailbox',
      briefing: 'External mail arrived impersonating corp.example.',
      objective: 'Evaluate DNS SPF, DKIM, and DMARC records.',
      evidence: [
        {
          id: 'ev-1',
          label: 'DNS TXT Records for corp.example',
          content: [
            'corp.example. 300 IN TXT "v=spf1 ip4:203.0.113.10 -all"',
            '_dmarc.corp.example. 300 IN TXT "v=DMARC1; p=reject; rua=mailto:dmarc@corp.example"',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'Mail Gateway Auth Headers',
          content: 'Authentication-Results: mx1; spf=fail; dkim=fail header.d=corp.example; dmarc=fail',
        },
      ],
      rootCause:
        'corp.example configures SPF softfail (~all), DMARC record is set to p=none, and DKIM passed successfully.',
    });
    expect(report.valid).toBe(false);
    const dnsIssues = report.issues.filter((i) => i.code === 'DNS_EMAIL_RECORD_CONFLICT');
    expect(dnsIssues.length).toBeGreaterThanOrEqual(2);
  });

  it('8. rejects X.509 certificate details that contradict the solution', () => {
    const report = validateChallengeConsistency({
      mode: 'dynamic',
      id: 'INC-CERT-TEST-01',
      domain: 'PKI & TLS',
      title: 'TLS Handshake Failure on Internal Payment API',
      briefing: 'Clients failed TLS verification to pay.corp.internal on 2026-12-10.',
      objective: 'Inspect the presented X.509 certificate.',
      evidence: [
        {
          id: 'ev-1',
          label: 'Presented X.509 Certificate',
          content: [
            'Subject: CN=pay.corp.internal',
            'Issuer: CN=pay.corp.internal',
            'NotBefore: 2026-01-01T00:00:00Z',
            'NotAfter: 2027-12-31T23:59:59Z',
            'X509v3 Subject Alternative Name: DNS:pay.corp.internal',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'TLS Client Error Log',
          content: '2026-12-10T11:00:00Z client: TLS verification failed for pay.corp.internal',
        },
      ],
      rootCause:
        'The TLS certificate has expired prior to the incident even though it was signed by a trusted public CA.',
    });
    expect(report.valid).toBe(false);
    const certIssues = report.issues.filter((i) => i.code === 'CERTIFICATE_SOLUTION_CONFLICT');
    expect(certIssues.length).toBeGreaterThanOrEqual(2);
  });

  it('9. rejects impossible timelines (backward jumps and causal timestamp inversions)', () => {
    const report = validateChallengeConsistency(
      makeValidFirewallScenario({
        evidence: [
          makeValidFirewallScenario().evidence[0],
          {
            id: 'ev-2',
            label: 'FW-EDGE-01 Connection Syslog',
            category: 'Firewall Log',
            content: [
              '2026-12-10T10:30:00Z FW-EDGE-01 %FW-6-PERMIT: acl=WAN_IN rule=10 proto=TCP src=198.51.100.77:51422 dst=10.40.20.15:3389 action=PERMIT',
              '2026-12-10T09:14:00Z FW-EDGE-01 %FW-6-STATS: rule=10 hits=42 rule=20 hits=0',
            ].join('\n'),
          },
        ],
        incidentSummary:
          'Initial scan occurred at 2026-12-10T10:30:00Z followed by exploitation at 2026-12-10T09:14:00Z.',
      })
    );
    expect(report.valid).toBe(false);
    expect(report.issues.filter((i) => i.code === 'TIMELINE_CHRONOLOGY_CONFLICT').length).toBeGreaterThanOrEqual(2);
  });

  it('10. rejects grading rubrics that contradict the official solution or hide mandatory optional fields', () => {
    const report = validateChallengeConsistency(
      makeValidFirewallScenario({
        rubric: [
          {
            category: 'Remediation',
            criteria: 'Keep rule 10 enabled and block 192.0.2.250 on FW-EDGE-01.',
            evidenceRefs: ['ev-1'],
          },
        ],
        investigationFields: [
          {
            id: 'notes_extra',
            label: 'Optional Notes',
            prompt: 'Optional extra commentary',
            type: 'short_text',
            required: false,
          },
        ],
        academyGradingRulesFull: [
          {
            fieldId: 'notes_extra',
            fieldLabel: 'Optional Notes',
            fieldType: 'short_text',
            canonicalAnswer: 'something',
            critical: true,
          },
        ],
      })
    );
    expect(report.valid).toBe(false);
    expect(report.issues.filter((i) => i.code === 'RUBRIC_SOLUTION_CONTRADICTION').length).toBeGreaterThanOrEqual(3);
  });

  it('11. rejects hints referencing nonexistent evidence, invalid lines, ungrounded IPs, or leaking answers', () => {
    const base = makeValidFirewallScenario();
    const report = validateChallengeConsistency({
      ...base,
      hints: [
        base.expectedAnswer!,
        'Check ev-9 line 40 and inspect the "Database Audit Log" for 192.0.2.240.',
        'Check ev-9 line 40 and inspect the "Database Audit Log" for 192.0.2.240.',
      ],
    });
    expect(report.valid).toBe(false);
    expect(report.issues.filter((i) => i.code === 'HINT_CONSISTENCY_ERROR').length).toBeGreaterThanOrEqual(4);
  });

  it('12. rejects investigation tasks that cannot be answered from available evidence', () => {
    const report = validateChallengeConsistency(
      makeValidFirewallScenario({
        objective: 'Extract the forged TLS subject from the X.509 certificate and identify attacker IP 192.0.2.250.',
        rubric: [
          {
            category: 'Attribution',
            criteria: 'Identify attacker relay 192.0.2.250.',
            evidenceRefs: ['ev-2'],
          },
        ],
      })
    );
    expect(report.valid).toBe(false);
    expect(report.issues.filter((i) => i.code === 'TASK_UNSOLVABLE_FROM_EVIDENCE').length).toBeGreaterThanOrEqual(2);
  });

  it('13. rejects challenge titles that reveal the root cause, vulnerable config, or exact answer', () => {
    const report1 = validateChallengeConsistency(
      makeValidFirewallScenario({
        title: 'Rule 10 Permits RDP from 198.51.100.77 — Fix by Removing Rule 10',
      })
    );
    expect(report1.valid).toBe(false);
    expect(report1.issues.some((i) => i.code === 'TITLE_LEAKS_SOLUTION')).toBe(true);

    const report2 = validateChallengeConsistency(
      makeValidFirewallScenario({
        title: 'External Spoofing Caused by Missing DMARC Enforcement (p=none)',
      })
    );
    expect(report2.valid).toBe(false);
    expect(report2.issues.some((i) => i.code === 'TITLE_LEAKS_SOLUTION')).toBe(true);
  });

  it('14. grades selection-based Academy submissions accurately and reconciles evaluation feedback without contradicting player answers', () => {
    // Academy deterministic grader validates selection option IDs accurately
    const fw01 = getAllAcademyChallenges().find((c) => c.challengeId === 'fw-01')!;
    const canonicalGraded = gradeAcademySubmission(fw01, fw01.solution.canonicalAnswersByField);
    expect(canonicalGraded.correct).toBe(true);
    expect(canonicalGraded.scorePercent).toBe(100);

    // Dynamic evaluation feedback reconciler strips contradictory "What You Missed" items already answered
    const reconciled = reconcileEvaluationFeedback({
      userAnswer:
        'Rule 10 in WAN_IN permitted 198.51.100.77 to reach 10.40.20.15 on TCP/3389. Remove rule 10 and clear sessions.',
      scorePercent: 75,
      correct: false,
      whatYouGotRight: ['Identified rule 10 permitting 198.51.100.77 to 10.40.20.15:3389'],
      whatYouMissed: [
        'Failed to mention rule 10 allowing 198.51.100.77 to 10.40.20.15 on TCP/3389',
        'Include post-change verification testing external RDP rejection and HTTPS continuity',
      ],
    });
    expect(reconciled.removedContradictoryMissed).toHaveLength(1);
    expect(reconciled.whatYouMissed).toEqual([
      'Include post-change verification testing external RDP rejection and HTTPS continuity',
    ]);

    // 100% correct answer yields empty whatYouMissed
    const perfect = reconcileEvaluationFeedback({
      userAnswer: 'Complete answer',
      scorePercent: 100,
      correct: true,
      whatYouGotRight: ['Complete root cause and remediation'],
      whatYouMissed: ['Some stray suggestion'],
    });
    expect(perfect.whatYouMissed).toEqual([]);
  });

  it('15. accepts intentional, technically explainable discrepancies (NAT, clock skew, non-standard ports)', () => {
    const natAndClockScenario = validateChallengeConsistency({
      mode: 'dynamic',
      id: 'INC-INTENTIONAL-01',
      domain: 'SIEM & Network Forensics',
      title: 'Correlating Delayed Alert Activity Across NAT Gateway and Unsynchronized Host',
      briefing:
        'External traffic underwent DNAT translation and host APP-01 had chronyd=STOPPED causing 5-hour NTP clock skew while running covert SSH tunneling on a non-standard port 443.',
      objective: 'Account for NAT translation and NTP clock skew to reconstruct the event sequence.',
      evidence: [
        {
          id: 'ev-1',
          label: 'FW-EDGE-01 ACL Policy',
          content: [
            'ip access-list extended WAN_IN',
            ' 10 deny tcp any host 10.40.20.15 eq 443 log',
            ' 20 deny ip any any log',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'FW-EDGE-01 NAT & Session Log',
          content: [
            '2026-12-10T10:30:00Z FW-EDGE-01 %FW-6-PERMIT: acl=WAN_IN proto=TCP src=198.51.100.77:51422 dst=10.40.20.15:443 action=PERMIT (DNAT stateful return)',
            '2026-12-10T05:30:01Z APP-01 sshd: covert SSH on port 443 (chronyd=STOPPED, clock skew -5h)',
          ].join('\n'),
        },
      ],
      rootCause:
        'DNAT translation bypassed pre-NAT ACL expectations, covert SSH tunneling ran on non-standard port 443, and NTP clock skew offset APP-01 logs by 5 hours.',
    });
    expect(natAndClockScenario.valid, JSON.stringify(natAndClockScenario.issues)).toBe(true);
  });

  it('16. passes valid scenarios without unnecessary regeneration and applies safe mechanical auto-fixes', () => {
    const validInput = makeValidFirewallScenario();
    const report = validateChallengeConsistency(validInput);
    expect(report.valid, JSON.stringify(report.issues)).toBe(true);
    expect(report.issues).toEqual([]);

    // Safe mechanical auto-fix removes nonexistent topology evidenceIds and replaces raw ev-N in hints
    const fixed = applySafeDeterministicConsistencyFixes({
      evidence: validInput.evidence,
      topology: {
        ...validInput.topology!,
        nodes: [
          { ...validInput.topology!.nodes[0], evidenceIds: ['ev-2', 'ev-99'] },
          validInput.topology!.nodes[1],
          validInput.topology!.nodes[2],
        ],
      },
      hints: ['Inspect ev-1 carefully before checking ev-2.'],
    });
    expect(fixed.appliedFixes.length).toBeGreaterThanOrEqual(2);
    expect(fixed.scenario.topology?.nodes[0].evidenceIds).toEqual(['ev-2']);
    expect(fixed.scenario.hints?.[0]).toContain('FW-EDGE-01 Ingress ACL Config');
    expect(fixed.scenario.hints?.[0]).not.toMatch(/\bev-1\b/);
  });

  it('17. verifies full-catalog cross-component consistency across all 10 Campaign rooms, 100 Academy challenges, and 92 Dynamic fallback/seed scenarios', () => {
    // 1. All 10 Campaign rooms + UI/server hint parity
    expect(ROOMS).toHaveLength(10);
    for (const room of ROOMS) {
      const spec = CAMPAIGN_TUTOR_SPECS[room.id];
      const serverHints = getCampaignRoomHints(room.id, 3);
      const serverAnalysis = getCampaignRoomSolutionAnalysis(room.id)!;
      expect(spec, `Missing CAMPAIGN_TUTOR_SPECS for room ${room.id}`).toBeDefined();
      expect('hints' in room).toBe(false);
      expect('solutionAnalysis' in room).toBe(false);
      expect(serverHints).toEqual(spec.hints);
      const report = validateChallengeConsistency({
        mode: 'campaign',
        id: `room-${room.id}`,
        title: room.title,
        domain: room.subtitle,
        briefing: room.briefing,
        objective: room.objective,
        topologySummary: spec.topologySummary,
        evidence: spec.visibleArtifacts.map((a) => ({
          id: a.id,
          label: a.label,
          category: a.category,
          content: a.content,
        })),
        hints: spec.hints,
        incidentSummary: serverAnalysis.incidentSummary,
        rootCause: serverAnalysis.rootCause ?? undefined,
        supportingEvidence: serverAnalysis.supportingEvidence,
        stepByStepExplanation: serverAnalysis.stepByStepSolution,
        expectedAnswer: spec.expectedSolution,
        containmentSteps: serverAnalysis.containment,
        remediationSteps: serverAnalysis.remediation,
        recoverySteps: serverAnalysis.recovery,
        verificationSteps: serverAnalysis.verification,
        keyTakeaways: serverAnalysis.keyTakeaways,
      });
      expect(report.valid, `Campaign Room ${room.id} failed consistency: ${JSON.stringify(report.issues)}`).toBe(true);
    }

    // 2. All 100 Training Academy challenges
    const academyChallenges = getAllAcademyChallenges();
    expect(academyChallenges).toHaveLength(100);
    const academyReport = validateAcademyChallenges(academyChallenges, {
      enforceFullCatalogCount: true,
    });
    expect(academyReport.errors).toEqual([]);
    expect(academyReport.warnings).toEqual([]);

    // 3. All 92 Dynamic fallback/seed scenarios through BOTH consistency validator AND full deterministic QC pipeline
    expect(SEED_FALLBACK_POOL_SCENARIOS.length).toBeGreaterThanOrEqual(92);
    for (const entry of SEED_FALLBACK_POOL_SCENARIOS) {
      const s = poolScenarioToGeneratedData(entry);
      const cReport = validateChallengeConsistency({
        mode: 'dynamic',
        id: s.incidentId,
        difficulty: entry.difficulty,
        title: s.title,
        domain: s.domain,
        briefing: s.briefing,
        objective: s.objective,
        topology: s.topology,
        evidence: s.evidence,
        hints: s.hints,
        incidentSummary: s.incidentSummary,
        rootCause: s.rootCause,
        explanation: s.explanation,
        expectedAnswer: s.expectedAnswer,
        supportingEvidence: s.supportingEvidence,
        stepByStepExplanation: s.stepByStepExplanation,
        containmentSteps: s.containmentSteps,
        remediationSteps: s.remediationSteps,
        recoverySteps: s.recoverySteps,
        verificationSteps: s.verificationSteps,
        defensiveRecommendations: s.defensiveRecommendations,
        keyTakeaways: s.keyTakeaways,
        evaluationCriteria: s.evaluationCriteria,
        rubric: s.rubric,
      });
      expect(
        cReport.valid,
        `Dynamic ${entry.difficulty} ${s.incidentId} failed consistency: ${JSON.stringify(cReport.issues)}`
      ).toBe(true);

      const det = runDeterministicQualityChecks({ ...s, difficulty: entry.difficulty });
      const blocking = det.issues.filter((i) => i.severity === 'critical' || i.severity === 'major');
      expect(
        blocking,
        `Dynamic ${entry.difficulty} ${s.incidentId} failed deterministic QC: ${JSON.stringify(blocking)}`
      ).toEqual([]);
    }
  });
});
