import type { AccountEntitlement, LeaderboardEntry, PlayerProgress, RoomCompletionRecord } from '../types/game';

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
      playerId:
        typeof parsed.playerId === 'string' && parsed.playerId.length >= 4
          ? parsed.playerId
          : fallback.playerId,
      callsign: typeof parsed.callsign === 'string' ? parsed.callsign : '',
      completedRooms:
        parsed.completedRooms && typeof parsed.completedRooms === 'object'
          ? parsed.completedRooms
          : {},
      unlockedAchievements: Array.isArray(parsed.unlockedAchievements)
        ? parsed.unlockedAchievements
        : [],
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
  const totalTimeSeconds = records.reduce((sum, rec) => sum + (rec.bestTimeSeconds ?? 0), 0);
  const hintsUsed = records.reduce((sum, rec) => sum + rec.hintsUsed, 0);
  return {
    roomsCleared,
    totalScore,
    totalTimeSeconds,
    hintsUsed,
    achievementsUnlocked: progress.unlockedAchievements.length,
  };
}

export interface ServerProgressDTO {
  uid: string;
  callsign: string;
  completedRooms: Record<number, RoomCompletionRecord>;
  unlockedAchievements: string[];
  readIntelIds: string[];
  migratedLocalAt: string | null;
  updatedAt: string;
}

export async function fetchAccountProgress(idToken: string): Promise<{
  progress: ServerProgressDTO;
  entitlement: AccountEntitlement;
}> {
  const res = await fetch('/api/account/progress', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    progress?: ServerProgressDTO;
    entitlement?: AccountEntitlement;
    error?: string;
  };
  if (!res.ok || !data.progress || !data.entitlement) {
    throw new Error(data.error || 'Unable to load account progress.');
  }
  return { progress: data.progress, entitlement: data.entitlement };
}

export async function migrateLocalProgressToServer(
  localProgress: PlayerProgress,
  idToken: string
): Promise<{
  progress: ServerProgressDTO;
  importedRoomsCount: number;
  skippedRoomsCount: number;
  alreadyMigrated: boolean;
}> {
  const res = await fetch('/api/account/migrate-progress', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      callsign: localProgress.callsign.trim(),
      completedRooms: localProgress.completedRooms,
      readIntelIds: localProgress.readIntelIds,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    progress?: ServerProgressDTO;
    importedRoomsCount?: number;
    skippedRoomsCount?: number;
    alreadyMigrated?: boolean;
    error?: string;
  };
  if (!res.ok || !data.progress) {
    throw new Error(data.error || 'Unable to migrate local progress.');
  }
  return {
    progress: data.progress,
    importedRoomsCount: data.importedRoomsCount ?? 0,
    skippedRoomsCount: data.skippedRoomsCount ?? 0,
    alreadyMigrated: Boolean(data.alreadyMigrated),
  };
}

export async function startServerCampaignSession(
  roomId: number,
  idToken: string
): Promise<{ locked: boolean; sessionId?: string }> {
  const res = await fetch(`/api/campaign/rooms/${roomId}/session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({}),
  });
  if (res.status === 403) {
    return { locked: true };
  }
  const data = (await res.json().catch(() => ({}))) as {
    sessionId?: string;
    error?: string;
  };
  if (!res.ok || !data.sessionId) {
    throw new Error(data.error || 'Unable to start campaign room session.');
  }
  return { locked: false, sessionId: data.sessionId };
}

export async function revealServerCampaignHint(sessionId: string, idToken: string): Promise<void> {
  await fetch(`/api/campaign/sessions/${encodeURIComponent(sessionId)}/hints`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({}),
  });
}

export async function recordServerCampaignMistake(sessionId: string, idToken: string): Promise<void> {
  await fetch(`/api/campaign/sessions/${encodeURIComponent(sessionId)}/mistake`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({}),
  });
}

export class CampaignApiError extends Error {
  public readonly status: number;
  public readonly errorCode?: string;

  constructor(message: string, status: number, errorCode?: string) {
    super(message);
    this.name = 'CampaignApiError';
    this.status = status;
    this.errorCode = errorCode;
  }
}

export interface ServerVerifiedCompletionResponse {
  progress: ServerProgressDTO;
  roomScore: number;
  pointsAwarded?: number;
  isReplay?: boolean;
  elapsedSeconds?: number;
  hintsUsed: number;
  mistakes: number;
  newlyUnlocked: string[];
  leaderboardRank: number | null;
}

export async function recordServerRoomCompletion(
  params: {
    roomId: number;
    sessionId: string;
    solution: Record<string, unknown>;
    callsign?: string;
  },
  idToken: string
): Promise<ServerVerifiedCompletionResponse> {
  const res = await fetch(`/api/campaign/rooms/${params.roomId}/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      sessionId: params.sessionId,
      solution: params.solution,
      callsign: params.callsign?.trim() || undefined,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<ServerVerifiedCompletionResponse> & {
    error?: string;
    errorCode?: string;
  };
  if (!res.ok || !data.progress) {
    throw new CampaignApiError(
      data.error || 'Unable to verify room completion.',
      res.status,
      typeof data.errorCode === 'string' ? data.errorCode : undefined
    );
  }
  return {
    progress: data.progress,
    roomScore: data.roomScore ?? 0,
    pointsAwarded: data.pointsAwarded ?? data.roomScore ?? 0,
    isReplay: Boolean(data.isReplay),
    elapsedSeconds: data.elapsedSeconds,
    hintsUsed: data.hintsUsed ?? 0,
    mistakes: data.mistakes ?? 0,
    newlyUnlocked: data.newlyUnlocked ?? [],
    leaderboardRank: data.leaderboardRank ?? null,
  };
}

export async function markServerIntelRead(
  intelId: string,
  idToken: string
): Promise<ServerProgressDTO> {
  const res = await fetch(`/api/campaign/intel/${encodeURIComponent(intelId)}/read`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    progress?: ServerProgressDTO;
    error?: string;
  };
  if (!res.ok || !data.progress) {
    throw new Error(data.error || 'Unable to record reviewed brief.');
  }
  return data.progress;
}

export async function fetchLeaderboard(): Promise<LeaderboardEntry[]> {
  const res = await fetch('/api/leaderboard');
  if (!res.ok) throw new Error('Unable to load leaderboard.');
  const data = (await res.json()) as { entries?: LeaderboardEntry[] };
  return Array.isArray(data.entries) ? data.entries : [];
}

export async function publishCallsignToLeaderboard(
  callsign: string,
  idToken: string
): Promise<{ entries: LeaderboardEntry[]; rank: number | null; progress: ServerProgressDTO }> {
  const res = await fetch('/api/leaderboard', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ callsign: callsign.trim() }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to publish score to leaderboard.');
  }
  return (await res.json()) as {
    entries: LeaderboardEntry[];
    rank: number | null;
    progress: ServerProgressDTO;
  };
}
