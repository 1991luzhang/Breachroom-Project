import type { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import type { RoomCompletionRecord } from '../types/game';
import { db, handleFirestoreError, OperationType } from './firebase';

const CALLSIGN_REGEX = /^[a-zA-Z0-9 _.-]{2,24}$/;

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
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
