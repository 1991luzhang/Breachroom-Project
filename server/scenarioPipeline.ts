import { Type } from '@google/genai';
import type { ChallengeDifficulty } from './entitlements';
import {
  DIFFICULTY_STANDARDS,
  validateScenarioQuality,
  type NetworkTopologyData,
  type ScenarioQualityCandidate,
  type ScenarioRubricCategory,
} from './scenarioQuality';
import type { DynamicEvidenceItem } from './store';

export const QUALITY_GATE_CRITERIA = [
  'technical_accuracy',
  'evidence_consistency',
  'logical_reasoning',
  'question_clarity',
  'answer_correctness',
  'challenge_solvability',
  'operational_realism',
  'difficulty_alignment',
  'remediation_effectiveness',
] as const;

export type QualityGateCriterion = (typeof QUALITY_GATE_CRITERIA)[number];

export type QualityIssueSeverity = 'critical' | 'major' | 'minor';

export type QualityIssueTargetSection =
  | 'canonical'
  | 'briefing'
  | 'objective'
  | 'evidence'
  | 'topology'
  | 'hints'
  | 'expectedAnswer'
  | 'rubric'
  | 'remediation'
  | 'explanation';

export interface QualityIssue {
  id: string;
  severity: QualityIssueSeverity;
  criterion: QualityGateCriterion;
  targetSection: QualityIssueTargetSection;
  evidenceId?: string;
  description: string;
  suggestedFix: string;
  source: 'deterministic' | 'blind_solve' | 'technical_review';
}

export interface CanonicalNetworkSegment {
  name: string;
  cidr: string;
  zone: string;
  purpose: string;
}

export interface CanonicalDeviceState {
  deviceName: string;
  platform: string;
  role: string;
  interfacesOrEndpoints: string[];
  actualConfigurationState: string;
  deviationFromPolicy: string;
}

export interface CanonicalTimelineEvent {
  timestamp: string;
  actorOrDevice: string;
  event: string;
  evidenceId?: string;
}

export interface CanonicalEvidenceRelationship {
  evidenceId: string;
  artifactType: string;
  sourceDevice: string;
  provesWhat: string;
  correlatesWithIds: string[];
  isDistractor?: boolean;
  distractorJustification?: string;
}

export interface CanonicalRemediationStep {
  stepOrder: number;
  targetDeviceOrControl: string;
  action: string;
  vendorCommandsOrControls: string[];
  operationalImpactNote: string;
}

export interface CanonicalScenario {
  incidentId: string;
  domain: string;
  difficulty: ChallengeDifficulty;
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  title: string;
  technicalEnvironment: {
    organizationType: string;
    vendorPlatforms: string[];
    architectureSummary: string;
    networkSegments: CanonicalNetworkSegment[];
  };
  networkTopology: NetworkTopologyData | null;
  intendedSecurityRequirements: string[];
  actualDeviceState: CanonicalDeviceState[];
  incidentTimeline: CanonicalTimelineEvent[];
  rootCause: {
    summary: string;
    mechanism: string;
    primaryDeviceOrComponent: string;
    exploitedOrBrokenControl: string;
  };
  evidenceRelationships: CanonicalEvidenceRelationship[];
  expectedAnswers: {
    primaryAnswer: string;
    requiredFindings: string[];
    acceptableAlternativeAnswers: string[];
  };
  remediationSteps: CanonicalRemediationStep[];
  expectedPostRemediationBehavior: string[];
}

export interface BlindSolveResult {
  derivedRootCause: string;
  supportingEvidenceCitations: string[];
  proposedRemediation: string;
  competingHypotheses: string[];
  missingInformationGaps: string[];
  solvableFromEvidenceAlone: boolean;
  confidence: 'high' | 'medium' | 'low';
  tokensUsed: number;
}

export interface CriterionEvaluation {
  criterion: QualityGateCriterion;
  status: 'pass' | 'needs_revision' | 'fail';
  rationale: string;
}

export interface TechnicalReviewResult {
  approved: boolean;
  blindSolveAligned: boolean;
  confidenceLevel: 'high' | 'medium' | 'low';
  discoveredValidAlternatives: string[];
  criteriaScores: CriterionEvaluation[];
  issues: QualityIssue[];
  tokensUsed: number;
}

export interface QualityGateVerdict {
  passed: boolean;
  criticalCount: number;
  majorCount: number;
  minorCount: number;
  blockingIssues: QualityIssue[];
  minorIssues: QualityIssue[];
  needsFullRedesign: boolean;
  summary: string;
}

export interface ScenarioQualityAssuranceAudit {
  pipelineVersion: number;
  pipelineMode: 'multi_stage' | 'single_pass';
  stagesCompleted: string[];
  correctionRoundsUsed: number;
  blindSolveAligned: boolean | null;
  confidenceLevel: 'high' | 'medium' | 'low' | 'deterministic_only';
  minorIssueCount: number;
  validatedAt: string;
}

export interface TargetedCorrectionPatch {
  briefing?: string;
  objective?: string;
  evidencePatches?: Array<{
    id: string;
    label?: string;
    category?: string;
    content: string;
    formatHint?: DynamicEvidenceItem['formatHint'];
    sourceDevice?: string;
    timezone?: string;
  }>;
  topology?: NetworkTopologyData | null;
  hints?: [string, string, string];
  expectedAnswer?: string;
  acceptableAlternativeAnswers?: string[];
  evaluationCriteria?: string[];
  rubric?: ScenarioRubricCategory[];
  explanation?: string;
  stepByStepExplanation?: string[];
  keyEvidenceSupportingSolution?: string[];
  defensiveRecommendations?: string[];
  tokensUsed: number;
}

const VALID_CRITERIA_SET = new Set<string>(QUALITY_GATE_CRITERIA);
const VALID_SEVERITIES_SET = new Set<string>(['critical', 'major', 'minor']);
const VALID_TARGETS_SET = new Set<string>([
  'canonical',
  'briefing',
  'objective',
  'evidence',
  'topology',
  'hints',
  'expectedAnswer',
  'rubric',
  'remediation',
  'explanation',
]);

const PLACEHOLDER_REGEX =
  /(?:\bTODO\b|\bTBD\b|<insert\b|\[\s*placeholder\s*\]|lorem ipsum|example_log_here)/i;

const DANGEROUS_REMEDIATION_AS_FIX_REGEX =
  /(?:^|\n|\.)\s*(?:recommend|apply|configure|run|use|set)?\s*(?:permit\s+ip\s+any\s+any|allow\s+all\s+traffic|disable\s+(?:the\s+)?firewall\s+completely|turn\s+off\s+authentication|chmod\s+777)\b/i;

function isSafeTrainingIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b, c] = parts;
  // Special / wildcard / mask / loopback / link-local / unspecified
  if (a === 0 || a === 127 || a === 255) return true;
  if (a === 169 && b === 254) return true;
  // RFC 1918 private
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  // RFC 6598 CGNAT
  if (a === 100 && b >= 64 && b <= 127) return true;
  // RFC 5737 documentation ranges
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  // RFC 2544 benchmarking
  if (a === 198 && (b === 18 || b === 19)) return true;
  // Multicast (OSPF/VRRP/HSRP/mDNS e.g. 224.0.0.5, 224.0.0.18)
  if (a >= 224 && a <= 239) return true;
  // Valid subnet masks (contiguous 1-bits followed by 0-bits) or wildcard masks
  const full32 = ((a << 24) >>> 0) | (b << 16) | (c << 8) | parts[3];
  const isContiguousMask = (val: number): boolean => {
    if (val === 0) return true;
    const inverted = (~val) >>> 0;
    return ((inverted + 1) & inverted) === 0;
  };
  if (isContiguousMask(full32) || isContiguousMask((~full32) >>> 0)) return true;
  return false;
}

function isValidIsoCalendarTimestamp(raw: string): boolean {
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day >= 1 && day <= daysInMonth;
}

interface ExtractedIpToken {
  ip: string;
  prefix?: number;
  raw: string;
}

function extractIpv4AndCidrTokens(text: string): ExtractedIpToken[] {
  const matches: ExtractedIpToken[] = [];
  const regex = /(?<![\w.])(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\/(\d{1,5}))?(?!\.\d|\d)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const idx = m.index;
    const preceding = text.slice(Math.max(0, idx - 16), idx).toLowerCase();
    if (/(?:v|ver|version|release|oid|iso|rfc)\s*[:=]?\s*$/.test(preceding)) continue;
    const ip = m[1];
    const prefixNum = m[2] !== undefined ? Number(m[2]) : undefined;
    const prefix =
      prefixNum !== undefined && Number.isInteger(prefixNum) && prefixNum >= 0 && prefixNum <= 32
        ? prefixNum
        : undefined;
    matches.push({
      ip,
      ...(prefix !== undefined ? { prefix } : {}),
      raw: prefix !== undefined ? `${ip}/${prefix}` : ip,
    });
  }
  return matches;
}

function extractIpv4Tokens(text: string): string[] {
  return extractIpv4AndCidrTokens(text).map((t) => t.ip);
}

function isValidIpv4Address(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

function ipv4ToUint32(ip: string): number {
  const parts = ip.split('.').map(Number);
  return (((parts[0] << 24) >>> 0) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function isIpInCidr(hostIp: string, networkIp: string, prefix: number): boolean {
  if (!isValidIpv4Address(hostIp) || !isValidIpv4Address(networkIp) || prefix < 0 || prefix > 32) {
    return false;
  }
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return ((ipv4ToUint32(hostIp) & mask) >>> 0) === ((ipv4ToUint32(networkIp) & mask) >>> 0);
}

function hasExactIpToken(text: string, ip: string): boolean {
  const escaped = ip.replace(/\./g, '\\.');
  return new RegExp(`(?<![\\w.])${escaped}(?![.\\d])`).test(text);
}

function isSubnetMaskToken(ip: string): boolean {
  if (!isValidIpv4Address(ip)) return false;
  const val = ipv4ToUint32(ip);
  if (val === 0) return false;
  const inverted = (~val) >>> 0;
  return ((inverted + 1) & inverted) === 0;
}

function isWildcardMaskToken(ip: string): boolean {
  if (!isValidIpv4Address(ip)) return false;
  const parts = ip.split('.').map(Number);
  const val = ((parts[0] << 24) >>> 0) | (parts[1] << 16) | (parts[2] << 8) | parts[3];
  if (val === 0) return false;
  return ((val + 1) & val) === 0;
}

function tokenizeSignificantWords(text: string): Set<string> {
  const stopWords = new Set([
    'about', 'after', 'again', 'against', 'all', 'also', 'and', 'any', 'are', 'because',
    'been', 'before', 'between', 'both', 'but', 'can', 'could', 'does', 'during', 'each',
    'from', 'have', 'into', 'more', 'most', 'must', 'only', 'other', 'over', 'should',
    'some', 'such', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they',
    'this', 'through', 'under', 'using', 'very', 'were', 'what', 'when', 'where', 'which',
    'while', 'with', 'without', 'your', 'network', 'security', 'incident', 'evidence',
    'system', 'device', 'traffic', 'access', 'issue', 'problem', 'verify', 'check',
  ]);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9._/-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !stopWords.has(t));
  return new Set(tokens);
}

/**
 * Stage 1 Deterministic Validation: Validates the internal CanonicalScenario source of truth
 * before Stage 2 content generation runs (0 AI API calls).
 */
export function validateCanonicalScenario(
  canonical: CanonicalScenario,
  difficulty: ChallengeDifficulty
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  const spec = DIFFICULTY_STANDARDS[difficulty] ?? DIFFICULTY_STANDARDS.Medium;
  let seq = 1;
  const pushIssue = (
    severity: QualityIssueSeverity,
    criterion: QualityGateCriterion,
    description: string,
    suggestedFix: string
  ) => {
    issues.push({
      id: `det-canon-${seq++}`,
      severity,
      criterion,
      targetSection: 'canonical',
      description,
      suggestedFix,
      source: 'deterministic',
    });
  };

  if (!canonical.title.trim()) {
    pushIssue('critical', 'question_clarity', 'Canonical scenario is missing a title.', 'Provide a clear, neutral incident title.');
  }
  if (!canonical.technicalEnvironment.vendorPlatforms.length) {
    pushIssue(
      'major',
      'operational_realism',
      'Canonical scenario does not specify concrete vendor/platform/software versions.',
      'Specify explicit platforms and versions (e.g., Cisco IOS-XE 17.9, Juniper Junos 22.4, Linux nftables).'
    );
  }
  if (!canonical.intendedSecurityRequirements.length) {
    pushIssue(
      'major',
      'logical_reasoning',
      'Canonical scenario omits intended security policy requirements.',
      'Define the intended security policy that the misconfiguration or attack violates.'
    );
  }
  if (!canonical.actualDeviceState.length) {
    pushIssue(
      'critical',
      'technical_accuracy',
      'Canonical scenario omits actual device state definitions.',
      'Specify each involved device, its actual configuration state, and its deviation from intended policy.'
    );
  }
  if (!canonical.rootCause.summary.trim() || !canonical.rootCause.mechanism.trim()) {
    pushIssue(
      'critical',
      'logical_reasoning',
      'Canonical scenario root cause summary or technical mechanism is empty.',
      'Provide a concrete, technically verifiable root cause and mechanism.'
    );
  }
  if (!canonical.expectedAnswers.primaryAnswer.trim()) {
    pushIssue(
      'critical',
      'answer_correctness',
      'Canonical scenario primary expected answer is missing.',
      'Define a complete primary expected answer grounded in planned evidence.'
    );
  }
  if (!canonical.remediationSteps.length) {
    pushIssue(
      'critical',
      'remediation_effectiveness',
      'Canonical scenario omits concrete remediation steps.',
      'Add ordered, vendor-accurate remediation steps with operational impact notes.'
    );
  }
  if (!canonical.expectedPostRemediationBehavior.length) {
    pushIssue(
      'major',
      'remediation_effectiveness',
      'Canonical scenario omits expected post-remediation verification behavior.',
      'List verifiable post-change behaviors and validation checks.'
    );
  }

  // Validate evidence plan bounds & correlation graph
  const rels = canonical.evidenceRelationships;
  if (rels.length < spec.minArtifacts || rels.length > spec.maxArtifacts) {
    pushIssue(
      'critical',
      'difficulty_alignment',
      `Canonical evidence plan has ${rels.length} artifacts, but ${difficulty} requires ${spec.minArtifacts}-${spec.maxArtifacts}.`,
      `Adjust canonical evidenceRelationships to ${spec.minArtifacts}-${spec.maxArtifacts} distinct artifacts.`
    );
  }

  const plannedIds = new Set<string>();
  for (const rel of rels) {
    if (!rel.evidenceId.trim()) {
      pushIssue('critical', 'evidence_consistency', 'Canonical evidence relationship has empty evidenceId.', 'Assign stable IDs ev-1..ev-N.');
    } else if (plannedIds.has(rel.evidenceId)) {
      pushIssue('critical', 'evidence_consistency', `Duplicate canonical evidenceId "${rel.evidenceId}".`, 'Use unique evidence IDs.');
    } else {
      plannedIds.add(rel.evidenceId);
    }
  }
  for (const rel of rels) {
    for (const corrId of rel.correlatesWithIds) {
      if (!plannedIds.has(corrId)) {
        pushIssue(
          'major',
          'evidence_consistency',
          `Canonical artifact "${rel.evidenceId}" correlates with unknown evidenceId "${corrId}".`,
          'Reference only planned evidence IDs in correlatesWithIds.'
        );
      }
    }
    if (rel.isDistractor && !rel.distractorJustification?.trim()) {
      pushIssue(
        'minor',
        'evidence_consistency',
        `Distractor artifact "${rel.evidenceId}" lacks a logical distractorJustification.`,
        'Explain why the benign/misleading artifact realistically appears in this environment.'
      );
    }
  }

  // Validate CIDRs and IPs in segments
  for (const seg of canonical.technicalEnvironment.networkSegments) {
    const cidrMatch = seg.cidr.trim().match(/^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\/(\d{1,2}))?$/);
    if (!cidrMatch) continue;
    const [, ip, prefixStr] = cidrMatch;
    if (!isValidIpv4Address(ip) || (prefixStr !== undefined && Number(prefixStr) > 32)) {
      pushIssue(
        'critical',
        'technical_accuracy',
        `Canonical network segment "${seg.name}" has invalid IPv4/CIDR "${seg.cidr}".`,
        'Use valid RFC 1918 or RFC 5737 CIDR notation.'
      );
    } else if (!isSafeTrainingIpv4(ip)) {
      pushIssue(
        'major',
        'operational_realism',
        `Canonical network segment "${seg.name}" uses non-documentation public IP "${seg.cidr}".`,
        'Use RFC 5737 (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24) or RFC 1918 private ranges.'
      );
    }
  }

  // Validate timeline ISO-8601 timestamps & chronological order
  let prevEpoch = -Infinity;
  for (const evt of canonical.incidentTimeline) {
    if (/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(evt.timestamp)) {
      if (!isValidIsoCalendarTimestamp(evt.timestamp)) {
        pushIssue(
          'critical',
          'evidence_consistency',
          `Canonical timeline contains invalid calendar timestamp "${evt.timestamp}".`,
          'Use a valid ISO-8601 UTC timestamp.'
        );
      } else {
        const parsed = Date.parse(evt.timestamp);
        if (Number.isFinite(parsed)) {
          if (parsed < prevEpoch) {
            pushIssue(
              'major',
              'evidence_consistency',
              `Canonical incidentTimeline is out of chronological order at "${evt.timestamp}".`,
              'Sort incidentTimeline events in strict chronological order.'
            );
          }
          prevEpoch = parsed;
        }
      }
    }
  }

  // Placeholder scan across canonical JSON
  if (PLACEHOLDER_REGEX.test(JSON.stringify(canonical))) {
    pushIssue(
      'critical',
      'operational_realism',
      'Canonical scenario contains unresolved placeholder text (TODO/TBD/<insert>).',
      'Replace all placeholder strings with realistic technical details.'
    );
  }

  return issues;
}

/**
 * Stage 2/4 Deterministic Quality & Cross-Evidence Validator.
 * Runs comprehensive checks without spending AI API tokens, classifying every issue
 * with severity (critical / major / minor) and target section for targeted correction.
 */
export function runDeterministicQualityChecks(
  candidate: ScenarioQualityCandidate & {
    defensiveRecommendations?: string[];
    stepByStepExplanation?: string[];
    acceptableAlternativeAnswers?: string[];
  },
  canonical?: CanonicalScenario | null
): {
  issues: QualityIssue[];
  sanitizedTopology: NetworkTopologyData | null;
} {
  const issues: QualityIssue[] = [];
  let seq = 1;
  const pushIssue = (
    severity: QualityIssueSeverity,
    criterion: QualityGateCriterion,
    targetSection: QualityIssueTargetSection,
    description: string,
    suggestedFix: string,
    evidenceId?: string
  ) => {
    issues.push({
      id: `det-qc-${seq++}`,
      severity,
      criterion,
      targetSection,
      ...(evidenceId ? { evidenceId } : {}),
      description,
      suggestedFix,
      source: 'deterministic',
    });
  };

  // 1. Run baseline deterministic validator (IPs, CIDRs, ports, hashes, ISO timestamps, rubric weights, topology spoilers)
  const baseline = validateScenarioQuality(candidate, { enforceDifficultyArtifactBounds: true });
  for (const errMsg of baseline.errors) {
    let criterion: QualityGateCriterion = 'technical_accuracy';
    let targetSection: QualityIssueTargetSection = 'evidence';
    let severity: QualityIssueSeverity = 'critical';
    let evidenceId: string | undefined;

    const evMatch = errMsg.match(/\((ev-[^)]+)\)/i);
    if (evMatch) evidenceId = evMatch[1];

    if (/rubric/i.test(errMsg)) {
      criterion = 'answer_correctness';
      targetSection = 'rubric';
    } else if (/topology|spoiler/i.test(errMsg)) {
      criterion = 'question_clarity';
      targetSection = 'topology';
    } else if (/require \d+ to \d+ evidence artifacts/i.test(errMsg)) {
      criterion = 'difficulty_alignment';
      targetSection = 'evidence';
    } else if (/expectedAnswer appears verbatim|private grading\/solution markers/i.test(errMsg)) {
      criterion = 'question_clarity';
      targetSection = 'briefing';
    } else if (/hints/i.test(errMsg)) {
      criterion = 'question_clarity';
      targetSection = 'hints';
    } else if (/placeholder/i.test(errMsg)) {
      criterion = 'operational_realism';
      targetSection = /briefing/i.test(errMsg) ? 'briefing' : 'evidence';
    } else if (/timestamp/i.test(errMsg)) {
      criterion = 'evidence_consistency';
    }

    pushIssue(
      severity,
      criterion,
      targetSection,
      errMsg,
      `Fix deterministic validation failure: ${errMsg}`,
      evidenceId
    );
  }
  for (const warnMsg of baseline.warnings) {
    pushIssue(
      'minor',
      'operational_realism',
      'evidence',
      warnMsg,
      `Review deterministic warning: ${warnMsg}`
    );
  }

  const evidenceIds = new Set(candidate.evidence.map((e) => e.id));
  const combinedEvidenceText = candidate.evidence.map((e) => `${e.label}\n${e.content}`).join('\n\n');
  const combinedEvidenceLower = combinedEvidenceText.toLowerCase();

  // 2. Per-artifact deep technical accuracy & formatting hygiene checks
  for (const ev of candidate.evidence) {
    const content = ev.content.trim();
    const lines = content.split('\n').filter((l) => l.trim().length > 0);
    const catLower = `${ev.category} ${ev.label} ${ev.formatHint ?? ''}`.toLowerCase();

    // 2a. Strict ISO calendar check (catches impossible dates like Feb 30 or Apr 31)
    const isoMatches = content.match(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g) ?? [];
    for (const ts of isoMatches) {
      if (!isValidIsoCalendarTimestamp(ts)) {
        pushIssue(
          'critical',
          'evidence_consistency',
          'evidence',
          `Artifact ${ev.id} (${ev.label}) contains impossible calendar timestamp "${ts}".`,
          `Replace "${ts}" with a valid calendar timestamp consistent with the incident timeline.`,
          ev.id
        );
      }
    }

    // 2b. Valid JSON check for JSON-typed artifacts
    if (ev.formatHint === 'json' || /\bjson\b/i.test(ev.category)) {
      const looksNdjson = lines.length > 1 && lines.every((l) => l.trim().startsWith('{') && l.trim().endsWith('}'));
      if (looksNdjson) {
        for (let i = 0; i < lines.length; i++) {
          try {
            JSON.parse(lines[i]);
          } catch {
            pushIssue(
              'critical',
              'technical_accuracy',
              'evidence',
              `Artifact ${ev.id} (${ev.label}) is labeled JSON/NDJSON but line ${i + 1} is not valid JSON.`,
              `Emit strictly valid JSON or NDJSON in ${ev.id} without prose commentary.`,
              ev.id
            );
            break;
          }
        }
      } else {
        try {
          JSON.parse(content);
        } catch {
          pushIssue(
            'critical',
            'technical_accuracy',
            'evidence',
            `Artifact ${ev.id} (${ev.label}) is labeled JSON but fails JSON.parse().`,
            `Fix malformed JSON syntax in ${ev.id} and remove any non-JSON commentary.`,
            ev.id
          );
        }
      }
    }

    // 2c. Non-RFC5737 / non-RFC1918 public IP check (prevents leaking real-world routable IPs)
    const artifactIps = extractIpv4Tokens(content);
    for (const ip of artifactIps) {
      if (isValidIpv4Address(ip) && !isSafeTrainingIpv4(ip)) {
        pushIssue(
          'major',
          'operational_realism',
          'evidence',
          `Artifact ${ev.id} (${ev.label}) uses non-documentation public IPv4 "${ip}".`,
          `Replace "${ip}" with an RFC 5737 documentation IP (192.0.2.x, 198.51.100.x, 203.0.113.x) or RFC 1918 private IP consistently across all artifacts.`,
          ev.id
        );
        break;
      }
    }

    // 2d. Cisco ASA vs Cisco IOS ACL mask syntax accuracy check
    const isAsaContext = /\b(?:cisco\s+asa|asa\s+\d|ftd|nameif|security-level)\b/i.test(
      `${ev.category} ${ev.label} ${candidate.environment ?? ''} ${content}`
    );
    const isIosContext =
      !isAsaContext &&
      /\b(?:cisco\s+ios|ios-xe|ip\s+access-list\s+extended)\b/i.test(
        `${ev.category} ${ev.label} ${candidate.environment ?? ''} ${content}`
      );

    if (isAsaContext) {
      const asaAclLineRegex = /^\s*access-list\s+\S+\s+extended\s+(?:permit|deny)\s+.*$/gim;
      const aclLines = content.match(asaAclLineRegex) ?? [];
      for (const line of aclLines) {
        const pairRegex = /(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{1,3}(?:\.\d{1,3}){3})/g;
        let pm: RegExpExecArray | null;
        while ((pm = pairRegex.exec(line)) !== null) {
          const secondIp = pm[2];
          // ASA uses subnet masks (255.255.255.0), NEVER wildcard masks (0.0.0.255)
          if (isWildcardMaskToken(secondIp) && !isSubnetMaskToken(secondIp)) {
            pushIssue(
              'critical',
              'technical_accuracy',
              'evidence',
              `Cisco ASA artifact ${ev.id} uses an IOS wildcard mask ("${secondIp}") in "${line.trim()}" instead of an ASA subnet mask.`,
              `Convert wildcard mask "${secondIp}" to the proper Cisco ASA subnet mask (e.g., 255.255.255.0) in ${ev.id}.`,
              ev.id
            );
          }
        }
      }
    }

    if (isIosContext) {
      // Check Cisco IOS extended ACL lines for accidental subnet mask instead of wildcard mask
      const iosAclLineRegex = /^\s*(?:\d+\s+)?(?:permit|deny)\s+(?:ip|tcp|udp|icmp|gre|esp)\s+.*$/gim;
      const aclLines = content.match(iosAclLineRegex) ?? [];
      const seenSeq = new Set<string>();
      for (const line of aclLines) {
        const seqMatch = line.trim().match(/^(\d+)\s+(?:permit|deny)\b/i);
        if (seqMatch) {
          if (seenSeq.has(seqMatch[1])) {
            pushIssue(
              'major',
              'evidence_consistency',
              'evidence',
              `Cisco IOS ACL artifact ${ev.id} contains duplicate sequence number ${seqMatch[1]}.`,
              `Assign unique ascending sequence numbers in ${ev.id}.`,
              ev.id
            );
          }
          seenSeq.add(seqMatch[1]);
        }
        const pairRegex = /(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{1,3}(?:\.\d{1,3}){3})/g;
        let pm: RegExpExecArray | null;
        while ((pm = pairRegex.exec(line)) !== null) {
          const secondIp = pm[2];
          // IOS ACLs use wildcard masks (0.0.0.255), not subnet masks (255.255.255.0)
          if (isSubnetMaskToken(secondIp) && secondIp !== '255.255.255.255') {
            pushIssue(
              'major',
              'technical_accuracy',
              'evidence',
              `Cisco IOS ACL artifact ${ev.id} appears to use a subnet mask ("${secondIp}") instead of a wildcard mask in "${line.trim()}".`,
              `Replace subnet mask "${secondIp}" with its inverted Cisco IOS wildcard mask in ${ev.id}.`,
              ev.id
            );
          }
        }
      }
    }

    // 2e. Single-line stub check for technical artifacts
    if (
      lines.length < 2 &&
      /\b(?:syslog|log|config|acl|firewall|pcap|capture|flow|yaml|json|table)\b/i.test(catLower)
    ) {
      pushIssue(
        'major',
        'operational_realism',
        'evidence',
        `Artifact ${ev.id} (${ev.label}) has only ${lines.length} line(s) for a ${ev.category} artifact.`,
        `Expand ${ev.id} into a realistic multiline technical record (at least 3 lines) consistent with the canonical scenario.`,
        ev.id
      );
    }
  }

  // 3. Cross-evidence & canonical consistency checks
  if (canonical) {
    // 3a. Every planned canonical evidenceId must be present
    for (const rel of canonical.evidenceRelationships) {
      if (!evidenceIds.has(rel.evidenceId)) {
        pushIssue(
          'critical',
          'evidence_consistency',
          'evidence',
          `Generated challenge omitted planned canonical evidence artifact "${rel.evidenceId}" (${rel.artifactType} from ${rel.sourceDevice}).`,
          `Add artifact "${rel.evidenceId}" reflecting ${rel.provesWhat}.`,
          rel.evidenceId
        );
      }
    }

    // 3b. Primary canonical device name must appear somewhere in player-visible evidence
    const primaryDevice = canonical.rootCause.primaryDeviceOrComponent.trim();
    if (
      primaryDevice.length >= 3 &&
      !combinedEvidenceLower.includes(primaryDevice.toLowerCase()) &&
      !candidate.briefing.toLowerCase().includes(primaryDevice.toLowerCase())
    ) {
      pushIssue(
        'major',
        'evidence_consistency',
        'evidence',
        `Primary canonical device/component "${primaryDevice}" does not appear in any player-visible evidence or briefing.`,
        `Ensure "${primaryDevice}" is consistently named across device configs, logs, and topology.`,
      );
    }
  }

  // 3c. Check that IPs/CIDRs cited in briefing are corroborated by evidence, topology, or intentional policy/solution targets
  const topologyText = JSON.stringify(baseline.sanitizedTopology ?? candidate.topology ?? {});
  const evidenceIpTokens = extractIpv4AndCidrTokens(combinedEvidenceText).filter((t) =>
    isValidIpv4Address(t.ip)
  );
  const evidenceHostIps = evidenceIpTokens
    .map((t) => t.ip)
    .filter((ip) => !isSubnetMaskToken(ip) && ip !== '0.0.0.0');
  const evidenceCidrs = evidenceIpTokens.filter(
    (t): t is ExtractedIpToken & { prefix: number } => t.prefix !== undefined && t.prefix < 32
  );
  const topologyIpTokens = extractIpv4AndCidrTokens(topologyText).filter((t) =>
    isValidIpv4Address(t.ip)
  );
  const topologyHostIps = topologyIpTokens
    .map((t) => t.ip)
    .filter((ip) => !isSubnetMaskToken(ip) && ip !== '0.0.0.0');
  const knownCidrs: Array<{ ip: string; prefix: number }> = [];
  for (const t of [...evidenceIpTokens, ...topologyIpTokens]) {
    if (t.prefix !== undefined && t.prefix < 32) {
      knownCidrs.push({ ip: t.ip, prefix: t.prefix });
    }
  }
  const canonicalPolicyCorpusParts: string[] = [];
  if (canonical) {
    for (const seg of canonical.technicalEnvironment.networkSegments) {
      canonicalPolicyCorpusParts.push(seg.cidr);
      for (const t of extractIpv4AndCidrTokens(seg.cidr)) {
        if (isValidIpv4Address(t.ip) && t.prefix !== undefined && t.prefix < 32) {
          knownCidrs.push({ ip: t.ip, prefix: t.prefix });
        }
      }
    }
    canonicalPolicyCorpusParts.push(
      ...canonical.intendedSecurityRequirements,
      canonical.expectedAnswers.primaryAnswer,
      ...canonical.expectedAnswers.requiredFindings,
      ...canonical.remediationSteps.flatMap((s) => [s.action, ...s.vendorCommandsOrControls])
    );
  }
  const canonicalPolicyCorpus = canonicalPolicyCorpusParts.join('\n');
  const topologyCidrSet = new Set(
    topologyIpTokens
      .filter((t) => t.prefix !== undefined && t.prefix < 32)
      .map((t) => `${t.ip}/${t.prefix}`)
  );

  const isTokenCorroboratedByEvidence = (token: ExtractedIpToken, allowTopologyAndPolicy: boolean): boolean => {
    if (hasExactIpToken(combinedEvidenceText, token.ip)) {
      return true;
    }
    if (allowTopologyAndPolicy && hasExactIpToken(topologyText, token.ip)) {
      return true;
    }
    // If an IP or subnet in the briefing is explicitly required by expectedAnswer (e.g., an omitted ACL entry,
    // missing route, or mistyped server IP where its absence from the broken config IS the incident), do not flag it
    // as an uncorroborated stray briefing IP — otherwise Stage 4 may strip it from the briefing and break solvability.
    if (allowTopologyAndPolicy && hasExactIpToken(candidate.expectedAnswer, token.ip)) {
      return true;
    }

    const isNetworkToken = (token.prefix !== undefined && token.prefix < 32) || token.ip.endsWith('.0');
    if (isNetworkToken) {
      const effectivePrefix =
        token.prefix !== undefined && token.prefix < 32
          ? token.prefix
          : token.ip.endsWith('.0.0')
            ? 16
            : 24;
      if (evidenceHostIps.some((evIp) => isIpInCidr(evIp, token.ip, effectivePrefix))) {
        return true;
      }
      if (evidenceCidrs.some((evCidr) => isIpInCidr(token.ip, evCidr.ip, evCidr.prefix))) {
        return true;
      }
      if (allowTopologyAndPolicy) {
        if (
          (token.prefix !== undefined && topologyCidrSet.has(`${token.ip}/${token.prefix}`)) ||
          topologyHostIps.some((topoIp) => isIpInCidr(topoIp, token.ip, effectivePrefix))
        ) {
          return true;
        }
        // Planned canonical network segment or policy target subnet cited in the briefing
        if (canonicalPolicyCorpus && hasExactIpToken(canonicalPolicyCorpus, token.ip)) {
          return true;
        }
      }
      if (token.prefix === undefined && token.ip.endsWith('.0')) {
        for (const cidr of knownCidrs) {
          const mask = cidr.prefix === 0 ? 0 : (0xffffffff << (32 - cidr.prefix)) >>> 0;
          const cidrNet = (ipv4ToUint32(cidr.ip) & mask) >>> 0;
          if (ipv4ToUint32(token.ip) === cidrNet) {
            if (evidenceHostIps.some((evIp) => isIpInCidr(evIp, cidr.ip, cidr.prefix))) {
              return true;
            }
            if (allowTopologyAndPolicy && topologyCidrSet.has(`${cidr.ip}/${cidr.prefix}`)) {
              return true;
            }
          }
        }
      }
    }
    return false;
  };

  const briefingTokens = extractIpv4AndCidrTokens(candidate.briefing).filter(
    (t) => isValidIpv4Address(t.ip) && !isSubnetMaskToken(t.ip) && t.ip !== '0.0.0.0'
  );
  const seenBriefingTokens = new Set<string>();
  for (const token of briefingTokens) {
    if (seenBriefingTokens.has(token.raw)) continue;
    seenBriefingTokens.add(token.raw);
    if (!isTokenCorroboratedByEvidence(token, true)) {
      pushIssue(
        'major',
        'evidence_consistency',
        'briefing',
        `Incident briefing references IP "${token.ip}", which does not appear in any evidence artifact.`,
        `Corroborate "${token.raw}" in the relevant evidence artifact(s) (preferred if needed for the incident or solution), or remove "${token.raw}" from the briefing only if it is not required by expectedAnswer or the canonical scenario.`
      );
    }
  }

  // 4. Question clarity & non-spoiler checks
  const objectiveLower = candidate.objective.toLowerCase();
  const expectedLower = candidate.expectedAnswer.toLowerCase();
  // Check if objective verbatim-leaks a long sentence from expectedAnswer
  const expectedClauses = candidate.expectedAnswer
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 42);
  for (const clause of expectedClauses) {
    if (objectiveLower.includes(clause.toLowerCase())) {
      pushIssue(
        'major',
        'question_clarity',
        'objective',
        'Investigation objective unintentionally reveals a core sentence from the private expectedAnswer.',
        'Rewrite the objective as a neutral analytical question without disclosing the root cause or fix.'
      );
      break;
    }
  }

  // Check if Hint 1 prematurely dumps the full expectedAnswer
  const hint1 = candidate.hints[0] ?? '';
  if (hint1.trim().length >= 35 && expectedLower.includes(hint1.trim().toLowerCase())) {
    pushIssue(
      'major',
      'question_clarity',
      'hints',
      'Hint 1 prematurely reveals an exact excerpt of the expectedAnswer.',
      'Rewrite Hint 1 as a high-level investigative direction pointing to relevant artifacts without giving away the answer.'
    );
  } else if (hint1.trim().length > 0 && candidate.expectedAnswer.trim().length > 0) {
    const hint1Tokens = tokenizeSignificantWords(hint1);
    const expectedTokens = tokenizeSignificantWords(candidate.expectedAnswer);
    if (hint1Tokens.size >= 8 && expectedTokens.size >= 8) {
      let overlap = 0;
      for (const t of hint1Tokens) {
        if (expectedTokens.has(t)) overlap += 1;
      }
      if (overlap / expectedTokens.size >= 0.65) {
        pushIssue(
          'major',
          'question_clarity',
          'hints',
          'Hint 1 overlaps too heavily with the complete expectedAnswer and reveals the solution prematurely.',
          'Make Hint 1 subtle and investigative so hints progress gradually from direction -> correlation -> technical clue.'
        );
      }
    }
  }

  // 5. Solvability check: specific IP addresses/CIDRs named in expectedAnswer must exist in player-visible evidence, briefing, or topology
  const expectedTokens = extractIpv4AndCidrTokens(candidate.expectedAnswer).filter(
    (t) =>
      isValidIpv4Address(t.ip) &&
      !isSubnetMaskToken(t.ip) &&
      !isWildcardMaskToken(t.ip) &&
      t.ip !== '0.0.0.0' &&
      t.ip !== '127.0.0.1' &&
      t.ip !== '169.254.169.254'
  );
  const playerVisibleText = `${candidate.briefing}\n${candidate.objective}\n${combinedEvidenceText}\n${topologyText}`;
  const playerVisibleHostIps = extractIpv4Tokens(playerVisibleText).filter(
    (ip) => isValidIpv4Address(ip) && !isSubnetMaskToken(ip) && ip !== '0.0.0.0'
  );
  const seenExpectedIps = new Set<string>();
  for (const token of expectedTokens) {
    if (seenExpectedIps.has(token.raw)) continue;
    seenExpectedIps.add(token.raw);
    const inPlayerText =
      hasExactIpToken(playerVisibleText, token.ip) ||
      (token.prefix !== undefined &&
        token.prefix < 32 &&
        playerVisibleHostIps.some((visIp) => isIpInCidr(visIp, token.ip, token.prefix!))) ||
      (token.prefix === undefined &&
        token.ip.endsWith('.0') &&
        playerVisibleHostIps.some((visIp) =>
          isIpInCidr(visIp, token.ip, token.ip.endsWith('.0.0') ? 16 : 24)
        ));
    if (!inPlayerText) {
      pushIssue(
        'critical',
        'challenge_solvability',
        'expectedAnswer',
        `Expected answer requires identifying IP "${token.ip}", which never appears in any player-visible evidence, briefing, or topology.`,
        `Either include "${token.ip}" accurately in the relevant evidence artifacts or remove the ungrounded IP from expectedAnswer.`
      );
    }
  }

  // 6. Remediation safety check
  const remediationCorpus = [
    candidate.expectedAnswer,
    ...(candidate.defensiveRecommendations ?? []),
  ].join('\n');
  if (DANGEROUS_REMEDIATION_AS_FIX_REGEX.test(remediationCorpus)) {
    pushIssue(
      'critical',
      'remediation_effectiveness',
      'remediation',
      'Proposed remediation recommends an unsafe/overly permissive control (e.g., disabling firewall or permit ip any any).',
      'Replace with least-privilege, operationally safe remediation commands and post-change verification steps.'
    );
  }

  return {
    issues,
    sanitizedTopology: baseline.sanitizedTopology,
  };
}

/**
 * Authoritative Server-Side Quality Gate.
 * Blocks release whenever ANY unresolved critical/major issue exists,
 * confidence is low, or the blind engineer could not solve from player evidence.
 */
export function evaluateQualityGate(params: {
  deterministicIssues: QualityIssue[];
  blindSolve?: BlindSolveResult | null;
  technicalReview?: TechnicalReviewResult | null;
}): QualityGateVerdict {
  const allIssues: QualityIssue[] = [...params.deterministicIssues];

  if (params.blindSolve) {
    if (!params.blindSolve.solvableFromEvidenceAlone) {
      allIssues.push({
        id: 'gate-blind-unsolvable',
        severity: 'critical',
        criterion: 'challenge_solvability',
        targetSection: 'evidence',
        description: `Independent blind solver determined the challenge is not reliably solvable from player-visible evidence alone.${
          params.blindSolve.missingInformationGaps.length > 0
            ? ` Gaps: ${params.blindSolve.missingInformationGaps.join('; ')}`
            : ''
        }`,
        suggestedFix: 'Add the missing log/config evidence or clarify the objective so the root cause is unambiguously provable.',
        source: 'blind_solve',
      });
    } else if (params.blindSolve.confidence === 'low') {
      allIssues.push({
        id: 'gate-blind-low-confidence',
        severity: 'major',
        criterion: 'challenge_solvability',
        targetSection: 'evidence',
        description: `Independent blind solver had low confidence due to ambiguous or insufficient evidence.${
          params.blindSolve.competingHypotheses.length > 0
            ? ` Competing hypotheses: ${params.blindSolve.competingHypotheses.join('; ')}`
            : ''
        }`,
        suggestedFix: 'Strengthen discriminating evidence to rule out competing hypotheses cleanly.',
        source: 'blind_solve',
      });
    }
  }

  if (params.technicalReview) {
    allIssues.push(...params.technicalReview.issues);

    if (!params.technicalReview.blindSolveAligned) {
      const hasExistingAlignmentIssue = allIssues.some(
        (i) =>
          (i.severity === 'critical' || i.severity === 'major') &&
          (i.criterion === 'answer_correctness' || i.criterion === 'challenge_solvability')
      );
      if (!hasExistingAlignmentIssue) {
        allIssues.push({
          id: 'gate-review-misaligned',
          severity: 'critical',
          criterion: 'answer_correctness',
          targetSection: 'expectedAnswer',
          description:
            'Independent blind solver reached a materially different conclusion than the intended expectedAnswer.',
          suggestedFix:
            'Reconcile the evidence, objective, and expectedAnswer so an experienced engineer derives the intended root cause and fix reliably.',
          source: 'technical_review',
        });
      }
    }

    if (params.technicalReview.confidenceLevel === 'low') {
      allIssues.push({
        id: 'gate-review-low-confidence',
        severity: 'major',
        criterion: 'technical_accuracy',
        targetSection: 'evidence',
        description:
          'Technical reviewer could not establish technical accuracy with sufficient confidence.',
        suggestedFix: 'Replace uncertain or ambiguous vendor syntax/claims with well-verified, standard configurations and telemetry.',
        source: 'technical_review',
      });
    }

    for (const cScore of params.technicalReview.criteriaScores) {
      if (cScore.status === 'fail') {
        const alreadyRecorded = allIssues.some(
          (i) => i.criterion === cScore.criterion && (i.severity === 'critical' || i.severity === 'major')
        );
        if (!alreadyRecorded) {
          allIssues.push({
            id: `gate-criterion-fail-${cScore.criterion}`,
            severity: 'critical',
            criterion: cScore.criterion,
            targetSection: cScore.criterion === 'remediation_effectiveness' ? 'remediation' : 'evidence',
            description: `Quality criterion "${cScore.criterion}" failed: ${cScore.rationale}`,
            suggestedFix: `Resolve the failure in "${cScore.criterion}".`,
            source: 'technical_review',
          });
        }
      }
    }

    // Honor explicit reviewer rejection even if it omitted structured issue severity
    if (!params.technicalReview.approved) {
      const hasBlocking = allIssues.some((i) => i.severity === 'critical' || i.severity === 'major');
      if (!hasBlocking) {
        allIssues.push({
          id: 'gate-review-rejected',
          severity: 'major',
          criterion: 'technical_accuracy',
          targetSection: 'evidence',
          description: 'Independent technical review rejected the scenario pending revision.',
          suggestedFix: 'Resolve all technical accuracy and consistency findings raised during review.',
          source: 'technical_review',
        });
      }
    }
  }

  // Deduplicate similar descriptions
  const seenDesc = new Set<string>();
  const deduped: QualityIssue[] = [];
  for (const issue of allIssues) {
    const key = `${issue.severity}:${issue.criterion}:${issue.description.toLowerCase().slice(0, 120)}`;
    if (!seenDesc.has(key)) {
      seenDesc.add(key);
      deduped.push(issue);
    }
  }

  const blockingIssues = deduped.filter((i) => i.severity === 'critical' || i.severity === 'major');
  const minorIssues = deduped.filter((i) => i.severity === 'minor');
  const criticalCount = blockingIssues.filter((i) => i.severity === 'critical').length;
  const majorCount = blockingIssues.filter((i) => i.severity === 'major').length;
  const minorCount = minorIssues.length;

  const needsFullRedesign =
    blockingIssues.some((i) => i.targetSection === 'canonical' && i.severity === 'critical') ||
    criticalCount >= 4;

  const passed = blockingIssues.length === 0;
  const summary = passed
    ? `Quality gate passed (${minorCount} minor note${minorCount === 1 ? '' : 's'}).`
    : `Quality gate blocked: ${criticalCount} critical, ${majorCount} major, ${minorCount} minor issue(s).`;

  return {
    passed,
    criticalCount,
    majorCount,
    minorCount,
    blockingIssues,
    minorIssues,
    needsFullRedesign,
    summary,
  };
}

export function normalizeReviewIssues(rawIssues: unknown): QualityIssue[] {
  if (!Array.isArray(rawIssues)) return [];
  const normalized: QualityIssue[] = [];
  for (let i = 0; i < rawIssues.length && normalized.length < 12; i++) {
    const item = rawIssues[i];
    if (typeof item === 'string' && item.trim()) {
      normalized.push({
        id: `rev-str-${i + 1}`,
        severity: 'major',
        criterion: 'technical_accuracy',
        targetSection: 'evidence',
        description: item.trim().slice(0, 400),
        suggestedFix: item.trim().slice(0, 300),
        source: 'technical_review',
      });
      continue;
    }
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const description = typeof rec.description === 'string' ? rec.description.trim().slice(0, 450) : '';
    if (!description) continue;
    const rawSev = typeof rec.severity === 'string' ? rec.severity.trim().toLowerCase() : 'major';
    const severity: QualityIssueSeverity = VALID_SEVERITIES_SET.has(rawSev)
      ? (rawSev as QualityIssueSeverity)
      : 'major';
    const rawCrit = typeof rec.criterion === 'string' ? rec.criterion.trim().toLowerCase() : 'technical_accuracy';
    const criterion: QualityGateCriterion = VALID_CRITERIA_SET.has(rawCrit)
      ? (rawCrit as QualityGateCriterion)
      : 'technical_accuracy';
    const rawTarget = typeof rec.targetSection === 'string' ? rec.targetSection.trim() : 'evidence';
    const targetSection: QualityIssueTargetSection = VALID_TARGETS_SET.has(rawTarget)
      ? (rawTarget as QualityIssueTargetSection)
      : 'evidence';
    const evidenceId =
      typeof rec.evidenceId === 'string' && rec.evidenceId.trim()
        ? rec.evidenceId.trim().slice(0, 32)
        : undefined;
    const suggestedFix =
      typeof rec.suggestedFix === 'string' && rec.suggestedFix.trim()
        ? rec.suggestedFix.trim().slice(0, 400)
        : `Resolve ${criterion} issue in ${targetSection}.`;

    normalized.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 32) : `rev-${i + 1}`,
      severity,
      criterion,
      targetSection,
      ...(evidenceId ? { evidenceId } : {}),
      description,
      suggestedFix,
      source: 'technical_review',
    });
  }
  return normalized;
}

export function normalizeCriteriaScores(rawScores: unknown): CriterionEvaluation[] {
  if (!Array.isArray(rawScores)) return [];
  const results: CriterionEvaluation[] = [];
  const seen = new Set<string>();
  for (const item of rawScores) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawCrit = typeof rec.criterion === 'string' ? rec.criterion.trim().toLowerCase() : '';
    if (!VALID_CRITERIA_SET.has(rawCrit) || seen.has(rawCrit)) continue;
    seen.add(rawCrit);
    const rawStatus = typeof rec.status === 'string' ? rec.status.trim().toLowerCase() : 'pass';
    const status: CriterionEvaluation['status'] =
      rawStatus === 'fail' || rawStatus === 'needs_revision' ? rawStatus : 'pass';
    const rationale = typeof rec.rationale === 'string' ? rec.rationale.trim().slice(0, 260) : '';
    results.push({
      criterion: rawCrit as QualityGateCriterion,
      status,
      rationale: rationale || 'Evaluated by independent technical reviewer.',
    });
  }
  return results;
}

/**
 * Merges a targeted correction patch into an existing scenario candidate without
 * regenerating unaffected evidence artifacts.
 */
export function mergeTargetedCorrectionPatch<
  T extends {
    briefing: string;
    objective: string;
    evidence: DynamicEvidenceItem[];
    topology?: NetworkTopologyData | null;
    hints: [string, string, string];
    expectedAnswer: string;
    acceptableAlternativeAnswers?: string[];
    evaluationCriteria: string[];
    rubric?: ScenarioRubricCategory[];
    explanation: string;
    stepByStepExplanation?: string[];
    keyEvidenceSupportingSolution?: string[];
    defensiveRecommendations?: string[];
  },
>(candidate: T, patch: TargetedCorrectionPatch, maxArtifacts: number): T {
  const updatedEvidence = candidate.evidence.map((ev) => ({ ...ev }));
  if (Array.isArray(patch.evidencePatches) && patch.evidencePatches.length > 0) {
    for (const evPatch of patch.evidencePatches) {
      if (!evPatch.id || !evPatch.content.trim()) continue;
      const existingIdx = updatedEvidence.findIndex((e) => e.id === evPatch.id);
      if (existingIdx >= 0) {
        updatedEvidence[existingIdx] = {
          ...updatedEvidence[existingIdx],
          ...(evPatch.label ? { label: evPatch.label } : {}),
          ...(evPatch.category ? { category: evPatch.category } : {}),
          content: evPatch.content,
          ...(evPatch.formatHint ? { formatHint: evPatch.formatHint } : {}),
          ...(evPatch.sourceDevice ? { sourceDevice: evPatch.sourceDevice } : {}),
          ...(evPatch.timezone ? { timezone: evPatch.timezone } : {}),
        };
      } else if (updatedEvidence.length < maxArtifacts) {
        updatedEvidence.push({
          id: evPatch.id,
          label: evPatch.label || `Supporting Artifact ${evPatch.id}`,
          category: evPatch.category || 'Telemetry',
          content: evPatch.content,
          ...(evPatch.formatHint ? { formatHint: evPatch.formatHint } : {}),
          ...(evPatch.sourceDevice ? { sourceDevice: evPatch.sourceDevice } : {}),
          ...(evPatch.timezone ? { timezone: evPatch.timezone } : {}),
        });
      }
    }
  }

  return {
    ...candidate,
    ...(patch.briefing ? { briefing: patch.briefing } : {}),
    ...(patch.objective ? { objective: patch.objective } : {}),
    evidence: updatedEvidence,
    ...(patch.topology !== undefined ? { topology: patch.topology } : {}),
    ...(patch.hints ? { hints: patch.hints } : {}),
    ...(patch.expectedAnswer ? { expectedAnswer: patch.expectedAnswer } : {}),
    ...(patch.acceptableAlternativeAnswers && patch.acceptableAlternativeAnswers.length > 0
      ? { acceptableAlternativeAnswers: patch.acceptableAlternativeAnswers }
      : {}),
    ...(patch.evaluationCriteria && patch.evaluationCriteria.length >= 2
      ? { evaluationCriteria: patch.evaluationCriteria }
      : {}),
    ...(patch.rubric && patch.rubric.length >= 2 ? { rubric: patch.rubric } : {}),
    ...(patch.explanation ? { explanation: patch.explanation } : {}),
    ...(patch.stepByStepExplanation && patch.stepByStepExplanation.length > 0
      ? { stepByStepExplanation: patch.stepByStepExplanation }
      : {}),
    ...(patch.keyEvidenceSupportingSolution && patch.keyEvidenceSupportingSolution.length > 0
      ? { keyEvidenceSupportingSolution: patch.keyEvidenceSupportingSolution }
      : {}),
    ...(patch.defensiveRecommendations && patch.defensiveRecommendations.length > 0
      ? { defensiveRecommendations: patch.defensiveRecommendations }
      : {}),
  };
}

// ============================================================================
// Stage Schemas & Prompt Builders
// ============================================================================

export function buildCanonicalDesignSchema(_difficulty?: ChallengeDifficulty) {
  return {
    type: Type.OBJECT,
    properties: {
      incidentId: { type: Type.STRING },
      domain: { type: Type.STRING },
      severity: { type: Type.STRING, enum: ['Low', 'Medium', 'High', 'Critical'] },
      title: { type: Type.STRING },
      technicalEnvironment: {
        type: Type.OBJECT,
        properties: {
          organizationType: { type: Type.STRING },
          vendorPlatforms: { type: Type.ARRAY, items: { type: Type.STRING } },
          architectureSummary: { type: Type.STRING },
          networkSegments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                cidr: { type: Type.STRING },
                zone: { type: Type.STRING },
                purpose: { type: Type.STRING },
              },
              required: ['name', 'cidr', 'zone', 'purpose'],
            },
          },
        },
        required: ['organizationType', 'vendorPlatforms', 'architectureSummary', 'networkSegments'],
      },
      intendedSecurityRequirements: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      actualDeviceState: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            deviceName: { type: Type.STRING },
            platform: { type: Type.STRING },
            role: { type: Type.STRING },
            interfacesOrEndpoints: { type: Type.ARRAY, items: { type: Type.STRING } },
            actualConfigurationState: { type: Type.STRING },
            deviationFromPolicy: { type: Type.STRING },
          },
          required: [
            'deviceName',
            'platform',
            'role',
            'interfacesOrEndpoints',
            'actualConfigurationState',
            'deviationFromPolicy',
          ],
        },
      },
      incidentTimeline: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            timestamp: { type: Type.STRING },
            actorOrDevice: { type: Type.STRING },
            event: { type: Type.STRING },
            evidenceId: { type: Type.STRING },
          },
          required: ['timestamp', 'actorOrDevice', 'event'],
        },
      },
      rootCause: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          mechanism: { type: Type.STRING },
          primaryDeviceOrComponent: { type: Type.STRING },
          exploitedOrBrokenControl: { type: Type.STRING },
        },
        required: ['summary', 'mechanism', 'primaryDeviceOrComponent', 'exploitedOrBrokenControl'],
      },
      evidenceRelationships: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            evidenceId: { type: Type.STRING },
            artifactType: { type: Type.STRING },
            sourceDevice: { type: Type.STRING },
            provesWhat: { type: Type.STRING },
            correlatesWithIds: { type: Type.ARRAY, items: { type: Type.STRING } },
            isDistractor: { type: Type.BOOLEAN },
            distractorJustification: { type: Type.STRING },
          },
          required: ['evidenceId', 'artifactType', 'sourceDevice', 'provesWhat', 'correlatesWithIds'],
        },
      },
      expectedAnswers: {
        type: Type.OBJECT,
        properties: {
          primaryAnswer: { type: Type.STRING },
          requiredFindings: { type: Type.ARRAY, items: { type: Type.STRING } },
          acceptableAlternativeAnswers: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['primaryAnswer', 'requiredFindings', 'acceptableAlternativeAnswers'],
      },
      remediationSteps: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            stepOrder: { type: Type.INTEGER },
            targetDeviceOrControl: { type: Type.STRING },
            action: { type: Type.STRING },
            vendorCommandsOrControls: { type: Type.ARRAY, items: { type: Type.STRING } },
            operationalImpactNote: { type: Type.STRING },
          },
          required: [
            'stepOrder',
            'targetDeviceOrControl',
            'action',
            'vendorCommandsOrControls',
            'operationalImpactNote',
          ],
        },
      },
      expectedPostRemediationBehavior: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
    },
    required: [
      'incidentId',
      'domain',
      'severity',
      'title',
      'technicalEnvironment',
      'intendedSecurityRequirements',
      'actualDeviceState',
      'incidentTimeline',
      'rootCause',
      'evidenceRelationships',
      'expectedAnswers',
      'remediationSteps',
      'expectedPostRemediationBehavior',
    ],
  };
}

export const BLIND_SOLVE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    derivedRootCause: { type: Type.STRING },
    supportingEvidenceCitations: { type: Type.ARRAY, items: { type: Type.STRING } },
    proposedRemediation: { type: Type.STRING },
    competingHypotheses: { type: Type.ARRAY, items: { type: Type.STRING } },
    missingInformationGaps: { type: Type.ARRAY, items: { type: Type.STRING } },
    solvableFromEvidenceAlone: { type: Type.BOOLEAN },
    confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
  },
  required: [
    'derivedRootCause',
    'supportingEvidenceCitations',
    'proposedRemediation',
    'competingHypotheses',
    'missingInformationGaps',
    'solvableFromEvidenceAlone',
    'confidence',
  ],
};

export const TECHNICAL_REVIEW_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    approved: { type: Type.BOOLEAN },
    blindSolveAligned: { type: Type.BOOLEAN },
    confidenceLevel: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
    discoveredValidAlternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
    criteriaScores: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          criterion: { type: Type.STRING },
          status: { type: Type.STRING, enum: ['pass', 'needs_revision', 'fail'] },
          rationale: { type: Type.STRING },
        },
        required: ['criterion', 'status', 'rationale'],
      },
    },
    issues: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          severity: { type: Type.STRING, enum: ['critical', 'major', 'minor'] },
          criterion: { type: Type.STRING },
          targetSection: { type: Type.STRING },
          evidenceId: { type: Type.STRING },
          description: { type: Type.STRING },
          suggestedFix: { type: Type.STRING },
        },
        required: ['severity', 'criterion', 'targetSection', 'description', 'suggestedFix'],
      },
    },
  },
  required: ['approved', 'blindSolveAligned', 'confidenceLevel', 'criteriaScores', 'issues'],
};

export const TARGETED_CORRECTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    briefing: { type: Type.STRING },
    objective: { type: Type.STRING },
    evidencePatches: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          label: { type: Type.STRING },
          category: { type: Type.STRING },
          content: { type: Type.STRING },
          formatHint: { type: Type.STRING },
          sourceDevice: { type: Type.STRING },
          timezone: { type: Type.STRING },
        },
        required: ['id', 'content'],
      },
    },
    hints: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    expectedAnswer: { type: Type.STRING },
    acceptableAlternativeAnswers: { type: Type.ARRAY, items: { type: Type.STRING } },
    evaluationCriteria: { type: Type.ARRAY, items: { type: Type.STRING } },
    rubric: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          category: { type: Type.STRING },
          weight: { type: Type.INTEGER },
          criteria: { type: Type.STRING },
          evidenceRefs: { type: Type.ARRAY, items: { type: Type.STRING } },
          acceptedAlternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['category', 'weight', 'criteria', 'evidenceRefs'],
      },
    },
    explanation: { type: Type.STRING },
    stepByStepExplanation: { type: Type.ARRAY, items: { type: Type.STRING } },
    keyEvidenceSupportingSolution: { type: Type.ARRAY, items: { type: Type.STRING } },
    defensiveRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
};

export function buildStage1DesignPrompt(params: {
  difficulty: ChallengeDifficulty;
  incidentId: string;
  scenarioSeed: string;
  domainDirective: string;
  avoidTitlesClause: string;
  priorDesignFeedback?: string[];
}): string {
  const spec = DIFFICULTY_STANDARDS[params.difficulty] ?? DIFFICULTY_STANDARDS.Medium;
  return [
    `STAGE 1 — CANONICAL SCENARIO DESIGN (Internal Source of Truth).`,
    `Design a brand-new, technically rigorous fictional cybersecurity incident blueprint.`,
    `Seed: ${params.scenarioSeed} | Incident ID: ${params.incidentId} | Difficulty: ${params.difficulty}.`,
    params.domainDirective,
    params.avoidTitlesClause,
    params.priorDesignFeedback && params.priorDesignFeedback.length > 0
      ? `FIXES REQUIRED FROM PREVIOUS REJECTED DESIGN:\n- ${params.priorDesignFeedback.join('\n- ')}`
      : '',
    `Architectural Standards (${params.difficulty}):`,
    `- Plan EXACTLY ${spec.minArtifacts} to ${spec.maxArtifactsPrompt} (max ${spec.maxArtifacts}) evidence artifacts with stable IDs (ev-1, ev-2, ...) in evidenceRelationships.`,
    `- Reasoning depth: ${spec.reasoningGuidance}`,
    `- Distractors: ${spec.distractorGuidance} (every distractor MUST have a logical distractorJustification).`,
    `- Operational realism: ${spec.operationalGuidance}`,
    `Mandatory Technical Integrity Rules:`,
    `- Specify exact vendor platforms and software versions (e.g., Cisco IOS-XE 17.9, Cisco ASA 9.18, Juniper Junos 22.4, Linux nftables / Ubuntu 24.04, Palo Alto PAN-OS 11.1, Kubernetes 1.30, AWS IAM/VPC).`,
    `- Use ONLY RFC 5737 documentation public IPs (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24), RFC 1918 private IPs (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16), RFC 6598 (100.64.0.0/10), or link-local 169.254.0.0/16, and fictional domains (.internal, .corp, .example).`,
    `- Every incidentTimeline timestamp MUST be valid ISO-8601 UTC in strict chronological order.`,
    `- Actual device state MUST unambiguously produce the observed incident symptoms and violate intendedSecurityRequirements.`,
    `- Remediation steps MUST use valid, version-appropriate vendor commands/controls that fix the true root cause without causing unnecessary outages.`,
    `- List valid acceptableAlternativeAnswers (equivalent vendor controls or valid alternative remediations).`,
    `- Keep topology node labels strictly neutral (never label nodes "Compromised", "Attacker", or "Malicious").`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildStage2ContentPrompt(params: {
  canonical: CanonicalScenario;
  difficulty: ChallengeDifficulty;
  correctiveFeedback?: string[];
}): string {
  const spec = DIFFICULTY_STANDARDS[params.difficulty] ?? DIFFICULTY_STANDARDS.Medium;
  return [
    `STAGE 2 — CHALLENGE CONTENT GENERATION FROM CANONICAL SCENARIO.`,
    `Generate the complete player-facing artifacts, investigation prompt, progressive hints, and private grading solution STRICTLY from the Canonical Scenario below.`,
    `DO NOT contradict ANY IP address, CIDR, hostname, interface, VLAN, ASN, vendor command, timestamp, security zone, root cause, or remediation defined in the Canonical Scenario.`,
    `CANONICAL SCENARIO (AUTHORITATIVE SOURCE OF TRUTH):`,
    JSON.stringify(params.canonical),
    params.correctiveFeedback && params.correctiveFeedback.length > 0
      ? `CRITICAL ISSUES TO FIX:\n- ${params.correctiveFeedback.join('\n- ')}`
      : '',
    `Strict Generation Rules:`,
    `- Emit EVERY planned evidenceId from evidenceRelationships (${params.canonical.evidenceRelationships.map((r) => r.evidenceId).join(', ')}) with realistic, pure, multiline technical content (at least 4 distinct lines per artifact separated by standard JSON \\n line breaks — one log event, config line, or table row per line; NEVER flatten multiple log entries or config commands onto a single line, and NEVER include prose commentary inside raw logs/configs/JSON).`,
    `- Match exact vendor CLI syntax for the canonical platform (e.g., Cisco IOS extended ACLs use wildcard masks; Cisco ASA ACLs use subnet masks; JSON/YAML must parse cleanly).`,
    `- Every major symptom mentioned in the briefing MUST be corroborated by concrete evidence artifacts.`,
    `- Write a clear, unambiguous objective that asks the analyst to investigate WITHOUT revealing the root cause or answer.`,
    `- Write 3 progressive hints: Hint 1 = subtle direction (no root cause/fix leak), Hint 2 = cross-artifact correlation clue, Hint 3 = specific technical nudge without dumping expectedAnswer.`,
    `- Populate expectedAnswer, acceptableAlternativeAnswers, evaluationCriteria (3-5), structured rubric (2-6 categories totaling EXACTLY 100% weight with valid evidenceRefs and acceptedAlternatives), explanation, stepByStepExplanation, keyEvidenceSupportingSolution, cybersecurityConcepts, and defensiveRecommendations.`,
    `- Keep topology neutral and linked to valid evidenceIds. (${spec.minArtifacts}-${spec.maxArtifacts} evidence artifacts total.)`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildStage3ABlindSolvePrompt(params: {
  difficulty: ChallengeDifficulty;
  title: string;
  domain: string;
  environment?: string;
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  topology?: NetworkTopologyData | null;
}): string {
  return [
    `STAGE 3A — INDEPENDENT BLIND TECHNICAL SOLVE.`,
    `Act as an experienced principal network security engineer solving this incident COLD using ONLY the player-visible information below.`,
    `Do NOT invent facts not present in the artifacts. If critical information is missing or multiple competing root causes remain equally plausible, explicitly report them.`,
    `Difficulty: ${params.difficulty} | Domain: ${params.domain}${params.environment ? ` | Environment: ${params.environment}` : ''}`,
    `Title: ${params.title}`,
    `Incident Briefing:\n${params.briefing}`,
    `Investigation Objective / Questions:\n${params.objective}`,
    params.topology
      ? `Network Topology:\n${JSON.stringify(params.topology)}`
      : 'Network Topology: None provided.',
    `Player-Visible Evidence Artifacts:\n${params.evidence
      .map(
        (e) =>
          `[${e.id}] ${e.label} (${e.category}${e.sourceDevice ? `, device=${e.sourceDevice}` : ''}):\n${e.content}`
      )
      .join('\n\n')}`,
    `Task:`,
    `1. Independently derive the exact root cause strictly from these artifacts.`,
    `2. Cite the exact evidence IDs and lines proving your conclusion.`,
    `3. Propose safe, technically valid remediation commands/controls.`,
    `4. Identify any competing hypotheses, alternative interpretations, or missing evidence gaps that would make the challenge ambiguous or unsolvable.`,
    `5. Set solvableFromEvidenceAlone=true ONLY if an experienced engineer can reach a defensible conclusion without undisclosed assumptions.`,
  ].join('\n');
}

export function buildStage3BTechnicalReviewPrompt(params: {
  difficulty: ChallengeDifficulty;
  canonical?: CanonicalScenario | null;
  candidate: {
    title: string;
    domain: string;
    environment?: string;
    briefing: string;
    objective: string;
    evidence: DynamicEvidenceItem[];
    topology?: NetworkTopologyData | null;
    hints: [string, string, string];
    expectedAnswer: string;
    acceptableAlternativeAnswers?: string[];
    evaluationCriteria: string[];
    rubric?: ScenarioRubricCategory[];
    explanation: string;
    defensiveRecommendations?: string[];
  };
  blindSolve: BlindSolveResult;
}): string {
  return [
    `STAGE 3B — INDEPENDENT TECHNICAL ACCURACY, CROSS-EVIDENCE CONSISTENCY & QUALITY GATE AUDIT.`,
    `Act as a skeptical principal network security engineer and CCIE/CISSP-level technical auditor reviewing this entire challenge holistically.`,
    `Difficulty: ${params.difficulty} | Domain: ${params.candidate.domain}${params.candidate.environment ? ` | Environment: ${params.candidate.environment}` : ''}`,
    params.canonical
      ? `CANONICAL SCENARIO (Source of Truth):\n${JSON.stringify(params.canonical)}`
      : '',
    `BLIND ENGINEER'S INDEPENDENT SOLVE (computed without seeing expectedAnswer or canonical scenario):\n${JSON.stringify({
      derivedRootCause: params.blindSolve.derivedRootCause,
      supportingEvidenceCitations: params.blindSolve.supportingEvidenceCitations,
      proposedRemediation: params.blindSolve.proposedRemediation,
      competingHypotheses: params.blindSolve.competingHypotheses,
      missingInformationGaps: params.blindSolve.missingInformationGaps,
      solvableFromEvidenceAlone: params.blindSolve.solvableFromEvidenceAlone,
      confidence: params.blindSolve.confidence,
    })}`,
    `GENERATED CHALLENGE UNDER AUDIT:`,
    `Title: ${params.candidate.title}`,
    `Briefing: ${params.candidate.briefing}`,
    `Objective: ${params.candidate.objective}`,
    `Evidence Artifacts:\n${params.candidate.evidence
      .map((e) => `[${e.id}] ${e.label} (${e.category}):\n${e.content}`)
      .join('\n\n')}`,
    params.candidate.topology ? `Topology: ${JSON.stringify(params.candidate.topology)}` : 'Topology: None',
    `Hints:\n1. ${params.candidate.hints[0]}\n2. ${params.candidate.hints[1]}\n3. ${params.candidate.hints[2]}`,
    `Expected Answer: ${params.candidate.expectedAnswer}`,
    params.candidate.acceptableAlternativeAnswers?.length
      ? `Acceptable Alternatives: ${params.candidate.acceptableAlternativeAnswers.join(' | ')}`
      : '',
    `Evaluation Criteria: ${params.candidate.evaluationCriteria.join(' | ')}`,
    params.candidate.rubric ? `Rubric: ${JSON.stringify(params.candidate.rubric)}` : '',
    `Explanation: ${params.candidate.explanation}`,
    params.candidate.defensiveRecommendations?.length
      ? `Remediation / Defensive Recommendations: ${params.candidate.defensiveRecommendations.join(' | ')}`
      : '',
    `AUDIT CHECKLIST — Evaluate ALL 9 Mandatory Criteria:`,
    `1. technical_accuracy: Vendor/OS/version command syntax (IOS vs ASA wildcard/subnet masks, Junos, Linux, Cloud/K8s), protocols, ports, IPs, routing, ACLs, AAA/IAM, device behavior matching config, no fabricated commands or uncertain facts.`,
    `2. evidence_consistency: Collective cross-artifact consistency of IPs, hostnames, interfaces, timestamps, protocols, zones; logs match device configs; briefing symptoms corroborated; distractors logically justified; zero contradiction with canonical scenario.`,
    `3. logical_reasoning: Root cause genuinely explains symptoms; causal chain has no logical leaps.`,
    `4. question_clarity: Objective is clear, unambiguous, does NOT reveal its own answer; hints guide progressively without premature spoilers.`,
    `5. answer_correctness: Expected answer, rubric, and explanation are complete, accurate, and aligned with the blind solve; record any valid alternative solutions in discoveredValidAlternatives.`,
    `6. challenge_solvability: Derivable strictly from provided evidence without undisclosed assumptions or unresolved competing hypotheses.`,
    `7. operational_realism: Authentic SOC/network engineering telemetry and realistic environment.`,
    `8. difficulty_alignment: Complexity and artifact depth match ${params.difficulty}.`,
    `9. remediation_effectiveness: Remediation commands/controls are valid, operationally safe (no reckless outages), and actually fix the root cause.`,
    `Classify EVERY issue accurately as "critical" (incorrect technical fact, unsolvable, contradictory evidence, broken vendor syntax, invalid/harmful remediation, wrong answer), "major" (ambiguity, missing corroboration, self-revealing prompt/hint, difficulty mismatch), or "minor" (cosmetic polish).`,
    `Set approved=true ONLY if there are ZERO critical or major issues and confidenceLevel is "high" or "medium".`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildStage4TargetedCorrectionPrompt(params: {
  difficulty: ChallengeDifficulty;
  canonical?: CanonicalScenario | null;
  candidate: {
    title: string;
    domain: string;
    briefing: string;
    objective: string;
    evidence: DynamicEvidenceItem[];
    hints: [string, string, string];
    expectedAnswer: string;
    acceptableAlternativeAnswers?: string[];
    evaluationCriteria: string[];
    rubric?: ScenarioRubricCategory[];
    explanation: string;
    stepByStepExplanation?: string[];
    keyEvidenceSupportingSolution?: string[];
    defensiveRecommendations?: string[];
  };
  blockingIssues: QualityIssue[];
  discoveredValidAlternatives?: string[];
}): string {
  return [
    `STAGE 4 — TARGETED CORRECTION (Surgical Patch Only).`,
    `Fix EVERY critical and major quality issue below while preserving unaffected evidence artifacts and maintaining 100% alignment with the Canonical Scenario.`,
    `Only include fields in your JSON response that need to be updated (e.g., if only ev-2 and expectedAnswer have issues, patch ev-2 in evidencePatches and expectedAnswer; do not rewrite sound artifacts unnecessarily).`,
    params.canonical ? `CANONICAL SCENARIO:\n${JSON.stringify(params.canonical)}` : '',
    `CURRENT CHALLENGE:`,
    `Title: ${params.candidate.title} | Difficulty: ${params.difficulty} | Domain: ${params.candidate.domain}`,
    `Briefing: ${params.candidate.briefing}`,
    `Objective: ${params.candidate.objective}`,
    `Evidence:\n${params.candidate.evidence.map((e) => `[${e.id}] ${e.label} (${e.category}):\n${e.content}`).join('\n\n')}`,
    `Hints: ${JSON.stringify(params.candidate.hints)}`,
    `Expected Answer: ${params.candidate.expectedAnswer}`,
    `Evaluation Criteria: ${JSON.stringify(params.candidate.evaluationCriteria)}`,
    params.candidate.rubric ? `Rubric: ${JSON.stringify(params.candidate.rubric)}` : '',
    `Explanation: ${params.candidate.explanation}`,
    params.candidate.defensiveRecommendations
      ? `Defensive Recommendations: ${JSON.stringify(params.candidate.defensiveRecommendations)}`
      : '',
    `BLOCKING ISSUES THAT MUST BE COMPLETELY RESOLVED:`,
    ...params.blockingIssues.map(
      (issue, idx) =>
        `${idx + 1}. [${issue.severity.toUpperCase()} | ${issue.criterion} | target=${issue.targetSection}${
          issue.evidenceId ? ` (${issue.evidenceId})` : ''
        }]: ${issue.description} -> FIX: ${issue.suggestedFix}`
    ),
    params.discoveredValidAlternatives && params.discoveredValidAlternatives.length > 0
      ? `VALID ALTERNATIVE ANSWERS TO INCORPORATE INTO acceptableAlternativeAnswers / rubric:\n- ${params.discoveredValidAlternatives.join('\n- ')}`
      : '',
    `Remember: if you update rubric, weights must be positive integers summing to EXACTLY 100 with valid evidenceRefs. Format evidencePatches[*].content as multiline text (at least 4 lines separated by standard JSON \\n line breaks, one log/config entry per line). Never delete an IP address, CIDR, or indicator from the briefing or topology if expectedAnswer, rubric, or the Canonical Scenario depends on it — add or align corroborating evidence instead.`,
  ]
    .filter(Boolean)
    .join('\n');
}
