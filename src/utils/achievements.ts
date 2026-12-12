import { ACHIEVEMENTS, ROOMS } from '../data/levels';
import type { PlayerProgress, RoomCompletionRecord } from '../types/game';

const VALID_ACHIEVEMENT_IDS = new Set(ACHIEVEMENTS.map((a) => a.id));
const TITLE_TO_ID = new Map(ACHIEVEMENTS.map((a) => [a.title.toLowerCase(), a.id]));
const ID_TO_TITLE = new Map(ACHIEVEMENTS.map((a) => [a.id, a.title]));
const ROOM_BASE_POINTS = new Map(ROOMS.map((r) => [r.id, r.basePoints]));

export function isSolvedRoomCompletion(rec: RoomCompletionRecord | null | undefined): boolean {
  if (!rec) return false;
  if (rec.outcome === 'unsuccessful') return false;
  return rec.bestScore > 0;
}

export function isFirstAttemptRoomSolve(rec: RoomCompletionRecord | null | undefined): boolean {
  if (!rec || !isSolvedRoomCompletion(rec)) return false;
  if (typeof rec.firstAttemptSuccess === 'boolean') return rec.firstAttemptSuccess;
  if (typeof rec.evaluatedAttempts === 'number') return rec.evaluatedAttempts === 1;
  const basePoints = ROOM_BASE_POINTS.get(rec.roomId);
  if (typeof basePoints === 'number') {
    const zeroMistakeScore = Math.max(250, basePoints - rec.hintsUsed * 75);
    return rec.bestScore >= zeroMistakeScore;
  }
  return rec.attempts === 1;
}

export function normalizeAchievementIds(rawIds: string[]): string[] {
  const normalized = new Set<string>();
  for (const raw of rawIds) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (VALID_ACHIEVEMENT_IDS.has(trimmed)) {
      normalized.add(trimmed);
      continue;
    }
    const byTitle = TITLE_TO_ID.get(trimmed.toLowerCase());
    if (byTitle) {
      normalized.add(byTitle);
    }
  }
  return Array.from(normalized);
}

export function achievementIdsToTitles(ids: string[]): string[] {
  return ids.map((id) => ID_TO_TITLE.get(id) ?? id);
}

export function mergeCompletedRoomsMap(
  ...maps: Array<Record<number, RoomCompletionRecord> | undefined>
): Record<number, RoomCompletionRecord> {
  const merged: Record<number, RoomCompletionRecord> = {};
  for (const map of maps) {
    if (!map) continue;
    for (const [rawId, rec] of Object.entries(map)) {
      const roomId = Number(rawId);
      if (!Number.isInteger(roomId) || roomId < 1 || roomId > 10 || !rec || typeof rec !== 'object') {
        continue;
      }
      const normalizedIncoming: RoomCompletionRecord = {
        ...rec,
        roomId,
        outcome: rec.outcome === 'unsuccessful' || rec.bestScore === 0 ? 'unsuccessful' : 'solved',
        bestScore: rec.outcome === 'unsuccessful' ? 0 : rec.bestScore,
      };
      const existing = merged[roomId];
      if (!existing) {
        merged[roomId] = normalizedIncoming;
        continue;
      }
      const existingVerified = existing.verified === true;
      const incomingVerified = normalizedIncoming.verified === true;
      if (incomingVerified && !existingVerified) {
        merged[roomId] = normalizedIncoming;
      } else if (existingVerified && !incomingVerified) {
        merged[roomId] = existing;
      } else if (existingVerified && incomingVerified) {
        // Authoritative server record (passed last in merge order) takes precedence cleanly
        merged[roomId] = normalizedIncoming;
      } else {
        // Both unverified local records: preserve first finalized competitive result (immutable)
        merged[roomId] = existing;
      }
    }
  }
  return merged;
}

export function reconcilePlayerAchievements(
  nextProgress: PlayerProgress,
  latestSolve?: {
    roomId: number;
    elapsedSeconds?: number;
    hintsUsed: number;
    mistakes: number;
    outcome?: 'solved' | 'unsuccessful';
  }
): {
  updated: PlayerProgress;
  newlyUnlockedIds: string[];
  newlyUnlockedTitles: string[];
} {
  const initialIds = normalizeAchievementIds(nextProgress.unlockedAchievements);
  const currentSet = new Set(initialIds);
  const newlyUnlockedIds: string[] = [];
  const newlyUnlockedTitles: string[] = [];

  const unlock = (id: string) => {
    if (!currentSet.has(id)) {
      currentSet.add(id);
      newlyUnlockedIds.push(id);
      newlyUnlockedTitles.push(ID_TO_TITLE.get(id) ?? id);
    }
  };

  const completed = nextProgress.completedRooms;
  const latestWasSolved = latestSolve ? latestSolve.outcome !== 'unsuccessful' : false;

  if (isSolvedRoomCompletion(completed[1])) unlock('first_breach');
  if (isSolvedRoomCompletion(completed[2]) && completed[2].hintsUsed === 0) unlock('hash_whisperer');
  if (isSolvedRoomCompletion(completed[4])) unlock('packet_surgeon');
  if ([1, 2, 3, 4, 5].every((id) => isSolvedRoomCompletion(completed[id]))) {
    unlock('perimeter_architect');
  }
  if (isSolvedRoomCompletion(completed[7])) unlock('shadowban_slayer');
  if (
    isSolvedRoomCompletion(completed[8]) &&
    ((latestWasSolved && latestSolve?.roomId === 8 && latestSolve.mistakes === 0) ||
      isFirstAttemptRoomSolve(completed[8]))
  ) {
    unlock('containment_commander');
  }
  if (isSolvedRoomCompletion(completed[9])) unlock('least_privilege');
  if (isSolvedRoomCompletion(completed[10])) unlock('apt_hunter');

  const solvedRooms = Object.values(completed).filter((r) => isSolvedRoomCompletion(r));
  const zeroHintSolvedRooms = solvedRooms.filter((r) => r.hintsUsed === 0).length;
  if (zeroHintSolvedRooms >= 5) unlock('ghost_protocol');

  if (
    (latestWasSolved && latestSolve && latestSolve.hintsUsed === 0 && latestSolve.mistakes === 0) ||
    solvedRooms.some((r) => r.hintsUsed === 0 && isFirstAttemptRoomSolve(r))
  ) {
    unlock('speedrunner');
  }
  if (nextProgress.readIntelIds.length >= 5) unlock('threat_analyst');
  if (solvedRooms.length === 10) unlock('grand_escape');

  return {
    updated: {
      ...nextProgress,
      unlockedAchievements: Array.from(currentSet),
    },
    newlyUnlockedIds,
    newlyUnlockedTitles,
  };
}
