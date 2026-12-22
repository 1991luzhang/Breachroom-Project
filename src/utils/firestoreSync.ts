import { reload, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  hasExplicitLegacyDynamicMarker,
  isValidSelectionBasedChallengeRecord,
} from '../../shared/dynamicSelection';
import type {
  ClientRehydrationSnapshot,
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicSolutionBreakdown,
  ReviewChallengeResponse,
  ResumeChallengeResponse,
  RoomCompletionRecord,
  SavedChallengeAttemptRecord,
  SavedChallengeLibraryQuery,
  SavedChallengeLibraryResponse,
  SavedChallengeSummary,
  SavedInvestigationDraft,
  TutorChallengeType,
  TutorConversationMode,
  TutorMessageRecord,
  TutorThreadSummary,
} from '../types/game';
import {
  auth,
  db,
  getFirebaseRuntimeIdentity,
  handleFirestoreError,
  isFirestoreOfflineError,
  isFirestorePermissionError,
  OperationType,
} from './firebase';
import { isUidStorageWriteAllowed } from './accountSessionCleanup';
import {
  buildScenarioSignature,
  MAX_ENCOUNTER_HISTORY_ENTRIES,
  mergeEncounterSignatures,
  sanitizeEncounterSignature,
  type EncounterScenarioSignature,
  type FingerprintEvidenceLike,
} from '../../shared/scenarioFingerprint';

const CALLSIGN_REGEX = /^[a-zA-Z0-9 _.-]{2,24}$/;
export const MAX_SAFE_FIRESTORE_DOC_BYTES = 850_000;
export const MAX_DELETED_TOMBSTONE_IDS = 250;

export class FirestoreSyncError extends Error {
  public readonly code: string;
  public readonly operationType: OperationType;
  public readonly path: string | null;
  public readonly retryable: boolean;

  constructor(
    message: string,
    options: {
      code?: string;
      operationType: OperationType;
      path?: string | null;
      retryable?: boolean;
    }
  ) {
    super(message);
    this.name = 'FirestoreSyncError';
    this.code = options.code ?? 'unknown';
    this.operationType = options.operationType;
    this.path = options.path ?? null;
    this.retryable = options.retryable ?? true;
  }
}

export type FirestoreWriteStatus =
  | 'written'
  | 'metadata_only'
  | 'no_op'
  | 'stale_conflict'
  | 'not_found'
  | 'deleted'
  | 'auth_changed'
  | 'skipped_invalid';

export interface FirestoreWriteResult {
  ok: boolean;
  status: FirestoreWriteStatus;
  draftRevision?: number;
  draftPersisted?: boolean;
  metadataPersisted?: boolean;
  existingDraft?: SavedInvestigationDraft | null;
  updatedAt?: string;
  message?: string;
}

function getFirestoreDraftRevision(draft: SavedInvestigationDraft | Record<string, unknown> | null | undefined): number {
  if (!draft || typeof draft !== 'object') return 0;
  const rev = (draft as { revision?: unknown }).revision;
  return typeof rev === 'number' && Number.isInteger(rev) && rev >= 0 ? rev : 0;
}

export function extractFirestoreErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return 'unknown';
  if ('code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  return 'unknown';
}

function describeFirestoreResourcePath(path: string | null): string {
  if (!path) return 'cloud data';
  if (path.includes('/savedChallenges')) return 'Challenge Library';
  if (path.includes('/private/encounterHistory')) return 'encounter history';
  if (path.includes('/private/deletedChallenges')) return 'deletion ledger';
  if (path.includes('/private/info')) return 'account profile';
  if (path.includes('/academyProgress')) return 'Training Academy progress';
  if (path.includes('/tutorThreads')) return 'AI Assistant history';
  if (path.includes('/progress/campaign') || path.includes('/rooms')) return 'Campaign progress';
  return 'cloud data';
}

function describeFirestoreOperation(operationType: OperationType): string {
  switch (operationType) {
    case OperationType.GET:
    case OperationType.LIST:
      return 'loading';
    case OperationType.CREATE:
    case OperationType.WRITE:
      return 'saving';
    case OperationType.UPDATE:
      return 'updating';
    case OperationType.DELETE:
      return 'removing';
    default:
      return 'syncing';
  }
}

export interface FirestoreSyncErrorDiagnostics {
  tokenEmailVerifiedClaim?: boolean | null;
  detailTag?: string | null;
}

export function toFirestoreSyncError(
  err: unknown,
  operationType: OperationType,
  path: string | null,
  diagnostics?: FirestoreSyncErrorDiagnostics
): FirestoreSyncError {
  if (err instanceof FirestoreSyncError) return err;
  const code = extractFirestoreErrorCode(err);
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown Firestore error');
  const resourceLabel = describeFirestoreResourcePath(path);
  const opVerb = describeFirestoreOperation(operationType);
  let friendly = `Cloud sync failed while ${opVerb} ${resourceLabel}. Your local changes are preserved—click Retry Sync to try again.`;
  let retryable = true;

  if (code === 'permission-denied' || /missing or insufficient permissions/i.test(rawMessage)) {
    const activeUser = auth.currentUser;
    const runtime =
      typeof getFirebaseRuntimeIdentity === 'function' ? getFirebaseRuntimeIdentity() : null;
    console.error(
      'Firestore Sync Permission Denied:',
      JSON.stringify({
        operationType,
        path,
        code,
        authenticated: Boolean(activeUser),
        emailVerified: activeUser?.emailVerified ?? null,
        tokenEmailVerifiedClaim: diagnostics?.tokenEmailVerifiedClaim ?? null,
        detailTag: diagnostics?.detailTag ?? null,
        projectId: runtime?.projectId ?? null,
        firestoreDatabaseId: runtime?.firestoreDatabaseId ?? null,
        error: rawMessage,
      })
    );

    if (!activeUser) {
      friendly = `Your sign-in session expired while ${opVerb} ${resourceLabel}. Sign in again and click Retry Sync.`;
    } else if (activeUser.emailVerified === false) {
      friendly = `Email verification is required before ${opVerb} ${resourceLabel}. Verify your email, then click Retry Sync.`;
    } else if (diagnostics?.tokenEmailVerifiedClaim === false) {
      friendly = `Your verified email token has not refreshed yet while ${opVerb} ${resourceLabel}. Click Retry Sync, or sign out and sign back in to refresh your session.`;
    } else {
      const opTag = diagnostics?.detailTag ? `${operationType}:${diagnostics.detailTag}` : operationType;
      friendly = `Cloud sync permission was denied while ${opVerb} ${resourceLabel} (${opTag}). Your local data is preserved—click Retry Sync to reconcile, or refresh the app if an update was just deployed.`;
    }
  } else if (isFirestoreOfflineError(err)) {
    friendly = `Unable to reach Cloud Firestore while ${opVerb} ${resourceLabel}. Check your network connection and click Retry Sync.`;
  } else if (code === 'resource-exhausted') {
    friendly = 'Cloud Firestore free-tier quota is temporarily saturated. Please retry shortly.';
  } else if (code === 'invalid-argument' || /exceeds the maximum allowed size/i.test(rawMessage)) {
    friendly = 'Challenge payload exceeded Cloud Firestore document limits and could not be written cleanly.';
    retryable = false;
  } else if (rawMessage) {
    friendly = `Cloud sync failed while ${opVerb} ${resourceLabel} (${code}): ${rawMessage}`;
  }

  return new FirestoreSyncError(friendly, {
    code,
    operationType,
    path,
    retryable,
  });
}

function isActiveAuthenticatedUser(user: User | null | undefined): user is User {
  return Boolean(
    user &&
      user.emailVerified &&
      auth.currentUser &&
      auth.currentUser.uid === user.uid &&
      isUidStorageWriteAllowed(user.uid)
  );
}

function isSignedOutPermissionError(err: unknown, user: User): boolean {
  if (auth.currentUser && auth.currentUser.uid === user.uid) return false;
  return isFirestorePermissionError(err);
}

export async function readTokenEmailVerifiedClaim(user: User | null | undefined): Promise<boolean | null> {
  const target =
    user && auth.currentUser && auth.currentUser.uid === user.uid
      ? auth.currentUser
      : user ?? auth.currentUser;
  if (!target || typeof target.getIdTokenResult !== 'function') return null;
  try {
    const res = await target.getIdTokenResult(false);
    if (typeof res?.claims?.email_verified === 'boolean') {
      return res.claims.email_verified;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Runs a Firestore operation and, if it fails with `permission-denied` while the user is
 * signed in and `emailVerified` is true, forces a single Firebase Auth reload + ID token
 * refresh and retries once so stale JWT claims (`email_verified: false`) self-heal.
 */
export async function runWithFreshAuthTokenRetry<T>(
  user: User,
  operation: () => Promise<T>
): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    if (!isFirestorePermissionError(err) || !isActiveAuthenticatedUser(user)) {
      throw err;
    }
    const activeUser = auth.currentUser;
    if (!activeUser || activeUser.uid !== user.uid || typeof activeUser.getIdToken !== 'function') {
      throw err;
    }
    try {
      if (typeof reload === 'function') {
        await reload(activeUser).catch(() => {});
      }
      await activeUser.getIdToken(true);
    } catch {
      throw err;
    }
    if (!isActiveAuthenticatedUser(user)) {
      throw err;
    }
    return await operation();
  }
}

export interface FirestoreUserProgressSnapshot {
  callsign: string;
  completedRooms: Record<number, RoomCompletionRecord>;
  unlockedAchievements: string[];
  readIntelIds: string[];
  muted?: boolean;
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

export async function loadUserProgressFromFirestore(
  user: User
): Promise<FirestoreUserProgressSnapshot | null> {
  if (!isActiveAuthenticatedUser(user)) return null;

  let callsign = '';
  let unlockedAchievements: string[] = [];
  let readIntelIds: string[] = [];
  let muted: boolean | undefined;
  const completedRooms: Record<number, RoomCompletionRecord> = {};

  const publicPath = `users/${user.uid}`;
  try {
    const publicSnap = await getDoc(doc(db, 'users', user.uid));
    if (publicSnap.exists()) {
      const data = publicSnap.data() as { callsign?: unknown };
      if (typeof data.callsign === 'string' && CALLSIGN_REGEX.test(data.callsign.trim())) {
        callsign = data.callsign.trim();
      }
    }
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return null;
    handleFirestoreError(err, OperationType.GET, publicPath);
  }

  if (!isActiveAuthenticatedUser(user)) return null;

  const campaignPath = `users/${user.uid}/progress/campaign`;
  try {
    const summarySnap = await getDoc(doc(db, 'users', user.uid, 'progress', 'campaign'));
    if (summarySnap.exists()) {
      const data = summarySnap.data() as {
        unlockedAchievements?: unknown;
        readIntelIds?: unknown;
        muted?: unknown;
      };
      if (Array.isArray(data.unlockedAchievements)) {
        unlockedAchievements = data.unlockedAchievements.filter(
          (id): id is string => typeof id === 'string'
        );
      }
      if (Array.isArray(data.readIntelIds)) {
        readIntelIds = data.readIntelIds.filter((id): id is string => typeof id === 'string');
      }
      if (typeof data.muted === 'boolean') {
        muted = data.muted;
      }
    }
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return null;
    handleFirestoreError(err, OperationType.GET, campaignPath);
  }

  if (!isActiveAuthenticatedUser(user)) return null;

  const roomsPath = `users/${user.uid}/rooms`;
  try {
    const roomsQuery = query(
      collection(db, 'users', user.uid, 'rooms'),
      where('uid', '==', user.uid),
      limit(20)
    );
    const roomsSnap = await getDocs(roomsQuery);
    for (const d of roomsSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      const roomId = Number(data.roomId ?? d.id);
      if (!Number.isInteger(roomId) || roomId < 1 || roomId > 10) continue;
      const rawOutcome = data.outcome === 'unsuccessful' ? 'unsuccessful' : 'solved';
      const rawScore = Number(data.bestScore ?? (rawOutcome === 'unsuccessful' ? 0 : 250));
      const outcome = rawOutcome === 'unsuccessful' || rawScore <= 0 ? 'unsuccessful' : 'solved';
      completedRooms[roomId] = {
        roomId,
        bestScore: outcome === 'unsuccessful' ? 0 : Math.max(250, rawScore),
        bestTimeSeconds: Math.max(0, Number(data.bestTimeSeconds ?? 120)),
        hintsUsed: Number(data.hintsUsed ?? 0),
        attempts: Number(data.attempts ?? 1),
        ...(typeof data.evaluatedAttempts === 'number'
          ? { evaluatedAttempts: Math.min(3, Math.max(0, Math.round(data.evaluatedAttempts))) }
          : {}),
        outcome,
        ...(typeof data.firstAttemptSuccess === 'boolean'
          ? { firstAttemptSuccess: outcome === 'solved' && data.firstAttemptSuccess }
          : {}),
        ...(typeof data.forfeited === 'boolean' ? { forfeited: data.forfeited } : {}),
        completedAt: toIsoString(data.completedAt),
        verified: false,
      };
    }
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return null;
    handleFirestoreError(err, OperationType.LIST, roomsPath);
  }

  return {
    callsign,
    completedRooms,
    unlockedAchievements,
    readIntelIds,
    muted,
  };
}

export async function syncUserProfileToFirestore(
  user: User,
  callsign?: string
): Promise<void> {
  if (!isActiveAuthenticatedUser(user)) return;

  const safeCallsign =
    callsign && CALLSIGN_REGEX.test(callsign.trim())
      ? callsign.trim()
      : (user.displayName || 'Operator').replace(/[^a-zA-Z0-9 _.-]/g, '').trim().slice(0, 24) || 'Operator';

  const publicRef = doc(db, 'users', user.uid);
  const publicPath = `users/${user.uid}`;
  try {
    const snap = await getDoc(publicRef);
    if (!snap.exists()) {
      await setDoc(publicRef, {
        uid: user.uid,
        callsign: safeCallsign,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (callsign && CALLSIGN_REGEX.test(callsign.trim())) {
      const existingCallsign = snap.data()?.callsign;
      if (existingCallsign !== safeCallsign) {
        await updateDoc(publicRef, {
          callsign: safeCallsign,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return;
    handleFirestoreError(err, OperationType.WRITE, publicPath);
  }

  if (!isActiveAuthenticatedUser(user)) return;

  const privateRef = doc(db, 'users', user.uid, 'private', 'info');
  const privatePath = `users/${user.uid}/private/info`;
  try {
    const snap = await getDoc(privateRef);
    if (!snap.exists()) {
      await setDoc(privateRef, {
        uid: user.uid,
        ...(user.email ? { email: user.email.slice(0, 254) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return;
    handleFirestoreError(err, OperationType.WRITE, privatePath);
  }
}

export interface FirestoreAccountDisplayNameRecord {
  displayName: string | null;
  displayNameSource: 'provider' | 'custom';
}

export async function loadAccountDisplayNameFromFirestore(
  user: User
): Promise<FirestoreAccountDisplayNameRecord | null> {
  if (!isActiveAuthenticatedUser(user)) return null;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid, 'private', 'info'));
    if (!snap.exists()) return null;
    const data = snap.data() as {
      displayName?: unknown;
      displayNameSource?: unknown;
    };
    const rawName = typeof data.displayName === 'string' ? data.displayName.trim().slice(0, 40) : '';
    const displayNameSource: 'provider' | 'custom' =
      data.displayNameSource === 'custom' ? 'custom' : 'provider';
    return {
      displayName: rawName.length >= 1 ? rawName : null,
      displayNameSource,
    };
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return null;
    return null;
  }
}

export async function saveAccountDisplayNameToFirestore(
  user: User,
  params: {
    displayName: string;
    displayNameSource: 'provider' | 'custom';
  }
): Promise<{ persisted: boolean; offline?: boolean }> {
  if (!isActiveAuthenticatedUser(user)) {
    return { persisted: false };
  }
  const cleanName = params.displayName
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  if (!cleanName) {
    return { persisted: false };
  }

  const privateRef = doc(db, 'users', user.uid, 'private', 'info');
  const privatePath = `users/${user.uid}/private/info`;
  try {
    const snap = await getDoc(privateRef);
    if (!isActiveAuthenticatedUser(user)) {
      return { persisted: false };
    }
    if (!snap.exists()) {
      await setDoc(privateRef, {
        uid: user.uid,
        ...(user.email ? { email: user.email.slice(0, 254) } : {}),
        displayName: cleanName,
        displayNameSource: params.displayNameSource,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { persisted: true };
    }

    const existingData = snap.data() as {
      displayName?: unknown;
      displayNameSource?: unknown;
    };
    if (
      existingData.displayName === cleanName &&
      existingData.displayNameSource === params.displayNameSource
    ) {
      // Skip redundant write to preserve Firestore free-tier quota
      return { persisted: true };
    }

    await updateDoc(privateRef, {
      displayName: cleanName,
      displayNameSource: params.displayNameSource,
      updatedAt: serverTimestamp(),
    });
    return { persisted: true };
  } catch (err) {
    if (isFirestoreOfflineError(err)) {
      return { persisted: false, offline: true };
    }
    if (isSignedOutPermissionError(err, user)) {
      return { persisted: false };
    }
    handleFirestoreError(err, OperationType.WRITE, privatePath);
  }
}

export async function syncRoomCompletionToFirestore(
  user: User,
  record: RoomCompletionRecord
): Promise<FirestoreWriteResult> {
  if (!isActiveAuthenticatedUser(user)) {
    return { ok: false, status: 'auth_changed', message: 'Authentication state changed before saving.' };
  }
  const roomIdStr = String(record.roomId);
  const path = `users/${user.uid}/rooms/${roomIdStr}`;
  const ref = doc(db, 'users', user.uid, 'rooms', roomIdStr);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      const isUnsuccessful = record.outcome === 'unsuccessful' || record.bestScore <= 0;
      const outcome = isUnsuccessful ? 'unsuccessful' : 'solved';
      const safeEvaluated =
        typeof record.evaluatedAttempts === 'number' && Number.isFinite(record.evaluatedAttempts)
          ? Math.min(3, Math.max(0, Math.round(record.evaluatedAttempts)))
          : isUnsuccessful
          ? record.forfeited
            ? 0
            : 3
          : 1;
      await setDoc(ref, {
        uid: user.uid,
        roomId: record.roomId,
        bestScore: isUnsuccessful ? 0 : Math.min(3500, Math.max(250, Math.round(record.bestScore))),
        bestTimeSeconds: Math.min(86400, Math.max(0, Math.round(record.bestTimeSeconds ?? 1))),
        hintsUsed: Math.min(3, Math.max(0, Math.round(record.hintsUsed))),
        attempts: Math.max(1, Math.round(record.attempts || 1)),
        evaluatedAttempts: safeEvaluated,
        outcome,
        firstAttemptSuccess: outcome === 'solved' && Boolean(record.firstAttemptSuccess ?? safeEvaluated === 1),
        forfeited: isUnsuccessful && Boolean(record.forfeited),
        completedAt: serverTimestamp(),
      });
      return { ok: true, status: 'written' };
    }
    // Once a room completion document exists, its finalized competitive outcome is immutable.
    return { ok: false, status: 'no_op', message: 'Room completion was already recorded.' };
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) {
      return { ok: false, status: 'auth_changed', message: 'Signed out before cloud save finished.' };
    }
    if (isFirestoreOfflineError(err)) {
      return { ok: false, status: 'skipped_invalid', message: 'Offline — cloud save pending.' };
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function mergeCampaignSummaryMonotonically(
  existing: { readIntelIds?: unknown; unlockedAchievements?: unknown; muted?: unknown } | null,
  incoming: { readIntelIds: string[]; unlockedAchievements: string[]; muted: boolean }
): { readIntelIds: string[]; unlockedAchievements: string[]; muted: boolean } {
  const prevIntel = Array.isArray(existing?.readIntelIds)
    ? existing.readIntelIds.filter((s): s is string => typeof s === 'string')
    : [];
  const prevAch = Array.isArray(existing?.unlockedAchievements)
    ? existing.unlockedAchievements.filter((s): s is string => typeof s === 'string')
    : [];

  const mergedIntel = Array.from(new Set([...prevIntel, ...incoming.readIntelIds]))
    .slice(0, 10)
    .map((s) => s.slice(0, 32));
  const mergedAch = Array.from(new Set([...prevAch, ...incoming.unlockedAchievements]))
    .slice(0, 12)
    .map((s) => s.slice(0, 64));

  return {
    readIntelIds: mergedIntel,
    unlockedAchievements: mergedAch,
    muted: Boolean(incoming.muted),
  };
}

export async function syncCampaignSummaryToFirestore(
  user: User,
  params: {
    readIntelIds: string[];
    unlockedAchievements: string[];
    muted: boolean;
  }
): Promise<FirestoreWriteResult> {
  if (!isActiveAuthenticatedUser(user)) {
    return { ok: false, status: 'auth_changed', message: 'Authentication state changed before saving.' };
  }
  const path = `users/${user.uid}/progress/campaign`;
  const ref = doc(db, 'users', user.uid, 'progress', 'campaign');

  try {
    return await runTransaction(db, async (tx): Promise<FirestoreWriteResult> => {
      const snap = await tx.get(ref);
      const existingData = snap.exists()
        ? (snap.data() as {
            readIntelIds?: unknown;
            unlockedAchievements?: unknown;
            muted?: unknown;
          })
        : null;
      const merged = mergeCampaignSummaryMonotonically(existingData, params);
      if (!snap.exists()) {
        tx.set(ref, {
          uid: user.uid,
          readIntelIds: merged.readIntelIds,
          unlockedAchievements: merged.unlockedAchievements,
          muted: merged.muted,
          updatedAt: serverTimestamp(),
        });
        return { ok: true, status: 'written' };
      }
      const existingIntel = Array.isArray(existingData?.readIntelIds)
        ? existingData.readIntelIds.filter((s): s is string => typeof s === 'string')
        : [];
      const existingAch = Array.isArray(existingData?.unlockedAchievements)
        ? existingData.unlockedAchievements.filter((s): s is string => typeof s === 'string')
        : [];
      const arraysEqual = (a: string[], b: string[]) =>
        a.length === b.length && a.every((v, idx) => v === b[idx]);
      const unchanged =
        arraysEqual(existingIntel, merged.readIntelIds) &&
        arraysEqual(existingAch, merged.unlockedAchievements) &&
        Boolean(existingData?.muted) === merged.muted;
      if (!unchanged) {
        tx.update(ref, {
          readIntelIds: merged.readIntelIds,
          unlockedAchievements: merged.unlockedAchievements,
          muted: merged.muted,
          updatedAt: serverTimestamp(),
        });
        return { ok: true, status: 'written' };
      }
      return { ok: false, status: 'no_op', message: 'Campaign summary already up to date.' };
    });
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) {
      return { ok: false, status: 'auth_changed', message: 'Signed out before cloud save finished.' };
    }
    if (isFirestoreOfflineError(err)) {
      return { ok: false, status: 'skipped_invalid', message: 'Offline — cloud save pending.' };
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function toFirestoreThreadDocId(threadKey: string): string {
  const sanitized = threadKey.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '');
  return (sanitized || 'thread').slice(0, 128);
}

export async function loadTutorThreadFromFirestore(
  user: User,
  threadKey: string
): Promise<{ thread: TutorThreadSummary | null; messages: TutorMessageRecord[] }> {
  if (!isActiveAuthenticatedUser(user)) {
    return { thread: null, messages: [] };
  }
  const threadId = toFirestoreThreadDocId(threadKey);
  const threadPath = `users/${user.uid}/tutorThreads/${threadId}`;
  const messagesPath = `users/${user.uid}/tutorThreads/${threadId}/messages`;
  let thread: TutorThreadSummary | null = null;

  try {
    const snap = await runWithFreshAuthTokenRetry(user, () =>
      getDoc(doc(db, 'users', user.uid, 'tutorThreads', threadId))
    );
    if (!snap.exists()) {
      return { thread: null, messages: [] };
    }
    const data = snap.data() as Record<string, unknown>;
    const resolvedThreadKey = typeof data.threadKey === 'string' ? data.threadKey : threadKey;
    thread = {
      threadKey: resolvedThreadKey,
      challengeType:
        resolvedThreadKey === 'global:assistant' || data.challengeType === 'general'
          ? 'general'
          : data.challengeType === 'campaign'
            ? 'campaign'
            : data.challengeType === 'academy'
              ? 'academy'
              : 'dynamic',
      challengeTitle: typeof data.challengeTitle === 'string' ? data.challengeTitle : 'AI Assistant',
      domain: typeof data.domain === 'string' ? data.domain : '',
      lastMode: data.lastMode === 'post_completion' ? 'post_completion' : 'active_learning',
      messageCount: Number(data.messageCount ?? 0),
      updatedAt: toIsoString(data.updatedAt),
    };
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) {
      return { thread: null, messages: [] };
    }
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.GET, threadPath, { tokenEmailVerifiedClaim });
  }

  if (!isActiveAuthenticatedUser(user)) {
    return { thread, messages: [] };
  }

  const messages: TutorMessageRecord[] = [];
  try {
    const msgQuery = query(
      collection(db, 'users', user.uid, 'tutorThreads', threadId, 'messages'),
      where('uid', '==', user.uid),
      orderBy('createdAt', 'asc'),
      limit(100)
    );
    const snap = await runWithFreshAuthTokenRetry(user, () => getDocs(msgQuery));
    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>;
      const role = data.role === 'assistant' ? 'assistant' : 'user';
      const text = typeof data.text === 'string' ? data.text : '';
      if (!text) continue;
      const mode: TutorConversationMode =
        data.mode === 'post_completion' ? 'post_completion' : 'active_learning';
      const artifactId =
        typeof data.selectedEvidenceArtifactId === 'string'
          ? data.selectedEvidenceArtifactId
          : undefined;
      const label =
        typeof data.selectedEvidenceLabel === 'string' ? data.selectedEvidenceLabel : undefined;
      const lineNum =
        typeof data.selectedEvidenceLine === 'number' ? data.selectedEvidenceLine : undefined;

      messages.push({
        id: d.id,
        role,
        text,
        mode,
        createdAt: toIsoString(data.createdAt),
        ...(artifactId && label
          ? {
              selectedEvidence: {
                artifactId,
                label,
                ...(lineNum ? { lineNumber: lineNum } : {}),
              },
            }
          : {}),
      });
    }
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) {
      return { thread, messages: [] };
    }
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.LIST, messagesPath, { tokenEmailVerifiedClaim });
  }

  return { thread, messages };
}

export async function saveTutorTurnToFirestore(
  user: User,
  params: {
    threadKey: string;
    challengeType: TutorChallengeType;
    challengeTitle: string;
    domain: string;
    mode: TutorConversationMode;
    userMessage: TutorMessageRecord;
    assistantMessage: TutorMessageRecord;
  }
): Promise<void> {
  if (!isActiveAuthenticatedUser(user)) return;
  const threadId = toFirestoreThreadDocId(params.threadKey);
  const threadRef = doc(db, 'users', user.uid, 'tutorThreads', threadId);
  const threadPath = `users/${user.uid}/tutorThreads/${threadId}`;

  try {
    await runWithFreshAuthTokenRetry(user, async () => {
      const existingSnap = await getDoc(threadRef);
      const existingData = existingSnap.exists()
        ? (existingSnap.data() as { messageCount?: unknown })
        : null;
      const prevCount = existingData ? Number(existingData.messageCount ?? 0) : 0;
      const nextCount = Math.min(500, Math.max(0, prevCount) + 2);

      const safeTitle = params.challengeTitle.trim().slice(0, 160) || 'AI Assistant';
      const safeDomain = params.domain.trim().slice(0, 120);
      // Preserve compatibility with existing firestore.rules challengeType allow-list
      const firestoreChallengeType =
        params.challengeType === 'general' ? 'dynamic' : params.challengeType;

      const batch = writeBatch(db);
      if (!existingSnap.exists()) {
        batch.set(threadRef, {
          uid: user.uid,
          threadKey: params.threadKey.slice(0, 160),
          challengeType: firestoreChallengeType,
          challengeTitle: safeTitle,
          domain: safeDomain,
          messageCount: nextCount,
          lastMode: params.mode,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(threadRef, {
          challengeTitle: safeTitle,
          domain: safeDomain,
          messageCount: nextCount,
          lastMode: params.mode,
          updatedAt: serverTimestamp(),
        });
      }

      const buildMsgPayload = (msg: TutorMessageRecord) => {
        const sel = msg.selectedEvidence;
        return {
          uid: user.uid,
          threadId,
          role: msg.role,
          text: msg.text.slice(0, 12000),
          mode: msg.mode,
          ...(sel?.artifactId ? { selectedEvidenceArtifactId: sel.artifactId.slice(0, 64) } : {}),
          ...(sel?.label ? { selectedEvidenceLabel: sel.label.slice(0, 160) } : {}),
          ...(typeof sel?.lineNumber === 'number' && Number.isInteger(sel.lineNumber) && sel.lineNumber >= 1
            ? { selectedEvidenceLine: sel.lineNumber }
            : {}),
          createdAt: serverTimestamp(),
        };
      };

      const userMsgId = toFirestoreThreadDocId(params.userMessage.id || `u_${Date.now()}`);
      const assistantMsgId = toFirestoreThreadDocId(
        params.assistantMessage.id || `a_${Date.now()}`
      );

      batch.set(
        doc(db, 'users', user.uid, 'tutorThreads', threadId, 'messages', userMsgId),
        buildMsgPayload(params.userMessage)
      );
      batch.set(
        doc(db, 'users', user.uid, 'tutorThreads', threadId, 'messages', assistantMsgId),
        buildMsgPayload(params.assistantMessage)
      );

      await batch.commit();
    });
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return;
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.WRITE, threadPath, { tokenEmailVerifiedClaim });
  }
}

export async function clearTutorThreadInFirestore(
  user: User,
  threadKey: string
): Promise<void> {
  if (!isActiveAuthenticatedUser(user)) return;
  const threadId = toFirestoreThreadDocId(threadKey);
  const threadRef = doc(db, 'users', user.uid, 'tutorThreads', threadId);
  const threadPath = `users/${user.uid}/tutorThreads/${threadId}`;

  try {
    await runWithFreshAuthTokenRetry(user, async () => {
      const msgQuery = query(
        collection(db, 'users', user.uid, 'tutorThreads', threadId, 'messages'),
        where('uid', '==', user.uid),
        limit(500)
      );
      const msgSnap = await getDocs(msgQuery);
      const docs = msgSnap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(db);
        for (const d of docs.slice(i, i + 400)) {
          batch.delete(d.ref);
        }
        if (i + 400 >= docs.length) {
          batch.delete(threadRef);
        }
        await batch.commit();
      }
      if (docs.length === 0) {
        const batch = writeBatch(db);
        batch.delete(threadRef);
        await batch.commit();
      }
    });
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return;
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.DELETE, threadPath, { tokenEmailVerifiedClaim });
  }
}

export async function deleteTutorThreadFromFirestore(
  user: User,
  threadKey: string
): Promise<void> {
  await clearTutorThreadInFirestore(user, threadKey);
}

// ---------------------------------------------------------------------------
// Challenge Library Persistence (Starter Tier Durable Client Firestore Sync)
// ---------------------------------------------------------------------------

const VALID_SAVED_CHALLENGE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const SAVED_CHALLENGE_LIBRARY_LIMIT = 100;

function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    if (value instanceof Timestamp || value instanceof Date) {
      return value;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function toSafeChallengeDocId(challengeId: string): string | null {
  const clean = challengeId.trim().slice(0, 64);
  if (!VALID_SAVED_CHALLENGE_ID_REGEX.test(clean)) return null;
  return clean;
}

export function isSelectionBasedFirestoreChallenge(
  raw: Record<string, unknown> | null | undefined
): boolean {
  if (!raw || typeof raw !== 'object') return false;
  if (hasExplicitLegacyDynamicMarker(raw)) return false;
  return isValidSelectionBasedChallengeRecord(raw);
}

function sanitizeDraftForFirestore(
  draft: SavedInvestigationDraft | null | undefined,
  fallbackUpdatedAt?: string
): SavedInvestigationDraft | null {
  if (!draft || typeof draft !== 'object') return null;
  const { structuredReport: _droppedReport, ...rest } = draft as SavedInvestigationDraft & {
    structuredReport?: unknown;
  };
  return stripUndefinedDeep({
    ...rest,
    answerFormat: 'selection' as const,
    ...(fallbackUpdatedAt ? { updatedAt: rest.updatedAt || fallbackUpdatedAt } : {}),
  }) as SavedInvestigationDraft;
}

function hasDraftContent(draft: SavedInvestigationDraft | null | undefined): boolean {
  if (!draft) return false;
  const hasSelections = Boolean(
    draft.selectedAnswers &&
      Object.values(draft.selectedAnswers).some((val) =>
        Array.isArray(val) ? val.length > 0 : typeof val === 'string' && val.trim().length > 0
      )
  );
  return Boolean(
    (draft.answer && draft.answer.trim().length > 0) ||
      hasSelections ||
      (draft.notes && draft.notes.trim().length > 0) ||
      (Array.isArray(draft.bookmarkedEvidenceIds) && draft.bookmarkedEvidenceIds.length > 0) ||
      (draft.markedLines && Object.keys(draft.markedLines).length > 0)
  );
}

function normalizeDifficulty(val: unknown): SavedChallengeSummary['difficulty'] {
  if (val === 'Easy' || val === 'Medium' || val === 'Hard' || val === 'Expert') return val;
  return 'Medium';
}

function normalizeSeverity(val: unknown): SavedChallengeSummary['severity'] {
  if (val === 'Low' || val === 'Medium' || val === 'High' || val === 'Critical') return val;
  return 'High';
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : fallback;
  return Math.min(max, Math.max(min, n));
}

function deriveDocBestScorePercent(
  data: Record<string, unknown> | null | undefined,
  maxScore: number,
  bestScore: number
): number {
  if (!data) return 0;
  const explicitPct = clampInt(data.bestScorePercent, 0, 100, 0);
  const rawEval =
    data.latestEvaluation && typeof data.latestEvaluation === 'object'
      ? (data.latestEvaluation as Record<string, unknown>)
      : null;
  const evalPct =
    rawEval && !rawEval.gaveUp
      ? clampInt(rawEval.scorePercent, 0, 100, 0)
      : 0;
  let historyPct = 0;
  if (Array.isArray(data.attemptHistory)) {
    for (const rawAttempt of data.attemptHistory) {
      if (!rawAttempt || typeof rawAttempt !== 'object') continue;
      const att = rawAttempt as Record<string, unknown>;
      const attEval =
        att.evaluation && typeof att.evaluation === 'object'
          ? (att.evaluation as Record<string, unknown>)
          : null;
      if (attEval?.gaveUp) {
        continue;
      }
      historyPct = Math.max(
        historyPct,
        clampInt(att.scorePercent, 0, 100, 0),
        clampInt(attEval?.scorePercent, 0, 100, 0)
      );
    }
  }
  const directBest = Math.max(explicitPct, evalPct, historyPct);
  if (directBest > 0) return directBest;
  if (bestScore > 0 && maxScore > 0) {
    return clampInt(Math.round((bestScore / maxScore) * 100), 0, 100, 0);
  }
  return 0;
}

function docToSavedSummary(data: Record<string, unknown>, docId: string): SavedChallengeSummary {
  const challengeId = typeof data.challengeId === 'string' && data.challengeId ? data.challengeId : docId;
  const difficulty = normalizeDifficulty(data.difficulty);
  const severity = normalizeSeverity(data.severity);
  const status = data.status === 'completed' ? 'completed' : 'unfinished';
  const maxScore = clampInt(data.maxScore, 250, 5000, 1000);
  const bestScore = clampInt(data.bestScore, 0, 5000, 0);
  return {
    challengeId,
    incidentId:
      typeof data.incidentId === 'string' && data.incidentId
        ? data.incidentId
        : `INC-${challengeId.slice(0, 6).toUpperCase()}`,
    title: typeof data.title === 'string' && data.title ? data.title : 'Untitled Incident',
    domain: typeof data.domain === 'string' && data.domain ? data.domain : 'Security Operations',
    difficulty,
    severity,
    environment:
      typeof data.environment === 'string' && data.environment
        ? data.environment
        : 'Enterprise Production Network',
    maxScore,
    source: data.source === 'offline_practice' ? 'offline_practice' : 'live_generated',
    version: 1,
    generatedAt: typeof data.generatedAt === 'string' && data.generatedAt ? data.generatedAt : toIsoString(data.createdAt),
    status,
    solved: Boolean(data.solved),
    gaveUp: Boolean(data.gaveUp),
    solutionUnlocked: Boolean(data.solutionUnlocked),
    bestScore,
    bestScorePercent: deriveDocBestScorePercent(data, maxScore, bestScore),
    attemptsCount: clampInt(data.attemptsCount, 0, 500, 0),
    maxAttempts: clampInt(data.maxAttempts, 1, 10, 3),
    replayCount: clampInt(data.replayCount, 0, 500, 0),
    hintsRevealed: clampInt(data.hintsRevealed, 0, 3, 0),
    favorite: Boolean(data.favorite),
    lastPlayedAt:
      typeof data.lastPlayedAt === 'string' && data.lastPlayedAt
        ? data.lastPlayedAt
        : toIsoString(data.updatedAt),
    completedAt: typeof data.completedAt === 'string' && data.completedAt ? data.completedAt : null,
    hasDraft: (() => {
      const effectiveDraft = resolveEffectiveSavedDraft(data);
      return effectiveDraft ? hasDraftContent(effectiveDraft) : Boolean(data.hasDraft);
    })(),
    hasInProgressReplayDraft: (() => {
      if (status !== 'completed') return false;
      const effectiveDraft = resolveEffectiveSavedDraft(data);
      return Boolean(
        effectiveDraft && effectiveDraft.completed !== true && hasDraftContent(effectiveDraft)
      );
    })(),
    draftRevision: (() => {
      const effectiveDraft = resolveEffectiveSavedDraft(data);
      return effectiveDraft &&
        typeof effectiveDraft.revision === 'number' &&
        Number.isInteger(effectiveDraft.revision) &&
        effectiveDraft.revision >= 0
        ? effectiveDraft.revision
        : null;
    })(),
    ...(() => {
      const effectiveDraft = resolveEffectiveSavedDraft(data);
      return effectiveDraft ? { draftCompleted: effectiveDraft.completed === true } : {};
    })(),
  };
}

function resolveEffectiveSavedDraft(
  data: Record<string, unknown>
): SavedInvestigationDraft | null {
  const primary =
    data.draftState && typeof data.draftState === 'object'
      ? (data.draftState as SavedInvestigationDraft)
      : null;
  const legacyReplay =
    data.replayDraftState && typeof data.replayDraftState === 'object'
      ? (data.replayDraftState as SavedInvestigationDraft)
      : null;
  if (!primary && !legacyReplay) return null;
  if (!primary) return legacyReplay;
  if (!legacyReplay) return primary;
  const primaryRev =
    typeof primary.revision === 'number' && Number.isInteger(primary.revision) && primary.revision >= 0
      ? primary.revision
      : null;
  const replayRev =
    typeof legacyReplay.revision === 'number' &&
    Number.isInteger(legacyReplay.revision) &&
    legacyReplay.revision >= 0
      ? legacyReplay.revision
      : null;
  if (primaryRev !== null && replayRev !== null && primaryRev !== replayRev) {
    return replayRev > primaryRev ? legacyReplay : primary;
  }
  if (primaryRev !== null && primaryRev > 0 && replayRev === null) {
    return primary;
  }
  if (replayRev !== null && replayRev > 0 && primaryRev === null) {
    return legacyReplay;
  }
  const primaryTs = primary.updatedAt ? Date.parse(primary.updatedAt) : NaN;
  const replayTs = legacyReplay.updatedAt ? Date.parse(legacyReplay.updatedAt) : NaN;
  if (Number.isFinite(replayTs) && (!Number.isFinite(primaryTs) || replayTs >= primaryTs)) {
    return legacyReplay;
  }
  return primary;
}

function readCompletionProofFromDoc(data: Record<string, unknown> | null | undefined): string | null {
  if (!data) return null;
  if (typeof data.completionProof === 'string' && data.completionProof.trim()) {
    return data.completionProof;
  }
  const evalObj =
    data.latestEvaluation && typeof data.latestEvaluation === 'object'
      ? (data.latestEvaluation as Record<string, unknown>)
      : null;
  if (evalObj && typeof evalObj.completionProof === 'string' && evalObj.completionProof.trim()) {
    return evalObj.completionProof;
  }
  return null;
}

function docToReviewChallengeResponse(
  data: Record<string, unknown>,
  docId: string
): ReviewChallengeResponse {
  const summary = docToSavedSummary(data, docId);
  const revealedHints = Array.isArray(data.revealedHints)
    ? data.revealedHints.filter((h): h is string => typeof h === 'string')
    : [];
  const evidence = Array.isArray(data.evidence)
    ? (data.evidence as DynamicChallengePublic['evidence'])
    : [];
  const recommendedReportSections = Array.isArray(data.recommendedReportSections)
    ? data.recommendedReportSections.filter((s): s is string => typeof s === 'string')
    : undefined;
  const topology =
    data.topology && typeof data.topology === 'object'
      ? (data.topology as DynamicChallengePublic['topology'])
      : null;

  const challenge: DynamicChallengePublic = {
    sessionId: `fs-${summary.challengeId}`,
    challengeId: summary.challengeId,
    incidentId: summary.incidentId,
    environment: summary.environment,
    severity: summary.severity,
    title: summary.title,
    domain: summary.domain,
    difficulty: summary.difficulty,
    briefing: typeof data.briefing === 'string' ? data.briefing : '',
    objective: typeof data.objective === 'string' ? data.objective : '',
    evidence,
    topology,
    recommendedReportSections,
    hintsTotal: 3,
    hintsRevealed: summary.hintsRevealed,
    revealedHints,
    hintPenaltyPerHint: 75,
    expiresAt: summary.completedAt ?? new Date(Date.now() + 86_400_000).toISOString(),
    maxScore: summary.maxScore,
    attemptsUsed: summary.attemptsCount,
    maxAttempts: summary.maxAttempts,
    attemptsRemaining: Math.max(0, summary.maxAttempts - summary.attemptsCount),
    isOfflinePractice: summary.source === 'offline_practice',
    savedToLibrary: true,
    generatedAt: summary.generatedAt,
    version: summary.version,
    ...(Array.isArray(data.investigationFields)
      ? {
          investigationFields:
            data.investigationFields as DynamicChallengePublic['investigationFields'],
        }
      : {}),
    ...(typeof data.passingScorePercent === 'number'
      ? { passingScorePercent: data.passingScorePercent }
      : {}),
    ...(typeof data.sealedScenario === 'string' && data.sealedScenario.trim()
      ? { sealedScenario: data.sealedScenario }
      : {}),
  };

  const draftState = resolveEffectiveSavedDraft(data);
  const latestEvaluation =
    data.latestEvaluation && typeof data.latestEvaluation === 'object'
      ? (data.latestEvaluation as DynamicChallengeEvaluation)
      : null;
  const solutionBreakdown =
    summary.status === 'completed' &&
    summary.solutionUnlocked &&
    data.solutionBreakdown &&
    typeof data.solutionBreakdown === 'object'
      ? (data.solutionBreakdown as DynamicSolutionBreakdown)
      : null;
  const attemptHistory = Array.isArray(data.attemptHistory)
    ? (data.attemptHistory as SavedChallengeAttemptRecord[])
    : [];
  const completionProof = readCompletionProofFromDoc(data);

  return {
    challenge,
    entry: summary,
    draftState,
    latestEvaluation,
    lastSubmittedAnswer:
      typeof data.lastSubmittedAnswer === 'string' ? data.lastSubmittedAnswer : null,
    attemptHistory,
    solutionBreakdown,
    ...(completionProof ? { completionProof } : {}),
  };
}

export function extractSavedChallengeHydration(
  data: Record<string, unknown>,
  docId: string
): {
  reviewResponse: ReviewChallengeResponse;
  sealedScenario: string | null;
  completionProof: string | null;
  clientSnapshot: ClientRehydrationSnapshot;
} {
  const reviewResponse = docToReviewChallengeResponse(data, docId);
  const sealedScenario =
    typeof data.sealedScenario === 'string' && data.sealedScenario.trim()
      ? data.sealedScenario
      : null;
  const completionProof = readCompletionProofFromDoc(data);
  const s = reviewResponse.entry;
  const clientSnapshot: ClientRehydrationSnapshot = {
    status: s.status,
    solved: s.solved,
    gaveUp: s.gaveUp,
    solutionUnlocked: s.solutionUnlocked,
    bestScore: s.bestScore,
    bestScorePercent: s.bestScorePercent,
    attemptsCount: s.attemptsCount,
    maxAttempts: s.maxAttempts,
    replayCount: s.replayCount,
    hintsRevealed: s.hintsRevealed,
    favorite: s.favorite,
    lastPlayedAt: s.lastPlayedAt,
    completedAt: s.completedAt,
    draftState: reviewResponse.draftState,
    latestEvaluation: reviewResponse.latestEvaluation,
    lastSubmittedAnswer: reviewResponse.lastSubmittedAnswer,
    attemptHistory: reviewResponse.attemptHistory,
  };
  return {
    reviewResponse,
    sealedScenario,
    completionProof,
    clientSnapshot,
  };
}

export function estimateUtf8ByteLength(value: unknown): number {
  const json = JSON.stringify(value, (_key, v) =>
    v instanceof Timestamp
      ? '2026-01-01T00:00:00.000Z'
      : v && typeof v === 'object' && '_methodName' in v
      ? '2026-01-01T00:00:00.000Z'
      : v
  );
  if (!json) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(json).length;
  }
  return json.length * 2;
}

export function fitSavedChallengePayloadWithinLimit(
  docData: Record<string, unknown>,
  maxBytes = MAX_SAFE_FIRESTORE_DOC_BYTES
): Record<string, unknown> {
  const candidate = { ...docData };
  if (estimateUtf8ByteLength(candidate) <= maxBytes) {
    return candidate;
  }

  // 1. Trim older attempt history feedback while keeping latest 5 attempts
  if (Array.isArray(candidate.attemptHistory) && candidate.attemptHistory.length > 5) {
    candidate.attemptHistory = (candidate.attemptHistory as SavedChallengeAttemptRecord[]).slice(-5);
    if (estimateUtf8ByteLength(candidate) <= maxBytes) {
      return candidate;
    }
  }

  // 2. Drop non-essential attempt history list (review latestEvaluation still remains)
  if (Array.isArray(candidate.attemptHistory) && candidate.attemptHistory.length > 0) {
    candidate.attemptHistory = [];
    if (estimateUtf8ByteLength(candidate) <= maxBytes) {
      return candidate;
    }
  }

  // 3. Compact large inline evidence artifact previews if sealedScenario is present to restore full evidence on server
  if (
    typeof candidate.sealedScenario === 'string' &&
    candidate.sealedScenario.length > 0 &&
    Array.isArray(candidate.evidence)
  ) {
    candidate.evidence = (candidate.evidence as Array<Record<string, unknown>>).map((ev) => ({
      ...ev,
      content:
        typeof ev.content === 'string' && ev.content.length > 1500
          ? `${ev.content.slice(0, 1500)}\n... [truncated for cloud storage; full artifact stored securely]`
          : ev.content,
    }));
  }

  return candidate;
}

export function filterAndPaginateSavedSummaries(
  summaries: SavedChallengeSummary[],
  queryParams: SavedChallengeLibraryQuery
): SavedChallengeLibraryResponse {
  const summary = {
    total: summaries.length,
    unfinished: summaries.filter((r) => r.status === 'unfinished').length,
    completed: summaries.filter((r) => r.status === 'completed').length,
    favorites: summaries.filter((r) => r.favorite).length,
    limit: SAVED_CHALLENGE_LIBRARY_LIMIT,
  };

  let filtered = summaries;
  if (queryParams.q && queryParams.q.trim()) {
    const q = queryParams.q.trim().toLowerCase();
    filtered = filtered.filter(
      (r) =>
        (r.title ?? '').toLowerCase().includes(q) ||
        (r.domain ?? '').toLowerCase().includes(q) ||
        (r.incidentId ?? '').toLowerCase().includes(q)
    );
  }
  if (queryParams.domain && queryParams.domain !== 'all' && queryParams.domain !== 'Any') {
    const target = queryParams.domain.toLowerCase();
    filtered = filtered.filter((r) => (r.domain ?? '').toLowerCase().includes(target));
  }
  if (queryParams.difficulty && queryParams.difficulty !== 'all') {
    filtered = filtered.filter((r) => r.difficulty === queryParams.difficulty);
  }
  if (queryParams.status && queryParams.status !== 'all') {
    filtered = filtered.filter((r) => r.status === queryParams.status);
  }
  if (queryParams.favoriteOnly) {
    filtered = filtered.filter((r) => r.favorite);
  }
  if (queryParams.dateRange && queryParams.dateRange !== 'all') {
    const days = queryParams.dateRange === '7d' ? 7 : queryParams.dateRange === '30d' ? 30 : 90;
    const cutoff = Date.now() - days * 86_400_000;
    filtered = filtered.filter((r) => {
      const ts = Date.parse(r.generatedAt ?? '');
      return Number.isFinite(ts) && ts >= cutoff;
    });
  }

  const sortBy = queryParams.sortBy ?? 'lastPlayedAt';
  const sortOrder = queryParams.sortOrder ?? (sortBy === 'title' ? 'asc' : 'desc');
  const dir = sortOrder === 'asc' ? 1 : -1;
  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === 'title') return (a.title ?? '').localeCompare(b.title ?? '') * dir;
    if (sortBy === 'bestScore') return ((a.bestScore ?? 0) - (b.bestScore ?? 0)) * dir;
    if (sortBy === 'generatedAt') {
      return (a.generatedAt ?? '').localeCompare(b.generatedAt ?? '') * dir;
    }
    return (a.lastPlayedAt ?? '').localeCompare(b.lastPlayedAt ?? '') * dir;
  });

  const pageSize = Math.min(100, Math.max(1, queryParams.pageSize ?? 12));
  const totalFiltered = sorted.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const page = Math.min(totalPages, Math.max(1, queryParams.page ?? 1));
  const start = (page - 1) * pageSize;

  return {
    items: sorted.slice(start, start + pageSize),
    totalFiltered,
    page,
    pageSize,
    totalPages,
    summary,
  };
}

export function mergeSavedChallengeDocMonotonically(
  existingData: Record<string, unknown> | null,
  incoming: {
    status: 'unfinished' | 'completed';
    solved: boolean;
    gaveUp: boolean;
    solutionUnlocked: boolean;
    bestScore: number;
    bestScorePercent: number;
    attemptsCount: number;
    replayCount: number;
    hintsRevealed: number;
    revealedHints: string[];
    favorite?: boolean;
    lastPlayedAt: string;
    completedAt: string | null;
  }
): {
  status: 'unfinished' | 'completed';
  solved: boolean;
  gaveUp: boolean;
  solutionUnlocked: boolean;
  bestScore: number;
  bestScorePercent: number;
  attemptsCount: number;
  replayCount: number;
  hintsRevealed: number;
  revealedHints: string[];
  favorite: boolean;
  lastPlayedAt: string;
  completedAt: string | null;
} {
  const prevStatus = existingData?.status === 'completed' ? 'completed' : 'unfinished';
  const prevSolved = Boolean(existingData?.solved);
  const prevGaveUp = Boolean(existingData?.gaveUp);
  const prevSolutionUnlocked = Boolean(existingData?.solutionUnlocked);
  const prevMaxScore = clampInt(existingData?.maxScore, 250, 5000, 1000);
  const prevBestScore = clampInt(existingData?.bestScore, 0, 5000, 0);
  const prevBestPercent = deriveDocBestScorePercent(existingData, prevMaxScore, prevBestScore);
  const prevAttempts = clampInt(existingData?.attemptsCount, 0, 500, 0);
  const prevHints = clampInt(existingData?.hintsRevealed, 0, 3, 0);
  const prevFavorite = Boolean(existingData?.favorite);
  const prevReplay = clampInt(existingData?.replayCount, 0, 500, 0);
  const prevRevealedHints = Array.isArray(existingData?.revealedHints)
    ? existingData.revealedHints.filter((h): h is string => typeof h === 'string')
    : [];
  const prevLastPlayedAt =
    typeof existingData?.lastPlayedAt === 'string' ? existingData.lastPlayedAt : '';
  const prevCompletedAt =
    typeof existingData?.completedAt === 'string' && existingData.completedAt
      ? existingData.completedAt
      : null;

  const status: 'unfinished' | 'completed' =
    prevStatus === 'completed' || incoming.status === 'completed' ? 'completed' : 'unfinished';
  const revealedHints = Array.from(new Set([...prevRevealedHints, ...incoming.revealedHints]))
    .slice(0, 3)
    .map((h) => h.slice(0, 1000));
  const lastPlayedAt =
    prevLastPlayedAt && prevLastPlayedAt > incoming.lastPlayedAt
      ? prevLastPlayedAt
      : incoming.lastPlayedAt;

  return {
    status,
    solved: prevSolved || incoming.solved,
    gaveUp: prevGaveUp || incoming.gaveUp,
    solutionUnlocked:
      status === 'completed' && (prevSolutionUnlocked || incoming.solutionUnlocked),
    bestScore: clampInt(Math.max(prevBestScore, incoming.bestScore), 0, 5000, 0),
    bestScorePercent: clampInt(Math.max(prevBestPercent, incoming.bestScorePercent), 0, 100, 0),
    attemptsCount: clampInt(Math.max(prevAttempts, incoming.attemptsCount), 0, 500, 0),
    replayCount: clampInt(Math.max(prevReplay, incoming.replayCount), 0, 500, 0),
    hintsRevealed: clampInt(Math.max(prevHints, incoming.hintsRevealed, revealedHints.length), 0, 3, 0),
    revealedHints,
    favorite: typeof incoming.favorite === 'boolean' ? incoming.favorite : prevFavorite,
    lastPlayedAt: lastPlayedAt.slice(0, 64),
    completedAt:
      status === 'completed'
        ? (prevCompletedAt || incoming.completedAt || incoming.lastPlayedAt).slice(0, 64)
        : null,
  };
}

export function buildSignatureFromPublicChallenge(
  challenge: DynamicChallengePublic,
  solutionBreakdown?: DynamicSolutionBreakdown | null
): EncounterScenarioSignature {
  return buildScenarioSignature({
    id: challenge.challengeId || challenge.sessionId,
    difficulty: normalizeDifficulty(challenge.difficulty),
    domain: challenge.domain || 'Security Operations',
    title: challenge.title || 'Untitled Challenge',
    briefing: challenge.briefing,
    objective: challenge.objective,
    evidence: Array.isArray(challenge.evidence) ? challenge.evidence : [],
    rootCause: solutionBreakdown?.rootCause ?? null,
    expectedAnswer: solutionBreakdown?.correctSolution ?? null,
    remediationSteps: solutionBreakdown?.remediationSteps ?? null,
    containmentSteps: solutionBreakdown?.containmentSteps ?? null,
    defensiveRecommendations: solutionBreakdown?.defensiveRecommendations ?? null,
    seenAt: challenge.generatedAt,
  });
}

export function buildSignatureFromFirestoreChallengeDoc(
  raw: Record<string, unknown>,
  fallbackId: string
): EncounterScenarioSignature | null {
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const objective = typeof raw.objective === 'string' ? raw.objective.trim() : '';
  if (!title && !objective) return null;
  const challengeId =
    typeof raw.challengeId === 'string' && raw.challengeId.trim()
      ? raw.challengeId.trim()
      : fallbackId;
  const domain =
    typeof raw.domain === 'string' && raw.domain.trim()
      ? raw.domain.trim()
      : 'Security Operations';
  const briefing = typeof raw.briefing === 'string' ? raw.briefing : '';
  const evidence = Array.isArray(raw.evidence)
    ? (raw.evidence.filter(
        (item) => item && typeof item === 'object' && typeof (item as { content?: unknown }).content === 'string'
      ) as FingerprintEvidenceLike[])
    : [];
  const sb =
    raw.solutionBreakdown && typeof raw.solutionBreakdown === 'object'
      ? (raw.solutionBreakdown as Partial<DynamicSolutionBreakdown>)
      : null;

  return buildScenarioSignature({
    id: challengeId,
    difficulty: normalizeDifficulty(raw.difficulty),
    domain,
    title: title || 'Untitled Challenge',
    briefing,
    objective,
    evidence,
    rootCause: typeof sb?.rootCause === 'string' ? sb.rootCause : null,
    expectedAnswer: typeof sb?.correctSolution === 'string' ? sb.correctSolution : null,
    remediationSteps: Array.isArray(sb?.remediationSteps) ? sb.remediationSteps : null,
    containmentSteps: Array.isArray(sb?.containmentSteps) ? sb.containmentSteps : null,
    defensiveRecommendations: Array.isArray(sb?.defensiveRecommendations)
      ? sb.defensiveRecommendations
      : null,
    seenAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : undefined,
  });
}

function parseEncounterEntriesFromDoc(data: unknown): EncounterScenarioSignature[] {
  if (!data || typeof data !== 'object') return [];
  const entries = (data as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) return [];
  return entries
    .map((item) => sanitizeEncounterSignature(item))
    .filter((item): item is EncounterScenarioSignature => Boolean(item));
}

export async function loadEncounterHistoryFromFirestore(
  user: User
): Promise<EncounterScenarioSignature[]> {
  if (!isActiveAuthenticatedUser(user)) return [];
  const docPath = `users/${user.uid}/private/encounterHistory`;
  try {
    const snap = await runWithFreshAuthTokenRetry(user, () =>
      getDoc(doc(db, 'users', user.uid, 'private', 'encounterHistory'))
    );
    if (!snap.exists() || !isActiveAuthenticatedUser(user)) return [];
    return mergeEncounterSignatures(
      [],
      parseEncounterEntriesFromDoc(snap.data()),
      MAX_ENCOUNTER_HISTORY_ENTRIES
    );
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return [];
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.GET, docPath, { tokenEmailVerifiedClaim });
  }
}

export async function recordEncounterSignaturesInFirestore(
  user: User,
  incoming: EncounterScenarioSignature[]
): Promise<EncounterScenarioSignature[]> {
  if (!isActiveAuthenticatedUser(user)) return [];
  const validIncoming = incoming
    .map((s) => sanitizeEncounterSignature(s))
    .filter((s): s is EncounterScenarioSignature => Boolean(s));
  if (validIncoming.length === 0) return [];

  const docPath = `users/${user.uid}/private/encounterHistory`;
  const encounterRef = doc(db, 'users', user.uid, 'private', 'encounterHistory');

  try {
    return await runWithFreshAuthTokenRetry(user, () =>
      runTransaction(db, async (tx) => {
        const snap = await tx.get(encounterRef);
        const rawEntries = snap.exists() && Array.isArray((snap.data() as { entries?: unknown })?.entries)
          ? ((snap.data() as { entries: unknown[] }).entries)
          : [];
        const rawExistingCount = rawEntries.length;
        const existingEntries = snap.exists() ? parseEncounterEntriesFromDoc(snap.data()) : [];
        const merged = mergeEncounterSignatures(
          existingEntries,
          validIncoming,
          MAX_ENCOUNTER_HISTORY_ENTRIES
        );
        const unchanged =
          snap.exists() &&
          merged.length === existingEntries.length &&
          JSON.stringify(merged) === JSON.stringify(existingEntries);
        if (unchanged) {
          return existingEntries;
        }
        // Honor monotonic encounterHistory rule (never shrink below existing raw count unless at sliding cap)
        if (
          snap.exists() &&
          rawExistingCount > 0 &&
          merged.length < rawExistingCount &&
          merged.length < MAX_ENCOUNTER_HISTORY_ENTRIES
        ) {
          return existingEntries;
        }
        if (!snap.exists()) {
          tx.set(encounterRef, {
            uid: user.uid,
            entries: merged,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.update(encounterRef, {
            entries: merged,
            updatedAt: serverTimestamp(),
          });
        }
        return merged;
      })
    );
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return [];
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.WRITE, docPath, { tokenEmailVerifiedClaim });
  }
}

const SAVED_CHALLENGE_ALLOWED_KEYS = new Set([
  'uid', 'challengeId', 'incidentId', 'title', 'domain', 'difficulty', 'severity',
  'environment', 'maxScore', 'source', 'status', 'solved', 'gaveUp', 'solutionUnlocked',
  'bestScore', 'bestScorePercent', 'attemptsCount', 'maxAttempts', 'replayCount',
  'hintsRevealed', 'favorite', 'hasDraft', 'generatedAt', 'lastPlayedAt', 'completedAt',
  'briefing', 'objective', 'lastSubmittedAnswer', 'evidence', 'topology',
  'recommendedReportSections', 'investigationFields', 'passingScorePercent', 'isLegacyFreeText',
  'revealedHints', 'draftState', 'replayDraftState', 'latestEvaluation',
  'solutionBreakdown', 'attemptHistory', 'sealedScenario', 'completionProof',
  'version', 'createdAt', 'updatedAt',
]);

const SAVED_CHALLENGE_CORE_REQUIRED_KEYS = [
  'uid', 'challengeId', 'title', 'domain', 'difficulty', 'status', 'solved',
  'bestScore', 'attemptsCount', 'createdAt', 'updatedAt',
];

type SavedChallengeDiagStage =
  | 'get'
  | 'create'
  | 'update_unfinished'
  | 'update_completed'
  | 'backfill'
  | 'draft'
  | 'replay_draft'
  | 'hints'
  | 'favorite'
  | 'replay';

const SAVED_CHALLENGE_COMPLETED_ALLOWED_UPDATE_KEYS = new Set([
  'favorite',
  'replayCount',
  'lastPlayedAt',
  'bestScore',
  'bestScorePercent',
  'draftState',
  'hasDraft',
  'sealedScenario',
  'completionProof',
  'updatedAt',
]);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function isRuleInt(val: unknown, min: number, max: number): boolean {
  return typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max;
}

function isRuleString(val: unknown, min: number, max: number): boolean {
  return typeof val === 'string' && val.length >= min && val.length <= max;
}

function diagnoseSavedChallengeRuleFailure(params: {
  stage: SavedChallengeDiagStage;
  userId: string;
  challengeId: string;
  existingData: Record<string, unknown> | null;
  payload: Record<string, unknown> | null;
}): { detailTag: string; violations: string[]; existingKeys: string[]; payloadKeys: string[] } {
  const { stage, userId, challengeId, existingData, payload } = params;
  const existingKeys = existingData ? Object.keys(existingData) : [];
  const payloadKeys = payload ? Object.keys(payload) : [];
  const violations: string[] = [];

  if (stage === 'get') {
    if (!VALID_SAVED_CHALLENGE_ID_REGEX.test(challengeId)) violations.push('invalid_challengeId');
    return {
      detailTag: violations.length > 0 ? `get:${violations[0]}` : 'get',
      violations,
      existingKeys,
      payloadKeys,
    };
  }

  const mergedDoc: Record<string, unknown> = {
    ...(existingData ?? {}),
    ...(payload ?? {}),
  };
  const mergedKeys = Object.keys(mergedDoc);
  const unknownKeys = mergedKeys.filter((k) => !SAVED_CHALLENGE_ALLOWED_KEYS.has(k));
  if (unknownKeys.length > 0) violations.push(`unknown_keys:${unknownKeys.slice(0, 3).join(',')}`);
  const missingCore = SAVED_CHALLENGE_CORE_REQUIRED_KEYS.filter((k) => !(k in mergedDoc));
  if (missingCore.length > 0) violations.push(`missing_core:${missingCore.slice(0, 3).join(',')}`);
  if (mergedDoc.uid !== userId) violations.push('uid_mismatch');
  if (mergedDoc.challengeId !== challengeId) violations.push('challengeId_mismatch');
  if (existingData && !('createdAt' in existingData)) violations.push('missing_createdAt');
  if (
    existingData &&
    existingData.createdAt !== undefined &&
    !(existingData.createdAt instanceof Timestamp) &&
    typeof (existingData.createdAt as { toDate?: unknown } | null)?.toDate !== 'function'
  ) {
    violations.push('invalid_createdAt_type');
  }
  if (payload && !('updatedAt' in payload)) {
    violations.push('missing_updatedAt');
  }

  // Validate all optional/core field types & bounds from isValidSavedChallenge
  if ('incidentId' in mergedDoc && !isRuleString(mergedDoc.incidentId, 1, 80)) {
    violations.push('invalid_incidentId');
  }
  if (!isRuleString(mergedDoc.title, 1, 240)) violations.push('invalid_title');
  if (!isRuleString(mergedDoc.domain, 1, 120)) violations.push('invalid_domain');
  if (!['Easy', 'Medium', 'Hard', 'Expert'].includes(String(mergedDoc.difficulty))) {
    violations.push('invalid_difficulty');
  }
  if (
    'severity' in mergedDoc &&
    !['Low', 'Medium', 'High', 'Critical'].includes(String(mergedDoc.severity))
  ) {
    violations.push('invalid_severity');
  }
  if ('environment' in mergedDoc && !isRuleString(mergedDoc.environment, 1, 360)) {
    violations.push('invalid_environment');
  }
  if ('maxScore' in mergedDoc && !isRuleInt(mergedDoc.maxScore, 250, 5000)) {
    violations.push('invalid_maxScore');
  }
  if (
    'source' in mergedDoc &&
    mergedDoc.source !== 'live_generated' &&
    mergedDoc.source !== 'offline_practice'
  ) {
    violations.push('invalid_source');
  }
  if (mergedDoc.status !== 'unfinished' && mergedDoc.status !== 'completed') {
    violations.push('invalid_status');
  }
  if (typeof mergedDoc.solved !== 'boolean') violations.push('invalid_solved');
  if ('gaveUp' in mergedDoc && typeof mergedDoc.gaveUp !== 'boolean') {
    violations.push('invalid_gaveUp');
  }
  if ('solutionUnlocked' in mergedDoc && typeof mergedDoc.solutionUnlocked !== 'boolean') {
    violations.push('invalid_solutionUnlocked');
  }
  if (!isRuleInt(mergedDoc.bestScore, 0, 5000)) violations.push('invalid_bestScore');
  if ('bestScorePercent' in mergedDoc && !isRuleInt(mergedDoc.bestScorePercent, 0, 100)) {
    violations.push('invalid_bestScorePercent');
  }
  if (!isRuleInt(mergedDoc.attemptsCount, 0, 500)) violations.push('invalid_attemptsCount');
  if ('maxAttempts' in mergedDoc && !isRuleInt(mergedDoc.maxAttempts, 1, 10)) {
    violations.push('invalid_maxAttempts');
  }
  if ('replayCount' in mergedDoc && !isRuleInt(mergedDoc.replayCount, 0, 500)) {
    violations.push('invalid_replayCount');
  }
  if ('hintsRevealed' in mergedDoc && !isRuleInt(mergedDoc.hintsRevealed, 0, 3)) {
    violations.push('invalid_hintsRevealed');
  }
  if ('favorite' in mergedDoc && typeof mergedDoc.favorite !== 'boolean') {
    violations.push('invalid_favorite');
  }
  if ('hasDraft' in mergedDoc && typeof mergedDoc.hasDraft !== 'boolean') {
    violations.push('invalid_hasDraft');
  }
  if ('generatedAt' in mergedDoc && !isRuleString(mergedDoc.generatedAt, 1, 64)) {
    violations.push('invalid_generatedAt');
  }
  if ('lastPlayedAt' in mergedDoc && !isRuleString(mergedDoc.lastPlayedAt, 1, 64)) {
    violations.push('invalid_lastPlayedAt');
  }
  if (
    'completedAt' in mergedDoc &&
    mergedDoc.completedAt !== null &&
    !isRuleString(mergedDoc.completedAt, 0, 64)
  ) {
    violations.push('invalid_completedAt');
  }
  if ('briefing' in mergedDoc && !isRuleString(mergedDoc.briefing, 1, 16000)) {
    violations.push('invalid_briefing');
  }
  if ('objective' in mergedDoc && !isRuleString(mergedDoc.objective, 1, 4000)) {
    violations.push('invalid_objective');
  }
  if (
    'lastSubmittedAnswer' in mergedDoc &&
    mergedDoc.lastSubmittedAnswer !== null &&
    !isRuleString(mergedDoc.lastSubmittedAnswer, 0, 12000)
  ) {
    violations.push('invalid_lastSubmittedAnswer');
  }
  if (
    'evidence' in mergedDoc &&
    mergedDoc.evidence !== null &&
    (!Array.isArray(mergedDoc.evidence) ||
      mergedDoc.evidence.length > 12 ||
      (mergedDoc.evidence.length > 0 && !isPlainRecord(mergedDoc.evidence[0])))
  ) {
    violations.push('invalid_evidence');
  }
  if ('topology' in mergedDoc && mergedDoc.topology !== null && !isPlainRecord(mergedDoc.topology)) {
    violations.push('invalid_topology');
  }
  if (
    'recommendedReportSections' in mergedDoc &&
    mergedDoc.recommendedReportSections !== null &&
    (!Array.isArray(mergedDoc.recommendedReportSections) ||
      mergedDoc.recommendedReportSections.length > 10 ||
      (mergedDoc.recommendedReportSections.length > 0 &&
        !isRuleString(mergedDoc.recommendedReportSections[0], 0, 120)))
  ) {
    violations.push('invalid_recommendedReportSections');
  }
  if (
    'revealedHints' in mergedDoc &&
    mergedDoc.revealedHints !== null &&
    (!Array.isArray(mergedDoc.revealedHints) ||
      mergedDoc.revealedHints.length > 3 ||
      (mergedDoc.revealedHints.length > 0 && !isRuleString(mergedDoc.revealedHints[0], 0, 1000)))
  ) {
    violations.push('invalid_revealedHints');
  }
  if (
    'draftState' in mergedDoc &&
    mergedDoc.draftState !== null &&
    !isPlainRecord(mergedDoc.draftState)
  ) {
    violations.push('invalid_draftState');
  }
  if (
    'latestEvaluation' in mergedDoc &&
    mergedDoc.latestEvaluation !== null &&
    !isPlainRecord(mergedDoc.latestEvaluation)
  ) {
    violations.push('invalid_latestEvaluation');
  }
  if (
    mergedDoc.solutionBreakdown != null &&
    !(
      mergedDoc.status === 'completed' &&
      mergedDoc.solutionUnlocked === true &&
      isPlainRecord(mergedDoc.solutionBreakdown)
    )
  ) {
    violations.push('solutionBreakdown_locked');
  }
  if (
    'attemptHistory' in mergedDoc &&
    mergedDoc.attemptHistory !== null &&
    (!Array.isArray(mergedDoc.attemptHistory) ||
      mergedDoc.attemptHistory.length > 20 ||
      (mergedDoc.attemptHistory.length > 0 && !isPlainRecord(mergedDoc.attemptHistory[0])))
  ) {
    violations.push('invalid_attemptHistory');
  }
  if (
    'sealedScenario' in mergedDoc &&
    mergedDoc.sealedScenario !== null &&
    !isRuleString(mergedDoc.sealedScenario, 0, 65536)
  ) {
    violations.push('invalid_sealedScenario');
  }
  if (
    'completionProof' in mergedDoc &&
    mergedDoc.completionProof !== null &&
    !isRuleString(mergedDoc.completionProof, 0, 160)
  ) {
    violations.push('invalid_completionProof');
  }
  if ('version' in mergedDoc && mergedDoc.version !== null && !isRuleInt(mergedDoc.version, 1, 10)) {
    violations.push('invalid_version');
  }
  if (
    stage === 'update_unfinished' &&
    existingData &&
    existingData.status !== 'unfinished'
  ) {
    violations.push(`unexpected_status:${String(existingData.status)}`);
  }
  if (existingData && existingData.status === 'completed' && payload) {
    const disallowed = Object.keys(payload).filter(
      (k) => !SAVED_CHALLENGE_COMPLETED_ALLOWED_UPDATE_KEYS.has(k)
    );
    if (disallowed.length > 0) {
      violations.push(`completed_disallowed_keys:${disallowed.slice(0, 3).join(',')}`);
    }
    if (
      'bestScore' in payload &&
      typeof existingData.bestScore === 'number' &&
      typeof payload.bestScore === 'number' &&
      payload.bestScore < existingData.bestScore
    ) {
      violations.push('bestScore_regression');
    }
    if (
      'bestScorePercent' in payload &&
      typeof existingData.bestScorePercent === 'number' &&
      typeof payload.bestScorePercent === 'number' &&
      payload.bestScorePercent < existingData.bestScorePercent
    ) {
      violations.push('bestScorePercent_regression');
    }
    if (
      'sealedScenario' in payload &&
      typeof existingData.sealedScenario === 'string' &&
      existingData.sealedScenario.length > 0 &&
      payload.sealedScenario !== existingData.sealedScenario
    ) {
      violations.push('sealedScenario_overwrite');
    }
    if (
      'completionProof' in payload &&
      typeof existingData.completionProof === 'string' &&
      existingData.completionProof.length > 0 &&
      payload.completionProof !== existingData.completionProof
    ) {
      violations.push('completionProof_overwrite');
    }
  }

  const detailTag =
    violations.length > 0 ? `${stage}:${violations[0]}` : stage;
  return { detailTag, violations, existingKeys, payloadKeys };
}

export async function saveChallengeToFirestore(
  user: User,
  params: {
    challenge: DynamicChallengePublic;
    summary?: SavedChallengeSummary | null;
    draftState?: SavedInvestigationDraft | null;
    expectedDraftRevision?: number;
    latestEvaluation?: DynamicChallengeEvaluation | null;
    lastSubmittedAnswer?: string | null;
    solutionBreakdown?: DynamicSolutionBreakdown | null;
    attemptHistory?: SavedChallengeAttemptRecord[];
    completionProof?: string | null;
    isNewCreation?: boolean;
  }
): Promise<FirestoreWriteResult> {
  if (!isActiveAuthenticatedUser(user)) {
    return { ok: false, status: 'auth_changed', message: 'Authentication state changed before saving.' };
  }
  if (!isSelectionBasedFirestoreChallenge(params.challenge as unknown as Record<string, unknown>)) {
    return { ok: false, status: 'skipped_invalid', message: 'Challenge format is not eligible for cloud save.' };
  }
  const rawId = params.challenge.challengeId || params.summary?.challengeId;
  if (!rawId) {
    return { ok: false, status: 'skipped_invalid', message: 'Missing challenge identifier.' };
  }
  const challengeId = toSafeChallengeDocId(rawId);
  if (!challengeId) {
    return { ok: false, status: 'skipped_invalid', message: 'Invalid challenge identifier.' };
  }

  const docPath = `users/${user.uid}/savedChallenges/${challengeId}`;
  const docRef = doc(db, 'users', user.uid, 'savedChallenges', challengeId);

  let shouldRecordEncounter = false;
  let encounterSolution: DynamicSolutionBreakdown | null = null;
  let dynamicMetadataToSync: DynamicActivityMetadataFields | null = null;
  const txDiag: {
    stage: 'get' | 'create' | 'update_unfinished' | 'update_completed';
    existingData: Record<string, unknown> | null;
    payload: Record<string, unknown> | null;
  } = {
    stage: 'get',
    existingData: null,
    payload: null,
  };

  const executeSaveTransaction = async (includeTopLevelProof: boolean): Promise<FirestoreWriteResult> => {
    return runTransaction(db, async (tx): Promise<FirestoreWriteResult> => {
      txDiag.stage = 'get';
      const tombstoneRef = doc(db, 'users', user.uid, 'private', 'deletedChallenges');
      const [existingSnap, tombstoneSnap] = await Promise.all([
        tx.get(docRef),
        tx.get(tombstoneRef),
      ]);
      // Prevent stale clients/tabs from recreating OR mutating any deleted/tombstoned challenge.
      // Fail closed if the tombstone ledger cannot be read so deletions are never bypassed.
      if (tombstoneSnap.exists()) {
        const rawDeleted = (tombstoneSnap.data() as { deletedIds?: unknown }).deletedIds;
        if (Array.isArray(rawDeleted) && rawDeleted.includes(challengeId)) {
          return { ok: false, status: 'deleted', message: 'This challenge has been permanently deleted.' };
        }
      }

      const nowIso = new Date().toISOString();
      const s = params.summary;
      const ch = params.challenge;
      const evalObj = params.latestEvaluation ?? null;
      const incomingProof =
        typeof params.completionProof === 'string' && params.completionProof.trim()
          ? params.completionProof.trim().slice(0, 160)
          : typeof evalObj?.completionProof === 'string' && evalObj.completionProof.trim()
          ? evalObj.completionProof.trim().slice(0, 160)
          : null;
      const incomingSealed =
        typeof ch.sealedScenario === 'string' && ch.sealedScenario.trim()
          ? ch.sealedScenario.trim().slice(0, 65_536)
          : null;

      const incomingStatus: 'unfinished' | 'completed' =
        s?.status === 'completed' ||
        Boolean(evalObj && (evalObj.completed || evalObj.gaveUp || evalObj.canRetry === false))
          ? 'completed'
          : 'unfinished';

      const existingData = existingSnap.exists()
        ? (existingSnap.data() as Record<string, unknown>)
        : null;
      txDiag.existingData = existingData;

      const existingDraft = existingData ? resolveEffectiveSavedDraft(existingData) : null;
      const existingDraftRev = getFirestoreDraftRevision(existingDraft);
      const incomingDraftProvided = params.draftState !== undefined && params.draftState !== null;
      const incomingDraft = incomingDraftProvided
        ? sanitizeDraftForFirestore(params.draftState, nowIso)
        : null;
      const incomingDraftTs = incomingDraft?.updatedAt ? Date.parse(incomingDraft.updatedAt) : NaN;
      const existingDraftTs = existingDraft?.updatedAt ? Date.parse(existingDraft.updatedAt) : NaN;
      const rawExpectedRev =
        params.expectedDraftRevision !== undefined
          ? params.expectedDraftRevision
          : incomingDraft?.revision;
      const hasExpectedRev =
        typeof rawExpectedRev === 'number' &&
        Number.isInteger(rawExpectedRev) &&
        rawExpectedRev >= 0;
      const isDraftStaleConflict = Boolean(
        existingData &&
          incomingDraft &&
          existingDraft &&
          ((hasExpectedRev && rawExpectedRev < existingDraftRev) ||
            (!hasExpectedRev &&
              existingDraftRev > 0 &&
              Number.isFinite(existingDraftTs) &&
              Number.isFinite(incomingDraftTs) &&
              existingDraftTs > incomingDraftTs))
      );

      if (existingData && existingData.status === 'completed') {
        // Terminal State Locking: update only allowed metadata fields, monotonic best scores, & strictly missing one-time seal/proof
        const prevReplay = clampInt(existingData.replayCount, 0, 500, 0);
        const nextReplay = Math.max(prevReplay, clampInt(s?.replayCount, 0, 500, prevReplay));
        const prevFavorite = Boolean(existingData.favorite);
        const hasFavoriteChange = typeof s?.favorite === 'boolean' && s.favorite !== prevFavorite;
        const hasReplayChange = nextReplay !== prevReplay;
        const docMaxScore = clampInt(existingData.maxScore, 250, 5000, clampInt(ch.maxScore, 250, 5000, 1000));
        const prevBestScore = clampInt(existingData.bestScore, 0, 5000, 0);
        const hasExplicitBestPct =
          typeof existingData.bestScorePercent === 'number' &&
          Number.isInteger(existingData.bestScorePercent) &&
          existingData.bestScorePercent >= 0 &&
          existingData.bestScorePercent <= 100;
        const rawExistingBestPct = hasExplicitBestPct ? (existingData.bestScorePercent as number) : 0;
        const prevDerivedBestPct = deriveDocBestScorePercent(existingData, docMaxScore, prevBestScore);
        const evalScore = evalObj && !evalObj.gaveUp ? clampInt(evalObj.score, 0, 5000, 0) : 0;
        const evalPct =
          evalObj && !evalObj.gaveUp
            ? clampInt(
                typeof evalObj.scorePercent === 'number' && Number.isFinite(evalObj.scorePercent)
                  ? evalObj.scorePercent
                  : evalScore > 0 && docMaxScore > 0
                  ? Math.round((evalScore / docMaxScore) * 100)
                  : 0,
                0,
                100,
                0
              )
            : 0;
        const historyBestPct = deriveDocBestScorePercent(
          { attemptHistory: params.attemptHistory ?? [] },
          docMaxScore,
          0
        );
        const isReplayPayload = Boolean(evalObj?.isReplay || evalObj?.unrankedPractice || ch.isReplay);
        const nextBestScore = Math.max(
          prevBestScore,
          clampInt(s?.bestScore, 0, 5000, 0),
          isReplayPayload ? 0 : evalScore
        );
        const nextBestScorePercent = Math.max(
          rawExistingBestPct,
          prevDerivedBestPct,
          clampInt(s?.bestScorePercent, 0, 100, 0),
          evalPct,
          historyBestPct
        );
        const hasBestScoreAdvance = nextBestScore > prevBestScore;
        const hasBestScorePercentAdvance =
          nextBestScorePercent > rawExistingBestPct ||
          (!hasExplicitBestPct && nextBestScorePercent > 0);
        const needsSealedBackfill =
          Boolean(incomingSealed) &&
          (typeof existingData.sealedScenario !== 'string' || !existingData.sealedScenario.trim());
        const needsProofBackfill =
          includeTopLevelProof &&
          Boolean(incomingProof) &&
          !readCompletionProofFromDoc(existingData);
        const explicitLastPlayed =
          typeof s?.lastPlayedAt === 'string' && s.lastPlayedAt.trim()
            ? s.lastPlayedAt.trim().slice(0, 64)
            : evalObj
            ? nowIso.slice(0, 64)
            : '';
        const prevLastPlayed = typeof existingData.lastPlayedAt === 'string' ? existingData.lastPlayedAt : '';
        const hasLastPlayedAdvance = Boolean(explicitLastPlayed && explicitLastPlayed > prevLastPlayed);
        const hasNonDraftUpdate =
          hasFavoriteChange ||
          hasReplayChange ||
          hasBestScoreAdvance ||
          hasBestScorePercentAdvance ||
          needsSealedBackfill ||
          needsProofBackfill ||
          hasLastPlayedAdvance;
        const hasDraftAdvance = Boolean(
          incomingDraft &&
            !isDraftStaleConflict &&
            (!existingDraft ||
              existingDraftRev === 0 ||
              hasExpectedRev ||
              !Number.isFinite(existingDraftTs) ||
              (Number.isFinite(incomingDraftTs) && incomingDraftTs >= existingDraftTs))
        );

        if (isDraftStaleConflict) {
          if (hasNonDraftUpdate) {
            txDiag.stage = 'update_completed';
            const metadataOnlyUpdate = {
              ...(hasFavoriteChange ? { favorite: s!.favorite } : {}),
              ...(hasReplayChange ? { replayCount: nextReplay } : {}),
              ...(hasBestScoreAdvance ? { bestScore: nextBestScore } : {}),
              ...(hasBestScorePercentAdvance ? { bestScorePercent: nextBestScorePercent } : {}),
              ...(hasLastPlayedAdvance ? { lastPlayedAt: explicitLastPlayed } : {}),
              ...(needsSealedBackfill ? { sealedScenario: incomingSealed } : {}),
              ...(needsProofBackfill ? { completionProof: incomingProof } : {}),
              updatedAt: serverTimestamp(),
            };
            txDiag.payload = metadataOnlyUpdate;
            tx.update(docRef, metadataOnlyUpdate);
          }
          return {
            ok: false,
            status: 'stale_conflict',
            draftPersisted: false,
            metadataPersisted: hasNonDraftUpdate,
            draftRevision: existingDraftRev,
            existingDraft: existingDraft ?? null,
            updatedAt: existingDraft?.updatedAt,
            message: 'A newer draft version exists in cloud storage. Your local edits were preserved.',
          };
        }

        if (!hasNonDraftUpdate && !hasDraftAdvance) {
          // Skip redundant write on completed challenge to avoid unnecessary Firestore writes
          return {
            ok: false,
            status: 'no_op',
            draftPersisted: false,
            metadataPersisted: false,
            draftRevision: existingDraftRev,
            message: 'No newer changes to save.',
          };
        }

        const nextDraftRevision = hasDraftAdvance
          ? Math.max(existingDraftRev, hasExpectedRev ? rawExpectedRev : 0) + 1
          : existingDraftRev;
        txDiag.stage = 'update_completed';
        const completedUpdate = {
          ...(hasFavoriteChange ? { favorite: s!.favorite } : {}),
          ...(hasReplayChange ? { replayCount: nextReplay } : {}),
          ...(hasBestScoreAdvance ? { bestScore: nextBestScore } : {}),
          ...(hasBestScorePercentAdvance ? { bestScorePercent: nextBestScorePercent } : {}),
          ...(hasDraftAdvance && incomingDraft
            ? {
                draftState: { ...incomingDraft, revision: nextDraftRevision },
                hasDraft: hasDraftContent(incomingDraft),
              }
            : {}),
          ...(hasLastPlayedAdvance ? { lastPlayedAt: explicitLastPlayed } : {}),
          ...(needsSealedBackfill ? { sealedScenario: incomingSealed } : {}),
          ...(needsProofBackfill ? { completionProof: incomingProof } : {}),
          updatedAt: serverTimestamp(),
        };
        txDiag.payload = completedUpdate;
        tx.update(docRef, completedUpdate);
        dynamicMetadataToSync = buildDynamicActivityMetadataFields({
          uid: user.uid,
          challengeId,
          title:
            typeof existingData.title === 'string' && existingData.title
              ? existingData.title
              : s?.title || ch.title || 'Untitled Challenge',
          domain:
            typeof existingData.domain === 'string' && existingData.domain
              ? existingData.domain
              : s?.domain || ch.domain || 'Security Operations',
          difficulty:
            typeof existingData.difficulty === 'string' && existingData.difficulty
              ? existingData.difficulty
              : s?.difficulty ?? ch.difficulty,
          status: 'completed',
          solved: Boolean(existingData.solved),
          gaveUp: Boolean(existingData.gaveUp),
          bestScore: nextBestScore,
          bestScorePercent: nextBestScorePercent,
          attemptsCount: clampInt(existingData.attemptsCount, 0, 500, 0),
          replayCount: nextReplay,
          lastPlayedAt: hasLastPlayedAdvance ? explicitLastPlayed : prevLastPlayed || nowIso,
        });
        if (incomingDraft && !hasDraftAdvance) {
          return {
            ok: true,
            status: 'metadata_only',
            draftPersisted: false,
            metadataPersisted: true,
            draftRevision: existingDraftRev,
            existingDraft: existingDraft ?? null,
            updatedAt: existingDraft?.updatedAt,
            message: 'Challenge metadata updated, but draft was not modified.',
          };
        }
        return {
          ok: true,
          status: 'written',
          ...(hasDraftAdvance
            ? {
                draftPersisted: true,
                metadataPersisted: hasNonDraftUpdate,
                draftRevision: nextDraftRevision,
                updatedAt: incomingDraft?.updatedAt,
              }
            : { metadataPersisted: true }),
        };
      }

      const rawSolution = params.solutionBreakdown ?? evalObj?.solutionBreakdown ?? null;
      const incomingRevealedHints = (Array.isArray(ch.revealedHints) ? ch.revealedHints : [])
        .filter((h): h is string => typeof h === 'string')
        .slice(0, 3)
        .map((h) => h.slice(0, 1000));

      const docMaxScore = clampInt(s?.maxScore ?? ch.maxScore, 250, 5000, 1000);
      const evalScore = evalObj && !evalObj.gaveUp ? clampInt(evalObj.score, 0, 5000, 0) : 0;
      const evalScorePct =
        evalObj && !evalObj.gaveUp
          ? clampInt(
              typeof evalObj.scorePercent === 'number' && Number.isFinite(evalObj.scorePercent)
                ? evalObj.scorePercent
                : evalScore > 0 && docMaxScore > 0
                ? Math.round((evalScore / docMaxScore) * 100)
                : 0,
              0,
              100,
              0
            )
          : 0;
      const historyBestPct = deriveDocBestScorePercent(
        { attemptHistory: params.attemptHistory ?? [] },
        docMaxScore,
        0
      );

      const merged = mergeSavedChallengeDocMonotonically(existingData, {
        status: incomingStatus,
        solved: Boolean(s?.solved ?? evalObj?.correct),
        gaveUp: Boolean(s?.gaveUp ?? evalObj?.gaveUp),
        solutionUnlocked: Boolean(s?.solutionUnlocked || rawSolution),
        bestScore: Math.max(s?.bestScore ?? 0, evalScore),
        bestScorePercent: Math.max(s?.bestScorePercent ?? 0, evalScorePct, historyBestPct),
        attemptsCount: s?.attemptsCount ?? ch.attemptsUsed ?? evalObj?.attemptsUsed ?? 0,
        replayCount: clampInt(s?.replayCount, 0, 500, 0),
        hintsRevealed: s?.hintsRevealed ?? ch.hintsRevealed ?? 0,
        revealedHints: incomingRevealedHints,
        favorite: typeof s?.favorite === 'boolean' ? s.favorite : undefined,
        lastPlayedAt: (s?.lastPlayedAt || nowIso).slice(0, 64),
        completedAt: s?.completedAt ?? null,
      });

      const prevSealed =
        typeof existingData?.sealedScenario === 'string' && existingData.sealedScenario.trim()
          ? existingData.sealedScenario
          : null;
      const prevTopLevelProof =
        typeof existingData?.completionProof === 'string' && existingData.completionProof.trim()
          ? existingData.completionProof
          : null;
      const prevAnyProof = readCompletionProofFromDoc(existingData);

      const safeSolutionBreakdown =
        merged.status === 'completed' && merged.solutionUnlocked && rawSolution
          ? stripUndefinedDeep(rawSolution)
          : merged.status === 'completed' && merged.solutionUnlocked && existingData?.solutionBreakdown
            ? existingData.solutionBreakdown
            : null;

      let draftStateToPersist: SavedInvestigationDraft | null | undefined;
      let persistedDraftRevision: number | undefined;
      let draftPersisted = false;

      if (params.draftState === null) {
        draftStateToPersist = null;
        draftPersisted = true;
      } else if (incomingDraft) {
        if (!isDraftStaleConflict) {
          const nextDraftRevision = Math.max(existingDraftRev, hasExpectedRev ? rawExpectedRev : 0) + 1;
          draftStateToPersist = {
            ...incomingDraft,
            revision: nextDraftRevision,
          };
          persistedDraftRevision = nextDraftRevision;
          draftPersisted = true;
        } else {
          // Preserve existing higher-revision draft instead of overwriting it
          draftStateToPersist = undefined;
          persistedDraftRevision = existingDraftRev;
          draftPersisted = false;
        }
      } else {
        draftStateToPersist = undefined;
      }

      const effectiveDraftForFlag =
        draftStateToPersist !== undefined ? draftStateToPersist : existingDraft;
      const hasDraft = Boolean(s?.hasDraft || hasDraftContent(effectiveDraftForFlag));

      const lastSubmittedAnswer =
        typeof params.lastSubmittedAnswer === 'string'
          ? params.lastSubmittedAnswer.slice(0, 12000)
          : typeof existingData?.lastSubmittedAnswer === 'string'
          ? existingData.lastSubmittedAnswer.slice(0, 12000)
          : null;

      const prevHistory = Array.isArray(existingData?.attemptHistory)
        ? (existingData.attemptHistory as SavedChallengeAttemptRecord[])
        : [];
      const incomingHistory = Array.isArray(params.attemptHistory) ? params.attemptHistory : [];
      const attemptHistory = stripUndefinedDeep(
        (incomingHistory.length >= prevHistory.length ? incomingHistory : prevHistory).slice(-20)
      );

      const effectiveSealed = prevSealed ?? incomingSealed;
      const effectiveProof = prevAnyProof ?? incomingProof;

      const baseLatestEval = evalObj
        ? (stripUndefinedDeep(evalObj) as unknown as Record<string, unknown>)
        : existingData?.latestEvaluation &&
          typeof existingData.latestEvaluation === 'object' &&
          !Array.isArray(existingData.latestEvaluation)
        ? (existingData.latestEvaluation as Record<string, unknown>)
        : null;
      const latestEvaluationWithProof =
        baseLatestEval && effectiveProof
          ? { ...baseLatestEval, completionProof: effectiveProof }
          : baseLatestEval;

      if (!existingData) {
        const incidentId =
          (s?.incidentId || ch.incidentId || `INC-${challengeId.slice(0, 6).toUpperCase()}`).slice(
            0,
            80
          ) || 'INC-001';
        const title =
          (s?.title || ch.title || 'Untitled Challenge').slice(0, 240) || 'Untitled Challenge';
        const domain =
          (s?.domain || ch.domain || 'Security Operations').slice(0, 120) || 'Security Operations';
        const environment =
          (s?.environment || ch.environment || 'Enterprise Production Network').slice(0, 360) ||
          'Enterprise Production Network';
        const briefing =
          (ch.briefing || 'Incident briefing available in workspace.').slice(0, 16000) ||
          'Incident briefing.';
        const objective =
          (
            ch.objective || 'Investigate the incident evidence and provide root cause and remediation.'
          ).slice(0, 4000) || 'Investigate the incident.';
        const evidence = stripUndefinedDeep(
          (Array.isArray(ch.evidence) ? ch.evidence : []).slice(0, 12)
        );
        const topology = ch.topology ? stripUndefinedDeep(ch.topology) : null;
        const recommendedReportSections = Array.isArray(ch.recommendedReportSections)
          ? ch.recommendedReportSections
              .filter((x): x is string => typeof x === 'string')
              .slice(0, 10)
              .map((x) => x.slice(0, 120))
          : [];

        const createPayload = fitSavedChallengePayloadWithinLimit({
          uid: user.uid,
          challengeId,
          incidentId,
          title,
          domain,
          difficulty: normalizeDifficulty(s?.difficulty ?? ch.difficulty),
          severity: normalizeSeverity(s?.severity ?? ch.severity),
          environment,
          maxScore: clampInt(s?.maxScore ?? ch.maxScore, 250, 5000, 1000),
          source:
            s?.source === 'offline_practice' || ch.isOfflinePractice || ch.servedFromFallbackPool
              ? 'offline_practice'
              : 'live_generated',
          status: merged.status,
          solved: merged.solved,
          gaveUp: merged.gaveUp,
          solutionUnlocked: merged.solutionUnlocked,
          bestScore: merged.bestScore,
          bestScorePercent: merged.bestScorePercent,
          attemptsCount: merged.attemptsCount,
          maxAttempts: clampInt(s?.maxAttempts ?? ch.maxAttempts, 1, 10, 3),
          replayCount: merged.replayCount,
          hintsRevealed: merged.hintsRevealed,
          favorite: merged.favorite,
          hasDraft,
          generatedAt: (s?.generatedAt || ch.generatedAt || nowIso).slice(0, 64),
          lastPlayedAt: merged.lastPlayedAt,
          completedAt: merged.completedAt,
          briefing,
          objective,
          lastSubmittedAnswer,
          evidence,
          topology,
          recommendedReportSections,
          ...(Array.isArray(ch.investigationFields) && ch.investigationFields.length > 0
            ? { investigationFields: stripUndefinedDeep(ch.investigationFields.slice(0, 10)) }
            : {}),
          ...(typeof ch.passingScorePercent === 'number'
            ? { passingScorePercent: clampInt(ch.passingScorePercent, 50, 100, 80) }
            : {}),
          revealedHints: merged.revealedHints,
          draftState: draftStateToPersist ?? null,
          latestEvaluation: latestEvaluationWithProof,
          solutionBreakdown: safeSolutionBreakdown,
          attemptHistory,
          ...(effectiveSealed ? { sealedScenario: effectiveSealed } : {}),
          ...(includeTopLevelProof && effectiveProof ? { completionProof: effectiveProof } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        txDiag.stage = 'create';
        txDiag.payload = createPayload;
        tx.set(docRef, createPayload);
      } else {
        const existingStaticBytes = estimateUtf8ByteLength({
          briefing: existingData.briefing,
          objective: existingData.objective,
          evidence: existingData.evidence,
          topology: existingData.topology,
          sealedScenario: existingData.sealedScenario,
        });
        const remainingBudget = Math.max(
          120_000,
          MAX_SAFE_FIRESTORE_DOC_BYTES - existingStaticBytes
        );
        const updatePayload = fitSavedChallengePayloadWithinLimit({
          status: merged.status,
          solved: merged.solved,
          gaveUp: merged.gaveUp,
          solutionUnlocked: merged.solutionUnlocked,
          bestScore: merged.bestScore,
          bestScorePercent: merged.bestScorePercent,
          attemptsCount: merged.attemptsCount,
          replayCount: merged.replayCount,
          hintsRevealed: merged.hintsRevealed,
          favorite: merged.favorite,
          hasDraft,
          lastPlayedAt: merged.lastPlayedAt,
          completedAt: merged.completedAt,
          lastSubmittedAnswer,
          revealedHints: merged.revealedHints,
          ...(draftStateToPersist !== undefined ? { draftState: draftStateToPersist } : {}),
          latestEvaluation: latestEvaluationWithProof,
          solutionBreakdown: safeSolutionBreakdown,
          attemptHistory,
          ...((!prevSealed || (existingData.status === 'unfinished' && incomingSealed !== prevSealed)) &&
          incomingSealed
            ? { sealedScenario: incomingSealed }
            : {}),
          ...(includeTopLevelProof && !prevTopLevelProof && incomingProof
            ? { completionProof: incomingProof }
            : {}),
          updatedAt: serverTimestamp(),
        }, remainingBudget);
        txDiag.stage = 'update_unfinished';
        txDiag.payload = updatePayload;
        tx.update(docRef, updatePayload);
      }

      if (!existingData || merged.status === 'completed') {
        shouldRecordEncounter = true;
        encounterSolution =
          (safeSolutionBreakdown as DynamicSolutionBreakdown | null) ?? rawSolution ?? null;
      }

      dynamicMetadataToSync = buildDynamicActivityMetadataFields({
        uid: user.uid,
        challengeId,
        title:
          (typeof existingData?.title === 'string' && existingData.title
            ? existingData.title
            : s?.title || ch.title || 'Untitled Challenge'),
        domain:
          (typeof existingData?.domain === 'string' && existingData.domain
            ? existingData.domain
            : s?.domain || ch.domain || 'Security Operations'),
        difficulty:
          (typeof existingData?.difficulty === 'string' && existingData.difficulty
            ? existingData.difficulty
            : s?.difficulty ?? ch.difficulty),
        status: merged.status,
        solved: merged.solved,
        gaveUp: merged.gaveUp,
        bestScore: merged.bestScore,
        bestScorePercent: merged.bestScorePercent,
        attemptsCount: merged.attemptsCount,
        replayCount: merged.replayCount,
        lastPlayedAt: merged.lastPlayedAt,
      });

      if (isDraftStaleConflict) {
        return {
          ok: false,
          status: 'stale_conflict',
          draftPersisted: false,
          metadataPersisted: true,
          draftRevision: existingDraftRev,
          existingDraft: existingDraft ?? null,
          updatedAt: existingDraft?.updatedAt,
          message: 'A newer draft version exists in cloud storage. Your local edits were preserved.',
        };
      }

      if (incomingDraftProvided && !draftPersisted) {
        return {
          ok: false,
          status: 'metadata_only',
          draftPersisted: false,
          metadataPersisted: true,
          ...(existingDraft ? { draftRevision: existingDraftRev, existingDraft } : {}),
          message: 'Challenge metadata was updated, but your draft changes were not persisted.',
        };
      }

      return {
        ok: true,
        status: 'written',
        metadataPersisted: true,
        draftPersisted: Boolean(draftPersisted),
        ...(draftPersisted
          ? {
              ...(typeof persistedDraftRevision === 'number'
                ? { draftRevision: persistedDraftRevision }
                : {}),
              ...(draftStateToPersist && draftStateToPersist.updatedAt
                ? { updatedAt: draftStateToPersist.updatedAt }
                : {}),
            }
          : {}),
      };
    });
  };

  let txResult: FirestoreWriteResult = { ok: false, status: 'skipped_invalid' };
  try {
    txResult = await runWithFreshAuthTokenRetry(user, () => executeSaveTransaction(true));
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) {
      return { ok: false, status: 'auth_changed', message: 'Signed out before cloud save finished.' };
    }
    let finalErr: unknown = err;
    let fallbackDetailSuffix = '';

    // Compatibility fallback: if live Firestore rules reject the newer top-level `completionProof`
    // field while every schema invariant passes, retry once storing completionProof inside
    // `latestEvaluation.completionProof` so completion progress and solution sync never stall.
    if (
      isFirestorePermissionError(err) &&
      txDiag.payload &&
      'completionProof' in txDiag.payload &&
      isActiveAuthenticatedUser(user)
    ) {
      const preDiag = diagnoseSavedChallengeRuleFailure({
        stage: txDiag.stage,
        userId: user.uid,
        challengeId,
        existingData: txDiag.existingData,
        payload: txDiag.payload,
      });
      if (preDiag.violations.length === 0) {
        try {
          txResult = await executeSaveTransaction(false);
          console.warn(
            'SavedChallenge cloud sync reconciled via latestEvaluation.completionProof compatibility fallback.'
          );
          finalErr = null;
        } catch (fallbackErr) {
          if (isSignedOutPermissionError(fallbackErr, user)) {
            return { ok: false, status: 'auth_changed', message: 'Signed out before cloud save finished.' };
          }
          finalErr = fallbackErr;
          fallbackDetailSuffix = ':no_proof_denied';
        }
      }
    }

    if (finalErr) {
      const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
      let detailTag: string | null = null;
      if (isFirestorePermissionError(finalErr)) {
        const diag = diagnoseSavedChallengeRuleFailure({
          stage: txDiag.stage,
          userId: user.uid,
          challengeId,
          existingData: txDiag.existingData,
          payload: txDiag.payload,
        });
        detailTag = `${diag.detailTag}${fallbackDetailSuffix}`;
        const mergedPreview = {
          ...(txDiag.existingData ?? {}),
          ...(txDiag.payload ?? {}),
        };
        console.error(
          'SavedChallenge Write Permission Diagnostics:',
          JSON.stringify({
            stage: txDiag.stage,
            challengeId: challengeId.slice(0, 8),
            violations: diag.violations,
            fallbackDetailSuffix,
            existingStatus: txDiag.existingData?.status ?? null,
            existingKeys: diag.existingKeys,
            payloadKeys: diag.payloadKeys,
            payloadBytes: txDiag.payload ? estimateUtf8ByteLength(txDiag.payload) : 0,
            mergedBytes: estimateUtf8ByteLength(mergedPreview),
            attemptHistoryLen: Array.isArray(mergedPreview.attemptHistory)
              ? mergedPreview.attemptHistory.length
              : 0,
            evidenceLen: Array.isArray(mergedPreview.evidence) ? mergedPreview.evidence.length : 0,
            hasSealed: typeof mergedPreview.sealedScenario === 'string' && mergedPreview.sealedScenario.length > 0,
            hasProof: Boolean(readCompletionProofFromDoc(mergedPreview)),
            hasSolution: Boolean(mergedPreview.solutionBreakdown && typeof mergedPreview.solutionBreakdown === 'object'),
          })
        );
      }
      throw toFirestoreSyncError(finalErr, OperationType.WRITE, docPath, {
        tokenEmailVerifiedClaim,
        detailTag,
      });
    }
  }

  // Persist/enrich encounter fingerprint in users/{uid}/private/encounterHistory independently
  // so challenge data is always saved first and any encounterHistory error reports its exact path.
  if (txResult.ok && shouldRecordEncounter && isActiveAuthenticatedUser(user)) {
    const rawSig = buildSignatureFromPublicChallenge(
      { ...params.challenge, challengeId },
      encounterSolution
    );
    const sanitizedSig = sanitizeEncounterSignature(rawSig);
    if (sanitizedSig) {
      await recordEncounterSignaturesInFirestore(user, [sanitizedSig]).catch((encErr) => {
        console.error('Encounter history sync warning:', encErr);
      });
    }
  }

  if (txResult.ok && dynamicMetadataToSync && isActiveAuthenticatedUser(user)) {
    const metadataSnapshot = dynamicMetadataToSync;
    await syncDynamicActivityMetadataToFirestore(user, metadataSnapshot).catch((metaErr) => {
      if (!isSignedOutPermissionError(metaErr, user)) {
        console.warn('Dynamic activity metadata summary sync skipped:', metaErr);
      }
    });
  }
  return txResult;
}

export interface FirestoreLibraryLoadResult {
  summaries: SavedChallengeSummary[];
  deletedIds: string[];
  purgedLegacyIds?: string[];
  hasSealedById: Record<string, boolean>;
  hasCompletionProofById: Record<string, boolean>;
  rawDocsById: Record<string, Record<string, unknown>>;
  encounterHistory?: EncounterScenarioSignature[];
}

export async function loadAllSavedChallengesWithTombstonesFromFirestore(
  user: User
): Promise<FirestoreLibraryLoadResult | null> {
  if (!isActiveAuthenticatedUser(user)) return null;
  const colPath = `users/${user.uid}/savedChallenges`;
  const tombstonePath = `users/${user.uid}/private/deletedChallenges`;
  const encounterPath = `users/${user.uid}/private/encounterHistory`;
  const tombstoneRef = doc(db, 'users', user.uid, 'private', 'deletedChallenges');
  const encounterRef = doc(db, 'users', user.uid, 'private', 'encounterHistory');

  const q = query(
    collection(db, 'users', user.uid, 'savedChallenges'),
    where('uid', '==', user.uid),
    limit(SAVED_CHALLENGE_LIBRARY_LIMIT)
  );

  // Run primary Challenge Library list with forced token refresh retry; isolate auxiliary private doc reads
  let snap;
  try {
    snap = await runWithFreshAuthTokenRetry(user, () => getDocs(q));
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return null;
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.LIST, colPath, { tokenEmailVerifiedClaim });
  }
  if (!isActiveAuthenticatedUser(user)) return null;

  const [tombstoneRes, encounterRes] = await Promise.allSettled([
    runWithFreshAuthTokenRetry(user, () => getDoc(tombstoneRef)),
    runWithFreshAuthTokenRetry(user, () => getDoc(encounterRef)),
  ]);
  if (!isActiveAuthenticatedUser(user)) return null;

  const deletedIds: string[] = [];
  if (tombstoneRes.status === 'fulfilled') {
    const tombstoneSnap = tombstoneRes.value;
    if (tombstoneSnap.exists()) {
      const raw = (tombstoneSnap.data() as { deletedIds?: unknown }).deletedIds;
      if (Array.isArray(raw)) {
        for (const item of raw) {
          if (typeof item === 'string' && VALID_SAVED_CHALLENGE_ID_REGEX.test(item)) {
            deletedIds.push(item);
          }
        }
      }
    }
  } else if (!isSignedOutPermissionError(tombstoneRes.reason, user)) {
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(tombstoneRes.reason, OperationType.GET, tombstonePath, {
      tokenEmailVerifiedClaim,
    });
  }
  const deletedSet = new Set(deletedIds);

  let storedEncounters: EncounterScenarioSignature[] = [];
  let encounterReadOk = false;
  if (encounterRes.status === 'fulfilled') {
    encounterReadOk = true;
    const encounterSnap = encounterRes.value;
    storedEncounters = encounterSnap.exists()
      ? parseEncounterEntriesFromDoc(encounterSnap.data())
      : [];
  } else if (!isSignedOutPermissionError(encounterRes.reason, user)) {
    // Log exact encounterHistory path failure without blocking Challenge Library loading
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    const encErr = toFirestoreSyncError(encounterRes.reason, OperationType.GET, encounterPath, {
      tokenEmailVerifiedClaim,
    });
    console.error('Encounter history read warning:', encErr.message);
  }

  const docDerivedEncounters: EncounterScenarioSignature[] = [];
  const summaries: SavedChallengeSummary[] = [];
  const hasSealedById: Record<string, boolean> = {};
  const hasCompletionProofById: Record<string, boolean> = {};
  const rawDocsById: Record<string, Record<string, unknown>> = {};
  const purgedLegacyIds: string[] = [];

  const purgedLegacyDocIds: string[] = [];
  for (const d of snap.docs) {
    const raw = d.data() as Record<string, unknown>;
    const derivedSig = buildSignatureFromFirestoreChallengeDoc(raw, d.id);
    if (derivedSig) {
      const sanitized = sanitizeEncounterSignature(derivedSig);
      if (sanitized) docDerivedEncounters.push(sanitized);
    }
    if (!isSelectionBasedFirestoreChallenge(raw)) {
      const resolvedId =
        typeof raw.challengeId === 'string' && VALID_SAVED_CHALLENGE_ID_REGEX.test(raw.challengeId)
          ? raw.challengeId
          : d.id;
      purgedLegacyIds.push(resolvedId);
      purgedLegacyDocIds.push(d.id);
      if (resolvedId !== d.id) {
        purgedLegacyDocIds.push(resolvedId);
      }
      deletedSet.add(resolvedId);
      deletedSet.add(d.id);
      if (!deletedIds.includes(resolvedId)) deletedIds.push(resolvedId);
      continue;
    }
    if (deletedSet.has(d.id)) continue;
    const summary = docToSavedSummary(raw, d.id);
    if (deletedSet.has(summary.challengeId)) continue;
    summaries.push(summary);
    hasSealedById[summary.challengeId] =
      typeof raw.sealedScenario === 'string' && raw.sealedScenario.trim().length > 0;
    hasCompletionProofById[summary.challengeId] = Boolean(readCompletionProofFromDoc(raw));
    rawDocsById[summary.challengeId] = raw;
  }

  // Silently scrub & tombstone any leftover legacy docs in Firestore so they never resurrect
  if (purgedLegacyIds.length > 0 && isActiveAuthenticatedUser(user)) {
    const safePurgedIds = Array.from(
      new Set(
        purgedLegacyIds
          .map((id) => toSafeChallengeDocId(id))
          .filter((id): id is string => Boolean(id))
      )
    );
    const safePurgedDocIds = Array.from(
      new Set(
        purgedLegacyDocIds
          .map((id) => toSafeChallengeDocId(id))
          .filter((id): id is string => Boolean(id))
      )
    );
    if (safePurgedIds.length > 0 || safePurgedDocIds.length > 0) {
      void (async () => {
        try {
          const mergedTombstones = Array.from(new Set([...deletedIds, ...safePurgedIds])).slice(
            -MAX_DELETED_TOMBSTONE_IDS
          );
          const deleteTargets: Array<{ kind: 'challenge' | 'thread'; id: string }> = [];
          for (const docId of safePurgedDocIds) {
            deleteTargets.push({ kind: 'challenge', id: docId });
          }
          for (const legacyId of safePurgedIds) {
            deleteTargets.push({ kind: 'thread', id: legacyId });
          }
          const CHUNK_SIZE = 400;
          for (let i = 0; i < deleteTargets.length; i += CHUNK_SIZE) {
            const batch = writeBatch(db);
            for (const target of deleteTargets.slice(i, i + CHUNK_SIZE)) {
              if (target.kind === 'challenge') {
                batch.delete(doc(db, 'users', user.uid, 'savedChallenges', target.id));
                batch.delete(doc(db, 'users', user.uid, 'dynamicActivity', target.id));
              } else {
                batch.delete(
                  doc(
                    db,
                    'users',
                    user.uid,
                    'tutorThreads',
                    toFirestoreThreadDocId(`dynamic:${target.id}`)
                  )
                );
              }
            }
            if (i + CHUNK_SIZE >= deleteTargets.length) {
              batch.set(
                tombstoneRef,
                {
                  uid: user.uid,
                  deletedIds: mergedTombstones,
                  updatedAt: serverTimestamp(),
                },
                { merge: true }
              );
            }
            await batch.commit();
          }
        } catch {
          // Best-effort client cleanup when online with permissions
        }
      })();
    }
  }

  const mergedEncounterHistory = mergeEncounterSignatures(
    storedEncounters,
    docDerivedEncounters,
    MAX_ENCOUNTER_HISTORY_ENTRIES
  );

  // One-time background backfill when pre-existing savedChallenges are not yet in encounterHistory
  if (encounterReadOk && mergedEncounterHistory.length > storedEncounters.length) {
    void recordEncounterSignaturesInFirestore(user, docDerivedEncounters).catch(() => {});
  }

  return {
    summaries,
    deletedIds,
    purgedLegacyIds,
    hasSealedById,
    hasCompletionProofById,
    rawDocsById,
    encounterHistory: mergedEncounterHistory,
  };
}

export async function loadSavedChallengesFromFirestore(
  user: User,
  queryParams: SavedChallengeLibraryQuery
): Promise<SavedChallengeLibraryResponse | null> {
  const loaded = await loadAllSavedChallengesWithTombstonesFromFirestore(user);
  if (!loaded) return null;
  return filterAndPaginateSavedSummaries(loaded.summaries, queryParams);
}

export async function getSavedChallengeHydrationFromFirestore(
  user: User,
  challengeId: string
): Promise<{
  reviewResponse: ReviewChallengeResponse;
  sealedScenario: string | null;
  completionProof: string | null;
  clientSnapshot: ClientRehydrationSnapshot;
} | null> {
  if (!isActiveAuthenticatedUser(user)) return null;
  const safeId = toSafeChallengeDocId(challengeId);
  if (!safeId) return null;
  const docPath = `users/${user.uid}/savedChallenges/${safeId}`;

  try {
    const [snap, deletedSnap] = await Promise.all([
      runWithFreshAuthTokenRetry(user, () =>
        getDoc(doc(db, 'users', user.uid, 'savedChallenges', safeId))
      ),
      runWithFreshAuthTokenRetry(user, () =>
        getDoc(doc(db, 'users', user.uid, 'private', 'deletedChallenges'))
      ).catch(() => null),
    ]);
    if (!isActiveAuthenticatedUser(user)) return null;
    if (deletedSnap && deletedSnap.exists()) {
      const deletedData = deletedSnap.data() as Record<string, unknown>;
      const deletedList = Array.isArray(deletedData.deletedIds)
        ? deletedData.deletedIds.filter((id): id is string => typeof id === 'string')
        : [];
      if (deletedList.includes(challengeId) || deletedList.includes(safeId)) {
        return null;
      }
    }
    if (!snap.exists()) return null;
    const rawData = snap.data() as Record<string, unknown>;
    if (!isSelectionBasedFirestoreChallenge(rawData)) {
      return null;
    }
    return extractSavedChallengeHydration(rawData, snap.id);
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return null;
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.GET, docPath, { tokenEmailVerifiedClaim });
  }
}

export async function getSavedChallengeReviewFromFirestore(
  user: User,
  challengeId: string
): Promise<ReviewChallengeResponse | null> {
  const hydrated = await getSavedChallengeHydrationFromFirestore(user, challengeId);
  return hydrated ? hydrated.reviewResponse : null;
}

export async function getSavedChallengeResumeFromFirestore(
  user: User,
  challengeId: string
): Promise<ResumeChallengeResponse | null> {
  const review = await getSavedChallengeReviewFromFirestore(user, challengeId);
  if (!review) return null;
  return {
    challenge: review.challenge,
    draftState: review.draftState,
    latestEvaluation: review.latestEvaluation,
    lastSubmittedAnswer: review.lastSubmittedAnswer,
    attemptHistory: review.attemptHistory,
    entry: review.entry,
  };
}

export async function backfillSavedChallengeSealsInFirestore(
  user: User,
  items: Array<{
    challengeId: string;
    sealedScenario?: string | null;
    completionProof?: string | null;
  }>
): Promise<void> {
  if (!isActiveAuthenticatedUser(user) || items.length === 0) return;
  const validItems = items
    .map((item) => ({
      safeId: toSafeChallengeDocId(item.challengeId),
      sealed:
        typeof item.sealedScenario === 'string' && item.sealedScenario.trim()
          ? item.sealedScenario.trim().slice(0, 65_536)
          : null,
      proof:
        typeof item.completionProof === 'string' && item.completionProof.trim()
          ? item.completionProof.trim().slice(0, 160)
          : null,
    }))
    .filter(
      (item): item is { safeId: string; sealed: string | null; proof: string | null } =>
        Boolean(item.safeId && (item.sealed || item.proof))
    );
  if (validItems.length === 0) return;

  const commitBatch = async () => {
    for (let i = 0; i < validItems.length; i += 400) {
      const batch = writeBatch(db);
      for (const item of validItems.slice(i, i + 400)) {
        const ref = doc(db, 'users', user.uid, 'savedChallenges', item.safeId);
        batch.update(ref, {
          ...(item.sealed ? { sealedScenario: item.sealed } : {}),
          ...(item.proof ? { completionProof: item.proof } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  };

  try {
    await runWithFreshAuthTokenRetry(user, commitBatch);
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return;
    // If a concurrent tab or legacy doc already populated one of the one-time seal/proof fields,
    // gracefully reconcile per-document writing ONLY strictly missing fields.
    if (isFirestorePermissionError(err) && isActiveAuthenticatedUser(user)) {
      let lastItemErr: unknown = null;
      let lastItemPath = `users/${user.uid}/savedChallenges`;
      let lastDetailTag: string | null = null;
      for (const item of validItems) {
        const itemPath = `users/${user.uid}/savedChallenges/${item.safeId}`;
        const ref = doc(db, 'users', user.uid, 'savedChallenges', item.safeId);
        let existing: Record<string, unknown> | null = null;
        let attemptedPayload: Record<string, unknown> | null = null;
        try {
          const snap = await getDoc(ref);
          if (!snap.exists()) continue;
          existing = snap.data() as Record<string, unknown>;
          const isUnfinishedExisting = existing.status === 'unfinished';
          const hasExistingSealed =
            typeof existing.sealedScenario === 'string' && existing.sealedScenario.trim().length > 0;
          const needsSealed =
            Boolean(item.sealed) && (!hasExistingSealed || isUnfinishedExisting);
          const needsProof =
            Boolean(item.proof) && !readCompletionProofFromDoc(existing);
          if (!needsSealed && !needsProof) continue;
          attemptedPayload = {
            ...(needsSealed ? { sealedScenario: item.sealed } : {}),
            ...(needsProof ? { completionProof: item.proof } : {}),
            updatedAt: serverTimestamp(),
          };
          await updateDoc(ref, attemptedPayload);
        } catch (itemErr) {
          if (isSignedOutPermissionError(itemErr, user)) return;
          lastItemErr = itemErr;
          lastItemPath = itemPath;
          if (isFirestorePermissionError(itemErr)) {
            const diag = diagnoseSavedChallengeRuleFailure({
              stage: 'backfill',
              userId: user.uid,
              challengeId: item.safeId,
              existingData: existing,
              payload: attemptedPayload,
            });
            lastDetailTag = diag.detailTag;
            console.error(
              'SavedChallenge Update Permission Diagnostics:',
              JSON.stringify({
                stage: 'backfill',
                challengeId: item.safeId.slice(0, 8),
                violations: diag.violations,
                existingStatus: existing?.status ?? null,
                existingKeys: diag.existingKeys,
                payloadKeys: diag.payloadKeys,
              })
            );
          }
        }
      }
      if (!lastItemErr) {
        return;
      }
      const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
      throw toFirestoreSyncError(lastItemErr, OperationType.UPDATE, lastItemPath, {
        tokenEmailVerifiedClaim,
        detailTag: lastDetailTag,
      });
    }
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.UPDATE, `users/${user.uid}/savedChallenges`, {
      tokenEmailVerifiedClaim,
      detailTag: 'backfill_batch',
    });
  }
}

export async function updateSavedChallengeDraftInFirestore(
  user: User,
  challengeId: string,
  draft: SavedInvestigationDraft,
  options?: { expectedRevision?: number }
): Promise<FirestoreWriteResult> {
  if (!isActiveAuthenticatedUser(user)) {
    return { ok: false, status: 'auth_changed', message: 'Authentication state changed before saving.' };
  }
  const safeId = toSafeChallengeDocId(challengeId);
  if (!safeId) {
    return { ok: false, status: 'skipped_invalid', message: 'Invalid challenge identifier.' };
  }
  const docPath = `users/${user.uid}/savedChallenges/${safeId}`;
  const docRef = doc(db, 'users', user.uid, 'savedChallenges', safeId);

  const nowIso = new Date().toISOString();
  const incomingTs = draft.updatedAt ? Date.parse(draft.updatedAt) : NaN;
  const effectiveUpdatedAt = Number.isFinite(incomingTs)
    ? new Date(incomingTs).toISOString()
    : nowIso;
  const cleanedDraft = sanitizeDraftForFirestore(draft, effectiveUpdatedAt) ?? {
    answer: '',
    answerFormat: 'selection' as const,
    notes: '',
    bookmarkedEvidenceIds: [],
    markedLines: {},
    updatedAt: effectiveUpdatedAt,
  };
  const payload = {
    draftState: cleanedDraft,
    hasDraft: hasDraftContent(cleanedDraft),
    lastPlayedAt: nowIso,
    updatedAt: serverTimestamp(),
  };

  try {
    return await runWithFreshAuthTokenRetry(user, () =>
      runTransaction(db, async (tx): Promise<FirestoreWriteResult> => {
        const tombstoneRef = doc(db, 'users', user.uid, 'private', 'deletedChallenges');
        const [snap, tombstoneSnap] = await Promise.all([
          tx.get(docRef),
          tx.get(tombstoneRef),
        ]);
        if (tombstoneSnap.exists()) {
          const rawDeleted = (tombstoneSnap.data() as { deletedIds?: unknown }).deletedIds;
          if (Array.isArray(rawDeleted) && rawDeleted.includes(safeId)) {
            return { ok: false, status: 'deleted', message: 'This challenge has been permanently deleted.' };
          }
        }
        if (!snap.exists()) {
          return { ok: false, status: 'not_found', message: 'Saved challenge record was not found in cloud storage.' };
        }
        const existingData = snap.data() as Record<string, unknown>;
        const existingDraft = resolveEffectiveSavedDraft(existingData);
        const existingRev = getFirestoreDraftRevision(existingDraft);
        const rawExpectedRev =
          options?.expectedRevision !== undefined ? options.expectedRevision : draft.revision;
        const hasExpectedRev =
          typeof rawExpectedRev === 'number' &&
          Number.isInteger(rawExpectedRev) &&
          rawExpectedRev >= 0;
        const existingTs = existingDraft?.updatedAt ? Date.parse(existingDraft.updatedAt) : NaN;

        if (hasExpectedRev && rawExpectedRev < existingRev) {
          return {
            ok: false,
            status: 'stale_conflict',
            draftPersisted: false,
            draftRevision: existingRev,
            existingDraft: existingDraft ?? null,
            updatedAt: existingDraft?.updatedAt,
            message: 'A newer draft version exists in cloud storage. Your local edits were preserved.',
          };
        }
        if (
          !hasExpectedRev &&
          Number.isFinite(existingTs) &&
          Number.isFinite(incomingTs) &&
          existingTs > incomingTs
        ) {
          return {
            ok: false,
            status: 'stale_conflict',
            draftPersisted: false,
            draftRevision: existingRev,
            existingDraft: existingDraft ?? null,
            updatedAt: existingDraft?.updatedAt,
            message: 'A newer draft version exists in cloud storage. Your local edits were preserved.',
          };
        }

        const nextRevision = Math.max(existingRev, hasExpectedRev ? rawExpectedRev : 0) + 1;
        const draftToPersist: SavedInvestigationDraft = {
          ...cleanedDraft,
          revision: nextRevision,
          updatedAt: effectiveUpdatedAt,
        };
        const prevLastPlayed =
          typeof existingData.lastPlayedAt === 'string' ? existingData.lastPlayedAt : '';
        tx.update(docRef, {
          draftState: draftToPersist,
          hasDraft: hasDraftContent(draftToPersist),
          lastPlayedAt: !prevLastPlayed || nowIso > prevLastPlayed ? nowIso : prevLastPlayed,
          updatedAt: serverTimestamp(),
        });
        return {
          ok: true,
          status: 'written',
          draftPersisted: true,
          draftRevision: nextRevision,
          updatedAt: effectiveUpdatedAt,
        };
      })
    );
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) {
      return { ok: false, status: 'auth_changed', message: 'Signed out before cloud save finished.' };
    }
    if (extractFirestoreErrorCode(err) === 'not-found') {
      return { ok: false, status: 'not_found', message: 'Saved challenge record was not found in cloud storage.' };
    }
    let detailTag: string | null = 'draft';
    if (isFirestorePermissionError(err) && isActiveAuthenticatedUser(user)) {
      const snap = await getDoc(docRef).catch(() => null);
      if (snap) {
        if (!snap.exists()) {
          return { ok: false, status: 'not_found', message: 'Saved challenge record was not found in cloud storage.' };
        }
        const existing = snap.data() as Record<string, unknown>;
        // Completed challenges under older rules or late non-replay writes return ok: false / no_op
        if (existing.status === 'completed') {
          return { ok: false, status: 'no_op', message: 'Challenge is already completed.' };
        }
        const diag = diagnoseSavedChallengeRuleFailure({
          stage: 'draft',
          userId: user.uid,
          challengeId: safeId,
          existingData: existing,
          payload,
        });
        detailTag = diag.detailTag;
        console.error(
          'SavedChallenge Update Permission Diagnostics:',
          JSON.stringify({
            stage: 'draft',
            challengeId: safeId.slice(0, 8),
            violations: diag.violations,
            existingStatus: existing.status ?? null,
            existingKeys: diag.existingKeys,
            payloadKeys: diag.payloadKeys,
          })
        );
      }
    }
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.UPDATE, docPath, {
      tokenEmailVerifiedClaim,
      detailTag,
    });
  }
}

export async function updateSavedChallengeHintsInFirestore(
  user: User,
  challengeId: string,
  hintsRevealed: number,
  revealedHints: string[]
): Promise<FirestoreWriteResult> {
  if (!isActiveAuthenticatedUser(user)) {
    return { ok: false, status: 'auth_changed', message: 'Authentication state changed before saving.' };
  }
  const safeId = toSafeChallengeDocId(challengeId);
  if (!safeId) {
    return { ok: false, status: 'skipped_invalid', message: 'Invalid challenge identifier.' };
  }
  const docPath = `users/${user.uid}/savedChallenges/${safeId}`;
  const docRef = doc(db, 'users', user.uid, 'savedChallenges', safeId);
  const tombstoneRef = doc(db, 'users', user.uid, 'private', 'deletedChallenges');

  const payload = {
    hintsRevealed: clampInt(hintsRevealed, 0, 3, 0),
    revealedHints: revealedHints
      .filter((h): h is string => typeof h === 'string')
      .slice(0, 3)
      .map((h) => h.slice(0, 1000)),
    lastPlayedAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  };

  try {
    const tombstoneSnap = await runWithFreshAuthTokenRetry(user, () => getDoc(tombstoneRef));
    if (tombstoneSnap?.exists()) {
      const rawDeleted = (tombstoneSnap.data() as { deletedIds?: unknown }).deletedIds;
      if (Array.isArray(rawDeleted) && rawDeleted.includes(safeId)) {
        return { ok: false, status: 'deleted', message: 'This challenge has been permanently deleted.' };
      }
    }
    await runWithFreshAuthTokenRetry(user, () => updateDoc(docRef, payload));
    return { ok: true, status: 'written', metadataPersisted: true };
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) {
      return { ok: false, status: 'auth_changed', message: 'Signed out before cloud save finished.' };
    }
    if (extractFirestoreErrorCode(err) === 'not-found') {
      return { ok: false, status: 'not_found', message: 'Saved challenge record was not found in cloud storage.' };
    }
    let detailTag: string | null = 'hints';
    if (isFirestorePermissionError(err) && isActiveAuthenticatedUser(user)) {
      const [tombSnap, snap] = await Promise.all([
        getDoc(tombstoneRef).catch(() => null),
        getDoc(docRef).catch(() => null),
      ]);
      if (tombSnap?.exists()) {
        const rawDeleted = (tombSnap.data() as { deletedIds?: unknown }).deletedIds;
        if (Array.isArray(rawDeleted) && rawDeleted.includes(safeId)) {
          return { ok: false, status: 'deleted', message: 'This challenge has been permanently deleted.' };
        }
      }
      if (snap) {
        if (!snap.exists()) {
          return { ok: false, status: 'not_found', message: 'Saved challenge record was not found in cloud storage.' };
        }
        const existing = snap.data() as Record<string, unknown>;
        // Completed challenges are terminal-state-locked; late/retried hint updates are clean no-ops
        if (existing.status === 'completed') {
          return { ok: false, status: 'no_op', message: 'Challenge is already completed.' };
        }
        const diag = diagnoseSavedChallengeRuleFailure({
          stage: 'hints',
          userId: user.uid,
          challengeId: safeId,
          existingData: existing,
          payload,
        });
        detailTag = diag.detailTag;
        console.error(
          'SavedChallenge Update Permission Diagnostics:',
          JSON.stringify({
            stage: 'hints',
            challengeId: safeId.slice(0, 8),
            violations: diag.violations,
            existingStatus: existing.status ?? null,
            existingKeys: diag.existingKeys,
            payloadKeys: diag.payloadKeys,
          })
        );
      }
    }
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.UPDATE, docPath, {
      tokenEmailVerifiedClaim,
      detailTag,
    });
  }
}

export async function toggleSavedChallengeFavoriteInFirestore(
  user: User,
  challengeId: string,
  favorite: boolean
): Promise<FirestoreWriteResult> {
  if (!isActiveAuthenticatedUser(user)) {
    return { ok: false, status: 'auth_changed', message: 'Authentication state changed before saving.' };
  }
  const safeId = toSafeChallengeDocId(challengeId);
  if (!safeId) {
    return { ok: false, status: 'skipped_invalid', message: 'Invalid challenge identifier.' };
  }
  const docPath = `users/${user.uid}/savedChallenges/${safeId}`;
  const docRef = doc(db, 'users', user.uid, 'savedChallenges', safeId);
  const tombstoneRef = doc(db, 'users', user.uid, 'private', 'deletedChallenges');

  const payload = {
    favorite: Boolean(favorite),
    updatedAt: serverTimestamp(),
  };

  try {
    const tombstoneSnap = await runWithFreshAuthTokenRetry(user, () => getDoc(tombstoneRef));
    if (tombstoneSnap?.exists()) {
      const rawDeleted = (tombstoneSnap.data() as { deletedIds?: unknown }).deletedIds;
      if (Array.isArray(rawDeleted) && rawDeleted.includes(safeId)) {
        return { ok: false, status: 'deleted', message: 'This challenge has been permanently deleted.' };
      }
    }
    await runWithFreshAuthTokenRetry(user, () => updateDoc(docRef, payload));
    return { ok: true, status: 'written', metadataPersisted: true };
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) {
      return { ok: false, status: 'auth_changed', message: 'Signed out before cloud save finished.' };
    }
    if (extractFirestoreErrorCode(err) === 'not-found') {
      return { ok: false, status: 'not_found', message: 'Saved challenge record was not found in cloud storage.' };
    }
    let detailTag: string | null = 'favorite';
    if (isFirestorePermissionError(err) && isActiveAuthenticatedUser(user)) {
      const [tombSnap, snap] = await Promise.all([
        getDoc(tombstoneRef).catch(() => null),
        getDoc(docRef).catch(() => null),
      ]);
      if (tombSnap?.exists()) {
        const rawDeleted = (tombSnap.data() as { deletedIds?: unknown }).deletedIds;
        if (Array.isArray(rawDeleted) && rawDeleted.includes(safeId)) {
          return { ok: false, status: 'deleted', message: 'This challenge has been permanently deleted.' };
        }
      }
      if (snap?.exists()) {
        const existing = snap.data() as Record<string, unknown>;
        const diag = diagnoseSavedChallengeRuleFailure({
          stage: 'favorite',
          userId: user.uid,
          challengeId: safeId,
          existingData: existing,
          payload,
        });
        detailTag = diag.detailTag;
        console.error(
          'SavedChallenge Update Permission Diagnostics:',
          JSON.stringify({
            stage: 'favorite',
            challengeId: safeId.slice(0, 8),
            violations: diag.violations,
            existingStatus: existing.status ?? null,
            existingKeys: diag.existingKeys,
            payloadKeys: diag.payloadKeys,
          })
        );
      }
    }
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.UPDATE, docPath, {
      tokenEmailVerifiedClaim,
      detailTag,
    });
  }
}

export async function recordSavedChallengeReplayInFirestore(
  user: User,
  challengeId: string,
  replayCount: number
): Promise<FirestoreWriteResult> {
  if (!isActiveAuthenticatedUser(user)) {
    return { ok: false, status: 'auth_changed', message: 'Authentication state changed before saving.' };
  }
  const safeId = toSafeChallengeDocId(challengeId);
  if (!safeId) {
    return { ok: false, status: 'skipped_invalid', message: 'Invalid challenge identifier.' };
  }
  const docPath = `users/${user.uid}/savedChallenges/${safeId}`;
  const docRef = doc(db, 'users', user.uid, 'savedChallenges', safeId);
  const tombstoneRef = doc(db, 'users', user.uid, 'private', 'deletedChallenges');
  const nowIso = new Date().toISOString();

  const payload = {
    replayCount: clampInt(replayCount, 0, 500, 1),
    lastPlayedAt: nowIso,
    updatedAt: serverTimestamp(),
  };

  let syncedReplayMetadata: DynamicActivityMetadataFields | null = null;
  try {
    const replayTxResult = await runWithFreshAuthTokenRetry(user, () =>
      runTransaction(db, async (tx): Promise<FirestoreWriteResult> => {
        const [snap, tombstoneSnap] = await Promise.all([
          tx.get(docRef),
          tx.get(tombstoneRef),
        ]);
        if (tombstoneSnap.exists()) {
          const rawDeleted = (tombstoneSnap.data() as { deletedIds?: unknown }).deletedIds;
          if (Array.isArray(rawDeleted) && rawDeleted.includes(safeId)) {
            return { ok: false, status: 'deleted', message: 'This challenge has been permanently deleted.' };
          }
        }
        if (!snap.exists()) {
          return { ok: false, status: 'not_found', message: 'Saved challenge record was not found in cloud storage.' };
        }
        const existingData = snap.data() as Record<string, unknown>;
        const prevReplay = clampInt(existingData.replayCount, 0, 500, 0);
        const nextReplay = Math.max(prevReplay, clampInt(replayCount, 0, 500, 1));
        const prevLastPlayed =
          typeof existingData.lastPlayedAt === 'string' ? existingData.lastPlayedAt : '';
        const nextLastPlayed = !prevLastPlayed || nowIso > prevLastPlayed ? nowIso : prevLastPlayed;
        tx.update(docRef, {
          replayCount: nextReplay,
          lastPlayedAt: nextLastPlayed,
          updatedAt: serverTimestamp(),
        });
        const maxScore = clampInt(existingData.maxScore, 250, 5000, 1000);
        const bestScore = clampInt(existingData.bestScore, 0, 5000, 0);
        syncedReplayMetadata = buildDynamicActivityMetadataFields({
          uid: user.uid,
          challengeId: safeId,
          title:
            typeof existingData.title === 'string' && existingData.title
              ? existingData.title
              : 'Untitled Challenge',
          domain:
            typeof existingData.domain === 'string' && existingData.domain
              ? existingData.domain
              : 'Security Operations',
          difficulty:
            typeof existingData.difficulty === 'string' ? existingData.difficulty : 'Medium',
          status: existingData.status === 'completed' ? 'completed' : 'unfinished',
          solved: Boolean(existingData.solved),
          gaveUp: Boolean(existingData.gaveUp),
          bestScore,
          bestScorePercent: deriveDocBestScorePercent(existingData, maxScore, bestScore),
          attemptsCount: clampInt(existingData.attemptsCount, 0, 500, 0),
          replayCount: nextReplay,
          lastPlayedAt: nextLastPlayed,
        });
        return { ok: true, status: 'written', metadataPersisted: true };
      })
    );
    if (replayTxResult.ok && syncedReplayMetadata && isActiveAuthenticatedUser(user)) {
      const metadataSnapshot = syncedReplayMetadata;
      await syncDynamicActivityMetadataToFirestore(user, metadataSnapshot).catch((metaErr) => {
        if (!isSignedOutPermissionError(metaErr, user)) {
          console.warn('Dynamic replay metadata summary sync skipped:', metaErr);
        }
      });
    }
    return replayTxResult;
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) {
      return { ok: false, status: 'auth_changed', message: 'Signed out before cloud save finished.' };
    }
    if (extractFirestoreErrorCode(err) === 'not-found') {
      return { ok: false, status: 'not_found', message: 'Saved challenge record was not found in cloud storage.' };
    }
    let detailTag: string | null = 'replay';
    if (isFirestorePermissionError(err) && isActiveAuthenticatedUser(user)) {
      const [tombSnap, snap] = await Promise.all([
        getDoc(tombstoneRef).catch(() => null),
        getDoc(docRef).catch(() => null),
      ]);
      if (tombSnap?.exists()) {
        const rawDeleted = (tombSnap.data() as { deletedIds?: unknown }).deletedIds;
        if (Array.isArray(rawDeleted) && rawDeleted.includes(safeId)) {
          return { ok: false, status: 'deleted', message: 'This challenge has been permanently deleted.' };
        }
      }
      if (snap?.exists()) {
        const existing = snap.data() as Record<string, unknown>;
        const diag = diagnoseSavedChallengeRuleFailure({
          stage: 'replay',
          userId: user.uid,
          challengeId: safeId,
          existingData: existing,
          payload,
        });
        detailTag = diag.detailTag;
        console.error(
          'SavedChallenge Update Permission Diagnostics:',
          JSON.stringify({
            stage: 'replay',
            challengeId: safeId.slice(0, 8),
            violations: diag.violations,
            existingStatus: existing.status ?? null,
            existingKeys: diag.existingKeys,
            payloadKeys: diag.payloadKeys,
          })
        );
      }
    }
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.UPDATE, docPath, {
      tokenEmailVerifiedClaim,
      detailTag,
    });
  }
}

export async function deleteSavedChallengeFromFirestore(
  user: User,
  challengeId: string
): Promise<string[]> {
  if (!isActiveAuthenticatedUser(user)) return [];
  const safeId = toSafeChallengeDocId(challengeId);
  if (!safeId) return [];
  const docPath = `users/${user.uid}/savedChallenges/${safeId}`;
  const docRef = doc(db, 'users', user.uid, 'savedChallenges', safeId);
  const tombstoneRef = doc(db, 'users', user.uid, 'private', 'deletedChallenges');

  let preservedSig: EncounterScenarioSignature | null = null;

  try {
    const nextDeletedIds = await runWithFreshAuthTokenRetry(user, () =>
      runTransaction(db, async (tx) => {
        const [docSnap, tombstoneSnap] = await Promise.all([
          tx.get(docRef),
          tx.get(tombstoneRef),
        ]);
        const existingIds: string[] = [];
        if (tombstoneSnap.exists()) {
          const raw = (tombstoneSnap.data() as { deletedIds?: unknown }).deletedIds;
          if (Array.isArray(raw)) {
            for (const item of raw) {
              if (typeof item === 'string' && VALID_SAVED_CHALLENGE_ID_REGEX.test(item)) {
                existingIds.push(item);
              }
            }
          }
        }
        const updatedDeletedIds = Array.from(new Set([...existingIds, safeId])).slice(
          -MAX_DELETED_TOMBSTONE_IDS
        );

        // Extract permanent encounter signature BEFORE deleting savedChallenges/{challengeId}
        if (docSnap.exists()) {
          const derived = buildSignatureFromFirestoreChallengeDoc(
            docSnap.data() as Record<string, unknown>,
            safeId
          );
          preservedSig = derived ? sanitizeEncounterSignature(derived) : null;
        }

        tx.delete(docRef);
        if (!tombstoneSnap.exists()) {
          tx.set(tombstoneRef, {
            uid: user.uid,
            deletedIds: updatedDeletedIds,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.update(tombstoneRef, {
            deletedIds: updatedDeletedIds,
            updatedAt: serverTimestamp(),
          });
        }
        return updatedDeletedIds;
      })
    );

    if (isActiveAuthenticatedUser(user)) {
      await deleteDoc(doc(db, 'users', user.uid, 'dynamicActivity', safeId)).catch(() => {});
    }

    if (preservedSig && isActiveAuthenticatedUser(user)) {
      await recordEncounterSignaturesInFirestore(user, [preservedSig]).catch((encErr) => {
        console.error('Encounter history preserve-on-delete warning:', encErr);
      });
    }

    return nextDeletedIds;
  } catch (err) {
    if (isSignedOutPermissionError(err, user)) return [];
    const tokenEmailVerifiedClaim = await readTokenEmailVerifiedClaim(user);
    throw toFirestoreSyncError(err, OperationType.DELETE, docPath, { tokenEmailVerifiedClaim });
  }
}

export const DYNAMIC_ACTIVITY_ALLOWED_KEYS = [
  'uid',
  'challengeId',
  'title',
  'domain',
  'difficulty',
  'status',
  'solved',
  'gaveUp',
  'bestScore',
  'bestScorePercent',
  'attemptsCount',
  'replayCount',
  'lastPlayedAt',
  'createdAt',
  'updatedAt',
] as const;

export interface DynamicActivityMetadataFields {
  uid: string;
  challengeId: string;
  title: string;
  domain: string;
  difficulty: 'Easy' | 'Medium' | 'Hard' | 'Expert';
  status: 'unfinished' | 'completed';
  solved: boolean;
  gaveUp: boolean;
  bestScore: number;
  bestScorePercent: number;
  attemptsCount: number;
  replayCount: number;
  lastPlayedAt: string;
}

/**
 * Builds a strictly sanitized, metadata-only Dynamic Challenge summary record containing
 * zero private investigation notes, drafts, submitted answers, grading rubrics, or sealed scenarios.
 */
export function buildDynamicActivityMetadataFields(params: {
  uid: string;
  challengeId: string;
  title: unknown;
  domain: unknown;
  difficulty: unknown;
  status: 'unfinished' | 'completed';
  solved: boolean;
  gaveUp: boolean;
  bestScore: number;
  bestScorePercent: number;
  attemptsCount: number;
  replayCount: number;
  lastPlayedAt: string;
}): DynamicActivityMetadataFields | null {
  if (!params.uid || params.uid.length < 4 || params.uid.length > 128) return null;
  const safeId = toSafeChallengeDocId(params.challengeId);
  if (!safeId) return null;
  const titleRaw = typeof params.title === 'string' ? params.title.trim() : '';
  const domainRaw = typeof params.domain === 'string' ? params.domain.trim() : '';

  return {
    uid: params.uid,
    challengeId: safeId,
    title: (titleRaw || 'Untitled Challenge').slice(0, 240),
    domain: (domainRaw || 'Security Operations').slice(0, 120),
    difficulty: normalizeDifficulty(params.difficulty),
    status: params.status === 'completed' ? 'completed' : 'unfinished',
    solved: Boolean(params.solved),
    gaveUp: Boolean(params.gaveUp),
    bestScore: clampInt(params.bestScore, 0, 5000, 0),
    bestScorePercent: clampInt(params.bestScorePercent, 0, 100, 0),
    attemptsCount: clampInt(params.attemptsCount, 0, 500, 0),
    replayCount: clampInt(params.replayCount, 0, 500, 0),
    lastPlayedAt: (params.lastPlayedAt || new Date().toISOString()).slice(0, 64),
  };
}

export async function syncDynamicActivityMetadataToFirestore(
  user: User,
  fields: DynamicActivityMetadataFields
): Promise<void> {
  if (!isActiveAuthenticatedUser(user)) return;
  const safeId = toSafeChallengeDocId(fields.challengeId);
  if (!safeId) return;

  const metaRef = doc(db, 'users', user.uid, 'dynamicActivity', safeId);
  const metaSnap = await getDoc(metaRef);
  if (!metaSnap || typeof metaSnap.exists !== 'function') return;

  const tombstoneSnap = await getDoc(
    doc(db, 'users', user.uid, 'private', 'deletedChallenges')
  ).catch(() => null);
  if (tombstoneSnap && typeof tombstoneSnap.exists === 'function' && tombstoneSnap.exists()) {
    const rawDeleted = (tombstoneSnap.data() as { deletedIds?: unknown }).deletedIds;
    if (Array.isArray(rawDeleted) && rawDeleted.includes(safeId)) {
      return;
    }
  }

  if (!metaSnap.exists()) {
    await setDoc(metaRef, {
      uid: fields.uid,
      challengeId: safeId,
      title: fields.title,
      domain: fields.domain,
      difficulty: fields.difficulty,
      status: fields.status,
      solved: fields.solved,
      gaveUp: fields.gaveUp,
      bestScore: fields.bestScore,
      bestScorePercent: fields.bestScorePercent,
      attemptsCount: fields.attemptsCount,
      replayCount: fields.replayCount,
      lastPlayedAt: fields.lastPlayedAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return;
  }

  const prev = (metaSnap.data() ?? {}) as Record<string, unknown>;
  const nextStatus: 'unfinished' | 'completed' =
    prev.status === 'completed' || fields.status === 'completed' ? 'completed' : 'unfinished';
  const nextSolved = Boolean(prev.solved || fields.solved);
  const nextGaveUp = Boolean(prev.gaveUp || fields.gaveUp);
  const nextBestScore = Math.max(clampInt(prev.bestScore, 0, 5000, 0), fields.bestScore);
  const nextBestPct = Math.max(
    clampInt(prev.bestScorePercent, 0, 100, 0),
    fields.bestScorePercent
  );
  const nextAttempts = Math.max(clampInt(prev.attemptsCount, 0, 500, 0), fields.attemptsCount);
  const nextReplay = Math.max(clampInt(prev.replayCount, 0, 500, 0), fields.replayCount);
  const prevLastPlayed = typeof prev.lastPlayedAt === 'string' ? prev.lastPlayedAt : '';
  const nextLastPlayed =
    prevLastPlayed && prevLastPlayed > fields.lastPlayedAt ? prevLastPlayed : fields.lastPlayedAt;

  const unchanged =
    prev.title === fields.title &&
    prev.domain === fields.domain &&
    prev.difficulty === fields.difficulty &&
    prev.status === nextStatus &&
    prev.solved === nextSolved &&
    prev.gaveUp === nextGaveUp &&
    prev.bestScore === nextBestScore &&
    prev.bestScorePercent === nextBestPct &&
    prev.attemptsCount === nextAttempts &&
    prev.replayCount === nextReplay &&
    prev.lastPlayedAt === nextLastPlayed;
  if (unchanged) return;

  await updateDoc(metaRef, {
    title: fields.title,
    domain: fields.domain,
    difficulty: fields.difficulty,
    status: nextStatus,
    solved: nextSolved,
    gaveUp: nextGaveUp,
    bestScore: nextBestScore,
    bestScorePercent: nextBestPct,
    attemptsCount: nextAttempts,
    replayCount: nextReplay,
    lastPlayedAt: nextLastPlayed,
    updatedAt: serverTimestamp(),
  });
}


