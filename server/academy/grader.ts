import {
  ACADEMY_PASSING_SCORE_PERCENT,
  type AcademyFieldEvaluation,
  type AcademyInvestigationField,
  type AcademyOptionExplanation,
  type AcademySolutionBreakdown,
  type AcademySubmitResponse,
} from '../../shared/academy';
import type {
  AcademyFieldGradingRule,
  AcademyServerChallengeDefinition,
} from './types';

function normalizeOptionId(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Determines whether a field represents a critical root-cause or remediation gate.
 * Explicit `rule.critical` always takes precedence; otherwise root-cause, remediation,
 * containment, and hardening fields are treated as critical so easier fields can never
 * bypass core incident understanding or safe remediation.
 */
export function isCriticalInvestigationField(
  challenge: AcademyServerChallengeDefinition,
  field: AcademyInvestigationField,
  rule: AcademyFieldGradingRule
): boolean {
  if (typeof rule.critical === 'boolean') {
    return rule.critical;
  }
  const combined = `${field.id} ${field.label}`.toLowerCase();
  if (
    /(?:remediat|fix|mitigat|harden|contain|control|root|cause|reason|mechanism|rationale|flaw|why_|chain|strategy|safeguard|action|escalation|bypass|policy_bug|verify_mode|cap_drop|imds_fix|sa_field_fix|auth_fix|portsec|bpduguard|dai_enable|vrf_bind|strict_urpf|gtsm_cmd|copp_fix|vty_transport|vty_acl|disable_http|enforce_v2|interface_cdp|dangerous_directive)/i.test(
      combined
    )
  ) {
    return true;
  }
  const anyExplicitOrHeuristic = challenge.investigationFields.some((f) => {
    const r = challenge.gradingRules.find((gr) => gr.fieldId === f.id);
    if (typeof r?.critical === 'boolean') return r.critical;
    const c = `${f.id} ${f.label}`.toLowerCase();
    return /(?:remediat|fix|mitigat|harden|contain|control|root|cause|reason|mechanism|rationale|flaw|why_|chain|strategy|safeguard|action|escalation|bypass)/i.test(
      c
    );
  });
  if (!anyExplicitOrHeuristic) {
    const maxWeight = Math.max(...challenge.investigationFields.map((f) => f.weight));
    return field.weight === maxWeight;
  }
  return false;
}

/**
 * Builds the unlocked official solution breakdown with full per-option explanations
 * for every correct and incorrect option. Must ONLY be called when the challenge is
 * solved or the player explicitly unlocks the solution.
 */
export function buildUnlockedAcademySolution(
  challenge: AcademyServerChallengeDefinition
): AcademySolutionBreakdown {
  const ruleByFieldId = new Map(challenge.gradingRules.map((r) => [r.fieldId, r]));
  const optionExplanationsByField: Record<string, AcademyOptionExplanation[]> = {};

  for (const field of challenge.investigationFields) {
    const rule = ruleByFieldId.get(field.id);
    if (!rule) continue;
    const correctSet = new Set(
      (Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer]).map(
        normalizeOptionId
      )
    );
    optionExplanationsByField[field.id] = field.options.map((opt) => ({
      optionId: opt.id,
      label: opt.label,
      correct: correctSet.has(normalizeOptionId(opt.id)),
      explanation:
        rule.optionExplanations?.[opt.id] ??
        (correctSet.has(normalizeOptionId(opt.id))
          ? 'This option matches the technical evidence observed in the artifacts.'
          : 'This option is not supported by the provided incident artifacts.'),
    }));
  }

  return {
    ...challenge.solution,
    optionExplanationsByField,
  };
}

function gradeSingleField(
  challenge: AcademyServerChallengeDefinition,
  field: AcademyInvestigationField,
  rule: AcademyFieldGradingRule,
  rawAnswer: string | string[] | undefined
): AcademyFieldEvaluation {
  const maxWeight = field.weight;
  const critical = isCriticalInvestigationField(challenge, field, rule);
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
        feedback: rule.correctFeedback ?? `All ${totalCorrectOptions} required options selected accurately.`,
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
    const status: AcademyFieldEvaluation['status'] =
      ratio > 0 ? 'partial' : 'incorrect';

    let detail: string;
    if (correctSelections > 0 && incorrectSelections > 0) {
      detail = `Selected ${correctSelections} of ${totalCorrectOptions} correct option${totalCorrectOptions === 1 ? '' : 's'} with ${incorrectSelections} incorrect selection${incorrectSelections === 1 ? '' : 's'}.`;
    } else if (correctSelections > 0) {
      detail = `Selected ${correctSelections} of ${totalCorrectOptions} required options.`;
    } else {
      detail = `None of the selected options match the incident evidence.`;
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

  // single_select: full credit or zero credit by stable option ID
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
      feedback: rule.correctFeedback ?? `${field.label} verified against challenge evidence.`,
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

export function gradeAcademySubmission(
  challenge: AcademyServerChallengeDefinition,
  submittedAnswers: Record<string, string | string[] | undefined>,
  options?: { revealSolution?: boolean }
): AcademySubmitResponse {
  const ruleByFieldId = new Map(challenge.gradingRules.map((r) => [r.fieldId, r]));
  const fieldResults: AcademyFieldEvaluation[] = [];
  const whatYouGotRight: string[] = [];
  const whatYouMissed: string[] = [];
  const recommendedNextSteps: string[] = [];
  const criticalRequirementsFailed: string[] = [];

  let totalMaxWeight = 0;
  let totalEarnedWeight = 0;

  for (const field of challenge.investigationFields) {
    const rule = ruleByFieldId.get(field.id);
    if (!rule) {
      throw new Error(`Missing grading rule for field "${field.id}" in ${challenge.challengeId}`);
    }
    const evaluation = gradeSingleField(challenge, field, rule, submittedAnswers[field.id]);
    fieldResults.push(evaluation);
    totalMaxWeight += evaluation.maxWeight;
    totalEarnedWeight += evaluation.earnedWeight;

    if (evaluation.critical && evaluation.scorePercent < ACADEMY_PASSING_SCORE_PERCENT) {
      criticalRequirementsFailed.push(
        `${field.label}: critical root-cause or remediation criterion not met (${evaluation.scorePercent}%)`
      );
    }

    if (evaluation.status === 'correct') {
      whatYouGotRight.push(`${field.label}: ${evaluation.feedback}`);
    } else if (evaluation.status === 'partial') {
      whatYouGotRight.push(`${field.label}: Partially Correct (${evaluation.scorePercent}%).`);
      whatYouMissed.push(`${field.label}: ${evaluation.feedback}`);
      recommendedNextSteps.push(`Refine "${field.label}" by re-checking the relevant artifacts.`);
    } else {
      whatYouMissed.push(`${field.label}: ${evaluation.feedback}`);
      recommendedNextSteps.push(`Investigate "${field.label}" further using the evidence artifacts.`);
    }
  }

  const rawScorePercent =
    totalMaxWeight > 0 ? Math.min(100, Math.round((totalEarnedWeight / totalMaxWeight) * 100)) : 0;
  const criticalGateFailed = criticalRequirementsFailed.length > 0;
  const scorePercent = criticalGateFailed
    ? Math.min(rawScorePercent, ACADEMY_PASSING_SCORE_PERCENT - 1)
    : rawScorePercent;
  const correct = !criticalGateFailed && scorePercent >= ACADEMY_PASSING_SCORE_PERCENT;

  let feedbackSummary: string;
  if (scorePercent === 100 && correct) {
    feedbackSummary =
      'Complete investigation validated. Every selection matched the incident evidence and remediation criteria.';
  } else if (correct) {
    feedbackSummary = `Investigation passed (${scorePercent}%). Core root cause and remediation are verified; review any partially correct selections below to achieve 100%.`;
  } else if (criticalGateFailed && rawScorePercent >= ACADEMY_PASSING_SCORE_PERCENT) {
    feedbackSummary = `Critical requirement not met (capped at ${scorePercent}%). Passing requires accurately selecting the critical root cause and remediation criteria.`;
  } else if (scorePercent >= 50) {
    feedbackSummary = `Partial investigation (${scorePercent}%). You are on the right track on several tasks, but need ${ACADEMY_PASSING_SCORE_PERCENT}%+ and all critical criteria satisfied to pass. Revise your selections and resubmit without penalty.`;
  } else {
    feedbackSummary = `Investigation needs further evidence correlation (${scorePercent}%). Re-examine the artifacts, revise your selections, and use the free progressive hints if needed.`;
  }

  const shouldIncludeSolution = correct || Boolean(options?.revealSolution);

  return {
    challengeId: challenge.challengeId,
    correct,
    scorePercent,
    passingScorePercent: ACADEMY_PASSING_SCORE_PERCENT,
    ...(criticalGateFailed ? { criticalGateFailed: true, criticalRequirementsFailed } : {}),
    feedbackSummary,
    fieldResults,
    whatYouGotRight,
    whatYouMissed,
    recommendedNextSteps: correct ? [] : recommendedNextSteps.slice(0, 4),
    solutionBreakdown: shouldIncludeSolution ? buildUnlockedAcademySolution(challenge) : null,
    evaluatedAt: new Date().toISOString(),
  };
}
