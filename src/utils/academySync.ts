import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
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
    submittedAt: typeof r.submittedAt === 'string' && r.submittedAt ? r.submittedAt.slice(0, 64) : new Date().toISOString(),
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

export async function saveAcademyProgressToFirestore(
  user: User,
  progress: AcademyChallengeProgress,
  existingRemote?: AcademyChallengeProgress | null
): Promise<void> {
  if (!isActiveAuthenticatedUser(user)) return;
  if (!VALID_ACADEMY_ID_REGEX.test(progress.challengeId)) return;
  const docPath = `users/${user.uid}/academyProgress/${progress.challengeId}`;
  const docRef = doc(db, 'users', user.uid, 'academyProgress', progress.challengeId);

  const safeDraft = sanitizeDraftState(progress.draft);
  const safeFirst = existingRemote?.firstAttempt
    ? sanitizeAttemptSnapshot(existingRemote.firstAttempt)
    : sanitizeAttemptSnapshot(progress.firstAttempt);
  const safeBestScore = Math.max(
    existingRemote?.bestScorePercent ?? 0,
    Math.min(100, Math.round(progress.bestScorePercent))
  );
  const safeCompletionType: AcademyCompletionType =
    existingRemote?.completionType === 'independent' || progress.completionType === 'independent'
      ? 'independent'
      : existingRemote?.completionType === 'solution_assisted' ||
          progress.completionType === 'solution_assisted'
        ? 'solution_assisted'
        : 'none';

  const revealedIndexes = progress.revealedHintIndexes
    .filter((i) => Number.isInteger(i) && i >= 0 && i <= 2)
    .slice(0, 3);
  const revealedHints = progress.revealedHints
    .filter((h): h is string => typeof h === 'string')
    .slice(0, 3)
    .map((h) => h.slice(0, 1000));

  const baseFields = {
    status: progress.status,
    completed: Boolean(progress.completed),
    completionType: safeCompletionType,
    solutionViewed: Boolean(progress.solutionViewed),
    favorite: Boolean(progress.favorite),
    attemptsCount: Math.max(0, Math.min(5000, Math.round(progress.attemptsCount))),
    bestScorePercent: safeBestScore,
    firstAttempt: safeFirst,
    bestAttempt: sanitizeAttemptSnapshot(progress.bestAttempt),
    latestAttempt: sanitizeAttemptSnapshot(progress.latestAttempt),
    revealedHintIndexes: revealedIndexes,
    revealedHints,
    draft: safeDraft,
    lastPlayedAt: (progress.lastPlayedAt || new Date().toISOString()).slice(0, 64),
    firstCompletedAt: progress.firstCompletedAt
      ? progress.firstCompletedAt.slice(0, 64)
      : null,
  };

  try {
    if (!existingRemote) {
      await setDoc(docRef, {
        uid: user.uid,
        challengeId: progress.challengeId,
        topicSlug: progress.topicSlug,
        ...baseFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        ...baseFields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return;
    // Fallback if document existed remotely without local cache knowledge
    if (!existingRemote && err instanceof Error && /permission|already|exist/i.test(err.message)) {
      try {
        await updateDoc(docRef, {
          ...baseFields,
          updatedAt: serverTimestamp(),
        });
        return;
      } catch (retryErr) {
        if (isSignedOutPermissionError(retryErr, user)) return;
        throw toFirestoreSyncError(retryErr, OperationType.WRITE, docPath);
      }
    }
    throw toFirestoreSyncError(err, OperationType.WRITE, docPath);
  }
}
