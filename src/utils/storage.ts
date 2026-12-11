import type { LeaderboardEntry, PlayerProgress } from '../types/game';

const STORAGE_KEY = 'breachroom_progress_v1';

function generatePlayerId(): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const timePart = Date.now().toString(36);
  return `op_${timePart}_${randomPart}`;
}

export function loadProgress(): PlayerProgress {
  const fallback: PlayerProgress = {
    playerId: generatePlayerId(),
    callsign: '',
    completedRooms: {},
    unlockedAchievements: [],
    readIntelIds: [],
    muted: false,
  };

  if (typeof window === 'undefined') return fallback;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback));
      return fallback;
    }
    const parsed = JSON.parse(raw) as Partial<PlayerProgress>;
    return {
      playerId: typeof parsed.playerId === 'string' && parsed.playerId.length >= 4 ? parsed.playerId : fallback.playerId,
      callsign: typeof parsed.callsign === 'string' ? parsed.callsign : '',
      completedRooms: parsed.completedRooms && typeof parsed.completedRooms === 'object' ? parsed.completedRooms : {},
      unlockedAchievements: Array.isArray(parsed.unlockedAchievements) ? parsed.unlockedAchievements : [],
      readIntelIds: Array.isArray(parsed.readIntelIds) ? parsed.readIntelIds : [],
      muted: Boolean(parsed.muted),
    };
  } catch {
    return fallback;
  }
}

export function saveProgress(progress: PlayerProgress): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function computeSummaryStats(progress: PlayerProgress) {
  const records = Object.values(progress.completedRooms);
  const roomsCleared = records.length;
  const totalScore = records.reduce((sum, rec) => sum + rec.bestScore, 0);
  const totalTimeSeconds = records.reduce((sum, rec) => sum + rec.bestTimeSeconds, 0);
  const hintsUsed = records.reduce((sum, rec) => sum + rec.hintsUsed, 0);
  return {
    roomsCleared,
    totalScore,
    totalTimeSeconds,
    hintsUsed,
    achievementsUnlocked: progress.unlockedAchievements.length,
  };
}

export async function fetchLeaderboard(): Promise<LeaderboardEntry[]> {
  const res = await fetch('/api/leaderboard');
  if (!res.ok) throw new Error('Unable to load leaderboard.');
  const data = (await res.json()) as { entries?: LeaderboardEntry[] };
  return Array.isArray(data.entries) ? data.entries : [];
}

export async function submitLeaderboardScore(
  progress: PlayerProgress
): Promise<{ entries: LeaderboardEntry[]; rank: number }> {
  const stats = computeSummaryStats(progress);
  const res = await fetch('/api/leaderboard', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      playerId: progress.playerId,
      callsign: progress.callsign.trim(),
      score: stats.totalScore,
      roomsCleared: stats.roomsCleared,
      totalTimeSeconds: stats.totalTimeSeconds,
      hintsUsed: stats.hintsUsed,
      achievementsUnlocked: stats.achievementsUnlocked,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to submit score to leaderboard.');
  }
  return (await res.json()) as { entries: LeaderboardEntry[]; rank: number };
}
