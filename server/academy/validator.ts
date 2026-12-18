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
import {
  buildUnlockedAcademySolution,
  gradeAcademySubmission,
  isCriticalInvestigationField,
} from './grader';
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

const VALID_OPTION_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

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

function buildAdversarialSubmissions(
  ch: AcademyServerChallengeDefinition
): {
  partialCriticalBypass: Record<string, string | string[]>;
  allIncorrect: Record<string, string | string[]>;
  stuffedAllOptions: Record<string, string | string[]>;
} {
  const canonical = ch.solution.canonicalAnswersByField;
  const partialCriticalBypass: Record<string, string | string[]> = {};
  const allIncorrect: Record<string, string | string[]> = {};
  const stuffedAllOptions: Record<string, string | string[]> = {};
  let hasMulti = false;

  for (const field of ch.investigationFields) {
    const rule = ch.gradingRules.find((r) => r.fieldId === field.id);
    const isCritical = rule ? isCriticalInvestigationField(ch, field, rule) : false;
    const canonVal = canonical[field.id];
    const canonSet = new Set(
      (Array.isArray(canonVal) ? canonVal : [String(canonVal ?? '')]).map((s) => s.toLowerCase())
    );

    const wrongOption = field.options.find((o) => !canonSet.has(o.id.toLowerCase()));
    if (field.type === 'multi_select') {
      hasMulti = true;
      allIncorrect[field.id] = wrongOption ? [wrongOption.id] : [];
      partialCriticalBypass[field.id] = isCritical ? allIncorrect[field.id] : canonVal;
      stuffedAllOptions[field.id] = field.options.map((o) => o.id);
    } else {
      allIncorrect[field.id] = wrongOption ? wrongOption.id : 'invalid-option';
      partialCriticalBypass[field.id] = isCritical ? allIncorrect[field.id] : canonVal;
      stuffedAllOptions[field.id] = isCritical ? allIncorrect[field.id] : canonVal;
    }
  }

  if (!hasMulti) {
    // Ensure stuffed probe fails even on challenges with only single_select fields
    for (const field of ch.investigationFields) {
      const rule = ch.gradingRules.find((r) => r.fieldId === field.id);
      if (rule && isCriticalInvestigationField(ch, field, rule)) {
        stuffedAllOptions[field.id] = allIncorrect[field.id];
      }
    }
  }

  return { partialCriticalBypass, allIncorrect, stuffedAllOptions };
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
  /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^224\.0\.0\./,
  /^198\.18\./,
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
  if (
    /^(?:255|254|252|248|240|224|192|128|0)\./.test(ip) &&
    /^((255|254|252|248|240|224|192|128|0)\.){3}(255|254|252|248|240|224|192|128|0)$/.test(ip)
  ) {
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

    // Artifact bounds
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

    // Placeholder & scrubber hygiene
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
    for (const forbiddenKey of [
      'mitreTechniques',
      'references',
      'solution',
      'gradingRules',
      'hints',
      'optionExplanations',
      'optionExplanationsByField',
    ]) {
      if (publicDto[forbiddenKey] !== undefined) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Pre-submission public payload must omit "${forbiddenKey}"`,
        });
      }
    }

    // Check scenarioQuality validation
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

    // Strict selection-only field validation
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

    const ruleByFieldId = new Map(ch.gradingRules.map((r) => [r.fieldId, r]));
    for (const field of ch.investigationFields) {
      const rule = ruleByFieldId.get(field.id);
      if (!rule) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Missing gradingRule for field "${field.id}"`,
        });
        continue;
      }

      if (field.type !== 'single_select' && field.type !== 'multi_select') {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Field "${field.id}" has unsupported type "${String(field.type)}" — Academy fields must be single_select or multi_select`,
        });
      }

      if (!Array.isArray(field.options) || field.options.length < 4 || field.options.length > 8) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Field "${field.id}" must provide 4-8 options (found ${field.options?.length ?? 0})`,
        });
      }

      const seenOptIds = new Set<string>();
      const seenOptLabels = new Set<string>();
      for (const opt of field.options ?? []) {
        if (!VALID_OPTION_ID_RE.test(opt.id)) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `Option ID "${opt.id}" on field "${field.id}" must match ${VALID_OPTION_ID_RE}`,
          });
        }
        const idLower = opt.id.toLowerCase();
        if (seenOptIds.has(idLower)) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `Duplicate option ID "${opt.id}" on field "${field.id}"`,
          });
        }
        seenOptIds.add(idLower);

        const labelNorm = opt.label.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!labelNorm) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `Option "${opt.id}" on field "${field.id}" has empty label`,
          });
        } else if (seenOptLabels.has(labelNorm)) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `Duplicate option label "${opt.label}" on field "${field.id}"`,
          });
        }
        seenOptLabels.add(labelNorm);

        if (OPTION_LEAK_RE.test(opt.label) || (opt.description && OPTION_LEAK_RE.test(opt.description))) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `Option "${opt.id}" on field "${field.id}" contains an unintentional correctness clue`,
          });
        }

        const explanation = rule.optionExplanations?.[opt.id];
        if (!explanation || explanation.trim().length < 15) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `Field "${field.id}" option "${opt.id}" must include a technical explanation (>= 15 chars) in gradingRules.optionExplanations`,
          });
        }
      }

      // Verify canonical answers match valid option IDs and match solution.canonicalAnswersByField
      const canonArr = Array.isArray(rule.canonicalAnswer)
        ? rule.canonicalAnswer
        : [rule.canonicalAnswer];
      const solVal = ch.solution.canonicalAnswersByField[field.id];
      const solArr = Array.isArray(solVal) ? solVal : typeof solVal === 'string' ? [solVal] : [];

      if (field.type === 'single_select') {
        if (typeof rule.canonicalAnswer !== 'string' || !seenOptIds.has(rule.canonicalAnswer.toLowerCase())) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `single_select field "${field.id}" canonicalAnswer "${String(rule.canonicalAnswer)}" must reference a valid option ID`,
          });
        }
        if (typeof solVal !== 'string' || solVal.toLowerCase() !== String(rule.canonicalAnswer).toLowerCase()) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `Field "${field.id}" solution.canonicalAnswersByField does not match gradingRules.canonicalAnswer`,
          });
        }
        if (/\bselect\s+all\b/i.test(field.prompt)) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `single_select field "${field.id}" prompt uses "Select all" wording`,
          });
        }
      } else if (field.type === 'multi_select') {
        if (!Array.isArray(rule.canonicalAnswer) || rule.canonicalAnswer.length < 2) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `multi_select field "${field.id}" must have at least 2 canonical option IDs`,
          });
        } else {
          if (rule.canonicalAnswer.length >= field.options.length) {
            errors.push({
              challengeId: cid,
              severity: 'error',
              message: `multi_select field "${field.id}" must include at least 1 incorrect distractor option`,
            });
          }
          for (const cidOpt of rule.canonicalAnswer) {
            if (!seenOptIds.has(cidOpt.toLowerCase())) {
              errors.push({
                challengeId: cid,
                severity: 'error',
                message: `multi_select field "${field.id}" canonicalAnswer "${cidOpt}" is not in field.options`,
              });
            }
          }
          const canonSorted = [...canonArr].map((s) => s.toLowerCase()).sort().join('|');
          const solSorted = [...solArr].map((s) => s.toLowerCase()).sort().join('|');
          if (canonSorted !== solSorted) {
            errors.push({
              challengeId: cid,
              severity: 'error',
              message: `multi_select field "${field.id}" solution.canonicalAnswersByField does not match gradingRules.canonicalAnswer`,
            });
          }
        }
        if (/^select\s+the\s+(?:best|primary|single|strongest|most)\b/i.test(field.prompt.trim())) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `multi_select field "${field.id}" prompt implies single selection`,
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

    // Evidence-grounding audit (0 AI calls)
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

    // Cross-component consistency audit (0 AI calls)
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
          critical: r.critical,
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

    // Deterministic Self-Tests (0 AI calls)
    try {
      const canonicalSubmit = gradeAcademySubmission(ch, ch.solution.canonicalAnswersByField);
      if (!canonicalSubmit.correct || canonicalSubmit.scorePercent !== 100) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Canonical self-solve failed: score=${canonicalSubmit.scorePercent}%, correct=${canonicalSubmit.correct}. Missed: ${canonicalSubmit.whatYouMissed.join(' | ')}`,
        });
      }
      if (!canonicalSubmit.solutionBreakdown?.optionExplanationsByField) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Passing submission must attach optionExplanationsByField in solutionBreakdown`,
        });
      }

      const unlocked = buildUnlockedAcademySolution(ch);
      for (const f of ch.investigationFields) {
        if ((unlocked.optionExplanationsByField?.[f.id]?.length ?? 0) !== f.options.length) {
          errors.push({
            challengeId: cid,
            severity: 'error',
            message: `Unlocked solution missing complete option explanations for field "${f.id}"`,
          });
        }
      }

      const emptySubmit = gradeAcademySubmission(ch, {});
      if (emptySubmit.correct || emptySubmit.scorePercent !== 0 || emptySubmit.solutionBreakdown !== null) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Empty submission must score 0%, fail, and return null solutionBreakdown`,
        });
      }

      const adversarial = buildAdversarialSubmissions(ch);
      const bypassRes = gradeAcademySubmission(ch, adversarial.partialCriticalBypass);
      if (bypassRes.correct || !bypassRes.criticalGateFailed || bypassRes.scorePercent >= 80) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Partial critical-bypass submission must fail critical gate (got correct=${bypassRes.correct}, score=${bypassRes.scorePercent}%)`,
        });
      }

      const incRes = gradeAcademySubmission(ch, adversarial.allIncorrect);
      if (incRes.correct || incRes.scorePercent !== 0) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `All-incorrect submission must score 0% and fail (got score=${incRes.scorePercent}%)`,
        });
      }

      const stuffedRes = gradeAcademySubmission(ch, adversarial.stuffedAllOptions);
      if (stuffedRes.correct) {
        errors.push({
          challengeId: cid,
          severity: 'error',
          message: `Select-all stuffed submission must fail (got score=${stuffedRes.scorePercent}%)`,
        });
      }

      // Verify exact multi-select partial credit formula on every multi_select field
      for (const field of ch.investigationFields) {
        if (field.type !== 'multi_select') continue;
        const rule = ruleByFieldId.get(field.id)!;
        const canonIds = Array.isArray(rule.canonicalAnswer)
          ? rule.canonicalAnswer
          : [rule.canonicalAnswer];
        const wrongIds = field.options.map((o) => o.id).filter((id) => !canonIds.includes(id));
        if (canonIds.length >= 2 && wrongIds.length >= 1) {
          const singleCorrectRes = gradeAcademySubmission(ch, {
            ...ch.solution.canonicalAnswersByField,
            [field.id]: [canonIds[0]],
          });
          const fRes = singleCorrectRes.fieldResults.find((r) => r.fieldId === field.id);
          const expectedWeight = Number(((1 / canonIds.length) * field.weight).toFixed(4));
          if (!fRes || Math.abs(fRes.earnedWeight - expectedWeight) > 0.01 || fRes.status !== 'partial') {
            errors.push({
              challengeId: cid,
              severity: 'error',
              message: `multi_select formula mismatch on field "${field.id}": expected earnedWeight=${expectedWeight}, got ${fRes?.earnedWeight}`,
            });
          }

          const allSelectedRes = gradeAcademySubmission(ch, {
            ...ch.solution.canonicalAnswersByField,
            [field.id]: field.options.map((o) => o.id),
          });
          const fAll = allSelectedRes.fieldResults.find((r) => r.fieldId === field.id);
          if (!fAll || fAll.earnedWeight !== 0 || fAll.status !== 'incorrect') {
            errors.push({
              challengeId: cid,
              severity: 'error',
              message: `multi_select select-all must yield 0 credit on field "${field.id}"`,
            });
          }
        }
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
