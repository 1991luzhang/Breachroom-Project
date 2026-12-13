import type {
  AccountEntitlement,
  ClientRehydrationSnapshot,
  Difficulty,
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicChallengeStats,
  DynamicHintRevealResponse,
  DynamicSolutionBreakdown,
  EvaluationResultStatus,
  GenerateDynamicChallengeRequest,
  GenerationProgressEvent,
  PoolAvailabilityResponse,
  ReplayChallengeResponse,
  ResumeChallengeResponse,
  ReviewChallengeResponse,
  SavedChallengeLibraryQuery,
  SavedChallengeLibraryResponse,
  SavedChallengeSummary,
  SavedInvestigationDraft,
  SubmitDynamicChallengeRequest,
} from '../types/game';
import { fetchWithTimeout } from './fetchWithTimeout';

const DYNAMIC_MUTATION_TIMEOUT_MS = 45_000;
const DYNAMIC_HINT_TIMEOUT_MS = 20_000;

function buildHeaders(idToken?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  return headers;
}

function normalizeStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeSolutionBreakdown(raw: unknown): DynamicSolutionBreakdown | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<DynamicSolutionBreakdown>;
  if (typeof obj.correctSolution !== 'string' || !obj.correctSolution.trim()) {
    return null;
  }

  const supportingEvidence = Array.isArray(obj.supportingEvidence)
    ? obj.supportingEvidence
        .filter(
          (item): item is NonNullable<DynamicSolutionBreakdown['supportingEvidence']>[number] =>
            Boolean(
              item &&
                typeof item === 'object' &&
                typeof item.artifactLabel === 'string' &&
                item.artifactLabel.trim().length > 0 &&
                typeof item.finding === 'string' &&
                item.finding.trim().length > 0
            )
        )
        .map((item) => ({
          ...(typeof item.evidenceId === 'string' && item.evidenceId.trim()
            ? { evidenceId: item.evidenceId.trim() }
            : {}),
          artifactLabel: item.artifactLabel.trim(),
          finding: item.finding.trim(),
          ...(typeof item.supportsConclusion === 'string' && item.supportsConclusion.trim()
            ? { supportsConclusion: item.supportsConclusion.trim() }
            : {}),
        }))
    : undefined;

  const containmentSteps = normalizeStringArray(obj.containmentSteps);
  const remediationSteps = normalizeStringArray(obj.remediationSteps);
  const recoverySteps = normalizeStringArray(obj.recoverySteps);
  const verificationSteps = normalizeStringArray(obj.verificationSteps);
  const keyTakeaways = normalizeStringArray(obj.keyTakeaways);

  return {
    correctSolution: obj.correctSolution,
    ...(typeof obj.incidentSummary === 'string' && obj.incidentSummary.trim()
      ? { incidentSummary: obj.incidentSummary.trim() }
      : {}),
    ...(obj.rootCause === null
      ? { rootCause: null }
      : typeof obj.rootCause === 'string' && obj.rootCause.trim()
        ? { rootCause: obj.rootCause.trim() }
        : {}),
    ...(supportingEvidence && supportingEvidence.length > 0 ? { supportingEvidence } : {}),
    stepByStepExplanation: Array.isArray(obj.stepByStepExplanation) ? obj.stepByStepExplanation : [],
    ...(containmentSteps ? { containmentSteps } : {}),
    ...(remediationSteps ? { remediationSteps } : {}),
    ...(recoverySteps ? { recoverySteps } : {}),
    ...(verificationSteps ? { verificationSteps } : {}),
    ...(keyTakeaways ? { keyTakeaways } : {}),
    ...(typeof obj.legacyReferenceSolution === 'string' && obj.legacyReferenceSolution.trim()
      ? { legacyReferenceSolution: obj.legacyReferenceSolution.trim() }
      : {}),
    ...(typeof obj.legacyDataNotice === 'string' && obj.legacyDataNotice.trim()
      ? { legacyDataNotice: obj.legacyDataNotice.trim() }
      : {}),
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
    isReplay: Boolean(data.isReplay),
    unrankedPractice: Boolean(data.unrankedPractice),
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

const LEGACY_DYNAMIC_LEDGER_KEY = 'breachroom_dynamic_ledger_v1';
const DYNAMIC_LEDGER_PREFIX = 'breachroom_dynamic_ledger_v2:';

interface LocalSessionLedgerEntry {
  attempted: boolean;
  solved: boolean;
  evaluated: boolean;
  bestScorePercent: number;
  bestScore: number;
}

function getDynamicLedgerStorageKey(uid?: string | null): string {
  const clean = typeof uid === 'string' ? uid.trim() : '';
  return `${DYNAMIC_LEDGER_PREFIX}${clean ? `user:${clean}` : 'guest'}`;
}

function readDynamicLedger(uid?: string | null): Record<string, LocalSessionLedgerEntry> {
  if (typeof window === 'undefined') return {};
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  const scopedKey = getDynamicLedgerStorageKey(cleanUid);
  try {
    let raw = window.localStorage.getItem(scopedKey);
    if (!raw && !cleanUid) {
      const legacyRaw = window.localStorage.getItem(LEGACY_DYNAMIC_LEDGER_KEY);
      if (legacyRaw) {
        window.localStorage.setItem(scopedKey, legacyRaw);
        window.localStorage.removeItem(LEGACY_DYNAMIC_LEDGER_KEY);
        raw = legacyRaw;
      }
    }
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

export function loadLocalDynamicStats(uid?: string | null): DynamicChallengeStats {
  return summarizeDynamicLedger(readDynamicLedger(uid));
}

export function recordLocalDynamicStats(
  evaluation: DynamicChallengeEvaluation,
  uid?: string | null
): DynamicChallengeStats {
  const ledger = readDynamicLedger(uid);
  if (evaluation.isReplay || evaluation.unrankedPractice) {
    return summarizeDynamicLedger(ledger);
  }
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
      window.localStorage.setItem(getDynamicLedgerStorageKey(uid), JSON.stringify(ledger));
    } catch {
      // Ignore storage quota issues cleanly
    }
  }
  return summarizeDynamicLedger(ledger);
}

export async function fetchDynamicStats(
  idToken?: string | null,
  signal?: AbortSignal
): Promise<DynamicChallengeStats> {
  const response = await fetch('/api/dynamic-challenges/stats', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
    signal,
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
  idToken?: string | null,
  signal?: AbortSignal
): Promise<AccountEntitlement> {
  const response = await fetch('/api/account/entitlements', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
    signal,
  });
  const data = (await response.json().catch(() => ({}))) as AccountEntitlement & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'Unable to load challenge quota and account tier.');
  }
  return data;
}

export const CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE =
  'New challenges are temporarily unavailable. Please try again shortly or play an available challenge.';

export class GenerateChallengeError extends Error {
  public readonly status: number;
  public readonly errorCode?: string;
  public readonly retryable: boolean;
  public readonly fallbackAvailable: boolean;

  constructor(
    message: string,
    options: {
      status: number;
      errorCode?: string;
      retryable?: boolean;
      fallbackAvailable?: boolean;
    }
  ) {
    super(message);
    this.name = 'GenerateChallengeError';
    this.status = options.status;
    this.errorCode = options.errorCode;
    this.retryable = Boolean(options.retryable);
    this.fallbackAvailable = Boolean(options.fallbackAvailable);
  }
}

export class DynamicChallengeApiError extends Error {
  public readonly status: number;
  public readonly errorCode?: string;
  public readonly requestId?: string;
  public readonly attemptConsumed?: boolean;
  public readonly answerPreserved?: boolean;

  constructor(
    message: string,
    options: {
      status: number;
      errorCode?: string;
      requestId?: string;
      attemptConsumed?: boolean;
      answerPreserved?: boolean;
    }
  ) {
    super(message);
    this.name = 'DynamicChallengeApiError';
    this.status = options.status;
    this.errorCode = options.errorCode;
    this.requestId = options.requestId;
    this.attemptConsumed = options.attemptConsumed;
    this.answerPreserved = options.answerPreserved;
  }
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
    errorCode?: string;
    retryable?: boolean;
    fallbackAvailable?: boolean;
  };

  if (!response.ok) {
    throw new GenerateChallengeError(
      data.error || CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
      {
        status: response.status,
        errorCode: typeof data.errorCode === 'string' ? data.errorCode : undefined,
        retryable: Boolean(data.retryable),
        fallbackAvailable: Boolean(data.fallbackAvailable),
      }
    );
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
    servedFromFallbackPool: Boolean(data.servedFromFallbackPool),
    servedFromValidatedPool: Boolean(data.servedFromValidatedPool),
    isOfflinePractice: Boolean(data.isOfflinePractice ?? data.servedFromFallbackPool),
  };
}

export async function fetchPoolAvailability(
  params: { difficulty?: Difficulty; domain?: string },
  idToken?: string | null,
  signal?: AbortSignal
): Promise<PoolAvailabilityResponse | null> {
  try {
    const qs = new URLSearchParams();
    if (params.difficulty) qs.set('difficulty', params.difficulty);
    if (params.domain && params.domain !== 'Any Domain') qs.set('domain', params.domain);
    const query = qs.toString();
    const response = await fetch(
      `/api/dynamic-challenges/pool-availability${query ? `?${query}` : ''}`,
      {
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
        signal,
      }
    );
    if (!response.ok) return null;
    const data = (await response.json().catch(() => null)) as PoolAvailabilityResponse | null;
    if (!data || typeof data.hasUnseenMatch !== 'boolean') return null;
    return data;
  } catch {
    return null;
  }
}

export async function generateDynamicChallengeStream(
  payload: GenerateDynamicChallengeRequest,
  idToken?: string | null,
  options?: {
    onProgress?: (event: GenerationProgressEvent) => void;
    signal?: AbortSignal;
  }
): Promise<DynamicChallengePublic> {
  const response = await fetch('/api/dynamic-challenges/generate-stream', {
    method: 'POST',
    headers: {
      ...buildHeaders(idToken),
      Accept: 'text/event-stream, application/json',
    },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });

  const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();

  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
      errorCode?: string;
      retryable?: boolean;
      fallbackAvailable?: boolean;
    };
    throw new GenerateChallengeError(data.error || CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE, {
      status: response.status,
      errorCode: typeof data.errorCode === 'string' ? data.errorCode : undefined,
      retryable: Boolean(data.retryable),
      fallbackAvailable: Boolean(data.fallbackAvailable),
    });
  }

  // Seamless JSON fallback (for environments or unit tests returning JSON directly)
  if (!contentType.includes('text/event-stream') || !response.body) {
    const data = (await response.json().catch(() => ({}))) as DynamicChallengePublic;
    return normalizeChallengePublic(data);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completedPayload: DynamicChallengePublic | null = null;
  let streamError: GenerateChallengeError | null = null;

  const processFrame = (rawFrame: string) => {
    const trimmed = rawFrame.trim();
    if (!trimmed) return;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }

    if (eventName === 'progress' && parsed && typeof parsed === 'object') {
      const ev = parsed as GenerationProgressEvent;
      if (typeof ev.stage === 'string' && typeof ev.label === 'string') {
        options?.onProgress?.(ev);
      }
      return;
    }

    if (eventName === 'complete' && parsed && typeof parsed === 'object') {
      completedPayload = normalizeChallengePublic(parsed as DynamicChallengePublic);
      return;
    }

    if (eventName === 'error' && parsed && typeof parsed === 'object') {
      const errObj = parsed as {
        status?: number;
        error?: string;
        errorCode?: string;
        retryable?: boolean;
        fallbackAvailable?: boolean;
      };
      streamError = new GenerateChallengeError(
        errObj.error || CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
        {
          status: typeof errObj.status === 'number' ? errObj.status : 503,
          errorCode: typeof errObj.errorCode === 'string' ? errObj.errorCode : undefined,
          retryable: Boolean(errObj.retryable),
          fallbackAvailable: Boolean(errObj.fallbackAvailable),
        }
      );
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        processFrame(frame);
      }
      if (streamError) {
        throw streamError;
      }
    }
    if (buffer.trim()) {
      processFrame(buffer);
    }
  } finally {
    reader.releaseLock?.();
  }

  if (streamError) {
    throw streamError;
  }
  if (!completedPayload) {
    throw new GenerateChallengeError(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE, {
      status: 503,
      errorCode: 'service_outage',
      retryable: true,
      fallbackAvailable: true,
    });
  }
  return completedPayload;
}

export async function revealDynamicChallengeHint(
  sessionId: string,
  idToken?: string | null,
  signal?: AbortSignal
): Promise<DynamicHintRevealResponse> {
  const response = await fetchWithTimeout(
    `/api/dynamic-challenges/${encodeURIComponent(sessionId)}/hints`,
    {
      method: 'POST',
      headers: buildHeaders(idToken),
      body: JSON.stringify({}),
      signal,
      timeoutMs: DYNAMIC_HINT_TIMEOUT_MS,
    }
  );

  const data = (await response.json().catch(() => ({}))) as DynamicHintRevealResponse & {
    error?: string;
    errorCode?: string;
    attemptConsumed?: boolean;
    answerPreserved?: boolean;
  };

  if (!response.ok) {
    throw new DynamicChallengeApiError(
      data.error || `Failed to reveal hint (${response.status}).`,
      {
        status: response.status,
        errorCode: typeof data.errorCode === 'string' ? data.errorCode : undefined,
        attemptConsumed: typeof data.attemptConsumed === 'boolean' ? data.attemptConsumed : undefined,
        answerPreserved: typeof data.answerPreserved === 'boolean' ? data.answerPreserved : undefined,
      }
    );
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
  idToken?: string | null,
  signal?: AbortSignal
): Promise<DynamicChallengeEvaluation> {
  const response = await fetchWithTimeout(
    `/api/dynamic-challenges/${encodeURIComponent(sessionId)}/submit`,
    {
      method: 'POST',
      headers: buildHeaders(idToken),
      body: JSON.stringify({ answer: payload.answer }),
      signal,
      timeoutMs: DYNAMIC_MUTATION_TIMEOUT_MS,
    }
  );

  const data = (await response.json().catch(() => ({}))) as DynamicChallengeEvaluation & {
    error?: string;
    errorCode?: string;
    attemptConsumed?: boolean;
    answerPreserved?: boolean;
  };

  if (!response.ok) {
    throw new DynamicChallengeApiError(
      data.error || `Failed to evaluate answer (${response.status}).`,
      {
        status: response.status,
        errorCode: typeof data.errorCode === 'string' ? data.errorCode : undefined,
        attemptConsumed: typeof data.attemptConsumed === 'boolean' ? data.attemptConsumed : undefined,
        answerPreserved: typeof data.answerPreserved === 'boolean' ? data.answerPreserved : undefined,
      }
    );
  }

  return normalizeEvaluationResponse(data);
}

export async function giveUpDynamicChallenge(
  sessionId: string,
  idToken?: string | null,
  signal?: AbortSignal
): Promise<DynamicChallengeEvaluation> {
  const response = await fetchWithTimeout(
    `/api/dynamic-challenges/${encodeURIComponent(sessionId)}/give-up`,
    {
      method: 'POST',
      headers: buildHeaders(idToken),
      body: JSON.stringify({}),
      signal,
      timeoutMs: DYNAMIC_HINT_TIMEOUT_MS,
    }
  );

  const data = (await response.json().catch(() => ({}))) as DynamicChallengeEvaluation & {
    error?: string;
    errorCode?: string;
    attemptConsumed?: boolean;
    answerPreserved?: boolean;
  };

  if (!response.ok) {
    throw new DynamicChallengeApiError(
      data.error || `Failed to end challenge (${response.status}).`,
      {
        status: response.status,
        errorCode: typeof data.errorCode === 'string' ? data.errorCode : undefined,
        attemptConsumed: typeof data.attemptConsumed === 'boolean' ? data.attemptConsumed : undefined,
        answerPreserved: typeof data.answerPreserved === 'boolean' ? data.answerPreserved : undefined,
      }
    );
  }

  return normalizeEvaluationResponse(data);
}

function normalizeChallengePublic(data: DynamicChallengePublic): DynamicChallengePublic {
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
    servedFromFallbackPool: Boolean(data.servedFromFallbackPool),
    servedFromValidatedPool: Boolean(data.servedFromValidatedPool),
    isOfflinePractice: Boolean(data.isOfflinePractice ?? data.servedFromFallbackPool),
    isReplay: Boolean(data.isReplay),
    unrankedPractice: Boolean(data.unrankedPractice ?? data.isReplay),
  };
}

export async function fetchChallengeLibrary(
  query: SavedChallengeLibraryQuery,
  idToken: string,
  signal?: AbortSignal
): Promise<SavedChallengeLibraryResponse> {
  const params = new URLSearchParams();
  if (query.q && query.q.trim()) params.set('q', query.q.trim());
  if (query.domain && query.domain !== 'all' && query.domain !== 'Any') {
    params.set('domain', query.domain);
  }
  if (query.difficulty && query.difficulty !== 'all') params.set('difficulty', query.difficulty);
  if (query.status && query.status !== 'all') params.set('status', query.status);
  if (query.favoriteOnly) params.set('favorite', 'true');
  if (query.dateRange && query.dateRange !== 'all') params.set('dateRange', query.dateRange);
  if (query.sortBy) params.set('sortBy', query.sortBy);
  if (query.sortOrder) params.set('sortOrder', query.sortOrder);
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('pageSize', String(query.pageSize));

  const qs = params.toString();
  const response = await fetch(`/api/dynamic-challenges/library${qs ? `?${qs}` : ''}`, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal,
  });
  const data = (await response.json().catch(() => ({}))) as SavedChallengeLibraryResponse & {
    error?: string;
    requestId?: string;
  };
  if (!response.ok) {
    const headerRequestId = response.headers?.get?.('x-request-id') ?? undefined;
    throw new DynamicChallengeApiError(
      data.error || `Unable to load saved challenges (${response.status}).`,
      {
        status: response.status,
        requestId:
          typeof data.requestId === 'string' && data.requestId
            ? data.requestId
            : headerRequestId,
      }
    );
  }
  const items = Array.isArray(data.items) ? data.items : [];
  const rawSummary = data.summary && typeof data.summary === 'object' ? data.summary : null;
  return {
    items,
    totalFiltered: typeof data.totalFiltered === 'number' ? data.totalFiltered : items.length,
    page: typeof data.page === 'number' ? data.page : 1,
    pageSize: typeof data.pageSize === 'number' ? data.pageSize : 12,
    totalPages: typeof data.totalPages === 'number' ? data.totalPages : 1,
    summary: {
      total: typeof rawSummary?.total === 'number' ? rawSummary.total : items.length,
      unfinished: typeof rawSummary?.unfinished === 'number' ? rawSummary.unfinished : 0,
      completed: typeof rawSummary?.completed === 'number' ? rawSummary.completed : 0,
      favorites: typeof rawSummary?.favorites === 'number' ? rawSummary.favorites : 0,
      limit: typeof rawSummary?.limit === 'number' ? rawSummary.limit : 100,
    },
  };
}

export interface ChallengeRehydrationPayload {
  sealedScenario?: string | null;
  completionProof?: string | null;
  clientSnapshot?: ClientRehydrationSnapshot;
}

export async function fetchMissingScenarioSeals(
  challengeIds: string[],
  idToken: string,
  signal?: AbortSignal
): Promise<{
  sealedById: Record<string, string>;
  completionProofsById: Record<string, string>;
}> {
  if (challengeIds.length === 0) {
    return { sealedById: {}, completionProofsById: {} };
  }
  const response = await fetch('/api/dynamic-challenges/library/seal-missing', {
    method: 'POST',
    headers: buildHeaders(idToken),
    body: JSON.stringify({ challengeIds: challengeIds.slice(0, 25) }),
    signal,
  });
  const data = (await response.json().catch(() => ({}))) as {
    sealedById?: Record<string, string>;
    completionProofsById?: Record<string, string>;
    error?: string;
    requestId?: string;
  };
  if (!response.ok) {
    const headerRequestId = response.headers?.get?.('x-request-id') ?? undefined;
    throw new DynamicChallengeApiError(
      data.error || `Unable to seal saved challenges (${response.status}).`,
      {
        status: response.status,
        requestId:
          typeof data.requestId === 'string' && data.requestId
            ? data.requestId
            : headerRequestId,
      }
    );
  }
  return {
    sealedById: data.sealedById && typeof data.sealedById === 'object' ? data.sealedById : {},
    completionProofsById:
      data.completionProofsById && typeof data.completionProofsById === 'object'
        ? data.completionProofsById
        : {},
  };
}

/**
 * Authenticated, strictly read-only challenge state retrieval for cloud sync reconciliation.
 * Never creates sessions, consumes Gemini quotas, creates attempts, or modifies progress.
 */
export async function syncSavedChallengeFromServer(
  challengeId: string,
  idToken: string,
  signal?: AbortSignal
): Promise<ReviewChallengeResponse> {
  const response = await fetch(
    `/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/sync`,
    {
      headers: { Authorization: `Bearer ${idToken}` },
      signal,
    }
  );
  const data = (await response.json().catch(() => ({}))) as ReviewChallengeResponse & {
    error?: string;
    code?: string;
    requestId?: string;
  };
  if (!response.ok) {
    const headerRequestId = response.headers?.get?.('x-request-id') ?? undefined;
    throw new DynamicChallengeApiError(
      data.error || `Unable to synchronize saved challenge (${response.status}).`,
      {
        status: response.status,
        errorCode: data.code,
        requestId:
          typeof data.requestId === 'string' && data.requestId
            ? data.requestId
            : headerRequestId,
      }
    );
  }
  return {
    ...data,
    challenge: normalizeChallengePublic(data.challenge),
    latestEvaluation: data.latestEvaluation
      ? normalizeEvaluationResponse(data.latestEvaluation)
      : null,
    solutionBreakdown: normalizeSolutionBreakdown(data.solutionBreakdown),
    attemptHistory: Array.isArray(data.attemptHistory)
      ? data.attemptHistory.map((item) => ({
          ...item,
          evaluation: normalizeEvaluationResponse(item.evaluation),
        }))
      : [],
  };
}

export async function resumeSavedChallenge(
  challengeId: string,
  idToken: string,
  rehydration?: ChallengeRehydrationPayload
): Promise<ResumeChallengeResponse> {
  const response = await fetch(
    `/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/resume`,
    {
      method: 'POST',
      headers: buildHeaders(idToken),
      body: JSON.stringify(
        rehydration?.sealedScenario
          ? {
              sealedScenario: rehydration.sealedScenario,
              ...(rehydration.completionProof
                ? { completionProof: rehydration.completionProof }
                : {}),
              ...(rehydration.clientSnapshot
                ? { clientSnapshot: rehydration.clientSnapshot }
                : {}),
            }
          : {}
      ),
    }
  );
  const data = (await response.json().catch(() => ({}))) as ResumeChallengeResponse & {
    error?: string;
    code?: string;
  };
  if (!response.ok) {
    throw new DynamicChallengeApiError(
      data.error || `Unable to resume saved challenge (${response.status}).`,
      { status: response.status, errorCode: data.code }
    );
  }
  return {
    ...data,
    challenge: normalizeChallengePublic(data.challenge),
    latestEvaluation: data.latestEvaluation
      ? normalizeEvaluationResponse(data.latestEvaluation)
      : null,
    attemptHistory: Array.isArray(data.attemptHistory)
      ? data.attemptHistory.map((item) => ({
          ...item,
          evaluation: normalizeEvaluationResponse(item.evaluation),
        }))
      : [],
  };
}

export async function replaySavedChallenge(
  challengeId: string,
  idToken: string,
  rehydration?: ChallengeRehydrationPayload
): Promise<ReplayChallengeResponse> {
  const response = await fetch(
    `/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/replay`,
    {
      method: 'POST',
      headers: buildHeaders(idToken),
      body: JSON.stringify(
        rehydration?.sealedScenario
          ? {
              sealedScenario: rehydration.sealedScenario,
              ...(rehydration.completionProof
                ? { completionProof: rehydration.completionProof }
                : {}),
              ...(rehydration.clientSnapshot
                ? { clientSnapshot: rehydration.clientSnapshot }
                : {}),
            }
          : {}
      ),
    }
  );
  const data = (await response.json().catch(() => ({}))) as ReplayChallengeResponse & {
    error?: string;
    code?: string;
  };
  if (!response.ok) {
    throw new DynamicChallengeApiError(
      data.error || `Unable to start replay (${response.status}).`,
      { status: response.status, errorCode: data.code }
    );
  }
  return {
    ...data,
    challenge: normalizeChallengePublic(data.challenge),
  };
}

export async function reviewSavedChallenge(
  challengeId: string,
  idToken: string,
  rehydration?: ChallengeRehydrationPayload
): Promise<ReviewChallengeResponse> {
  const usePost = Boolean(rehydration?.sealedScenario);
  const response = await fetch(
    `/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/review`,
    usePost
      ? {
          method: 'POST',
          headers: buildHeaders(idToken),
          body: JSON.stringify({
            sealedScenario: rehydration?.sealedScenario,
            ...(rehydration?.completionProof
              ? { completionProof: rehydration.completionProof }
              : {}),
            ...(rehydration?.clientSnapshot
              ? { clientSnapshot: rehydration.clientSnapshot }
              : {}),
          }),
        }
      : {
          headers: { Authorization: `Bearer ${idToken}` },
        }
  );
  const data = (await response.json().catch(() => ({}))) as ReviewChallengeResponse & {
    error?: string;
    code?: string;
  };
  if (!response.ok) {
    throw new DynamicChallengeApiError(
      data.error || `Unable to open review (${response.status}).`,
      { status: response.status, errorCode: data.code }
    );
  }
  return {
    ...data,
    challenge: normalizeChallengePublic(data.challenge),
    latestEvaluation: data.latestEvaluation
      ? normalizeEvaluationResponse(data.latestEvaluation)
      : null,
    solutionBreakdown: normalizeSolutionBreakdown(data.solutionBreakdown),
    attemptHistory: Array.isArray(data.attemptHistory)
      ? data.attemptHistory.map((item) => ({
          ...item,
          evaluation: normalizeEvaluationResponse(item.evaluation),
        }))
      : [],
  };
}

export async function saveChallengeDraftToServer(
  challengeId: string,
  draft: SavedInvestigationDraft,
  idToken: string,
  activeSessionId?: string
): Promise<{ ok: boolean; updatedAt: string }> {
  const response = await fetch(
    `/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/draft`,
    {
      method: 'PUT',
      headers: buildHeaders(idToken),
      body: JSON.stringify({
        ...draft,
        ...(activeSessionId ? { activeSessionId } : {}),
      }),
    }
  );
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    updatedAt?: string;
    error?: string;
  };
  if (!response.ok) {
    throw new DynamicChallengeApiError(
      data.error || `Unable to save investigation draft (${response.status}).`,
      { status: response.status }
    );
  }
  return { ok: true, updatedAt: data.updatedAt ?? new Date().toISOString() };
}

export async function toggleSavedChallengeFavorite(
  challengeId: string,
  favorite: boolean,
  idToken: string
): Promise<{ ok: boolean; favorite: boolean; entry: SavedChallengeSummary }> {
  const response = await fetch(
    `/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/favorite`,
    {
      method: 'PATCH',
      headers: buildHeaders(idToken),
      body: JSON.stringify({ favorite }),
    }
  );
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    favorite?: boolean;
    entry?: SavedChallengeSummary;
    error?: string;
  };
  if (!response.ok || !data.entry) {
    throw new DynamicChallengeApiError(
      data.error || `Unable to update favorite status (${response.status}).`,
      { status: response.status }
    );
  }
  return { ok: true, favorite: Boolean(data.favorite), entry: data.entry };
}

export async function deleteSavedChallengeFromServer(
  challengeId: string,
  idToken: string
): Promise<{ ok: boolean; deleted: boolean; challengeId: string }> {
  const response = await fetch(
    `/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    }
  );
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    deleted?: boolean;
    challengeId?: string;
    error?: string;
  };
  if (!response.ok) {
    throw new DynamicChallengeApiError(
      data.error || `Unable to delete saved challenge (${response.status}).`,
      { status: response.status }
    );
  }
  return { ok: true, deleted: true, challengeId };
}
