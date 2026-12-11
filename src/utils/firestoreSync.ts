import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { RoomCompletionRecord } from '../types/game';
import { db, handleFirestoreError, isFirestoreOfflineError, OperationType } from './firebase';

const CALLSIGN_REGEX = /^[a-zA-Z0-9 _.-]{2,24}$/;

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
  if (!user.emailVerified) return null;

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
    if (isFirestoreOfflineError(err)) return null;
    handleFirestoreError(err, OperationType.GET, publicPath);
  }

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
    if (isFirestoreOfflineError(err)) return null;
    handleFirestoreError(err, OperationType.GET, campaignPath);
  }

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
      completedRooms[roomId] = {
        roomId,
        bestScore: Number(data.bestScore ?? 250),
        bestTimeSeconds: Number(data.bestTimeSeconds ?? 120),
        hintsUsed: Number(data.hintsUsed ?? 0),
        attempts: Number(data.attempts ?? 1),
        completedAt: toIsoString(data.completedAt),
        verified: false,
      };
    }
  } catch (err) {
    if (isFirestoreOfflineError(err)) return null;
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
  if (!user.emailVerified) return;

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
    if (isFirestoreOfflineError(err)) return;
    handleFirestoreError(err, OperationType.WRITE, publicPath);
  }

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
    if (isFirestoreOfflineError(err)) return;
    handleFirestoreError(err, OperationType.WRITE, privatePath);
  }
}

export async function syncRoomCompletionToFirestore(
  user: User,
  record: RoomCompletionRecord
): Promise<void> {
  if (!user.emailVerified) return;
  const roomIdStr = String(record.roomId);
  const path = `users/${user.uid}/rooms/${roomIdStr}`;
  const ref = doc(db, 'users', user.uid, 'rooms', roomIdStr);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        roomId: record.roomId,
        bestScore: Math.min(3500, Math.max(250, Math.round(record.bestScore))),
        bestTimeSeconds: Math.min(86400, Math.max(1, Math.round(record.bestTimeSeconds))),
        hintsUsed: Math.min(3, Math.max(0, Math.round(record.hintsUsed))),
        attempts: Math.max(1, Math.round(record.attempts)),
        completedAt: serverTimestamp(),
      });
    } else {
      const prev = existing.data() as Partial<RoomCompletionRecord>;
      await updateDoc(ref, {
        bestScore: Math.min(3500, Math.max(prev.bestScore ?? 250, Math.round(record.bestScore))),
        bestTimeSeconds: Math.min(prev.bestTimeSeconds ?? 86400, Math.max(1, Math.round(record.bestTimeSeconds))),
        hintsUsed: Math.min(prev.hintsUsed ?? 3, Math.max(0, Math.round(record.hintsUsed))),
        attempts: Math.max((prev.attempts ?? 0) + 1, Math.round(record.attempts)),
        completedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isFirestoreOfflineError(err)) return;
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
  if (!user.emailVerified) return;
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
    if (isFirestoreOfflineError(err)) return;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
