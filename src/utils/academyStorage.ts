import {
  createEmptyAcademyProgress,
  type AcademyAttemptSnapshot,
  type AcademyChallengeProgress,
  type AcademyCompletionType,
  type AcademyDraftState,
  type AcademySubmitResponse,
  type AcademyTopicSlug,
} from '../../shared/academy';

const STORAGE_KEY_PREFIX = 'breachroom_academy_progress_v1';

function getStorageKey(scopeUid?: string | null): string {
  const scope = scopeUid && scopeUid.trim() ? scopeUid.trim() : 'guest';
  return `${STORAGE_KEY_PREFIX}:${scope}`;
}

export function loadLocalAcademyProgressMap(
  scopeUid?: string | null
): Record<string, AcademyChallengeProgress> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey(scopeUid));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, AcademyChallengeProgress>;
  } catch {
    return {};
  }
}

export function saveLocalAcademyProgressMap(
  progressMap: Record<string, AcademyChallengeProgress>,
  scopeUid?: string | null
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(getStorageKey(scopeUid), JSON.stringify(progressMap));
  } catch {
    // Best-effort local persistence
  }
}

function mergeAttemptPair(
  a: AcademyAttemptSnapshot | null,
  b: AcademyAttemptSnapshot | null,
  mode: 'first' | 'best' | 'latest'
): AcademyAttemptSnapshot | null {
  if (!a) return b;
  if (!b) return a;
  if (mode === 'first') {
    return a.submittedAt <= b.submittedAt ? a : b;
  }
  if (mode === 'best') {
    if (b.scorePercent > a.scorePercent) return b;
    if (a.scorePercent > b.scorePercent) return a;
    return a.submittedAt <= b.submittedAt ? a : b;
  }
  return a.submittedAt >= b.submittedAt ? a : b;
}

export function mergeAcademyProgress(
  a: AcademyChallengeProgress,
  b: AcademyChallengeProgress
): AcademyChallengeProgress {
  const completionType: AcademyCompletionType =
    a.completionType === 'independent' || b.completionType === 'independent'
      ? 'independent'
      : a.completionType === 'solution_assisted' || b.completionType === 'solution_assisted'
        ? 'solution_assisted'
        : 'none';
  const completed = a.completed || b.completed || completionType !== 'none';
  const status = completed
    ? 'completed'
    : a.status === 'in_progress' || b.status === 'in_progress'
      ? 'in_progress'
      : 'not_started';

  const hintIdxSet = new Set<number>([...a.revealedHintIndexes, ...b.revealedHintIndexes]);
  const revealedHintIndexes = Array.from(hintIdxSet)
    .filter((i) => Number.isInteger(i) && i >= 0 && i <= 2)
    .sort((x, y) => x - y);
  const hintTextsByIdx = new Map<number, string>();
  a.revealedHintIndexes.forEach((idx, pos) => {
    if (a.revealedHints[pos]) hintTextsByIdx.set(idx, a.revealedHints[pos]);
  });
  b.revealedHintIndexes.forEach((idx, pos) => {
    if (b.revealedHints[pos]) hintTextsByIdx.set(idx, b.revealedHints[pos]);
  });
  const revealedHints = revealedHintIndexes.map((idx) => hintTextsByIdx.get(idx) ?? '');

  const newerDraft =
    (b.draft?.updatedAt || '') > (a.draft?.updatedAt || '') ? b.draft : a.draft;

  const firstCompletedAt =
    a.firstCompletedAt && b.firstCompletedAt
      ? a.firstCompletedAt <= b.firstCompletedAt
        ? a.firstCompletedAt
        : b.firstCompletedAt
      : a.firstCompletedAt || b.firstCompletedAt || null;

  return {
    uid: a.uid ?? b.uid,
    challengeId: a.challengeId,
    topicSlug: a.topicSlug,
    status,
    completed,
    completionType,
    solutionViewed: a.solutionViewed || b.solutionViewed,
    favorite: (a.updatedAt >= b.updatedAt ? a.favorite : b.favorite),
    attemptsCount: Math.max(a.attemptsCount, b.attemptsCount),
    bestScorePercent: Math.max(a.bestScorePercent, b.bestScorePercent),
    firstAttempt: mergeAttemptPair(a.firstAttempt, b.firstAttempt, 'first'),
    bestAttempt: mergeAttemptPair(a.bestAttempt, b.bestAttempt, 'best'),
    latestAttempt: mergeAttemptPair(a.latestAttempt, b.latestAttempt, 'latest'),
    revealedHintIndexes,
    revealedHints,
    draft: newerDraft,
    lastPlayedAt: a.lastPlayedAt >= b.lastPlayedAt ? a.lastPlayedAt : b.lastPlayedAt,
    firstCompletedAt,
    updatedAt: a.updatedAt >= b.updatedAt ? a.updatedAt : b.updatedAt,
  };
}

export function applyAcademySubmissionResult(
  existing: AcademyChallengeProgress | undefined,
  challengeId: string,
  topicSlug: AcademyTopicSlug,
  answers: Record<string, string | string[]>,
  result: AcademySubmitResponse,
  options?: { practiceMode?: boolean }
): AcademyChallengeProgress {
  const base = existing ?? createEmptyAcademyProgress(challengeId, topicSlug);
  const now = result.evaluatedAt || new Date().toISOString();
  const nextAttemptsCount = base.attemptsCount + 1;
  const practiceMode = Boolean(options?.practiceMode && base.completed);

  const snapshot: AcademyAttemptSnapshot = {
    attemptNumber: nextAttemptsCount,
    scorePercent: result.scorePercent,
    passed: result.correct,
    submittedAt: now,
    answers: { ...answers },
    practiceMode,
  };

  const firstAttempt = base.firstAttempt ?? snapshot;
  const bestAttempt = mergeAttemptPair(base.bestAttempt, snapshot, 'best');
  const bestScorePercent = Math.max(base.bestScorePercent, result.scorePercent);

  let completionType: AcademyCompletionType = base.completionType;
  if (result.correct && completionType !== 'independent') {
    completionType = base.solutionViewed ? 'solution_assisted' : 'independent';
  }
  const completed = base.completed || result.correct;
  const status = completed ? 'completed' : 'in_progress';
  const firstCompletedAt =
    base.firstCompletedAt ?? (completed ? now : null);

  return {
    ...base,
    status,
    completed,
    completionType,
    attemptsCount: nextAttemptsCount,
    bestScorePercent,
    firstAttempt,
    bestAttempt,
    latestAttempt: snapshot,
    draft: {
      ...base.draft,
      answers: { ...answers },
      updatedAt: now,
    },
    lastPlayedAt: now,
    firstCompletedAt,
    updatedAt: now,
  };
}

export function applyAcademyHintReveal(
  existing: AcademyChallengeProgress | undefined,
  challengeId: string,
  topicSlug: AcademyTopicSlug,
  hintIndex: number,
  hintText: string
): AcademyChallengeProgress {
  const base = existing ?? createEmptyAcademyProgress(challengeId, topicSlug);
  const now = new Date().toISOString();
  const pairMap = new Map<number, string>();
  base.revealedHintIndexes.forEach((idx, i) => {
    if (base.revealedHints[i]) pairMap.set(idx, base.revealedHints[i]);
  });
  pairMap.set(hintIndex, hintText);
  const sortedIndexes = Array.from(pairMap.keys()).sort((a, b) => a - b);
  const sortedTexts = sortedIndexes.map((idx) => pairMap.get(idx) ?? '');

  return {
    ...base,
    status: base.completed ? 'completed' : 'in_progress',
    revealedHintIndexes: sortedIndexes,
    revealedHints: sortedTexts,
    lastPlayedAt: now,
    updatedAt: now,
  };
}

export function applyAcademySolutionReveal(
  existing: AcademyChallengeProgress | undefined,
  challengeId: string,
  topicSlug: AcademyTopicSlug
): AcademyChallengeProgress {
  const base = existing ?? createEmptyAcademyProgress(challengeId, topicSlug);
  const now = new Date().toISOString();
  // Viewing solution never penalizes or downgrades an already independent completion
  const completionType: AcademyCompletionType =
    base.completionType === 'independent' ? 'independent' : 'solution_assisted';

  return {
    ...base,
    status: 'completed',
    completed: true,
    completionType,
    solutionViewed: true,
    lastPlayedAt: now,
    firstCompletedAt: base.firstCompletedAt ?? now,
    updatedAt: now,
  };
}

export function hasMeaningfulDraftContent(draft: AcademyDraftState): boolean {
  if (draft.notes.trim().length > 0) return true;
  if (draft.bookmarkedEvidenceIds.length > 0) return true;
  if (Object.values(draft.markedLines).some((lines) => lines.length > 0)) return true;
  return Object.values(draft.answers).some((v) =>
    Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim().length > 0
  );
}
