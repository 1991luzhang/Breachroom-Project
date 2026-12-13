import { ROOMS } from '../data/levels';
import type {
  AccountEntitlement,
  CampaignRoomOutcome,
  LeaderboardEntry,
  PlayerProgress,
  RoomCompletionRecord,
} from '../types/game';
import { isFirstAttemptRoomSolve, isSolvedRoomCompletion } from './achievements';

const LEGACY_STORAGE_KEY = 'breachroom_progress_v1';
const LEGACY_ACTIVE_CAMPAIGN_KEY = 'breachroom_active_campaign_rooms_v1';
const PROGRESS_STORAGE_PREFIX = 'breachroom_progress_v2:';
const ACTIVE_CAMPAIGN_PREFIX = 'breachroom_active_campaign_rooms_v2:';
const GUEST_MIGRATION_CLAIMS_KEY = 'breachroom_guest_migration_claims_v1';

export interface LocalActiveCampaignRoomState {
  roomId: number;
  hintsRevealed: number;
  attemptsUsed: number;
  updatedAt: string;
}

export interface GuestMigrationCandidate {
  snapshotId: string;
  progress: PlayerProgress;
  roomCount: number;
  intelCount: number;
}

interface GuestMigrationClaimsRecord {
  snapshotId: string;
  claimedByUid: string | null;
  claimedAt: string | null;
  dismissedByUids: string[];
}

export function getStorageScope(uid?: string | null): string {
  const clean = typeof uid === 'string' ? uid.trim() : '';
  return clean ? `user:${clean}` : 'guest';
}

function getProgressStorageKey(uid?: string | null): string {
  return `${PROGRESS_STORAGE_PREFIX}${getStorageScope(uid)}`;
}

function getActiveCampaignStorageKey(uid?: string | null): string {
  return `${ACTIVE_CAMPAIGN_PREFIX}${getStorageScope(uid)}`;
}

function generatePlayerId(): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const timePart = Date.now().toString(36);
  return `op_${timePart}_${randomPart}`;
}

function generateSnapshotId(): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const timePart = Date.now().toString(36);
  return `gs_${timePart}_${randomPart}`;
}

export function createEmptyProgress(uid?: string | null): PlayerProgress {
  const scope = typeof uid === 'string' && uid.trim() ? `uid_${uid.trim().slice(0, 12)}` : generatePlayerId();
  return {
    playerId: scope,
    callsign: '',
    completedRooms: {},
    unlockedAchievements: [],
    readIntelIds: [],
    leaderboardHidden: false,
    muted: false,
  };
}

function parseStoredProgress(raw: string | null, fallback: PlayerProgress): PlayerProgress | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PlayerProgress>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const sanitizedRooms: Record<number, RoomCompletionRecord> = {};
    if (parsed.completedRooms && typeof parsed.completedRooms === 'object' && !Array.isArray(parsed.completedRooms)) {
      for (const [k, rec] of Object.entries(parsed.completedRooms as Record<string, RoomCompletionRecord>)) {
        const roomId = Number(k);
        if (!Number.isInteger(roomId) || roomId < 1 || roomId > 10 || !rec || typeof rec !== 'object') continue;
        sanitizedRooms[roomId] = {
          ...rec,
          roomId,
        };
      }
    }
    return {
      playerId:
        typeof parsed.playerId === 'string' && parsed.playerId.length >= 4
          ? parsed.playerId
          : fallback.playerId,
      callsign: typeof parsed.callsign === 'string' ? parsed.callsign : '',
      completedRooms: sanitizedRooms,
      unlockedAchievements: Array.isArray(parsed.unlockedAchievements)
        ? parsed.unlockedAchievements.filter((id): id is string => typeof id === 'string')
        : [],
      readIntelIds: Array.isArray(parsed.readIntelIds)
        ? parsed.readIntelIds.filter((id): id is string => typeof id === 'string')
        : [],
      leaderboardHidden: parsed.leaderboardHidden === true,
      muted: Boolean(parsed.muted),
    };
  } catch {
    return null;
  }
}

function readGuestClaims(): GuestMigrationClaimsRecord {
  const fresh: GuestMigrationClaimsRecord = {
    snapshotId: generateSnapshotId(),
    claimedByUid: null,
    claimedAt: null,
    dismissedByUids: [],
  };
  if (typeof window === 'undefined') return fresh;
  try {
    const raw = window.localStorage.getItem(GUEST_MIGRATION_CLAIMS_KEY);
    if (!raw) {
      window.localStorage.setItem(GUEST_MIGRATION_CLAIMS_KEY, JSON.stringify(fresh));
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<GuestMigrationClaimsRecord>;
    if (!parsed || typeof parsed !== 'object') return fresh;
    return {
      snapshotId:
        typeof parsed.snapshotId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(parsed.snapshotId)
          ? parsed.snapshotId
          : fresh.snapshotId,
      claimedByUid: typeof parsed.claimedByUid === 'string' && parsed.claimedByUid.trim() ? parsed.claimedByUid.trim() : null,
      claimedAt: typeof parsed.claimedAt === 'string' ? parsed.claimedAt : null,
      dismissedByUids: Array.isArray(parsed.dismissedByUids)
        ? parsed.dismissedByUids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [],
    };
  } catch {
    return fresh;
  }
}

function writeGuestClaims(claims: GuestMigrationClaimsRecord): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GUEST_MIGRATION_CLAIMS_KEY, JSON.stringify(claims));
  } catch {
    // Ignore storage quota errors
  }
}

function hasProgressRecords(progress: PlayerProgress): boolean {
  return Object.keys(progress.completedRooms).length > 0 || progress.readIntelIds.length > 0;
}

export function loadProgress(uid?: string | null): PlayerProgress {
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  const fallback = createEmptyProgress(cleanUid);

  if (typeof window === 'undefined') return fallback;

  const scopedKey = getProgressStorageKey(cleanUid);
  const parsedScoped = parseStoredProgress(window.localStorage.getItem(scopedKey), fallback);
  if (parsedScoped) {
    return parsedScoped;
  }

  // Authenticated accounts NEVER inherit legacy shared v1 or guest localStorage data automatically.
  if (cleanUid) {
    return fallback;
  }

  // Guest-only one-time bootstrap from legacy v1 key so guest browsers retain existing offline work.
  const legacyParsed = parseStoredProgress(window.localStorage.getItem(LEGACY_STORAGE_KEY), fallback);
  if (legacyParsed) {
    try {
      window.localStorage.setItem(scopedKey, JSON.stringify(legacyParsed));
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // Ignore storage quota errors cleanly
    }
    return legacyParsed;
  }

  try {
    window.localStorage.setItem(scopedKey, JSON.stringify(fallback));
  } catch {
    // Ignore storage quota errors cleanly
  }
  return fallback;
}

export function saveProgress(progress: PlayerProgress, uid?: string | null): void {
  if (typeof window === 'undefined') return;
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  const scopedKey = getProgressStorageKey(cleanUid);
  try {
    window.localStorage.setItem(scopedKey, JSON.stringify(progress));
    // If a new genuine guest session saves progress after an earlier guest snapshot was claimed,
    // rotate a fresh unclaimed guest snapshot ID for future explicit opt-in checks.
    if (!cleanUid && hasProgressRecords(progress)) {
      const claims = readGuestClaims();
      if (claims.claimedByUid !== null) {
        writeGuestClaims({
          snapshotId: generateSnapshotId(),
          claimedByUid: null,
          claimedAt: null,
          dismissedByUids: [],
        });
      }
    }
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function clearUserProgressCache(uid: string): void {
  if (typeof window === 'undefined' || !uid.trim()) return;
  try {
    window.localStorage.removeItem(getProgressStorageKey(uid));
    window.localStorage.removeItem(getActiveCampaignStorageKey(uid));
  } catch {
    // Ignore storage errors cleanly
  }
}

export function getPendingGuestMigrationCandidate(
  uid: string,
  serverAlreadyMigrated: boolean
): GuestMigrationCandidate | null {
  if (typeof window === 'undefined' || !uid.trim() || serverAlreadyMigrated) {
    return null;
  }
  const claims = readGuestClaims();
  if (claims.claimedByUid !== null || claims.dismissedByUids.includes(uid)) {
    return null;
  }
  const guestProgress = loadProgress(null);
  const roomCount = Object.keys(guestProgress.completedRooms).length;
  const intelCount = guestProgress.readIntelIds.length;
  if (roomCount === 0 && intelCount === 0) {
    return null;
  }
  return {
    snapshotId: claims.snapshotId,
    progress: guestProgress,
    roomCount,
    intelCount,
  };
}

export function clearGuestCampaignProgress(): void {
  if (typeof window === 'undefined') return;
  const currentGuest = loadProgress(null);
  const cleared: PlayerProgress = {
    ...currentGuest,
    completedRooms: {},
    unlockedAchievements: [],
    readIntelIds: [],
  };
  try {
    window.localStorage.setItem(getProgressStorageKey(null), JSON.stringify(cleared));
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    window.localStorage.removeItem(getActiveCampaignStorageKey(null));
    window.localStorage.removeItem(LEGACY_ACTIVE_CAMPAIGN_KEY);
  } catch {
    // Ignore storage errors cleanly
  }
}

export function markGuestSnapshotClaimed(snapshotId: string, uid: string): void {
  if (typeof window === 'undefined' || !uid.trim()) return;
  const current = readGuestClaims();
  writeGuestClaims({
    snapshotId: snapshotId || current.snapshotId,
    claimedByUid: uid.trim(),
    claimedAt: new Date().toISOString(),
    dismissedByUids: Array.from(new Set([...current.dismissedByUids, uid.trim()])),
  });
  clearGuestCampaignProgress();
}

export function markGuestSnapshotDismissed(snapshotId: string, uid: string): void {
  if (typeof window === 'undefined' || !uid.trim()) return;
  const current = readGuestClaims();
  writeGuestClaims({
    ...current,
    snapshotId: snapshotId || current.snapshotId,
    dismissedByUids: Array.from(new Set([...current.dismissedByUids, uid.trim()])),
  });
}

function loadAllLocalActiveRoomStates(uid?: string | null): Record<number, LocalActiveCampaignRoomState> {
  if (typeof window === 'undefined') return {};
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  const scopedKey = getActiveCampaignStorageKey(cleanUid);
  try {
    let raw = window.localStorage.getItem(scopedKey);
    if (!raw && !cleanUid) {
      // Guest-only fallback promotion from legacy active campaign state
      const legacyRaw = window.localStorage.getItem(LEGACY_ACTIVE_CAMPAIGN_KEY);
      if (legacyRaw) {
        window.localStorage.setItem(scopedKey, legacyRaw);
        window.localStorage.removeItem(LEGACY_ACTIVE_CAMPAIGN_KEY);
        raw = legacyRaw;
      }
    }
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

export function loadLocalActiveCampaignRoomState(
  roomId: number,
  uid?: string | null
): LocalActiveCampaignRoomState {
  const all = loadAllLocalActiveRoomStates(uid);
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
  patch: Partial<Pick<LocalActiveCampaignRoomState, 'hintsRevealed' | 'attemptsUsed'>>,
  uid?: string | null
): LocalActiveCampaignRoomState {
  const all = loadAllLocalActiveRoomStates(uid);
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
      window.localStorage.setItem(getActiveCampaignStorageKey(uid), JSON.stringify(all));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function clearLocalActiveCampaignRoomState(roomId: number, uid?: string | null): void {
  const all = loadAllLocalActiveRoomStates(uid);
  if (!(roomId in all)) return;
  delete all[roomId];
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getActiveCampaignStorageKey(uid), JSON.stringify(all));
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function clearAllLocalActiveCampaignRoomStates(uid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getActiveCampaignStorageKey(uid));
  } catch {
    // Ignore storage errors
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
  leaderboardHidden?: boolean;
  updatedAt: string;
}

export async function fetchAccountProgress(
  idToken: string,
  signal?: AbortSignal
): Promise<{
  progress: ServerProgressDTO;
  entitlement: AccountEntitlement;
  leaderboardRank: number | null;
  totalRankedPlayers: number;
}> {
  const res = await fetch('/api/account/progress', {
    headers: { Authorization: `Bearer ${idToken}` },
    signal,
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
  idToken: string,
  options?: {
    guestSnapshotId?: string;
    signal?: AbortSignal;
  }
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
    signal: options?.signal,
    body: JSON.stringify({
      callsign: localProgress.callsign.trim(),
      completedRooms: localProgress.completedRooms,
      readIntelIds: localProgress.readIntelIds,
      ...(options?.guestSnapshotId ? { guestSnapshotId: options.guestSnapshotId } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    progress?: ServerProgressDTO;
    importedRoomsCount?: number;
    skippedRoomsCount?: number;
    alreadyMigrated?: boolean;
    error?: string;
    errorCode?: string;
  };
  if (!res.ok || !data.progress) {
    throw new CampaignApiError(
      data.error || 'Unable to migrate local progress.',
      res.status,
      typeof data.errorCode === 'string' ? data.errorCode : undefined
    );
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
  public readonly mistakes?: number;
  public readonly attemptsUsed?: number;
  public readonly attemptsRemaining?: number | null;
  public readonly isReplay?: boolean;

  constructor(
    message: string,
    status: number,
    errorCode?: string,
    options?: {
      finalized?: boolean;
      progress?: ServerProgressDTO;
      leaderboardRank?: number | null;
      mistakes?: number;
      attemptsUsed?: number;
      attemptsRemaining?: number | null;
      isReplay?: boolean;
    }
  ) {
    super(message);
    this.name = 'CampaignApiError';
    this.status = status;
    this.errorCode = errorCode;
    this.finalized = options?.finalized;
    this.progress = options?.progress;
    this.leaderboardRank = options?.leaderboardRank;
    this.mistakes = options?.mistakes;
    this.attemptsUsed = options?.attemptsUsed;
    this.attemptsRemaining = options?.attemptsRemaining;
    this.isReplay = options?.isReplay;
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
    attemptsUsed?: number;
    attemptsRemaining?: number | null;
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
        mistakes: typeof data.mistakes === 'number' ? data.mistakes : undefined,
        attemptsUsed: typeof data.attemptsUsed === 'number' ? data.attemptsUsed : undefined,
        attemptsRemaining:
          typeof data.attemptsRemaining === 'number' || data.attemptsRemaining === null
            ? data.attemptsRemaining
            : undefined,
        isReplay: typeof data.isReplay === 'boolean' ? data.isReplay : undefined,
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

export async function fetchLeaderboard(
  idToken?: string | null,
  signal?: AbortSignal
): Promise<LeaderboardEntry[]> {
  const res = await fetch('/api/leaderboard', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
    signal,
  });
  if (!res.ok) throw new Error('Unable to load leaderboard.');
  const data = (await res.json()) as { entries?: LeaderboardEntry[] };
  return Array.isArray(data.entries) ? data.entries : [];
}

export async function fetchLeaderboardOverview(
  idToken?: string | null,
  signal?: AbortSignal
): Promise<{
  entries: LeaderboardEntry[];
  userRank: number | null;
  totalRankedPlayers: number;
  userWithdrawn?: boolean;
  hasCallsign?: boolean;
}> {
  const res = await fetch('/api/leaderboard', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
    signal,
  });
  if (!res.ok) throw new Error('Unable to load leaderboard.');
  const data = (await res.json()) as {
    entries?: LeaderboardEntry[];
    userRank?: number | null;
    totalRankedPlayers?: number;
    userWithdrawn?: boolean;
    hasCallsign?: boolean;
  };
  return {
    entries: Array.isArray(data.entries) ? data.entries : [],
    userRank: data.userRank ?? null,
    totalRankedPlayers: data.totalRankedPlayers ?? (Array.isArray(data.entries) ? data.entries.length : 0),
    userWithdrawn: typeof data.userWithdrawn === 'boolean' ? data.userWithdrawn : undefined,
    hasCallsign: typeof data.hasCallsign === 'boolean' ? data.hasCallsign : undefined,
  };
}

export async function publishCallsignToLeaderboard(
  callsign: string | undefined,
  idToken: string
): Promise<{
  entries: LeaderboardEntry[];
  rank: number | null;
  totalRankedPlayers?: number;
  progress: ServerProgressDTO;
}> {
  const trimmed = typeof callsign === 'string' ? callsign.trim() : '';
  const res = await fetch('/api/leaderboard', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(trimmed ? { callsign: trimmed } : {}),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to publish score to leaderboard.');
  }
  return (await res.json()) as {
    entries: LeaderboardEntry[];
    rank: number | null;
    totalRankedPlayers?: number;
    progress: ServerProgressDTO;
  };
}

export async function withdrawFromLeaderboard(
  idToken: string
): Promise<{
  entries: LeaderboardEntry[];
  rank: null;
  totalRankedPlayers: number;
  progress: ServerProgressDTO;
  withdrawn: boolean;
}> {
  const res = await fetch('/api/leaderboard', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to remove score from leaderboard.');
  }
  return (await res.json()) as {
    entries: LeaderboardEntry[];
    rank: null;
    totalRankedPlayers: number;
    progress: ServerProgressDTO;
    withdrawn: boolean;
  };
}
