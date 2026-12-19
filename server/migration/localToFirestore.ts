import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  MAX_ENCOUNTER_HISTORY_ENTRIES,
  mergeEncounterSignatures,
  sanitizeEncounterSignature,
  type EncounterScenarioSignature,
} from '../../shared/scenarioFingerprint';
import {
  normalizeScenarioKey as canonicalNormalizeScenarioKey,
} from '../fallbackPool';
import type { ChallengeDifficulty } from '../entitlements';
import { stripUndefinedForFirestore } from '../store';

export interface FirestoreLikeDocSnap {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface FirestoreLikeDocRef {
  get(): Promise<FirestoreLikeDocSnap>;
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
}

export interface FirestoreLikeCollectionRef {
  doc(id: string): FirestoreLikeDocRef;
}

export interface FirestoreLikeDb {
  collection(name: string): FirestoreLikeCollectionRef;
}

export interface MigrationDomainSummary {
  domain: string;
  sourceFile: string;
  targetCollection: string;
  totalSource: number;
  valid: number;
  invalid: number;
  created: number;
  updated: number;
  skippedUnchanged: number;
  skippedExpired: number;
  fileError: string | null;
}

export interface MigrationReport {
  dryRun: boolean;
  dataDir: string;
  startedAt: string;
  completedAt: string;
  permissionsVerified: boolean;
  domains: MigrationDomainSummary[];
  totals: {
    totalSource: number;
    valid: number;
    invalid: number;
    created: number;
    updated: number;
    skippedUnchanged: number;
    skippedExpired: number;
    fileErrors: number;
  };
  warnings: string[];
}

export interface PermissionCheckResult {
  ok: boolean;
  canRead: boolean;
  canWrite: boolean;
  errorCode: string | null;
  errorMessage: string | null;
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function buildUserSavedEntryId(uid: string, challengeId: string): string {
  return `${uid}__${challengeId}`;
}

export function normalizeScenarioKey(difficulty: string, title: string): string {
  return canonicalNormalizeScenarioKey(difficulty as ChallengeDifficulty, title);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function asFiniteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseTimestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function stableJson(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (v instanceof Date) return v.toISOString();
    if (Array.isArray(v)) return v.map(normalize);
    if (isPlainObject(v)) {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) {
        if (v[k] !== undefined) out[k] = normalize(v[k]);
      }
      return out;
    }
    return v;
  };
  return JSON.stringify(normalize(value));
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code) : '';
  const message = err instanceof Error ? err.message : String(err);
  return (
    code === '7' ||
    code === 'permission-denied' ||
    /PERMISSION_DENIED|Missing or insufficient permissions/i.test(message)
  );
}

/**
 * Verifies server-side Firestore Admin read AND write permissions on systemHealth/ping
 * before migrating data or switching storage modes.
 */
export async function verifyFirestoreAdminPermissions(
  db: FirestoreLikeDb
): Promise<PermissionCheckResult> {
  let canRead = false;
  let canWrite = false;
  const pingRef = db.collection('systemHealth').doc('ping');

  try {
    await pingRef.get();
    canRead = true;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code)
        : isPermissionDeniedError(err)
          ? 'permission-denied'
          : 'unknown';
    return {
      ok: false,
      canRead: false,
      canWrite: false,
      errorCode: code,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }

  try {
    await pingRef.set(
      {
        ok: true,
        checkedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    canWrite = true;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code)
        : isPermissionDeniedError(err)
          ? 'permission-denied'
          : 'unknown';
    return {
      ok: false,
      canRead,
      canWrite: false,
      errorCode: code,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }

  return {
    ok: canRead && canWrite,
    canRead,
    canWrite,
    errorCode: null,
    errorMessage: null,
  };
}

function readLocalJson<T>(
  filePath: string,
  fallback: T
): { data: T; exists: boolean; error: string | null } {
  if (!fs.existsSync(filePath)) {
    return { data: fallback, exists: false, error: null };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    if (!raw.trim()) {
      return { data: fallback, exists: true, error: null };
    }
    return { data: JSON.parse(raw) as T, exists: true, error: null };
  } catch (err) {
    return {
      data: fallback,
      exists: true,
      error: err instanceof Error ? err.message : 'Invalid JSON',
    };
  }
}

function createDomainSummary(
  domain: string,
  sourceFile: string,
  targetCollection: string
): MigrationDomainSummary {
  return {
    domain,
    sourceFile,
    targetCollection,
    totalSource: 0,
    valid: 0,
    invalid: 0,
    created: 0,
    updated: 0,
    skippedUnchanged: 0,
    skippedExpired: 0,
    fileError: null,
  };
}

function mergeCampaignRoomRecord(
  existing: Record<string, unknown> | undefined,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  if (!existing) return incoming;
  const exVerified = existing.verified === true;
  const inVerified = incoming.verified === true;
  if (exVerified && !inVerified) return existing;
  if (!exVerified && inVerified) return incoming;

  const exScore = asFiniteNumber(existing.bestScore, 0);
  const inScore = asFiniteNumber(incoming.bestScore, 0);
  if (inScore > exScore) return incoming;
  if (exScore > inScore) return existing;

  const exHints = asFiniteNumber(existing.hintsUsed, 99);
  const inHints = asFiniteNumber(incoming.hintsUsed, 99);
  if (inHints < exHints) return incoming;
  if (exHints < inHints) return existing;

  const exTime = asFiniteNumber(existing.bestTimeSeconds, Number.MAX_SAFE_INTEGER);
  const inTime = asFiniteNumber(incoming.bestTimeSeconds, Number.MAX_SAFE_INTEGER);
  if (inTime < exTime) return incoming;
  return existing;
}

function mergeUserCampaignProgress(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const exRooms = isPlainObject(existing.completedRooms) ? existing.completedRooms : {};
  const inRooms = isPlainObject(incoming.completedRooms) ? incoming.completedRooms : {};
  const mergedRooms: Record<string, unknown> = { ...exRooms };
  for (const [roomId, rec] of Object.entries(inRooms)) {
    if (!isPlainObject(rec)) continue;
    mergedRooms[roomId] = mergeCampaignRoomRecord(
      isPlainObject(mergedRooms[roomId]) ? mergedRooms[roomId] : undefined,
      rec
    );
  }

  const exIntel = Array.isArray(existing.readIntelIds)
    ? existing.readIntelIds.filter((v): v is string => typeof v === 'string')
    : [];
  const inIntel = Array.isArray(incoming.readIntelIds)
    ? incoming.readIntelIds.filter((v): v is string => typeof v === 'string')
    : [];
  const readIntelIds = Array.from(new Set([...exIntel, ...inIntel])).slice(0, 10);

  const exAch = Array.isArray(existing.unlockedAchievements)
    ? existing.unlockedAchievements.filter((v): v is string => typeof v === 'string')
    : [];
  const inAch = Array.isArray(incoming.unlockedAchievements)
    ? incoming.unlockedAchievements.filter((v): v is string => typeof v === 'string')
    : [];
  const unlockedAchievements = Array.from(new Set([...exAch, ...inAch])).slice(0, 12);

  const exUpdated = parseTimestampMs(existing.updatedAt);
  const inUpdated = parseTimestampMs(incoming.updatedAt);
  const preferIncomingMeta = inUpdated > exUpdated;

  const exActive = isPlainObject(existing.activeRoomStates) ? existing.activeRoomStates : {};
  const inActive = isPlainObject(incoming.activeRoomStates) ? incoming.activeRoomStates : {};
  const activeRoomStates: Record<string, unknown> = { ...exActive };
  for (const [roomId, state] of Object.entries(inActive)) {
    if (!(roomId in mergedRooms) && isPlainObject(state)) {
      if (!(roomId in activeRoomStates) || preferIncomingMeta) {
        activeRoomStates[roomId] = state;
      }
    }
  }

  const exDrafts = isPlainObject(existing.roomDrafts) ? existing.roomDrafts : {};
  const inDrafts = isPlainObject(incoming.roomDrafts) ? incoming.roomDrafts : {};
  const roomDrafts: Record<string, unknown> = { ...exDrafts };
  for (const [roomId, slots] of Object.entries(inDrafts)) {
    if (!isPlainObject(slots)) continue;
    const prevSlots = isPlainObject(roomDrafts[roomId]) ? roomDrafts[roomId] : {};
    const prevOfficialTs = isPlainObject(prevSlots.officialDraft)
      ? parseTimestampMs(prevSlots.officialDraft.savedAt)
      : 0;
    const inOfficialTs = isPlainObject(slots.officialDraft)
      ? parseTimestampMs(slots.officialDraft.savedAt)
      : 0;
    const prevReplayTs = isPlainObject(prevSlots.replayDraft)
      ? parseTimestampMs(prevSlots.replayDraft.savedAt)
      : 0;
    const inReplayTs = isPlainObject(slots.replayDraft)
      ? parseTimestampMs(slots.replayDraft.savedAt)
      : 0;
    roomDrafts[roomId] = {
      roomId: asFiniteNumber(slots.roomId, Number(roomId)),
      officialDraft:
        inOfficialTs > prevOfficialTs
          ? slots.officialDraft
          : (prevSlots.officialDraft ?? slots.officialDraft ?? null),
      replayDraft:
        inReplayTs > prevReplayTs
          ? slots.replayDraft
          : (prevSlots.replayDraft ?? slots.replayDraft ?? null),
    };
  }

  return {
    ...existing,
    ...(preferIncomingMeta ? incoming : {}),
    uid: existing.uid ?? incoming.uid,
    callsign: preferIncomingMeta
      ? (incoming.callsign ?? existing.callsign)
      : (existing.callsign ?? incoming.callsign),
    completedRooms: mergedRooms,
    readIntelIds,
    unlockedAchievements,
    activeRoomStates,
    roomDrafts,
    updatedAt: preferIncomingMeta ? incoming.updatedAt : (existing.updatedAt ?? incoming.updatedAt),
  };
}

function isBetterLeaderboardEntry(
  candidate: Record<string, unknown>,
  existing: Record<string, unknown>
): boolean {
  const cRooms = asFiniteNumber(candidate.roomsCleared, 0);
  const eRooms = asFiniteNumber(existing.roomsCleared, 0);
  if (cRooms !== eRooms) return cRooms > eRooms;

  const cScore = asFiniteNumber(candidate.score, 0);
  const eScore = asFiniteNumber(existing.score, 0);
  if (cScore !== eScore) return cScore > eScore;

  const cHints = asFiniteNumber(candidate.hintsUsed, 999);
  const eHints = asFiniteNumber(existing.hintsUsed, 999);
  if (cHints !== eHints) return cHints < eHints;

  const cTime = asFiniteNumber(candidate.totalTimeSeconds, Number.MAX_SAFE_INTEGER);
  const eTime = asFiniteNumber(existing.totalTimeSeconds, Number.MAX_SAFE_INTEGER);
  return cTime < eTime;
}

function mergeQuotaRecord(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const exDailyDate = typeof existing.dailyDate === 'string' ? existing.dailyDate : '';
  const inDailyDate = typeof incoming.dailyDate === 'string' ? incoming.dailyDate : '';
  const dailyDate = inDailyDate >= exDailyDate ? inDailyDate : exDailyDate;

  const sameDaily = exDailyDate === inDailyDate && dailyDate !== '';
  const dailySource = inDailyDate >= exDailyDate ? incoming : existing;

  const exMonthlyDate = typeof existing.monthlyDate === 'string' ? existing.monthlyDate : '';
  const inMonthlyDate = typeof incoming.monthlyDate === 'string' ? incoming.monthlyDate : '';
  const monthlyDate = inMonthlyDate >= exMonthlyDate ? inMonthlyDate : exMonthlyDate;
  const sameMonthly = exMonthlyDate === inMonthlyDate && monthlyDate !== '';
  const monthlySource = inMonthlyDate >= exMonthlyDate ? incoming : existing;

  return {
    ...existing,
    ...incoming,
    subjectKey: existing.subjectKey ?? incoming.subjectKey,
    dailyDate,
    dailyCount: sameDaily
      ? Math.max(asFiniteNumber(existing.dailyCount), asFiniteNumber(incoming.dailyCount))
      : asFiniteNumber(dailySource.dailyCount),
    dailyFailedCount: sameDaily
      ? Math.max(
          asFiniteNumber(existing.dailyFailedCount),
          asFiniteNumber(incoming.dailyFailedCount)
        )
      : asFiniteNumber(dailySource.dailyFailedCount),
    dailyTokens: sameDaily
      ? Math.max(asFiniteNumber(existing.dailyTokens), asFiniteNumber(incoming.dailyTokens))
      : asFiniteNumber(dailySource.dailyTokens),
    monthlyDate,
    monthlyCount: sameMonthly
      ? Math.max(asFiniteNumber(existing.monthlyCount), asFiniteNumber(incoming.monthlyCount))
      : asFiniteNumber(monthlySource.monthlyCount),
    monthlyTokens: sameMonthly
      ? Math.max(asFiniteNumber(existing.monthlyTokens), asFiniteNumber(incoming.monthlyTokens))
      : asFiniteNumber(monthlySource.monthlyTokens),
    totalTokens: Math.max(
      asFiniteNumber(existing.totalTokens),
      asFiniteNumber(incoming.totalTokens)
    ),
    updatedAt:
      parseTimestampMs(incoming.updatedAt) >= parseTimestampMs(existing.updatedAt)
        ? incoming.updatedAt
        : existing.updatedAt,
  };
}

function mergeDynamicStats(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const challengesAttempted = Math.max(
    asFiniteNumber(existing.challengesAttempted),
    asFiniteNumber(incoming.challengesAttempted)
  );
  const challengesSolved = Math.max(
    asFiniteNumber(existing.challengesSolved),
    asFiniteNumber(incoming.challengesSolved)
  );
  const totalPoints = Math.max(
    asFiniteNumber(existing.totalPoints),
    asFiniteNumber(incoming.totalPoints)
  );
  const evaluatedSessionsCount = Math.max(
    asFiniteNumber(existing.evaluatedSessionsCount),
    asFiniteNumber(incoming.evaluatedSessionsCount)
  );
  const totalScorePercentSum = Math.max(
    asFiniteNumber(existing.totalScorePercentSum),
    asFiniteNumber(incoming.totalScorePercentSum)
  );
  return {
    ...existing,
    ...incoming,
    challengesAttempted,
    challengesSolved,
    totalPoints,
    evaluatedSessionsCount,
    totalScorePercentSum,
    averageScorePercent:
      evaluatedSessionsCount > 0 ? Math.round(totalScorePercentSum / evaluatedSessionsCount) : 0,
    updatedAt:
      parseTimestampMs(incoming.updatedAt) >= parseTimestampMs(existing.updatedAt)
        ? incoming.updatedAt
        : existing.updatedAt,
  };
}

function mergeUserSavedChallenge(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const status =
    existing.status === 'completed' || incoming.status === 'completed'
      ? 'completed'
      : 'unfinished';
  const bestScore = Math.max(asFiniteNumber(existing.bestScore), asFiniteNumber(incoming.bestScore));
  const bestScorePercent = Math.max(
    asFiniteNumber(existing.bestScorePercent),
    asFiniteNumber(incoming.bestScorePercent)
  );
  const attemptsCount = Math.max(
    asFiniteNumber(existing.attemptsCount),
    asFiniteNumber(incoming.attemptsCount)
  );
  const replayCount = Math.max(
    asFiniteNumber(existing.replayCount),
    asFiniteNumber(incoming.replayCount)
  );
  const preferIncoming =
    parseTimestampMs(incoming.lastPlayedAt ?? incoming.updatedAt) >
    parseTimestampMs(existing.lastPlayedAt ?? existing.updatedAt);

  return {
    ...existing,
    ...(preferIncoming ? incoming : {}),
    entryId: existing.entryId ?? incoming.entryId,
    uid: existing.uid ?? incoming.uid,
    challengeId: existing.challengeId ?? incoming.challengeId,
    status,
    solved: existing.solved === true || incoming.solved === true,
    solutionUnlocked: existing.solutionUnlocked === true || incoming.solutionUnlocked === true,
    bestScore,
    bestScorePercent,
    attemptsCount,
    replayCount,
  };
}

async function applyDocUpsert(params: {
  db: FirestoreLikeDb;
  collection: string;
  docId: string;
  incoming: Record<string, unknown>;
  dryRun: boolean;
  summary: MigrationDomainSummary;
  mode: 'create_only' | 'merge';
  mergeFn?: (existing: Record<string, unknown>, incoming: Record<string, unknown>) => Record<string, unknown>;
}): Promise<void> {
  const ref = params.db.collection(params.collection).doc(params.docId);
  const snap = await ref.get();
  const sanitizedIncoming = stripUndefinedForFirestore(params.incoming);

  if (!snap.exists) {
    params.summary.created += 1;
    if (!params.dryRun) {
      await ref.set(sanitizedIncoming);
    }
    return;
  }

  if (params.mode === 'create_only') {
    params.summary.skippedUnchanged += 1;
    return;
  }

  const existing = snap.data() ?? {};
  const merged = stripUndefinedForFirestore(
    params.mergeFn ? params.mergeFn(existing, sanitizedIncoming) : { ...existing, ...sanitizedIncoming }
  );

  if (stableJson(merged) === stableJson(existing)) {
    params.summary.skippedUnchanged += 1;
    return;
  }

  params.summary.updated += 1;
  if (!params.dryRun) {
    await ref.set(merged);
  }
}

export async function migrateLocalStoreToFirestore(options: {
  dataDir: string;
  db: FirestoreLikeDb;
  dryRun?: boolean;
  nowMs?: number;
  skipPermissionCheck?: boolean;
}): Promise<MigrationReport> {
  const dryRun = options.dryRun !== false;
  const nowMs = options.nowMs ?? Date.now();
  const startedAt = new Date(nowMs).toISOString();
  const warnings: string[] = [];
  const domains: MigrationDomainSummary[] = [];

  // Always verify Firestore read+write permissions BEFORE applying any migration writes
  let permissionsVerified = false;
  if (!options.skipPermissionCheck) {
    const check = await verifyFirestoreAdminPermissions(options.db);
    if (!check.ok) {
      throw new Error(
        `Firestore permission verification failed (${check.errorCode ?? 'error'}): ${check.errorMessage ?? 'Unable to read/write systemHealth/ping'}. No records were modified.`
      );
    }
    permissionsVerified = true;
  }

  const file = (name: string) => path.join(options.dataDir, name);

  // 1. User campaign progress (users-progress.json -> userCampaignProgress/{uid})
  {
    const s = createDomainSummary('userCampaignProgress', 'users-progress.json', 'userCampaignProgress');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const uid = isPlainObject(raw) ? asNonEmptyString(raw.uid) : null;
        if (!isPlainObject(raw) || !uid) {
          s.invalid += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: uid,
          incoming: raw,
          dryRun,
          summary: s,
          mode: 'merge',
          mergeFn: mergeUserCampaignProgress,
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  // 2. Verified leaderboard (verified-leaderboard.json -> leaderboard/{uid})
  {
    const s = createDomainSummary('leaderboard', 'verified-leaderboard.json', 'leaderboard');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const uid = isPlainObject(raw) ? asNonEmptyString(raw.uid) : null;
        const verified = isPlainObject(raw) && raw.verified === true;
        const roomsCleared = isPlainObject(raw) ? asFiniteNumber(raw.roomsCleared, 0) : 0;
        if (!isPlainObject(raw) || !uid || !verified || roomsCleared <= 0) {
          s.invalid += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: uid,
          incoming: raw,
          dryRun,
          summary: s,
          mode: 'merge',
          mergeFn: (existing, incoming) =>
            isBetterLeaderboardEntry(incoming, existing) ? incoming : existing,
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  // 3. Subscription entitlements (entitlements.json -> entitlements/{uid})
  {
    const s = createDomainSummary('entitlements', 'entitlements.json', 'entitlements');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const uid = isPlainObject(raw) ? asNonEmptyString(raw.uid) : null;
        const tier = isPlainObject(raw) ? asNonEmptyString(raw.tier) : null;
        if (!isPlainObject(raw) || !uid || !tier) {
          s.invalid += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: uid,
          incoming: raw,
          dryRun,
          summary: s,
          mode: 'merge',
          mergeFn: (existing, incoming) =>
            parseTimestampMs(incoming.updatedAt) > parseTimestampMs(existing.updatedAt)
              ? incoming
              : existing,
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  // 4. Usage quotas (usage-quotas.json -> usageQuotas/{sha256(subjectKey)})
  {
    const s = createDomainSummary('usageQuotas', 'usage-quotas.json', 'usageQuotas');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const subjectKey = isPlainObject(raw) ? asNonEmptyString(raw.subjectKey) : null;
        if (!isPlainObject(raw) || !subjectKey) {
          s.invalid += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: sha256Hex(subjectKey),
          incoming: raw,
          dryRun,
          summary: s,
          mode: 'merge',
          mergeFn: mergeQuotaRecord,
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  // 5. Dynamic stats (dynamic-stats.json -> dynamicStats/{sha256(subjectKey)})
  {
    const s = createDomainSummary('dynamicStats', 'dynamic-stats.json', 'dynamicStats');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), {});
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (isPlainObject(loaded.data)) {
      const entries = Object.entries(loaded.data);
      s.totalSource = entries.length;
      for (const [subjectKey, raw] of entries) {
        if (!subjectKey.trim() || !isPlainObject(raw)) {
          s.invalid += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: sha256Hex(subjectKey),
          incoming: raw,
          dryRun,
          summary: s,
          mode: 'merge',
          mergeFn: mergeDynamicStats,
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON object map';
      warnings.push(`${s.sourceFile}: expected JSON object map`);
    }
    domains.push(s);
  }

  // 6. Saved scenarios (saved-scenarios.json -> savedScenarios/{challengeId})
  {
    const s = createDomainSummary('savedScenarios', 'saved-scenarios.json', 'savedScenarios');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const challengeId = isPlainObject(raw) ? asNonEmptyString(raw.challengeId) : null;
        const ownerUid = isPlainObject(raw) ? asNonEmptyString(raw.ownerUid) : null;
        if (!isPlainObject(raw) || !challengeId || !ownerUid) {
          s.invalid += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: challengeId,
          incoming: raw,
          dryRun,
          summary: s,
          mode: 'create_only',
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  // 7. User saved challenges (user-saved-challenges.json -> userSavedChallenges/{uid}__{challengeId})
  {
    const s = createDomainSummary('userSavedChallenges', 'user-saved-challenges.json', 'userSavedChallenges');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const uid = isPlainObject(raw) ? asNonEmptyString(raw.uid) : null;
        const challengeId = isPlainObject(raw) ? asNonEmptyString(raw.challengeId) : null;
        if (!isPlainObject(raw) || !uid || !challengeId) {
          s.invalid += 1;
          continue;
        }
        const entryId = asNonEmptyString(raw.entryId) ?? buildUserSavedEntryId(uid, challengeId);
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: entryId,
          incoming: { ...raw, entryId },
          dryRun,
          summary: s,
          mode: 'merge',
          mergeFn: mergeUserSavedChallenge,
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  // 8. Dynamic challenge attempts (dynamic-attempts.json -> dynamicChallengeAttempts/{attemptId})
  {
    const s = createDomainSummary('dynamicChallengeAttempts', 'dynamic-attempts.json', 'dynamicChallengeAttempts');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const attemptId = isPlainObject(raw) ? asNonEmptyString(raw.attemptId) : null;
        if (!isPlainObject(raw) || !attemptId) {
          s.invalid += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: attemptId,
          incoming: raw,
          dryRun,
          summary: s,
          mode: 'create_only',
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  // 9. Claimed guest snapshots (claimed-guest-snapshots.json -> claimedGuestSnapshots/{snapshotId})
  {
    const s = createDomainSummary('claimedGuestSnapshots', 'claimed-guest-snapshots.json', 'claimedGuestSnapshots');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const snapshotId = isPlainObject(raw) ? asNonEmptyString(raw.snapshotId) : null;
        const claimedByUid = isPlainObject(raw) ? asNonEmptyString(raw.claimedByUid) : null;
        if (!isPlainObject(raw) || !snapshotId || !claimedByUid) {
          s.invalid += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: snapshotId,
          incoming: raw,
          dryRun,
          summary: s,
          mode: 'create_only',
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  // 10. Validated fallback pool (validated-fallback-pool.json -> validatedFallbackPool/{sha256(key)})
  {
    const s = createDomainSummary('validatedFallbackPool', 'validated-fallback-pool.json', 'validatedFallbackPool');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const difficulty = isPlainObject(raw) ? asNonEmptyString(raw.difficulty) : null;
        const title = isPlainObject(raw) ? asNonEmptyString(raw.title) : null;
        if (!isPlainObject(raw) || !difficulty || !title) {
          s.invalid += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: sha256Hex(normalizeScenarioKey(difficulty, title)),
          incoming: raw,
          dryRun,
          summary: s,
          mode: 'create_only',
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  // 11. Completed dynamic scenarios (completed-scenarios.json -> completedDynamicScenarios/{sha256(subjectKey)})
  {
    const s = createDomainSummary('completedDynamicScenarios', 'completed-scenarios.json', 'completedDynamicScenarios');
    const loaded = readLocalJson<unknown>(file(s.sourceFile), {});
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (isPlainObject(loaded.data)) {
      const entries = Object.entries(loaded.data);
      s.totalSource = entries.length;
      for (const [subjectKey, rawKeys] of entries) {
        if (!subjectKey.trim() || !Array.isArray(rawKeys)) {
          s.invalid += 1;
          continue;
        }
        const keys = rawKeys.filter((k): k is string => typeof k === 'string' && k.length > 0);
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: sha256Hex(subjectKey),
          incoming: { keys: Array.from(new Set(keys)).slice(-200), updatedAt: startedAt },
          dryRun,
          summary: s,
          mode: 'merge',
          mergeFn: (existing, incoming) => {
            const exKeys = Array.isArray(existing.keys)
              ? existing.keys.filter((k): k is string => typeof k === 'string')
              : [];
            const inKeys = Array.isArray(incoming.keys)
              ? incoming.keys.filter((k): k is string => typeof k === 'string')
              : [];
            const mergedKeys = Array.from(new Set([...exKeys, ...inKeys])).slice(-200);
            if (mergedKeys.length === exKeys.length && mergedKeys.every((k, i) => k === exKeys[i])) {
              return existing;
            }
            return { keys: mergedKeys, updatedAt: startedAt };
          },
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON object map';
      warnings.push(`${s.sourceFile}: expected JSON object map`);
    }
    domains.push(s);
  }

  // 12. Encountered dynamic scenarios & signatures -> encounteredDynamicScenarios/{sha256(subjectKey)}
  {
    const s = createDomainSummary(
      'encounteredDynamicScenarios',
      'encountered-scenarios.json + encounter-signatures.json',
      'encounteredDynamicScenarios'
    );
    const keysLoaded = readLocalJson<unknown>(file('encountered-scenarios.json'), {});
    const sigsLoaded = readLocalJson<unknown>(file('encounter-signatures.json'), {});
    if (keysLoaded.error || sigsLoaded.error) {
      s.fileError = [keysLoaded.error, sigsLoaded.error].filter(Boolean).join('; ');
      warnings.push(`${s.sourceFile}: ${s.fileError}`);
    } else {
      const keysMap = isPlainObject(keysLoaded.data) ? keysLoaded.data : {};
      const sigsMap = isPlainObject(sigsLoaded.data) ? sigsLoaded.data : {};
      const subjectKeys = Array.from(new Set([...Object.keys(keysMap), ...Object.keys(sigsMap)]));
      s.totalSource = subjectKeys.length;
      for (const subjectKey of subjectKeys) {
        if (!subjectKey.trim()) {
          s.invalid += 1;
          continue;
        }
        const rawKeys = Array.isArray(keysMap[subjectKey]) ? keysMap[subjectKey] : [];
        const rawSigs = Array.isArray(sigsMap[subjectKey]) ? sigsMap[subjectKey] : [];
        const cleanKeys = rawKeys.filter((k): k is string => typeof k === 'string' && k.length > 0);
        const cleanSigs = rawSigs
          .map((item) => sanitizeEncounterSignature(item))
          .filter((item): item is EncounterScenarioSignature => Boolean(item));
        const sanitizedSigs = mergeEncounterSignatures(
          [],
          cleanSigs,
          MAX_ENCOUNTER_HISTORY_ENTRIES
        );
        const incomingKeySet = new Set(cleanKeys);
        for (const sig of sanitizedSigs) {
          incomingKeySet.add(normalizeScenarioKey(sig.difficulty, sig.titleKey));
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: sha256Hex(subjectKey),
          incoming: {
            keys: Array.from(incomingKeySet).slice(-MAX_ENCOUNTER_HISTORY_ENTRIES),
            signatures: sanitizedSigs,
            updatedAt: startedAt,
          },
          dryRun,
          summary: s,
          mode: 'merge',
          mergeFn: (existing, incoming) => {
            const exKeys = Array.isArray(existing.keys)
              ? existing.keys.filter((k): k is string => typeof k === 'string')
              : [];
            const inKeys = Array.isArray(incoming.keys)
              ? incoming.keys.filter((k): k is string => typeof k === 'string')
              : [];
            const exSigs = Array.isArray(existing.signatures)
              ? existing.signatures
                  .map((item) => sanitizeEncounterSignature(item))
                  .filter((item): item is EncounterScenarioSignature => Boolean(item))
              : [];
            const inSigs = Array.isArray(incoming.signatures)
              ? incoming.signatures
                  .map((item) => sanitizeEncounterSignature(item))
                  .filter((item): item is EncounterScenarioSignature => Boolean(item))
              : [];
            const mergedSigs = mergeEncounterSignatures(
              exSigs,
              inSigs,
              MAX_ENCOUNTER_HISTORY_ENTRIES
            );
            const mergedKeySet = new Set([...exKeys, ...inKeys]);
            for (const sig of mergedSigs) {
              mergedKeySet.add(normalizeScenarioKey(sig.difficulty, sig.titleKey));
            }
            const mergedKeys = Array.from(mergedKeySet).slice(-MAX_ENCOUNTER_HISTORY_ENTRIES);
            if (
              mergedKeys.length === exKeys.length &&
              mergedKeys.every((k, i) => k === exKeys[i]) &&
              mergedSigs.length === exSigs.length
            ) {
              return existing;
            }
            return {
              keys: mergedKeys,
              signatures: mergedSigs,
              updatedAt: startedAt,
            };
          },
        });
      }
    }
    domains.push(s);
  }

  // 13. Active dynamic & campaign sessions (expired skipped safely)
  for (const spec of [
    {
      domain: 'dynamicSessions',
      sourceFile: 'dynamic-sessions.json',
      targetCollection: 'dynamicSessions',
    },
    {
      domain: 'campaignSessions',
      sourceFile: 'campaign-sessions.json',
      targetCollection: 'campaignSessions',
    },
  ]) {
    const s = createDomainSummary(spec.domain, spec.sourceFile, spec.targetCollection);
    const loaded = readLocalJson<unknown>(file(spec.sourceFile), []);
    if (loaded.error) {
      s.fileError = loaded.error;
      warnings.push(`${s.sourceFile}: ${loaded.error}`);
    } else if (Array.isArray(loaded.data)) {
      s.totalSource = loaded.data.length;
      for (const raw of loaded.data) {
        const sessionId = isPlainObject(raw) ? asNonEmptyString(raw.sessionId) : null;
        const expiresAt = isPlainObject(raw) ? asFiniteNumber(raw.expiresAt, 0) : 0;
        if (!isPlainObject(raw) || !sessionId || expiresAt <= 0) {
          s.invalid += 1;
          continue;
        }
        if (expiresAt <= nowMs) {
          s.skippedExpired += 1;
          continue;
        }
        s.valid += 1;
        await applyDocUpsert({
          db: options.db,
          collection: s.targetCollection,
          docId: sessionId,
          incoming: { ...raw, expiresAtTimestamp: new Date(expiresAt) },
          dryRun,
          summary: s,
          mode: 'create_only',
        });
      }
    } else if (loaded.exists) {
      s.fileError = 'Expected JSON array';
      warnings.push(`${s.sourceFile}: expected JSON array`);
    }
    domains.push(s);
  }

  const totals = domains.reduce(
    (acc, d) => ({
      totalSource: acc.totalSource + d.totalSource,
      valid: acc.valid + d.valid,
      invalid: acc.invalid + d.invalid,
      created: acc.created + d.created,
      updated: acc.updated + d.updated,
      skippedUnchanged: acc.skippedUnchanged + d.skippedUnchanged,
      skippedExpired: acc.skippedExpired + d.skippedExpired,
      fileErrors: acc.fileErrors + (d.fileError ? 1 : 0),
    }),
    {
      totalSource: 0,
      valid: 0,
      invalid: 0,
      created: 0,
      updated: 0,
      skippedUnchanged: 0,
      skippedExpired: 0,
      fileErrors: 0,
    }
  );

  return {
    dryRun,
    dataDir: options.dataDir,
    startedAt,
    completedAt: new Date().toISOString(),
    permissionsVerified,
    domains,
    totals,
    warnings,
  };
}
