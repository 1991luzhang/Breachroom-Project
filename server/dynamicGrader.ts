import type { ChallengeDifficulty } from './entitlements';
import type { RubricCategoryAssessment } from './scenarioQuality';

export type DynamicFieldType = 'single_select' | 'multi_select';

export interface DynamicFieldOption {
  id: string;
  label: string;
  description?: string;
}

export interface DynamicInvestigationField {
  id: string;
  label: string;
  prompt: string;
  type: DynamicFieldType;
  weight: number;
  required?: boolean;
  options: DynamicFieldOption[];
  /**
   * Exact number of correct selections expected (1 for single_select, >=2 for multi_select).
   * Safe player-facing metadata that clarifies selection expectations without revealing answers.
   */
  expectedSelectionCount: number;
}

export interface DynamicFieldGradingRule {
  fieldId: string;
  canonicalAnswer: string | string[];
  optionExplanations: Record<string, string>;
  missedGuidance: string;
  correctFeedback?: string;
  critical?: boolean;
}

export interface DynamicFieldEvaluation {
  fieldId: string;
  label: string;
  earnedWeight: number;
  maxWeight: number;
  scorePercent: number;
  status: 'correct' | 'partial' | 'incorrect' | 'missing';
  feedback: string;
  critical?: boolean;
}

export interface DynamicOptionExplanation {
  optionId: string;
  label: string;
  correct: boolean;
  explanation: string;
}

export interface DynamicDeterministicGradeResult {
  correct: boolean;
  resultStatus: 'correct' | 'partially_correct' | 'incorrect';
  scorePercent: number;
  passingScorePercent: number;
  criticalGateFailed: boolean;
  criticalRequirementsFailed: string[];
  fieldResults: DynamicFieldEvaluation[];
  rubricBreakdown: RubricCategoryAssessment[];
  feedback: string;
  whatYouGotRight: string[];
  whatYouMissed: string[];
  keyPointsCovered: string[];
  keyPointsMissed: string[];
  recommendedNextSteps: string[];
}

export interface DynamicSelectionValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  fieldId?: string;
  message: string;
}

export interface DynamicSelectionValidationResult {
  valid: boolean;
  issues: DynamicSelectionValidationIssue[];
}

export const DYNAMIC_PASSING_SCORE_PERCENT = 80;

export const DYNAMIC_SELECTION_TASK_COUNTS: Record<
  ChallengeDifficulty,
  { min: number; max: number }
> = {
  Easy: { min: 2, max: 3 },
  Medium: { min: 3, max: 4 },
  Hard: { min: 3, max: 5 },
  Expert: { min: 4, max: 5 },
};

const LAZY_OPTION_RE =
  /^(?:all of the above|none of the above|both a and b|option\s*[a-h0-9]+|choice\s*[a-h0-9]+|distractor|placeholder|n\/a|not applicable|other|irrelevant)$/i;

const ANSWER_LEAK_RE =
  /(?:\(\s*(?:correct|answer|right|incorrect|wrong|distractor)\s*\)|\[\s*(?:correct|answer|right|incorrect|wrong|distractor)\s*\]|\bcorrect\s+answer\s*:)/i;

const CRITICAL_FIELD_RE =
  /(?:root|cause|remediat|fix|mitigat|harden|contain|control|mechanism|flaw|why_|chain|safeguard|action|escalation|bypass|policy|misconfig|primary)/i;

function normalizeOptionId(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .trim()
    .toLowerCase();
}

function normalizeLabelKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function slugifyId(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

/**
 * Determines whether a Dynamic investigation task represents a critical root-cause
 * or remediation gate. Explicit `rule.critical` always takes precedence.
 */
export function isCriticalDynamicField(
  fields: readonly DynamicInvestigationField[],
  rules: readonly DynamicFieldGradingRule[],
  field: DynamicInvestigationField,
  rule: DynamicFieldGradingRule
): boolean {
  if (typeof rule.critical === 'boolean') {
    return rule.critical;
  }
  const combined = `${field.id} ${field.label}`.toLowerCase();
  if (CRITICAL_FIELD_RE.test(combined)) {
    return true;
  }
  const anyExplicitOrHeuristic = fields.some((f) => {
    const r = rules.find((gr) => gr.fieldId === f.id);
    if (typeof r?.critical === 'boolean') return r.critical;
    return CRITICAL_FIELD_RE.test(`${f.id} ${f.label}`.toLowerCase());
  });
  if (!anyExplicitOrHeuristic && fields.length > 0) {
    const maxWeight = Math.max(...fields.map((f) => f.weight));
    return field.weight === maxWeight;
  }
  return false;
}

/**
 * Strips any server-only grading metadata so public challenge payloads never expose
 * canonical answers or per-option explanations prior to unlock.
 */
export function stripPrivateDynamicFieldData(
  fields: readonly DynamicInvestigationField[] | undefined | null
): DynamicInvestigationField[] {
  if (!Array.isArray(fields) || fields.length === 0) return [];
  return fields.map((field) => ({
    id: field.id,
    label: field.label,
    prompt: field.prompt,
    type: field.type,
    weight: field.weight,
    ...(typeof field.required === 'boolean' ? { required: field.required } : {}),
    expectedSelectionCount:
      field.type === 'single_select'
        ? 1
        : Math.max(2, Math.floor(Number(field.expectedSelectionCount) || 2)),
    options: Array.isArray(field.options)
      ? field.options.map((opt: DynamicFieldOption) => ({
          id: opt.id,
          label: opt.label,
          ...(opt.description ? { description: opt.description } : {}),
        }))
      : [],
  }));
}

/**
 * Sanitizes a submitted or drafted answers map against the known selection fields.
 * Drops unknown field IDs or invalid option IDs without throwing.
 */
export function sanitizeDynamicAnswersMap(
  fields: readonly DynamicInvestigationField[],
  rawAnswers: Record<string, unknown> | undefined | null
): Record<string, string | string[]> {
  const sanitized: Record<string, string | string[]> = {};
  const source = rawAnswers && typeof rawAnswers === 'object' ? rawAnswers : {};

  for (const field of fields) {
    const optionIdByNormalized = new Map<string, string>();
    for (const opt of field.options) {
      optionIdByNormalized.set(normalizeOptionId(opt.id), opt.id);
    }
    const rawVal = (source as Record<string, unknown>)[field.id];
    if (field.type === 'multi_select') {
      const candidates = Array.isArray(rawVal)
        ? rawVal
        : typeof rawVal === 'string' && rawVal.trim()
          ? [rawVal]
          : [];
      const seen = new Set<string>();
      const validIds: string[] = [];
      for (const item of candidates) {
        if (typeof item !== 'string') continue;
        const canonical = optionIdByNormalized.get(normalizeOptionId(item));
        if (canonical && !seen.has(canonical)) {
          seen.add(canonical);
          validIds.push(canonical);
        }
      }
      sanitized[field.id] = validIds;
    } else {
      const scalar =
        typeof rawVal === 'string'
          ? rawVal
          : Array.isArray(rawVal) && typeof rawVal[0] === 'string'
            ? rawVal[0]
            : '';
      const canonical = optionIdByNormalized.get(normalizeOptionId(scalar));
      sanitized[field.id] = canonical ?? '';
    }
  }

  return sanitized;
}

/**
 * Formats player selection answers into a human-readable summary string for
 * attempt history, AI Assistant context (visible selections only), and logs.
 */
export function formatDynamicSelectionSummary(
  fields: readonly DynamicInvestigationField[],
  answers: Record<string, string | string[] | undefined>
): string {
  const lines: string[] = [];
  for (const field of fields) {
    const labelById = new Map(field.options.map((o) => [o.id, o.label]));
    const raw = answers[field.id];
    if (field.type === 'multi_select') {
      const selected = Array.isArray(raw) ? raw : [];
      const labels = selected.map((id) => labelById.get(id) ?? id).filter(Boolean);
      if (labels.length > 0) {
        lines.push(`${field.label}: ${labels.join('; ')}`);
      }
    } else if (typeof raw === 'string' && raw.trim()) {
      lines.push(`${field.label}: ${labelById.get(raw) ?? raw}`);
    }
  }
  return lines.join('\n').trim();
}

export function hasSelectionGradingTasks(scenario: {
  isLegacyFreeText?: boolean;
  investigationFields?: readonly DynamicInvestigationField[] | null;
  gradingRules?: readonly DynamicFieldGradingRule[] | null;
} | null | undefined): boolean {
  if (!scenario || scenario.isLegacyFreeText === true) return false;
  const fields: readonly DynamicInvestigationField[] = Array.isArray(scenario.investigationFields)
    ? scenario.investigationFields
    : [];
  const rules: readonly DynamicFieldGradingRule[] = Array.isArray(scenario.gradingRules)
    ? scenario.gradingRules
    : [];
  if (fields.length === 0 || rules.length === 0) return false;

  const ruleMap = new Map(
    rules
      .filter((r): r is DynamicFieldGradingRule => Boolean(r && typeof r.fieldId === 'string' && r.fieldId.trim()))
      .map((r) => [r.fieldId, r])
  );
  let totalWeight = 0;
  for (const field of fields) {
    if (!field || typeof field.id !== 'string' || !field.id.trim()) return false;
    if (field.type !== 'single_select' && field.type !== 'multi_select') return false;
    if (!Array.isArray(field.options) || field.options.length < 2) return false;
    const optionIds = new Set(field.options.map((o: DynamicFieldOption) => normalizeOptionId(o.id)));
    if (optionIds.size < 2) return false;
    const rule = ruleMap.get(field.id);
    if (!rule) return false;
    if (field.type === 'multi_select') {
      if (!Array.isArray(rule.canonicalAnswer) || rule.canonicalAnswer.length === 0) return false;
      if (!rule.canonicalAnswer.every((id) => typeof id === 'string' && optionIds.has(normalizeOptionId(id)))) {
        return false;
      }
    } else {
      if (typeof rule.canonicalAnswer !== 'string' || !optionIds.has(normalizeOptionId(rule.canonicalAnswer))) {
        return false;
      }
    }
    const w = typeof field.weight === 'number' && Number.isFinite(field.weight) ? field.weight : 0;
    totalWeight += w;
  }
  return totalWeight > 0;
}

/**
 * Builds canonical answers and per-option explanations for unlocked solution views.
 * MUST ONLY be called when the challenge is solved or explicitly unlocked via View Solution.
 */
export function buildDynamicUnlockedOptionAnalysis(
  fields: readonly DynamicInvestigationField[],
  rules: readonly DynamicFieldGradingRule[]
): {
  canonicalAnswersByField: Record<string, string | string[]>;
  optionExplanationsByField: Record<string, DynamicOptionExplanation[]>;
} {
  const ruleByFieldId = new Map(rules.map((r) => [r.fieldId, r]));
  const canonicalAnswersByField: Record<string, string | string[]> = {};
  const optionExplanationsByField: Record<string, DynamicOptionExplanation[]> = {};

  for (const field of fields) {
    const rule = ruleByFieldId.get(field.id);
    if (!rule) continue;

    const correctIds = (
      Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer]
    )
      .map((id) => String(id).trim())
      .filter(Boolean);
    const correctNormalizedSet = new Set(correctIds.map(normalizeOptionId));

    canonicalAnswersByField[field.id] =
      field.type === 'multi_select' ? correctIds : (correctIds[0] ?? '');

    optionExplanationsByField[field.id] = field.options.map((opt: DynamicFieldOption) => {
      const isCorrect = correctNormalizedSet.has(normalizeOptionId(opt.id));
      const explanation =
        rule.optionExplanations?.[opt.id]?.trim() ||
        (isCorrect
          ? 'Directly supported by the technical evidence in the incident artifacts.'
          : 'Not supported by the provided incident artifacts or conflicts with observed telemetry.');
      return {
        optionId: opt.id,
        label: opt.label,
        correct: isCorrect,
        explanation,
      };
    });
  }

  return { canonicalAnswersByField, optionExplanationsByField };
}

function gradeSingleDynamicField(
  fields: readonly DynamicInvestigationField[],
  rules: readonly DynamicFieldGradingRule[],
  field: DynamicInvestigationField,
  rule: DynamicFieldGradingRule,
  rawAnswer: string | string[] | undefined
): DynamicFieldEvaluation {
  const maxWeight = field.weight;
  const critical = isCriticalDynamicField(fields, rules, field, rule);
  const validOptionIds = new Set(field.options.map((o) => normalizeOptionId(o.id)));

  if (field.type === 'multi_select') {
    const expectedSet = new Set(
      (Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer])
        .map(normalizeOptionId)
        .filter((id) => id.length > 0 && validOptionIds.has(id))
    );
    const totalCorrectOptions = expectedSet.size;
    const totalIncorrectOptions = Math.max(1, validOptionIds.size - totalCorrectOptions);

    const submittedArr = Array.isArray(rawAnswer)
      ? rawAnswer
      : typeof rawAnswer === 'string' && rawAnswer.trim()
        ? [rawAnswer]
        : [];
    const submittedSet = new Set(
      submittedArr
        .map(normalizeOptionId)
        .filter((id) => id.length > 0 && validOptionIds.has(id))
    );

    if (submittedSet.size === 0) {
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight: 0,
        maxWeight,
        scorePercent: 0,
        status: 'missing',
        critical,
        feedback: `No selection provided. ${rule.missedGuidance}`,
      };
    }

    let correctSelections = 0;
    let incorrectSelections = 0;
    for (const id of submittedSet) {
      if (expectedSet.has(id)) {
        correctSelections += 1;
      } else {
        incorrectSelections += 1;
      }
    }

    if (correctSelections === totalCorrectOptions && incorrectSelections === 0) {
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight: maxWeight,
        maxWeight,
        scorePercent: 100,
        status: 'correct',
        critical,
        feedback:
          rule.correctFeedback?.trim() ||
          `All ${totalCorrectOptions} required options selected accurately.`,
      };
    }

    // Exact deterministic partial-credit formula:
    // Score = max(0, correctSelections / totalCorrectOptions - incorrectSelections / totalIncorrectOptions) * taskWeight
    const ratio = Math.max(
      0,
      correctSelections / Math.max(1, totalCorrectOptions) -
        incorrectSelections / totalIncorrectOptions
    );
    const earnedWeight = Number((ratio * maxWeight).toFixed(4));
    const scorePercent = Math.round(ratio * 100);
    const status: DynamicFieldEvaluation['status'] = ratio > 0 ? 'partial' : 'incorrect';

    let detail: string;
    if (correctSelections > 0 && incorrectSelections > 0) {
      detail = `Selected ${correctSelections} of ${totalCorrectOptions} correct option${totalCorrectOptions === 1 ? '' : 's'} with ${incorrectSelections} incorrect selection${incorrectSelections === 1 ? '' : 's'}.`;
    } else if (correctSelections > 0) {
      detail = `Selected ${correctSelections} of ${totalCorrectOptions} required options.`;
    } else {
      detail = 'None of the selected options match the incident evidence.';
    }

    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight,
      maxWeight,
      scorePercent,
      status,
      critical,
      feedback: `${detail} ${rule.missedGuidance}`,
    };
  }

  // single_select: full weight or 0 by stable option ID
  const expectedId = normalizeOptionId(
    Array.isArray(rule.canonicalAnswer) ? (rule.canonicalAnswer[0] ?? '') : rule.canonicalAnswer
  );
  const rawScalar = Array.isArray(rawAnswer)
    ? (rawAnswer[0] ?? '')
    : typeof rawAnswer === 'string'
      ? rawAnswer
      : '';
  const submittedId = normalizeOptionId(rawScalar);

  if (!submittedId) {
    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight: 0,
      maxWeight,
      scorePercent: 0,
      status: 'missing',
      critical,
      feedback: `No selection provided. ${rule.missedGuidance}`,
    };
  }

  if (validOptionIds.has(submittedId) && submittedId === expectedId) {
    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight: maxWeight,
      maxWeight,
      scorePercent: 100,
      status: 'correct',
      critical,
      feedback:
        rule.correctFeedback?.trim() || `${field.label} verified against challenge evidence.`,
    };
  }

  return {
    fieldId: field.id,
    label: field.label,
    earnedWeight: 0,
    maxWeight,
    scorePercent: 0,
    status: 'incorrect',
    critical,
    feedback: rule.missedGuidance,
  };
}

/**
 * Deterministically grades a Dynamic Challenge selection submission with zero AI calls.
 */
export function gradeDynamicSelectionSubmission(params: {
  investigationFields: readonly DynamicInvestigationField[];
  gradingRules: readonly DynamicFieldGradingRule[];
  submittedAnswers: Record<string, string | string[] | undefined>;
  passingScorePercent?: number;
}): DynamicDeterministicGradeResult {
  const passingScorePercent = params.passingScorePercent ?? DYNAMIC_PASSING_SCORE_PERCENT;
  const ruleByFieldId = new Map(params.gradingRules.map((r) => [r.fieldId, r]));
  const fieldResults: DynamicFieldEvaluation[] = [];
  const rubricBreakdown: RubricCategoryAssessment[] = [];
  const whatYouGotRight: string[] = [];
  const whatYouMissed: string[] = [];
  const keyPointsCovered: string[] = [];
  const keyPointsMissed: string[] = [];
  const recommendedNextSteps: string[] = [];
  const criticalRequirementsFailed: string[] = [];

  let totalMaxWeight = 0;
  let totalEarnedWeight = 0;

  for (const field of params.investigationFields) {
    const rule = ruleByFieldId.get(field.id);
    if (!rule) {
      throw new Error(`Missing deterministic grading rule for dynamic field "${field.id}"`);
    }
    const evalResult = gradeSingleDynamicField(
      params.investigationFields,
      params.gradingRules,
      field,
      rule,
      params.submittedAnswers[field.id]
    );
    fieldResults.push(evalResult);
    totalMaxWeight += evalResult.maxWeight;
    totalEarnedWeight += evalResult.earnedWeight;

    rubricBreakdown.push({
      category: field.label,
      scorePercent: evalResult.scorePercent,
      maxWeight: field.weight,
      assessment:
        evalResult.status === 'correct'
          ? 'strong'
          : evalResult.status === 'partial'
            ? 'partial'
            : evalResult.status === 'missing'
              ? 'missing'
              : 'incorrect',
      rationale: evalResult.feedback,
    });

    if (evalResult.critical && evalResult.scorePercent < passingScorePercent) {
      criticalRequirementsFailed.push(
        `${field.label}: critical root-cause or remediation criterion not met (${evalResult.scorePercent}%)`
      );
    }

    if (evalResult.status === 'correct') {
      whatYouGotRight.push(`${field.label}: ${evalResult.feedback}`);
      keyPointsCovered.push(field.label);
    } else if (evalResult.status === 'partial') {
      whatYouGotRight.push(`${field.label}: Partially Correct (${evalResult.scorePercent}%).`);
      whatYouMissed.push(`${field.label}: ${evalResult.feedback}`);
      keyPointsMissed.push(field.label);
      recommendedNextSteps.push(`Refine "${field.label}" by re-checking the supporting artifacts.`);
    } else {
      whatYouMissed.push(`${field.label}: ${evalResult.feedback}`);
      keyPointsMissed.push(field.label);
      recommendedNextSteps.push(`Investigate "${field.label}" further using the evidence artifacts.`);
    }
  }

  const rawScorePercent =
    totalMaxWeight > 0 ? Math.min(100, Math.round((totalEarnedWeight / totalMaxWeight) * 100)) : 0;
  const criticalGateFailed = criticalRequirementsFailed.length > 0;
  const scorePercent = criticalGateFailed
    ? Math.min(rawScorePercent, passingScorePercent - 1)
    : rawScorePercent;
  const correct = !criticalGateFailed && scorePercent >= passingScorePercent;

  const resultStatus: 'correct' | 'partially_correct' | 'incorrect' = correct
    ? 'correct'
    : scorePercent > 0 || fieldResults.some((r) => r.status === 'correct' || r.status === 'partial')
      ? 'partially_correct'
      : 'incorrect';

  let feedback: string;
  if (scorePercent === 100 && correct) {
    feedback =
      'Complete investigation validated. Every selection matched the incident evidence and remediation criteria.';
  } else if (correct) {
    feedback = `Investigation passed (${scorePercent}%). Core root cause and remediation are verified; review any partially correct tasks below to reach 100%.`;
  } else if (criticalGateFailed && rawScorePercent >= passingScorePercent) {
    feedback = `Critical requirement not met (capped at ${scorePercent}%). Passing requires accurately identifying the critical root cause and remediation criteria.`;
  } else if (scorePercent >= 50) {
    feedback = `Partial investigation (${scorePercent}%). Several selections align with the evidence, but you need ${passingScorePercent}%+ and all critical criteria satisfied to pass. Revise your selections and resubmit.`;
  } else {
    feedback = `Investigation needs further evidence correlation (${scorePercent}%). Re-examine the artifacts, revise your selections, and use hints if needed.`;
  }

  return {
    correct,
    resultStatus,
    scorePercent,
    passingScorePercent,
    criticalGateFailed,
    criticalRequirementsFailed,
    fieldResults,
    rubricBreakdown,
    feedback,
    whatYouGotRight,
    whatYouMissed,
    keyPointsCovered,
    keyPointsMissed,
    recommendedNextSteps: correct ? [] : recommendedNextSteps.slice(0, 4),
  };
}

export interface RawSelectionTaskInput {
  id?: unknown;
  label?: unknown;
  prompt?: unknown;
  type?: unknown;
  weight?: unknown;
  critical?: unknown;
  options?: unknown;
  correctOptionIds?: unknown;
  canonicalAnswer?: unknown;
  optionExplanations?: unknown;
  missedGuidance?: unknown;
  correctFeedback?: unknown;
}

/**
 * Normalizes AI-generated or deserialized raw task objects into canonical
 * `DynamicInvestigationField[]` and `DynamicFieldGradingRule[]` with weights summing to 100.
 */
export function normalizeRawDynamicSelectionTasks(
  rawTasks: unknown
): {
  investigationFields: DynamicInvestigationField[];
  gradingRules: DynamicFieldGradingRule[];
} {
  if (!Array.isArray(rawTasks) || rawTasks.length === 0) {
    return { investigationFields: [], gradingRules: [] };
  }

  const fields: DynamicInvestigationField[] = [];
  const rules: DynamicFieldGradingRule[] = [];
  const usedFieldIds = new Set<string>();

  for (let i = 0; i < rawTasks.length; i += 1) {
    const raw = rawTasks[i];
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as RawSelectionTaskInput;

    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const prompt = typeof rec.prompt === 'string' ? rec.prompt.trim() : '';
    if (!label || !prompt) continue;

    let fieldId = slugifyId(typeof rec.id === 'string' ? rec.id : label, `task_${i + 1}`);
    while (usedFieldIds.has(fieldId)) {
      fieldId = `${fieldId}_${i + 1}`;
    }
    usedFieldIds.add(fieldId);

    const rawType = typeof rec.type === 'string' ? rec.type.trim().toLowerCase() : '';
    const type: DynamicFieldType =
      rawType === 'multi_select' || rawType === 'multiple_select' || rawType === 'checkbox'
        ? 'multi_select'
        : 'single_select';

    const rawOptions = Array.isArray(rec.options) ? rec.options : [];
    const options: DynamicFieldOption[] = [];
    const usedOptIds = new Set<string>();
    const rawToNormalizedOptId = new Map<string, string>();
    const optionExplanations: Record<string, string> = {};

    const topLevelExplanations: Record<string, string> = {};
    if (rec.optionExplanations && typeof rec.optionExplanations === 'object' && !Array.isArray(rec.optionExplanations)) {
      for (const [k, v] of Object.entries(rec.optionExplanations as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) {
          topLevelExplanations[k.trim()] = v.trim();
          topLevelExplanations[normalizeOptionId(k)] = v.trim();
        }
      }
    } else if (Array.isArray(rec.optionExplanations)) {
      for (const item of rec.optionExplanations) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Record<string, unknown>;
        const oid = typeof entry.optionId === 'string' ? entry.optionId.trim() : typeof entry.id === 'string' ? entry.id.trim() : '';
        const exp = typeof entry.explanation === 'string' ? entry.explanation.trim() : '';
        if (oid && exp) {
          topLevelExplanations[oid] = exp;
          topLevelExplanations[normalizeOptionId(oid)] = exp;
        }
      }
    }

    const inlineCorrectIds: string[] = [];

    for (let j = 0; j < rawOptions.length; j += 1) {
      const ro = rawOptions[j];
      if (!ro || typeof ro !== 'object') continue;
      const optRec = ro as Record<string, unknown>;
      const optLabel = typeof optRec.label === 'string' ? optRec.label.trim() : '';
      if (!optLabel) continue;

      const rawIdStr = typeof optRec.id === 'string' ? optRec.id.trim() : '';
      let optId = slugifyId(rawIdStr || `${fieldId}_opt_${j + 1}`, `${fieldId}_opt_${j + 1}`);
      while (usedOptIds.has(optId)) {
        optId = `${optId}_${j + 1}`;
      }
      usedOptIds.add(optId);
      if (rawIdStr) {
        rawToNormalizedOptId.set(normalizeOptionId(rawIdStr), optId);
      }
      rawToNormalizedOptId.set(normalizeOptionId(optId), optId);

      const description =
        typeof optRec.description === 'string' && optRec.description.trim()
          ? optRec.description.trim()
          : undefined;

      options.push({
        id: optId,
        label: optLabel,
        ...(description ? { description } : {}),
      });

      const inlineExp =
        typeof optRec.explanation === 'string' && optRec.explanation.trim()
          ? optRec.explanation.trim()
          : topLevelExplanations[rawIdStr] ||
            topLevelExplanations[normalizeOptionId(rawIdStr)] ||
            topLevelExplanations[optId] ||
            topLevelExplanations[normalizeOptionId(optId)] ||
            '';
      if (inlineExp) {
        optionExplanations[optId] = inlineExp;
      }

      if (optRec.isCorrect === true || optRec.correct === true) {
        inlineCorrectIds.push(optId);
      }
    }

    if (options.length === 0) continue;

    const rawCanonical =
      Array.isArray(rec.correctOptionIds) && rec.correctOptionIds.length > 0
        ? rec.correctOptionIds
        : Array.isArray(rec.canonicalAnswer) && rec.canonicalAnswer.length > 0
          ? rec.canonicalAnswer
          : typeof rec.canonicalAnswer === 'string' && rec.canonicalAnswer.trim()
            ? [rec.canonicalAnswer.trim()]
            : inlineCorrectIds;

    const resolvedCorrectIds: string[] = [];
    const seenCorrect = new Set<string>();
    for (const rawId of rawCanonical) {
      if (typeof rawId !== 'string') continue;
      const mapped = rawToNormalizedOptId.get(normalizeOptionId(rawId));
      if (mapped && !seenCorrect.has(mapped)) {
        seenCorrect.add(mapped);
        resolvedCorrectIds.push(mapped);
      }
    }

    const canonicalAnswer: string | string[] =
      type === 'multi_select' ? resolvedCorrectIds : (resolvedCorrectIds[0] ?? '');

    const rawWeight = Number(rec.weight);
    const weight = Number.isFinite(rawWeight) && rawWeight > 0 ? Math.round(rawWeight) : 25;

    fields.push({
      id: fieldId,
      label,
      prompt,
      type,
      weight,
      required: true,
      options,
      expectedSelectionCount:
        type === 'multi_select' ? Math.max(2, resolvedCorrectIds.length) : 1,
    });

    rules.push({
      fieldId,
      canonicalAnswer,
      optionExplanations,
      missedGuidance:
        typeof rec.missedGuidance === 'string' && rec.missedGuidance.trim()
          ? rec.missedGuidance.trim()
          : `Re-examine the incident artifacts to verify ${label.toLowerCase()}.`,
      ...(typeof rec.correctFeedback === 'string' && rec.correctFeedback.trim()
        ? { correctFeedback: rec.correctFeedback.trim() }
        : {}),
      ...(typeof rec.critical === 'boolean' ? { critical: rec.critical } : {}),
    });
  }

  // Normalize weights to sum cleanly to 100
  if (fields.length > 0) {
    const sum = fields.reduce((acc, f) => acc + f.weight, 0);
    if (sum !== 100) {
      let running = 0;
      for (let i = 0; i < fields.length; i += 1) {
        if (i === fields.length - 1) {
          fields[i].weight = Math.max(1, 100 - running);
        } else {
          const scaled = Math.max(1, Math.round((fields[i].weight / Math.max(1, sum)) * 100));
          fields[i].weight = scaled;
          running += scaled;
        }
      }
    }
  }

  return { investigationFields: fields, gradingRules: rules };
}

/**
 * Validates Dynamic Challenge selection tasks and grading rules before serving a challenge.
 * Enforces structural, technical, anti-leak, per-option explanation, and adversarial grading checks.
 */
export function validateDynamicSelectionTasks(params: {
  difficulty: ChallengeDifficulty;
  investigationFields: readonly DynamicInvestigationField[] | undefined | null;
  gradingRules: readonly DynamicFieldGradingRule[] | undefined | null;
  evidenceTexts?: readonly string[];
}): DynamicSelectionValidationResult {
  const issues: DynamicSelectionValidationIssue[] = [];
  const fields = params.investigationFields ?? [];
  const rules = params.gradingRules ?? [];
  const expectedRange = DYNAMIC_SELECTION_TASK_COUNTS[params.difficulty] ?? { min: 2, max: 5 };

  if (fields.length < expectedRange.min || fields.length > expectedRange.max) {
    issues.push({
      code: 'selection_task_count_out_of_range',
      severity: 'error',
      message: `${params.difficulty} challenges require ${expectedRange.min}-${expectedRange.max} selection investigation tasks (found ${fields.length}).`,
    });
  }

  if (fields.length === 0) {
    return { valid: false, issues };
  }

  const ruleByFieldId = new Map(rules.map((r) => [r.fieldId, r]));
  const seenFieldIds = new Set<string>();
  let totalWeight = 0;

  for (const field of fields) {
    if (!field.id?.trim() || seenFieldIds.has(field.id)) {
      issues.push({
        code: 'duplicate_or_empty_field_id',
        severity: 'error',
        fieldId: field.id,
        message: `Investigation task "${field.label}" has an empty or duplicate field ID.`,
      });
    }
    seenFieldIds.add(field.id);
    totalWeight += Number(field.weight) || 0;

    if (!field.label?.trim() || !field.prompt?.trim()) {
      issues.push({
        code: 'missing_field_prompt',
        severity: 'error',
        fieldId: field.id,
        message: `Task "${field.id}" must define both label and prompt.`,
      });
    }

    if (ANSWER_LEAK_RE.test(field.prompt) || ANSWER_LEAK_RE.test(field.label)) {
      issues.push({
        code: 'prompt_answer_leakage',
        severity: 'error',
        fieldId: field.id,
        message: `Task "${field.id}" prompt or label contains answer leakage markers.`,
      });
    }

    if (!Array.isArray(field.options) || field.options.length < 4 || field.options.length > 8) {
      issues.push({
        code: 'option_count_out_of_range',
        severity: 'error',
        fieldId: field.id,
        message: `Task "${field.id}" must have 4-8 options (found ${field.options?.length ?? 0}).`,
      });
      continue;
    }

    const seenOptIds = new Set<string>();
    const seenOptLabels = new Set<string>();
    for (const opt of field.options) {
      if (!opt.id?.trim() || seenOptIds.has(normalizeOptionId(opt.id))) {
        issues.push({
          code: 'duplicate_option_id',
          severity: 'error',
          fieldId: field.id,
          message: `Task "${field.id}" has a duplicate or empty option ID "${opt.id}".`,
        });
      }
      seenOptIds.add(normalizeOptionId(opt.id));

      const labelKey = normalizeLabelKey(opt.label || '');
      if (!labelKey || opt.label.trim().length < 4) {
        issues.push({
          code: 'option_label_too_short',
          severity: 'error',
          fieldId: field.id,
          message: `Task "${field.id}" option "${opt.id}" has an empty or overly short label.`,
        });
      } else if (seenOptLabels.has(labelKey)) {
        issues.push({
          code: 'duplicate_option_label',
          severity: 'error',
          fieldId: field.id,
          message: `Task "${field.id}" contains duplicate option labels ("${opt.label}").`,
        });
      }
      seenOptLabels.add(labelKey);

      if (LAZY_OPTION_RE.test(opt.label.trim())) {
        issues.push({
          code: 'lazy_distractor_option',
          severity: 'error',
          fieldId: field.id,
          message: `Task "${field.id}" option "${opt.label}" uses a disallowed generic/lazy distractor label.`,
        });
      }

      const LEAKY_ID_RE =
        /(?:^|[_-])(?:correct|wrong|incorrect|distractor|answer|solution|true|false)(?:$|[_-])/i;
      if (
        LEAKY_ID_RE.test(opt.id) ||
        ANSWER_LEAK_RE.test(opt.label) ||
        (opt.description && ANSWER_LEAK_RE.test(opt.description))
      ) {
        issues.push({
          code: 'option_answer_leakage',
          severity: 'error',
          fieldId: field.id,
          message: `Task "${field.id}" option "${opt.id}" leaks correctness metadata in visible ID or text.`,
        });
      }
    }

    const rule = ruleByFieldId.get(field.id);
    if (!rule) {
      issues.push({
        code: 'missing_grading_rule',
        severity: 'error',
        fieldId: field.id,
        message: `Task "${field.id}" is missing a server-side grading rule.`,
      });
      continue;
    }

    const validIds = new Set(field.options.map((o) => normalizeOptionId(o.id)));
    const canonicalList = (
      Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer]
    )
      .map(normalizeOptionId)
      .filter((id) => id.length > 0);
    const uniqueCanonical = Array.from(new Set(canonicalList));
    const invalidCanonical = uniqueCanonical.filter((id) => !validIds.has(id));
    if (invalidCanonical.length > 0) {
      issues.push({
        code: 'canonical_answer_unknown_option',
        severity: 'error',
        fieldId: field.id,
        message: `Task "${field.id}" canonical answer references unknown option IDs: ${invalidCanonical.join(', ')}.`,
      });
    }

    if (field.type === 'single_select') {
      if (uniqueCanonical.length !== 1) {
        issues.push({
          code: 'single_select_invalid_correct_count',
          severity: 'error',
          fieldId: field.id,
          message: `Single-select task "${field.id}" must have exactly 1 correct option (found ${uniqueCanonical.length}).`,
        });
      }
      if (field.expectedSelectionCount !== 1) {
        issues.push({
          code: 'expected_selection_count_mismatch',
          severity: 'error',
          fieldId: field.id,
          message: `Single-select task "${field.id}" must set expectedSelectionCount = 1.`,
        });
      }
    } else {
      const incorrectCount = validIds.size - uniqueCanonical.length;
      if (uniqueCanonical.length < 2) {
        issues.push({
          code: 'multi_select_too_few_correct',
          severity: 'error',
          fieldId: field.id,
          message: `Multi-select task "${field.id}" must have at least 2 correct options (found ${uniqueCanonical.length}).`,
        });
      }
      if (incorrectCount < 2) {
        issues.push({
          code: 'multi_select_too_few_incorrect',
          severity: 'error',
          fieldId: field.id,
          message: `Multi-select task "${field.id}" must have at least 2 incorrect distractors (found ${incorrectCount}).`,
        });
      }
      if (field.expectedSelectionCount !== uniqueCanonical.length) {
        issues.push({
          code: 'expected_selection_count_mismatch',
          severity: 'error',
          fieldId: field.id,
          message: `Multi-select task "${field.id}" expectedSelectionCount (${field.expectedSelectionCount}) must equal canonical answer count (${uniqueCanonical.length}).`,
        });
      }
    }

    // Verify pregenerated per-option explanations exist for EVERY option
    for (const opt of field.options) {
      const exp = rule.optionExplanations?.[opt.id]?.trim() ?? '';
      if (exp.length < 18) {
        issues.push({
          code: 'missing_option_explanation',
          severity: 'error',
          fieldId: field.id,
          message: `Task "${field.id}" option "${opt.id}" must include a pregenerated technical explanation (>= 18 chars).`,
        });
      }
    }
  }

  if (totalWeight !== 100) {
    issues.push({
      code: 'task_weights_sum_invalid',
      severity: 'error',
      message: `Investigation task weights must sum to 100 (found ${totalWeight}).`,
    });
  }

  // Adversarial deterministic self-tests if structural validation passed
  const hasStructuralErrors = issues.some((i) => i.severity === 'error');
  if (!hasStructuralErrors) {
    // 1. Canonical answers must score 100% and pass
    const canonicalSubmission: Record<string, string | string[]> = {};
    const allOptionsSubmission: Record<string, string | string[]> = {};
    const allWrongSubmission: Record<string, string | string[]> = {};
    for (const field of fields) {
      const rule = ruleByFieldId.get(field.id)!;
      const correctSet = new Set(
        (Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer]).map(
          normalizeOptionId
        )
      );
      canonicalSubmission[field.id] = rule.canonicalAnswer;
      allOptionsSubmission[field.id] =
        field.type === 'multi_select'
          ? field.options.map((o) => o.id)
          : (field.options.find((o) => !correctSet.has(normalizeOptionId(o.id)))?.id ?? '');
      const wrongIds = field.options
        .filter((o) => !correctSet.has(normalizeOptionId(o.id)))
        .map((o) => o.id);
      allWrongSubmission[field.id] =
        field.type === 'multi_select' ? wrongIds.slice(0, 2) : (wrongIds[0] ?? '');
    }

    const perfectGrade = gradeDynamicSelectionSubmission({
      investigationFields: fields,
      gradingRules: rules,
      submittedAnswers: canonicalSubmission,
    });
    if (!perfectGrade.correct || perfectGrade.scorePercent !== 100) {
      issues.push({
        code: 'adversarial_canonical_failed',
        severity: 'error',
        message: `Adversarial check failed: canonical answers scored ${perfectGrade.scorePercent}% (correct=${perfectGrade.correct}).`,
      });
    }

    const emptyGrade = gradeDynamicSelectionSubmission({
      investigationFields: fields,
      gradingRules: rules,
      submittedAnswers: {},
    });
    if (emptyGrade.correct || emptyGrade.scorePercent !== 0) {
      issues.push({
        code: 'adversarial_empty_passed',
        severity: 'error',
        message: `Adversarial check failed: empty submission scored ${emptyGrade.scorePercent}%.`,
      });
    }

    const allSelectedGrade = gradeDynamicSelectionSubmission({
      investigationFields: fields,
      gradingRules: rules,
      submittedAnswers: allOptionsSubmission,
    });
    for (const fr of allSelectedGrade.fieldResults) {
      const f = fields.find((x) => x.id === fr.fieldId);
      if (f?.type === 'multi_select' && fr.scorePercent !== 0) {
        issues.push({
          code: 'adversarial_select_all_nonzero',
          severity: 'error',
          fieldId: f.id,
          message: `Adversarial check failed: selecting all options on multi-select "${f.id}" yielded ${fr.scorePercent}% instead of 0%.`,
        });
      }
    }

    const wrongGrade = gradeDynamicSelectionSubmission({
      investigationFields: fields,
      gradingRules: rules,
      submittedAnswers: allWrongSubmission,
    });
    if (wrongGrade.correct || wrongGrade.scorePercent !== 0) {
      issues.push({
        code: 'adversarial_wrong_passed',
        severity: 'error',
        message: `Adversarial check failed: all-incorrect submission scored ${wrongGrade.scorePercent}%.`,
      });
    }
  }

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    issues,
  };
}
