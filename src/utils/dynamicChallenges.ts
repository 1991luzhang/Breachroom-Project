import type {
  AccountEntitlement,
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicChallengeStats,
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

  const unsupportedAssumptions = Array.isArray(data.unsupportedAssumptions)
    ? data.unsupportedAssumptions.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const dangerousRecommendations = Array.isArray(data.dangerousRecommendations)
    ? data.dangerousRecommendations.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const rubricBreakdown = Array.isArray(data.rubricBreakdown)
    ? data.rubricBreakdown.filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          typeof item.category === 'string' &&
          typeof item.scorePercent === 'number'
      )
    : [];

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
    unsupportedAssumptions,
    dangerousRecommendations,
    rubricBreakdown,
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
    dynamicStats: normalizeDynamicStats(data.dynamicStats),
  };
}

function normalizeDynamicStats(raw: unknown): DynamicChallengeStats | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Partial<DynamicChallengeStats>;
  if (typeof obj.challengesAttempted !== 'number') return undefined;
  return {
    challengesAttempted: Math.max(0, Math.round(obj.challengesAttempted)),
    challengesSolved: Math.max(0, Math.round(obj.challengesSolved ?? 0)),
    totalPoints: Math.max(0, Math.round(obj.totalPoints ?? 0)),
    averageScorePercent: Math.max(0, Math.min(100, Math.round(obj.averageScorePercent ?? 0))),
    evaluatedSessionsCount:
      typeof obj.evaluatedSessionsCount === 'number'
        ? Math.max(0, Math.round(obj.evaluatedSessionsCount))
        : undefined,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
  };
}

export const EMPTY_DYNAMIC_STATS: DynamicChallengeStats = {
  challengesAttempted: 0,
  challengesSolved: 0,
  totalPoints: 0,
  averageScorePercent: 0,
  evaluatedSessionsCount: 0,
};

const DYNAMIC_LEDGER_STORAGE_KEY = 'breachroom_dynamic_ledger_v1';

interface LocalSessionLedgerEntry {
  attempted: boolean;
  solved: boolean;
  evaluated: boolean;
  bestScorePercent: number;
  bestScore: number;
}

function readDynamicLedger(): Record<string, LocalSessionLedgerEntry> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(DYNAMIC_LEDGER_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, LocalSessionLedgerEntry>)
      : {};
  } catch {
    return {};
  }
}

function summarizeDynamicLedger(ledger: Record<string, LocalSessionLedgerEntry>): DynamicChallengeStats {
  const entries = Object.values(ledger);
  let challengesAttempted = 0;
  let challengesSolved = 0;
  let totalPoints = 0;
  let evaluatedSessionsCount = 0;
  let scorePercentSum = 0;

  for (const item of entries) {
    if (item.attempted) challengesAttempted += 1;
    if (item.solved) challengesSolved += 1;
    totalPoints += Math.max(0, Math.round(item.bestScore || 0));
    if (item.evaluated) {
      evaluatedSessionsCount += 1;
      scorePercentSum += Math.max(0, Math.min(100, Math.round(item.bestScorePercent || 0)));
    }
  }

  return {
    challengesAttempted,
    challengesSolved,
    totalPoints,
    averageScorePercent:
      evaluatedSessionsCount > 0 ? Math.round(scorePercentSum / evaluatedSessionsCount) : 0,
    evaluatedSessionsCount,
  };
}

export function loadLocalDynamicStats(): DynamicChallengeStats {
  return summarizeDynamicLedger(readDynamicLedger());
}

export function recordLocalDynamicStats(
  evaluation: DynamicChallengeEvaluation
): DynamicChallengeStats {
  const ledger = readDynamicLedger();
  const prev = ledger[evaluation.sessionId] ?? {
    attempted: false,
    solved: false,
    evaluated: false,
    bestScorePercent: 0,
    bestScore: 0,
  };
  const next: LocalSessionLedgerEntry = {
    attempted: true,
    solved: prev.solved || Boolean(evaluation.correct),
    evaluated: prev.evaluated || !evaluation.gaveUp,
    bestScorePercent: Math.max(
      prev.bestScorePercent,
      typeof evaluation.scorePercent === 'number' ? evaluation.scorePercent : 0
    ),
    bestScore: Math.max(prev.bestScore, typeof evaluation.score === 'number' ? evaluation.score : 0),
  };
  ledger[evaluation.sessionId] = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DYNAMIC_LEDGER_STORAGE_KEY, JSON.stringify(ledger));
    } catch {
      // Ignore storage quota issues cleanly
    }
  }
  return summarizeDynamicLedger(ledger);
}

export async function fetchDynamicStats(
  idToken?: string | null
): Promise<DynamicChallengeStats> {
  const response = await fetch('/api/dynamic-challenges/stats', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
  });
  const data = (await response.json().catch(() => ({}))) as Partial<DynamicChallengeStats> & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'Unable to load dynamic challenge statistics.');
  }
  return normalizeDynamicStats(data) ?? EMPTY_DYNAMIC_STATS;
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
  let response: Response;
  let data: DynamicChallengePublic & { error?: string; retryable?: boolean };

  for (let attempt = 0; ; attempt++) {
    response = await fetch('/api/dynamic-challenges/generate', {
      method: 'POST',
      headers: buildHeaders(idToken),
      body: JSON.stringify(payload),
    });

    data = (await response.json().catch(() => ({}))) as DynamicChallengePublic & {
      error?: string;
      retryable?: boolean;
    };

    const canAutoRetry =
      attempt === 0 &&
      (response.status === 502 || response.status === 503) &&
      data.retryable === true;

    if (!canAutoRetry) {
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }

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
