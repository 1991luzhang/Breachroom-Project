import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  RoomCompletionRecord,
  TutorChallengeType,
  TutorConversationMode,
  TutorMessageRecord,
  TutorThreadSummary,
} from '../types/game';
import {
  auth,
  db,
  handleFirestoreError,
  isFirestoreOfflineError,
  OperationType,
} from './firebase';

const CALLSIGN_REGEX = /^[a-zA-Z0-9 _.-]{2,24}$/;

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
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code) : '';
  const message =
    err instanceof Error
      ? err.message
      : 'message' in err
      ? String((err as { message?: unknown }).message)
      : '';
  return code === 'permission-denied' || /missing or insufficient permissions/i.test(message);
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
      await updateDoc(publicRef, {
        callsign: safeCallsign,
        updatedAt: serverTimestamp(),
      });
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

export async function syncRoomCompletionToFirestore(
  user: User,
  record: RoomCompletionRecord
): Promise<void> {
  if (!isActiveAuthenticatedUser(user)) return;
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
    }
    // Once a room completion document exists, its finalized competitive outcome is immutable.
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncCampaignSummaryToFirestore(
  user: User,
  params: {
    readIntelIds: string[];
    unlockedAchievements: string[];
    muted: boolean;
  }
): Promise<void> {
  if (!isActiveAuthenticatedUser(user)) return;
  const path = `users/${user.uid}/progress/campaign`;
  const ref = doc(db, 'users', user.uid, 'progress', 'campaign');

  const boundedIntel = params.readIntelIds.slice(0, 10).map((s) => s.slice(0, 32));
  const boundedAch = params.unlockedAchievements.slice(0, 12).map((s) => s.slice(0, 64));

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        readIntelIds: boundedIntel,
        unlockedAchievements: boundedAch,
        muted: Boolean(params.muted),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        readIntelIds: boundedIntel,
        unlockedAchievements: boundedAch,
        muted: Boolean(params.muted),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return;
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
    const snap = await getDoc(doc(db, 'users', user.uid, 'tutorThreads', threadId));
    if (!snap.exists()) {
      return { thread: null, messages: [] };
    }
    const data = snap.data() as Record<string, unknown>;
    thread = {
      threadKey: typeof data.threadKey === 'string' ? data.threadKey : threadKey,
      challengeType: data.challengeType === 'campaign' ? 'campaign' : 'dynamic',
      challengeTitle: typeof data.challengeTitle === 'string' ? data.challengeTitle : 'Challenge',
      domain: typeof data.domain === 'string' ? data.domain : '',
      lastMode: data.lastMode === 'post_completion' ? 'post_completion' : 'active_learning',
      messageCount: Number(data.messageCount ?? 0),
      updatedAt: toIsoString(data.updatedAt),
    };
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) {
      return { thread: null, messages: [] };
    }
    handleFirestoreError(err, OperationType.GET, threadPath);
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
    const snap = await getDocs(msgQuery);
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
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) {
      return { thread, messages: [] };
    }
    handleFirestoreError(err, OperationType.LIST, messagesPath);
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
    const existingSnap = await getDoc(threadRef);
    const existingData = existingSnap.exists()
      ? (existingSnap.data() as { messageCount?: unknown })
      : null;
    const prevCount = existingData ? Number(existingData.messageCount ?? 0) : 0;
    const nextCount = Math.min(500, Math.max(0, prevCount) + 2);

    const safeTitle = params.challengeTitle.trim().slice(0, 160) || 'Challenge';
    const safeDomain = params.domain.trim().slice(0, 80);

    const batch = writeBatch(db);
    if (!existingSnap.exists()) {
      batch.set(threadRef, {
        uid: user.uid,
        threadKey: params.threadKey.slice(0, 160),
        challengeType: params.challengeType,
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
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return;
    handleFirestoreError(err, OperationType.WRITE, threadPath);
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
  } catch (err) {
    if (isFirestoreOfflineError(err) || isSignedOutPermissionError(err, user)) return;
    handleFirestoreError(err, OperationType.DELETE, threadPath);
  }
}

export async function deleteTutorThreadFromFirestore(
  user: User,
  threadKey: string
): Promise<void> {
  await clearTutorThreadInFirestore(user, threadKey);
}

