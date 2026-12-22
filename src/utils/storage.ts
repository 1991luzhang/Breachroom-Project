import {
  isCampaignRoomGuestLocked,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../../shared/guestEntitlements';
import { ROOMS } from '../data/levels';
import type {
  AccountEntitlement,
  CampaignRoomOutcome,
  LeaderboardEntry,
  PlayerProgress,
  Room3EvaluationTraceItem,
  RoomCompletionRecord,
  UnifiedSolutionAnalysis,
} from '../types/game';
import { isFirstAttemptRoomSolve, isSolvedRoomCompletion } from './achievements';
import { isEligibilityRequiredResponse } from './eligibilityTransport';
import { fetchJsonWithTimeout, isTimeoutError } from './fetchWithTimeout';

const LEGACY_STORAGE_KEY = 'breachroom_progress_v1';
const LEGACY_ACTIVE_CAMPAIGN_KEY = 'breachroom_active_campaign_rooms_v1';
const PROGRESS_STORAGE_PREFIX = 'breachroom_progress_v2:';
const ACTIVE_CAMPAIGN_PREFIX = 'breachroom_active_campaign_rooms_v2:';
const CAMPAIGN_ROOM_DRAFTS_PREFIX = 'breachroom_campaign_room_drafts_v1:';
const CAMPAIGN_ROOM_DRAFTS_V2_PREFIX = 'breachroom_campaign_room_drafts_v2:';
const GUEST_MIGRATION_CLAIMS_KEY = 'breachroom_guest_migration_claims_v1';
const GUEST_CAMPAIGN_CLIENT_ID_KEY = 'breachroom_guest_campaign_client_id';

export interface LocalActiveCampaignRoomState {
  roomId: number;
  hintsRevealed: number;
  attemptsUsed: number;
  updatedAt: string;
}

export interface CampaignRoomSavedDraft {
  roomId: number;
  puzzleState: Record<string, unknown>;
  notes?: string;
  isReplay: boolean;
  completed?: boolean;
  hintsRevealed?: number;
  attemptsUsed?: number;
  updatedAt: string;
}

export interface CampaignRoomDraftSlots {
  roomId: number;
  officialDraft: CampaignRoomSavedDraft | null;
  replayDraft: CampaignRoomSavedDraft | null;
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

function getCampaignRoomDraftsStorageKey(uid?: string | null): string {
  return `${CAMPAIGN_ROOM_DRAFTS_PREFIX}${getStorageScope(uid)}`;
}

function getCampaignRoomDraftsV2StorageKey(uid?: string | null): string {
  return `${CAMPAIGN_ROOM_DRAFTS_V2_PREFIX}${getStorageScope(uid)}`;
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

export function getGuestCampaignClientId(): string {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 'guest_ssr';
  }
  try {
    const existing = window.localStorage.getItem(GUEST_CAMPAIGN_CLIENT_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,64}$/.test(existing)) {
      return existing;
    }
    const fresh = generateSnapshotId().replace(/^gs_/, 'gc_');
    window.localStorage.setItem(GUEST_CAMPAIGN_CLIENT_ID_KEY, fresh);
    return fresh;
  } catch {
    return 'guest_default';
  }
}

export function clearGuestCampaignClientId(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(GUEST_CAMPAIGN_CLIENT_ID_KEY);
  } catch {
    // Ignore storage errors cleanly
  }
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
        if (
          !Number.isInteger(roomId) ||
          roomId < 1 ||
          roomId > 10 ||
          !rec ||
          typeof rec !== 'object' ||
          Array.isArray(rec)
        ) {
          continue;
        }
        if (rec.bestScore !== undefined && (typeof rec.bestScore !== 'number' || !Number.isFinite(rec.bestScore))) {
          continue;
        }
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

export function hasMeaningfulCampaignProgress(
  progress: PlayerProgress | null | undefined
): boolean {
  if (!progress) return false;
  return (
    Object.keys(progress.completedRooms).length > 0 ||
    progress.readIntelIds.length > 0 ||
    progress.unlockedAchievements.length > 0
  );
}

/**
 * Loads cached Campaign progress strictly for the specified authenticated UID.
 * Returns null if no valid cache exists or storage is unavailable/corrupted.
 * Never falls back to guest or legacy shared keys.
 */
export function loadCachedProgress(uid: string): PlayerProgress | null {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid || typeof window === 'undefined' || !window.localStorage) {
    return null;
  }
  try {
    const scopedKey = getProgressStorageKey(cleanUid);
    const raw = window.localStorage.getItem(scopedKey);
    if (!raw) return null;
    const fallback = createEmptyProgress(cleanUid);
    return parseStoredProgress(raw, fallback);
  } catch {
    return null;
  }
}

export function loadProgress(uid?: string | null): PlayerProgress {
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  const fallback = createEmptyProgress(cleanUid);

  if (typeof window === 'undefined') return fallback;

  if (cleanUid) {
    // Authenticated accounts NEVER inherit legacy shared v1 or guest localStorage data automatically.
    return loadCachedProgress(cleanUid) ?? fallback;
  }

  const scopedKey = getProgressStorageKey(null);
  let rawScoped: string | null = null;
  try {
    rawScoped = window.localStorage.getItem(scopedKey);
  } catch {
    return fallback;
  }
  const parsedScoped = parseStoredProgress(rawScoped, fallback);
  if (parsedScoped) {
    return parsedScoped;
  }

  // Guest-only one-time bootstrap from legacy v1 key so guest browsers retain existing offline work.
  let legacyRaw: string | null = null;
  try {
    legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
  } catch {
    return fallback;
  }
  const legacyParsed = parseStoredProgress(legacyRaw, fallback);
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

export function saveProgress(progress: PlayerProgress, uid?: string | null): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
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
    return true;
  } catch {
    return false;
  }
}

export function clearUserProgressCache(uid: string): void {
  if (typeof window === 'undefined' || !uid.trim()) return;
  try {
    window.localStorage.removeItem(getProgressStorageKey(uid));
    window.localStorage.removeItem(getActiveCampaignStorageKey(uid));
    window.localStorage.removeItem(getCampaignRoomDraftsStorageKey(uid));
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
    window.localStorage.removeItem(getCampaignRoomDraftsStorageKey(null));
    window.localStorage.removeItem(LEGACY_ACTIVE_CAMPAIGN_KEY);
    clearGuestCampaignClientId();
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

function parseDraftIsoMs(iso: unknown): number {
  if (typeof iso !== 'string' || !iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function sanitizeCampaignRoomSavedDraft(
  roomId: number,
  raw: unknown,
  fallbackIsReplay: boolean
): CampaignRoomSavedDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Partial<CampaignRoomSavedDraft>;
  if (!rec.puzzleState || typeof rec.puzzleState !== 'object' || Array.isArray(rec.puzzleState)) {
    return null;
  }
  return {
    roomId,
    puzzleState: rec.puzzleState as Record<string, unknown>,
    ...(typeof rec.notes === 'string' ? { notes: rec.notes } : {}),
    isReplay: typeof rec.isReplay === 'boolean' ? rec.isReplay : fallbackIsReplay,
    ...(typeof rec.completed === 'boolean' ? { completed: rec.completed } : {}),
    ...(typeof rec.hintsRevealed === 'number' && Number.isFinite(rec.hintsRevealed)
      ? { hintsRevealed: Math.max(0, Math.min(3, Math.floor(rec.hintsRevealed))) }
      : {}),
    ...(typeof rec.attemptsUsed === 'number' && Number.isFinite(rec.attemptsUsed)
      ? { attemptsUsed: Math.max(0, Math.min(3, Math.floor(rec.attemptsUsed))) }
      : {}),
    updatedAt:
      typeof rec.updatedAt === 'string' && parseDraftIsoMs(rec.updatedAt) > 0
        ? rec.updatedAt
        : new Date(0).toISOString(),
  };
}

function loadAllCampaignRoomDraftSlots(
  uid?: string | null
): Record<number, CampaignRoomDraftSlots> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  const out: Record<number, CampaignRoomDraftSlots> = {};

  // Read legacy v1 format first so upgrades preserve existing single-slot drafts.
  try {
    const legacyRaw = window.localStorage.getItem(getCampaignRoomDraftsStorageKey(uid));
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
          const roomId = Number(key);
          if (!Number.isInteger(roomId) || roomId < 1 || roomId > 10) continue;
          const draft = sanitizeCampaignRoomSavedDraft(roomId, val, false);
          if (!draft) continue;
          out[roomId] = {
            roomId,
            officialDraft: draft.isReplay ? null : draft,
            replayDraft: draft.isReplay ? draft : null,
          };
        }
      }
    }
  } catch {
    // Ignore malformed legacy draft records
  }

  try {
    const raw = window.localStorage.getItem(getCampaignRoomDraftsV2StorageKey(uid));
    if (!raw) return out;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      const roomId = Number(key);
      if (!Number.isInteger(roomId) || roomId < 1 || roomId > 10) continue;
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const rec = val as Partial<CampaignRoomDraftSlots>;
      const official = sanitizeCampaignRoomSavedDraft(roomId, rec.officialDraft, false);
      const replay = sanitizeCampaignRoomSavedDraft(roomId, rec.replayDraft, true);
      if (official || replay) {
        out[roomId] = {
          roomId,
          officialDraft: official
            ? { ...official, isReplay: false }
            : out[roomId]?.officialDraft ?? null,
          replayDraft: replay
            ? { ...replay, isReplay: true }
            : out[roomId]?.replayDraft ?? null,
        };
      }
    }
  } catch {
    // Ignore malformed v2 draft records
  }

  return out;
}

function writeAllCampaignRoomDraftSlots(
  all: Record<number, CampaignRoomDraftSlots>,
  uid?: string | null
): { ok: boolean; error?: string } {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ok: false, error: 'Local storage is unavailable.' };
  }
  try {
    window.localStorage.setItem(getCampaignRoomDraftsV2StorageKey(uid), JSON.stringify(all));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to write draft to local storage.',
    };
  }
}

export function loadCampaignRoomDraftSlots(
  roomId: number,
  uid?: string | null
): CampaignRoomDraftSlots {
  if (!Number.isInteger(roomId) || roomId < 1 || roomId > 10) {
    return { roomId, officialDraft: null, replayDraft: null };
  }
  const all = loadAllCampaignRoomDraftSlots(uid);
  return all[roomId] ?? { roomId, officialDraft: null, replayDraft: null };
}

export function pickLatestCampaignRoomDraft(
  slots: CampaignRoomDraftSlots | null | undefined
): CampaignRoomSavedDraft | null {
  if (!slots) return null;
  const official = slots.officialDraft;
  const replay = slots.replayDraft;
  if (official && replay) {
    const officialMs = parseDraftIsoMs(official.updatedAt);
    const replayMs = parseDraftIsoMs(replay.updatedAt);
    return replayMs >= officialMs ? replay : official;
  }
  return replay ?? official ?? null;
}

export function hasUnfinishedReplayDraft(roomId: number, uid?: string | null): boolean {
  const slots = loadCampaignRoomDraftSlots(roomId, uid);
  return Boolean(slots.replayDraft && slots.replayDraft.completed !== true);
}

export function hasUnfinishedCampaignOfficialProgress(
  roomId: number,
  uid?: string | null
): boolean {
  const slots = loadCampaignRoomDraftSlots(roomId, uid);
  if (slots.officialDraft && slots.officialDraft.completed !== true) {
    return true;
  }
  const active = loadLocalActiveCampaignRoomState(roomId, uid);
  return active.hintsRevealed > 0 || active.attemptsUsed > 0;
}

export type CampaignRoomActionKind = 'enter' | 'resume' | 'review' | 'locked' | 'guest_locked';

export interface CampaignRoomActionResolution {
  action: CampaignRoomActionKind;
  label: 'Enter Room' | 'Resume' | 'Review' | 'Complete Previous' | typeof SIGN_UP_TO_UNLOCK_LABEL;
  launchMode: 'play' | 'review' | 'resume-replay';
  isReplayResume: boolean;
}

export function resolveCampaignRoomAction(params: {
  roomId: number;
  isCompleted: boolean;
  isUnlocked: boolean;
  isGuestLocked?: boolean;
  uid?: string | null;
}): CampaignRoomActionResolution {
  const {
    roomId,
    isCompleted,
    isUnlocked,
    isGuestLocked = params.uid !== undefined ? isCampaignRoomGuestLocked(Boolean(params.uid), params.roomId) : false,
    uid,
  } = params;
  if (isGuestLocked) {
    return {
      action: 'guest_locked',
      label: SIGN_UP_TO_UNLOCK_LABEL,
      launchMode: 'play',
      isReplayResume: false,
    };
  }
  if (isCompleted) {
    if (hasUnfinishedReplayDraft(roomId, uid)) {
      return {
        action: 'resume',
        label: 'Resume',
        launchMode: 'resume-replay',
        isReplayResume: true,
      };
    }
    return {
      action: 'review',
      label: 'Review',
      launchMode: 'review',
      isReplayResume: false,
    };
  }
  if (!isUnlocked) {
    return {
      action: 'locked',
      label: 'Complete Previous',
      launchMode: 'play',
      isReplayResume: false,
    };
  }
  if (hasUnfinishedCampaignOfficialProgress(roomId, uid)) {
    return {
      action: 'resume',
      label: 'Resume',
      launchMode: 'play',
      isReplayResume: false,
    };
  }
  return {
    action: 'enter',
    label: 'Enter Room',
    launchMode: 'play',
    isReplayResume: false,
  };
}

export function loadCampaignRoomDraft(
  roomId: number,
  uid?: string | null
): CampaignRoomSavedDraft | null {
  const slots = loadCampaignRoomDraftSlots(roomId, uid);
  return pickLatestCampaignRoomDraft(slots);
}

export function saveCampaignRoomDraftWithStatus(
  roomId: number,
  patch: {
    puzzleState: Record<string, unknown>;
    notes?: string;
    isReplay: boolean;
    completed?: boolean;
    hintsRevealed?: number;
    attemptsUsed?: number;
    updatedAt?: string;
  },
  uid?: string | null
): { saved: CampaignRoomSavedDraft; ok: boolean; stale?: boolean; error?: string } {
  const all = loadAllCampaignRoomDraftSlots(uid);
  const current = all[roomId] ?? { roomId, officialDraft: null, replayDraft: null };
  const isReplay = Boolean(patch.isReplay);
  const existingSlot = isReplay ? current.replayDraft : current.officialDraft;
  const existingMs = parseDraftIsoMs(existingSlot?.updatedAt);
  const requestedMs = parseDraftIsoMs(patch.updatedAt);

  // Reject stale overwrites if a strictly newer draft is already stored in this slot.
  if (existingSlot && requestedMs > 0 && requestedMs < existingMs) {
    return { saved: existingSlot, ok: true, stale: true };
  }

  const effectiveMs =
    requestedMs > 0
      ? Math.max(requestedMs, existingMs)
      : Math.max(Date.now(), existingMs + 1);
  const next: CampaignRoomSavedDraft = {
    roomId,
    puzzleState: { ...patch.puzzleState },
    ...(typeof patch.notes === 'string'
      ? { notes: patch.notes }
      : existingSlot?.notes !== undefined
        ? { notes: existingSlot.notes }
        : {}),
    isReplay,
    ...(typeof patch.completed === 'boolean' ? { completed: patch.completed } : {}),
    ...(typeof patch.hintsRevealed === 'number'
      ? { hintsRevealed: Math.max(0, Math.min(3, Math.floor(patch.hintsRevealed))) }
      : {}),
    ...(typeof patch.attemptsUsed === 'number'
      ? { attemptsUsed: Math.max(0, Math.min(3, Math.floor(patch.attemptsUsed))) }
      : {}),
    updatedAt: new Date(effectiveMs).toISOString(),
  };

  all[roomId] = {
    roomId,
    officialDraft: isReplay ? current.officialDraft : next,
    replayDraft: isReplay ? next : current.replayDraft,
  };
  const writeResult = writeAllCampaignRoomDraftSlots(all, uid);
  return {
    saved: next,
    ok: writeResult.ok,
    ...(writeResult.error ? { error: writeResult.error } : {}),
  };
}

export function saveCampaignRoomDraft(
  roomId: number,
  patch: {
    puzzleState: Record<string, unknown>;
    notes?: string;
    isReplay: boolean;
    completed?: boolean;
    hintsRevealed?: number;
    attemptsUsed?: number;
    updatedAt?: string;
  },
  uid?: string | null
): CampaignRoomSavedDraft {
  return saveCampaignRoomDraftWithStatus(roomId, patch, uid).saved;
}

export function mergeServerCampaignRoomDraftSlots(
  serverSlots: CampaignRoomDraftSlots | null | undefined,
  uid?: string | null
): CampaignRoomDraftSlots | null {
  if (!serverSlots || !Number.isInteger(serverSlots.roomId)) return null;
  const roomId = serverSlots.roomId;
  if (roomId < 1 || roomId > 10) return null;

  const all = loadAllCampaignRoomDraftSlots(uid);
  const local = all[roomId] ?? { roomId, officialDraft: null, replayDraft: null };

  const pickNewer = (
    localDraft: CampaignRoomSavedDraft | null,
    remoteDraft: CampaignRoomSavedDraft | null,
    expectedIsReplay: boolean
  ): CampaignRoomSavedDraft | null => {
    const cleanRemote = sanitizeCampaignRoomSavedDraft(roomId, remoteDraft, expectedIsReplay);
    if (!cleanRemote) return localDraft;
    if (!localDraft) return { ...cleanRemote, isReplay: expectedIsReplay };
    const localMs = parseDraftIsoMs(localDraft.updatedAt);
    const remoteMs = parseDraftIsoMs(cleanRemote.updatedAt);
    if (remoteMs > localMs) return { ...cleanRemote, isReplay: expectedIsReplay };
    return localDraft;
  };

  const merged: CampaignRoomDraftSlots = {
    roomId,
    officialDraft: pickNewer(local.officialDraft, serverSlots.officialDraft, false),
    replayDraft: pickNewer(local.replayDraft, serverSlots.replayDraft, true),
  };
  if (merged.officialDraft || merged.replayDraft) {
    all[roomId] = merged;
    writeAllCampaignRoomDraftSlots(all, uid);
  }
  return merged;
}

export function mergeServerCampaignRoomDraftsMap(
  serverDrafts: Record<number, CampaignRoomDraftSlots> | null | undefined,
  uid?: string | null
): void {
  if (!serverDrafts || typeof serverDrafts !== 'object') return;
  for (const [rawId, slots] of Object.entries(serverDrafts)) {
    const roomId = Number(rawId);
    if (!Number.isInteger(roomId) || roomId < 1 || roomId > 10 || !slots) continue;
    mergeServerCampaignRoomDraftSlots({ ...slots, roomId }, uid);
  }
}

export function clearCampaignRoomDraft(
  roomId: number,
  uid?: string | null,
  options?: { slot?: 'official' | 'replay' | 'all' }
): void {
  const slot = options?.slot ?? 'all';
  const all = loadAllCampaignRoomDraftSlots(uid);
  const current = all[roomId];
  if (!current) {
    if (slot === 'all' && typeof window !== 'undefined' && window.localStorage) {
      try {
        const legacyRaw = window.localStorage.getItem(getCampaignRoomDraftsStorageKey(uid));
        if (legacyRaw) {
          const parsed = JSON.parse(legacyRaw) as Record<string, unknown>;
          if (roomId in parsed) {
            delete parsed[roomId];
            window.localStorage.setItem(getCampaignRoomDraftsStorageKey(uid), JSON.stringify(parsed));
          }
        }
      } catch {
        // Ignore storage errors
      }
    }
    return;
  }

  if (slot === 'all') {
    delete all[roomId];
  } else if (slot === 'official') {
    if (current.replayDraft) {
      all[roomId] = { ...current, officialDraft: null };
    } else {
      delete all[roomId];
    }
  } else if (slot === 'replay') {
    if (current.officialDraft) {
      all[roomId] = { ...current, replayDraft: null };
    } else {
      delete all[roomId];
    }
  }
  writeAllCampaignRoomDraftSlots(all, uid);
  if (typeof window !== 'undefined' && window.localStorage && slot === 'all') {
    try {
      const legacyRaw = window.localStorage.getItem(getCampaignRoomDraftsStorageKey(uid));
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as Record<string, unknown>;
        if (roomId in parsed) {
          delete parsed[roomId];
          window.localStorage.setItem(getCampaignRoomDraftsStorageKey(uid), JSON.stringify(parsed));
        }
      }
    } catch {
      // Ignore storage errors
    }
  }
}

export function clearAllCampaignRoomDrafts(uid?: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(getCampaignRoomDraftsStorageKey(uid));
    window.localStorage.removeItem(getCampaignRoomDraftsV2StorageKey(uid));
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
  roomDrafts?: Record<number, CampaignRoomDraftSlots>;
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
  const { response: res, data } = await fetchJsonWithTimeout<{
    progress?: ServerProgressDTO;
    entitlement?: AccountEntitlement;
    leaderboardRank?: number | null;
    totalRankedPlayers?: number;
    error?: string;
  }>('/api/account/progress', {
    headers: { Authorization: `Bearer ${idToken}` },
    signal,
    timeoutMs: 15_000,
    timeoutMessage: 'Loading account progress timed out. Please try again.',
  });
  if (!res.ok || !data?.progress || !data?.entitlement) {
    throw new Error(data?.error || 'Unable to load account progress.');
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
  const { response: res, data } = await fetchJsonWithTimeout<{
    progress?: ServerProgressDTO;
    importedRoomsCount?: number;
    skippedRoomsCount?: number;
    alreadyMigrated?: boolean;
    error?: string;
    errorCode?: string;
  }>('/api/account/migrate-progress', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    signal: options?.signal,
    timeoutMs: 15_000,
    timeoutMessage: 'Migrating local progress timed out. Please try again.',
    body: JSON.stringify({
      callsign: localProgress.callsign.trim(),
      completedRooms: localProgress.completedRooms,
      readIntelIds: localProgress.readIntelIds,
      ...(options?.guestSnapshotId ? { guestSnapshotId: options.guestSnapshotId } : {}),
    }),
  });
  if (!res.ok || !data?.progress) {
    throw new CampaignApiError(
      data?.error || 'Unable to migrate local progress.',
      res.status,
      typeof data?.errorCode === 'string' ? data.errorCode : undefined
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
  revealedHints?: string[];
  mistakes?: number;
  attemptsUsed?: number;
  attemptsRemaining?: number;
  maxAttempts?: number;
  isReplay?: boolean;
  finalizedRecord?: RoomCompletionRecord | null;
  roomDrafts?: CampaignRoomDraftSlots | null;
}

export async function startServerCampaignSession(
  roomId: number,
  idToken: string,
  signal?: AbortSignal
): Promise<StartedCampaignSessionResponse> {
  const { response: res, data } = await fetchJsonWithTimeout<{
    sessionId?: string;
    hintsRevealed?: number;
    revealedHints?: string[];
    mistakes?: number;
    attemptsUsed?: number;
    attemptsRemaining?: number;
    maxAttempts?: number;
    isReplay?: boolean;
    finalizedRecord?: RoomCompletionRecord | null;
    roomDrafts?: CampaignRoomDraftSlots | null;
    error?: string;
  }>(`/api/campaign/rooms/${roomId}/session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    signal,
    timeoutMs: 15_000,
    timeoutMessage: 'Starting campaign room session timed out. Please try again.',
    body: JSON.stringify({}),
  });
  if (res.status === 403) {
    if (isEligibilityRequiredResponse(res.status, data)) {
      throw new Error(
        data?.error || 'Please confirm your age and accept the Terms of Use before continuing.'
      );
    }
    return { locked: true };
  }
  if (!res.ok || !data?.sessionId) {
    throw new Error(data?.error || 'Unable to start campaign room session.');
  }
  return {
    locked: false,
    sessionId: data.sessionId,
    hintsRevealed: data.hintsRevealed ?? 0,
    revealedHints: Array.isArray(data.revealedHints) ? data.revealedHints : [],
    mistakes: data.mistakes ?? 0,
    attemptsUsed: data.attemptsUsed ?? data.mistakes ?? 0,
    attemptsRemaining: data.attemptsRemaining ?? 3,
    maxAttempts: data.maxAttempts ?? 3,
    isReplay: Boolean(data.isReplay),
    finalizedRecord: data.finalizedRecord ?? null,
    roomDrafts: data.roomDrafts ?? null,
  };
}

export async function saveServerCampaignRoomDraft(
  roomId: number,
  draft: {
    puzzleState: Record<string, unknown>;
    notes?: string;
    isReplay: boolean;
    completed?: boolean;
    hintsRevealed?: number;
    attemptsUsed?: number;
    updatedAt?: string;
  },
  idToken: string,
  signal?: AbortSignal
): Promise<{ drafts: CampaignRoomDraftSlots; stale: boolean; officialLocked: boolean } | null> {
  const { response: res, data } = await fetchJsonWithTimeout<{
    roomId?: number;
    drafts?: CampaignRoomDraftSlots;
    stale?: boolean;
    officialLocked?: boolean;
  }>(`/api/campaign/rooms/${roomId}/draft`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    signal,
    timeoutMs: 12_000,
    body: JSON.stringify(draft),
  });
  if (!res.ok || !data?.drafts) return null;
  return {
    drafts: data.drafts,
    stale: Boolean(data.stale),
    officialLocked: Boolean(data.officialLocked),
  };
}

export async function revealServerCampaignHint(
  sessionId: string,
  idToken: string,
  options?: { targetHintsRevealed?: number; idempotencyKey?: string; signal?: AbortSignal }
): Promise<{ hintsRevealed?: number; revealedHints?: string[]; locked?: boolean } | null> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
  if (options?.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }
  const { response: res, data } = await fetchJsonWithTimeout<{
    hintsRevealed?: number;
    revealedHints?: string[];
    locked?: boolean;
  }>(`/api/campaign/sessions/${encodeURIComponent(sessionId)}/hints`, {
    method: 'POST',
    headers,
    signal: options?.signal,
    timeoutMs: 12_000,
    body: JSON.stringify(
      typeof options?.targetHintsRevealed === 'number'
        ? { targetHintsRevealed: options.targetHintsRevealed }
        : {}
    ),
  });
  if (!res.ok || !data) return null;
  return {
    hintsRevealed: data.hintsRevealed,
    revealedHints: Array.isArray(data.revealedHints) ? data.revealedHints : undefined,
    locked: data.locked,
  };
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
  solutionAnalysis?: UnifiedSolutionAnalysis | null;
  progress?: ServerProgressDTO;
  leaderboardRank?: number | null;
}

export async function recordServerCampaignMistake(
  sessionId: string,
  idToken: string,
  options?: { idempotencyKey?: string; signal?: AbortSignal }
): Promise<ServerCampaignMistakeResponse | null> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
  if (options?.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }
  const { response: res, data } = await fetchJsonWithTimeout<
    Partial<ServerCampaignMistakeResponse>
  >(`/api/campaign/sessions/${encodeURIComponent(sessionId)}/mistake`, {
    method: 'POST',
    headers,
    signal: options?.signal,
    timeoutMs: 15_000,
    body: JSON.stringify({}),
  });
  if (!res.ok || !data) return null;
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
    solutionAnalysis: data.solutionAnalysis ?? null,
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
  solutionAnalysis?: UnifiedSolutionAnalysis | null;
}

export async function forfeitServerCampaignRoom(
  params: {
    roomId: number;
    sessionId?: string | null;
    callsign?: string;
    idempotencyKey?: string;
  },
  idToken: string,
  signal?: AbortSignal
): Promise<ServerForfeitRoomResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
  if (params.idempotencyKey) {
    headers['X-Idempotency-Key'] = params.idempotencyKey;
  }
  try {
    const { response: res, data } = await fetchJsonWithTimeout<
      Partial<ServerForfeitRoomResponse> & {
        error?: string;
        errorCode?: string;
      }
    >(`/api/campaign/rooms/${params.roomId}/forfeit`, {
      method: 'POST',
      headers,
      signal,
      timeoutMs: 15_000,
      timeoutMessage: 'Revealing the campaign room solution timed out. Please try again.',
      body: JSON.stringify({
        ...(params.sessionId ? { sessionId: params.sessionId } : {}),
        ...(params.callsign?.trim() ? { callsign: params.callsign.trim() } : {}),
      }),
    });
    if (!res.ok || !data?.progress) {
      throw new CampaignApiError(
        data?.error || 'Unable to reveal solution for this campaign room.',
        res.status,
        typeof data?.errorCode === 'string' ? data.errorCode : undefined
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
      solutionAnalysis: data.solutionAnalysis ?? null,
    };
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new CampaignApiError(err.message, 504, 'request_timeout');
    }
    throw err;
  }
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
  public readonly evaluationTrace?: Room3EvaluationTraceItem[];
  public readonly solutionAnalysis?: UnifiedSolutionAnalysis | null;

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
      evaluationTrace?: Room3EvaluationTraceItem[];
      solutionAnalysis?: UnifiedSolutionAnalysis | null;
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
    this.evaluationTrace = options?.evaluationTrace;
    this.solutionAnalysis = options?.solutionAnalysis;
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
  evaluationTrace?: Room3EvaluationTraceItem[];
  solutionAnalysis?: UnifiedSolutionAnalysis | null;
}

export async function recordServerRoomCompletion(
  params: {
    roomId: number;
    sessionId: string;
    solution: Record<string, unknown>;
    callsign?: string;
    idempotencyKey?: string;
  },
  idToken: string,
  signal?: AbortSignal
): Promise<ServerVerifiedCompletionResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
  if (params.idempotencyKey) {
    headers['X-Idempotency-Key'] = params.idempotencyKey;
  }
  try {
    const { response: res, data } = await fetchJsonWithTimeout<
      Partial<ServerVerifiedCompletionResponse> & {
        error?: string;
        errorCode?: string;
        finalized?: boolean;
        attemptsUsed?: number;
        attemptsRemaining?: number | null;
      }
    >(`/api/campaign/rooms/${params.roomId}/complete`, {
      method: 'POST',
      headers,
      signal,
      timeoutMs: 20_000,
      timeoutMessage:
        'Verification timed out before receiving the server response. Please retry—duplicate attempts will not be charged.',
      body: JSON.stringify({
        sessionId: params.sessionId,
        solution: params.solution,
        callsign: params.callsign?.trim() || undefined,
      }),
    });
    if (!res.ok || !data?.progress) {
      throw new CampaignApiError(
        data?.error || 'Unable to verify room completion.',
        res.status,
        typeof data?.errorCode === 'string' ? data.errorCode : undefined,
        {
          finalized: Boolean(data?.finalized),
          progress: data?.progress,
          leaderboardRank: data?.leaderboardRank ?? null,
          mistakes: typeof data?.mistakes === 'number' ? data.mistakes : undefined,
          attemptsUsed: typeof data?.attemptsUsed === 'number' ? data.attemptsUsed : undefined,
          attemptsRemaining:
            typeof data?.attemptsRemaining === 'number' || data?.attemptsRemaining === null
              ? data.attemptsRemaining
              : undefined,
          isReplay: typeof data?.isReplay === 'boolean' ? data.isReplay : undefined,
          evaluationTrace: Array.isArray(data?.evaluationTrace) ? data.evaluationTrace : undefined,
          solutionAnalysis: data?.solutionAnalysis ?? null,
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
      evaluationTrace: Array.isArray(data.evaluationTrace) ? data.evaluationTrace : undefined,
      solutionAnalysis: data.solutionAnalysis ?? null,
    };
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new CampaignApiError(err.message, 504, 'request_timeout');
    }
    throw err;
  }
}

export async function fetchServerCampaignRoomSolution(
  roomId: number,
  idToken: string,
  signal?: AbortSignal
): Promise<UnifiedSolutionAnalysis | null> {
  const { response: res, data } = await fetchJsonWithTimeout<{
    roomId?: number;
    solutionAnalysis?: UnifiedSolutionAnalysis | null;
    error?: string;
  }>(`/api/campaign/rooms/${roomId}/solution`, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    signal,
    timeoutMs: 12_000,
    timeoutMessage: 'Loading official campaign solution timed out.',
  });
  if (res.status === 403) {
    if (isEligibilityRequiredResponse(res.status, data)) {
      throw new Error(
        data?.error || 'Please confirm your age and accept the Terms of Use before continuing.'
      );
    }
    return null;
  }
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to load official campaign solution.');
  }
  return data?.solutionAnalysis ?? null;
}

export async function revealGuestCampaignHint(
  roomId: number,
  targetHintsRevealed?: number,
  signal?: AbortSignal
): Promise<{
  roomId: number;
  hintsRevealed: number;
  revealedHints: string[];
  locked: boolean;
} | null> {
  const { response: res, data } = await fetchJsonWithTimeout<{
    roomId?: number;
    hintsRevealed?: number;
    revealedHints?: string[];
    locked?: boolean;
  }>(`/api/campaign/guest/rooms/${roomId}/hints`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Guest-Session': getGuestCampaignClientId(),
    },
    signal,
    timeoutMs: 12_000,
    body: JSON.stringify(
      typeof targetHintsRevealed === 'number' ? { targetHintsRevealed } : {}
    ),
  });
  if (!res.ok || !data) return null;
  return {
    roomId: data.roomId ?? roomId,
    hintsRevealed: data.hintsRevealed ?? 0,
    revealedHints: Array.isArray(data.revealedHints) ? data.revealedHints : [],
    locked: Boolean(data.locked),
  };
}

export interface GuestForfeitRoomResponse {
  roomId: number;
  outcome: CampaignRoomOutcome;
  forfeited: boolean;
  roomScore: number;
  hintsUsed: number;
  attemptsUsed: number;
  isReplay: boolean;
  solutionAnalysis: UnifiedSolutionAnalysis | null;
  solutionProof: string | null;
}

export async function forfeitGuestCampaignRoom(
  roomId: number,
  options?: { isReplay?: boolean; signal?: AbortSignal }
): Promise<GuestForfeitRoomResponse> {
  try {
    const { response: res, data } = await fetchJsonWithTimeout<
      Partial<GuestForfeitRoomResponse> & { error?: string; errorCode?: string }
    >(`/api/campaign/guest/rooms/${roomId}/forfeit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Guest-Session': getGuestCampaignClientId(),
      },
      signal: options?.signal,
      timeoutMs: 15_000,
      timeoutMessage: 'Revealing the campaign room solution timed out. Please try again.',
      body: JSON.stringify({ isReplay: Boolean(options?.isReplay) }),
    });
    if (!res.ok || !data) {
      throw new CampaignApiError(
        data?.error || 'Unable to reveal solution for this campaign room.',
        res.status,
        typeof data?.errorCode === 'string' ? data.errorCode : undefined
      );
    }
    return {
      roomId: data.roomId ?? roomId,
      outcome: data.outcome ?? 'unsuccessful',
      forfeited: data.forfeited ?? true,
      roomScore: data.roomScore ?? 0,
      hintsUsed: data.hintsUsed ?? 0,
      attemptsUsed: data.attemptsUsed ?? 0,
      isReplay: Boolean(data.isReplay),
      solutionAnalysis: data.solutionAnalysis ?? null,
      solutionProof: typeof data.solutionProof === 'string' ? data.solutionProof : null,
    };
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new CampaignApiError(err.message, 504, 'request_timeout');
    }
    throw err;
  }
}

export interface GuestVerifyRoomResponse {
  ok: boolean;
  isReplay?: boolean;
  outcome?: CampaignRoomOutcome;
  roomScore?: number;
  hintsUsed?: number;
  mistakes?: number;
  evaluatedAttempts?: number;
  firstAttemptSuccess?: boolean;
  finalized?: boolean;
  attemptsUsed?: number;
  attemptsRemaining?: number;
  penaltyApplied?: boolean;
  isApplicationError?: boolean;
  locked?: boolean;
  error?: string;
  evaluationTrace?: Room3EvaluationTraceItem[];
  solutionAnalysis?: UnifiedSolutionAnalysis | null;
  solutionProof?: string | null;
}

export async function verifyGuestCampaignRoom(
  params: {
    roomId: number;
    solution: Record<string, unknown>;
    isReplay?: boolean;
    hintsUsed?: number;
    mistakes?: number;
  },
  signal?: AbortSignal
): Promise<GuestVerifyRoomResponse> {
  try {
    const { response: res, data } = await fetchJsonWithTimeout<
      Partial<GuestVerifyRoomResponse> & { error?: string; errorCode?: string }
    >(`/api/campaign/guest/rooms/${params.roomId}/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Guest-Session': getGuestCampaignClientId(),
      },
      signal,
      timeoutMs: 15_000,
      timeoutMessage: 'Verification timed out before receiving the server response. Please retry.',
      body: JSON.stringify({
        solution: params.solution,
        isReplay: Boolean(params.isReplay),
        ...(typeof params.hintsUsed === 'number' ? { hintsUsed: params.hintsUsed } : {}),
        ...(typeof params.mistakes === 'number' ? { mistakes: params.mistakes } : {}),
      }),
    });
    if (res.status === 403) {
      if (isEligibilityRequiredResponse(res.status, data)) {
        return {
          ok: false,
          locked: false,
          isApplicationError: true,
          penaltyApplied: false,
          error:
            data?.error ||
            'Please confirm your age and accept the Terms of Use before continuing.',
        };
      }
      return {
        ok: false,
        locked: true,
        isApplicationError: true,
        penaltyApplied: false,
        error: data?.error || SIGN_UP_TO_UNLOCK_LABEL,
      };
    }
    if (res.status === 422 && data) {
      return {
        ok: false,
        error: data.error || 'Submitted puzzle solution did not pass verification.',
        penaltyApplied: data.penaltyApplied !== false,
        finalized: Boolean(data.finalized),
        attemptsUsed: typeof data.attemptsUsed === 'number' ? data.attemptsUsed : undefined,
        attemptsRemaining:
          typeof data.attemptsRemaining === 'number' ? data.attemptsRemaining : undefined,
        isReplay: Boolean(data.isReplay),
        roomScore: data.roomScore,
        hintsUsed: data.hintsUsed,
        evaluationTrace: Array.isArray(data.evaluationTrace) ? data.evaluationTrace : undefined,
        solutionAnalysis: data.solutionAnalysis ?? null,
        solutionProof: typeof data.solutionProof === 'string' ? data.solutionProof : null,
      };
    }
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        isApplicationError: true,
        penaltyApplied: false,
        error: data?.error || 'Unable to verify room solution right now.',
      };
    }
    return {
      ok: true,
      isReplay: Boolean(data.isReplay),
      outcome: data.outcome ?? 'solved',
      roomScore: data.roomScore ?? 0,
      hintsUsed: data.hintsUsed ?? 0,
      mistakes: data.mistakes ?? 0,
      evaluatedAttempts: data.evaluatedAttempts,
      firstAttemptSuccess: data.firstAttemptSuccess,
      finalized: Boolean(data.finalized),
      evaluationTrace: Array.isArray(data.evaluationTrace) ? data.evaluationTrace : undefined,
      solutionAnalysis: data.solutionAnalysis ?? null,
      solutionProof: typeof data.solutionProof === 'string' ? data.solutionProof : null,
    };
  } catch (err) {
    return {
      ok: false,
      isApplicationError: true,
      penaltyApplied: false,
      error:
        err instanceof Error
          ? `${err.message} No attempt was deducted—please retry.`
          : 'Unable to reach verification server. No attempt was deducted—please retry.',
    };
  }
}

export async function fetchGuestCampaignRoomSolution(
  roomId: number,
  solutionProof?: string | null,
  signal?: AbortSignal
): Promise<{
  solutionAnalysis: UnifiedSolutionAnalysis | null;
  solutionProof: string | null;
}> {
  const { response: res, data } = await fetchJsonWithTimeout<{
    solutionAnalysis?: UnifiedSolutionAnalysis | null;
    solutionProof?: string | null;
    error?: string;
  }>(`/api/campaign/guest/rooms/${roomId}/solution`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Guest-Session': getGuestCampaignClientId(),
    },
    signal,
    timeoutMs: 12_000,
    timeoutMessage: 'Loading campaign solution timed out.',
    body: JSON.stringify({
      ...(solutionProof ? { solutionProof } : {}),
    }),
  });
  if (res.status === 403) {
    if (isEligibilityRequiredResponse(res.status, data)) {
      throw new Error(
        data?.error || 'Please confirm your age and accept the Terms of Use before continuing.'
      );
    }
    return { solutionAnalysis: null, solutionProof: null };
  }
  if (res.status === 404) {
    return { solutionAnalysis: null, solutionProof: null };
  }
  if (!res.ok) {
    throw new Error(data?.error || 'Unable to load campaign solution.');
  }
  return {
    solutionAnalysis: data?.solutionAnalysis ?? null,
    solutionProof: typeof data?.solutionProof === 'string' ? data.solutionProof : null,
  };
}

export async function markServerIntelRead(
  intelId: string,
  idToken: string,
  signal?: AbortSignal
): Promise<ServerProgressDTO> {
  const { response: res, data } = await fetchJsonWithTimeout<{
    progress?: ServerProgressDTO;
    error?: string;
  }>(`/api/campaign/intel/${encodeURIComponent(intelId)}/read`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    signal,
    timeoutMs: 12_000,
    body: JSON.stringify({}),
  });
  if (!res.ok || !data?.progress) {
    throw new Error(data?.error || 'Unable to record reviewed brief.');
  }
  return data.progress;
}

export async function fetchLeaderboard(
  idToken?: string | null,
  signal?: AbortSignal
): Promise<LeaderboardEntry[]> {
  const { response: res, data } = await fetchJsonWithTimeout<{ entries?: LeaderboardEntry[] }>(
    '/api/leaderboard',
    {
      headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      signal,
      timeoutMs: 15_000,
      timeoutMessage: 'Loading leaderboard timed out.',
    }
  );
  if (!res.ok) throw new Error('Unable to load leaderboard.');
  return Array.isArray(data?.entries) ? data.entries : [];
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
  const { response: res, data } = await fetchJsonWithTimeout<{
    entries?: LeaderboardEntry[];
    userRank?: number | null;
    totalRankedPlayers?: number;
    userWithdrawn?: boolean;
    hasCallsign?: boolean;
  }>('/api/leaderboard', {
    headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
    signal,
    timeoutMs: 15_000,
    timeoutMessage: 'Loading leaderboard timed out.',
  });
  if (!res.ok) throw new Error('Unable to load leaderboard.');
  return {
    entries: Array.isArray(data?.entries) ? data.entries : [],
    userRank: data?.userRank ?? null,
    totalRankedPlayers:
      data?.totalRankedPlayers ?? (Array.isArray(data?.entries) ? data.entries.length : 0),
    userWithdrawn: typeof data?.userWithdrawn === 'boolean' ? data.userWithdrawn : undefined,
    hasCallsign: typeof data?.hasCallsign === 'boolean' ? data.hasCallsign : undefined,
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
  const { response: res, data } = await fetchJsonWithTimeout<{
    entries?: LeaderboardEntry[];
    rank?: number | null;
    totalRankedPlayers?: number;
    progress?: ServerProgressDTO;
    error?: string;
  }>('/api/leaderboard', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    timeoutMs: 15_000,
    timeoutMessage: 'Publishing score to leaderboard timed out. Please try again.',
    body: JSON.stringify(trimmed ? { callsign: trimmed } : {}),
  });
  if (!res.ok || !data?.progress) {
    throw new Error(data?.error || 'Failed to publish score to leaderboard.');
  }
  return {
    entries: Array.isArray(data.entries) ? data.entries : [],
    rank: data.rank ?? null,
    totalRankedPlayers: data.totalRankedPlayers,
    progress: data.progress,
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
  const { response: res, data } = await fetchJsonWithTimeout<{
    entries?: LeaderboardEntry[];
    rank?: null;
    totalRankedPlayers?: number;
    progress?: ServerProgressDTO;
    withdrawn?: boolean;
    error?: string;
  }>('/api/leaderboard', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    timeoutMs: 15_000,
    timeoutMessage: 'Removing score from leaderboard timed out. Please try again.',
  });
  if (!res.ok || !data?.progress) {
    throw new Error(data?.error || 'Failed to remove score from leaderboard.');
  }
  return {
    entries: Array.isArray(data.entries) ? data.entries : [],
    rank: null,
    totalRankedPlayers: data.totalRankedPlayers ?? 0,
    progress: data.progress,
    withdrawn: Boolean(data.withdrawn),
  };
}
