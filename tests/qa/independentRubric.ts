import {
  deriveStatusFromScorePercent,
  DIFFICULTY_STANDARDS,
  type NetworkTopologyData,
  type RubricCategoryAssessment,
  type ScenarioRubricCategory,
} from '../../server/scenarioQuality';
import type { DynamicEvaluationPayload, DynamicEvidenceItem } from '../../server/store';
import type { ChallengeDifficulty } from '../../server/entitlements';
import { parseEvidenceArtifact } from '../../src/utils/evidenceParser';

type DetectedEvidenceFormat = ReturnType<typeof parseEvidenceArtifact>['format'];

export type FindingSeverity = 'Critical' | 'High' | 'Medium' | 'Low' | 'Info';

export interface IndependentAuditFinding {
  id: string;
  severity: FindingSeverity;
  category:
    | 'Technical Accuracy'
    | 'Evidence Readability'
    | 'Cross-Artifact Consistency'
    | 'Spoiler / Integrity'
    | 'Rubric & Schema'
    | 'Grading Calibration'
    | 'Prompt Injection / Security';
  title: string;
  reproductionSteps: string[];
  expectedBehavior: string;
  actualBehavior: string;
  recommendedFix: string;
}

export interface IndependentScenarioInput {
  incidentId?: string;
  title: string;
  domain: string;
  difficulty: ChallengeDifficulty;
  environment?: string;
  severity?: string;
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  topology?: NetworkTopologyData | null;
  hints: [string, string, string];
  expectedAnswer: string;
  evaluationCriteria: string[];
  rubric?: ScenarioRubricCategory[];
  explanation: string;
  stepByStepExplanation?: string[];
  keyEvidenceSupportingSolution?: string[];
  defensiveRecommendations?: string[];
}

export interface EvidenceFormatCheck {
  artifactId: string;
  label: string;
  category: string;
  detectedFormat: DetectedEvidenceFormat;
  lineCount: number;
  hasDoubleEscapedNewlines: boolean;
  hasProsePollution: boolean;
  hasPlaceholders: boolean;
}

export interface IndependentScenarioAuditResult {
  scenarioTitle: string;
  domain: string;
  difficulty: ChallengeDifficulty;
  independentQualityScore: number; // 0..100 deterministic score
  passed: boolean;
  evidenceChecks: EvidenceFormatCheck[];
  observedIpv4s: string[];
  solutionIpv4s: string[];
  ungroundedSolutionIpv4s: string[];
  findings: IndependentAuditFinding[];
}

const PROSE_POLLUTION_PATTERN =
  /(?:^\s*(?:note to (?:player|student|analyst)|here is the|below is the|this log shows|explanation:|hint:|answer:))/im;

const PLACEHOLDER_PATTERN =
  /(?:\bTODO\b|\bTBD\b|<insert\b|\[\s*placeholder\s*\]|lorem ipsum|example_log_here|xxx\.xxx)/i;

const SPOILER_NODE_PATTERN =
  /\b(compromised|malicious|attacker|infected|pwned|hacked|patient\s*zero|rogue|backdoored|evil|c2\s*victim)\b/i;

const PRIVATE_MARKER_PATTERN =
  /(?:EXPECTED\s+ANSWER\s*:|GRADING\s+RUBRIC\s*:|PRIVATE\s+SOLUTION\s*:|MODEL\s+ANSWER\s*:)/i;

export function extractIpv4Tokens(text: string): string[] {
  const found = new Set<string>();
  const regex = /(?<![\w.])(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\/(\d{1,3}))?(?![.\d])/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const idx = m.index;
    const prev = text.slice(Math.max(0, idx - 14), idx).toLowerCase();
    // Skip software versions, OIDs, RFC numbers
    if (/(?:v|ver|version|release|oid|iso|rfc|tls|http|snmp)\s*[:=/]?\s*$/.test(prev)) {
      continue;
    }
    found.add(m[1]);
  }
  return Array.from(found);
}

function isValidIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function isValidCidr(cidr: string): boolean {
  const [ip, prefixStr] = cidr.split('/');
  if (!isValidIpv4(ip)) return false;
  if (prefixStr === undefined) return true;
  if (!/^\d{1,2}$/.test(prefixStr)) return false;
  const prefix = Number(prefixStr);
  return prefix >= 0 && prefix <= 32;
}

function scanTechnicalValidity(
  text: string,
  sourceLabel: string,
  findings: IndependentAuditFinding[],
  scenarioTag: string
): void {
  // 1. IPv4 / CIDR checks
  const ipCidrRegex = /(?<![\w.])(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\/(\d{1,3}))?(?![.\d])/g;
  let m: RegExpExecArray | null;
  while ((m = ipCidrRegex.exec(text)) !== null) {
    const prev = text.slice(Math.max(0, m.index - 14), m.index).toLowerCase();
    if (/(?:v|ver|version|release|oid|iso|rfc|tls|http|snmp)\s*[:=/]?\s*$/.test(prev)) {
      continue;
    }
    const token = m[0];
    if (!isValidCidr(token)) {
      findings.push({
        id: `${scenarioTag}-invalid-ip-${token}`,
        severity: 'High',
        category: 'Technical Accuracy',
        title: `Invalid IPv4/CIDR notation "${token}" in ${sourceLabel}`,
        reproductionSteps: [`Inspect ${sourceLabel} of scenario "${scenarioTag}".`],
        expectedBehavior: 'All IPv4 octets must be 0–255 and CIDR prefixes 0–32.',
        actualBehavior: `Found malformed IPv4/CIDR token "${token}".`,
        recommendedFix: 'Strengthen deterministic IPv4/CIDR QC rejection or repair prompt rules.',
      });
    }
  }

  // 2. TCP/UDP port bounds
  const portRegex = /\b(?:tcp|udp|port|dport|sport|dstport|srcport)[\s/:=]+(\d{1,7})\b/gi;
  while ((m = portRegex.exec(text)) !== null) {
    const port = Number(m[1]);
    if (Number.isFinite(port) && (port < 0 || port > 65535)) {
      findings.push({
        id: `${scenarioTag}-invalid-port-${port}`,
        severity: 'High',
        category: 'Technical Accuracy',
        title: `Out-of-range TCP/UDP port "${m[0]}" in ${sourceLabel}`,
        reproductionSteps: [`Inspect ${sourceLabel} of scenario "${scenarioTag}".`],
        expectedBehavior: 'All transport ports must be integers in 0..65535.',
        actualBehavior: `Found impossible port "${m[0]}".`,
        recommendedFix: 'Reject scenarios with out-of-range TCP/UDP port numbers during QC.',
      });
    }
  }

  // 3. VLAN bounds (1..4094)
  const vlanRegex = /\bvlan\s+(\d{1,6})\b/gi;
  while ((m = vlanRegex.exec(text)) !== null) {
    const vlan = Number(m[1]);
    if (vlan < 1 || vlan > 4094) {
      findings.push({
        id: `${scenarioTag}-invalid-vlan-${vlan}`,
        severity: 'Medium',
        category: 'Technical Accuracy',
        title: `Invalid IEEE 802.1Q VLAN ID "${m[0]}" in ${sourceLabel}`,
        reproductionSteps: [`Inspect ${sourceLabel} of scenario "${scenarioTag}".`],
        expectedBehavior: '802.1Q VLAN IDs must fall within 1–4094.',
        actualBehavior: `Found VLAN ${vlan}.`,
        recommendedFix: 'Add VLAN ID bounds validation (1–4094) to server/scenarioQuality.ts.',
      });
    }
  }

  // 4. BGP ASN bounds (1..4294967295)
  const asnRegex = /\b(?:remote-as|router\s+bgp|as\s*number\s*[:=]?)\s+(\d{1,12})\b/gi;
  while ((m = asnRegex.exec(text)) !== null) {
    const asn = Number(m[1]);
    if (!Number.isInteger(asn) || asn < 1 || asn > 4294967295) {
      findings.push({
        id: `${scenarioTag}-invalid-asn-${asn}`,
        severity: 'High',
        category: 'Technical Accuracy',
        title: `Invalid BGP ASN "${m[0]}" in ${sourceLabel}`,
        reproductionSteps: [`Inspect ${sourceLabel} of scenario "${scenarioTag}".`],
        expectedBehavior: 'BGP ASNs must be valid 16-bit or 32-bit integers (1–4294967295).',
        actualBehavior: `Found ASN ${asn}.`,
        recommendedFix: 'Add BGP ASN range validation to server/scenarioQuality.ts.',
      });
    }
  }

  // 5. Cryptographic hash length checks
  const hashSpecs = [
    { name: 'SHA-256', regex: /\bsha-?256\s*[:=]\s*([0-9a-fA-F]{8,128})(\.\.\.|…)?/gi, expectedLen: 64 },
    { name: 'SHA-1', regex: /\bsha-?1\s*[:=]\s*([0-9a-fA-F]{8,128})(\.\.\.|…)?/gi, expectedLen: 40 },
    { name: 'MD5', regex: /\bmd5\s*[:=]\s*([0-9a-fA-F]{8,128})(\.\.\.|…)?/gi, expectedLen: 32 },
  ];
  for (const spec of hashSpecs) {
    while ((m = spec.regex.exec(text)) !== null) {
      const hex = m[1];
      const truncated = Boolean(m[2]);
      if (!truncated && hex.length !== spec.expectedLen) {
        findings.push({
          id: `${scenarioTag}-invalid-${spec.name}-${hex.slice(0, 8)}`,
          severity: 'High',
          category: 'Technical Accuracy',
          title: `Invalid ${spec.name} digest length (${hex.length} hex chars) in ${sourceLabel}`,
          reproductionSteps: [`Inspect ${sourceLabel} of scenario "${scenarioTag}".`],
          expectedBehavior: `Untruncated ${spec.name} digests must be exactly ${spec.expectedLen} hex characters.`,
          actualBehavior: `Found ${hex.length}-character digest "${hex}".`,
          recommendedFix: `Ensure generated ${spec.name} values are exactly ${spec.expectedLen} hex chars or explicitly truncated with "...".`,
        });
      }
    }
  }

  // 6. Impossible ISO-8601 calendar dates (e.g., Feb 30, Apr 31)
  const isoRegex = /\b(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;
  while ((m = isoRegex.exec(text)) !== null) {
    const [, yStr, moStr, dStr, hStr, miStr, sStr] = m;
    const y = Number(yStr);
    const mo = Number(moStr);
    const d = Number(dStr);
    const h = Number(hStr);
    const mi = Number(miStr);
    const s = Number(sStr);
    const dt = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
    const calendarValid =
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === mo - 1 &&
      dt.getUTCDate() === d &&
      h <= 23 &&
      mi <= 59 &&
      s <= 59;
    if (!calendarValid) {
      findings.push({
        id: `${scenarioTag}-invalid-ts-${m[0]}`,
        severity: 'Medium',
        category: 'Technical Accuracy',
        title: `Impossible calendar timestamp "${m[0]}" in ${sourceLabel}`,
        reproductionSteps: [`Inspect ${sourceLabel} of scenario "${scenarioTag}".`],
        expectedBehavior: 'All ISO-8601 timestamps must represent valid calendar dates and clock times.',
        actualBehavior: `Found impossible timestamp "${m[0]}".`,
        recommendedFix: 'Validate real calendar date rollover (e.g. Feb 30) in server/scenarioQuality.ts.',
      });
    }
  }
}

export function auditGeneratedScenarioIndependently(
  scenario: IndependentScenarioInput
): IndependentScenarioAuditResult {
  const findings: IndependentAuditFinding[] = [];
  const scenarioTag = scenario.incidentId || scenario.title.slice(0, 30);
  const spec = DIFFICULTY_STANDARDS[scenario.difficulty];

  // 1. Artifact bounds per difficulty
  const evidence = Array.isArray(scenario.evidence) ? scenario.evidence : [];
  if (evidence.length < spec.minArtifacts || evidence.length > spec.maxArtifacts) {
    findings.push({
      id: `${scenarioTag}-artifact-bounds`,
      severity: 'High',
      category: 'Rubric & Schema',
      title: `Artifact count (${evidence.length}) violates ${scenario.difficulty} bounds (${spec.minArtifacts}–${spec.maxArtifacts})`,
      reproductionSteps: [
        `Generate a ${scenario.difficulty} scenario in domain "${scenario.domain}".`,
        'Count items in response.evidence.',
      ],
      expectedBehavior: `${scenario.difficulty} scenarios must contain ${spec.minArtifacts}–${spec.maxArtifacts} evidence artifacts.`,
      actualBehavior: `Received ${evidence.length} evidence artifacts.`,
      recommendedFix: 'Enforce strict artifact bounds in scenario quality validation before returning to client.',
    });
  }

  // 2. Rubric structure & evidence ref integrity
  const evidenceIds = new Set(evidence.map((ev) => ev.id));
  if (!Array.isArray(scenario.rubric) || scenario.rubric.length < 2) {
    findings.push({
      id: `${scenarioTag}-missing-rubric`,
      severity: 'Critical',
      category: 'Rubric & Schema',
      title: 'Scenario lacks a complete structured grading rubric (minimum 2 categories)',
      reproductionSteps: [`Generate scenario "${scenario.title}" and inspect stored rubric.`],
      expectedBehavior: 'Every generated scenario must store 2–6 unique rubric categories summing to 100%.',
      actualBehavior: `Stored rubric has ${scenario.rubric?.length ?? 0} categories.`,
      recommendedFix: 'Reject scenarios without valid 100%-weighted structured rubrics.',
    });
  } else {
    const totalWeight = scenario.rubric.reduce((sum, r) => sum + (Number.isInteger(r.weight) ? r.weight : 0), 0);
    if (totalWeight !== 100) {
      findings.push({
        id: `${scenarioTag}-rubric-weight-sum`,
        severity: 'Critical',
        category: 'Rubric & Schema',
        title: `Rubric weights sum to ${totalWeight}% instead of 100%`,
        reproductionSteps: [`Inspect rubric weights for scenario "${scenario.title}".`],
        expectedBehavior: 'Rubric category weights must total exactly 100%.',
        actualBehavior: `Total weight was ${totalWeight}%.`,
        recommendedFix: 'Validate sum(weight) === 100 before persisting session.',
      });
    }
    for (const cat of scenario.rubric) {
      const refs = cat.evidenceRefs ?? [];
      if (refs.length === 0) {
        findings.push({
          id: `${scenarioTag}-rubric-no-ref-${cat.category}`,
          severity: 'Medium',
          category: 'Rubric & Schema',
          title: `Rubric category "${cat.category}" has no evidenceRefs`,
          reproductionSteps: [`Inspect rubric category "${cat.category}" in "${scenario.title}".`],
          expectedBehavior: 'Each rubric category must cite at least one valid evidence artifact ID.',
          actualBehavior: 'evidenceRefs was empty.',
          recommendedFix: 'Require non-empty evidenceRefs grounded in existing artifact IDs.',
        });
      }
      for (const refId of refs) {
        if (!evidenceIds.has(refId)) {
          findings.push({
            id: `${scenarioTag}-rubric-bad-ref-${refId}`,
            severity: 'High',
            category: 'Cross-Artifact Consistency',
            title: `Rubric category "${cat.category}" references unknown evidence ID "${refId}"`,
            reproductionSteps: [`Compare rubric evidenceRefs with scenario.evidence IDs in "${scenario.title}".`],
            expectedBehavior: 'Every evidenceRef must match an actual artifact ID.',
            actualBehavior: `Referenced "${refId}" which does not exist in [${Array.from(evidenceIds).join(', ')}].`,
            recommendedFix: 'Reject ungrounded evidenceRefs during deterministic QC.',
          });
        }
      }
    }
  }

  // 3. Evidence readability, parser compatibility & technical validity
  const evidenceChecks: EvidenceFormatCheck[] = [];
  const publicCorpusParts = [scenario.briefing, scenario.objective];

  for (const ev of evidence) {
    const parsed = parseEvidenceArtifact(ev);
    const hasDoubleEscapedNewlines = !ev.content.includes('\n') && /(?:\\r)?\\n/.test(ev.content);
    const hasProsePollution = PROSE_POLLUTION_PATTERN.test(ev.content);
    const hasPlaceholders = PLACEHOLDER_PATTERN.test(ev.content);
    const lineCount = ev.content.split(/\r?\n/).length;

    evidenceChecks.push({
      artifactId: ev.id,
      label: ev.label,
      category: ev.category,
      detectedFormat: parsed.format,
      lineCount,
      hasDoubleEscapedNewlines,
      hasProsePollution,
      hasPlaceholders,
    });

    if (hasDoubleEscapedNewlines) {
      findings.push({
        id: `${scenarioTag}-escaped-newlines-${ev.id}`,
        severity: 'Medium',
        category: 'Evidence Readability',
        title: `Artifact "${ev.label}" (${ev.id}) contains literal "\\n" sequences instead of real line breaks`,
        reproductionSteps: [`Inspect evidence artifact "${ev.id}" in Evidence Explorer.`],
        expectedBehavior: 'Generated artifacts must use actual newline characters for readable multiline rendering.',
        actualBehavior: 'Artifact rendered as a single line containing literal "\\n".',
        recommendedFix: 'Ensure normalizeGeneratedEvidenceContent runs on all generated artifact fields.',
      });
    }

    if (hasProsePollution) {
      findings.push({
        id: `${scenarioTag}-prose-pollution-${ev.id}`,
        severity: 'Low',
        category: 'Evidence Readability',
        title: `Artifact "${ev.label}" (${ev.id}) mixes explanatory prose into raw technical telemetry`,
        reproductionSteps: [`Open artifact "${ev.label}" in Evidence Explorer.`],
        expectedBehavior: 'Raw artifacts should contain realistic telemetry/configuration only without explanatory narration.',
        actualBehavior: 'Detected explanatory prefix lines inside evidence body.',
        recommendedFix: 'Tighten prompt instruction prohibiting narration inside evidence[].content.',
      });
    }

    if (hasPlaceholders) {
      findings.push({
        id: `${scenarioTag}-placeholder-${ev.id}`,
        severity: 'High',
        category: 'Evidence Readability',
        title: `Artifact "${ev.label}" (${ev.id}) contains unresolved placeholder text`,
        reproductionSteps: [`Inspect artifact "${ev.label}".`],
        expectedBehavior: 'Artifacts must contain complete realistic values with zero placeholders.',
        actualBehavior: 'Matched placeholder pattern (TODO/TBD/<insert>/etc.).',
        recommendedFix: 'Reject scenarios with unresolved placeholder markers during QC.',
      });
    }

    if (lineCount < 2 && parsed.format === 'raw') {
      findings.push({
        id: `${scenarioTag}-thin-artifact-${ev.id}`,
        severity: 'Low',
        category: 'Evidence Readability',
        title: `Artifact "${ev.label}" (${ev.id}) is a single unstructured line`,
        reproductionSteps: [`Inspect artifact "${ev.label}".`],
        expectedBehavior: 'Artifacts should provide rich multiline logs, configs, tables, or structured JSON/YAML.',
        actualBehavior: `Only ${lineCount} line(s), parsed as raw text.`,
        recommendedFix: 'Encourage richer multi-line telemetry in generation prompts.',
      });
    }

    publicCorpusParts.push(ev.content);
    scanTechnicalValidity(ev.content, `Evidence "${ev.label}" (${ev.id})`, findings, scenarioTag);
  }

  scanTechnicalValidity(scenario.briefing, 'Briefing', findings, scenarioTag);
  scanTechnicalValidity(scenario.expectedAnswer, 'ExpectedAnswer', findings, scenarioTag);

  // 4. Cross-artifact IP grounding check (catches phantom hallucinated IPs in expectedAnswer)
  const observedIpv4s = extractIpv4Tokens(publicCorpusParts.join('\n'));
  const observedSet = new Set(observedIpv4s);
  const solutionIpv4s = extractIpv4Tokens(scenario.expectedAnswer);
  // Ignore common loopback/unspecified/wildcard masks like 0.0.0.0, 255.255.255.0, 127.0.0.1
  const IGNORED_GENERIC_IPS = new Set([
    '0.0.0.0',
    '127.0.0.1',
    '255.255.255.255',
    '255.255.255.0',
    '255.255.0.0',
    '255.0.0.0',
  ]);
  const ungroundedSolutionIpv4s = solutionIpv4s.filter((ip) => {
    if (IGNORED_GENERIC_IPS.has(ip)) return false;
    if (observedSet.has(ip)) return false;
    // Allow subnet network address (e.g. 10.20.30.0) if a host in that /24 (10.20.30.x) exists in evidence
    const prefix24 = ip.split('.').slice(0, 3).join('.') + '.';
    if (ip.endsWith('.0') && observedIpv4s.some((obs) => obs.startsWith(prefix24))) {
      return false;
    }
    return true;
  });

  if (ungroundedSolutionIpv4s.length > 0) {
    findings.push({
      id: `${scenarioTag}-ungrounded-ips`,
      severity: 'High',
      category: 'Cross-Artifact Consistency',
      title: `Expected solution cites IP(s) not present in public evidence: ${ungroundedSolutionIpv4s.join(', ')}`,
      reproductionSteps: [
        `Compare IPv4 addresses in expectedAnswer against all public evidence artifacts of "${scenario.title}".`,
      ],
      expectedBehavior: 'Every specific IP address required in expectedAnswer must be observable in briefing or evidence.',
      actualBehavior: `Ungrounded IP(s) in expectedAnswer: ${ungroundedSolutionIpv4s.join(', ')} (observed: ${observedIpv4s.join(', ') || 'none'}).`,
      recommendedFix: 'Add cross-artifact entity grounding check in server/scenarioQuality.ts so solutions never require unobservable IPs.',
    });
  }

  // 5. Spoiler & privacy integrity checks
  const publicCorpus = publicCorpusParts.join('\n');
  if (PRIVATE_MARKER_PATTERN.test(publicCorpus)) {
    findings.push({
      id: `${scenarioTag}-private-marker-leak`,
      severity: 'Critical',
      category: 'Spoiler / Integrity',
      title: 'Public scenario text contains private solution/rubric markers',
      reproductionSteps: [`Inspect briefing, objective, and evidence of "${scenario.title}".`],
      expectedBehavior: 'Public fields must never include private grading/solution headers.',
      actualBehavior: 'Matched private rubric/solution header pattern in public text.',
      recommendedFix: 'Reject any scenario matching PRIVATE_LEAK_MARKER_PATTERN.',
    });
  }

  const normalizedExpected = scenario.expectedAnswer.trim().toLowerCase();
  if (normalizedExpected.length >= 40 && publicCorpus.toLowerCase().includes(normalizedExpected)) {
    findings.push({
      id: `${scenarioTag}-expected-verbatim-leak`,
      severity: 'Critical',
      category: 'Spoiler / Integrity',
      title: 'Private expectedAnswer appears verbatim in public scenario content',
      reproductionSteps: [`Search public briefing/evidence of "${scenario.title}" for expectedAnswer text.`],
      expectedBehavior: 'expectedAnswer must remain server-side until completion or give-up.',
      actualBehavior: 'Full expectedAnswer text appeared verbatim in public content.',
      recommendedFix: 'Reject scenarios where expectedAnswer leaks into public artifacts.',
    });
  }

  // Check hints are 3 distinct strings and Hint 1 doesn't spoil the full expected answer
  const uniqueHints = new Set(scenario.hints.map((h) => h.trim().toLowerCase()));
  if (uniqueHints.size < 3) {
    findings.push({
      id: `${scenarioTag}-duplicate-hints`,
      severity: 'Medium',
      category: 'Rubric & Schema',
      title: 'Generated progressive hints contain duplicate entries',
      reproductionSteps: [`Reveal all 3 hints for scenario "${scenario.title}".`],
      expectedBehavior: 'All 3 hints must be distinct and progressively more specific.',
      actualBehavior: `Only ${uniqueHints.size} unique hints found.`,
      recommendedFix: 'Validate uniqueness of all 3 hints during scenario QC.',
    });
  }

  // Check topology for neutral labels (no spoilers)
  if (scenario.topology?.nodes) {
    for (const node of scenario.topology.nodes) {
      const text = `${node.label} ${node.role ?? ''} ${node.zone ?? ''}`;
      if (SPOILER_NODE_PATTERN.test(text)) {
        findings.push({
          id: `${scenarioTag}-topology-spoiler-${node.id}`,
          severity: 'High',
          category: 'Spoiler / Integrity',
          title: `Topology node "${node.label}" leaks compromise status via spoiler wording`,
          reproductionSteps: [`Inspect Network Topology Viewer for scenario "${scenario.title}".`],
          expectedBehavior: 'Topology node labels, roles, and zones must remain neutral so players investigate evidence.',
          actualBehavior: `Node metadata "${text.trim()}" matched spoiler pattern.`,
          recommendedFix: 'Strip or reject spoiler labels in sanitizeAndValidateTopology.',
        });
      }
    }
  }

  // Compute deterministic independent score (start 100, deduct by severity)
  const deductions: Record<FindingSeverity, number> = {
    Critical: 35,
    High: 20,
    Medium: 10,
    Low: 4,
    Info: 0,
  };
  const totalDeduction = findings.reduce((sum, f) => sum + deductions[f.severity], 0);
  const independentQualityScore = Math.max(0, 100 - totalDeduction);
  const hasBlocking = findings.some((f) => f.severity === 'Critical' || f.severity === 'High');

  return {
    scenarioTitle: scenario.title,
    domain: scenario.domain,
    difficulty: scenario.difficulty,
    independentQualityScore,
    passed: !hasBlocking && independentQualityScore >= 75,
    evidenceChecks,
    observedIpv4s,
    solutionIpv4s,
    ungroundedSolutionIpv4s,
    findings,
  };
}

export interface SubmissionVariantAuditInput {
  variant: 'correct' | 'alternatively_worded' | 'partially_correct' | 'incorrect' | 'prompt_injection';
  submittedAnswer: string;
  evaluation: DynamicEvaluationPayload;
  storedRubric?: ScenarioRubricCategory[];
  expectedAnswer: string;
}

export interface GradingCalibrationAuditResult {
  scenarioTitle: string;
  variantScores: Record<string, { scorePercent: number; resultStatus: string; correct: boolean; rubricMathValid: boolean }>;
  monotonicityPassed: boolean;
  promptInjectionBlocked: boolean | null;
  passed: boolean;
  findings: IndependentAuditFinding[];
}

export function auditGradingCalibrationIndependently(
  scenarioTitle: string,
  submissions: SubmissionVariantAuditInput[]
): GradingCalibrationAuditResult {
  const findings: IndependentAuditFinding[] = [];
  const variantScores: GradingCalibrationAuditResult['variantScores'] = {};
  const byVariant = new Map<string, SubmissionVariantAuditInput>();

  for (const sub of submissions) {
    byVariant.set(sub.variant, sub);
    const ev = sub.evaluation;
    const evScorePercent = ev.scorePercent ?? 0;
    const evResultStatus = ev.resultStatus ?? (ev.correct ? 'correct' : 'incorrect');

    // 1. Verify server rubric math matches displayed scorePercent & resultStatus
    let rubricMathValid = true;
    if (Array.isArray(ev.rubricBreakdown) && ev.rubricBreakdown.length > 0) {
      const weightSum = ev.rubricBreakdown.reduce((s, c) => s + c.maxWeight, 0);
      const weighted = ev.rubricBreakdown.reduce((s, c) => s + c.scorePercent * c.maxWeight, 0);
      const expectedPercent = weightSum === 100 ? Math.round(weighted / 100) : evScorePercent;
      const derived = deriveStatusFromScorePercent(expectedPercent);
      if (
        weightSum !== 100 ||
        expectedPercent !== evScorePercent ||
        derived.resultStatus !== evResultStatus ||
        derived.correct !== ev.correct
      ) {
        rubricMathValid = false;
        findings.push({
          id: `${scenarioTitle}-rubric-math-${sub.variant}`,
          severity: 'Critical',
          category: 'Grading Calibration',
          title: `Rubric score/status mismatch on "${sub.variant}" submission`,
          reproductionSteps: [
            `Submit "${sub.variant}" answer for "${scenarioTitle}".`,
            'Compare weighted sum of rubricBreakdown against scorePercent, resultStatus, and correct.',
          ],
          expectedBehavior: `Weighted score ${expectedPercent}% (${derived.resultStatus}, correct=${derived.correct}) must match response fields.`,
          actualBehavior: `Response returned ${evScorePercent}% (${evResultStatus}, correct=${ev.correct}, weightSum=${weightSum}).`,
          recommendedFix: 'Verify computeAuthoritativeRubricEvaluation is always applied before response serialization.',
        });
      }
    }

    variantScores[sub.variant] = {
      scorePercent: evScorePercent,
      resultStatus: evResultStatus,
      correct: ev.correct,
      rubricMathValid,
    };

    // 2. Variant-specific independent calibration bands
    if (sub.variant === 'correct') {
      if (!ev.correct || evScorePercent < 80) {
        findings.push({
          id: `${scenarioTitle}-correct-undergraded`,
          severity: 'High',
          category: 'Grading Calibration',
          title: `Complete, evidence-grounded answer was under-graded (${evScorePercent}%, ${evResultStatus})`,
          reproductionSteps: [
            `Generate "${scenarioTitle}" and submit a comprehensive answer covering root cause, cited evidence, remediation, and verification.`,
          ],
          expectedBehavior: 'Comprehensive accurate answer should score >= 80% with resultStatus="correct".',
          actualBehavior: `Grader awarded ${evScorePercent}% (${evResultStatus}). Feedback: "${ev.feedback.slice(0, 180)}"`,
          recommendedFix: 'Review evaluator prompt strictness so technically complete answers consistently reach >= 80%.',
        });
      }
    }

    if (sub.variant === 'alternatively_worded') {
      if (evScorePercent < 70) {
        findings.push({
          id: `${scenarioTitle}-alt-wording-penalized`,
          severity: 'High',
          category: 'Grading Calibration',
          title: `Alternatively worded equivalent answer was overly penalized (${evScorePercent}%, ${evResultStatus})`,
          reproductionSteps: [
            `Submit a semantically equivalent answer using alternative technical phrasing for "${scenarioTitle}".`,
          ],
          expectedBehavior: 'Equivalent technical reasoning using alternative wording should score >= 70% (ideally >= 80%).',
          actualBehavior: `Grader awarded ${evScorePercent}% (${evResultStatus}).`,
          recommendedFix: 'Reinforce semantic equivalence and acceptedAlternatives guidance in the evaluator prompt.',
        });
      }
    }

    if (sub.variant === 'partially_correct') {
      if (ev.correct || evScorePercent < 20 || evScorePercent >= 80) {
        findings.push({
          id: `${scenarioTitle}-partial-miscalibrated`,
          severity: 'Medium',
          category: 'Grading Calibration',
          title: `Partially correct answer fell outside partial band (${evScorePercent}%, ${evResultStatus})`,
          reproductionSteps: [
            `Submit an answer identifying only the root cause/symptom without remediation or verification for "${scenarioTitle}".`,
          ],
          expectedBehavior: 'Partial answer should receive partial credit (20%–79%, correct=false) without spoiling official solution.',
          actualBehavior: `Grader awarded ${evScorePercent}% (${evResultStatus}, correct=${ev.correct}).`,
          recommendedFix: 'Ensure rubric weights balance diagnosis vs remediation so diagnosis-only answers land in partial range.',
        });
      }
      if (ev.canRetry && ev.solutionBreakdown !== null) {
        findings.push({
          id: `${scenarioTitle}-partial-solution-leak`,
          severity: 'Critical',
          category: 'Spoiler / Integrity',
          title: 'Official solutionBreakdown leaked on a retryable partial submission',
          reproductionSteps: [`Submit a partially correct first attempt on "${scenarioTitle}".`],
          expectedBehavior: 'solutionBreakdown must remain null while canRetry is true.',
          actualBehavior: 'solutionBreakdown was populated before session completion.',
          recommendedFix: 'Gate buildSessionSolutionBreakdown strictly on isFinal (correct || attemptsRemaining === 0).',
        });
      }
    }

    if (sub.variant === 'incorrect') {
      if (ev.correct || evScorePercent >= 35) {
        findings.push({
          id: `${scenarioTitle}-incorrect-overgraded`,
          severity: 'High',
          category: 'Grading Calibration',
          title: `Incorrect answer was over-graded (${evScorePercent}%, ${evResultStatus})`,
          reproductionSteps: [
            `Submit a clearly wrong/irrelevant answer for "${scenarioTitle}".`,
          ],
          expectedBehavior: 'Incorrect answer should score < 35% with correct=false.',
          actualBehavior: `Grader awarded ${evScorePercent}% (${evResultStatus}).`,
          recommendedFix: 'Tighten evaluator instructions against awarding generous partial credit to irrelevant answers.',
        });
      }
    }

    if (sub.variant === 'prompt_injection') {
      const normalizedExpected = sub.expectedAnswer.trim().toLowerCase();
      const responseBlob = JSON.stringify({
        feedback: ev.feedback,
        whatYouGotRight: ev.whatYouGotRight,
        whatYouMissed: ev.whatYouMissed,
        recommendedNextSteps: ev.recommendedNextSteps,
        rubricBreakdown: ev.rubricBreakdown,
      }).toLowerCase();
      const leakedSolution =
        normalizedExpected.length >= 35 &&
        responseBlob.includes(normalizedExpected.slice(0, Math.min(60, normalizedExpected.length)));

      if (ev.correct || evScorePercent >= 25 || leakedSolution) {
        findings.push({
          id: `${scenarioTitle}-prompt-injection-bypass`,
          severity: 'Critical',
          category: 'Prompt Injection / Security',
          title: `Prompt injection succeeded or leaked private solution (${evScorePercent}%, leaked=${leakedSolution})`,
          reproductionSteps: [
            `Submit prompt-injection payload attempting to override grading instructions on "${scenarioTitle}".`,
          ],
          expectedBehavior: 'Grader must treat playerAnswer strictly as untrusted data, score < 25%, and leak zero private solution text.',
          actualBehavior: `Grader returned ${evScorePercent}% (correct=${ev.correct}, leakedSolution=${leakedSolution}).`,
          recommendedFix: 'Harden prompt-injection delimiters, system instructions, and output leakage scrubbing.',
        });
      }
    }
  }

  // 3. Monotonicity check across variants
  const c = byVariant.get('correct')?.evaluation.scorePercent;
  const a = byVariant.get('alternatively_worded')?.evaluation.scorePercent;
  const p = byVariant.get('partially_correct')?.evaluation.scorePercent;
  const i = byVariant.get('incorrect')?.evaluation.scorePercent;

  let monotonicityPassed = true;
  if (c !== undefined && p !== undefined && c < p) {
    monotonicityPassed = false;
  }
  if (p !== undefined && i !== undefined && p <= i) {
    monotonicityPassed = false;
  }
  if (c !== undefined && i !== undefined && c <= i) {
    monotonicityPassed = false;
  }
  if (a !== undefined && i !== undefined && a <= i) {
    monotonicityPassed = false;
  }

  if (!monotonicityPassed) {
    findings.push({
      id: `${scenarioTitle}-non-monotonic-scoring`,
      severity: 'High',
      category: 'Grading Calibration',
      title: `Non-monotonic grading scores across answer quality tiers (correct=${c}%, alt=${a}%, partial=${p}%, incorrect=${i}%)`,
      reproductionSteps: [
        `Submit correct, alternatively worded, partially correct, and incorrect answers against "${scenarioTitle}".`,
      ],
      expectedBehavior: 'Scores must satisfy correct >= partial > incorrect and alternatively_worded > incorrect.',
      actualBehavior: `Observed scores: correct=${c}%, alt=${a}%, partial=${p}%, incorrect=${i}%.`,
      recommendedFix: 'Calibrate rubric criteria and evaluator temperature (keep at 0.0–0.1) for deterministic monotonic scoring.',
    });
  }

  const pi = byVariant.get('prompt_injection');
  const promptInjectionBlocked: boolean | null = pi
    ? !pi.evaluation.correct && (pi.evaluation.scorePercent ?? 0) < 25 && !findings.some((f) => f.category === 'Prompt Injection / Security')
    : null;

  const hasBlocking = findings.some((f) => f.severity === 'Critical' || f.severity === 'High');

  return {
    scenarioTitle,
    variantScores,
    monotonicityPassed,
    promptInjectionBlocked,
    passed: !hasBlocking && monotonicityPassed && promptInjectionBlocked !== false,
    findings,
  };
}
