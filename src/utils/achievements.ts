import { ACHIEVEMENTS } from '../data/levels';
import type { PlayerProgress, RoomCompletionRecord } from '../types/game';

const VALID_ACHIEVEMENT_IDS = new Set(ACHIEVEMENTS.map((a) => a.id));
const TITLE_TO_ID = new Map(ACHIEVEMENTS.map((a) => [a.title.toLowerCase(), a.id]));
const ID_TO_TITLE = new Map(ACHIEVEMENTS.map((a) => [a.id, a.title]));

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
      const existing = merged[roomId];
      if (!existing) {
        merged[roomId] = { ...rec, roomId };
        continue;
      }
      const existingVerified = existing.verified === true;
      const incomingVerified = rec.verified === true;
      if (incomingVerified && !existingVerified) {
        merged[roomId] = { ...rec, roomId };
      } else if (existingVerified && !incomingVerified) {
        merged[roomId] = existing;
      } else {
        merged[roomId] = {
          roomId,
          bestScore: Math.max(existing.bestScore, rec.bestScore),
          bestTimeSeconds:
            existing.bestTimeSeconds && rec.bestTimeSeconds
              ? Math.min(existing.bestTimeSeconds, rec.bestTimeSeconds)
              : existing.bestTimeSeconds ?? rec.bestTimeSeconds ?? 1,
          hintsUsed: Math.min(existing.hintsUsed, rec.hintsUsed),
          attempts: Math.max(existing.attempts, rec.attempts),
          completedAt: rec.completedAt || existing.completedAt,
          verified: existingVerified || incomingVerified,
        };
      }
    }
  }
  return merged;
}

export function reconcilePlayerAchievements(
  nextProgress: PlayerProgress,
  latestSolve?: { roomId: number; elapsedSeconds?: number; hintsUsed: number; mistakes: number }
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

  if (completed[1]) unlock('first_breach');
  if (completed[2] && completed[2].hintsUsed === 0) unlock('hash_whisperer');
  if (completed[4]) unlock('packet_surgeon');
  if ([1, 2, 3, 4, 5].every((id) => Boolean(completed[id]))) unlock('perimeter_architect');
  if (completed[7]) unlock('shadowban_slayer');
  if (latestSolve?.roomId === 8 && latestSolve.mistakes === 0) unlock('containment_commander');
  if (completed[9]) unlock('least_privilege');
  if (completed[10]) unlock('apt_hunter');

  const zeroHintRooms = Object.values(completed).filter((r) => r.hintsUsed === 0).length;
  if (zeroHintRooms >= 5) unlock('ghost_protocol');

  if (latestSolve && latestSolve.hintsUsed === 0 && latestSolve.mistakes === 0) {
    unlock('speedrunner');
  }
  if (nextProgress.readIntelIds.length >= 5) unlock('threat_analyst');
  if (Object.keys(completed).length === 10) unlock('grand_escape');

  return {
    updated: {
      ...nextProgress,
      unlockedAchievements: Array.from(currentSet),
    },
    newlyUnlockedIds,
    newlyUnlockedTitles,
  };
}
