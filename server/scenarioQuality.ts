import type { ChallengeDifficulty } from './entitlements';
import type { DynamicEvidenceItem } from './store';
import {
  ALL_DYNAMIC_DOMAINS,
  DYNAMIC_DOMAIN_CATEGORIES,
  LEGACY_DOMAIN_ALIASES,
  resolveCanonicalDynamicDomain,
  type DynamicDomainCategory,
} from '../shared/dynamicDomains';

export type DomainCategoryGroup = DynamicDomainCategory;
export {
  ALL_DYNAMIC_DOMAINS,
  DYNAMIC_DOMAIN_CATEGORIES,
  LEGACY_DOMAIN_ALIASES,
  resolveCanonicalDynamicDomain,
};

export interface DifficultyStandard {
  difficulty: ChallengeDifficulty;
  minArtifacts: number;
  maxArtifacts: number;
  maxArtifactsPrompt: number;
  reserveTokensGenerate: number;
  recommendedSections: readonly string[];
  reasoningGuidance: string;
  distractorGuidance: string;
  operationalGuidance: string;
  includeTopologyRecommended: boolean;
}

export const DIFFICULTY_STANDARDS: Record<ChallengeDifficulty, DifficultyStandard> = {
  Easy: {
    difficulty: 'Easy',
    minArtifacts: 2,
    maxArtifacts: 3,
    maxArtifactsPrompt: 3,
    reserveTokensGenerate: 2600,
    recommendedSections: ['rootCause', 'supportingEvidence', 'remediation'],
    reasoningGuidance:
      'Focus on one clear primary misconfiguration, compromise, or policy flaw with direct correlation across 2 to 3 concise artifacts.',
    distractorGuidance:
      'Include minimal routine baseline entries so beginners can focus on core concepts without heavy noise.',
    operationalGuidance:
      'Require accurate identification of the root cause and a safe primary fix without breaking basic connectivity.',
    includeTopologyRecommended: false,
  },
  Medium: {
    difficulty: 'Medium',
    minArtifacts: 3,
    maxArtifacts: 5,
    maxArtifactsPrompt: 5,
    reserveTokensGenerate: 3400,
    recommendedSections: ['rootCause', 'supportingEvidence', 'containment', 'remediation', 'verification'],
    reasoningGuidance:
      'Require correlating 2+ distinct evidence sources (e.g., device config + syslog + traffic capture) where no single artifact alone gives away the complete picture.',
    distractorGuidance:
      'Include moderate benign operational traffic or routine log noise so the analyst must separate signal from noise.',
    operationalGuidance:
      'Require safe remediation that preserves legitimate production services and includes at least one verification check.',
    includeTopologyRecommended: true,
  },
  Hard: {
    difficulty: 'Hard',
    minArtifacts: 4,
    maxArtifacts: 7,
    maxArtifactsPrompt: 7,
    reserveTokensGenerate: 4400,
    recommendedSections: [
      'rootCause',
      'supportingEvidence',
      'impactAssessment',
      'containment',
      'remediation',
      'verification',
    ],
    reasoningGuidance:
      'Require cross-layer investigation (e.g., routing/ACL + control-plane telemetry + AAA/IAM + syslog) with chained misconfigurations or lateral movement.',
    distractorGuidance:
      'Include realistic plausible distractors (e.g., benign scheduled maintenance, noisy but non-malicious alerts, or secondary misconfigurations) that must be ruled out with evidence.',
    operationalGuidance:
      'Require explicit operational trade-off awareness (preserving critical services, avoiding reckless blanket outages) plus containment, root-cause remediation, and post-change verification.',
    includeTopologyRecommended: true,
  },
  Expert: {
    difficulty: 'Expert',
    minArtifacts: 5,
    maxArtifacts: 10,
    maxArtifactsPrompt: 6,
    reserveTokensGenerate: 5600,
    recommendedSections: [
      'rootCause',
      'supportingEvidence',
      'impactAssessment',
      'containment',
      'remediation',
      'verification',
    ],
    reasoningGuidance:
      'Design a multi-stage enterprise, data center, cloud, or telecom incident requiring deep correlation across 5 to 6 realistic artifacts including vendor configs (Cisco IOS/IOS-XE/IOS-XR, Junos, Linux, firewall, or cloud JSON) with sufficient inline context.',
    distractorGuidance:
      'Include subtle red herrings, configuration drift, and legitimate high-volume operational events so analysts must prove causal links strictly from observed timestamps, IPs, ASNs, hashes, or policies.',
    operationalGuidance:
      'Require prioritized incident containment without cascading service disruption, forensic evidence preservation, vendor-agnostic or accurate vendor-specific remediation, secret/credential rotation where relevant, and concrete verification commands/tests.',
    includeTopologyRecommended: true,
  },
};

export type TopologyNodeType =
  | 'router'
  | 'switch'
  | 'firewall'
  | 'server'
  | 'endpoint'
  | 'segment'
  | 'cloud';

export interface NetworkTopologyNode {
  id: string;
  label: string;
  type: TopologyNodeType;
  ipOrCidr?: string;
  zone?: string;
  role?: string;
  evidenceIds?: string[];
}

export interface NetworkTopologyLink {
  from: string;
  to: string;
  label?: string;
  protocol?: string;
}

export interface NetworkTopologyData {
  summary?: string;
  nodes: NetworkTopologyNode[];
  links: NetworkTopologyLink[];
}

export interface ScenarioRubricCategory {
  category: string;
  weight: number;
  criteria: string;
  evidenceRefs?: string[];
  acceptedAlternatives?: string[];
}

export interface RubricCategoryAssessment {
  category: string;
  scorePercent: number;
  maxWeight: number;
  assessment: 'strong' | 'partial' | 'missing' | 'incorrect';
  rationale: string;
}

export interface ScenarioQualityCandidate {
  title: string;
  domain: string;
  difficulty: ChallengeDifficulty;
  incidentId?: string;
  environment?: string;
  severity?: 'Low' | 'Medium' | 'High' | 'Critical';
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  hints: [string, string, string];
  expectedAnswer: string;
  evaluationCriteria: string[];
  rubric?: ScenarioRubricCategory[];
  topology?: NetworkTopologyData | null;
  explanation: string;
}

export interface ScenarioQualityValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  sanitizedTopology: NetworkTopologyData | null;
}

const TOPOLOGY_SPOILER_PATTERN =
  /\b(compromised|malicious|attacker|infected|pwned|hacked|patient\s*zero|rogue|backdoored|evil|c2\s*victim)\b/i;

export const EVIDENCE_LABEL_SPOILER_PATTERN =
  /(?:\(\s*(?:distractor|operational\s+noise|benign(?:\s+noise)?|red\s+herring|decoy|root\s+cause|exploit|primary\s+defect)\s*\)|\b(?:malicious|attacker(?:'s)?|backdoored|compromised|rogue)\s+(?:pod|manifest|host|script|payload|implant|beacon)\b)/i;

export const EVIDENCE_CONTENT_SPOILER_PATTERN =
  /(?:(?:^|\n)\s*(?:#|\/\/|;|!)\s*(?:BUG|Notice|Note|Spoiler|Hint)\s*:|\(Drift:\s*should\s+be|\bWait\s*[—-]\s*inspect\b)/i;

const PLACEHOLDER_PATTERN =
  /(?:\bTODO\b|\bTBD\b|<insert\b|\[\s*placeholder\s*\]|lorem ipsum|example_log_here)/i;

const PRIVATE_LEAK_MARKER_PATTERN =
  /(?:EXPECTED\s+ANSWER\s*:|GRADING\s+RUBRIC\s*:|PRIVATE\s+SOLUTION\s*:|MODEL\s+ANSWER\s*:)/i;

const ALLOWED_NODE_TYPES = new Set<TopologyNodeType>([
  'router',
  'switch',
  'firewall',
  'server',
  'endpoint',
  'segment',
  'cloud',
]);

function isValidIpv4AndCidrToken(ipStr: string, prefixStr?: string): boolean {
  const octets = ipStr.split('.');
  if (octets.length !== 4) return false;
  for (const part of octets) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return false;
  }
  if (prefixStr !== undefined) {
    const prefix = Number(prefixStr);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  }
  return true;
}

function scanTextForTechnicalInconsistencies(text: string, sourceLabel: string, errors: string[], warnings: string[]) {
  // 1. Check IPv4, CIDR notation, and firewall IP/port notation (skip version strings like v1.2.3.4 or OIDs like 1.3.6.1.4)
  const ipCidrRegex = /(?<![\w.])(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\/(\d{1,5}))?(?![.\d])/g;
  let match: RegExpExecArray | null;
  while ((match = ipCidrRegex.exec(text)) !== null) {
    const idx = match.index;
    const preceding = text.slice(Math.max(0, idx - 16), idx).toLowerCase();
    if (/(?:v|ver|version|release|oid|iso|rfc)\s*[:=]?\s*$/.test(preceding)) {
      continue;
    }
    const [, ipPart, suffixPart] = match;
    const lineStart = text.lastIndexOf('\n', idx) + 1;
    const lineEndIdx = text.indexOf('\n', idx);
    const currentLine = text.slice(lineStart, lineEndIdx === -1 ? text.length : lineEndIdx);
    const beforeOnLine = text.slice(lineStart, idx);

    const isFirewallLogLine =
      /%(?:ASA|FTD|PIX|FWSM)-\d+-\d+/i.test(currentLine) ||
      /\b(?:Built|Teardown|Deny|Permitted)\b.*\b(?:tcp|udp|icmp|connection|translation)\b/i.test(currentLine);
    const zoneMatch = beforeOnLine.match(/(?:^|\s)([a-z][a-z0-9_.-]*):$/i);
    const hasZoneColonPrefix =
      Boolean(zoneMatch) &&
      !/^(?:prefix|subnet|cidr|network|net|route|mask|block|range)$/i.test(zoneMatch![1]);
    const isParenthesizedFirewallEndpoint =
      isFirewallLogLine &&
      beforeOnLine.trimEnd().endsWith('(') &&
      text.slice(idx + match[0].length).startsWith(')');
    const isFirewallIpPortToken =
      suffixPart !== undefined &&
      (hasZoneColonPrefix ||
        isParenthesizedFirewallEndpoint ||
        (isFirewallLogLine && /\b(?:src|dst|for|to|from|faddr|gaddr|laddr)\s+$/i.test(beforeOnLine)));

    if (isFirewallIpPortToken) {
      if (!isValidIpv4AndCidrToken(ipPart, undefined)) {
        errors.push(`${sourceLabel} contains invalid IPv4 address "${ipPart}".`);
      } else {
        const portNum = Number(suffixPart);
        if (!Number.isInteger(portNum) || portNum < 0 || portNum > 65535) {
          errors.push(
            `${sourceLabel} contains invalid firewall transport port "${match[0]}".`
          );
        }
      }
      continue;
    }

    if (!isValidIpv4AndCidrToken(ipPart, suffixPart)) {
      errors.push(
        `${sourceLabel} contains invalid IPv4/CIDR value "${match[0]}".`
      );
    }
  }

  // 2. Check explicit TCP/UDP port numbers > 65535 and well-known protocol/port transport mismatches
  const portRegex = /\b(?:tcp|udp|port|dport|sport|dstport|srcport)[\s/:=]+(\d{1,7})\b/gi;
  while ((match = portRegex.exec(text)) !== null) {
    const portNum = Number(match[1]);
    if (Number.isFinite(portNum) && (portNum < 0 || portNum > 65535)) {
      errors.push(`${sourceLabel} contains invalid transport port number "${match[0]}".`);
    }
  }

  const protocolPortMismatches: Array<{ pattern: RegExp; reason: string }> = [
    { pattern: /\budp[\s/:]+49\b/i, reason: 'TACACS+ uses TCP/49, not UDP/49' },
    { pattern: /\budp[\s/:]+179\b/i, reason: 'BGP uses TCP/179, not UDP/179' },
    { pattern: /\budp[\s/:]+22\b/i, reason: 'SSH uses TCP/22, not UDP/22' },
    { pattern: /\btcp[\s/:]+161\b/i, reason: 'SNMP polling uses UDP/161, not TCP/161' },
    { pattern: /\btcp[\s/:]+123\b/i, reason: 'NTP uses UDP/123, not TCP/123' },
    { pattern: /\budp[\s/:]+6514\b/i, reason: 'Syslog over TLS (RFC 5425) uses TCP/6514, not UDP/6514' },
    { pattern: /\budp[\s/:]+445\b/i, reason: 'SMB uses TCP/445, not UDP/445' },
  ];
  for (const check of protocolPortMismatches) {
    if (check.pattern.test(text)) {
      errors.push(`${sourceLabel} contains a transport protocol/port mismatch (${check.reason}).`);
    }
  }

  // 3. Check explicitly labeled cryptographic hash lengths (unless intentionally truncated with ...)
  const sha256Regex = /\bsha-?256\s*[:=]\s*([0-9a-fA-F]{8,128})(\.\.\.|…)?/gi;
  while ((match = sha256Regex.exec(text)) !== null) {
    const [, hexVal, ellipsis] = match;
    if (!ellipsis && hexVal.length !== 64) {
      errors.push(
        `${sourceLabel} labels "${hexVal}" as SHA-256, but length is ${hexVal.length} hex chars instead of 64.`
      );
    }
  }

  const sha1Regex = /\bsha-?1\s*[:=]\s*([0-9a-fA-F]{8,128})(\.\.\.|…)?/gi;
  while ((match = sha1Regex.exec(text)) !== null) {
    const [, hexVal, ellipsis] = match;
    if (!ellipsis && hexVal.length !== 40) {
      errors.push(
        `${sourceLabel} labels "${hexVal}" as SHA-1, but length is ${hexVal.length} hex chars instead of 40.`
      );
    }
  }

  const md5Regex = /\bmd5\s*[:=]\s*([0-9a-fA-F]{8,128})(\.\.\.|…)?/gi;
  while ((match = md5Regex.exec(text)) !== null) {
    const [, hexVal, ellipsis] = match;
    if (!ellipsis && hexVal.length !== 32) {
      errors.push(
        `${sourceLabel} labels "${hexVal}" as MD5, but length is ${hexVal.length} hex chars instead of 32.`
      );
    }
  }

  // 4. Check ISO-8601 timestamps for impossible calendar/time values
  const isoRegex = /\b(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;
  while ((match = isoRegex.exec(text)) !== null) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    const valid =
      year >= 2000 &&
      year <= 2099 &&
      month >= 1 &&
      month <= 12 &&
      day >= 1 &&
      day <= 31 &&
      hour <= 23 &&
      minute <= 59 &&
      second <= 59;
    if (!valid) {
      errors.push(`${sourceLabel} contains invalid timestamp "${match[0]}".`);
    }
  }

  // 5. Check explicitly labeled Base64 strings
  const b64Regex = /\bbase64\s*[:=]\s*([A-Za-z0-9+/=_-]{8,256})\b/gi;
  while ((match = b64Regex.exec(text)) !== null) {
    const token = match[1];
    if (token.length % 4 === 1 || !/^[A-Za-z0-9+/=_-]+$/.test(token)) {
      warnings.push(`${sourceLabel} contains suspicious Base64 token "${token}".`);
    }
  }

  // 6. Placeholder check
  if (PLACEHOLDER_PATTERN.test(text)) {
    errors.push(`${sourceLabel} contains unresolved placeholder text.`);
  }
}

export function sanitizeAndValidateTopology(
  topology: NetworkTopologyData | null | undefined,
  validEvidenceIds: Set<string>,
  errors: string[],
  warnings: string[]
): NetworkTopologyData | null {
  if (!topology || !Array.isArray(topology.nodes) || topology.nodes.length < 2) {
    return null;
  }

  const nodeIds = new Set<string>();
  const cleanNodes: NetworkTopologyNode[] = [];

  for (const rawNode of topology.nodes.slice(0, 12)) {
    const id = typeof rawNode.id === 'string' ? rawNode.id.trim().slice(0, 40) : '';
    const label = typeof rawNode.label === 'string' ? rawNode.label.trim().slice(0, 64) : '';
    const type: TopologyNodeType = ALLOWED_NODE_TYPES.has(rawNode.type) ? rawNode.type : 'server';
    if (!id || !label || nodeIds.has(id)) {
      warnings.push(`Skipped invalid or duplicate topology node "${id || label}".`);
      continue;
    }

    const spoilerText = `${label} ${rawNode.role ?? ''} ${rawNode.zone ?? ''}`;
    if (TOPOLOGY_SPOILER_PATTERN.test(spoilerText)) {
      errors.push(
        `Topology node "${label}" leaks compromise status via spoiler wording; node metadata must stay neutral.`
      );
      continue;
    }

    const cleanEvidenceIds = Array.isArray(rawNode.evidenceIds)
      ? rawNode.evidenceIds.filter((evId) => typeof evId === 'string' && validEvidenceIds.has(evId))
      : [];

    nodeIds.add(id);
    cleanNodes.push({
      id,
      label,
      type,
      ipOrCidr: typeof rawNode.ipOrCidr === 'string' ? rawNode.ipOrCidr.trim().slice(0, 48) : undefined,
      zone: typeof rawNode.zone === 'string' ? rawNode.zone.trim().slice(0, 48) : undefined,
      role: typeof rawNode.role === 'string' ? rawNode.role.trim().slice(0, 80) : undefined,
      evidenceIds: cleanEvidenceIds,
    });
  }

  if (cleanNodes.length < 2) {
    return null;
  }

  const cleanLinks: NetworkTopologyLink[] = [];
  for (const rawLink of Array.isArray(topology.links) ? topology.links.slice(0, 20) : []) {
    if (
      typeof rawLink.from === 'string' &&
      typeof rawLink.to === 'string' &&
      nodeIds.has(rawLink.from) &&
      nodeIds.has(rawLink.to) &&
      rawLink.from !== rawLink.to
    ) {
      cleanLinks.push({
        from: rawLink.from,
        to: rawLink.to,
        label: typeof rawLink.label === 'string' ? rawLink.label.trim().slice(0, 48) : undefined,
        protocol: typeof rawLink.protocol === 'string' ? rawLink.protocol.trim().slice(0, 32) : undefined,
      });
    }
  }

  const summary =
    typeof topology.summary === 'string' && !TOPOLOGY_SPOILER_PATTERN.test(topology.summary)
      ? topology.summary.trim().slice(0, 240)
      : undefined;

  return {
    summary,
    nodes: cleanNodes,
    links: cleanLinks,
  };
}

export function validateScenarioQuality(
  candidate: ScenarioQualityCandidate,
  opts?: { enforceDifficultyArtifactBounds?: boolean }
): ScenarioQualityValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const spec = DIFFICULTY_STANDARDS[candidate.difficulty] ?? DIFFICULTY_STANDARDS.Medium;

  // 1. Core schema presence
  if (!candidate.title.trim()) errors.push('Scenario title is empty.');
  if (!candidate.briefing.trim()) {
    errors.push('Scenario briefing is empty.');
  }
  if (!candidate.objective.trim()) {
    errors.push('Scenario objective is missing.');
  }
  if (!candidate.expectedAnswer.trim()) {
    errors.push('Private expectedAnswer is missing.');
  }
  if (!Array.isArray(candidate.evaluationCriteria) || candidate.evaluationCriteria.length < 2) {
    errors.push('At least 2 evaluation criteria are required.');
  }
  if (!Array.isArray(candidate.hints) || candidate.hints.length !== 3 || candidate.hints.some((h) => !h.trim())) {
    errors.push('Exactly 3 non-empty progressive hints are required.');
  }

  // 2. Evidence artifact count & uniqueness (enforced consistently for all difficulties)
  const evidence = Array.isArray(candidate.evidence) ? candidate.evidence : [];
  const enforceBounds = opts?.enforceDifficultyArtifactBounds ?? true;
  const minArtifacts = enforceBounds ? spec.minArtifacts : 2;
  const maxArtifacts = spec.maxArtifacts;

  if (evidence.length < minArtifacts || evidence.length > maxArtifacts) {
    errors.push(
      `${candidate.difficulty} scenarios require ${minArtifacts} to ${maxArtifacts} evidence artifacts (received ${evidence.length}).`
    );
  }

  const evidenceIdSet = new Set<string>();
  const publicCorpusParts = [candidate.briefing, candidate.objective];

  for (let idx = 0; idx < evidence.length; idx++) {
    const ev = evidence[idx];
    const evTag = `Evidence[${idx + 1}] (${ev.id || 'no-id'})`;
    if (!ev.id || !ev.id.trim()) {
      errors.push(`${evTag} is missing a stable ID.`);
    } else if (evidenceIdSet.has(ev.id)) {
      errors.push(`Duplicate evidence ID "${ev.id}".`);
    } else {
      evidenceIdSet.add(ev.id);
    }

    if (!ev.label || !ev.label.trim()) {
      errors.push(`${evTag} is missing a label.`);
    } else if (EVIDENCE_LABEL_SPOILER_PATTERN.test(ev.label)) {
      errors.push(
        `${evTag} label "${ev.label}" contains editorial spoiler wording (e.g., Distractor/Operational Noise/Malicious); evidence labels must stay neutral.`
      );
    }
    if (!ev.category || !ev.category.trim()) errors.push(`${evTag} is missing a category.`);
    if (!ev.content || !ev.content.trim()) {
      errors.push(`${evTag} content is empty.`);
    }

    publicCorpusParts.push(ev.content);
    scanTextForTechnicalInconsistencies(ev.content, evTag, errors, warnings);
    if (EVIDENCE_CONTENT_SPOILER_PATTERN.test(ev.content)) {
      errors.push(
        `${evTag} contains an inline editorial spoiler comment (e.g., # Note: / // BUG:); evidence must present raw technical telemetry only.`
      );
    }
  }

  scanTextForTechnicalInconsistencies(candidate.briefing, 'Briefing', errors, warnings);
  if (EVIDENCE_CONTENT_SPOILER_PATTERN.test(candidate.briefing)) {
    errors.push('Briefing contains an inline editorial spoiler marker.');
  }
  scanTextForTechnicalInconsistencies(candidate.expectedAnswer, 'ExpectedAnswer', errors, warnings);

  // 3. Solution leakage check inside public text
  const publicCorpus = publicCorpusParts.join('\n');
  if (PRIVATE_LEAK_MARKER_PATTERN.test(publicCorpus)) {
    errors.push('Public scenario text contains private grading/solution markers.');
  }
  const normalizedExpected = candidate.expectedAnswer.trim().toLowerCase();
  if (normalizedExpected.length >= 40 && publicCorpus.toLowerCase().includes(normalizedExpected)) {
    errors.push('Private expectedAnswer appears verbatim inside public scenario briefing or evidence.');
  }

  // 4. Structured rubric grounding check (mandatory for all newly generated scenarios)
  if (!Array.isArray(candidate.rubric) || candidate.rubric.length < 2 || candidate.rubric.length > 6) {
    errors.push(
      `A complete structured rubric with 2 to 6 categories is required (received ${
        Array.isArray(candidate.rubric) ? candidate.rubric.length : 0
      }).`
    );
  } else {
    let totalWeight = 0;
    const seenCategories = new Set<string>();
    for (let idx = 0; idx < candidate.rubric.length; idx++) {
      const item = candidate.rubric[idx];
      const catName = typeof item.category === 'string' ? item.category.trim() : '';
      const catKey = catName.toLowerCase();
      const criteriaText = typeof item.criteria === 'string' ? item.criteria.trim() : '';

      if (!catName || !criteriaText) {
        errors.push(`Rubric entry #${idx + 1} is missing a valid category or criteria.`);
      } else if (seenCategories.has(catKey)) {
        errors.push(`Duplicate rubric category "${catName}".`);
      } else {
        seenCategories.add(catKey);
      }

      if (!Number.isInteger(item.weight) || item.weight <= 0 || item.weight > 100) {
        errors.push(`Rubric category "${catName || `#${idx + 1}`}" must have a positive integer weight (1-100).`);
      } else {
        totalWeight += item.weight;
      }

      const refs = Array.isArray(item.evidenceRefs)
        ? item.evidenceRefs.map((ref) => (typeof ref === 'string' ? ref.trim() : '')).filter(Boolean)
        : [];
      if (refs.length === 0) {
        errors.push(
          `Rubric category "${catName || `#${idx + 1}`}" must reference at least one evidence artifact ID.`
        );
      } else {
        for (const refId of refs) {
          if (!evidenceIdSet.has(refId)) {
            errors.push(
              `Rubric category "${catName || `#${idx + 1}`}" references unknown evidence ID "${refId}".`
            );
          }
        }
      }
    }
    if (totalWeight !== 100) {
      errors.push(`Rubric category weights must total exactly 100% (received ${totalWeight}%).`);
    }
  }

  // 5. Topology validation & spoiler check
  const sanitizedTopology = sanitizeAndValidateTopology(
    candidate.topology,
    evidenceIdSet,
    errors,
    warnings
  );

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    sanitizedTopology,
  };
}

export type AuthoritativeResultStatus = 'correct' | 'partially_correct' | 'incorrect';

export function deriveStatusFromScorePercent(scorePercent: number): {
  scorePercent: number;
  resultStatus: AuthoritativeResultStatus;
  correct: boolean;
} {
  const clamped = Number.isFinite(scorePercent)
    ? Math.min(100, Math.max(0, Math.round(scorePercent)))
    : 0;
  const resultStatus: AuthoritativeResultStatus =
    clamped >= 80 ? 'correct' : clamped >= 25 ? 'partially_correct' : 'incorrect';
  return {
    scorePercent: clamped,
    resultStatus,
    correct: resultStatus === 'correct',
  };
}

export function isValidStoredRubric(rubric: ScenarioRubricCategory[] | undefined): rubric is ScenarioRubricCategory[] {
  if (!Array.isArray(rubric) || rubric.length === 0) return false;
  const seen = new Set<string>();
  let totalWeight = 0;
  for (const item of rubric) {
    const key = typeof item.category === 'string' ? item.category.trim().toLowerCase() : '';
    if (!key || seen.has(key)) return false;
    if (!Number.isInteger(item.weight) || item.weight <= 0 || item.weight > 100) return false;
    seen.add(key);
    totalWeight += item.weight;
  }
  return totalWeight === 100;
}

export interface AuthoritativeRubricEvalResult {
  valid: boolean;
  errors: string[];
  scorePercent: number;
  resultStatus: AuthoritativeResultStatus;
  correct: boolean;
  rubricBreakdown?: RubricCategoryAssessment[];
  usedStoredRubric: boolean;
}

/**
 * Validates evaluator category assessments against the stored scenario rubric
 * and computes the server-authoritative weighted score, status, and breakdown.
 * Maintains backward compatibility for legacy sessions that predate stored rubrics.
 */
export function computeAuthoritativeRubricEvaluation(params: {
  storedRubric?: ScenarioRubricCategory[];
  rawBreakdown?: RubricCategoryAssessment[];
  fallbackScorePercent: number;
}): AuthoritativeRubricEvalResult {
  const { storedRubric, rawBreakdown, fallbackScorePercent } = params;

  // Backward-compatible path for legacy sessions stored without a structured 100%-weight rubric
  if (!isValidStoredRubric(storedRubric)) {
    const derived = deriveStatusFromScorePercent(fallbackScorePercent);
    const cleanedBreakdown =
      Array.isArray(rawBreakdown) && rawBreakdown.length > 0 ? rawBreakdown : undefined;
    return {
      valid: true,
      errors: [],
      scorePercent: derived.scorePercent,
      resultStatus: derived.resultStatus,
      correct: derived.correct,
      rubricBreakdown: cleanedBreakdown,
      usedStoredRubric: false,
    };
  }

  const errors: string[] = [];
  if (!Array.isArray(rawBreakdown) || rawBreakdown.length === 0) {
    return {
      valid: false,
      errors: ['Evaluator response omitted required rubricBreakdown assessments for the stored rubric.'],
      scorePercent: 0,
      resultStatus: 'incorrect',
      correct: false,
      usedStoredRubric: true,
    };
  }

  const storedByKey = new Map<string, ScenarioRubricCategory>();
  for (const cat of storedRubric) {
    storedByKey.set(cat.category.trim().toLowerCase(), cat);
  }

  const matchedByKey = new Map<string, RubricCategoryAssessment>();
  for (const item of rawBreakdown) {
    const rawCategory = typeof item.category === 'string' ? item.category.trim() : '';
    const key = rawCategory.toLowerCase();
    const stored = storedByKey.get(key);
    if (!stored) {
      errors.push(`Evaluator returned unknown rubric category "${rawCategory || '(empty)'}".`);
      continue;
    }
    if (matchedByKey.has(key)) {
      errors.push(`Evaluator returned duplicate assessment for rubric category "${stored.category}".`);
      continue;
    }
    const rawCatScore = Number(item.scorePercent);
    if (!Number.isFinite(rawCatScore)) {
      errors.push(`Evaluator returned invalid scorePercent for rubric category "${stored.category}".`);
      continue;
    }
    const clampedCatScore = Math.min(100, Math.max(0, Math.round(rawCatScore)));
    const rationale = typeof item.rationale === 'string' ? item.rationale.trim() : '';
    if (!rationale) {
      errors.push(`Evaluator omitted rationale for rubric category "${stored.category}".`);
      continue;
    }

    const assessment: RubricCategoryAssessment['assessment'] =
      clampedCatScore >= 80
        ? 'strong'
        : clampedCatScore >= 25
        ? 'partial'
        : item.assessment === 'incorrect'
        ? 'incorrect'
        : 'missing';

    matchedByKey.set(key, {
      category: stored.category,
      scorePercent: clampedCatScore,
      maxWeight: stored.weight,
      assessment,
      rationale,
    });
  }

  for (const stored of storedRubric) {
    const key = stored.category.trim().toLowerCase();
    if (!matchedByKey.has(key)) {
      errors.push(`Evaluator omitted required rubric category "${stored.category}".`);
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      scorePercent: 0,
      resultStatus: 'incorrect',
      correct: false,
      usedStoredRubric: true,
    };
  }

  const orderedBreakdown: RubricCategoryAssessment[] = storedRubric.map(
    (stored) => matchedByKey.get(stored.category.trim().toLowerCase())!
  );
  const weightedSum = orderedBreakdown.reduce(
    (sum, item) => sum + item.scorePercent * item.maxWeight,
    0
  );
  const derived = deriveStatusFromScorePercent(weightedSum / 100);

  return {
    valid: true,
    errors: [],
    scorePercent: derived.scorePercent,
    resultStatus: derived.resultStatus,
    correct: derived.correct,
    rubricBreakdown: orderedBreakdown,
    usedStoredRubric: true,
  };
}

// Deterministic reference scenarios across all 4 difficulties for automated QA & grading regression tests
export const DETERMINISTIC_REFERENCE_SCENARIOS: Record<ChallengeDifficulty, ScenarioQualityCandidate> = {
  Easy: {
    title: 'Unauthorized TACACS+ Fallback to Local Weak Admin',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Easy',
    incidentId: 'INC-REF-E01',
    environment: 'Enterprise Branch Router (Cisco IOS-XE)',
    severity: 'Medium',
    briefing:
      'Fictional training scenario: Network engineers reported unexpected privilege level 15 logins on branch router BR-RTR-01 during a brief AAA link flap.',
    objective:
      'Identify the AAA misconfiguration enabling unauthorized local privilege-15 logins and specify the safe remediation.',
    evidence: [
      {
        id: 'ev-1',
        label: 'BR-RTR-01 Running AAA Config',
        category: 'Cisco IOS-XE Config',
        content: [
          'aaa new-model',
          'aaa authentication login default group tacacs+ none',
          'aaa authorization exec default group tacacs+ none',
          'tacacs server CORP-ISE-01',
          ' address ipv4 10.10.50.10',
          'line vty 0 4',
          ' transport input ssh',
          ' login authentication default',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'BR-RTR-01 Syslog Auth Events',
        category: 'Syslog',
        content: [
          '2026-12-10T09:14:02Z BR-RTR-01 %AAA-4-SERV_UNREACH: TACACS+ server 10.10.50.10 unreachable',
          '2026-12-10T09:14:18Z BR-RTR-01 %SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: ops_temp] [Source: 198.51.100.22] [method: none]',
        ].join('\n'),
      },
    ],
    hints: [
      'Inspect the fallback method listed at the end of the aaa authentication and authorization lines.',
      'When CORP-ISE-01 became unreachable, the router fell back to method "none" instead of "local".',
      'Replace "none" with "local" using a strong break-glass secret and restrict VTY access with an access-class ACL.',
    ],
    expectedAnswer:
      'AAA authentication and authorization default lists use fallback method "none", allowing unauthenticated VTY logins when TACACS+ 10.10.50.10 is unreachable. Replace "none" with "local" backed by an encrypted break-glass account and apply a VTY management ACL.',
    evaluationCriteria: [
      'Identify the "group tacacs+ none" fallback misconfiguration on BR-RTR-01.',
      'Correlate the TACACS+ unreachable syslog event with the method: none login from 198.51.100.22.',
      'Recommend replacing "none" with "local" (strong scrypt/type-9 secret) and restricting VTY source IPs.',
    ],
    rubric: [
      {
        category: 'Root-cause identification',
        weight: 40,
        criteria: 'Identifies "group tacacs+ none" fallback granting unauthenticated access during TACACS+ outage.',
        evidenceRefs: ['ev-1', 'ev-2'],
      },
      {
        category: 'Remediation & hardening',
        weight: 60,
        criteria: 'Replaces fallback "none" with "local", secures break-glass credentials, and restricts VTY management plane.',
        evidenceRefs: ['ev-1'],
        acceptedAlternatives: ['Dedicated out-of-band console fallback with local-case or secondary TACACS+ server'],
      },
    ],
    explanation:
      'Using "none" as an AAA fallback bypasses authentication whenever the TACACS+ server is unreachable.',
  },
  Medium: {
    title: 'BGP Route Leak Without Prefix-List Filtering',
    domain: 'Routing Security and BGP',
    difficulty: 'Medium',
    incidentId: 'INC-REF-M01',
    environment: 'Enterprise Dual-Homed WAN Edge (AS65100)',
    severity: 'High',
    briefing:
      'Fictional training scenario: Traffic between two ISP uplinks suddenly transited through our enterprise edge router EDGE-R1, saturating WAN bandwidth.',
    objective:
      'Determine why AS65100 became a transit AS, identify the leaked prefix behavior from the BGP table, and provide safe remediation plus verification steps.',
    evidence: [
      {
        id: 'ev-1',
        label: 'EDGE-R1 BGP Configuration',
        category: 'Cisco IOS-XE Config',
        content: [
          'router bgp 65100',
          ' bgp router-id 192.0.2.1',
          ' neighbor 198.51.100.1 remote-as 64501',
          ' neighbor 203.0.113.1 remote-as 64502',
          ' address-family ipv4 unicast',
          '  network 192.0.2.0 mask 255.255.255.0',
          '  neighbor 198.51.100.1 activate',
          '  neighbor 203.0.113.1 activate',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Advertised Routes to AS64502',
        category: 'BGP Telemetry',
        content: [
          'show bgp ipv4 unicast neighbors 203.0.113.1 advertised-routes',
          '*> 192.0.2.0/24      0.0.0.0         0 32768 i',
          '*> 198.51.100.0/24   198.51.100.1    0 64501 i',
          '*> 203.0.113.128/25  198.51.100.1    0 64501 64509 i',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'WAN Interface Utilization Log',
        category: 'Syslog',
        content: [
          '2026-12-10T11:02:10Z EDGE-R1 %BGP-5-ADJCHANGE: neighbor 203.0.113.1 Up',
          '2026-12-10T11:02:45Z EDGE-R1 %IF-4-HIGH_UTIL: Gi0/0/1 outbound 98% (transit flows AS64501 -> AS64502)',
        ].join('\n'),
      },
    ],
    hints: [
      'Inspect what routes EDGE-R1 is advertising outbound to neighbor 203.0.113.1 (AS64502).',
      'EDGE-R1 has no outbound prefix-list or as-path access-list filtering, so it re-advertises AS64501 prefixes to AS64502.',
      'Apply an outbound prefix-list permitting only 192.0.2.0/24 (and AS-path ^$) to both eBGP peers, then clear bgp soft out.',
    ],
    expectedAnswer:
      'EDGE-R1 lacks outbound eBGP route filtering (prefix-list / route-map / AS-path ^$), re-advertising routes learned from AS64501 to AS64502 and turning AS65100 into an unintended transit AS. Apply outbound prefix-lists permitting only local 192.0.2.0/24 (and/or AS-path ^$), perform soft outbound reset, and verify advertised-routes.',
    evaluationCriteria: [
      'Identify missing outbound eBGP route filtering causing transit route leak.',
      'Cite ev-2 showing AS64501 prefixes advertised to AS64502.',
      'Provide safe remediation using prefix-list/route-map or AS-path ^$ plus soft reset (not hard session tear-down if avoidable).',
      'Include verification command (show bgp neighbors advertised-routes).',
    ],
    rubric: [
      { category: 'Root-cause identification', weight: 30, criteria: 'Identifies BGP route leak due to missing outbound eBGP policy.', evidenceRefs: ['ev-1', 'ev-2'] },
      { category: 'Evidence interpretation', weight: 20, criteria: 'Cites leaked AS64501 prefixes in advertised-routes and link saturation.', evidenceRefs: ['ev-2', 'ev-3'] },
      { category: 'Remediation', weight: 35, criteria: 'Applies outbound prefix-list (192.0.2.0/24 only) and/or AS-path ^$ filter with soft outbound reset.', evidenceRefs: ['ev-1'], acceptedAlternatives: ['Junos export policy matching protocol static/direct or local prefix-list', 'RPKI ROV + strict export policy'] },
      { category: 'Verification & prevention', weight: 15, criteria: 'Verifies advertised routes and enforces max-prefix / no-export protections.', evidenceRefs: ['ev-2'] },
    ],
    topology: {
      summary: 'Dual-homed enterprise edge AS65100 peered with two upstream ISPs.',
      nodes: [
        { id: 'isp1', label: 'ISP-A (AS64501)', type: 'router', ipOrCidr: '198.51.100.1', zone: 'Upstream WAN', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'edge1', label: 'EDGE-R1 (AS65100)', type: 'router', ipOrCidr: '192.0.2.1', zone: 'Edge', evidenceIds: ['ev-1', 'ev-2', 'ev-3'] },
        { id: 'isp2', label: 'ISP-B (AS64502)', type: 'router', ipOrCidr: '203.0.113.1', zone: 'Upstream WAN', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'isp1', to: 'edge1', label: 'eBGP', protocol: 'TCP/179' },
        { from: 'edge1', to: 'isp2', label: 'eBGP', protocol: 'TCP/179' },
      ],
    },
    explanation: 'Without explicit outbound eBGP filters, a dual-homed router advertises routes learned from one ISP to the other.',
  },
  Hard: {
    title: 'Cross-VRF Route Target Leak Exposing Management Plane',
    domain: 'VLAN and VRF Segmentation',
    difficulty: 'Hard',
    incidentId: 'INC-REF-H01',
    environment: 'Data Center Spine-Leaf MPLS/VRF Fabric (Junos & Linux)',
    severity: 'Critical',
    briefing:
      'Fictional training scenario: Following a change window, a guest tenant workload in VRF-GUEST reached SSH on an out-of-band management server in VRF-MGMT while routine monitoring alerts also fired on VRF-APP.',
    objective:
      'Correlate VRF route-target policies, BGP EVPN/VPNv4 tables, firewall logs, and syslog to isolate the root cause, rule out benign noise, contain safely without disrupting VRF-APP, and verify isolation.',
    evidence: [
      {
        id: 'ev-1',
        label: 'PE-LEAF-01 VRF Config (Junos)',
        category: 'Junos Config',
        content: [
          'routing-instances {',
          '  VRF-GUEST { instance-type vrf; route-distinguisher 65200:100; vrf-import IMP-GUEST; vrf-export EXP-GUEST; }',
          '  VRF-MGMT  { instance-type vrf; route-distinguisher 65200:999; vrf-import IMP-MGMT; vrf-export EXP-MGMT; }',
          '}',
          'policy-options {',
          '  policy-statement IMP-GUEST { term allow { from community [ RT-GUEST RT-MGMT ]; then accept; } }',
          '  policy-statement IMP-MGMT  { term allow { from community [ RT-MGMT RT-GUEST ]; then accept; } }',
          '}',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'PE-LEAF-01 VRF Routing Table',
        category: 'Routing Table',
        content: [
          'VRF-GUEST.inet.0:',
          '10.250.99.0/24  *[BGP/170] from 10.255.0.2 (imported via community RT-MGMT)',
          '10.100.10.0/24  *[Direct/0] via irb.100',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'MGMT Bastion Auth Log',
        category: 'Linux Auth Log',
        content: [
          '2026-12-10T14:05:12Z mgmt-bastion sshd[4412]: Failed password for admin from 10.100.10.54 port 53210 ssh2',
          '2026-12-10T14:05:19Z mgmt-bastion sshd[4418]: Accepted publickey for netops from 10.250.99.12 port 49102 ssh2',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'VRF-APP Health Monitor',
        category: 'Syslog',
        content: [
          '2026-12-10T14:04:55Z app-gw-01 prometheus[910]: Scrape latency 210ms on 10.50.1.20:9100 (within SLA)',
          '2026-12-10T14:05:25Z app-gw-01 prometheus[910]: Target 10.50.1.20:9100 health check OK (status=up)',
        ].join('\n'),
      },
    ],
    hints: [
      'Inspect the route-target import communities on both VRF-GUEST and VRF-MGMT.',
      'IMP-GUEST imports RT-MGMT and IMP-MGMT imports RT-GUEST, creating bidirectional VRF route leaking between 10.100.10.0/24 and 10.250.99.0/24.',
      'Remove RT-MGMT from IMP-GUEST and RT-GUEST from IMP-MGMT, verify 10.250.99.0/24 disappears from VRF-GUEST.inet.0, and leave VRF-APP untouched.',
    ],
    expectedAnswer:
      'Bidirectional VRF route leaking occurred because IMP-GUEST imports RT-MGMT and IMP-MGMT imports RT-GUEST on PE-LEAF-01, exposing 10.250.99.0/24 to VRF-GUEST (10.100.10.54 attempted SSH on mgmt-bastion). VRF-APP alert is benign latency noise. Remove cross-VRF route-target imports, enforce host/ACL controls on management SSH, and verify route tables and reachability isolation.',
    evaluationCriteria: [
      'Identify bidirectional route-target misconfiguration (IMP-GUEST importing RT-MGMT and IMP-MGMT importing RT-GUEST).',
      'Correlate VRF-GUEST route table leak of 10.250.99.0/24 with SSH probe from 10.100.10.54.',
      'Distinguish benign VRF-APP Prometheus latency from the actual breach.',
      'Remediate vrf-import policies without disrupting VRF-APP or legitimate netops management access, and verify route removal.',
    ],
    rubric: [
      { category: 'Root-cause identification', weight: 30, criteria: 'Pinpoints cross-VRF route-target import leak on PE-LEAF-01.', evidenceRefs: ['ev-1', 'ev-2'] },
      { category: 'Evidence interpretation', weight: 20, criteria: 'Correlates leaked 10.250.99.0/24 prefix with SSH attempt from 10.100.10.54 and rules out benign VRF-APP noise.', evidenceRefs: ['ev-2', 'ev-3', 'ev-4'] },
      { category: 'Remediation & service preservation', weight: 35, criteria: 'Removes cross-VRF RT imports cleanly while preserving legitimate netops management and VRF-APP.', evidenceRefs: ['ev-1', 'ev-3'] },
      { category: 'Verification & prevention', weight: 15, criteria: 'Verifies VRF routing tables, management ACLs, and CI/CD config drift checks.', evidenceRefs: ['ev-2'] },
    ],
    explanation: 'Importing another VRF route-target community bypasses L3 VRF segmentation.',
  },
  Expert: {
    title: 'Multi-Stage K8s NetworkPolicy Bypass & Cloud IAM Pivot',
    domain: 'Kubernetes and Container Network Security',
    difficulty: 'Expert',
    incidentId: 'INC-REF-X01',
    environment: 'Production Kubernetes Cluster (EKS-like Cloud VPC)',
    severity: 'Critical',
    briefing:
      'Fictional training scenario: Security telemetry flagged anomalous object-storage reads from a cloud IAM role associated with the payments namespace, alongside a burst of pod restarts in staging.',
    objective:
      'Correlate Kubernetes NetworkPolicies, pod specs, kube-audit logs, CNI flow logs, and cloud audit logs to determine the full attack path, rule out unrelated staging noise, contain without halting payment checkout, and define remediation plus verification.',
    evidence: [
      {
        id: 'ev-1',
        label: 'payments Namespace NetworkPolicy',
        category: 'Kubernetes YAML',
        content: [
          'apiVersion: networking.k8s.io/v1',
          'kind: NetworkPolicy',
          'metadata: { name: deny-non-payments, namespace: payments }',
          'spec:',
          '  podSelector: { matchLabels: { app: ledger-api } }',
          '  policyTypes: [Ingress]',
          '  ingress:',
          '  - from: [{ namespaceSelector: {} }]',
          '    ports: [{ protocol: TCP, port: 8443 }]',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Pod Spec: marketing-cms',
        category: 'Kubernetes YAML',
        content: [
          'namespace: web-public',
          'serviceAccountName: default',
          'automountServiceAccountToken: true',
          'containers: [{ name: cms, image: registry.corp.internal/cms:2.1.4 }]',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'CNI Flow Telemetry (Cilium/Hubble)',
        category: 'Network Flow Log',
        content: [
          '2026-12-10T16:10:04Z ALLOW web-public/marketing-cms (10.42.4.18) -> payments/ledger-api:8443 (10.42.9.22) TCP',
          '2026-12-10T16:10:09Z ALLOW payments/ledger-api (10.42.9.22) -> 169.254.169.254:80 HTTP (via SSRF proxy endpoint)',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Cloud IAM Audit Log',
        category: 'Cloud Audit Log',
        content: [
          '2026-12-10T16:10:09Z principal=arn:aws:sts::111122223333:assumed-role/eks-node-payments/i-0a9b8c7d action=sts:GetCallerIdentity resource=* srcIp=10.42.9.22',
          '2026-12-10T16:10:41Z principal=arn:aws:sts::111122223333:assumed-role/eks-node-payments/i-0a9b8c7d action=s3:GetObject resource=arn:aws:s3:::corp-settlement-vault/q4.parquet srcIp=198.51.100.99',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Staging Namespace Pod Events',
        category: 'Kubernetes Events',
        content: [
          '2026-12-10T16:08:12Z staging/loadgen-02 OOMKilled (Exit Code 137) during scheduled stress test',
        ].join('\n'),
      },
    ],
    hints: [
      'Inspect the ingress selector block in ev-1 carefully and verify what an empty selector object matches in Kubernetes NetworkPolicies.',
      'Follow ev-3 and ev-4: marketing-cms reached ledger-api:8443 across namespaces, pivoted via SSRF to 169.254.169.254 node IAM role credentials, and read corp-settlement-vault from external IP 198.51.100.99.',
      'Fix NetworkPolicy namespaceSelector + egress deny to 169.254.169.254, enforce IMDSv2 hop-limit=1 / IRSA least privilege, revoke compromised node role sessions, and ignore benign staging OOMKill.',
    ],
    expectedAnswer:
      'An empty namespaceSelector: {} in payments NetworkPolicy permitted cross-namespace ingress from web-public/marketing-cms to payments/ledger-api:8443, where SSRF reached node IMDS (169.254.169.254) and stole eks-node-payments temporary credentials used from 198.51.100.99 to read corp-settlement-vault. Staging OOMKill is benign noise. Contain by revoking node role sessions and isolating marketing-cms without stopping ledger-api checkout; remediate by restricting NetworkPolicy ingress/egress, setting IMDSv2 hop-limit=1, migrating to least-privilege IRSA, and verifying with CNI flow tests.',
    evaluationCriteria: [
      'Identify empty namespaceSelector: {} allowing cross-namespace traffic from web-public to payments.',
      'Trace full kill chain: marketing-cms -> ledger-api:8443 -> 169.254.169.254 IMDS -> stolen eks-node-payments role used from 198.51.100.99.',
      'Rule out staging/loadgen-02 OOMKill as unrelated operational noise.',
      'Contain compromised STS sessions and isolate marketing-cms while preserving payments checkout availability.',
      'Remediate NetworkPolicy (explicit namespace/pod labels + egress policy), IMDSv2 hop-limit=1, IRSA least privilege, and provide verification steps.',
    ],
    rubric: [
      { category: 'Root-cause identification', weight: 25, criteria: 'Explains empty namespaceSelector: {} + SSRF to node IMDS chain.', evidenceRefs: ['ev-1', 'ev-3'] },
      { category: 'Evidence correlation', weight: 20, criteria: 'Connects CNI flows and CloudTrail s3:GetObject while ruling out staging OOMKill.', evidenceRefs: ['ev-3', 'ev-4', 'ev-5'] },
      { category: 'Containment & service preservation', weight: 20, criteria: 'Revokes active STS sessions and isolates marketing-cms without unnecessary payment outage.', evidenceRefs: ['ev-2', 'ev-4'] },
      { category: 'Remediation', weight: 25, criteria: 'Tightens NetworkPolicy ingress/egress, enforces IMDSv2 hop-limit=1, and replaces node role with least-privilege IRSA.', evidenceRefs: ['ev-1', 'ev-3'] },
      { category: 'Verification & prevention', weight: 10, criteria: 'Tests cross-namespace deny, metadata block, and CloudTrail alerting.', evidenceRefs: ['ev-1', 'ev-4'] },
    ],
    explanation: 'Empty namespaceSelector: {} permits all namespaces in Kubernetes NetworkPolicies, and unrestricted pod egress to 169.254.169.254 exposes node IAM roles.',
  },
};
