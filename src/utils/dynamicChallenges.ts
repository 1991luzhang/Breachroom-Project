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
import { isUidStorageWriteAllowed } from './accountSessionCleanup';
import {
  fetchJsonWithTimeout,
  isAbortError,
  isTimeoutError,
  openManagedStream,
} from './fetchWithTimeout';

const DYNAMIC_READ_TIMEOUT_MS = 15_000;
const DYNAMIC_MUTATION_TIMEOUT_MS = 45_000;
const DYNAMIC_HINT_TIMEOUT_MS = 20_000;
const DYNAMIC_GENERATE_TIMEOUT_MS = 85_000;
const DYNAMIC_STREAM_HEADER_TIMEOUT_MS = 25_000;
const DYNAMIC_STREAM_INACTIVITY_TIMEOUT_MS = 55_000;
const DYNAMIC_STREAM_OVERALL_TIMEOUT_MS = 95_000;

function buildHeaders(idToken?: string | null, idempotencyKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  if (idempotencyKey) {
    headers['X-Idempotency-Key'] = idempotencyKey;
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
    keyEvidence: Array.isArray(obj.keyEvidence) ? obj.keyEvidence : [],
    cybersecurityConcepts: Array.isArray(obj.cybersecurityConcepts) ? obj.cybersecurityConcepts : [],
    defensiveRecommendations: Array.isArray(obj.defensiveRecommendations)
      ? obj.defensiveRecommendations
      : [],
    ...(obj.canonicalAnswersByField && typeof obj.canonicalAnswersByField === 'object'
      ? { canonicalAnswersByField: obj.canonicalAnswersByField }
      : {}),
    ...(obj.optionExplanationsByField && typeof obj.optionExplanationsByField === 'object'
      ? { optionExplanationsByField: obj.optionExplanationsByField }
      : {}),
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
    ...(Array.isArray(data.fieldResults) ? { fieldResults: data.fieldResults } : {}),
    ...(typeof data.passingScorePercent === 'number'
      ? { passingScorePercent: data.passingScorePercent }
      : {}),
    ...(typeof data.criticalGateFailed === 'boolean'
      ? { criticalGateFailed: data.criticalGateFailed }
      : {}),
    ...(Array.isArray(data.criticalRequirementsFailed)
      ? { criticalRequirementsFailed: data.criticalRequirementsFailed }
      : {}),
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

export interface BestScorePercentResolutionInput {
  bestScorePercent?: number | null;
  bestScore?: number | null;
  maxScore?: number | null;
  latestEvaluation?: {
    scorePercent?: number | null;
    gaveUp?: boolean | null;
    isReplay?: boolean | null;
    unrankedPractice?: boolean | null;
  } | null;
  attemptHistory?: Array<{
    scorePercent?: number | null;
    runMode?: string | null;
    isReplay?: boolean | null;
    evaluation?: {
      scorePercent?: number | null;
      gaveUp?: boolean | null;
      isReplay?: boolean | null;
      unrankedPractice?: boolean | null;
    } | null;
  }> | null;
}

export function resolveSavedBestScorePercent(input: BestScorePercentResolutionInput): number {
  const clampPct = (val: unknown): number =>
    typeof val === 'number' && Number.isFinite(val)
      ? Math.min(100, Math.max(0, Math.round(val)))
      : 0;

  const explicitPct = clampPct(input.bestScorePercent);
  const evalPct =
    input.latestEvaluation && !input.latestEvaluation.gaveUp
      ? clampPct(input.latestEvaluation.scorePercent)
      : 0;

  let historyPct = 0;
  if (Array.isArray(input.attemptHistory)) {
    for (const attempt of input.attemptHistory) {
      if (!attempt || attempt.evaluation?.gaveUp) {
        continue;
      }
      historyPct = Math.max(
        historyPct,
        clampPct(attempt.scorePercent),
        clampPct(attempt.evaluation?.scorePercent)
      );
    }
  }

  const directBest = Math.max(explicitPct, evalPct, historyPct);
  if (directBest > 0) {
    return directBest;
  }

  const bestScore =
    typeof input.bestScore === 'number' && Number.isFinite(input.bestScore)
      ? Math.max(0, Math.round(input.bestScore))
      : 0;
  const maxScore =
    typeof input.maxScore === 'number' && Number.isFinite(input.maxScore) && input.maxScore > 0
      ? Math.round(input.maxScore)
      : 1000;

  if (bestScore > 0 && maxScore > 0) {
    return Math.min(100, Math.max(0, Math.round((bestScore / maxScore) * 100)));
  }

  return 0;
}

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
    window.localStorage.removeItem('breachroom_dynamic_ledger_v1');
    const raw = window.localStorage.getItem(scopedKey);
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

export function getDynamicDeletedIdsStorageKey(uid?: string | null): string {
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  return `breachroom_dynamic_deleted_ids_v1:${cleanUid ? `user:${cleanUid}` : 'guest'}`;
}

export function loadLocalDeletedChallengeIds(uid?: string | null): string[] {
  if (typeof window === 'undefined') return [];
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  if (!cleanUid) return [];
  try {
    const raw = window.localStorage.getItem(getDynamicDeletedIdsStorageKey(cleanUid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter(Boolean)
      )
    );
  } catch {
    return [];
  }
}

export function recordLocalDeletedChallengeIds(
  uid: string | null | undefined,
  ids: string[]
): string[] {
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  const cleanIds = ids
    .map((id) => (typeof id === 'string' ? id.trim() : ''))
    .filter(Boolean);
  if (!cleanUid || cleanIds.length === 0) return [];
  const existing = loadLocalDeletedChallengeIds(cleanUid);
  const merged = Array.from(new Set([...existing, ...cleanIds]));
  if (typeof window !== 'undefined' && isUidStorageWriteAllowed(cleanUid)) {
    try {
      window.localStorage.setItem(getDynamicDeletedIdsStorageKey(cleanUid), JSON.stringify(merged));
    } catch {
      // Ignore quota overflow; backend tombstone remains authoritative
    }
  }
  return merged;
}

export function isChallengeDeletedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof DynamicChallengeApiError) {
    return err.errorCode === 'challenge_deleted' || err.status === 410;
  }
  const obj = err as { errorCode?: unknown; code?: unknown; status?: unknown };
  return obj.errorCode === 'challenge_deleted' || obj.code === 'challenge_deleted';
}

export function purgeLegacyLocalDynamicState(
  uid?: string | null,
  purgedChallengeIds: string[] = []
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem('breachroom_dynamic_ledger_v1');
  } catch {
    // Ignore storage removal errors
  }
  const cleanIds = purgedChallengeIds
    .map((id) => (typeof id === 'string' ? id.trim() : ''))
    .filter(Boolean);
  if (cleanIds.length === 0) return;

  const idSet = new Set(cleanIds);
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  if (cleanUid && !isUidStorageWriteAllowed(cleanUid)) return;
  const scopeSegment = cleanUid ? `user:${cleanUid}` : 'guest';
  const tutorScope = cleanUid ?? 'guest';

  try {
    const ledgerKey = getDynamicLedgerStorageKey(cleanUid);
    const ledger = readDynamicLedger(cleanUid);
    let ledgerChanged = false;
    for (const key of Object.keys(ledger)) {
      if (idSet.has(key)) {
        delete ledger[key];
        ledgerChanged = true;
      }
    }
    if (ledgerChanged) {
      window.localStorage.setItem(ledgerKey, JSON.stringify(ledger));
    }
  } catch {
    // Ignore storage cleanup errors
  }

  try {
    const draftsKey = `breachroom_dynamic_saved_drafts_v1:${scopeSegment}`;
    const rawDrafts = window.localStorage.getItem(draftsKey);
    if (rawDrafts) {
      const parsed = JSON.parse(rawDrafts) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const nextDrafts = { ...(parsed as Record<string, unknown>) };
        let changed = false;
        for (const id of idSet) {
          if (id in nextDrafts) {
            delete nextDrafts[id];
            changed = true;
          }
        }
        if (changed) {
          window.localStorage.setItem(draftsKey, JSON.stringify(nextDrafts));
        }
      }
    }
  } catch {
    // Ignore storage cleanup errors
  }

  try {
    const tutorKey = `breachroom_tutor_threads_v1:${tutorScope}`;
    const rawThreads = window.localStorage.getItem(tutorKey);
    if (rawThreads) {
      const parsed = JSON.parse(rawThreads) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const nextThreads = { ...(parsed as Record<string, unknown>) };
        let changed = false;
        for (const id of idSet) {
          const threadKey = `dynamic:${id}`;
          if (threadKey in nextThreads) {
            delete nextThreads[threadKey];
            changed = true;
          }
        }
        if (changed) {
          window.localStorage.setItem(tutorKey, JSON.stringify(nextThreads));
        }
      }
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

export function reconcileLocalDynamicStatsFromValidChallenges(
  uid: string | null | undefined,
  remainingItems: Array<{
    challengeId: string;
    status: 'unfinished' | 'completed';
    solved: boolean;
    gaveUp: boolean;
    bestScore: number;
    bestScorePercent: number;
    attemptsCount?: number;
  }>
): DynamicChallengeStats {
  const nextLedger: Record<string, LocalSessionLedgerEntry> = {};
  for (const item of remainingItems) {
    const attempts = Math.max(0, Math.round(item.attemptsCount ?? 0));
    const bestScore = Math.max(0, Math.round(item.bestScore ?? 0));
    const bestScorePercent = Math.min(100, Math.max(0, Math.round(item.bestScorePercent ?? 0)));
    const attempted =
      attempts > 0 || item.status === 'completed' || item.solved || item.gaveUp || bestScore > 0;
    if (!attempted) continue;
    nextLedger[item.challengeId] = {
      attempted: true,
      solved: Boolean(item.solved),
      evaluated: !item.gaveUp && (attempts > 0 || item.status === 'completed' || bestScore > 0),
      bestScorePercent,
      bestScore,
    };
  }
  if (typeof window !== 'undefined' && isUidStorageWriteAllowed(uid)) {
    try {
      window.localStorage.removeItem('breachroom_dynamic_ledger_v1');
      window.localStorage.setItem(getDynamicLedgerStorageKey(uid), JSON.stringify(nextLedger));
    } catch {
      // Ignore storage write issues cleanly
    }
  }
  return summarizeDynamicLedger(nextLedger);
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
  if (typeof window !== 'undefined' && isUidStorageWriteAllowed(uid)) {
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
  const { response, data } = await fetchJsonWithTimeout<
    Partial<DynamicChallengeStats> & { error?: string }
  >('/api/dynamic-challenges/stats', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
    signal,
    timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
    timeoutMessage: 'Loading dynamic challenge statistics timed out.',
  });
  if (!response.ok) {
    throw new Error(data?.error || 'Unable to load dynamic challenge statistics.');
  }
  return normalizeDynamicStats(data) ?? EMPTY_DYNAMIC_STATS;
}

export async function fetchAccountEntitlements(
  idToken?: string | null,
  signal?: AbortSignal
): Promise<AccountEntitlement> {
  const { response, data } = await fetchJsonWithTimeout<
    AccountEntitlement & { error?: string }
  >('/api/account/entitlements', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
    signal,
    timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
    timeoutMessage: 'Loading account quota timed out.',
  });
  if (!response.ok || !data) {
    throw new Error(data?.error || 'Unable to load challenge quota and account tier.');
  }
  return data;
}

export const CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE =
  'No new challenges are currently available for this selection. Please try again later or choose another topic.';

export const CUSTOMER_PROVIDER_LIMITATION_MESSAGE =
  'Live challenge generation is temporarily limited while AI service capacity recovers, and no unseen cached challenge matched this selection. Your quota was not deducted — try again shortly or choose another topic.';

export const CUSTOMER_GENERATION_TIMEOUT_MESSAGE =
  'Generating and verifying a new challenge took longer than the time limit, so no unverified draft was released and your quota was not deducted. Please try again or choose another topic.';

export const CUSTOMER_QUALITY_REJECTED_MESSAGE =
  'The generated scenario draft did not pass technical accuracy verification, so it was discarded and your quota was not deducted. Try again to generate a fresh verified challenge.';

export const CUSTOMER_STORAGE_FAILURE_MESSAGE =
  'We could not save or initialize your challenge session. Your quota was not deducted — please try again.';

export const CUSTOMER_CONFIGURATION_FAILURE_MESSAGE =
  'Live challenge generation is currently unavailable due to a service configuration issue. Your quota was not deducted — please choose an available challenge from your Library or check back later.';

export const CUSTOMER_AUTH_REQUIRED_MESSAGE =
  'Your sign-in session expired or is required for this selection. Please sign in and try again.';

export const CUSTOMER_PAYLOAD_TOO_LARGE_MESSAGE =
  'The challenge request payload exceeded the server size limit. Your saved history and quota are intact — please refresh or try generating again.';

export const CUSTOMER_DUPLICATE_DETECTED_MESSAGE =
  'All generated drafts closely matched challenges you have already encountered for this selection, and no unseen cached challenge remained. Try another domain or difficulty.';

export const CUSTOMER_POOL_EXHAUSTED_MESSAGE =
  'All cached challenges matching this topic and difficulty have already been encountered. Live AI generation was unavailable or skipped — try another topic or difficulty.';

export type DynamicGenerationErrorCategory =
  | 'user_quota_exhausted'
  | 'provider_limitation'
  | 'generation_timeout'
  | 'quality_validation_rejection'
  | 'duplicate_detected'
  | 'no_unseen_challenge'
  | 'payload_too_large'
  | 'storage_or_session_failure'
  | 'authentication_failure'
  | 'configuration_failure';

export interface ClassifiedDynamicGenerationUiError {
  category: DynamicGenerationErrorCategory;
  errorCode: string | null;
  title: string;
  message: string;
  canRetry: boolean;
  suggestChangeSelection: boolean;
  suggestSignIn: boolean;
  keepIdempotencyKey: boolean;
}

export class GenerateChallengeError extends Error {
  public readonly status: number;
  public readonly errorCode?: string;
  public readonly detailCode?: string;
  public readonly retryable: boolean;
  public readonly fallbackAvailable: boolean;

  constructor(
    message: string,
    options: {
      status: number;
      errorCode?: string;
      detailCode?: string;
      retryable?: boolean;
      fallbackAvailable?: boolean;
    }
  ) {
    super(message);
    this.name = 'GenerateChallengeError';
    this.status = options.status;
    this.errorCode = options.errorCode;
    this.detailCode = options.detailCode;
    this.retryable = Boolean(options.retryable);
    this.fallbackAvailable = Boolean(options.fallbackAvailable);
  }
}

function isSafeUserFacingQuotaOrAuthCopy(text: string): boolean {
  if (!text || text.trim().length < 8) return false;
  return !/gemini-|quotaid|quotametric|api_key|aiza|stack|trace|503\s+unavailable|resource_exhausted/i.test(
    text
  );
}

export function classifyDynamicGenerationError(
  err: unknown
): ClassifiedDynamicGenerationUiError {
  if (isTimeoutError(err)) {
    return {
      category: 'generation_timeout',
      errorCode: 'generation_timeout',
      title: 'Challenge Generation Timed Out',
      message: CUSTOMER_GENERATION_TIMEOUT_MESSAGE,
      canRetry: true,
      suggestChangeSelection: true,
      suggestSignIn: false,
      keepIdempotencyKey: true,
    };
  }

  if (err instanceof GenerateChallengeError) {
    const code = err.errorCode ?? null;
    const detailCode = err.detailCode ?? null;
    const status = err.status;
    const rawMsg = (err.message || '').trim();

    // 0. Request payload exceeded body size limit (HTTP 413)
    if (status === 413 || code === 'payload_too_large') {
      return {
        category: 'payload_too_large',
        errorCode: 'payload_too_large',
        title: 'Request Payload Limit Exceeded',
        message: CUSTOMER_PAYLOAD_TOO_LARGE_MESSAGE,
        canRetry: false,
        suggestChangeSelection: false,
        suggestSignIn: false,
        keepIdempotencyKey: false,
      };
    }

    // 7. Authentication failure (HTTP 401/403 user sign-in or tier entitlement)
    if (status === 401 || status === 403 || (code === 'auth_error' && status < 500)) {
      const safeMsg =
        status === 403 && isSafeUserFacingQuotaOrAuthCopy(rawMsg)
          ? rawMsg
          : CUSTOMER_AUTH_REQUIRED_MESSAGE;
      return {
        category: 'authentication_failure',
        errorCode: code ?? 'auth_error',
        title: status === 403 ? 'Account Tier Required' : 'Sign-In Required',
        message: safeMsg,
        canRetry: false,
        suggestChangeSelection: status === 403,
        suggestSignIn: true,
        keepIdempotencyKey: false,
      };
    }

    // 8. Permanent configuration failure (unsupported model, missing/invalid server Gemini credentials)
    if (code === 'configuration_error' || (code === 'auth_error' && status >= 500)) {
      return {
        category: 'configuration_failure',
        errorCode: 'configuration_error',
        title: 'Challenge Generator Unavailable',
        message: CUSTOMER_CONFIGURATION_FAILURE_MESSAGE,
        canRetry: false,
        suggestChangeSelection: true,
        suggestSignIn: false,
        keepIdempotencyKey: false,
      };
    }

    // 3. Generation timeout (504 / 408 / deadline exceeded)
    if (
      status === 504 ||
      status === 408 ||
      code === 'generation_deadline_exceeded' ||
      code === 'generation_timeout'
    ) {
      return {
        category: 'generation_timeout',
        errorCode: code ?? 'generation_deadline_exceeded',
        title: 'Challenge Generation Timed Out',
        message:
          err.fallbackAvailable && isSafeUserFacingQuotaOrAuthCopy(rawMsg)
            ? rawMsg
            : CUSTOMER_GENERATION_TIMEOUT_MESSAGE,
        canRetry: true,
        suggestChangeSelection: true,
        suggestSignIn: false,
        keepIdempotencyKey: true,
      };
    }

    // 1. User quota exhausted (429 app_quota for user daily/monthly/rate limit)
    if (
      status === 429 &&
      code !== 'provider_daily_quota' &&
      code !== 'provider_rpm_limit' &&
      code !== 'provider_token_limit' &&
      !/application (daily|monthly) ai/i.test(rawMsg) &&
      (code === 'app_quota' ||
        /daily challenge limit|monthly challenge limit|rate limit exceeded|failed challenge generation/i.test(
          rawMsg
        ))
    ) {
      const isRateLimitOnly = /rate limit exceeded/i.test(rawMsg) || err.retryable;
      const safeQuotaMsg = isSafeUserFacingQuotaOrAuthCopy(rawMsg)
        ? rawMsg
        : 'You have reached your challenge generation limit for this period. Resume or replay saved challenges in your Library.';
      return {
        category: 'user_quota_exhausted',
        errorCode: code ?? 'app_quota',
        title: isRateLimitOnly ? 'Rate Limit Reached' : 'Generation Quota Reached',
        message: safeQuotaMsg,
        canRetry: isRateLimitOnly,
        suggestChangeSelection: false,
        suggestSignIn: true,
        keepIdempotencyKey: false,
      };
    }

    // 4. Quality validation rejection
    if (
      code === 'quality_gate_rejected' ||
      code === 'validation_error' ||
      code === 'malformed_json'
    ) {
      return {
        category: 'quality_validation_rejection',
        errorCode: code,
        title: 'Challenge Verification Rejected Draft',
        message:
          err.fallbackAvailable && isSafeUserFacingQuotaOrAuthCopy(rawMsg)
            ? rawMsg
            : CUSTOMER_QUALITY_REJECTED_MESSAGE,
        canRetry: true,
        suggestChangeSelection: false,
        suggestSignIn: false,
        keepIdempotencyKey: false,
      };
    }

    // 5a. Duplicate detection exhaustion
    if (code === 'duplicate_scenario' || detailCode === 'duplicate_scenario') {
      return {
        category: 'duplicate_detected',
        errorCode: 'duplicate_scenario',
        title: 'Duplicate Challenge Filtered',
        message: CUSTOMER_DUPLICATE_DETECTED_MESSAGE,
        canRetry: true,
        suggestChangeSelection: true,
        suggestSignIn: false,
        keepIdempotencyKey: false,
      };
    }

    // 5b. Cached challenge exhaustion / no unseen challenge available
    if (
      code === 'no_new_challenges_available' ||
      code === 'pool_exhausted' ||
      detailCode === 'pool_exhausted'
    ) {
      return {
        category: 'no_unseen_challenge',
        errorCode: code === 'pool_exhausted' ? 'pool_exhausted' : (code ?? 'no_new_challenges_available'),
        title: 'Cached Challenges Exhausted',
        message: CUSTOMER_POOL_EXHAUSTED_MESSAGE,
        canRetry: true,
        suggestChangeSelection: true,
        suggestSignIn: false,
        keepIdempotencyKey: false,
      };
    }

    // 6. Storage or session recovery failure
    if (
      code === 'storage_error' ||
      code === 'session_not_found' ||
      code === 'session_expired' ||
      status === 500
    ) {
      return {
        category: 'storage_or_session_failure',
        errorCode: code ?? 'storage_error',
        title: 'Challenge Session Storage Error',
        message: CUSTOMER_STORAGE_FAILURE_MESSAGE,
        canRetry: true,
        suggestChangeSelection: false,
        suggestSignIn: false,
        keepIdempotencyKey: false,
      };
    }

    // 409 in-progress lock
    if (status === 409 || code === 'generation_in_progress' || code === 'idempotent_in_flight') {
      const safeConflictMsg = isSafeUserFacingQuotaOrAuthCopy(rawMsg)
        ? rawMsg
        : 'A challenge is already being prepared. Please wait a moment and try again.';
      return {
        category: 'provider_limitation',
        errorCode: code ?? 'generation_in_progress',
        title: 'Challenge Generation Already in Progress',
        message: safeConflictMsg,
        canRetry: true,
        suggestChangeSelection: false,
        suggestSignIn: false,
        keepIdempotencyKey: true,
      };
    }

    // 2. Temporary provider limitation (provider_daily_quota, provider_rpm_limit, provider_token_limit, service_outage, app-wide AI cap)
    return {
      category: 'provider_limitation',
      errorCode: code ?? 'service_outage',
      title: 'AI Service Temporarily Busy',
      message: CUSTOMER_PROVIDER_LIMITATION_MESSAGE,
      canRetry: true,
      suggestChangeSelection: true,
      suggestSignIn: false,
      keepIdempotencyKey: false,
    };
  }

  return {
    category: 'provider_limitation',
    errorCode: null,
    title: 'AI Service Temporarily Busy',
    message: CUSTOMER_PROVIDER_LIMITATION_MESSAGE,
    canRetry: true,
    suggestChangeSelection: true,
    suggestSignIn: false,
    keepIdempotencyKey: false,
  };
}

const DYNAMIC_SESSION_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const RECOVERABLE_SESSION_ERROR_CODES = new Set<string>([
  'invalid_session_id',
  'session_not_found',
  'session_expired',
]);

export function isValidDynamicSessionId(sessionId: string | null | undefined): boolean {
  return typeof sessionId === 'string' && DYNAMIC_SESSION_UUID_REGEX.test(sessionId.trim());
}

export class DynamicChallengeApiError extends Error {
  public readonly status: number;
  public readonly errorCode?: string;
  public readonly requestId?: string;
  public readonly attemptConsumed?: boolean;
  public readonly answerPreserved?: boolean;
  public readonly recoverableSession?: boolean;
  public readonly conflictRevision?: number;
  public readonly existingDraft?: SavedInvestigationDraft | null;

  constructor(
    message: string,
    options: {
      status: number;
      errorCode?: string;
      requestId?: string;
      attemptConsumed?: boolean;
      answerPreserved?: boolean;
      recoverableSession?: boolean;
      conflictRevision?: number;
      existingDraft?: SavedInvestigationDraft | null;
    }
  ) {
    super(message);
    this.name = 'DynamicChallengeApiError';
    this.status = options.status;
    this.errorCode = options.errorCode;
    this.requestId = options.requestId;
    this.attemptConsumed = options.attemptConsumed;
    this.answerPreserved = options.answerPreserved;
    this.recoverableSession = options.recoverableSession;
    this.conflictRevision = options.conflictRevision;
    this.existingDraft = options.existingDraft;
  }
}

export function isRecoverableDynamicSessionError(err: unknown): boolean {
  if (!(err instanceof DynamicChallengeApiError)) return false;
  if (err.recoverableSession === true) return true;
  if (err.errorCode && RECOVERABLE_SESSION_ERROR_CODES.has(err.errorCode)) {
    return true;
  }
  return err.status === 404 || err.status === 410;
}

export async function generateDynamicChallenge(
  payload: GenerateDynamicChallengeRequest,
  idToken?: string | null,
  options?: { signal?: AbortSignal; idempotencyKey?: string; timeoutMs?: number }
): Promise<DynamicChallengePublic> {
  try {
    const { response, data, parseError } = await fetchJsonWithTimeout<
      DynamicChallengePublic & {
        error?: string;
        errorCode?: string;
        detailCode?: string;
        retryable?: boolean;
        fallbackAvailable?: boolean;
      }
    >('/api/dynamic-challenges/generate', {
      method: 'POST',
      headers: buildHeaders(idToken, options?.idempotencyKey),
      body: JSON.stringify(payload),
      signal: options?.signal,
      timeoutMs: options?.timeoutMs ?? DYNAMIC_GENERATE_TIMEOUT_MS,
      timeoutMessage:
        'Challenge generation timed out before receiving the full scenario. Please retry or play an available challenge.',
    });

    if (!response.ok) {
      throw new GenerateChallengeError(
        data?.error ||
          (response.status === 413
            ? CUSTOMER_PAYLOAD_TOO_LARGE_MESSAGE
            : CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE),
        {
          status: response.status,
          errorCode:
            typeof data?.errorCode === 'string'
              ? data.errorCode
              : response.status === 413
                ? 'payload_too_large'
                : undefined,
          detailCode: typeof data?.detailCode === 'string' ? data.detailCode : undefined,
          retryable: response.status === 413 ? false : Boolean(data?.retryable),
          fallbackAvailable: Boolean(data?.fallbackAvailable),
        }
      );
    }

    if (parseError || !data) {
      throw new GenerateChallengeError(
        'Received an incomplete challenge response from the server. Please try again.',
        {
          status: 502,
          errorCode: 'malformed_json',
          retryable: true,
          fallbackAvailable: true,
        }
      );
    }

    return normalizeChallengePublic(data);
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new GenerateChallengeError(err.message, {
        status: 504,
        errorCode: 'generation_timeout',
        retryable: true,
        fallbackAvailable: true,
      });
    }
    throw err;
  }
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
    const { response, data } = await fetchJsonWithTimeout<PoolAvailabilityResponse>(
      `/api/dynamic-challenges/pool-availability${query ? `?${query}` : ''}`,
      {
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
        signal,
        timeoutMs: 10_000,
      }
    );
    if (!response.ok) return null;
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
    idempotencyKey?: string;
    headerTimeoutMs?: number;
    inactivityTimeoutMs?: number;
    overallTimeoutMs?: number;
  }
): Promise<DynamicChallengePublic> {
  let session: Awaited<ReturnType<typeof openManagedStream>>;
  try {
    session = await openManagedStream(
      '/api/dynamic-challenges/generate-stream',
      {
        method: 'POST',
        headers: {
          ...buildHeaders(idToken, options?.idempotencyKey),
          Accept: 'text/event-stream, application/json',
        },
        body: JSON.stringify(payload),
      },
      {
        headerTimeoutMs: options?.headerTimeoutMs ?? DYNAMIC_STREAM_HEADER_TIMEOUT_MS,
        inactivityTimeoutMs: options?.inactivityTimeoutMs ?? DYNAMIC_STREAM_INACTIVITY_TIMEOUT_MS,
        overallTimeoutMs: options?.overallTimeoutMs ?? DYNAMIC_STREAM_OVERALL_TIMEOUT_MS,
        signal: options?.signal,
        timeoutMessage:
          'Challenge generation timed out before completing. Your quota is protected—please retry or play an available challenge.',
      }
    );
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new GenerateChallengeError(err.message, {
        status: 504,
        errorCode: 'generation_timeout',
        retryable: true,
        fallbackAvailable: true,
      });
    }
    throw err;
  }

  const { response, readNext, readFallbackText, cleanup } = session;

  try {
    const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();

    if (!response.ok) {
      let data: {
        error?: string;
        errorCode?: string;
        detailCode?: string;
        retryable?: boolean;
        fallbackAvailable?: boolean;
      } = {};
      try {
        const rawErr = await readFallbackText();
        if (rawErr.trim()) {
          data = JSON.parse(rawErr) as typeof data;
        }
      } catch (err) {
        if (isTimeoutError(err)) {
          throw new GenerateChallengeError(err.message, {
            status: 504,
            errorCode: 'generation_timeout',
            retryable: true,
            fallbackAvailable: true,
          });
        }
        if (isAbortError(err)) throw err;
      }
      throw new GenerateChallengeError(
        data.error ||
          (response.status === 413
            ? CUSTOMER_PAYLOAD_TOO_LARGE_MESSAGE
            : CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE),
        {
          status: response.status,
          errorCode:
            typeof data.errorCode === 'string'
              ? data.errorCode
              : response.status === 413
                ? 'payload_too_large'
                : undefined,
          detailCode: typeof data.detailCode === 'string' ? data.detailCode : undefined,
          retryable: response.status === 413 ? false : Boolean(data.retryable),
          fallbackAvailable: Boolean(data.fallbackAvailable),
        }
      );
    }

    // Seamless JSON fallback (for environments or unit tests returning JSON directly)
    if (!contentType.includes('text/event-stream') || !response.body) {
      let rawText: string;
      try {
        rawText = await readFallbackText();
      } catch (err) {
        if (isTimeoutError(err)) {
          throw new GenerateChallengeError(err.message, {
            status: 504,
            errorCode: 'generation_timeout',
            retryable: true,
            fallbackAvailable: true,
          });
        }
        throw err;
      }
      try {
        const data = JSON.parse(rawText) as DynamicChallengePublic;
        return normalizeChallengePublic(data);
      } catch {
        throw new GenerateChallengeError(
          'Received an incomplete scenario response from the server. Please retry.',
          {
            status: 502,
            errorCode: 'malformed_json',
            retryable: true,
            fallbackAvailable: true,
          }
        );
      }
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
          detailCode?: string;
          retryable?: boolean;
          fallbackAvailable?: boolean;
        };
        streamError = new GenerateChallengeError(
          errObj.error || CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
          {
            status: typeof errObj.status === 'number' ? errObj.status : 503,
            errorCode: typeof errObj.errorCode === 'string' ? errObj.errorCode : undefined,
            detailCode: typeof errObj.detailCode === 'string' ? errObj.detailCode : undefined,
            retryable: Boolean(errObj.retryable),
            fallbackAvailable: Boolean(errObj.fallbackAvailable),
          }
        );
      }
    };

    try {
      while (true) {
        const { value, done } = await readNext(reader);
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
    } catch (err) {
      if (isTimeoutError(err)) {
        throw new GenerateChallengeError(err.message, {
          status: 504,
          errorCode: 'generation_timeout',
          retryable: true,
          fallbackAvailable: true,
        });
      }
      throw err;
    } finally {
      try {
        reader.releaseLock?.();
      } catch {
        // Ignore
      }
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
  } finally {
    cleanup();
  }
}

export interface DynamicRequestCallOptions {
  signal?: AbortSignal;
  idempotencyKey?: string;
  draftState?: SavedInvestigationDraft;
}

function resolveCallOptions(
  signalOrOptions?: AbortSignal | DynamicRequestCallOptions,
  explicitIdempotencyKey?: string
): { signal?: AbortSignal; idempotencyKey?: string } {
  if (!signalOrOptions) {
    return { signal: undefined, idempotencyKey: explicitIdempotencyKey };
  }
  if (typeof (signalOrOptions as AbortSignal).addEventListener === 'function') {
    return {
      signal: signalOrOptions as AbortSignal,
      idempotencyKey: explicitIdempotencyKey,
    };
  }
  const opts = signalOrOptions as DynamicRequestCallOptions;
  return {
    signal: opts.signal,
    idempotencyKey: explicitIdempotencyKey ?? opts.idempotencyKey,
  };
}

export async function revealDynamicChallengeHint(
  sessionId: string,
  idToken?: string | null,
  signalOrOptions?: AbortSignal | DynamicRequestCallOptions,
  idempotencyKey?: string
): Promise<DynamicHintRevealResponse> {
  const resolved = resolveCallOptions(signalOrOptions, idempotencyKey);
  try {
    const { response, data, parseError } = await fetchJsonWithTimeout<
      DynamicHintRevealResponse & {
        error?: string;
        errorCode?: string;
        code?: string;
        recoverableSession?: boolean;
        attemptConsumed?: boolean;
        answerPreserved?: boolean;
      }
    >(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/hints`, {
      method: 'POST',
      headers: buildHeaders(idToken, resolved.idempotencyKey),
      body: JSON.stringify({}),
      signal: resolved.signal,
      timeoutMs: DYNAMIC_HINT_TIMEOUT_MS,
      timeoutMessage:
        'Hint request timed out before completing. Retry safely—no extra hint will be charged.',
    });

    if (!response.ok) {
      const errorCode =
        typeof data?.errorCode === 'string'
          ? data.errorCode
          : typeof data?.code === 'string'
            ? data.code
            : undefined;
      throw new DynamicChallengeApiError(
        data?.error || `Failed to reveal hint (${response.status}).`,
        {
          status: response.status,
          errorCode,
          recoverableSession:
            typeof data?.recoverableSession === 'boolean' ? data.recoverableSession : undefined,
          attemptConsumed:
            typeof data?.attemptConsumed === 'boolean' ? data.attemptConsumed : undefined,
          answerPreserved:
            typeof data?.answerPreserved === 'boolean' ? data.answerPreserved : undefined,
        }
      );
    }

    if (parseError || !data) {
      throw new DynamicChallengeApiError(
        'Received an incomplete hint response. Please try again.',
        { status: 502, errorCode: 'malformed_json', answerPreserved: true }
      );
    }

    return {
      ...data,
      hintsTotal: typeof data.hintsTotal === 'number' ? data.hintsTotal : 3,
      hintsRevealed: typeof data.hintsRevealed === 'number' ? data.hintsRevealed : 0,
      revealedHints: Array.isArray(data.revealedHints) ? data.revealedHints : [],
      hintPenalty: typeof data.hintPenalty === 'number' ? data.hintPenalty : 0,
    };
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new DynamicChallengeApiError(err.message, {
        status: 504,
        errorCode: 'request_timeout',
        attemptConsumed: false,
        answerPreserved: true,
      });
    }
    throw err;
  }
}

export async function submitDynamicChallengeAnswer(
  sessionId: string,
  payload: SubmitDynamicChallengeRequest,
  idToken?: string | null,
  signalOrOptions?: AbortSignal | DynamicRequestCallOptions,
  idempotencyKey?: string
): Promise<DynamicChallengeEvaluation> {
  const resolved = resolveCallOptions(signalOrOptions, idempotencyKey);
  try {
    const { response, data, parseError } = await fetchJsonWithTimeout<
      DynamicChallengeEvaluation & {
        error?: string;
        errorCode?: string;
        code?: string;
        recoverableSession?: boolean;
        attemptConsumed?: boolean;
        answerPreserved?: boolean;
      }
    >(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/submit`, {
      method: 'POST',
      headers: buildHeaders(idToken, resolved.idempotencyKey),
      body: JSON.stringify({
        ...(payload.answers && typeof payload.answers === 'object' ? { answers: payload.answers } : {}),
        ...(typeof payload.answer === 'string' ? { answer: payload.answer } : {}),
      }),
      signal: resolved.signal,
      timeoutMs: DYNAMIC_MUTATION_TIMEOUT_MS,
      timeoutMessage:
        'Evaluation timed out before receiving the full result. Your selections are preserved—retrying will reuse this submission safely.',
    });

    if (!response.ok) {
      const errorCode =
        typeof data?.errorCode === 'string'
          ? data.errorCode
          : typeof data?.code === 'string'
            ? data.code
            : undefined;
      throw new DynamicChallengeApiError(
        data?.error || `Failed to evaluate answer (${response.status}).`,
        {
          status: response.status,
          errorCode,
          recoverableSession:
            typeof data?.recoverableSession === 'boolean' ? data.recoverableSession : undefined,
          attemptConsumed:
            typeof data?.attemptConsumed === 'boolean' ? data.attemptConsumed : undefined,
          answerPreserved:
            typeof data?.answerPreserved === 'boolean' ? data.answerPreserved : undefined,
        }
      );
    }

    if (parseError || !data) {
      throw new DynamicChallengeApiError(
        'Received an incomplete evaluation response. Your answer is preserved—please retry.',
        { status: 502, errorCode: 'malformed_json', attemptConsumed: false, answerPreserved: true }
      );
    }

    return normalizeEvaluationResponse(data);
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new DynamicChallengeApiError(err.message, {
        status: 504,
        errorCode: 'request_timeout',
        attemptConsumed: false,
        answerPreserved: true,
      });
    }
    throw err;
  }
}

export async function giveUpDynamicChallenge(
  sessionId: string,
  idToken?: string | null,
  signalOrOptions?: AbortSignal | DynamicRequestCallOptions,
  idempotencyKey?: string
): Promise<DynamicChallengeEvaluation> {
  const resolved = resolveCallOptions(signalOrOptions, idempotencyKey);
  const draftState =
    signalOrOptions && typeof signalOrOptions === 'object' && 'draftState' in signalOrOptions
      ? (signalOrOptions as DynamicRequestCallOptions).draftState
      : undefined;
  try {
    const { response, data, parseError } = await fetchJsonWithTimeout<
      DynamicChallengeEvaluation & {
        error?: string;
        errorCode?: string;
        code?: string;
        recoverableSession?: boolean;
        attemptConsumed?: boolean;
        answerPreserved?: boolean;
      }
    >(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/give-up`, {
      method: 'POST',
      headers: buildHeaders(idToken, resolved.idempotencyKey),
      body: JSON.stringify(draftState ? { draftState } : {}),
      signal: resolved.signal,
      timeoutMs: DYNAMIC_HINT_TIMEOUT_MS,
      timeoutMessage: 'Loading the technical solution timed out. Please try again.',
    });

    if (!response.ok) {
      const errorCode =
        typeof data?.errorCode === 'string'
          ? data.errorCode
          : typeof data?.code === 'string'
            ? data.code
            : undefined;
      throw new DynamicChallengeApiError(
        data?.error || `Failed to end challenge (${response.status}).`,
        {
          status: response.status,
          errorCode,
          recoverableSession:
            typeof data?.recoverableSession === 'boolean' ? data.recoverableSession : undefined,
          attemptConsumed:
            typeof data?.attemptConsumed === 'boolean' ? data.attemptConsumed : undefined,
          answerPreserved:
            typeof data?.answerPreserved === 'boolean' ? data.answerPreserved : undefined,
        }
      );
    }

    if (parseError || !data) {
      throw new DynamicChallengeApiError(
        'Received an incomplete solution payload. Please try again.',
        { status: 502, errorCode: 'malformed_json', answerPreserved: true }
      );
    }

    return normalizeEvaluationResponse(data);
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new DynamicChallengeApiError(err.message, {
        status: 504,
        errorCode: 'request_timeout',
        attemptConsumed: false,
        answerPreserved: true,
      });
    }
    throw err;
  }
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
    ...(Array.isArray(data.investigationFields)
      ? { investigationFields: data.investigationFields }
      : {}),
    ...(typeof data.passingScorePercent === 'number'
      ? { passingScorePercent: data.passingScorePercent }
      : {}),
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
  const { response, data } = await fetchJsonWithTimeout<
    SavedChallengeLibraryResponse & {
      error?: string;
      requestId?: string;
    }
  >(`/api/dynamic-challenges/library${qs ? `?${qs}` : ''}`, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal,
    timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
    timeoutMessage: 'Loading saved challenges timed out. Please try again.',
  });
  if (!response.ok || !data) {
    const headerRequestId = response.headers?.get?.('x-request-id') ?? undefined;
    throw new DynamicChallengeApiError(
      data?.error || `Unable to load saved challenges (${response.status}).`,
      {
        status: response.status,
        requestId:
          typeof data?.requestId === 'string' && data.requestId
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
    ...(Array.isArray(data.deletedIds)
      ? {
          deletedIds: data.deletedIds.filter(
            (id): id is string => typeof id === 'string' && id.trim().length > 0
          ),
        }
      : {}),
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
  signal?: AbortSignal,
  existingSealsById?: Record<string, string>
): Promise<{
  sealedById: Record<string, string>;
  completionProofsById: Record<string, string>;
}> {
  const uniqueIds = Array.from(new Set(challengeIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { sealedById: {}, completionProofsById: {} };
  }

  const normalizedExisting: Record<string, string> = {};
  if (existingSealsById) {
    for (const id of uniqueIds) {
      const val = existingSealsById[id];
      if (typeof val === 'string' && val.trim().length > 0) {
        normalizedExisting[id] = val.trim();
      }
    }
  }

  const MAX_SEAL_BATCH_IDS = 25;
  const MAX_SEAL_BATCH_JSON_BYTES = 42_000;
  const batches: Array<{
    challengeIds: string[];
    existingSealsById?: Record<string, string>;
  }> = [];

  let currentIds: string[] = [];
  let currentExisting: Record<string, string> = {};
  let currentBytes = 64;

  for (const id of uniqueIds) {
    const existingToken = normalizedExisting[id];
    const entryBytes = id.length + 8 + (existingToken ? id.length + existingToken.length + 12 : 0);
    if (
      currentIds.length > 0 &&
      (currentIds.length >= MAX_SEAL_BATCH_IDS ||
        currentBytes + entryBytes > MAX_SEAL_BATCH_JSON_BYTES ||
        (existingToken && Object.keys(currentExisting).length >= 5))
    ) {
      batches.push({
        challengeIds: currentIds,
        ...(Object.keys(currentExisting).length > 0
          ? { existingSealsById: currentExisting }
          : {}),
      });
      currentIds = [];
      currentExisting = {};
      currentBytes = 64;
    }
    currentIds.push(id);
    if (existingToken) {
      currentExisting[id] = existingToken;
    }
    currentBytes += entryBytes;
  }
  if (currentIds.length > 0) {
    batches.push({
      challengeIds: currentIds,
      ...(Object.keys(currentExisting).length > 0
        ? { existingSealsById: currentExisting }
        : {}),
    });
  }

  const sealedById: Record<string, string> = {};
  const completionProofsById: Record<string, string> = {};

  for (const batch of batches) {
    const { response, data } = await fetchJsonWithTimeout<{
      sealedById?: Record<string, string>;
      completionProofsById?: Record<string, string>;
      error?: string;
      requestId?: string;
    }>('/api/dynamic-challenges/library/seal-missing', {
      method: 'POST',
      headers: buildHeaders(idToken),
      body: JSON.stringify(batch),
      signal,
      timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
    });
    if (!response.ok || !data) {
      const headerRequestId = response.headers?.get?.('x-request-id') ?? undefined;
      throw new DynamicChallengeApiError(
        data?.error || `Unable to seal saved challenges (${response.status}).`,
        {
          status: response.status,
          requestId:
            typeof data?.requestId === 'string' && data.requestId
              ? data.requestId
              : headerRequestId,
        }
      );
    }
    if (data.sealedById && typeof data.sealedById === 'object') {
      Object.assign(sealedById, data.sealedById);
    }
    if (data.completionProofsById && typeof data.completionProofsById === 'object') {
      Object.assign(completionProofsById, data.completionProofsById);
    }
  }

  return {
    sealedById,
    completionProofsById,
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
  const { response, data } = await fetchJsonWithTimeout<
    ReviewChallengeResponse & {
      error?: string;
      code?: string;
      requestId?: string;
    }
  >(`/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/sync`, {
    headers: { Authorization: `Bearer ${idToken}` },
    signal,
    timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
    timeoutMessage: 'Synchronizing saved challenge state timed out.',
  });
  if (!response.ok || !data) {
    const headerRequestId = response.headers?.get?.('x-request-id') ?? undefined;
    throw new DynamicChallengeApiError(
      data?.error || `Unable to synchronize saved challenge (${response.status}).`,
      {
        status: response.status,
        errorCode: (data as { errorCode?: string; code?: string } | null)?.errorCode ?? data?.code,
        requestId:
          typeof data?.requestId === 'string' && data.requestId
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
  rehydration?: ChallengeRehydrationPayload,
  signal?: AbortSignal
): Promise<ResumeChallengeResponse> {
  const { response, data } = await fetchJsonWithTimeout<
    ResumeChallengeResponse & {
      error?: string;
      errorCode?: string;
      code?: string;
    }
  >(`/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/resume`, {
    method: 'POST',
    headers: buildHeaders(idToken),
    signal,
    timeoutMs: DYNAMIC_HINT_TIMEOUT_MS,
    timeoutMessage: 'Resuming saved challenge timed out. Please try again.',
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
  });
  if (!response.ok || !data || !data.challenge) {
    throw new DynamicChallengeApiError(
      data?.error || `Unable to resume saved challenge (${response.status}).`,
      { status: response.status, errorCode: data?.errorCode ?? data?.code }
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

export interface ReplaySavedChallengeOptions extends ChallengeRehydrationPayload {
  preserveDraft?: boolean;
}

export async function replaySavedChallenge(
  challengeId: string,
  idToken: string,
  rehydration?: ReplaySavedChallengeOptions,
  signal?: AbortSignal
): Promise<ReplayChallengeResponse> {
  const bodyPayload: Record<string, unknown> = {};
  if (rehydration?.preserveDraft) {
    bodyPayload.preserveDraft = true;
  }
  if (rehydration?.sealedScenario) {
    bodyPayload.sealedScenario = rehydration.sealedScenario;
    if (rehydration.completionProof) {
      bodyPayload.completionProof = rehydration.completionProof;
    }
    if (rehydration.clientSnapshot) {
      bodyPayload.clientSnapshot = rehydration.clientSnapshot;
    }
  }
  const { response, data } = await fetchJsonWithTimeout<
    ReplayChallengeResponse & {
      error?: string;
      errorCode?: string;
      code?: string;
    }
  >(`/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/replay`, {
    method: 'POST',
    headers: buildHeaders(idToken),
    signal,
    timeoutMs: DYNAMIC_HINT_TIMEOUT_MS,
    timeoutMessage: 'Starting challenge replay timed out. Please try again.',
    body: JSON.stringify(bodyPayload),
  });
  if (!response.ok || !data || !data.challenge) {
    throw new DynamicChallengeApiError(
      data?.error || `Unable to start replay (${response.status}).`,
      { status: response.status, errorCode: data?.errorCode ?? data?.code }
    );
  }
  return {
    ...data,
    challenge: normalizeChallengePublic(data.challenge),
  };
}

export async function replayDynamicSession(
  sessionId: string,
  idToken: string | null,
  signal?: AbortSignal
): Promise<{ challenge: DynamicChallengePublic; draftState?: SavedInvestigationDraft | null }> {
  const { response, data } = await fetchJsonWithTimeout<{
    challenge?: DynamicChallengePublic;
    draftState?: SavedInvestigationDraft | null;
    error?: string;
    errorCode?: string;
    code?: string;
  }>(`/api/dynamic-challenges/${encodeURIComponent(sessionId)}/replay`, {
    method: 'POST',
    headers: buildHeaders(idToken),
    signal,
    timeoutMs: DYNAMIC_HINT_TIMEOUT_MS,
    timeoutMessage: 'Starting challenge replay timed out. Please try again.',
    body: JSON.stringify({}),
  });
  if (!response.ok || !data || !data.challenge) {
    throw new DynamicChallengeApiError(
      data?.error || `Unable to start replay (${response.status}).`,
      { status: response.status, errorCode: data?.errorCode ?? data?.code }
    );
  }
  return {
    challenge: normalizeChallengePublic(data.challenge),
    ...(data.draftState !== undefined ? { draftState: data.draftState } : {}),
  };
}

export async function provisionGuestSampleSession(options?: {
  sessionId?: string;
  replay?: boolean;
  hintsRevealed?: number;
  signal?: AbortSignal;
}): Promise<DynamicChallengePublic> {
  const { response, data } = await fetchJsonWithTimeout<{
    challenge?: DynamicChallengePublic;
    error?: string;
    errorCode?: string;
  }>('/api/dynamic-challenges/guest-sample/session', {
    method: 'POST',
    headers: buildHeaders(null),
    signal: options?.signal,
    timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
    timeoutMessage: 'Loading the sample challenge timed out. Please try again.',
    body: JSON.stringify({
      ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
      ...(typeof options?.replay === 'boolean' ? { replay: options.replay } : {}),
      ...(typeof options?.hintsRevealed === 'number'
        ? { hintsRevealed: options.hintsRevealed }
        : {}),
    }),
  });
  if (!response.ok || !data || !data.challenge) {
    throw new DynamicChallengeApiError(
      data?.error || `Unable to initialize sample challenge (${response.status}).`,
      { status: response.status, errorCode: data?.errorCode }
    );
  }
  return normalizeChallengePublic(data.challenge);
}

export async function reviewSavedChallenge(
  challengeId: string,
  idToken: string,
  rehydration?: ChallengeRehydrationPayload,
  signal?: AbortSignal
): Promise<ReviewChallengeResponse> {
  const usePost = Boolean(rehydration?.sealedScenario);
  const { response, data } = await fetchJsonWithTimeout<
    ReviewChallengeResponse & {
      error?: string;
      errorCode?: string;
      code?: string;
    }
  >(
    `/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/review`,
    usePost
      ? {
          method: 'POST',
          headers: buildHeaders(idToken),
          signal,
          timeoutMs: DYNAMIC_HINT_TIMEOUT_MS,
          timeoutMessage: 'Opening challenge review timed out. Please try again.',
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
          signal,
          timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
          timeoutMessage: 'Opening challenge review timed out. Please try again.',
        }
  );
  if (!response.ok || !data) {
    throw new DynamicChallengeApiError(
      data?.error || `Unable to open review (${response.status}).`,
      { status: response.status, errorCode: data?.errorCode ?? data?.code }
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
  activeSessionId?: string,
  signal?: AbortSignal,
  expectedRevision?: number
): Promise<{ ok: boolean; status: 'written'; revision?: number; updatedAt: string }> {
  const { response, data } = await fetchJsonWithTimeout<{
    ok?: boolean;
    status?: string;
    revision?: number;
    updatedAt?: string;
    existingDraft?: SavedInvestigationDraft | null;
    error?: string;
    errorCode?: string;
  }>(`/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/draft`, {
    method: 'PUT',
    headers: buildHeaders(idToken),
    signal,
    timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
    body: JSON.stringify({
      ...draft,
      ...(typeof expectedRevision === 'number' && Number.isInteger(expectedRevision) && expectedRevision >= 0
        ? { expectedRevision }
        : {}),
      ...(activeSessionId ? { activeSessionId } : {}),
    }),
  });
  if (!response.ok || data?.ok !== true) {
    throw new DynamicChallengeApiError(
      data?.error || `Unable to save investigation draft (${response.status}).`,
      {
        status: response.status,
        errorCode: data?.errorCode,
        ...(typeof data?.revision === 'number' && Number.isInteger(data.revision) && data.revision >= 0
          ? { conflictRevision: data.revision }
          : {}),
        ...(data?.existingDraft !== undefined ? { existingDraft: data.existingDraft } : {}),
      }
    );
  }
  return {
    ok: true,
    status: 'written',
    ...(typeof data.revision === 'number' ? { revision: data.revision } : {}),
    updatedAt: data?.updatedAt ?? new Date().toISOString(),
  };
}

export function isDraftConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const apiErr = err as { status?: unknown; errorCode?: unknown };
  return apiErr.status === 409 || apiErr.errorCode === 'draft_conflict';
}

export async function toggleSavedChallengeFavorite(
  challengeId: string,
  favorite: boolean,
  idToken: string,
  signal?: AbortSignal
): Promise<{ ok: boolean; favorite: boolean; entry: SavedChallengeSummary }> {
  const { response, data } = await fetchJsonWithTimeout<{
    ok?: boolean;
    favorite?: boolean;
    entry?: SavedChallengeSummary;
    error?: string;
  }>(`/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}/favorite`, {
    method: 'PATCH',
    headers: buildHeaders(idToken),
    signal,
    timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
    body: JSON.stringify({ favorite }),
  });
  if (!response.ok || !data?.entry) {
    throw new DynamicChallengeApiError(
      data?.error || `Unable to update favorite status (${response.status}).`,
      { status: response.status }
    );
  }
  return { ok: true, favorite: Boolean(data.favorite), entry: data.entry };
}

export async function deleteSavedChallengeFromServer(
  challengeId: string,
  idToken: string,
  signal?: AbortSignal
): Promise<{ ok: boolean; deleted: boolean; challengeId: string }> {
  const { response, data } = await fetchJsonWithTimeout<{
    ok?: boolean;
    deleted?: boolean;
    challengeId?: string;
    error?: string;
    errorCode?: string;
  }>(`/api/dynamic-challenges/library/${encodeURIComponent(challengeId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
    signal,
    timeoutMs: DYNAMIC_READ_TIMEOUT_MS,
  });
  if (!response.ok || data?.ok === false || data?.deleted === false) {
    throw new DynamicChallengeApiError(
      data?.error || `Unable to delete saved challenge (${response.status}).`,
      { status: response.status, errorCode: data?.errorCode }
    );
  }
  return { ok: true, deleted: true, challengeId };
}
