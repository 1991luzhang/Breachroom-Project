import { ROOMS } from '../data/levels';
import type {
  AccountEntitlement,
  CampaignRoomOutcome,
  LeaderboardEntry,
  PlayerProgress,
  RoomCompletionRecord,
} from '../types/game';
import { isFirstAttemptRoomSolve, isSolvedRoomCompletion } from './achievements';

const STORAGE_KEY = 'breachroom_progress_v1';
const LOCAL_ACTIVE_CAMPAIGN_KEY = 'breachroom_active_campaign_rooms_v1';

export interface LocalActiveCampaignRoomState {
  roomId: number;
  hintsRevealed: number;
  attemptsUsed: number;
  updatedAt: string;
}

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

function loadAllLocalActiveRoomStates(): Record<number, LocalActiveCampaignRoomState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_ACTIVE_CAMPAIGN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, LocalActiveCampaignRoomState>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<number, LocalActiveCampaignRoomState> = {};
    for (const [key, val] of Object.entries(parsed)) {
      const roomId = Number(key);
      if (!Number.isInteger(roomId) || roomId < 1 || roomId > 10 || !val) continue;
      out[roomId] = {
        roomId,
        hintsRevealed: Math.max(0, Math.min(3, Math.floor(Number(val.hintsRevealed) || 0))),
        attemptsUsed: Math.max(0, Math.min(3, Math.floor(Number(val.attemptsUsed) || 0))),
        updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : new Date().toISOString(),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function loadLocalActiveCampaignRoomState(roomId: number): LocalActiveCampaignRoomState {
  const all = loadAllLocalActiveRoomStates();
  return (
    all[roomId] ?? {
      roomId,
      hintsRevealed: 0,
      attemptsUsed: 0,
      updatedAt: new Date().toISOString(),
    }
  );
}

export function saveLocalActiveCampaignRoomState(
  roomId: number,
  patch: Partial<Pick<LocalActiveCampaignRoomState, 'hintsRevealed' | 'attemptsUsed'>>
): LocalActiveCampaignRoomState {
  const all = loadAllLocalActiveRoomStates();
  const prev = all[roomId] ?? {
    roomId,
    hintsRevealed: 0,
    attemptsUsed: 0,
    updatedAt: new Date().toISOString(),
  };
  const next: LocalActiveCampaignRoomState = {
    roomId,
    hintsRevealed:
      typeof patch.hintsRevealed === 'number'
        ? Math.max(prev.hintsRevealed, Math.min(3, Math.floor(patch.hintsRevealed)))
        : prev.hintsRevealed,
    attemptsUsed:
      typeof patch.attemptsUsed === 'number'
        ? Math.max(prev.attemptsUsed, Math.min(3, Math.floor(patch.attemptsUsed)))
        : prev.attemptsUsed,
    updatedAt: new Date().toISOString(),
  };
  all[roomId] = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCAL_ACTIVE_CAMPAIGN_KEY, JSON.stringify(all));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function clearLocalActiveCampaignRoomState(roomId: number): void {
  const all = loadAllLocalActiveRoomStates();
  if (!(roomId in all)) return;
  delete all[roomId];
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCAL_ACTIVE_CAMPAIGN_KEY, JSON.stringify(all));
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function computeSummaryStats(progress: PlayerProgress) {
  const records = Object.values(progress.completedRooms).filter(Boolean);
  const roomsCompleted = records.length;
  const solvedRecords = records.filter((rec) => isSolvedRoomCompletion(rec));
  const roomsSolved = solvedRecords.length;
  const unsuccessfulRooms = roomsCompleted - roomsSolved;
  const firstAttemptSolves = solvedRecords.filter((rec) => isFirstAttemptRoomSolve(rec)).length;
  const firstAttemptSuccessRate =
    roomsCompleted > 0 ? Math.round((firstAttemptSolves / roomsCompleted) * 100) : null;
  const totalScore = solvedRecords.reduce((sum, rec) => sum + rec.bestScore, 0);
  const totalTimeSeconds = records.reduce((sum, rec) => sum + (rec.bestTimeSeconds ?? 0), 0);
  const hintsUsed = records.reduce((sum, rec) => sum + rec.hintsUsed, 0);

  const allTenCompleted = ROOMS.every((room) => Boolean(progress.completedRooms[room.id]));
  const campaignCompletedAt = allTenCompleted
    ? records.reduce<string | null>((latest, rec) => {
        if (!rec.completedAt) return latest;
        if (!latest) return rec.completedAt;
        return Date.parse(rec.completedAt) > Date.parse(latest) ? rec.completedAt : latest;
      }, null)
    : null;

  const verifiedRoomsCount = records.filter((rec) => rec.verified === true).length;
  const allCompletedVerified = roomsCompleted > 0 && verifiedRoomsCount === roomsCompleted;

  return {
    roomsCleared: roomsSolved,
    roomsCompleted,
    roomsSolved,
    unsuccessfulRooms,
    firstAttemptSolves,
    firstAttemptSuccessRate,
    totalScore,
    totalTimeSeconds,
    hintsUsed,
    achievementsUnlocked: progress.unlockedAchievements.length,
    campaignCompletedAt,
    verifiedRoomsCount,
    allCompletedVerified,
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
  leaderboardRank: number | null;
  totalRankedPlayers: number;
}> {
  const res = await fetch('/api/account/progress', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = (await res.json().catch(() => ({}))) as {
    progress?: ServerProgressDTO;
    entitlement?: AccountEntitlement;
    leaderboardRank?: number | null;
    totalRankedPlayers?: number;
    error?: string;
  };
  if (!res.ok || !data.progress || !data.entitlement) {
    throw new Error(data.error || 'Unable to load account progress.');
  }
  return {
    progress: data.progress,
    entitlement: data.entitlement,
    leaderboardRank: data.leaderboardRank ?? null,
    totalRankedPlayers: data.totalRankedPlayers ?? 0,
  };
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

export interface StartedCampaignSessionResponse {
  locked: boolean;
  sessionId?: string;
  hintsRevealed?: number;
  mistakes?: number;
  attemptsUsed?: number;
  attemptsRemaining?: number;
  maxAttempts?: number;
  isReplay?: boolean;
  finalizedRecord?: RoomCompletionRecord | null;
}

export async function startServerCampaignSession(
  roomId: number,
  idToken: string
): Promise<StartedCampaignSessionResponse> {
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
    hintsRevealed?: number;
    mistakes?: number;
    attemptsUsed?: number;
    attemptsRemaining?: number;
    maxAttempts?: number;
    isReplay?: boolean;
    finalizedRecord?: RoomCompletionRecord | null;
    error?: string;
  };
  if (!res.ok || !data.sessionId) {
    throw new Error(data.error || 'Unable to start campaign room session.');
  }
  return {
    locked: false,
    sessionId: data.sessionId,
    hintsRevealed: data.hintsRevealed ?? 0,
    mistakes: data.mistakes ?? 0,
    attemptsUsed: data.attemptsUsed ?? data.mistakes ?? 0,
    attemptsRemaining: data.attemptsRemaining ?? 3,
    maxAttempts: data.maxAttempts ?? 3,
    isReplay: Boolean(data.isReplay),
    finalizedRecord: data.finalizedRecord ?? null,
  };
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

export interface ServerCampaignMistakeResponse {
  mistakes: number;
  attemptsUsed: number;
  attemptsRemaining: number;
  maxAttempts: number;
  isReplay: boolean;
  finalized: boolean;
  outcome?: CampaignRoomOutcome;
  roomScore?: number;
  progress?: ServerProgressDTO;
  leaderboardRank?: number | null;
}

export async function recordServerCampaignMistake(
  sessionId: string,
  idToken: string
): Promise<ServerCampaignMistakeResponse | null> {
  const res = await fetch(`/api/campaign/sessions/${encodeURIComponent(sessionId)}/mistake`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({}),
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as Partial<ServerCampaignMistakeResponse> | null;
  if (!data) return null;
  const mistakes = data.mistakes ?? 0;
  const attemptsUsed = data.attemptsUsed ?? mistakes;
  const maxAttempts = data.maxAttempts ?? 3;
  return {
    mistakes,
    attemptsUsed,
    attemptsRemaining: data.attemptsRemaining ?? Math.max(0, maxAttempts - attemptsUsed),
    maxAttempts,
    isReplay: Boolean(data.isReplay),
    finalized: Boolean(data.finalized),
    outcome: data.outcome,
    roomScore: data.roomScore,
    progress: data.progress,
    leaderboardRank: data.leaderboardRank ?? null,
  };
}

export interface ServerForfeitRoomResponse {
  progress: ServerProgressDTO;
  roomScore: number;
  hintsUsed: number;
  evaluatedAttempts: number;
  outcome: CampaignRoomOutcome;
  forfeited: boolean;
  alreadyFinalized: boolean;
  leaderboardRank: number | null;
}

export async function forfeitServerCampaignRoom(
  params: {
    roomId: number;
    sessionId?: string | null;
    callsign?: string;
  },
  idToken: string
): Promise<ServerForfeitRoomResponse> {
  const res = await fetch(`/api/campaign/rooms/${params.roomId}/forfeit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      ...(params.sessionId ? { sessionId: params.sessionId } : {}),
      ...(params.callsign?.trim() ? { callsign: params.callsign.trim() } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<ServerForfeitRoomResponse> & {
    error?: string;
    errorCode?: string;
  };
  if (!res.ok || !data.progress) {
    throw new CampaignApiError(
      data.error || 'Unable to reveal solution for this campaign room.',
      res.status,
      typeof data.errorCode === 'string' ? data.errorCode : undefined
    );
  }
  return {
    progress: data.progress,
    roomScore: data.roomScore ?? 0,
    hintsUsed: data.hintsUsed ?? 0,
    evaluatedAttempts: data.evaluatedAttempts ?? 0,
    outcome: data.outcome ?? 'unsuccessful',
    forfeited: data.forfeited ?? true,
    alreadyFinalized: Boolean(data.alreadyFinalized),
    leaderboardRank: data.leaderboardRank ?? null,
  };
}

export class CampaignApiError extends Error {
  public readonly status: number;
  public readonly errorCode?: string;
  public readonly finalized?: boolean;
  public readonly progress?: ServerProgressDTO;
  public readonly leaderboardRank?: number | null;

  constructor(
    message: string,
    status: number,
    errorCode?: string,
    options?: {
      finalized?: boolean;
      progress?: ServerProgressDTO;
      leaderboardRank?: number | null;
    }
  ) {
    super(message);
    this.name = 'CampaignApiError';
    this.status = status;
    this.errorCode = errorCode;
    this.finalized = options?.finalized;
    this.progress = options?.progress;
    this.leaderboardRank = options?.leaderboardRank;
  }
}

export interface ServerVerifiedCompletionResponse {
  progress: ServerProgressDTO;
  roomScore: number;
  pointsAwarded?: number;
  isReplay?: boolean;
  outcome?: CampaignRoomOutcome;
  evaluatedAttempts?: number;
  firstAttemptSuccess?: boolean;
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
    finalized?: boolean;
  };
  if (!res.ok || !data.progress) {
    throw new CampaignApiError(
      data.error || 'Unable to verify room completion.',
      res.status,
      typeof data.errorCode === 'string' ? data.errorCode : undefined,
      {
        finalized: Boolean(data.finalized),
        progress: data.progress,
        leaderboardRank: data.leaderboardRank ?? null,
      }
    );
  }
  return {
    progress: data.progress,
    roomScore: data.roomScore ?? 0,
    pointsAwarded: data.pointsAwarded ?? data.roomScore ?? 0,
    isReplay: Boolean(data.isReplay),
    outcome: data.outcome ?? 'solved',
    evaluatedAttempts: data.evaluatedAttempts,
    firstAttemptSuccess: data.firstAttemptSuccess,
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

export async function fetchLeaderboard(idToken?: string | null): Promise<LeaderboardEntry[]> {
  const res = await fetch('/api/leaderboard', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
  });
  if (!res.ok) throw new Error('Unable to load leaderboard.');
  const data = (await res.json()) as { entries?: LeaderboardEntry[] };
  return Array.isArray(data.entries) ? data.entries : [];
}

export async function fetchLeaderboardOverview(idToken?: string | null): Promise<{
  entries: LeaderboardEntry[];
  userRank: number | null;
  totalRankedPlayers: number;
}> {
  const res = await fetch('/api/leaderboard', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
  });
  if (!res.ok) throw new Error('Unable to load leaderboard.');
  const data = (await res.json()) as {
    entries?: LeaderboardEntry[];
    userRank?: number | null;
    totalRankedPlayers?: number;
  };
  return {
    entries: Array.isArray(data.entries) ? data.entries : [],
    userRank: data.userRank ?? null,
    totalRankedPlayers: data.totalRankedPlayers ?? (Array.isArray(data.entries) ? data.entries.length : 0),
  };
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
