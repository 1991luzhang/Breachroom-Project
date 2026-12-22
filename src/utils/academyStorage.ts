import {
  ACADEMY_TOPIC_BY_SLUG,
  createEmptyAcademyProgress,
  type AcademyAttemptSnapshot,
  type AcademyChallengeProgress,
  type AcademyChallengeStatus,
  type AcademyDraftState,
  type AcademySubmitResponse,
  type AcademyTopicSlug,
} from '../../shared/academy';
import { isUidStorageWriteAllowed } from './accountSessionCleanup';

const STORAGE_KEY_PREFIX = 'breachroom_academy_progress_v1';

const LEGACY_COMPLETED_STATUSES = new Set([
  'completed',
  'completed_independent',
  'completed_assisted',
  'independent',
  'solution_assisted',
  'assisted',
]);

const LEGACY_COMPLETED_TYPES = new Set([
  'independent',
  'solution_assisted',
  'assisted',
  'completed',
]);

function getStorageKey(scopeUid?: string | null): string {
  const scope = scopeUid && scopeUid.trim() ? scopeUid.trim() : 'guest';
  return `${STORAGE_KEY_PREFIX}:${scope}`;
}

export function hasMeaningfulDraftContent(draft: AcademyDraftState): boolean {
  if (draft.notes.trim().length > 0) return true;
  if (draft.bookmarkedEvidenceIds.length > 0) return true;
  if (Object.values(draft.markedLines).some((lines) => lines.length > 0)) return true;
  return Object.values(draft.answers).some((v) =>
    Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim().length > 0
  );
}

export function isLegacyAcademyCompletedRecord(raw: Record<string, unknown>): boolean {
  if (Boolean(raw.completed) || Boolean(raw.solutionViewed)) return true;
  if (typeof raw.status === 'string' && LEGACY_COMPLETED_STATUSES.has(raw.status)) {
    return true;
  }
  if (
    typeof raw.completionType === 'string' &&
    LEGACY_COMPLETED_TYPES.has(raw.completionType)
  ) {
    return true;
  }
  const checkPassed = (snap: unknown): boolean =>
    Boolean(snap && typeof snap === 'object' && (snap as { passed?: unknown }).passed === true);
  return (
    checkPassed(raw.bestAttempt) ||
    checkPassed(raw.firstAttempt) ||
    checkPassed(raw.latestAttempt)
  );
}

function normalizeDraft(rawDraft: unknown, fallbackNow: string): AcademyDraftState {
  if (!rawDraft || typeof rawDraft !== 'object' || Array.isArray(rawDraft)) {
    return {
      answers: {},
      notes: '',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      updatedAt: fallbackNow,
    };
  }
  const d = rawDraft as Record<string, unknown>;
  const answers: Record<string, string | string[]> = {};
  if (d.answers && typeof d.answers === 'object' && !Array.isArray(d.answers)) {
    for (const [k, v] of Object.entries(d.answers as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        answers[k] = v.filter((item): item is string => typeof item === 'string');
      } else if (typeof v === 'string') {
        answers[k] = v;
      }
    }
  }
  const markedLines: Record<string, number[]> = {};
  if (d.markedLines && typeof d.markedLines === 'object' && !Array.isArray(d.markedLines)) {
    for (const [artId, lines] of Object.entries(d.markedLines as Record<string, unknown>)) {
      if (Array.isArray(lines)) {
        markedLines[artId] = lines.filter(
          (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1
        );
      }
    }
  }
  const optionOrderByField: Record<string, string[]> = {};
  if (
    d.optionOrderByField &&
    typeof d.optionOrderByField === 'object' &&
    !Array.isArray(d.optionOrderByField)
  ) {
    for (const [fieldId, ids] of Object.entries(d.optionOrderByField as Record<string, unknown>)) {
      if (typeof fieldId === 'string' && fieldId.trim() && Array.isArray(ids)) {
        const cleanIds = Array.from(
          new Set(ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
        );
        if (cleanIds.length > 0) {
          optionOrderByField[fieldId] = cleanIds;
        }
      }
    }
  }
  return {
    answers,
    notes: typeof d.notes === 'string' ? d.notes : '',
    bookmarkedEvidenceIds: Array.isArray(d.bookmarkedEvidenceIds)
      ? d.bookmarkedEvidenceIds.filter((id): id is string => typeof id === 'string')
      : [],
    markedLines,
    updatedAt:
      typeof d.updatedAt === 'string' && d.updatedAt ? d.updatedAt : fallbackNow,
    ...(d.practiceMode === true ? { practiceMode: true } : {}),
    ...(Object.keys(optionOrderByField).length > 0 ? { optionOrderByField } : {}),
  };
}

function normalizeAttempt(rawAttempt: unknown): AcademyAttemptSnapshot | null {
  if (!rawAttempt || typeof rawAttempt !== 'object' || Array.isArray(rawAttempt)) {
    return null;
  }
  const r = rawAttempt as Record<string, unknown>;
  const attemptNumber = Number(r.attemptNumber);
  const scorePercent = Number(r.scorePercent);
  if (!Number.isFinite(attemptNumber) || !Number.isFinite(scorePercent)) return null;
  const answers: Record<string, string | string[]> = {};
  if (r.answers && typeof r.answers === 'object' && !Array.isArray(r.answers)) {
    for (const [k, v] of Object.entries(r.answers as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        answers[k] = v.filter((item): item is string => typeof item === 'string');
      } else if (typeof v === 'string') {
        answers[k] = v;
      }
    }
  }
  return {
    attemptNumber: Math.max(1, Math.round(attemptNumber)),
    scorePercent: Math.max(0, Math.min(100, Math.round(scorePercent))),
    passed: Boolean(r.passed),
    submittedAt:
      typeof r.submittedAt === 'string' && r.submittedAt
        ? r.submittedAt
        : new Date().toISOString(),
    answers,
    practiceMode: Boolean(r.practiceMode),
  };
}

/**
 * Migrates and normalizes any saved Academy progress entry (including legacy
 * `independent` / `solution_assisted` completion records) into the unified
 * 3-status model (`not_started` | `in_progress` | `completed`) while preserving
 * all historical scores, attempts, hints, favorites, and drafts.
 */
export function normalizeAcademyChallengeProgress(
  raw: unknown,
  fallbackChallengeId?: string,
  fallbackTopicSlug?: AcademyTopicSlug
): AcademyChallengeProgress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;

  const challengeId =
    typeof r.challengeId === 'string' && r.challengeId.trim()
      ? r.challengeId.trim()
      : fallbackChallengeId?.trim() ?? '';
  if (!challengeId) return null;

  const candidateTopic =
    typeof r.topicSlug === 'string' && r.topicSlug in ACADEMY_TOPIC_BY_SLUG
      ? (r.topicSlug as AcademyTopicSlug)
      : fallbackTopicSlug;
  if (!candidateTopic) return null;

  const now = new Date().toISOString();
  const updatedAt =
    typeof r.updatedAt === 'string' && r.updatedAt ? r.updatedAt : now;
  const lastPlayedAt =
    typeof r.lastPlayedAt === 'string' && r.lastPlayedAt ? r.lastPlayedAt : updatedAt;
  const draft = normalizeDraft(r.draft, updatedAt);
  const firstAttempt = normalizeAttempt(r.firstAttempt);
  const bestAttempt = normalizeAttempt(r.bestAttempt);
  const latestAttempt = normalizeAttempt(r.latestAttempt);

  const rawAttemptsCount = Number(r.attemptsCount ?? 0);
  const attemptsCount = Number.isFinite(rawAttemptsCount)
    ? Math.max(0, Math.round(rawAttemptsCount))
    : 0;
  const rawBestScore = Number(r.bestScorePercent ?? 0);
  const bestScorePercent = Math.max(
    Number.isFinite(rawBestScore) ? Math.max(0, Math.min(100, Math.round(rawBestScore))) : 0,
    bestAttempt?.scorePercent ?? 0,
    firstAttempt?.scorePercent ?? 0,
    latestAttempt?.scorePercent ?? 0
  );

  const revealedHintIndexes = Array.isArray(r.revealedHintIndexes)
    ? r.revealedHintIndexes.filter(
        (i): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i <= 2
      )
    : [];
  const revealedHints = Array.isArray(r.revealedHints)
    ? r.revealedHints.filter((h): h is string => typeof h === 'string')
    : [];

  const completed = isLegacyAcademyCompletedRecord(r);
  const status: AcademyChallengeStatus = completed
    ? 'completed'
    : r.status === 'in_progress' ||
        bestScorePercent > 0 ||
        Boolean(latestAttempt) ||
        attemptsCount > 0 ||
        revealedHintIndexes.length > 0 ||
        hasMeaningfulDraftContent(draft)
      ? 'in_progress'
      : 'not_started';

  const firstCompletedAt =
    typeof r.firstCompletedAt === 'string' && r.firstCompletedAt
      ? r.firstCompletedAt
      : completed
        ? updatedAt
        : null;

  const normalized: AcademyChallengeProgress = {
    challengeId,
    topicSlug: candidateTopic,
    status,
    completed,
    solutionViewed: Boolean(r.solutionViewed),
    favorite: Boolean(r.favorite),
    attemptsCount,
    bestScorePercent,
    firstAttempt,
    bestAttempt,
    latestAttempt,
    revealedHintIndexes,
    revealedHints,
    draft,
    lastPlayedAt,
    firstCompletedAt,
    updatedAt,
  };

  if (typeof r.uid === 'string' && r.uid.trim()) {
    normalized.uid = r.uid.trim();
  }

  return normalized;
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

    const out: Record<string, AcademyChallengeProgress> = {};
    let migratedLegacy = false;
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value && typeof value === 'object' && 'completionType' in (value as Record<string, unknown>)) {
        migratedLegacy = true;
      }
      const normalized = normalizeAcademyChallengeProgress(value, key);
      if (normalized) {
        out[normalized.challengeId] = normalized;
      }
    }
    if (migratedLegacy) {
      saveLocalAcademyProgressMap(out, scopeUid);
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalAcademyProgressMap(
  progressMap: Record<string, AcademyChallengeProgress>,
  scopeUid?: string | null
): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  if (!isUidStorageWriteAllowed(scopeUid)) return false;
  try {
    window.localStorage.setItem(getStorageKey(scopeUid), JSON.stringify(progressMap));
    return true;
  } catch {
    return false;
  }
}

export function clearLocalAcademyProgressMap(scopeUid?: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(getStorageKey(scopeUid));
  } catch {
    // Ignore storage removal errors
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
  const normA =
    normalizeAcademyChallengeProgress(a, a.challengeId, a.topicSlug) ??
    createEmptyAcademyProgress(a.challengeId, a.topicSlug);
  const normB =
    normalizeAcademyChallengeProgress(b, b.challengeId || a.challengeId, b.topicSlug || a.topicSlug) ??
    createEmptyAcademyProgress(a.challengeId, a.topicSlug);

  const completed = normA.completed || normB.completed;
  const status: AcademyChallengeStatus = completed
    ? 'completed'
    : normA.status === 'in_progress' || normB.status === 'in_progress'
      ? 'in_progress'
      : 'not_started';

  const hintIdxSet = new Set<number>([
    ...normA.revealedHintIndexes,
    ...normB.revealedHintIndexes,
  ]);
  const revealedHintIndexes = Array.from(hintIdxSet)
    .filter((i) => Number.isInteger(i) && i >= 0 && i <= 2)
    .sort((x, y) => x - y);
  const hintTextsByIdx = new Map<number, string>();
  normA.revealedHintIndexes.forEach((idx, pos) => {
    if (normA.revealedHints[pos]) hintTextsByIdx.set(idx, normA.revealedHints[pos]);
  });
  normB.revealedHintIndexes.forEach((idx, pos) => {
    if (normB.revealedHints[pos]) hintTextsByIdx.set(idx, normB.revealedHints[pos]);
  });
  const revealedHints = revealedHintIndexes.map((idx) => hintTextsByIdx.get(idx) ?? '');

  const baseNewerDraft =
    (normB.draft?.updatedAt || '') > (normA.draft?.updatedAt || '')
      ? normB.draft
      : normA.draft;
  const mergedOptionOrderByField: Record<string, string[]> = {
    ...(normB.draft?.optionOrderByField ?? {}),
    ...(normA.draft?.optionOrderByField ?? {}),
  };
  const newerDraft: AcademyDraftState = {
    ...baseNewerDraft,
    ...(Object.keys(mergedOptionOrderByField).length > 0
      ? { optionOrderByField: mergedOptionOrderByField }
      : {}),
  };

  const firstCompletedAt =
    normA.firstCompletedAt && normB.firstCompletedAt
      ? normA.firstCompletedAt <= normB.firstCompletedAt
        ? normA.firstCompletedAt
        : normB.firstCompletedAt
      : normA.firstCompletedAt || normB.firstCompletedAt || null;

  const merged: AcademyChallengeProgress = {
    challengeId: normA.challengeId,
    topicSlug: normA.topicSlug,
    status,
    completed,
    solutionViewed: normA.solutionViewed || normB.solutionViewed,
    favorite: normA.updatedAt >= normB.updatedAt ? normA.favorite : normB.favorite,
    attemptsCount: Math.max(normA.attemptsCount, normB.attemptsCount),
    bestScorePercent: Math.max(normA.bestScorePercent, normB.bestScorePercent),
    firstAttempt: mergeAttemptPair(normA.firstAttempt, normB.firstAttempt, 'first'),
    bestAttempt: mergeAttemptPair(normA.bestAttempt, normB.bestAttempt, 'best'),
    latestAttempt: mergeAttemptPair(normA.latestAttempt, normB.latestAttempt, 'latest'),
    revealedHintIndexes,
    revealedHints,
    draft: newerDraft,
    lastPlayedAt:
      normA.lastPlayedAt >= normB.lastPlayedAt ? normA.lastPlayedAt : normB.lastPlayedAt,
    firstCompletedAt,
    updatedAt: normA.updatedAt >= normB.updatedAt ? normA.updatedAt : normB.updatedAt,
  };

  const resolvedUid = normA.uid ?? normB.uid;
  if (resolvedUid) {
    merged.uid = resolvedUid;
  }

  return merged;
}

export function applyAcademySubmissionResult(
  existing: AcademyChallengeProgress | undefined,
  challengeId: string,
  topicSlug: AcademyTopicSlug,
  answers: Record<string, string | string[]>,
  result: AcademySubmitResponse,
  options?: { practiceMode?: boolean; optionOrderByField?: Record<string, string[]> }
): AcademyChallengeProgress {
  const base =
    (existing
      ? normalizeAcademyChallengeProgress(existing, challengeId, topicSlug)
      : null) ?? createEmptyAcademyProgress(challengeId, topicSlug);
  const now = result.evaluatedAt || new Date().toISOString();
  const practiceMode = Boolean(options?.practiceMode && base.completed);

  const snapshot: AcademyAttemptSnapshot = {
    attemptNumber: 0,
    scorePercent: result.scorePercent,
    passed: result.correct,
    submittedAt: now,
    answers: { ...answers },
    practiceMode,
  };

  const bestAttempt = mergeAttemptPair(base.bestAttempt, snapshot, 'best');
  const bestScorePercent = Math.max(base.bestScorePercent, result.scorePercent);

  const completed = base.completed || result.correct;
  const status: AcademyChallengeStatus = completed ? 'completed' : 'in_progress';
  const firstCompletedAt = base.firstCompletedAt ?? (completed ? now : null);
  const resolvedOptionOrder =
    options?.optionOrderByField && Object.keys(options.optionOrderByField).length > 0
      ? options.optionOrderByField
      : base.draft.optionOrderByField;

  return {
    ...base,
    status,
    completed,
    attemptsCount: base.attemptsCount,
    bestScorePercent,
    firstAttempt: base.firstAttempt,
    bestAttempt,
    latestAttempt: snapshot,
    draft: {
      ...base.draft,
      answers: { ...answers },
      updatedAt: now,
      ...(practiceMode && !result.correct ? { practiceMode: true } : { practiceMode: false }),
      ...(resolvedOptionOrder && Object.keys(resolvedOptionOrder).length > 0
        ? { optionOrderByField: resolvedOptionOrder }
        : {}),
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
  const base =
    (existing
      ? normalizeAcademyChallengeProgress(existing, challengeId, topicSlug)
      : null) ?? createEmptyAcademyProgress(challengeId, topicSlug);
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
  const base =
    (existing
      ? normalizeAcademyChallengeProgress(existing, challengeId, topicSlug)
      : null) ?? createEmptyAcademyProgress(challengeId, topicSlug);
  const now = new Date().toISOString();

  return {
    ...base,
    status: 'completed',
    completed: true,
    solutionViewed: true,
    draft: {
      ...base.draft,
      practiceMode: false,
      updatedAt: now,
    },
    lastPlayedAt: now,
    firstCompletedAt: base.firstCompletedAt ?? now,
    updatedAt: now,
  };
}
