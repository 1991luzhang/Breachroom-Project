import type {
  AccountEntitlement,
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicHintRevealResponse,
  DynamicSolutionBreakdown,
  EvaluationResultStatus,
  GenerateDynamicChallengeRequest,
  SubmitDynamicChallengeRequest,
} from '../types/game';

function buildHeaders(idToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  return headers;
}

function normalizeSolutionBreakdown(raw: unknown): DynamicSolutionBreakdown | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<DynamicSolutionBreakdown>;
  if (typeof obj.correctSolution !== 'string' || !obj.correctSolution.trim()) {
    return null;
  }
  return {
    correctSolution: obj.correctSolution,
    stepByStepExplanation: Array.isArray(obj.stepByStepExplanation) ? obj.stepByStepExplanation : [],
    keyEvidence: Array.isArray(obj.keyEvidence) ? obj.keyEvidence : [],
    cybersecurityConcepts: Array.isArray(obj.cybersecurityConcepts) ? obj.cybersecurityConcepts : [],
    defensiveRecommendations: Array.isArray(obj.defensiveRecommendations)
      ? obj.defensiveRecommendations
      : [],
  };
}

function normalizeEvaluationResponse(data: DynamicChallengeEvaluation): DynamicChallengeEvaluation {
  const maxScore = typeof data.maxScore === 'number' && data.maxScore > 0 ? data.maxScore : 1000;
  const normalizedScore = typeof data.score === 'number' ? data.score : 0;
  const pointsAwarded =
    typeof data.pointsAwarded === 'number' ? data.pointsAwarded : normalizedScore;
  const derivedPercent = Math.min(100, Math.max(0, Math.round((normalizedScore / maxScore) * 100)));
  const scorePercent =
    typeof data.scorePercent === 'number'
      ? Math.min(100, Math.max(0, Math.round(data.scorePercent)))
      : data.correct
      ? 100
      : derivedPercent;

  const resultStatus: EvaluationResultStatus =
    data.resultStatus === 'correct' ||
    data.resultStatus === 'partially_correct' ||
    data.resultStatus === 'incorrect'
      ? data.resultStatus
      : data.correct
      ? 'correct'
      : scorePercent >= 25
      ? 'partially_correct'
      : 'incorrect';

  const whatYouGotRight = Array.isArray(data.whatYouGotRight)
    ? data.whatYouGotRight
    : Array.isArray(data.keyPointsCovered)
    ? data.keyPointsCovered
    : [];
  const whatYouMissed = Array.isArray(data.whatYouMissed)
    ? data.whatYouMissed
    : Array.isArray(data.keyPointsMissed)
    ? data.keyPointsMissed
    : [];
  const recommendedNextSteps = Array.isArray(data.recommendedNextSteps)
    ? data.recommendedNextSteps
    : [];

  const maxAttempts = typeof data.maxAttempts === 'number' ? data.maxAttempts : 3;
  const attemptsUsed = typeof data.attemptsUsed === 'number' ? data.attemptsUsed : 1;
  const attemptsRemaining =
    typeof data.attemptsRemaining === 'number'
      ? Math.max(0, data.attemptsRemaining)
      : Math.max(0, maxAttempts - attemptsUsed);

  const completed =
    typeof data.completed === 'boolean'
      ? data.completed
      : typeof data.canRetry === 'boolean'
      ? !data.canRetry
      : Boolean(data.correct || data.alreadySubmitted || data.gaveUp);
  const canRetry = typeof data.canRetry === 'boolean' ? data.canRetry : !completed;

  return {
    ...data,
    resultStatus,
    scorePercent,
    score: normalizedScore,
    pointsAwarded,
    maxScore,
    hintsUsed: typeof data.hintsUsed === 'number' ? data.hintsUsed : 0,
    hintPenalty: typeof data.hintPenalty === 'number' ? data.hintPenalty : 0,
    feedback: typeof data.feedback === 'string' ? data.feedback : '',
    whatYouGotRight,
    whatYouMissed,
    keyPointsCovered: whatYouGotRight,
    keyPointsMissed: whatYouMissed,
    recommendedNextSteps,
    attemptsUsed,
    maxAttempts,
    attemptsRemaining,
    canRetry,
    completed,
    gaveUp: Boolean(data.gaveUp),
    solutionBreakdown: normalizeSolutionBreakdown(data.solutionBreakdown),
    alreadySubmitted: Boolean(data.alreadySubmitted),
  };
}

export async function fetchAccountEntitlements(
  idToken?: string | null
): Promise<AccountEntitlement> {
  const response = await fetch('/api/account/entitlements', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
  });
  const data = (await response.json().catch(() => ({}))) as AccountEntitlement & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'Unable to load challenge quota and account tier.');
  }
  return data;
}

export async function generateDynamicChallenge(
  payload: GenerateDynamicChallengeRequest,
  idToken?: string | null
): Promise<DynamicChallengePublic> {
  const response = await fetch('/api/dynamic-challenges/generate', {
    method: 'POST',
    headers: buildHeaders(idToken),
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as DynamicChallengePublic & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Failed to generate challenge (${response.status}).`);
  }

  const maxAttempts = typeof data.maxAttempts === 'number' ? data.maxAttempts : 3;
  const attemptsUsed = typeof data.attemptsUsed === 'number' ? data.attemptsUsed : 0;

  return {
    ...data,
    evidence: Array.isArray(data.evidence) ? data.evidence : [],
    hintsTotal: typeof data.hintsTotal === 'number' ? data.hintsTotal : 3,
    hintsRevealed: typeof data.hintsRevealed === 'number' ? data.hintsRevealed : 0,
    revealedHints: Array.isArray(data.revealedHints) ? data.revealedHints : [],
    hintPenaltyPerHint: typeof data.hintPenaltyPerHint === 'number' ? data.hintPenaltyPerHint : 75,
    maxScore: typeof data.maxScore === 'number' ? data.maxScore : 1000,
    attemptsUsed,
    maxAttempts,
    attemptsRemaining:
      typeof data.attemptsRemaining === 'number'
        ? data.attemptsRemaining
        : Math.max(0, maxAttempts - attemptsUsed),
  };
}

export async function revealDynamicChallengeHint(
  sessionId: string,
  idToken?: string | null
): Promise<DynamicHintRevealResponse> {
  const response = await fetch(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/hints`, {
    method: 'POST',
    headers: buildHeaders(idToken),
    body: JSON.stringify({}),
  });

  const data = (await response.json().catch(() => ({}))) as DynamicHintRevealResponse & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Failed to reveal hint (${response.status}).`);
  }

  return {
    ...data,
    hintsTotal: typeof data.hintsTotal === 'number' ? data.hintsTotal : 3,
    hintsRevealed: typeof data.hintsRevealed === 'number' ? data.hintsRevealed : 0,
    revealedHints: Array.isArray(data.revealedHints) ? data.revealedHints : [],
    hintPenalty: typeof data.hintPenalty === 'number' ? data.hintPenalty : 0,
  };
}

export async function submitDynamicChallengeAnswer(
  sessionId: string,
  payload: SubmitDynamicChallengeRequest,
  idToken?: string | null
): Promise<DynamicChallengeEvaluation> {
  const response = await fetch(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/submit`, {
    method: 'POST',
    headers: buildHeaders(idToken),
    body: JSON.stringify({ answer: payload.answer }),
  });

  const data = (await response.json().catch(() => ({}))) as DynamicChallengeEvaluation & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Failed to evaluate answer (${response.status}).`);
  }

  return normalizeEvaluationResponse(data);
}

export async function giveUpDynamicChallenge(
  sessionId: string,
  idToken?: string | null
): Promise<DynamicChallengeEvaluation> {
  const response = await fetch(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/give-up`, {
    method: 'POST',
    headers: buildHeaders(idToken),
    body: JSON.stringify({}),
  });

  const data = (await response.json().catch(() => ({}))) as DynamicChallengeEvaluation & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || `Failed to end challenge (${response.status}).`);
  }

  return normalizeEvaluationResponse(data);
}
