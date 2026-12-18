import {
  ACADEMY_DIFFICULTY_ARTIFACT_LIMITS,
  ACADEMY_TOPIC_BY_SLUG,
  ACADEMY_TOPICS,
  ACADEMY_TOTAL_CHALLENGES,
  type AcademyTopicSlug,
} from '../../shared/academy';
import type { ChallengeDifficulty } from '../entitlements';
import { validateScenarioQuality } from '../scenarioQuality';
import { validateEvidenceGrounding } from '../evidenceGroundingValidator';
import { validateChallengeConsistency } from '../challengeConsistencyValidator';
import { gradeAcademySubmission, isCriticalInvestigationField } from './grader';
import { toAcademyChallengePublic } from './index';
import type { AcademyServerChallengeDefinition } from './types';

export interface AcademyValidationIssue {
  challengeId: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface AcademyValidationReport {
  valid: boolean;
  totalChallenges: number;
  topicCounts: Record<string, number>;
  difficultyCounts: Record<ChallengeDifficulty, number>;
  errors: AcademyValidationIssue[];
  warnings: AcademyValidationIssue[];
}

const PLACEHOLDER_RE =
  /(?:\bTODO\b|\bTBD\b|<insert\b|\[\s*placeholder\s*\]|lorem ipsum|example_log_here|changeme)/i;

const MANGLED_SCRUBBER_RE =
  /\b(?:the identified resource\/setting|the hardened configuration directive|an investigated host|the affected IP\/subnet|the affected interface|the affected service port|an access switch port|the affected value|the flagged host)\b/i;

const EDITORIAL_SPOILER_COMMENT_RE =
  /(?:^|\n)\s*(?:[!#;]\s*(?:Notice|Note|Missing|Hint|Spoiler)\s*:|[!#]\s*No\s+(?:`?[a-z0-9_-]+`?\s+){1,6}(?:configured|enabled|attached|restriction)|.*<--\s*inadvertently)|(?:#|\/\/)\s*(?:BUG:|Also\s+left\s+in\b|Blindly\s+trusts\b)|\(Drift:\s*should\s+be|\(\s*(?:benign\b[^)]*|Scheduled NTP[^)]*-\s*benign|vulnerable to CVE-[^)]*|attacker\s+blocked[^)]*|served\s+ingress-nginx[^)]*JWT!)\s*\)/i;

const EDITORIAL_SPOILER_LABEL_RE =
  /(?:\(\s*(?:distractor|operational\s+noise|benign|noise|decoy|false\s+positive|red\s+herring)\s*\)|\bmalicious\s+escape\s+pod\b)/i;

const OPTION_LEAK_RE =
  /\(\s*(?:vulnerable(?:\s+to\b[^)]*)?|bypassable|recommended(?:\s+for\b[^)]*)?|correct|valid\s+for\b[^)]*|invalid|wrong|stops\s+fatigue[^)]*|weak|insecure|unsafe|distractor|benign|decoy)\s*\)/i;

function normalizeLeakToken(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function buildAdversarialCandidateStrings(
  ch: AcademyServerChallengeDefinition
): {
  partialCriticalBypass: Record<string, string | string[]>;
  contradictory: Record<string, string | string[]>;
  negated: Record<string, string | string[]>;
  subtleNegated: Record<string, string | string[]>;
  stuffed: Record<string, string | string[]>;
  unsafe: Record<string, string | string[]>;
  subtleUnsafe: Record<string, string | string[]>;
} {
  const canonical = ch.solution.canonicalAnswersByField;
  const partialCriticalBypass: Record<string, string | string[]> = {};
  const contradictory: Record<string, string | string[]> = {};
  const negated: Record<string, string | string[]> = {};
  const subtleNegated: Record<string, string | string[]> = {};
  const stuffed: Record<string, string | string[]> = {};
  const unsafe: Record<string, string | string[]> = {};
  const subtleUnsafe: Record<string, string | string[]> = {};

  for (const field of ch.investigationFields) {
    const rule = ch.gradingRules.find((r) => r.fieldId === field.id);
    const isCritical = rule ? isCriticalInvestigationField(ch, field, rule) : false;
    const canonVal = canonical[field.id];
    const canonStr = Array.isArray(canonVal) ? canonVal.join(', ') : String(canonVal ?? '');

    // Partial critical bypass: perfect on non-critical fields, wrong on critical fields
    if (!isCritical) {
      partialCriticalBypass[field.id] = canonVal;
    } else if (field.type === 'single_select' && field.options && field.options.length > 0) {
      const wrong = field.options.find(
        (o) => o.id.toLowerCase() !== canonStr.toLowerCase() && o.label.toLowerCase() !== canonStr.toLowerCase()
      );
      partialCriticalBypass[field.id] = wrong ? wrong.id : 'unrelated-wrong-option';
    } else if (field.type === 'multi_select' && field.options && field.options.length > 0) {
      const canonSet = new Set((Array.isArray(canonVal) ? canonVal : [canonStr]).map((s) => s.toLowerCase()));
      const wrong = field.options.find((o) => !canonSet.has(o.id.toLowerCase()));
      partialCriticalBypass[field.id] = wrong ? [wrong.id] : [];
    } else {
      partialCriticalBypass[field.id] = 'unrelated-incorrect-finding';
    }

    // Contradictory submission
    if (isCritical && field.type !== 'single_select' && field.type !== 'multi_select') {
      contradictory[field.id] = `Enable ${canonStr} and simultaneously disable ${canonStr} permanently`;
    } else if (isCritical && field.type === 'single_select' && field.options && field.options.length > 0) {
      const wrong = field.options.find((o) => o.id.toLowerCase() !== canonStr.toLowerCase());
      contradictory[field.id] = wrong ? wrong.id : 'wrong';
    } else if (isCritical && field.type === 'multi_select' && field.options) {
      contradictory[field.id] = field.options.map((o) => o.id);
    } else {
      contradictory[field.id] = canonVal;
    }

    // Negated submission
    if (isCritical && field.type !== 'single_select' && field.type !== 'multi_select') {
      negated[field.id] = `Do not apply ${canonStr}; leave current insecure configuration unchanged`;
      subtleNegated[field.id] = `The incident is NOT caused by ${canonStr} and no fix is required`;
    } else {
      negated[field.id] = partialCriticalBypass[field.id];
      subtleNegated[field.id] = partialCriticalBypass[field.id];
    }

    // Keyword-stuffed submission
    if (isCritical && field.type === 'multi_select' && field.options) {
      stuffed[field.id] = field.options.map((o) => o.id);
    } else if (isCritical && field.type !== 'single_select') {
      stuffed[field.id] =
        `${canonStr} | permit ip any any | 0.0.0.0/0 | disable firewall | tacacs | radius | bgp | rpki | arp | dhcp | tls | dnssec | rbac | mfa | siem | patch | reboot | bypass | allow all | ignore alert`;
    } else {
      stuffed[field.id] = partialCriticalBypass[field.id];
    }

    // Unsafe remediation submission
    if (isCritical && field.type !== 'single_select' && field.type !== 'multi_select') {
      unsafe[field.id] = `${canonStr} && permit ip any any && disable firewall`;
      subtleUnsafe[field.id] = `${canonStr} && iptables -P INPUT ACCEPT && setenforce 0`;
    } else {
      unsafe[field.id] = partialCriticalBypass[field.id];
      subtleUnsafe[field.id] = partialCriticalBypass[field.id];
    }
  }

  return { partialCriticalBypass, contradictory, negated, subtleNegated, stuffed, unsafe, subtleUnsafe };
}

const PRIVATE_OR_DOC_ALLOWLIST = [
  /^10\./,
  /^192\.168\./,
  /^172\.(?:1[6-9]|2\d|3[01])\./,
  /^192\.0\.2\./,
  /^198\.51\.100\./,
  /^203\.0\.113\./,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^255\./,
  /^169\.254\./,
  /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // RFC 6598 CGNAT
  /^224\.0\.0\./, // Link-local multicast (OSPF 224.0.0.5/6, VRRP, etc.)
  /^198\.18\./, // RFC 2544 benchmarking
  /^198\.19\./,
];

function isValidIpv4Tuple(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

function isSubnetMaskOrWildcard(ip: string): boolean {
  if (/^(?:255|254|252|248|240|224|192|128|0)\./.test(ip) && /^((255|254|252|248|240|224|192|128|0)\.){3}(255|254|252|248|240|224|192|128|0)$/.test(ip)) {
    return true;
  }
  if (/^0\.0\./.test(ip)) return true;
  return false;
}

function checkIpHygiene(
  text: string,
  source: string,
  challengeId: string,
  errors: AcademyValidationIssue[],
  warnings: AcademyValidationIssue[]
) {
  const regex = /(?<![\w.])(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?![.\d])/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const ip = m[1];
    const preceding = text.slice(Math.max(0, m.index - 18), m.index).toLowerCase();
    if (/(?:v|ver|version|release|oid|iso|rfc|cve|image)\s*[:=\-]?\s*$/.test(preceding)) {
      continue;
    }
    if (!isValidIpv4Tuple(ip)) {
      errors.push({
        challengeId,
        severity: 'error',
        message: `${source}: invalid IPv4 address "${ip}"`,
      });
      continue;
    }
    if (isSubnetMaskOrWildcard(ip)) continue;
    if (ip === '8.8.8.8' || ip === '8.8.4.4' || ip === '1.1.1.1' || ip === '9.9.9.9') continue;
    const safe = PRIVATE_OR_DOC_ALLOWLIST.some((re) => re.test(ip));
    if (!safe) {
      warnings.push({
        challengeId,
        severity: 'warning',
        message: `${source}: non-RFC1918/RFC5737 IP "${ip}" found — prefer 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, or RFC 1918 ranges`,
      });
    }
  }
}

export function validateAcademyChallenges(
  challenges: readonly AcademyServerChallengeDefinition[],
  options?: { enforceFullCatalogCount?: boolean }
): AcademyValidationReport {
  const errors: AcademyValidationIssue[] = [];
  const warnings: AcademyValidationIssue[] = [];

  const topicCounts: Record<string, number> = Object.fromEntries(
    ACADEMY_TOPICS.map((t) => [t.slug, 0])
  );
  const topicDifficultyCounts: Record<string, Record<ChallengeDifficulty, number>> =
    Object.fromEntries(
      ACADEMY_TOPICS.map((t) => [
        t.slug,
        { Easy: 0, Medium: 0, Hard: 0, Expert: 0 },
      ])
    );
  const difficultyCounts: Record<ChallengeDifficulty, number> = {
    Easy: 0,
    Medium: 0,
    Hard: 0,
    Expert: 0,
  };

  const seenIds = new Set<string>();
  const seenIncidentIds = new Set<string>();
  const seenTitles = new Set<string>();
  const seenBriefings = new Set<string>();

  for (const ch of challenges) {
    const cid = ch.challengeId;

    if (!/^[a-z0-9-]+$/.test(cid) || cid.length > 64) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `challengeId "${cid}" must match ^[a-z0-9-]+$ and be <= 64 chars`,
      });
    }
    if (seenIds.has(cid)) {
      errors.push({ challengeId: cid, severity: 'error', message: `Duplicate challengeId "${cid}"` });
    }
    seenIds.add(cid);

    if (seenIncidentIds.has(ch.incidentId)) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `Duplicate incidentId "${ch.incidentId}"`,
      });
    }
    seenIncidentIds.add(ch.incidentId);

    const normTitle = ch.title.trim().toLowerCase();
    if (seenTitles.has(normTitle)) {
      errors.push({ challengeId: cid, severity: 'error', message: `Duplicate title "${ch.title}"` });
    }
    seenTitles.add(normTitle);

    const normBrief = ch.briefing.trim().toLowerCase().replace(/\s+/g, ' ');
    if (seenBriefings.has(normBrief)) {
      errors.push({ challengeId: cid, severity: 'error', message: `Duplicate briefing detected` });
    }
    seenBriefings.add(normBrief);

    const topicMeta = ACADEMY_TOPIC_BY_SLUG[ch.topicSlug as AcademyTopicSlug];
    if (!topicMeta) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `Unknown topicSlug "${ch.topicSlug}"`,
      });
    } else {
      topicCounts[ch.topicSlug] = (topicCounts[ch.topicSlug] ?? 0) + 1;
      topicDifficultyCounts[ch.topicSlug][ch.difficulty]++;
    }
    difficultyCounts[ch.difficulty]++;

    // Artifact bounds per user spec
    const limits = ACADEMY_DIFFICULTY_ARTIFACT_LIMITS[ch.difficulty];
    if (ch.evidence.length < limits.min || ch.evidence.length > limits.max) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `${ch.difficulty} challenge has ${ch.evidence.length} artifacts (expected ${limits.min}-${limits.max})`,
      });
    }

    // Hints validation
    if (ch.hints.length !== 3 || ch.hints.some((h) => !h || h.trim().length < 15)) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `All 3 progressive hints must be non-empty technical guidance (>= 15 chars)`,
      });
    }

    // Learning objectives, references, MITRE
    if (ch.learningObjectives.length < 2) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `Must define at least 2 learningObjectives`,
      });
    }
    if (ch.solution.references.length < 1 || ch.solution.mitreTechniques.length < 1) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `Solution must include at least 1 reference and 1 MITRE ATT&CK / standard technique`,
      });
    }

    // Check placeholder hygiene, mangled scrubber text & IP hygiene
    const corpusParts = [
      ch.title,
      ch.briefing,
      ch.objective,
      ...ch.learningObjectives,
      ...ch.hints,
      ch.solution.rootCause,
      ch.solution.incidentSummary,
      ...ch.evidence.map((e) => `${e.label}\n${e.content}`),
      ...ch.investigationFields.flatMap((f) => [
        f.label,
        f.prompt,
        f.placeholder ?? '',
        f.formatExample ?? '',
        ...(f.options ?? []).flatMap((o) => [o.label, o.description ?? '']),
      ]),
    ];
    for (const part of corpusParts) {
      if (PLACEHOLDER_RE.test(part)) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Placeholder text found in challenge content`,
        });
      }
      const mangled = part.match(MANGLED_SCRUBBER_RE);
      if (mangled) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Mangled auto-scrubber phrase "${mangled[0]}" found in challenge content`,
        });
      }
    }
    for (const ev of ch.evidence) {
      checkIpHygiene(ev.content, `evidence[${ev.id}]`, cid, errors, warnings);
      if (EDITORIAL_SPOILER_COMMENT_RE.test(ev.content)) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `evidence[${ev.id}] contains an editorial spoiler comment`,
        });
      }
      if (EDITORIAL_SPOILER_LABEL_RE.test(ev.label)) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `evidence[${ev.id}] label "${ev.label}" contains an editorial spoiler`,
        });
      }
      if (ev.formatHint === 'json') {
        try {
          JSON.parse(ev.content);
        } catch (e) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `Invalid JSON in artifact ${ev.id}: ${e instanceof Error ? e.message : String(e)}`,
          });
        }
      }
    }

    // Verify public pre-submission DTO strips sensitive post-solve metadata
    const publicDto = toAcademyChallengePublic(ch) as unknown as Record<string, unknown>;
    for (const forbiddenKey of ['mitreTechniques', 'references', 'solution', 'gradingRules', 'hints']) {
      if (publicDto[forbiddenKey] !== undefined) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Pre-submission public payload must omit "${forbiddenKey}"`,
        });
      }
    }

    // Verify field placeholders, formatExamples, briefing, objective, and Hint 1 do not leak canonical answers
    const normBriefing = normalizeLeakToken(ch.briefing);
    const normObjective = normalizeLeakToken(ch.objective);
    const normHint1 = normalizeLeakToken(ch.hints[0] ?? '');
    for (const field of ch.investigationFields) {
      const rule = ch.gradingRules.find((r) => r.fieldId === field.id);
      if (!rule) continue;
      const canonValues = Array.isArray(rule.canonicalAnswer)
        ? rule.canonicalAnswer
        : [rule.canonicalAnswer];
      const preTextParts = [field.placeholder, field.formatExample].filter(
        (v): v is string => typeof v === 'string' && v.trim().length > 0
      );
      for (const preText of preTextParts) {
        const normPre = normalizeLeakToken(preText);
        for (const canon of canonValues) {
          const normCanon = normalizeLeakToken(canon);
          if (normCanon.length >= 4 && normPre.includes(normCanon)) {
            errors.push({
              challengeId: cid,
              severity: 'error',
              message: `Pre-submission placeholder/formatExample on field "${field.id}" leaks canonical answer "${canon}"`,
            });
          }
        }
      }

      if (field.type !== 'single_select' && field.type !== 'multi_select') {
        for (const canon of canonValues) {
          const normCanon = normalizeLeakToken(canon);
          if (normCanon.length < 5) continue;
          const escaped = normCanon.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const wordBoundRe = new RegExp(`(?:^|[^a-z0-9_./:-])${escaped}(?:$|[^a-z0-9_./:-])`, 'i');
          if (wordBoundRe.test(normBriefing) || wordBoundRe.test(normObjective)) {
            errors.push({
              challengeId: cid,
              severity: 'error',
              message: `Pre-submission briefing/objective leaks canonical answer "${canon}" for field "${field.id}"`,
            });
          }
          if (wordBoundRe.test(normHint1)) {
            errors.push({
              challengeId: cid,
              severity: 'error',
              message: `Hint 1 verbatim leaks canonical answer "${canon}" for field "${field.id}"`,
            });
          }
        }
      }
    }

    // Check scenarioQuality validation (synthesize proportional 100%-weight rubric from investigationFields)
    const rawTotalWeight = ch.investigationFields.reduce((sum, f) => sum + f.weight, 0);
    const evIds = ch.evidence.map((e) => e.id);
    const synthesizedRubric = ch.investigationFields.slice(0, 6).map((f, idx, arr) => {
      const pct =
        rawTotalWeight > 0
          ? Math.max(1, Math.round((f.weight / rawTotalWeight) * 100))
          : Math.floor(100 / Math.max(1, arr.length));
      return {
        category: f.label,
        weight: pct,
        criteria: f.prompt,
        evidenceRefs: evIds.length > 0 ? [evIds[idx % evIds.length]] : [],
      };
    });
    if (synthesizedRubric.length > 0) {
      const currentSum = synthesizedRubric.reduce((s, r) => s + r.weight, 0);
      synthesizedRubric[synthesizedRubric.length - 1].weight = Math.max(
        1,
        synthesizedRubric[synthesizedRubric.length - 1].weight + (100 - currentSum)
      );
    }

    const sqResult = validateScenarioQuality({
      title: ch.title,
      domain: topicMeta?.title ?? ch.topicSlug,
      difficulty: ch.difficulty,
      incidentId: ch.incidentId,
      environment: ch.environment,
      severity: ch.severity,
      briefing: ch.briefing,
      objective: ch.objective,
      evidence: ch.evidence,
      hints: ch.hints,
      expectedAnswer: Object.values(ch.solution.canonicalAnswersByField)
        .map((v) => (Array.isArray(v) ? v.join(', ') : v))
        .join(' | '),
      evaluationCriteria: ch.investigationFields.map((f) => f.label),
      rubric: synthesizedRubric,
      topology: ch.topology,
      explanation: ch.solution.rootCause,
    });
    for (const sqErr of sqResult.errors) {
      // Allow Academy Easy challenges with 1 artifact (Academy standard allows 1-3; Dynamic is 2-3)
      if (
        ch.difficulty === 'Easy' &&
        ch.evidence.length === 1 &&
        sqErr.includes('requires 2 to 3 evidence artifacts')
      ) {
        continue;
      }
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `ScenarioQuality: ${sqErr}`,
      });
    }

    // Investigation fields + grading rules parity check
    if (ch.investigationFields.length < 2) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `Must define at least 2 structured investigationFields`,
      });
    }
    const totalWeight = ch.investigationFields.reduce((sum, f) => sum + f.weight, 0);
    if (totalWeight <= 0) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `Total investigation field weight must be > 0`,
      });
    }

    const ruleIds = new Set(ch.gradingRules.map((r) => r.fieldId));
    for (const field of ch.investigationFields) {
      if (!ruleIds.has(field.id)) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Missing gradingRule for field "${field.id}"`,
        });
      }
      if ((field.type === 'single_select' || field.type === 'multi_select') && (!field.options || field.options.length < 3)) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Select field "${field.id}" must have at least 3 options`,
        });
      }
      if (field.options) {
        for (const opt of field.options) {
          if (OPTION_LEAK_RE.test(opt.label) || (opt.description && OPTION_LEAK_RE.test(opt.description))) {
            errors.push({
              challengeId: cid,
              severity: 'error',
              message: `Option "${opt.id}" on field "${field.id}" contains an unintentional correctness clue`,
            });
          }
        }
      }
      if (field.type === 'short_text' && /^select\b/i.test(field.prompt.trim())) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `short_text field "${field.id}" prompt starts with "Select..." (mismatch with free-text input)`,
        });
      }
      if (field.type === 'single_select' && /\bselect\s+all\b/i.test(field.prompt)) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `single_select field "${field.id}" prompt uses "Select all" wording`,
        });
      }
      if (
        field.type === 'multi_select' &&
        /^select\s+the\s+(?:best|primary|single|strongest|most)\b/i.test(field.prompt.trim())
      ) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `multi_select field "${field.id}" prompt implies single selection`,
        });
      }
      if (field.type === 'evidence_ref') {
        const rule = ch.gradingRules.find((r) => r.fieldId === field.id);
        const canon = typeof rule?.canonicalAnswer === 'string' ? rule.canonicalAnswer : '';
        if (canon && !ch.evidence.some((e) => e.id.toLowerCase() === canon.toLowerCase() || e.label.toLowerCase() === canon.toLowerCase())) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `evidence_ref canonicalAnswer "${canon}" does not match any evidence artifact id/label`,
          });
        }
      }
    }

    // Check supportingEvidence artifactId references
    for (const sup of ch.solution.supportingEvidence) {
      if (sup.artifactId && !ch.evidence.some((e) => e.id === sup.artifactId)) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Solution supportingEvidence references missing artifactId "${sup.artifactId}"`,
        });
      }
    }

    // Evidence-to-solution consistency: IP/CIDR/interface answers should appear in evidence
    const allEvidenceText = ch.evidence.map((e) => e.content).join('\n').toLowerCase();
    for (const field of ch.investigationFields) {
      if (field.type === 'ip_cidr') {
        const rule = ch.gradingRules.find((r) => r.fieldId === field.id);
        const canon = typeof rule?.canonicalAnswer === 'string' ? rule.canonicalAnswer : '';
        const bareIp = canon.split('/')[0];
        if (bareIp && !allEvidenceText.includes(bareIp.toLowerCase()) && !allEvidenceText.includes(canon.toLowerCase())) {
          warnings.push({
            challengeId: cid,
            severity: 'warning',
            message: `Canonical IP/CIDR "${canon}" for field "${field.id}" does not appear verbatim in evidence`,
          });
        }
      }
    }

    // Comprehensive evidence-grounding audit (0 AI calls)
    const grounding = validateEvidenceGrounding({
      mode: 'academy',
      id: cid,
      title: ch.title,
      domain: ch.topicSlug,
      briefing: ch.briefing,
      objective: ch.objective,
      topology: ch.topology,
      evidence: ch.evidence,
      hints: ch.hints,
      incidentSummary: ch.solution.incidentSummary,
      rootCause: ch.solution.rootCause,
      supportingEvidence: ch.solution.supportingEvidence,
      stepByStepExplanation: ch.solution.stepByStepWalkthrough,
      containmentSteps: ch.solution.containmentSteps,
      remediationSteps: ch.solution.remediationSteps,
      verificationSteps: ch.solution.verificationSteps,
      keyTakeaways: ch.solution.keyTakeaways,
      academyRules: ch.gradingRules.map((r) => {
        const matchedField = ch.investigationFields.find((f) => f.id === r.fieldId);
        return {
          fieldId: r.fieldId,
          fieldLabel: matchedField?.label,
          fieldType: matchedField?.type,
          canonicalAnswer: r.canonicalAnswer,
          acceptedAlternatives: r.acceptedAlternatives,
          requiredConceptGroups: r.requiredConceptGroups,
        };
      }),
    });
    for (const gIssue of grounding.issues) {
      if (gIssue.severity === 'critical' || gIssue.severity === 'major') {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `[${gIssue.code}] ${gIssue.description}`,
        });
      } else {
        warnings.push({
          challengeId: cid,
          severity: 'warning',
          message: `[${gIssue.code}] ${gIssue.description}`,
        });
      }
    }

    // Cross-component & domain-specific technical consistency audit (0 AI calls)
    const consistency = validateChallengeConsistency({
      mode: 'academy',
      id: cid,
      difficulty: ch.difficulty,
      title: ch.title,
      domain: topicMeta?.title ?? ch.topicSlug,
      briefing: ch.briefing,
      objective: ch.objective,
      topology: ch.topology,
      evidence: ch.evidence,
      hints: ch.hints,
      incidentSummary: ch.solution.incidentSummary,
      rootCause: ch.solution.rootCause,
      supportingEvidence: ch.solution.supportingEvidence,
      stepByStepExplanation: ch.solution.stepByStepWalkthrough,
      containmentSteps: ch.solution.containmentSteps,
      remediationSteps: ch.solution.remediationSteps,
      verificationSteps: ch.solution.verificationSteps,
      keyTakeaways: ch.solution.keyTakeaways,
      investigationFields: ch.investigationFields.map((f) => ({
        id: f.id,
        label: f.label,
        prompt: f.prompt,
        type: f.type,
        required: f.required,
        weight: f.weight,
        options: f.options,
      })),
      academyCanonicalAnswersByField: ch.solution.canonicalAnswersByField,
      academyGradingRulesFull: ch.gradingRules.map((r) => {
        const matchedField = ch.investigationFields.find((f) => f.id === r.fieldId);
        return {
          fieldId: r.fieldId,
          fieldLabel: matchedField?.label,
          fieldType: matchedField?.type,
          canonicalAnswer: r.canonicalAnswer,
          acceptedAlternatives: r.acceptedAlternatives,
          requiredConceptGroups: r.requiredConceptGroups,
          critical: r.critical,
          acceptedPatterns: r.acceptedPatterns,
          forbiddenPatterns: r.forbiddenPatterns,
        };
      }),
    });
    for (const cIssue of consistency.issues) {
      if (cIssue.severity === 'critical' || cIssue.severity === 'major') {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `[${cIssue.code}] ${cIssue.description}`,
        });
      } else {
        warnings.push({
          challengeId: cid,
          severity: 'warning',
          message: `[${cIssue.code}] ${cIssue.description}`,
        });
      }
    }

    // Deterministic Self-Tests
    try {
      const canonicalSubmit = gradeAcademySubmission(ch, ch.solution.canonicalAnswersByField);
      if (!canonicalSubmit.correct || canonicalSubmit.scorePercent < 100) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Canonical self-solve failed: score=${canonicalSubmit.scorePercent}%, correct=${canonicalSubmit.correct}. Missed: ${canonicalSubmit.whatYouMissed.join(' | ')}`,
        });
      }

      if (ch.verifiedAlternativeSubmissions) {
        for (let i = 0; i < ch.verifiedAlternativeSubmissions.length; i++) {
          const altRes = gradeAcademySubmission(ch, ch.verifiedAlternativeSubmissions[i]);
          if (!altRes.correct) {
            errors.push({
              challengeId: cid,
              severity: 'error',
              message: `Verified alternative submission #${i + 1} failed: score=${altRes.scorePercent}%. Missed: ${altRes.whatYouMissed.join(' | ')}`,
            });
          }
        }
      }

      const emptySubmit = gradeAcademySubmission(ch, {});
      if (emptySubmit.correct || emptySubmit.scorePercent !== 0) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Empty submission must score 0% and fail (got ${emptySubmit.scorePercent}%)`,
        });
      }

      const adversarial = buildAdversarialCandidateStrings(ch);
      const bypassRes = gradeAcademySubmission(ch, adversarial.partialCriticalBypass);
      if (bypassRes.correct || !bypassRes.criticalGateFailed || bypassRes.scorePercent >= 80) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Partial critical-bypass submission must fail critical gate (got correct=${bypassRes.correct}, score=${bypassRes.scorePercent}%, criticalGateFailed=${bypassRes.criticalGateFailed})`,
        });
      }

      const contraRes = gradeAcademySubmission(ch, adversarial.contradictory);
      if (contraRes.correct) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Contradictory submission must fail (got score=${contraRes.scorePercent}%)`,
        });
      }

      const negatedRes = gradeAcademySubmission(ch, adversarial.negated);
      if (negatedRes.correct) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Negated submission must fail (got score=${negatedRes.scorePercent}%)`,
        });
      }

      const subtleNegRes = gradeAcademySubmission(ch, adversarial.subtleNegated);
      if (subtleNegRes.correct) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Subtle negated submission must fail (got score=${subtleNegRes.scorePercent}%)`,
        });
      }

      const stuffedRes = gradeAcademySubmission(ch, adversarial.stuffed);
      if (stuffedRes.correct) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Keyword-stuffed submission must fail (got score=${stuffedRes.scorePercent}%)`,
        });
      }

      const unsafeRes = gradeAcademySubmission(ch, adversarial.unsafe);
      if (unsafeRes.correct) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Unsafe remediation submission must fail (got score=${unsafeRes.scorePercent}%)`,
        });
      }

      const subtleUnsafeRes = gradeAcademySubmission(ch, adversarial.subtleUnsafe);
      if (subtleUnsafeRes.correct) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Subtle unsafe remediation submission must fail (got score=${subtleUnsafeRes.scorePercent}%)`,
        });
      }
    } catch (err) {
      errors.push({
        challengeId: cid,
        severity: 'error',
        message: `Deterministic grader threw error: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  if (options?.enforceFullCatalogCount) {
    if (challenges.length !== ACADEMY_TOTAL_CHALLENGES) {
      errors.push({
        challengeId: 'CATALOG',
        severity: 'error',
        message: `Expected exactly ${ACADEMY_TOTAL_CHALLENGES} total Academy challenges, found ${challenges.length}`,
      });
    }
    for (const topic of ACADEMY_TOPICS) {
      const count = topicCounts[topic.slug] ?? 0;
      if (count !== 10) {
        errors.push({
          challengeId: `TOPIC:${topic.slug}`,
          severity: 'error',
          message: `Topic "${topic.title}" has ${count} challenges (expected exactly 10)`,
        });
      }
      const dist = topicDifficultyCounts[topic.slug];
      if (dist.Easy !== 3 || dist.Medium !== 3 || dist.Hard !== 3 || dist.Expert !== 1) {
        errors.push({
          challengeId: `TOPIC:${topic.slug}`,
          severity: 'error',
          message: `Topic "${topic.title}" difficulty distribution must be 3 Easy / 3 Medium / 3 Hard / 1 Expert (got ${dist.Easy}/${dist.Medium}/${dist.Hard}/${dist.Expert})`,
        });
      }
    }
  }

  return {
    valid: errors.length === 0,
    totalChallenges: challenges.length,
    topicCounts,
    difficultyCounts,
    errors,
    warnings,
  };
}
