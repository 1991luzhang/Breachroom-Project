import type { User } from 'firebase/auth';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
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
  type AcademyChallengeStatus,
  type AcademyDraftState,
  type AcademyTopicSlug,
} from '../../shared/academy';
import {
  hasMeaningfulDraftContent,
  isLegacyAcademyCompletedRecord,
  mergeAcademyProgress,
} from './academyStorage';
import {
  auth,
  db,
  isFirestorePermissionError,
  OperationType,
} from './firebase';
import {
  readTokenEmailVerifiedClaim,
  runWithFreshAuthTokenRetry,
  toFirestoreSyncError,
} from './firestoreSync';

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
  const optionOrderByField: Record<string, string[]> = {};
  if (
    d.optionOrderByField &&
    typeof d.optionOrderByField === 'object' &&
    !Array.isArray(d.optionOrderByField)
  ) {
    for (const [fieldId, ids] of Object.entries(d.optionOrderByField as Record<string, unknown>).slice(0, 20)) {
      if (!fieldId || fieldId.length > 64 || !Array.isArray(ids)) continue;
      const cleanIds = Array.from(
        new Set(
          ids
            .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            .slice(0, 12)
            .map((id) => id.trim().slice(0, 64))
        )
      );
      if (cleanIds.length > 0) {
        optionOrderByField[fieldId] = cleanIds;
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
    ...(d.practiceMode === true ? { practiceMode: true } : {}),
    ...(Object.keys(optionOrderByField).length > 0 ? { optionOrderByField } : {}),
  };
}

/**
 * Parses and migrates a Firestore `/users/{userId}/academyProgress/{challengeId}` document,
 * seamlessly converting legacy `independent` and `solution_assisted` records into `Completed`
 * without losing historical score, attempt, hint, favorite, or draft data.
 */
export function docToAcademyProgress(
  raw: Record<string, unknown>,
  docId: string
): AcademyChallengeProgress | null {
  const challengeId = typeof raw.challengeId === 'string' ? raw.challengeId : docId;
  if (!VALID_ACADEMY_ID_REGEX.test(challengeId)) return null;
  const topicSlug = raw.topicSlug as AcademyTopicSlug;
  if (!ACADEMY_TOPIC_BY_SLUG[topicSlug]) return null;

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

  const attemptsCount = Math.max(0, Math.min(5000, Number(raw.attemptsCount ?? 0)));
  const draft = sanitizeDraftState(raw.draft);
  const firstAttempt = sanitizeAttemptSnapshot(raw.firstAttempt);
  const bestAttempt = sanitizeAttemptSnapshot(raw.bestAttempt);
  const latestAttempt = sanitizeAttemptSnapshot(raw.latestAttempt);

  const completed = isLegacyAcademyCompletedRecord(raw);
  const status: AcademyChallengeStatus = completed
    ? 'completed'
    : raw.status === 'in_progress' ||
        Number(raw.bestScorePercent ?? 0) > 0 ||
        Boolean(latestAttempt) ||
        attemptsCount > 0 ||
        revealedHintIndexes.length > 0 ||
        hasMeaningfulDraftContent(draft)
      ? 'in_progress'
      : 'not_started';

  const updatedAt = toIsoString(raw.updatedAt);
  const lastPlayedAt = toIsoString(raw.lastPlayedAt);
  const firstCompletedAt =
    typeof raw.firstCompletedAt === 'string' && raw.firstCompletedAt
      ? raw.firstCompletedAt
      : completed
        ? updatedAt
        : null;

  const parsed: AcademyChallengeProgress = {
    challengeId,
    topicSlug,
    status,
    completed,
    solutionViewed: Boolean(raw.solutionViewed),
    favorite: Boolean(raw.favorite),
    attemptsCount,
    bestScorePercent: Math.max(
      0,
      Math.min(100, Number(raw.bestScorePercent ?? 0)),
      bestAttempt?.scorePercent ?? 0,
      firstAttempt?.scorePercent ?? 0,
      latestAttempt?.scorePercent ?? 0
    ),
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

  if (typeof raw.uid === 'string' && raw.uid) {
    parsed.uid = raw.uid;
  }

  return parsed;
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
  const merged = remote ? mergeAcademyProgress(remote, local) : mergeAcademyProgress(local, local);
  const remoteCompleted = remote
    ? isLegacyAcademyCompletedRecord(remote as unknown as Record<string, unknown>)
    : false;
  const safeCompleted = Boolean(remoteCompleted || merged.completed);
  const safeStatus: AcademyChallengeStatus = safeCompleted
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
    const snap = await runWithFreshAuthTokenRetry(user, () => getDocs(q));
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
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.LIST, colPath, { tokenEmailVerifiedClaim });
  }
}

/**
 * Atomically reads, merges, and persists Academy challenge progress inside a Firestore
 * transaction so concurrent sessions across multiple devices can never clobber completed
 * status, best scores, or immutable first-attempt records, while migrating legacy records.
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
    const authoritative = await runWithFreshAuthTokenRetry(user, () =>
      runTransaction(db, async (tx) => {
        const snap = await tx.get(docRef);
        const snapData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
        const liveRemote = snapData
          ? docToAcademyProgress(snapData, progress.challengeId)
          : null;
        const effectiveRemote = liveRemote ?? existingRemoteHint ?? null;
        const merged = mergeAcademyProgressAuthoritatively(effectiveRemote, progress, user.uid);

        // Preserve existing remote immutable fields verbatim so legacy records with older key shapes
        // never fail Firestore immutability equality checks on update.
        const persistedFirstAttempt =
          snapData && snapData.firstAttempt && typeof snapData.firstAttempt === 'object'
            ? snapData.firstAttempt
            : merged.firstAttempt;
        const persistedFirstCompletedAt =
          snapData && typeof snapData.firstCompletedAt === 'string' && snapData.firstCompletedAt
            ? snapData.firstCompletedAt
            : merged.firstCompletedAt;

        const baseFields = {
          status: merged.status,
          completed: merged.completed,
          solutionViewed: merged.solutionViewed,
          favorite: merged.favorite,
          attemptsCount: merged.attemptsCount,
          bestScorePercent: merged.bestScorePercent,
          firstAttempt: persistedFirstAttempt,
          bestAttempt: merged.bestAttempt,
          latestAttempt: merged.latestAttempt,
          revealedHintIndexes: merged.revealedHintIndexes,
          revealedHints: merged.revealedHints,
          draft: merged.draft,
          lastPlayedAt: merged.lastPlayedAt,
          firstCompletedAt: persistedFirstCompletedAt,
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
            ...(snapData && 'completionType' in snapData ? { completionType: deleteField() } : {}),
            updatedAt: serverTimestamp(),
          });
        }

        return merged;
      })
    );

    if (authoritative && isActiveAuthenticatedUser(user)) {
      await syncAcademyActivityMetadataToFirestore(user, authoritative).catch((metaErr) => {
        if (!isSignedOutPermissionError(metaErr, user)) {
          console.warn('Academy metadata summary sync skipped:', metaErr);
        }
      });
    }

    return authoritative;
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return null;
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.WRITE, docPath, { tokenEmailVerifiedClaim });
  }
}

export const ACADEMY_ACTIVITY_ALLOWED_KEYS = [
  'uid',
  'challengeId',
  'topicSlug',
  'status',
  'completed',
  'solutionViewed',
  'attemptsCount',
  'bestScorePercent',
  'lastPlayedAt',
  'createdAt',
  'updatedAt',
] as const;

export interface AcademyActivityMetadataFields {
  uid: string;
  challengeId: string;
  topicSlug: AcademyTopicSlug;
  status: AcademyChallengeStatus;
  completed: boolean;
  solutionViewed: boolean;
  attemptsCount: number;
  bestScorePercent: number;
  lastPlayedAt: string;
}

/**
 * Builds a strictly sanitized, metadata-only Training Academy summary record containing
 * zero private investigation notes, drafts, hint selections, or submitted answers.
 */
export function buildAcademyActivityMetadataFields(
  uid: string,
  progress: AcademyChallengeProgress
): AcademyActivityMetadataFields | null {
  if (!uid || uid.length < 4 || uid.length > 128) return null;
  if (!VALID_ACADEMY_ID_REGEX.test(progress.challengeId)) return null;
  if (!ACADEMY_TOPIC_BY_SLUG[progress.topicSlug]) return null;

  const completed = Boolean(progress.completed || progress.status === 'completed');
  const status: AcademyChallengeStatus = completed
    ? 'completed'
    : progress.status === 'in_progress'
      ? 'in_progress'
      : 'not_started';

  return {
    uid,
    challengeId: progress.challengeId,
    topicSlug: progress.topicSlug,
    status,
    completed,
    solutionViewed: Boolean(progress.solutionViewed),
    attemptsCount: Math.max(0, Math.min(5000, Math.round(Number(progress.attemptsCount ?? 0)))),
    bestScorePercent: Math.max(
      0,
      Math.min(100, Math.round(Number(progress.bestScorePercent ?? 0)))
    ),
    lastPlayedAt: (progress.lastPlayedAt || new Date().toISOString()).slice(0, 64),
  };
}

export async function syncAcademyActivityMetadataToFirestore(
  user: User,
  progress: AcademyChallengeProgress
): Promise<void> {
  if (!isActiveAuthenticatedUser(user)) return;
  const fields = buildAcademyActivityMetadataFields(user.uid, progress);
  if (!fields) return;

  const metaRef = doc(db, 'users', user.uid, 'academyActivity', fields.challengeId);
  const metaSnap = await getDoc(metaRef);
  if (!metaSnap || typeof metaSnap.exists !== 'function') return;

  if (!metaSnap.exists()) {
    await setDoc(metaRef, {
      uid: fields.uid,
      challengeId: fields.challengeId,
      topicSlug: fields.topicSlug,
      status: fields.status,
      completed: fields.completed,
      solutionViewed: fields.solutionViewed,
      attemptsCount: fields.attemptsCount,
      bestScorePercent: fields.bestScorePercent,
      lastPlayedAt: fields.lastPlayedAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return;
  }

  const prev = (metaSnap.data() ?? {}) as Record<string, unknown>;
  const prevCompleted = Boolean(prev.completed || prev.status === 'completed');
  const nextCompleted = Boolean(prevCompleted || fields.completed);
  const nextStatus: AcademyChallengeStatus = nextCompleted
    ? 'completed'
    : fields.status === 'in_progress' || prev.status === 'in_progress'
      ? 'in_progress'
      : 'not_started';
  const nextSolutionViewed = Boolean(prev.solutionViewed || fields.solutionViewed);
  const prevAttempts = Math.max(0, Math.min(5000, Math.round(Number(prev.attemptsCount ?? 0))));
  const nextAttempts = Math.max(prevAttempts, fields.attemptsCount);
  const prevBestPct = Math.max(0, Math.min(100, Math.round(Number(prev.bestScorePercent ?? 0))));
  const nextBestPct = Math.max(prevBestPct, fields.bestScorePercent);
  const prevLastPlayed = typeof prev.lastPlayedAt === 'string' ? prev.lastPlayedAt : '';
  const nextLastPlayed =
    prevLastPlayed && prevLastPlayed > fields.lastPlayedAt ? prevLastPlayed : fields.lastPlayedAt;

  const unchanged =
    prev.status === nextStatus &&
    prev.completed === nextCompleted &&
    prev.solutionViewed === nextSolutionViewed &&
    prev.attemptsCount === nextAttempts &&
    prev.bestScorePercent === nextBestPct &&
    prev.lastPlayedAt === nextLastPlayed;
  if (unchanged) return;

  await updateDoc(metaRef, {
    status: nextStatus,
    completed: nextCompleted,
    solutionViewed: nextSolutionViewed,
    attemptsCount: nextAttempts,
    bestScorePercent: nextBestPct,
    lastPlayedAt: nextLastPlayed,
    updatedAt: serverTimestamp(),
  });
}
