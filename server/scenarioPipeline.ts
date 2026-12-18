import crypto from 'crypto';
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
import {
  validateEvidenceGrounding,
  type EvidenceGroundingIssue,
} from './evidenceGroundingValidator';
import {
  DYNAMIC_SELECTION_TASK_COUNTS,
  validateDynamicSelectionTasks,
  type DynamicFieldGradingRule,
  type DynamicInvestigationField,
} from './dynamicGrader';
import {
  validateChallengeConsistency,
  type ChallengeConsistencyIssue,
} from './challengeConsistencyValidator';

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
  | 'explanation'
  | 'solutionAnalysis';

export interface SupportingEvidenceFinding {
  evidenceId?: string;
  artifactLabel: string;
  finding: string;
  supportsConclusion: string;
}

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

export interface ScenarioQualityRubricScore {
  technicalAccuracy: number; // max 25
  evidenceConsistency: number; // max 20
  solvability: number; // max 20
  realism: number; // max 10
  gradingFairness: number; // max 15
  educationalValue: number; // max 10
  totalScore: number; // max 100
  approvalThreshold: number; // 95
  autoRejected: boolean;
  autoRejectReasons: string[];
}

export interface QualityGateVerdict {
  passed: boolean;
  criticalCount: number;
  majorCount: number;
  minorCount: number;
  blockingIssues: QualityIssue[];
  minorIssues: QualityIssue[];
  needsFullRedesign: boolean;
  qualityScore: ScenarioQualityRubricScore;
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
  defensiveRecommendations?: string[];
  investigationFields?: DynamicInvestigationField[];
  gradingRules?: DynamicFieldGradingRule[];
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
  'solutionAnalysis',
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

function tryParseJsonWithTrailingCommaCleanup(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    const cleaned = raw.replace(/,\s*([}\]])/g, '$1');
    if (cleaned !== raw) {
      try {
        return { ok: true, value: JSON.parse(cleaned) };
      } catch {
        return { ok: false };
      }
    }
    return { ok: false };
  }
}

function extractConcatenatedTopLevelJsonObjects(raw: string): unknown[] | null {
  const results: unknown[] = [];
  let i = 0;
  const n = raw.length;

  const skipSeparators = () => {
    while (i < n) {
      const ch = raw[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === ',' || ch === ';') {
        i += 1;
      } else {
        break;
      }
    }
  };

  skipSeparators();
  while (i < n) {
    const open = raw[i];
    if (open !== '{' && open !== '[') {
      return null;
    }
    const close = open === '{' ? '}' : ']';
    const start = i;
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (; i < n; i += 1) {
      const ch = raw[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === open) {
        depth += 1;
      } else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          i += 1;
          break;
        }
      }
    }

    if (depth !== 0) {
      return null;
    }

    const slice = raw.slice(start, i);
    const parsed = tryParseJsonWithTrailingCommaCleanup(slice);
    if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) {
      return null;
    }
    results.push(parsed.value);
    skipSeparators();
  }

  return results.length > 0 ? results : null;
}

/**
 * Validates and normalizes JSON / NDJSON evidence artifacts (e.g., Kubernetes Audit Logs,
 * CloudTrail events, JSON API responses). Handles optional markdown code fences, harmless
 * trailing commas, strict single-line NDJSON, and multi-line concatenated JSON object streams,
 * while rejecting genuinely malformed JSON syntax.
 */
export function normalizeJsonEvidenceContent(content: string): {
  valid: boolean;
  normalizedContent: string;
  format: 'json' | 'ndjson' | 'invalid';
} {
  let trimmed = content.trim();
  if (!trimmed) {
    return { valid: false, normalizedContent: content, format: 'invalid' };
  }

  // Strip surrounding markdown code fence if present
  const fenceMatch = trimmed.match(/^```(?:json|jsonl|ndjson)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  if (fenceMatch) {
    trimmed = fenceMatch[1].trim();
  }

  // 1. Single JSON document (object or array)
  const single = tryParseJsonWithTrailingCommaCleanup(trimmed);
  if (single.ok && typeof single.value === 'object' && single.value !== null) {
    const needsRepair =
      trimmed !== content.trim() ||
      (() => {
        try {
          JSON.parse(trimmed);
          return false;
        } catch {
          return true;
        }
      })();
    return {
      valid: true,
      normalizedContent: needsRepair ? JSON.stringify(single.value, null, 2) : trimmed,
      format: 'json',
    };
  }

  // 2. Single-line NDJSON / JSONL (ignoring blank lines and optional # or // header comments)
  const nonEmptyLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const dataLines = nonEmptyLines.filter((l) => !l.startsWith('#') && !l.startsWith('//'));
  if (
    dataLines.length >= 2 &&
    dataLines.every((l) => (l.startsWith('{') && l.endsWith('}')) || (l.startsWith('[') && l.endsWith(']')))
  ) {
    const parsedLines: string[] = [];
    let allValid = true;
    for (const line of dataLines) {
      const res = tryParseJsonWithTrailingCommaCleanup(line);
      if (!res.ok || typeof res.value !== 'object' || res.value === null) {
        allValid = false;
        break;
      }
      parsedLines.push(JSON.stringify(res.value));
    }
    if (allValid && parsedLines.length >= 2) {
      return {
        valid: true,
        normalizedContent: parsedLines.join('\n'),
        format: 'ndjson',
      };
    }
  }

  // 3. Multi-line concatenated JSON objects (e.g., pretty-printed Kubernetes Audit Log stream)
  const strippedComments = nonEmptyLines
    .filter((l) => !l.startsWith('#') && !l.startsWith('//'))
    .join('\n');
  const concatenated = extractConcatenatedTopLevelJsonObjects(strippedComments);
  if (concatenated && concatenated.length > 0) {
    if (concatenated.length === 1) {
      return {
        valid: true,
        normalizedContent: JSON.stringify(concatenated[0], null, 2),
        format: 'json',
      };
    }
    return {
      valid: true,
      normalizedContent: concatenated.map((obj) => JSON.stringify(obj)).join('\n'),
      format: 'ndjson',
    };
  }

  return { valid: false, normalizedContent: content, format: 'invalid' };
}

/**
 * Stage 2/4 Deterministic Quality & Cross-Evidence Validator.
 * Runs comprehensive checks without spending AI API tokens, classifying every issue
 * with severity (critical / major / minor) and target section for targeted correction.
 */
export function runDeterministicQualityChecks(
  candidate: ScenarioQualityCandidate & {
    defensiveRecommendations?: string[];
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
    acceptableAlternativeAnswers?: string[];
    investigationFields?: DynamicInvestigationField[];
    gradingRules?: DynamicFieldGradingRule[];
  },
  canonical?: CanonicalScenario | null,
  options?: { requireSelectionTasks?: boolean }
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

    // 2b. Valid JSON/NDJSON check for JSON-typed artifacts (auto-normalizes fenced, trailing-comma, or pretty-printed multi-object JSON logs like Kubernetes Audit Logs)
    if (ev.formatHint === 'json' || /\bjson\b/i.test(ev.category)) {
      const normalizedJson = normalizeJsonEvidenceContent(content);
      if (normalizedJson.valid) {
        if (normalizedJson.normalizedContent !== ev.content) {
          ev.content = normalizedJson.normalizedContent;
        }
      } else {
        pushIssue(
          'critical',
          'technical_accuracy',
          'evidence',
          `Artifact ${ev.id} (${ev.label}) is labeled JSON but fails JSON.parse().`,
          `Emit strictly valid JSON or single-line NDJSON (one valid JSON object per line, no prose commentary) in ${ev.id} while preserving every IP address, CIDR, hostname, timestamp, and security indicator.`,
          ev.id
        );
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

    // 3b. Primary canonical device name must appear somewhere in player-visible evidence, briefing, or topology
    const primaryDevice = canonical.rootCause.primaryDeviceOrComponent.trim();
    const topologyLowerForDevice = JSON.stringify(
      baseline.sanitizedTopology ?? candidate.topology ?? {}
    ).toLowerCase();
    const hasDeviceToken = (token: string): boolean => {
      const low = token.trim().toLowerCase();
      if (low.length < 3) return true;
      return (
        combinedEvidenceLower.includes(low) ||
        candidate.briefing.toLowerCase().includes(low) ||
        topologyLowerForDevice.includes(low)
      );
    };
    const compoundParts = primaryDevice
      .replace(/[()]/g, ' ')
      .split(/\s*(?:,|\/|&|\+|\band\b)\s*/i)
      .map((p) => p.trim())
      .filter((p) => p.length >= 3);
    const primaryDevicePresent =
      hasDeviceToken(primaryDevice) ||
      (compoundParts.length > 1 && compoundParts.every((part) => hasDeviceToken(part)));

    if (primaryDevice.length >= 3 && !primaryDevicePresent) {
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
    ...(candidate.containmentSteps ?? []),
    ...(candidate.remediationSteps ?? []),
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

  // 7. Solution & Analysis semantic accuracy checks (0 extra AI calls)
  const semanticIssues = validateSolutionAnalysisSemantics({
    briefing: candidate.briefing,
    objective: candidate.objective,
    evidence: candidate.evidence,
    topology: baseline.sanitizedTopology ?? candidate.topology,
    expectedAnswer: candidate.expectedAnswer,
    incidentSummary: candidate.incidentSummary,
    rootCause: candidate.rootCause,
    supportingEvidence: candidate.supportingEvidence,
    stepByStepExplanation: candidate.stepByStepExplanation,
    containmentSteps: candidate.containmentSteps,
    remediationSteps: candidate.remediationSteps,
    recoverySteps: candidate.recoverySteps,
    verificationSteps: candidate.verificationSteps,
    keyTakeaways: candidate.keyTakeaways,
    keyEvidenceSupportingSolution: candidate.keyEvidenceSupportingSolution,
  });
  for (const sIssue of semanticIssues) {
    pushIssue(
      sIssue.severity,
      sIssue.criterion,
      sIssue.targetSection,
      sIssue.description,
      sIssue.suggestedFix,
      sIssue.evidenceId
    );
  }

  // 8. Comprehensive evidence-grounding validation (0 extra AI calls)
  const groundingReport = validateEvidenceGrounding({
    mode: 'dynamic',
    id: candidate.incidentId,
    title: candidate.title,
    domain: candidate.domain,
    briefing: candidate.briefing,
    objective: candidate.objective,
    topology: baseline.sanitizedTopology ?? candidate.topology,
    evidence: candidate.evidence,
    hints: candidate.hints,
    incidentSummary: candidate.incidentSummary,
    rootCause: candidate.rootCause,
    explanation: candidate.explanation,
    expectedAnswer: candidate.expectedAnswer,
    supportingEvidence: candidate.supportingEvidence,
    keyEvidenceSupportingSolution: candidate.keyEvidenceSupportingSolution,
    stepByStepExplanation: candidate.stepByStepExplanation,
    containmentSteps: candidate.containmentSteps,
    remediationSteps: candidate.remediationSteps,
    recoverySteps: candidate.recoverySteps,
    verificationSteps: candidate.verificationSteps,
    defensiveRecommendations: candidate.defensiveRecommendations,
    keyTakeaways: candidate.keyTakeaways,
    evaluationCriteria: candidate.evaluationCriteria,
    rubric: candidate.rubric,
  });

  const mapGroundingCriterion = (
    code: EvidenceGroundingIssue['code']
  ): { criterion: QualityGateCriterion; targetSection: QualityIssueTargetSection } => {
    switch (code) {
      case 'UNGROUNDED_IP_ADDRESS':
      case 'UNGROUNDED_DOMAIN_OR_HOSTNAME':
      case 'UNGROUNDED_CONFIG_SETTING':
      case 'FABRICATED_HISTORICAL_OR_EXTERNAL_SOURCE':
      case 'NONEXISTENT_EVIDENCE_ARTIFACT':
      case 'INVALID_LINE_REFERENCE':
      case 'TRACEABILITY_GAP':
        return { criterion: 'evidence_consistency', targetSection: 'solutionAnalysis' };
      case 'EVIDENCE_CONTRADICTION':
        return { criterion: 'technical_accuracy', targetSection: 'solutionAnalysis' };
      case 'HYPOTHETICAL_AS_CONFIRMED_FACT':
      case 'UNSUPPORTED_ROOT_CAUSE':
        return { criterion: 'logical_reasoning', targetSection: 'solutionAnalysis' };
      case 'RUBRIC_REQUIRES_UNAVAILABLE_EVIDENCE':
        return { criterion: 'challenge_solvability', targetSection: 'rubric' };
      case 'TITLE_OR_BRIEFING_ANSWER_LEAK':
        return { criterion: 'question_clarity', targetSection: 'briefing' };
      default:
        return { criterion: 'evidence_consistency', targetSection: 'solutionAnalysis' };
    }
  };

  for (const gIssue of groundingReport.issues) {
    const mapped = mapGroundingCriterion(gIssue.code);
    pushIssue(
      gIssue.severity,
      mapped.criterion,
      mapped.targetSection,
      `[${gIssue.code}] ${gIssue.description}`,
      gIssue.suggestedFix,
      gIssue.evidenceId
    );
  }

  // 9. Comprehensive cross-component & domain-specific technical consistency validation (0 extra AI calls)
  const consistencyReport = validateChallengeConsistency({
    mode: 'dynamic',
    id: candidate.incidentId,
    difficulty: candidate.difficulty,
    title: candidate.title,
    domain: candidate.domain,
    briefing: candidate.briefing,
    objective: candidate.objective,
    topology: baseline.sanitizedTopology ?? candidate.topology,
    evidence: candidate.evidence,
    hints: candidate.hints,
    canonical: canonical ?? null,
    incidentSummary: candidate.incidentSummary,
    rootCause: candidate.rootCause,
    explanation: candidate.explanation,
    expectedAnswer: candidate.expectedAnswer,
    supportingEvidence: candidate.supportingEvidence,
    keyEvidenceSupportingSolution: candidate.keyEvidenceSupportingSolution,
    stepByStepExplanation: candidate.stepByStepExplanation,
    containmentSteps: candidate.containmentSteps,
    remediationSteps: candidate.remediationSteps,
    recoverySteps: candidate.recoverySteps,
    verificationSteps: candidate.verificationSteps,
    defensiveRecommendations: candidate.defensiveRecommendations,
    keyTakeaways: candidate.keyTakeaways,
    evaluationCriteria: candidate.evaluationCriteria,
    rubric: candidate.rubric,
  });

  const mapConsistencyCriterion = (
    code: ChallengeConsistencyIssue['code']
  ): { criterion: QualityGateCriterion; targetSection: QualityIssueTargetSection } => {
    switch (code) {
      case 'TITLE_CONTRADICTS_EVIDENCE':
      case 'TITLE_LEAKS_SOLUTION':
        return { criterion: 'question_clarity', targetSection: 'briefing' };
      case 'SUBNET_CIDR_MISMATCH':
      case 'PROTOCOL_PORT_MISMATCH':
      case 'FIREWALL_ACL_LOG_CONFLICT':
      case 'AAA_FALLBACK_CONFLICT':
      case 'DNS_EMAIL_RECORD_CONFLICT':
      case 'CERTIFICATE_SOLUTION_CONFLICT':
      case 'ROUTING_SWITCHING_CONFLICT':
      case 'CLOUD_IAM_K8S_CONFLICT':
        return { criterion: 'technical_accuracy', targetSection: 'evidence' };
      case 'TOPOLOGY_CONFIG_CONFLICT':
        return { criterion: 'evidence_consistency', targetSection: 'topology' };
      case 'TIMELINE_CHRONOLOGY_CONFLICT':
        return { criterion: 'evidence_consistency', targetSection: 'evidence' };
      case 'RUBRIC_SOLUTION_CONTRADICTION':
        return { criterion: 'answer_correctness', targetSection: 'rubric' };
      case 'HINT_CONSISTENCY_ERROR':
        return { criterion: 'question_clarity', targetSection: 'hints' };
      case 'TASK_UNSOLVABLE_FROM_EVIDENCE':
        return { criterion: 'challenge_solvability', targetSection: 'rubric' };
      default:
        return { criterion: 'evidence_consistency', targetSection: 'solutionAnalysis' };
    }
  };

  for (const cIssue of consistencyReport.issues) {
    const mapped = mapConsistencyCriterion(cIssue.code);
    pushIssue(
      cIssue.severity,
      mapped.criterion,
      mapped.targetSection,
      `[${cIssue.code}] ${cIssue.description}`,
      cIssue.suggestedFix,
      cIssue.evidenceId
    );
  }

  // Validate selection-based investigation tasks whenever present or explicitly required
  const hasSelectionTasks =
    Array.isArray(candidate.investigationFields) && candidate.investigationFields.length > 0;
  if (options?.requireSelectionTasks || hasSelectionTasks) {
    const selValidation = validateDynamicSelectionTasks({
      difficulty: candidate.difficulty,
      investigationFields: candidate.investigationFields,
      gradingRules: candidate.gradingRules,
      evidenceTexts: candidate.evidence.map((e) => e.content),
    });
    for (const sIssue of selValidation.issues) {
      pushIssue(
        sIssue.severity === 'error' ? 'critical' : 'minor',
        sIssue.code.includes('leak') ? 'question_clarity' : 'answer_correctness',
        'rubric',
        `[SELECTION_TASK:${sIssue.code}] ${sIssue.message}`,
        `Regenerate valid selectionTasks (4-8 plausible options per task, exact single_select=1 / multi_select>=2 correct & >=2 incorrect, no lazy distractors, and technical explanations for every option).`
      );
    }
  }

  return {
    issues,
    sanitizedTopology: baseline.sanitizedTopology,
  };
}

const IMPERATIVE_REMEDIATION_LEAD_REGEX =
  /^\s*(?:please\s+|immediately\s+|first\s*,?\s*)?(?:configure|apply|enable|disable|block|update|add|remove|delete|run|execute|isolate|patch|revoke|rotate|enforce|restrict|replace|restart|re-enable|modify|change|insert|move|deploy|install|implement|terminate|quarantine|reset|create\s+an?\s+(?:acl|rule|policy)|set\s+the\s+(?:policy|rule|acl))\b/i;

const CAUSAL_EXPLANATION_SIGNAL_REGEX =
  /\b(?:because|due\s+to|caused\s+by|resulted\s+(?:in|from)|stemmed\s+from|triggered\s+by|misconfigur\w*|omitted|missing\b|lacked|lacking|allowed|permitted|exposed|failed\s+to|vulnerab\w*|bypass\w*|shadowed|overrode|overwrote|unrestricted|wildcard|expired|leaked|weak\b|unauthenticated|stale\b|incorrect\w*|mismatch\w*|conflict\w*|exhaustion|poison\w*|hijack\w*|spoof\w*|inject\w*|falls?\s+back|fallback|evaluated\s+before|preceded|accepted|trusted|reused|over-?permissive|over-?privileged|lacks\b|broken|flaw|defect|compromis\w*)\b/i;

const RAW_INTERNAL_EVIDENCE_ID_PREFIX_REGEX = /^\s*ev-\d+(?:\s*[:\-–—]|\s*$)/i;
const RAW_INTERNAL_EVIDENCE_ID_STANDALONE_REGEX = /\bev-\d+\b/i;

function normalizeCompareText(value: string): string {
  return value
    .toLowerCase()
    .replace(/^(?:\d+[.)]\s*|step\s+\d+\s*[:.\-–—]\s*)+/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenJaccardOverlap(a: string, b: string): number {
  const aTokens = tokenizeSignificantWords(a);
  const bTokens = tokenizeSignificantWords(b);
  if (aTokens.size === 0 || bTokens.size === 0) return 0;
  let intersection = 0;
  for (const t of aTokens) {
    if (bTokens.has(t)) intersection += 1;
  }
  const union = aTokens.size + bTokens.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function isRemediationDisguisedAsRootCause(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const startsImperative = IMPERATIVE_REMEDIATION_LEAD_REGEX.test(trimmed);
  const hasCausalSignal = CAUSAL_EXPLANATION_SIGNAL_REGEX.test(trimmed);
  if (startsImperative && !hasCausalSignal) {
    return true;
  }
  // Multi-sentence check: if every sentence starts with an imperative fix verb and there is no causal signal
  const sentences = trimmed
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8);
  if (sentences.length > 0) {
    const imperativeCount = sentences.filter((s) => IMPERATIVE_REMEDIATION_LEAD_REGEX.test(s)).length;
    if (imperativeCount >= Math.ceil(sentences.length * 0.6) && !hasCausalSignal) {
      return true;
    }
  }
  return false;
}

export function validateSolutionAnalysisSemantics(params: {
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  topology?: NetworkTopologyData | null;
  expectedAnswer: string;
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
}): Array<{
  severity: QualityIssueSeverity;
  criterion: QualityGateCriterion;
  targetSection: QualityIssueTargetSection;
  description: string;
  suggestedFix: string;
  evidenceId?: string;
}> {
  const issues: Array<{
    severity: QualityIssueSeverity;
    criterion: QualityGateCriterion;
    targetSection: QualityIssueTargetSection;
    description: string;
    suggestedFix: string;
    evidenceId?: string;
  }> = [];

  const hasStructuredFields = Boolean(
    params.incidentSummary !== undefined ||
      params.rootCause !== undefined ||
      params.supportingEvidence !== undefined ||
      params.containmentSteps !== undefined ||
      params.remediationSteps !== undefined ||
      params.verificationSteps !== undefined ||
      params.keyTakeaways !== undefined
  );

  const evidenceIds = new Set(params.evidence.map((e) => e.id));
  const combinedEvidenceText = params.evidence.map((e) => `${e.label}\n${e.content}`).join('\n\n');
  const topologyText = JSON.stringify(params.topology ?? {});
  const playerVisibleText = `${params.briefing}\n${params.objective}\n${combinedEvidenceText}\n${topologyText}`;
  const playerVisibleHostIps = extractIpv4Tokens(playerVisibleText).filter(
    (ip) => isValidIpv4Address(ip) && !isSubnetMaskToken(ip) && ip !== '0.0.0.0'
  );

  // 1. Root Cause semantic validation
  if (hasStructuredFields) {
    const rc = (params.rootCause ?? '').trim();
    if (rc.length < 20) {
      issues.push({
        severity: 'critical',
        criterion: 'answer_correctness',
        targetSection: 'solutionAnalysis',
        description: 'Solution & Analysis is missing a substantive evidence-supported rootCause explanation.',
        suggestedFix:
          'Write a clear causal rootCause explaining why the incident occurred (the underlying technical failure, vulnerability, or misconfiguration grounded in the evidence).',
      });
    } else {
      if (isRemediationDisguisedAsRootCause(rc)) {
        issues.push({
          severity: 'critical',
          criterion: 'logical_reasoning',
          targetSection: 'solutionAnalysis',
          description:
            'rootCause contains imperative remediation instructions instead of a causal explanation of why the incident occurred.',
          suggestedFix:
            'Rewrite rootCause to explain the underlying technical failure, vulnerability, or misconfiguration that caused the incident, and move fix commands into remediationSteps.',
        });
      }

      // Check IPv4/CIDRs cited in rootCause are grounded in player-visible evidence, briefing, or topology
      const rcIps = extractIpv4AndCidrTokens(rc).filter(
        (t) =>
          isValidIpv4Address(t.ip) &&
          !isSubnetMaskToken(t.ip) &&
          !isWildcardMaskToken(t.ip) &&
          t.ip !== '0.0.0.0' &&
          t.ip !== '127.0.0.1' &&
          t.ip !== '169.254.169.254'
      );
      const seenRcIps = new Set<string>();
      for (const token of rcIps) {
        if (seenRcIps.has(token.raw)) continue;
        seenRcIps.add(token.raw);
        const grounded =
          hasExactIpToken(playerVisibleText, token.ip) ||
          (token.prefix !== undefined &&
            token.prefix < 32 &&
            playerVisibleHostIps.some((visIp) => isIpInCidr(visIp, token.ip, token.prefix!))) ||
          (token.prefix === undefined &&
            token.ip.endsWith('.0') &&
            playerVisibleHostIps.some((visIp) =>
              isIpInCidr(visIp, token.ip, token.ip.endsWith('.0.0') ? 16 : 24)
            ));
        if (!grounded) {
          issues.push({
            severity: 'critical',
            criterion: 'challenge_solvability',
            targetSection: 'solutionAnalysis',
            description: `rootCause cites IP/subnet "${token.raw}", which does not appear in player-visible evidence, briefing, or topology.`,
            suggestedFix: `Ground rootCause exclusively in artifacts and IP addresses observable by the analyst (or corroborate "${token.raw}" in evidence).`,
          });
        }
      }
    }
  }

  // 2. Incident Summary validation (must summarize what occurred + confirmed findings, not copy raw briefing)
  if (params.incidentSummary !== undefined) {
    const summary = params.incidentSummary.trim();
    if (summary.length < 24) {
      issues.push({
        severity: 'major',
        criterion: 'answer_correctness',
        targetSection: 'solutionAnalysis',
        description: 'incidentSummary is empty or too short to summarize what occurred and the confirmed investigation findings.',
        suggestedFix:
          'Write a concise incidentSummary describing what occurred and the confirmed findings rather than copying the initial unresolved briefing.',
      });
    } else if (params.briefing.trim().length >= 30) {
      const normSummary = normalizeCompareText(summary);
      const normBriefing = normalizeCompareText(params.briefing);
      const jaccard = tokenJaccardOverlap(summary, params.briefing);
      if (
        normSummary === normBriefing ||
        (jaccard >= 0.85 && normSummary.slice(0, 40) === normBriefing.slice(0, 40))
      ) {
        issues.push({
          severity: 'major',
          criterion: 'answer_correctness',
          targetSection: 'solutionAnalysis',
          description:
            'incidentSummary duplicates the unresolved initial briefing instead of summarizing what occurred and the confirmed investigation findings.',
          suggestedFix:
            'Rewrite incidentSummary to concisely state what occurred, the affected component/scope, and the confirmed investigation findings.',
        });
      }
    }
  }

  // 3. Supporting Evidence validation (human-readable names, valid IDs, finding + conclusion link, no raw ev-N exposure)
  if (params.supportingEvidence !== undefined) {
    if (params.supportingEvidence.length === 0) {
      issues.push({
        severity: 'major',
        criterion: 'evidence_consistency',
        targetSection: 'solutionAnalysis',
        description: 'supportingEvidence is empty; at least one evidence artifact must support the conclusion.',
        suggestedFix:
          'Populate supportingEvidence with each relevant artifact using its human-readable artifactLabel, observed finding, and supportsConclusion explanation.',
      });
    } else {
      for (const item of params.supportingEvidence) {
        if (item.evidenceId && !evidenceIds.has(item.evidenceId)) {
          issues.push({
            severity: 'major',
            criterion: 'evidence_consistency',
            targetSection: 'solutionAnalysis',
            evidenceId: item.evidenceId,
            description: `supportingEvidence references unknown artifact ID "${item.evidenceId}".`,
            suggestedFix: `Map supportingEvidence[*].evidenceId strictly to an existing artifact ID (${Array.from(evidenceIds).join(', ')}).`,
          });
        }
        if (
          !item.artifactLabel.trim() ||
          RAW_INTERNAL_EVIDENCE_ID_PREFIX_REGEX.test(item.artifactLabel) ||
          RAW_INTERNAL_EVIDENCE_ID_STANDALONE_REGEX.test(item.artifactLabel)
        ) {
          issues.push({
            severity: 'major',
            criterion: 'evidence_consistency',
            targetSection: 'solutionAnalysis',
            evidenceId: item.evidenceId,
            description: `supportingEvidence uses raw internal identifier "${item.artifactLabel}" instead of a human-readable artifact name.`,
            suggestedFix:
              'Use the human-readable evidence label in artifactLabel and keep the internal ID exclusively in evidenceId.',
          });
        }
        if (
          RAW_INTERNAL_EVIDENCE_ID_PREFIX_REGEX.test(item.finding) ||
          RAW_INTERNAL_EVIDENCE_ID_PREFIX_REGEX.test(item.supportsConclusion)
        ) {
          issues.push({
            severity: 'major',
            criterion: 'evidence_consistency',
            targetSection: 'solutionAnalysis',
            evidenceId: item.evidenceId,
            description:
              'supportingEvidence prose exposes raw internal evidence IDs (e.g., "ev-1:") instead of referring to artifacts by their human-readable names.',
            suggestedFix:
              'Remove raw "ev-N" prefixes from finding and supportsConclusion text and reference artifacts by their human-readable labels.',
          });
        }
        if (item.finding.trim().length < 12 || item.supportsConclusion.trim().length < 12) {
          issues.push({
            severity: 'major',
            criterion: 'logical_reasoning',
            targetSection: 'solutionAnalysis',
            evidenceId: item.evidenceId,
            description: `supportingEvidence entry "${item.artifactLabel}" lacks a substantive finding or explanation of how it supports the conclusion.`,
            suggestedFix:
              'State both the concrete observation from the artifact (finding) and how it proves or narrows the root cause (supportsConclusion).',
          });
        }
      }
    }
  } else if (
    hasStructuredFields &&
    Array.isArray(params.keyEvidenceSupportingSolution) &&
    params.keyEvidenceSupportingSolution.some((line) => RAW_INTERNAL_EVIDENCE_ID_PREFIX_REGEX.test(line))
  ) {
    issues.push({
      severity: 'major',
      criterion: 'evidence_consistency',
      targetSection: 'solutionAnalysis',
      description:
        'keyEvidenceSupportingSolution exposes raw internal evidence IDs (e.g., "ev-1:") as user-facing text.',
      suggestedFix:
        'Replace raw "ev-N" prefixes with human-readable artifact labels and provide structured supportingEvidence items.',
    });
  }

  // 4. Cross-section miscategorization & duplication checks
  const steps = (params.stepByStepExplanation ?? []).map((s) => s.trim()).filter(Boolean);
  const remediation = (params.remediationSteps ?? []).map((s) => s.trim()).filter(Boolean);
  const containment = (params.containmentSteps ?? []).map((s) => s.trim()).filter(Boolean);

  if (steps.length > 0 && (remediation.length > 0 || containment.length > 0)) {
    const actionPool = [...remediation, ...containment].map(normalizeCompareText);
    const duplicatedSteps = steps.filter((step) => {
      const normStep = normalizeCompareText(step);
      return actionPool.some(
        (act) => act === normStep || tokenJaccardOverlap(step, act) >= 0.8
      );
    });
    if (duplicatedSteps.length >= Math.ceil(steps.length * 0.5)) {
      issues.push({
        severity: 'major',
        criterion: 'logical_reasoning',
        targetSection: 'solutionAnalysis',
        description:
          'stepByStepExplanation largely duplicates containment/remediation actions instead of explaining the logical investigation workflow leading to the conclusion.',
        suggestedFix:
          'Rewrite stepByStepExplanation as the investigative reasoning sequence (artifact triage -> correlation -> hypothesis elimination -> confirmed root cause), keeping fix actions in containmentSteps and remediationSteps.',
      });
    }
  }

  // 5. Key Takeaways quality check (transferable lessons, not 1-2 word topic tags)
  if (params.keyTakeaways !== undefined && params.keyTakeaways.length > 0) {
    const cleanTakeaways = params.keyTakeaways.map((t) => t.trim()).filter(Boolean);
    const avgLen =
      cleanTakeaways.reduce((sum, item) => sum + item.length, 0) / Math.max(1, cleanTakeaways.length);
    const shortTagCount = cleanTakeaways.filter((t) => t.split(/\s+/).length <= 3 && t.length < 28).length;
    if (avgLen < 28 || shortTagCount === cleanTakeaways.length) {
      issues.push({
        severity: 'major',
        criterion: 'answer_correctness',
        targetSection: 'solutionAnalysis',
        description:
          'keyTakeaways contains terse topic tags instead of actionable, transferable cybersecurity lessons.',
        suggestedFix:
          'Rewrite keyTakeaways as complete, transferable operational security lessons that apply beyond this single incident.',
      });
    }
  }

  return issues;
}

/**
 * Computes the authoritative 100-point Content Quality Assessment Rubric:
 *  - Technical accuracy:    25 pts
 *  - Evidence consistency:  20 pts
 *  - Solvability:           20 pts
 *  - Realism:               10 pts
 *  - Grading fairness:      15 pts
 *  - Educational value:     10 pts
 * Approval requires >= 95/100 AND zero automatic hard-reject conditions.
 */
export function computeScenarioQualityScore(params: {
  issues: QualityIssue[];
  blindSolve?: BlindSolveResult | null;
  technicalReview?: TechnicalReviewResult | null;
}): ScenarioQualityRubricScore {
  const APPROVAL_THRESHOLD = 95;
  let technicalAccuracy = 25;
  let evidenceConsistency = 20;
  let solvability = 20;
  let realism = 10;
  let gradingFairness = 15;
  let educationalValue = 10;
  const autoRejectReasons: string[] = [];

  for (const issue of params.issues) {
    const isCritical = issue.severity === 'critical';
    const isMajor = issue.severity === 'major';
    const penalty = isCritical ? 15 : isMajor ? 8 : 2;

    switch (issue.criterion) {
      case 'technical_accuracy':
        technicalAccuracy -= penalty;
        if (isCritical || isMajor) {
          autoRejectReasons.push(`Technical error: ${issue.description}`);
        }
        break;
      case 'evidence_consistency':
        evidenceConsistency -= penalty;
        if (isCritical || isMajor) {
          autoRejectReasons.push(`Evidence contradiction/gap: ${issue.description}`);
        }
        break;
      case 'challenge_solvability':
        solvability -= penalty;
        if (isCritical || isMajor) {
          autoRejectReasons.push(`Missing evidence / unsolvable: ${issue.description}`);
        }
        break;
      case 'operational_realism':
      case 'difficulty_alignment':
        realism -= isCritical ? 8 : isMajor ? 5 : 1;
        break;
      case 'answer_correctness':
        gradingFairness -= penalty;
        if (isCritical || isMajor) {
          autoRejectReasons.push(`Incorrect canonical solution or rubric defect: ${issue.description}`);
        }
        break;
      case 'remediation_effectiveness':
        technicalAccuracy -= Math.ceil(penalty / 2);
        educationalValue -= Math.ceil(penalty / 2);
        if (isCritical || isMajor) {
          autoRejectReasons.push(`Unsafe or ineffective remediation: ${issue.description}`);
        }
        break;
      case 'question_clarity':
        solvability -= Math.ceil(penalty / 2);
        educationalValue -= Math.ceil(penalty / 2);
        if (isCritical || isMajor) {
          autoRejectReasons.push(`Question clarity / answer leakage defect: ${issue.description}`);
        }
        break;
      default:
        educationalValue -= isCritical ? 6 : isMajor ? 4 : 1;
        break;
    }
  }

  if (params.blindSolve && !params.blindSolve.solvableFromEvidenceAlone) {
    solvability = Math.min(solvability, 5);
    autoRejectReasons.push('Independent blind solver could not solve from player-visible evidence alone.');
  }
  if (params.technicalReview && !params.technicalReview.blindSolveAligned) {
    gradingFairness = Math.min(gradingFairness, 5);
    autoRejectReasons.push('Canonical solution misaligned with independent blind solve.');
  }

  technicalAccuracy = Math.max(0, Math.min(25, technicalAccuracy));
  evidenceConsistency = Math.max(0, Math.min(20, evidenceConsistency));
  solvability = Math.max(0, Math.min(20, solvability));
  realism = Math.max(0, Math.min(10, realism));
  gradingFairness = Math.max(0, Math.min(15, gradingFairness));
  educationalValue = Math.max(0, Math.min(10, educationalValue));

  const totalScore =
    technicalAccuracy +
    evidenceConsistency +
    solvability +
    realism +
    gradingFairness +
    educationalValue;

  const uniqueReasons = Array.from(new Set(autoRejectReasons));

  return {
    technicalAccuracy,
    evidenceConsistency,
    solvability,
    realism,
    gradingFairness,
    educationalValue,
    totalScore,
    approvalThreshold: APPROVAL_THRESHOLD,
    autoRejected: uniqueReasons.length > 0,
    autoRejectReasons: uniqueReasons,
  };
}

/**
 * Authoritative Server-Side Quality Gate.
 * Blocks release whenever ANY unresolved critical/major issue exists,
 * confidence is low, the blind engineer could not solve from player evidence,
 * OR the 100-point rubric score falls below 95/100.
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

  const qualityScore = computeScenarioQualityScore({
    issues: deduped,
    blindSolve: params.blindSolve,
    technicalReview: params.technicalReview,
  });

  const needsFullRedesign =
    blockingIssues.some((i) => i.targetSection === 'canonical' && i.severity === 'critical') ||
    criticalCount >= 4;

  const passed =
    blockingIssues.length === 0 &&
    !qualityScore.autoRejected &&
    qualityScore.totalScore >= qualityScore.approvalThreshold;
  const summary = passed
    ? `Quality gate passed (${qualityScore.totalScore}/100, ${minorCount} minor note${minorCount === 1 ? '' : 's'}).`
    : `Quality gate blocked (${qualityScore.totalScore}/100): ${criticalCount} critical, ${majorCount} major, ${minorCount} minor issue(s).`;

  return {
    passed,
    criticalCount,
    majorCount,
    minorCount,
    blockingIssues,
    minorIssues,
    needsFullRedesign,
    qualityScore,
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
    defensiveRecommendations?: string[];
    investigationFields?: DynamicInvestigationField[];
    gradingRules?: DynamicFieldGradingRule[];
  },
>(candidate: T, patch: TargetedCorrectionPatch, maxArtifacts: number): T {
  const updatedEvidence = candidate.evidence.map((ev) => ({ ...ev }));
  if (Array.isArray(patch.evidencePatches) && patch.evidencePatches.length > 0) {
    for (const evPatch of patch.evidencePatches) {
      if (!evPatch.id || !evPatch.content.trim()) continue;
      const existingIdx = updatedEvidence.findIndex((e) => e.id === evPatch.id);
      const targetFormatHint =
        evPatch.formatHint ??
        (existingIdx >= 0 ? updatedEvidence[existingIdx].formatHint : undefined);
      const targetCategory =
        evPatch.category ??
        (existingIdx >= 0 ? updatedEvidence[existingIdx].category : 'Telemetry');
      let normalizedPatchContent = evPatch.content;
      if (targetFormatHint === 'json' || /\bjson\b/i.test(targetCategory)) {
        const jsonRes = normalizeJsonEvidenceContent(evPatch.content);
        if (jsonRes.valid) {
          normalizedPatchContent = jsonRes.normalizedContent;
        }
      }
      if (existingIdx >= 0) {
        updatedEvidence[existingIdx] = {
          ...updatedEvidence[existingIdx],
          ...(evPatch.label ? { label: evPatch.label } : {}),
          ...(evPatch.category ? { category: evPatch.category } : {}),
          content: normalizedPatchContent,
          ...(evPatch.formatHint ? { formatHint: evPatch.formatHint } : {}),
          ...(evPatch.sourceDevice ? { sourceDevice: evPatch.sourceDevice } : {}),
          ...(evPatch.timezone ? { timezone: evPatch.timezone } : {}),
        };
      } else if (updatedEvidence.length < maxArtifacts) {
        updatedEvidence.push({
          id: evPatch.id,
          label: evPatch.label || `Supporting Artifact ${evPatch.id}`,
          category: evPatch.category || 'Telemetry',
          content: normalizedPatchContent,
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
    ...(patch.incidentSummary ? { incidentSummary: patch.incidentSummary } : {}),
    ...(patch.rootCause ? { rootCause: patch.rootCause } : {}),
    ...(patch.supportingEvidence && patch.supportingEvidence.length > 0
      ? { supportingEvidence: patch.supportingEvidence }
      : {}),
    ...(patch.stepByStepExplanation && patch.stepByStepExplanation.length > 0
      ? { stepByStepExplanation: patch.stepByStepExplanation }
      : {}),
    ...(patch.containmentSteps && patch.containmentSteps.length > 0
      ? { containmentSteps: patch.containmentSteps }
      : {}),
    ...(patch.remediationSteps && patch.remediationSteps.length > 0
      ? { remediationSteps: patch.remediationSteps }
      : {}),
    ...(patch.recoverySteps !== undefined
      ? { recoverySteps: patch.recoverySteps }
      : {}),
    ...(patch.verificationSteps && patch.verificationSteps.length > 0
      ? { verificationSteps: patch.verificationSteps }
      : {}),
    ...(patch.keyTakeaways && patch.keyTakeaways.length > 0
      ? { keyTakeaways: patch.keyTakeaways }
      : {}),
    ...(patch.keyEvidenceSupportingSolution && patch.keyEvidenceSupportingSolution.length > 0
      ? { keyEvidenceSupportingSolution: patch.keyEvidenceSupportingSolution }
      : {}),
    ...(patch.defensiveRecommendations && patch.defensiveRecommendations.length > 0
      ? { defensiveRecommendations: patch.defensiveRecommendations }
      : {}),
    ...(patch.investigationFields &&
    patch.investigationFields.length > 0 &&
    patch.gradingRules &&
    patch.gradingRules.length > 0
      ? {
          investigationFields: patch.investigationFields,
          gradingRules: patch.gradingRules,
        }
      : {}),
  };
}

const LABELED_DIGEST_SCAN_REGEX =
  /(?<![a-zA-Z0-9])(sha-?256|sha-?1|md5)(?:\([^)\n]{1,80}\))?["']?\s*[:=]\s*["']?([0-9a-fA-F]{8,128})(\.\.\.|…)?/gi;

const NON_CONTENT_METADATA_KEYS = new Set([
  'id',
  'evidenceId',
  'evidenceRefs',
  'evidenceIds',
  'correlatesWithIds',
  'incidentId',
  'formatHint',
  'severity',
  'difficulty',
  'domain',
  'timezone',
  'type',
  'from',
  'to',
]);

export function expandDeterministicDigestHex(
  algo: 'sha256' | 'sha1' | 'md5',
  rawHex: string
): string {
  const targetLen = algo === 'sha256' ? 64 : algo === 'sha1' ? 40 : 32;
  if (rawHex.length === targetLen) return rawHex;
  if (rawHex.length > targetLen) return rawHex.slice(0, targetLen);
  const isUpper = /[A-F]/.test(rawHex) && !/[a-f]/.test(rawHex);
  const seed = `${algo}:${rawHex.toLowerCase()}`;
  const padA = crypto.createHash('sha256').update(seed).digest('hex');
  const padB = crypto.createHash('sha256').update(`${seed}:2`).digest('hex');
  const pad = isUpper ? (padA + padB).toUpperCase() : padA + padB;
  return (rawHex + pad).slice(0, targetLen);
}

function collectInvalidLabeledDigests(
  node: unknown,
  replacements: Map<string, string>,
  parentKey?: string
): void {
  if (parentKey && NON_CONTENT_METADATA_KEYS.has(parentKey)) return;
  if (typeof node === 'string') {
    LABELED_DIGEST_SCAN_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = LABELED_DIGEST_SCAN_REGEX.exec(node)) !== null) {
      const [, rawAlgo, hexVal, ellipsis] = match;
      if (ellipsis) continue;
      const algoNorm = rawAlgo.toLowerCase().replace(/-/g, '') as 'sha256' | 'sha1' | 'md5';
      const targetLen = algoNorm === 'sha256' ? 64 : algoNorm === 'sha1' ? 40 : 32;
      if (hexVal.length !== targetLen && !replacements.has(hexVal)) {
        replacements.set(hexVal, expandDeterministicDigestHex(algoNorm, hexVal));
      }
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectInvalidLabeledDigests(item, replacements, parentKey);
    }
    return;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      collectInvalidLabeledDigests(v, replacements, k);
    }
  }
}

function applyDigestReplacements<T>(
  node: T,
  orderedPairs: Array<{ regex: RegExp; fullHex: string }>,
  parentKey?: string
): T {
  if (parentKey && NON_CONTENT_METADATA_KEYS.has(parentKey)) return node;
  if (typeof node === 'string') {
    let next: string = node;
    for (const { regex, fullHex } of orderedPairs) {
      next = next.replace(regex, fullHex);
    }
    return next as unknown as T;
  }
  if (Array.isArray(node)) {
    return node.map((item) => applyDigestReplacements(item, orderedPairs, parentKey)) as unknown as T;
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = applyDigestReplacements(v, orderedPairs, k);
    }
    return out as T;
  }
  return node;
}

/**
 * Deterministically canonicalizes any abbreviated or mis-sized cryptographic digests
 * explicitly labeled as SHA-256, SHA-1, or MD5 (when omitted trailing "..." ellipsis)
 * consistently across both candidate scenario fields and canonical blueprint fields.
 */
export function canonicalizeLabeledDigestsInScenario<T>(
  candidate: T,
  canonical?: CanonicalScenario | null
): { candidate: T; canonical?: CanonicalScenario | null; replacedCount: number } {
  const replacements = new Map<string, string>();
  if (canonical) {
    collectInvalidLabeledDigests(canonical, replacements);
  }
  collectInvalidLabeledDigests(candidate, replacements);

  if (replacements.size === 0) {
    return { candidate, canonical, replacedCount: 0 };
  }

  const orderedPairs = Array.from(replacements.entries())
    .sort((a, b) => b[0].length - a[0].length)
    .map(([shortHex, fullHex]) => {
      const escaped = shortHex.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return {
        regex: new RegExp(`(?<![0-9a-fA-F])${escaped}(?![0-9a-fA-F]|\\.\\.\\.|…)`, 'g'),
        fullHex,
      };
    });

  const nextCandidate = applyDigestReplacements(candidate, orderedPairs);
  const nextCanonical = canonical
    ? applyDigestReplacements(canonical, orderedPairs)
    : canonical;

  return {
    candidate: nextCandidate,
    canonical: nextCanonical,
    replacedCount: replacements.size,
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
    incidentSummary: { type: Type.STRING },
    rootCause: { type: Type.STRING },
    supportingEvidence: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          evidenceId: { type: Type.STRING },
          artifactLabel: { type: Type.STRING },
          finding: { type: Type.STRING },
          supportsConclusion: { type: Type.STRING },
        },
        required: ['artifactLabel', 'finding', 'supportsConclusion'],
      },
    },
    stepByStepExplanation: { type: Type.ARRAY, items: { type: Type.STRING } },
    containmentSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
    remediationSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
    recoverySteps: { type: Type.ARRAY, items: { type: Type.STRING } },
    verificationSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
    keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
    keyEvidenceSupportingSolution: { type: Type.ARRAY, items: { type: Type.STRING } },
    defensiveRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
    selectionTasks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          label: { type: Type.STRING },
          prompt: { type: Type.STRING },
          type: { type: Type.STRING },
          weight: { type: Type.INTEGER },
          critical: { type: Type.BOOLEAN },
          missedGuidance: { type: Type.STRING },
          correctFeedback: { type: Type.STRING },
          options: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                label: { type: Type.STRING },
                description: { type: Type.STRING },
                isCorrect: { type: Type.BOOLEAN },
                explanation: { type: Type.STRING },
              },
              required: ['id', 'label', 'isCorrect', 'explanation'],
            },
          },
        },
        required: ['id', 'label', 'prompt', 'type', 'weight', 'missedGuidance', 'options'],
      },
    },
  },
};

export const DYNAMIC_SELECTION_TASKS_SCHEMA =
  TARGETED_CORRECTION_RESPONSE_SCHEMA.properties.selectionTasks;

type TargetedCorrectionPropertyKey = keyof typeof TARGETED_CORRECTION_RESPONSE_SCHEMA.properties;

export function buildTargetedCorrectionSchema(
  blockingIssues: QualityIssue[],
  discoveredValidAlternatives?: string[]
): {
  type: Type;
  properties: Partial<typeof TARGETED_CORRECTION_RESPONSE_SCHEMA.properties>;
} {
  if (!blockingIssues || blockingIssues.length === 0) {
    return TARGETED_CORRECTION_RESPONSE_SCHEMA;
  }

  const wantedKeys = new Set<TargetedCorrectionPropertyKey>();
  if (discoveredValidAlternatives && discoveredValidAlternatives.length > 0) {
    wantedKeys.add('acceptableAlternativeAnswers');
  }

  for (const issue of blockingIssues) {
    if (issue.evidenceId) {
      wantedKeys.add('evidencePatches');
    }

    switch (issue.targetSection) {
      case 'briefing':
        wantedKeys.add('briefing');
        wantedKeys.add('evidencePatches');
        break;
      case 'objective':
        wantedKeys.add('objective');
        wantedKeys.add('briefing');
        break;
      case 'evidence':
        wantedKeys.add('evidencePatches');
        wantedKeys.add('supportingEvidence');
        break;
      case 'hints':
        wantedKeys.add('hints');
        break;
      case 'expectedAnswer':
        wantedKeys.add('expectedAnswer');
        wantedKeys.add('acceptableAlternativeAnswers');
        wantedKeys.add('evaluationCriteria');
        wantedKeys.add('rubric');
        wantedKeys.add('selectionTasks');
        wantedKeys.add('explanation');
        wantedKeys.add('rootCause');
        break;
      case 'rubric':
        wantedKeys.add('rubric');
        wantedKeys.add('selectionTasks');
        wantedKeys.add('evaluationCriteria');
        wantedKeys.add('expectedAnswer');
        wantedKeys.add('acceptableAlternativeAnswers');
        break;
      case 'remediation':
        wantedKeys.add('containmentSteps');
        wantedKeys.add('remediationSteps');
        wantedKeys.add('recoverySteps');
        wantedKeys.add('verificationSteps');
        wantedKeys.add('defensiveRecommendations');
        wantedKeys.add('expectedAnswer');
        wantedKeys.add('explanation');
        break;
      case 'solutionAnalysis':
        wantedKeys.add('incidentSummary');
        wantedKeys.add('rootCause');
        wantedKeys.add('supportingEvidence');
        wantedKeys.add('stepByStepExplanation');
        wantedKeys.add('containmentSteps');
        wantedKeys.add('remediationSteps');
        wantedKeys.add('recoverySteps');
        wantedKeys.add('verificationSteps');
        wantedKeys.add('keyTakeaways');
        wantedKeys.add('explanation');
        break;
      case 'topology':
      case 'canonical':
      default:
        wantedKeys.add('briefing');
        wantedKeys.add('objective');
        wantedKeys.add('evidencePatches');
        wantedKeys.add('expectedAnswer');
        wantedKeys.add('rubric');
        wantedKeys.add('rootCause');
        wantedKeys.add('supportingEvidence');
        break;
    }

    switch (issue.criterion) {
      case 'technical_accuracy':
      case 'evidence_consistency':
      case 'operational_realism':
        wantedKeys.add('evidencePatches');
        break;
      case 'challenge_solvability':
        wantedKeys.add('evidencePatches');
        wantedKeys.add('briefing');
        wantedKeys.add('objective');
        wantedKeys.add('expectedAnswer');
        wantedKeys.add('rubric');
        break;
      case 'question_clarity':
        wantedKeys.add('objective');
        wantedKeys.add('briefing');
        wantedKeys.add('hints');
        break;
      case 'logical_reasoning':
        wantedKeys.add('rootCause');
        wantedKeys.add('supportingEvidence');
        wantedKeys.add('stepByStepExplanation');
        wantedKeys.add('explanation');
        break;
      case 'answer_correctness':
        wantedKeys.add('expectedAnswer');
        wantedKeys.add('acceptableAlternativeAnswers');
        wantedKeys.add('rubric');
        wantedKeys.add('incidentSummary');
        wantedKeys.add('rootCause');
        wantedKeys.add('supportingEvidence');
        wantedKeys.add('stepByStepExplanation');
        wantedKeys.add('remediationSteps');
        wantedKeys.add('keyTakeaways');
        break;
      case 'remediation_effectiveness':
        wantedKeys.add('containmentSteps');
        wantedKeys.add('remediationSteps');
        wantedKeys.add('recoverySteps');
        wantedKeys.add('verificationSteps');
        wantedKeys.add('defensiveRecommendations');
        wantedKeys.add('expectedAnswer');
        break;
      case 'difficulty_alignment':
        wantedKeys.add('evidencePatches');
        wantedKeys.add('hints');
        wantedKeys.add('objective');
        wantedKeys.add('rubric');
        break;
    }
  }

  const allProps = TARGETED_CORRECTION_RESPONSE_SCHEMA.properties;
  const scopedProperties: Partial<typeof allProps> = {};
  for (const key of Object.keys(allProps) as TargetedCorrectionPropertyKey[]) {
    if (wantedKeys.has(key)) {
      (scopedProperties as Record<string, unknown>)[key] = allProps[key];
    }
  }

  if (Object.keys(scopedProperties).length === 0) {
    return TARGETED_CORRECTION_RESPONSE_SCHEMA;
  }

  return {
    type: Type.OBJECT,
    properties: scopedProperties,
  };
}

export function buildCompactCanonicalDigest(canonical: CanonicalScenario): Record<string, unknown> {
  return {
    incidentId: canonical.incidentId,
    domain: canonical.domain,
    difficulty: canonical.difficulty,
    severity: canonical.severity,
    title: canonical.title,
    vendorPlatforms: canonical.technicalEnvironment.vendorPlatforms,
    segments: canonical.technicalEnvironment.networkSegments.map(
      (s) => `${s.name}: ${s.cidr} (${s.zone})`
    ),
    devices: canonical.actualDeviceState.map((d) => ({
      device: d.deviceName,
      platform: d.platform,
      interfaces: d.interfacesOrEndpoints,
      deviation: d.deviationFromPolicy,
    })),
    timeline: canonical.incidentTimeline.map(
      (t) => `${t.timestamp} | ${t.actorOrDevice} | ${t.event}${t.evidenceId ? ` [${t.evidenceId}]` : ''}`
    ),
    rootCause: canonical.rootCause,
    evidencePlan: canonical.evidenceRelationships.map((e) => ({
      id: e.evidenceId,
      type: e.artifactType,
      device: e.sourceDevice,
      proves: e.provesWhat,
      ...(e.isDistractor ? { distractor: true } : {}),
    })),
    requiredFindings: canonical.expectedAnswers.requiredFindings,
    remediation: canonical.remediationSteps.map((s) => ({
      step: s.stepOrder,
      target: s.targetDeviceOrControl,
      action: s.action,
      commands: s.vendorCommandsOrControls,
    })),
  };
}

export interface CorrectionImpactAssessment {
  requiresFullBlindSolve: boolean;
  affectedEvidenceIds: string[];
  reason: string;
}

const SOLVABILITY_IMPACT_CRITERIA = new Set<QualityGateCriterion>([
  'technical_accuracy',
  'evidence_consistency',
  'logical_reasoning',
  'question_clarity',
  'answer_correctness',
  'challenge_solvability',
  'remediation_effectiveness',
]);

const SOLVABILITY_IMPACT_SECTIONS = new Set<QualityIssueTargetSection>([
  'canonical',
  'briefing',
  'objective',
  'evidence',
  'topology',
  'expectedAnswer',
  'rubric',
  'remediation',
]);

/**
 * Determines whether a targeted correction patch could affect solvability, root cause,
 * evidence interpretation, or grading accuracy — requiring a full independent blind solve —
 * vs. pure secondary polish (e.g., hints or walkthrough phrasing only).
 */
export function classifyCorrectionImpact(
  blockingIssues: QualityIssue[],
  patch: TargetedCorrectionPatch
): CorrectionImpactAssessment {
  const affectedEvidenceIds = Array.from(
    new Set([
      ...(patch.evidencePatches?.map((p) => p.id).filter(Boolean) ?? []),
      ...blockingIssues.map((i) => i.evidenceId).filter((id): id is string => Boolean(id)),
    ])
  );

  if (
    (patch.evidencePatches && patch.evidencePatches.length > 0) ||
    patch.briefing ||
    patch.objective ||
    patch.topology !== undefined ||
    patch.expectedAnswer ||
    patch.rubric ||
    patch.evaluationCriteria ||
    patch.acceptableAlternativeAnswers
  ) {
    return {
      requiresFullBlindSolve: true,
      affectedEvidenceIds,
      reason: 'Patch modified evidence, prompt, topology, expected answer, or grading rubric.',
    };
  }

  const hasCoreIssue = blockingIssues.some(
    (issue) =>
      SOLVABILITY_IMPACT_SECTIONS.has(issue.targetSection) ||
      SOLVABILITY_IMPACT_CRITERIA.has(issue.criterion)
  );
  if (hasCoreIssue) {
    return {
      requiresFullBlindSolve: true,
      affectedEvidenceIds,
      reason: 'Blocking issues involved technical accuracy, evidence, solvability, or grading.',
    };
  }

  return {
    requiresFullBlindSolve: false,
    affectedEvidenceIds,
    reason: 'Patch touched only non-solvability metadata (hints/explanation polish).',
  };
}

export function computeBlockingIssueScore(issues: QualityIssue[]): number {
  let score = 0;
  for (const issue of issues) {
    if (issue.severity === 'critical') score += 10;
    else if (issue.severity === 'major') score += 3;
  }
  return score;
}

export function computeBlockingIssueSignature(issues: QualityIssue[]): string {
  return issues
    .filter((i) => i.severity === 'critical' || i.severity === 'major')
    .map(
      (i) =>
        `${i.severity}|${i.criterion}|${i.targetSection}|${i.evidenceId ?? ''}|${i.description
          .toLowerCase()
          .replace(/\s+/g, ' ')
          .slice(0, 72)}`
    )
    .sort()
    .join(';;');
}

export function isCorrectionStagnated(
  previousIssues: QualityIssue[],
  currentIssues: QualityIssue[]
): boolean {
  if (previousIssues.length === 0 || currentIssues.length === 0) return false;
  const prevSig = computeBlockingIssueSignature(previousIssues);
  const currSig = computeBlockingIssueSignature(currentIssues);
  if (prevSig === currSig) return true;
  const prevScore = computeBlockingIssueScore(previousIssues);
  const currScore = computeBlockingIssueScore(currentIssues);
  // If blocking severity score stayed the same or got worse, further identical targeted patches rarely converge
  return currScore >= prevScore;
}

export function buildStage1DesignPrompt(params: {
  difficulty: ChallengeDifficulty;
  incidentId: string;
  scenarioSeed: string;
  domainDirective: string;
  avoidTitlesClause: string;
  avoidScenariosClause?: string;
  priorDesignFeedback?: string[];
}): string {
  const spec = DIFFICULTY_STANDARDS[params.difficulty] ?? DIFFICULTY_STANDARDS.Medium;
  return [
    `STAGE 1 — CANONICAL SCENARIO DESIGN (Internal Source of Truth).`,
    `Design a concise, technically rigorous fictional cybersecurity incident blueprint.`,
    `Seed: ${params.scenarioSeed} | Incident ID: ${params.incidentId} | Difficulty: ${params.difficulty}.`,
    params.domainDirective,
    params.avoidTitlesClause,
    params.avoidScenariosClause ?? '',
    params.priorDesignFeedback && params.priorDesignFeedback.length > 0
      ? `FIXES REQUIRED FROM PREVIOUS REJECTED DESIGN:\n- ${params.priorDesignFeedback.join('\n- ')}`
      : '',
    `Architectural Standards (${params.difficulty}):`,
    `- REQUIRED: Plan between ${spec.minArtifacts} and ${spec.maxArtifactsPrompt} (strictly >= ${spec.minArtifacts} and <= ${spec.maxArtifacts}) evidence artifacts with unique stable IDs (ev-1, ev-2, ...). Do NOT emit fewer than ${spec.minArtifacts} items in evidenceRelationships.`,
    `- Reasoning depth: ${spec.reasoningGuidance}`,
    `- Distractors: ${spec.distractorGuidance} (include brief distractorJustification on distractors).`,
    `- Operational realism: ${spec.operationalGuidance}`,
    `Mandatory Technical Integrity & Conciseness Rules:`,
    `- Specify exact vendor platforms/versions (e.g., Cisco IOS-XE 17.9, Cisco ASA 9.18, Juniper Junos 22.4, Linux nftables/Ubuntu 24.04, PAN-OS 11.1, Kubernetes 1.30, AWS IAM/VPC).`,
    `- Use ONLY RFC 5737 public IPs (192.0.2.x, 198.51.100.x, 203.0.113.x), RFC 1918 private IPs, RFC 6598 (100.64.0.0/10), or 169.254.0.0/16, and fictional domains (.internal, .corp, .example).`,
    `- Every incidentTimeline timestamp MUST be valid ISO-8601 UTC in strict chronological order (3-6 events).`,
    `- Any cryptographic hash labeled SHA-256, SHA-1, or MD5 MUST use exact valid hex length (64, 40, or 32 hex chars) or append "..." when abbreviated (e.g., sha256: 7a8b9c0d1e2f...).`,
    `- Keep every field crisp (1-2 sentences max, 2-4 devices, 2-4 remediation steps). Neutral topology labels, symptom-based title (never leak the answer, exact IP/domain, misconfigured rule, remediation command, or root cause in the title), and neutral artifact labels only (never "Compromised"/"Attacker"/"Malicious"/"Vulnerable"/"Recommended").`,
    `- Single Source of Truth Consistency: Verify mathematically that every host IP belongs to its stated CIDR/subnet, every protocol/port pairing is accurate, top-down ACL ordering matches logged PERMIT/DENY decisions, AAA fallback only occurs on server unreachability (never explicit FAIL/REJECT), SPF/DKIM/DMARC and X.509 cert validity match incident dates, and IAM explicit Deny/K8s securityContext semantics are exact.`,
    `- Actual device state MUST unambiguously cause the observed symptoms; every required finding MUST be backed by planned player-visible artifacts (no hidden logs, historical monitoring, or external audits); remediation MUST use valid, safe vendor commands.`,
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
    `Generate the player-facing artifacts, investigation prompt, progressive hints, and grading solution STRICTLY from the Canonical Scenario below.`,
    `DO NOT contradict ANY IP, CIDR, hostname, interface, VLAN, ASN, vendor command, timestamp, zone, root cause, or remediation.`,
    `CANONICAL SCENARIO:`,
    JSON.stringify(params.canonical),
    params.correctiveFeedback && params.correctiveFeedback.length > 0
      ? `CRITICAL ISSUES TO FIX:\n- ${params.correctiveFeedback.join('\n- ')}`
      : '',
    `Strict Generation & Conciseness Rules:`,
    `- Emit EVERY planned evidenceId (${params.canonical.evidenceRelationships.map((r) => r.evidenceId).join(', ')}) as pure, realistic multiline technical artifacts: EXACTLY 5 to 12 distinct lines per artifact separated by \\n (never 1 line, never >15 lines, under 1400 chars each, zero prose commentary or inline "# Note:" / "// BUG:" spoiler comments inside artifacts). Never emit multi-KB PEM certs, DNSSEC RRSIG base64 dumps, or long JWT/key blobs (truncate any key/cert/signature/token body past ~48 chars with "...").`,
    `- Match exact vendor syntax (Cisco IOS ACLs = wildcard masks; Cisco ASA ACLs = subnet masks; JSON/NDJSON must parse cleanly with JSON.parse).`,
    `- Any cryptographic hash labeled SHA-256, SHA-1, or MD5 MUST use exact valid hex length (64, 40, or 32 hex chars) or append "..." when abbreviated (e.g., sha256: 7a8b9c0d1e2f...).`,
    `- Every IPv4 address, CIDR, hostname, or indicator mentioned in briefing MUST appear verbatim in at least one evidence[] artifact content or topology (never introduce an uncorroborated IP in briefing).`,
    `- Keep text tight and high-signal: briefing 3-4 sentences, objective 2-3 neutral sentences (no spoilers), 3 progressive hints referencing ONLY actual evidence labels/lines (1-2 sentences each; Hint 1/2 must NOT reveal root cause, exact command, or final answer), concise expectedAnswer.`,
    `- Cross-Component Technical Consistency: Ensure title, briefing, topology, configs, logs, hints, rubric, and official solution describe the exact same incident facts (valid CIDR membership, accurate port/protocol pairings, first-match ACL rules matching logged PERMIT/DENY actions, accurate AAA/DNS/TLS/routing/IAM semantics, monotonic UTC timestamps, and official solution fully satisfying every rubric criterion).`,
    `- Strict Evidence Grounding & Fact-vs-Inference Discipline: Every factual claim in incidentSummary, rootCause, supportingEvidence, stepByStepExplanation, expectedAnswer, and rubric MUST trace strictly to player-visible evidence, briefing, objective, or topology. NEVER introduce undisclosed IPs, hostnames, domains, existing config settings/rules, historical monitoring results, prior audit/compliance reports, or unverified attacker actions/compromises as confirmed facts. Clearly separate Observed Evidence (directly shown in artifacts), Technical Analysis (logical conclusions), Potential Impact (conditional phrasing like "could allow..." for unverified consequences), Recommended Remediation (proposed new config/controls), and Verification (future checks). Never treat log absence as definitive proof an event never occurred, and never leak the answer or root cause in the title or briefing.`,
    `- Populate acceptableAlternativeAnswers, 3-4 evaluationCriteria (requiring ONLY evidence-supported facts or valid remediations), rubric (2-4 categories with positive integer weights summing to EXACTLY 100 and valid evidenceRefs), and concise Solution & Analysis fields (2-4 items per array, 1-2 sentences each):`,
    `  1. incidentSummary: concise 2-3 sentence post-investigation summary of Observed Evidence and confirmed findings only (DO NOT copy the raw unresolved briefing or assert unverified downstream breaches).`,
    `  2. rootCause: evidence-supported causal explanation of WHY the incident occurred (distinguishing primary root cause from contributing weaknesses). NEVER put remediation instructions or undisclosed entities in rootCause.`,
    `  3. supportingEvidence: array of { evidenceId, artifactLabel, finding, supportsConclusion } using the exact human-readable label from evidence[] and citing the exact observed line/entry/timestamp/config statement (verify any cited line number exists and matches that exact line; NEVER write raw "ev-1"/"ev-2" inside artifactLabel, finding, or supportsConclusion).`,
    `  4. stepByStepExplanation: 2-4 concise steps showing the logical investigation workflow (triage -> correlation -> finding). Do NOT prefix items with "1." or "Step 1:" and do NOT dump fix steps here.`,
    `  5. containmentSteps: 2-3 immediate actions to limit ongoing damage or exposure (no leading numbers).`,
    `  6. remediationSteps: 2-4 permanent changes correcting the underlying security control failures (no leading numbers; proposed new configs belong here, not claimed as existing evidence).`,
    `  7. recoverySteps: safe restoration steps if needed, or [] if none.`,
    `  8. verificationSteps: 2-3 concrete future post-change checks confirming remediation effectiveness (no leading numbers).`,
    `  9. keyTakeaways: 2-3 complete, transferable cybersecurity lessons (full actionable sentences, NOT 1-3 word topic tags).`,
    `- SELECTION-BASED INVESTIGATION TASKS (MANDATORY — deterministic server-side grading): Emit "selectionTasks" containing ${DYNAMIC_SELECTION_TASK_COUNTS[params.difficulty].min}-${DYNAMIC_SELECTION_TASK_COUNTS[params.difficulty].max} structured investigation questions scaled to ${params.difficulty} difficulty (integer weights summing to EXACTLY 100):`,
    `  * Include BOTH "single_select" (exact 1 correct option) and "multi_select" (>=2 correct options AND >=2 incorrect distractor options).`,
    `  * Every task MUST have 4-8 technically plausible, evidence-correlated options (never generic trivia, never "All of the above"/"None of the above", never duplicate labels, and NEVER leak correctness markers in labels or prompts).`,
    `  * Mark core root-cause and remediation tasks with critical: true so passing requires accurately solving them.`,
    `  * Every option (BOTH correct AND incorrect) MUST include a concise technical "explanation" (>=20 chars) grounded strictly in visible artifacts explaining why that option is correct or incorrect.`,
    `  * Every task must be conclusively answerable from the player-visible evidence artifacts and sound cybersecurity knowledge.`,
    params.canonical.networkTopology && params.canonical.networkTopology.nodes.length >= 2
      ? `- Topology is already anchored by Stage 1; do NOT emit a topology field. (${spec.minArtifacts}-${spec.maxArtifacts} artifacts total.)`
      : `- Neutral topology linked to valid evidenceIds. (${spec.minArtifacts}-${spec.maxArtifacts} artifacts total.)`,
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
    `Solve this incident COLD as a principal network security engineer using ONLY the player-visible data below. Do NOT invent undisclosed facts; flag missing evidence or competing hypotheses.`,
    `Difficulty: ${params.difficulty} | Domain: ${params.domain}${params.environment ? ` | Env: ${params.environment}` : ''}`,
    `Title: ${params.title}`,
    `Briefing:\n${params.briefing}`,
    `Objective:\n${params.objective}`,
    params.topology ? `Topology:\n${JSON.stringify(params.topology)}` : 'Topology: None.',
    `Evidence:\n${params.evidence
      .map(
        (e) =>
          `[${e.id}] ${e.label} (${e.category}${e.sourceDevice ? `, device=${e.sourceDevice}` : ''}):\n${e.content}`
      )
      .join('\n\n')}`,
    `Return concise JSON: (1) exact derivedRootCause strictly from evidence, (2) supportingEvidenceCitations (IDs + key lines), (3) safe proposedRemediation, (4) competingHypotheses & missingInformationGaps, (5) solvableFromEvidenceAlone=true ONLY if conclusively solvable without undisclosed assumptions.`,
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
    incidentSummary?: string;
    rootCause?: string;
    supportingEvidence?: SupportingEvidenceFinding[];
    stepByStepExplanation?: string[];
    containmentSteps?: string[];
    remediationSteps?: string[];
    recoverySteps?: string[];
    verificationSteps?: string[];
    keyTakeaways?: string[];
    defensiveRecommendations?: string[];
  };
  blindSolve: BlindSolveResult;
}): string {
  return [
    `STAGE 3B — INDEPENDENT TECHNICAL ACCURACY, CROSS-EVIDENCE CONSISTENCY & QUALITY GATE AUDIT.`,
    `Act as a skeptical principal network security engineer auditing this challenge holistically.`,
    `Difficulty: ${params.difficulty} | Domain: ${params.candidate.domain}${params.candidate.environment ? ` | Env: ${params.candidate.environment}` : ''}`,
    params.canonical
      ? `CANONICAL CONSTRAINTS (Source of Truth Digest):\n${JSON.stringify(buildCompactCanonicalDigest(params.canonical))}`
      : '',
    `INDEPENDENT BLIND SOLVE (computed without seeing answer/canonical):\n${JSON.stringify({
      derivedRootCause: params.blindSolve.derivedRootCause,
      supportingEvidenceCitations: params.blindSolve.supportingEvidenceCitations,
      proposedRemediation: params.blindSolve.proposedRemediation,
      competingHypotheses: params.blindSolve.competingHypotheses,
      missingInformationGaps: params.blindSolve.missingInformationGaps,
      solvableFromEvidenceAlone: params.blindSolve.solvableFromEvidenceAlone,
      confidence: params.blindSolve.confidence,
    })}`,
    `CHALLENGE UNDER AUDIT:`,
    `Title: ${params.candidate.title}`,
    `Briefing: ${params.candidate.briefing}`,
    `Objective: ${params.candidate.objective}`,
    `Evidence:\n${params.candidate.evidence
      .map((e) => `[${e.id}] ${e.label} (${e.category}):\n${e.content}`)
      .join('\n\n')}`,
    params.candidate.topology ? `Topology: ${JSON.stringify(params.candidate.topology)}` : 'Topology: None',
    `Hints: ${JSON.stringify(params.candidate.hints)}`,
    `Expected Answer: ${params.candidate.expectedAnswer}`,
    params.candidate.acceptableAlternativeAnswers?.length
      ? `Alternatives: ${params.candidate.acceptableAlternativeAnswers.join(' | ')}`
      : '',
    `Criteria: ${params.candidate.evaluationCriteria.join(' | ')}`,
    params.candidate.rubric ? `Rubric: ${JSON.stringify(params.candidate.rubric)}` : '',
    `Explanation: ${params.candidate.explanation}`,
    `Solution & Analysis Sections: ${JSON.stringify({
      incidentSummary: params.candidate.incidentSummary,
      rootCause: params.candidate.rootCause,
      supportingEvidence: params.candidate.supportingEvidence,
      stepByStepExplanation: params.candidate.stepByStepExplanation,
      containmentSteps: params.candidate.containmentSteps,
      remediationSteps: params.candidate.remediationSteps ?? params.candidate.defensiveRecommendations,
      recoverySteps: params.candidate.recoverySteps,
      verificationSteps: params.candidate.verificationSteps,
      keyTakeaways: params.candidate.keyTakeaways,
    })}`,
    `AUDIT ALL 9 MANDATORY CRITERIA (keep rationales concise, <=1 sentence each):`,
    `1. technical_accuracy (vendor/OS syntax, IOS wildcard vs ASA subnet mask, protocols, ports, IPs, routing, ACLs, AAA/IAM, behavior matches config).`,
    `2. evidence_consistency (IPs/hostnames/domains/configs/rule numbers/timestamps/line numbers cited in solution and rubric exist verbatim in player-visible artifacts; NO fabricated historical monitoring/audits; NO contradictions between solution claims and displayed configs; briefing corroborated).`,
    `3. logical_reasoning (rootCause genuinely caused the incident based on evidence—NEVER remediation commands, log-absence fallacies, or unverified hypothetical impacts stated as confirmed facts—and supportingEvidence traces concrete artifact observations accurately without exposing raw ev-N IDs).`,
    `4. question_clarity (unambiguous objective, no self-revealing title/prompt or premature hint spoilers).`,
    `5. answer_correctness (expectedAnswer, rubric, incidentSummary, rootCause, stepByStepExplanation, containmentSteps, remediationSteps, recoverySteps, verificationSteps, and keyTakeaways clearly distinguish observed facts from inferences/potential impact/remediation, never require unavailable evidence, and align with blind solve; record valid alternatives in discoveredValidAlternatives).`,
    `6. challenge_solvability (conclusively derivable from evidence alone).`,
    `7. operational_realism (authentic telemetry & environment).`,
    `8. difficulty_alignment (depth matches ${params.difficulty}).`,
    `9. remediation_effectiveness (valid, safe containment/remediation/recovery/verification commands fixing true root cause without reckless outages; proposed remediation configs do not need to pre-exist in broken evidence).`,
    `Severity: "critical" (wrong technical fact, unsolvable, contradictory evidence, ungrounded IP/domain/config/historical-audit claim, invalid line reference, broken syntax, harmful remediation, wrong answer, unsupported rootCause, or remediation placed in rootCause), "major" (ambiguity, hypothetical impact stated as confirmed fact, missing corroboration, title/briefing spoiler, difficulty mismatch, miscategorized Solution & Analysis sections, or raw ev-N IDs in user-facing labels/prose), "minor" (cosmetic). Use targetSection="solutionAnalysis" for Solution & Analysis semantic defects.`,
    `Set approved=true ONLY if ZERO critical/major issues and confidenceLevel is "high" or "medium".`,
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
    defensiveRecommendations?: string[];
  };
  blockingIssues: QualityIssue[];
  discoveredValidAlternatives?: string[];
}): string {
  const targetedEvidenceIds = new Set(
    params.blockingIssues.map((i) => i.evidenceId).filter((id): id is string => Boolean(id))
  );
  const needsFullEvidenceContext =
    targetedEvidenceIds.size === 0 ||
    params.blockingIssues.some(
      (i) =>
        i.criterion === 'evidence_consistency' ||
        i.criterion === 'challenge_solvability' ||
        i.targetSection === 'briefing' ||
        i.targetSection === 'expectedAnswer' ||
        i.targetSection === 'rubric' ||
        i.targetSection === 'solutionAnalysis'
    );

  const evidenceBlock = params.candidate.evidence
    .map((e) => {
      if (needsFullEvidenceContext || targetedEvidenceIds.has(e.id)) {
        return `[${e.id}] ${e.label} (${e.category}):\n${e.content}`;
      }
      const lineCount = e.content.split('\n').filter((l) => l.trim()).length;
      return `[${e.id}] ${e.label} (${e.category}) — UNAFFECTED (${lineCount} lines; do not patch)`;
    })
    .join('\n\n');

  const includeHints = params.blockingIssues.some(
    (i) =>
      i.targetSection === 'hints' ||
      i.criterion === 'question_clarity' ||
      i.criterion === 'difficulty_alignment'
  );
  const includeRubricAndCriteria =
    Boolean(params.discoveredValidAlternatives && params.discoveredValidAlternatives.length > 0) ||
    params.blockingIssues.some(
      (i) =>
        i.targetSection === 'rubric' ||
        i.targetSection === 'expectedAnswer' ||
        i.targetSection === 'canonical' ||
        i.criterion === 'answer_correctness' ||
        i.criterion === 'challenge_solvability' ||
        i.criterion === 'difficulty_alignment'
    );
  const includeSolutionAnalysis = params.blockingIssues.some(
    (i) =>
      i.targetSection === 'solutionAnalysis' ||
      i.targetSection === 'remediation' ||
      i.targetSection === 'expectedAnswer' ||
      i.targetSection === 'canonical' ||
      i.criterion === 'logical_reasoning' ||
      i.criterion === 'answer_correctness' ||
      i.criterion === 'remediation_effectiveness'
  );

  return [
    `STAGE 4 — TARGETED CORRECTION (Surgical Patch Only).`,
    `Fix EVERY critical and major issue below while preserving unaffected artifacts and 100% alignment with the Canonical Scenario.`,
    `Return ONLY fields that need updating in JSON.`,
    params.canonical
      ? `CANONICAL CONSTRAINTS:\n${JSON.stringify(buildCompactCanonicalDigest(params.canonical))}`
      : '',
    `CURRENT CHALLENGE (${params.difficulty} | ${params.candidate.domain}): ${params.candidate.title}`,
    `Briefing: ${params.candidate.briefing}`,
    `Objective: ${params.candidate.objective}`,
    `Evidence:\n${evidenceBlock}`,
    includeHints ? `Hints: ${JSON.stringify(params.candidate.hints)}` : '',
    `Expected Answer: ${params.candidate.expectedAnswer}`,
    !includeSolutionAnalysis && params.candidate.rootCause
      ? `Root Cause: ${params.candidate.rootCause}`
      : '',
    includeRubricAndCriteria ? `Criteria: ${JSON.stringify(params.candidate.evaluationCriteria)}` : '',
    includeRubricAndCriteria && params.candidate.rubric
      ? `Rubric: ${JSON.stringify(params.candidate.rubric)}`
      : '',
    includeSolutionAnalysis ? `Explanation: ${params.candidate.explanation}` : '',
    includeSolutionAnalysis
      ? `Solution & Analysis: ${JSON.stringify({
          incidentSummary: params.candidate.incidentSummary,
          rootCause: params.candidate.rootCause,
          supportingEvidence: params.candidate.supportingEvidence,
          stepByStepExplanation: params.candidate.stepByStepExplanation,
          containmentSteps: params.candidate.containmentSteps,
          remediationSteps:
            params.candidate.remediationSteps ?? params.candidate.defensiveRecommendations,
          recoverySteps: params.candidate.recoverySteps,
          verificationSteps: params.candidate.verificationSteps,
          keyTakeaways: params.candidate.keyTakeaways,
        })}`
      : '',
    `BLOCKING ISSUES TO RESOLVE:`,
    ...params.blockingIssues.map(
      (issue, idx) =>
        `${idx + 1}. [${issue.severity.toUpperCase()} | ${issue.criterion} | target=${issue.targetSection}${
          issue.evidenceId ? ` (${issue.evidenceId})` : ''
        }]: ${issue.description} -> FIX: ${issue.suggestedFix}`
    ),
    params.discoveredValidAlternatives && params.discoveredValidAlternatives.length > 0
      ? `VALID ALTERNATIVE ANSWERS TO INCORPORATE:\n- ${params.discoveredValidAlternatives.join('\n- ')}`
      : '',
    `Rules: if updating rubric, positive integer weights must sum to EXACTLY 100 with valid evidenceRefs and NEVER require unavailable facts. Format evidencePatches[*].content as 5-12 concise lines separated by \\n (or valid JSON / single-line NDJSON for JSON artifacts). Any hash labeled SHA-256, SHA-1, or MD5 must be full valid hex length (64, 40, or 32 hex chars) or suffixed with "...". When patching an evidence artifact, preserve ALL existing IP addresses, CIDRs, hostnames, ports, timestamps, and indicators referenced by briefing, expectedAnswer, or rootCause. Never delete an IP/CIDR/indicator from briefing/topology/evidence if expectedAnswer, rootCause, or rubric depends on it — corroborate it in evidence instead. Remove any ungrounded IPs, domains, existing config claims, fabricated historical monitoring/audit claims, or out-of-range line references from factual solution sections; frame unverified consequences as potential impact rather than confirmed facts. Keep rootCause strictly causal (never remediation commands), use human-readable artifact labels in supportingEvidence (never raw ev-N IDs), and keep each Solution & Analysis section semantically distinct without leading step numbers.`,
  ]
    .filter(Boolean)
    .join('\n');
}

