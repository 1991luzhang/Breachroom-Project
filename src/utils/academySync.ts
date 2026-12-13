import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
} from 'firebase/firestore';
import {
  ACADEMY_TOPIC_BY_SLUG,
  type AcademyAttemptSnapshot,
  type AcademyChallengeProgress,
  type AcademyCompletionType,
  type AcademyDraftState,
  type AcademyTopicSlug,
} from '../../shared/academy';
import { mergeAcademyProgress } from './academyStorage';
import {
  auth,
  db,
  isFirestorePermissionError,
  OperationType,
} from './firebase';
import { toFirestoreSyncError } from './firestoreSync';

const VALID_ACADEMY_ID_REGEX = /^[a-z0-9-]{2,64}$/;

function isActiveAuthenticatedUser(user: User | null | undefined): user is User {
  return Boolean(
    user &&
      user.emailVerified &&
      auth.currentUser &&
      auth.currentUser.uid === user.uid
  );
}

function isSignedOutPermissionError(err: unknown, user: User): boolean {
  if (auth.currentUser && auth.currentUser.uid === user.uid) return false;
  return isFirestorePermissionError(err);
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val) {
    return val;
  }
  return new Date().toISOString();
}

function sanitizeAnswersMap(raw: unknown): Record<string, string | string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string | string[]> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) {
    if (!key || key.length > 64) continue;
    if (Array.isArray(val)) {
      out[key] = val
        .filter((s): s is string => typeof s === 'string')
        .slice(0, 20)
        .map((s) => s.slice(0, 300));
    } else if (typeof val === 'string') {
      out[key] = val.slice(0, 2000);
    }
  }
  return out;
}

function sanitizeAttemptSnapshot(raw: unknown): AcademyAttemptSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const attemptNumber = Number(r.attemptNumber);
  const scorePercent = Number(r.scorePercent);
  if (!Number.isFinite(attemptNumber) || !Number.isFinite(scorePercent)) return null;
  return {
    attemptNumber: Math.max(1, Math.min(5000, Math.round(attemptNumber))),
    scorePercent: Math.max(0, Math.min(100, Math.round(scorePercent))),
    passed: Boolean(r.passed),
    submittedAt:
      typeof r.submittedAt === 'string' && r.submittedAt
        ? r.submittedAt.slice(0, 64)
        : new Date().toISOString(),
    answers: sanitizeAnswersMap(r.answers),
    practiceMode: Boolean(r.practiceMode),
  };
}

function sanitizeDraftState(raw: unknown): AcademyDraftState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      answers: {},
      notes: '',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      updatedAt: new Date().toISOString(),
    };
  }
  const d = raw as Record<string, unknown>;
  const markedLines: Record<string, number[]> = {};
  if (d.markedLines && typeof d.markedLines === 'object' && !Array.isArray(d.markedLines)) {
    for (const [artId, lines] of Object.entries(d.markedLines as Record<string, unknown>).slice(0, 12)) {
      if (Array.isArray(lines)) {
        markedLines[artId.slice(0, 32)] = lines
          .filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1)
          .slice(0, 50);
      }
    }
  }
  return {
    answers: sanitizeAnswersMap(d.answers),
    notes: typeof d.notes === 'string' ? d.notes.slice(0, 6000) : '',
    bookmarkedEvidenceIds: Array.isArray(d.bookmarkedEvidenceIds)
      ? d.bookmarkedEvidenceIds
          .filter((id): id is string => typeof id === 'string')
          .slice(0, 12)
          .map((id) => id.slice(0, 32))
      : [],
    markedLines,
    updatedAt:
      typeof d.updatedAt === 'string' && d.updatedAt
        ? d.updatedAt.slice(0, 64)
        : new Date().toISOString(),
  };
}

function docToAcademyProgress(
  raw: Record<string, unknown>,
  docId: string
): AcademyChallengeProgress | null {
  const challengeId = typeof raw.challengeId === 'string' ? raw.challengeId : docId;
  if (!VALID_ACADEMY_ID_REGEX.test(challengeId)) return null;
  const topicSlug = raw.topicSlug as AcademyTopicSlug;
  if (!ACADEMY_TOPIC_BY_SLUG[topicSlug]) return null;

  const status =
    raw.status === 'completed'
      ? 'completed'
      : raw.status === 'in_progress'
        ? 'in_progress'
        : 'not_started';
  const completionType: AcademyCompletionType =
    raw.completionType === 'independent'
      ? 'independent'
      : raw.completionType === 'solution_assisted'
        ? 'solution_assisted'
        : 'none';
  const revealedHintIndexes = Array.isArray(raw.revealedHintIndexes)
    ? raw.revealedHintIndexes
        .filter((i): i is number => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i <= 2)
        .slice(0, 3)
    : [];
  const revealedHints = Array.isArray(raw.revealedHints)
    ? raw.revealedHints
        .filter((h): h is string => typeof h === 'string')
        .slice(0, 3)
    : [];

  return {
    uid: typeof raw.uid === 'string' ? raw.uid : undefined,
    challengeId,
    topicSlug,
    status,
    completed: Boolean(raw.completed),
    completionType,
    solutionViewed: Boolean(raw.solutionViewed),
    favorite: Boolean(raw.favorite),
    attemptsCount: Math.max(0, Math.min(5000, Number(raw.attemptsCount ?? 0))),
    bestScorePercent: Math.max(0, Math.min(100, Number(raw.bestScorePercent ?? 0))),
    firstAttempt: sanitizeAttemptSnapshot(raw.firstAttempt),
    bestAttempt: sanitizeAttemptSnapshot(raw.bestAttempt),
    latestAttempt: sanitizeAttemptSnapshot(raw.latestAttempt),
    revealedHintIndexes,
    revealedHints,
    draft: sanitizeDraftState(raw.draft),
    lastPlayedAt: toIsoString(raw.lastPlayedAt),
    firstCompletedAt:
      typeof raw.firstCompletedAt === 'string' && raw.firstCompletedAt
        ? raw.firstCompletedAt
        : null,
    updatedAt: toIsoString(raw.updatedAt),
  };
}

/**
 * Merges a local progress candidate against the authoritative remote Firestore document
 * while strictly honoring Firestore immutability and monotonic security rules so concurrent
 * multi-device updates never overwrite completed records, best scores, or first-attempt history.
 */
export function mergeAcademyProgressAuthoritatively(
  remote: AcademyChallengeProgress | null,
  local: AcademyChallengeProgress,
  uid: string
): AcademyChallengeProgress {
  const merged = remote ? mergeAcademyProgress(remote, local) : { ...local };
  const safeCompletionType: AcademyCompletionType =
    remote?.completionType === 'independent' || merged.completionType === 'independent'
      ? 'independent'
      : remote?.completionType === 'solution_assisted' || merged.completionType === 'solution_assisted'
        ? 'solution_assisted'
        : 'none';
  const safeCompleted = Boolean(remote?.completed || merged.completed || safeCompletionType !== 'none');
  const safeStatus = safeCompleted
    ? 'completed'
    : merged.status === 'in_progress' || remote?.status === 'in_progress'
      ? 'in_progress'
      : 'not_started';

  // Firestore rules lock `firstAttempt` and `firstCompletedAt` once written on the server.
  const safeFirstAttempt = remote?.firstAttempt
    ? sanitizeAttemptSnapshot(remote.firstAttempt)
    : sanitizeAttemptSnapshot(merged.firstAttempt);
  const safeFirstCompletedAt = remote?.firstCompletedAt
    ? remote.firstCompletedAt.slice(0, 64)
    : merged.firstCompletedAt
      ? merged.firstCompletedAt.slice(0, 64)
      : safeCompleted
        ? new Date().toISOString()
        : null;

  const revealedHintIndexes = merged.revealedHintIndexes
    .filter((i) => Number.isInteger(i) && i >= 0 && i <= 2)
    .slice(0, 3);
  const revealedHints = merged.revealedHints
    .filter((h): h is string => typeof h === 'string')
    .slice(0, 3)
    .map((h) => h.slice(0, 1000));

  return {
    uid,
    challengeId: remote?.challengeId ?? local.challengeId,
    topicSlug: remote?.topicSlug ?? local.topicSlug,
    status: safeStatus,
    completed: safeCompleted,
    completionType: safeCompletionType,
    solutionViewed: Boolean(remote?.solutionViewed || merged.solutionViewed),
    favorite: Boolean(merged.favorite),
    attemptsCount: Math.max(
      remote?.attemptsCount ?? 0,
      Math.max(0, Math.min(5000, Math.round(merged.attemptsCount)))
    ),
    bestScorePercent: Math.max(
      remote?.bestScorePercent ?? 0,
      Math.max(0, Math.min(100, Math.round(merged.bestScorePercent)))
    ),
    firstAttempt: safeFirstAttempt,
    bestAttempt: sanitizeAttemptSnapshot(merged.bestAttempt),
    latestAttempt: sanitizeAttemptSnapshot(merged.latestAttempt),
    revealedHintIndexes,
    revealedHints,
    draft: sanitizeDraftState(merged.draft),
    lastPlayedAt: (merged.lastPlayedAt || new Date().toISOString()).slice(0, 64),
    firstCompletedAt: safeFirstCompletedAt,
    updatedAt: (merged.updatedAt || new Date().toISOString()).slice(0, 64),
  };
}

export async function loadAllAcademyProgressFromFirestore(
  user: User
): Promise<Record<string, AcademyChallengeProgress> | null> {
  if (!isActiveAuthenticatedUser(user)) return null;
  const colPath = `users/${user.uid}/academyProgress`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'academyProgress'),
      where('uid', '==', user.uid),
      limit(120)
    );
    const snap = await getDocs(q);
    if (!isActiveAuthenticatedUser(user)) return null;
    const map: Record<string, AcademyChallengeProgress> = {};
    for (const d of snap.docs) {
      const parsed = docToAcademyProgress(d.data() as Record<string, unknown>, d.id);
      if (parsed) {
        map[parsed.challengeId] = parsed;
      }
    }
    return map;
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return null;
    throw toFirestoreSyncError(err, OperationType.LIST, colPath);
  }
}

/**
 * Atomically reads, merges, and persists Academy challenge progress inside a Firestore
 * transaction so concurrent sessions across multiple devices can never clobber completed
 * status, independent completions, best scores, or immutable first-attempt records.
 * Returns the authoritative merged progress record persisted to Firestore.
 */
export async function saveAcademyProgressToFirestore(
  user: User,
  progress: AcademyChallengeProgress,
  existingRemoteHint?: AcademyChallengeProgress | null
): Promise<AcademyChallengeProgress | null> {
  if (!isActiveAuthenticatedUser(user)) return null;
  if (!VALID_ACADEMY_ID_REGEX.test(progress.challengeId)) return null;
  const docPath = `users/${user.uid}/academyProgress/${progress.challengeId}`;
  const docRef = doc(db, 'users', user.uid, 'academyProgress', progress.challengeId);

  try {
    const authoritative = await runTransaction(db, async (tx) => {
      const snap = await tx.get(docRef);
      const liveRemote = snap.exists()
        ? docToAcademyProgress(snap.data() as Record<string, unknown>, progress.challengeId)
        : null;
      const effectiveRemote = liveRemote ?? existingRemoteHint ?? null;
      const merged = mergeAcademyProgressAuthoritatively(effectiveRemote, progress, user.uid);

      const baseFields = {
        status: merged.status,
        completed: merged.completed,
        completionType: merged.completionType,
        solutionViewed: merged.solutionViewed,
        favorite: merged.favorite,
        attemptsCount: merged.attemptsCount,
        bestScorePercent: merged.bestScorePercent,
        firstAttempt: merged.firstAttempt,
        bestAttempt: merged.bestAttempt,
        latestAttempt: merged.latestAttempt,
        revealedHintIndexes: merged.revealedHintIndexes,
        revealedHints: merged.revealedHints,
        draft: merged.draft,
        lastPlayedAt: merged.lastPlayedAt,
        firstCompletedAt: merged.firstCompletedAt,
      };

      if (!snap.exists()) {
        tx.set(docRef, {
          uid: user.uid,
          challengeId: merged.challengeId,
          topicSlug: merged.topicSlug,
          ...baseFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(docRef, {
          ...baseFields,
          updatedAt: serverTimestamp(),
        });
      }

      return merged;
    });

    return authoritative;
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return null;
    throw toFirestoreSyncError(err, OperationType.WRITE, docPath);
  }
}
