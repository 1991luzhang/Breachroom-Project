import type {
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  SavedChallengeAttemptRecord,
  SavedChallengeLibraryQuery,
  SavedChallengeLibraryResponse,
  SavedChallengeSummary,
  SavedInvestigationDraft,
} from '../types/game';
import { resolveSavedBestScorePercent } from './dynamicChallenges';
import { isUidStorageWriteAllowed } from './accountSessionCleanup';

import {
  GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
  isGuestSampleDynamicChallengeId,
} from '../../shared/guestEntitlements';
import {
  buildGuestSamplePublicChallenge,
  GUEST_SAMPLE_CHALLENGE_METADATA,
} from '../../shared/guestSamplePublic';
import {
  buildScenarioSignature,
  MAX_ENCOUNTER_HISTORY_ENTRIES,
  mergeEncounterSignatures,
  sanitizeEncounterSignature,
  type EncounterScenarioSignature,
  type FingerprintDifficulty,
} from '../../shared/scenarioFingerprint';
import { isValidSelectionBasedChallengeRecord } from '../../shared/dynamicSelection';

const GUEST_LIBRARY_KEY = 'breachroom_guest_challenge_library_v1';
const GUEST_ENCOUNTER_HISTORY_KEY = 'breachroom_guest_encounter_history_v1';
const GUEST_LIBRARY_LIMIT = 1;

export function isSelectionBasedPublicChallenge(challenge: unknown): challenge is DynamicChallengePublic {
  return isValidSelectionBasedChallengeRecord(challenge);
}

function toFingerprintDifficulty(diff: unknown): FingerprintDifficulty {
  if (diff === 'Easy' || diff === 'Medium' || diff === 'Hard' || diff === 'Expert') return diff;
  return 'Medium';
}

function buildGuestChallengeSignature(
  challenge: DynamicChallengePublic,
  evaluation?: DynamicChallengeEvaluation | null
): EncounterScenarioSignature {
  const sb = evaluation?.solutionBreakdown ?? null;
  return buildScenarioSignature({
    id: challenge.challengeId || challenge.sessionId,
    difficulty: toFingerprintDifficulty(challenge.difficulty),
    domain: challenge.domain || 'Security Operations',
    title: challenge.title || 'Untitled Challenge',
    briefing: challenge.briefing,
    objective: challenge.objective,
    evidence: Array.isArray(challenge.evidence) ? challenge.evidence : [],
    rootCause: sb?.rootCause ?? null,
    expectedAnswer: sb?.correctSolution ?? null,
    remediationSteps: sb?.remediationSteps ?? null,
    containmentSteps: sb?.containmentSteps ?? null,
    defensiveRecommendations: sb?.defensiveRecommendations ?? null,
    seenAt: challenge.generatedAt,
  });
}

function getLocalStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore restricted storage access
  }
  return null;
}

function readGuestEncounterLedger(): EncounterScenarioSignature[] {
  const storage = getLocalStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(GUEST_ENCOUNTER_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => sanitizeEncounterSignature(item))
      .filter((item): item is EncounterScenarioSignature => Boolean(item));
  } catch {
    return [];
  }
}

function writeGuestEncounterLedger(entries: EncounterScenarioSignature[]): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(GUEST_ENCOUNTER_HISTORY_KEY, JSON.stringify(entries));
  } catch {
    // Ignore localStorage quota overflow gracefully
  }
}

export function recordGuestChallengeEncounter(
  challenge: DynamicChallengePublic,
  evaluation?: DynamicChallengeEvaluation | null
): EncounterScenarioSignature[] {
  const sig = buildGuestChallengeSignature(challenge, evaluation);
  const existing = readGuestEncounterLedger();
  const merged = mergeEncounterSignatures(existing, [sig], MAX_ENCOUNTER_HISTORY_ENTRIES);
  writeGuestEncounterLedger(merged);
  return merged;
}

export function getGuestEncounterHistory(): EncounterScenarioSignature[] {
  const stored = readGuestEncounterLedger();
  const libraryRecords = readRecords();
  const derived = libraryRecords.map((r) =>
    buildGuestChallengeSignature(r.challenge, r.latestEvaluation)
  );
  const merged = mergeEncounterSignatures(stored, derived, MAX_ENCOUNTER_HISTORY_ENTRIES);
  if (merged.length > stored.length) {
    writeGuestEncounterLedger(merged);
  }
  return merged;
}

export interface GuestSavedChallengeRecord {
  challengeId: string;
  challenge: DynamicChallengePublic;
  status: 'unfinished' | 'completed';
  solved: boolean;
  gaveUp: boolean;
  solutionUnlocked: boolean;
  bestScore: number;
  bestScorePercent: number;
  attemptsCount: number;
  maxAttempts: number;
  replayCount: number;
  hintsRevealed: number;
  favorite: boolean;
  generatedAt: string;
  lastPlayedAt: string;
  completedAt: string | null;
  draftState: SavedInvestigationDraft | null;
  latestEvaluation: DynamicChallengeEvaluation | null;
  lastSubmittedAnswer: string | null;
  attemptHistory: SavedChallengeAttemptRecord[];
}

function scrubDraftsAndTutorThreadsForLegacyIds(legacyIds: string[]): void {
  const storage = getLocalStorage();
  if (!storage || legacyIds.length === 0) return;
  const legacySet = new Set(legacyIds);
  try {
    const draftKey = getDynamicSavedDraftsStorageKey(null);
    const rawDrafts = storage.getItem(draftKey);
    if (rawDrafts) {
      const parsed = JSON.parse(rawDrafts) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const nextDrafts = { ...(parsed as Record<string, unknown>) };
        let changed = false;
        for (const id of legacySet) {
          if (id in nextDrafts) {
            delete nextDrafts[id];
            changed = true;
          }
        }
        if (changed) {
          storage.setItem(draftKey, JSON.stringify(nextDrafts));
        }
      }
    }
  } catch {
    // Ignore storage cleanup errors
  }
  try {
    const tutorKey = 'breachroom_tutor_threads_v1:guest';
    const rawThreads = storage.getItem(tutorKey);
    if (rawThreads) {
      const parsed = JSON.parse(rawThreads) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const nextThreads = { ...(parsed as Record<string, unknown>) };
        let changed = false;
        for (const id of legacySet) {
          const threadId = `dynamic:${id}`;
          if (threadId in nextThreads) {
            delete nextThreads[threadId];
            changed = true;
          }
        }
        if (changed) {
          storage.setItem(tutorKey, JSON.stringify(nextThreads));
        }
      }
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

function sanitizeStoredDraft(
  draft: SavedInvestigationDraft | null | undefined
): SavedInvestigationDraft | null {
  if (!draft || typeof draft !== 'object') return null;
  const { structuredReport: _droppedReport, ...rest } = draft as SavedInvestigationDraft & {
    structuredReport?: unknown;
  };
  return {
    ...rest,
    answerFormat: 'selection',
  };
}

function createInitialGuestSampleRecord(): GuestSavedChallengeRecord {
  const samplePublic = buildGuestSamplePublicChallenge({
    sessionId: 'guest-sample-pending',
  });
  return {
    challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
    challenge: samplePublic,
    status: 'unfinished',
    solved: false,
    gaveUp: false,
    solutionUnlocked: false,
    bestScore: 0,
    bestScorePercent: 0,
    attemptsCount: 0,
    maxAttempts: GUEST_SAMPLE_CHALLENGE_METADATA.maxAttempts,
    replayCount: 0,
    hintsRevealed: 0,
    favorite: false,
    generatedAt: GUEST_SAMPLE_CHALLENGE_METADATA.generatedAt,
    lastPlayedAt: GUEST_SAMPLE_CHALLENGE_METADATA.generatedAt,
    completedAt: null,
    draftState: null,
    latestEvaluation: null,
    lastSubmittedAnswer: null,
    attemptHistory: [],
  };
}

function normalizeGuestLibraryRecords(rawList: unknown[]): {
  records: GuestSavedChallengeRecord[];
  purgedIds: string[];
  mutated: boolean;
} {
  const records: GuestSavedChallengeRecord[] = [];
  const purgedIds: string[] = [];
  let mutated = false;
  let seenSample = false;

  for (const item of rawList) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof (item as GuestSavedChallengeRecord).challengeId !== 'string' ||
      !(item as GuestSavedChallengeRecord).challenge
    ) {
      mutated = true;
      continue;
    }
    const rawRec = item as GuestSavedChallengeRecord & {
      replayDraftState?: SavedInvestigationDraft | null;
    };
    const rawSessionId =
      typeof (rawRec.challenge as { sessionId?: unknown })?.sessionId === 'string'
        ? ((rawRec.challenge as { sessionId?: string }).sessionId as string)
        : undefined;
    if (
      !isGuestSampleDynamicChallengeId(rawRec.challengeId) ||
      !isSelectionBasedPublicChallenge(rawRec.challenge) ||
      seenSample
    ) {
      mutated = true;
      purgedIds.push(rawRec.challengeId);
      if (rawSessionId && rawSessionId !== rawRec.challengeId) {
        purgedIds.push(rawSessionId);
      }
      continue;
    }
    seenSample = true;

    let nextRec: GuestSavedChallengeRecord = rawRec;
    if ('replayDraftState' in rawRec) {
      mutated = true;
      const mergedDraft = pickNewerInvestigationDraft(
        rawRec.draftState,
        rawRec.replayDraftState ?? null
      );
      const { replayDraftState: _legacyReplay, ...cleanRec } = rawRec;
      nextRec = {
        ...cleanRec,
        draftState: sanitizeStoredDraft(mergedDraft),
      };
    } else if (rawRec.draftState && 'structuredReport' in rawRec.draftState) {
      mutated = true;
      nextRec = {
        ...rawRec,
        draftState: sanitizeStoredDraft(rawRec.draftState),
      };
    }
    records.push(nextRec);
  }

  return { records, purgedIds, mutated };
}

export function purgeLegacyGuestLibraryState(): {
  purgedChallengeIds: string[];
  remainingRecords: GuestSavedChallengeRecord[];
} {
  const storage = getLocalStorage();
  if (!storage) {
    return { purgedChallengeIds: [], remainingRecords: [createInitialGuestSampleRecord()] };
  }
  let purgedIds: string[] = [];
  let records: GuestSavedChallengeRecord[] = [];
  try {
    const raw = storage.getItem(GUEST_LIBRARY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const result = normalizeGuestLibraryRecords(parsed);
        records = result.records;
        purgedIds = result.purgedIds;
        if (records.length === 0) {
          records = [createInitialGuestSampleRecord()];
          storage.setItem(GUEST_LIBRARY_KEY, JSON.stringify(records));
        } else if (result.mutated) {
          storage.setItem(GUEST_LIBRARY_KEY, JSON.stringify(records));
        }
      }
    }
    if (records.length === 0) {
      records = [createInitialGuestSampleRecord()];
      storage.setItem(GUEST_LIBRARY_KEY, JSON.stringify(records));
    }
  } catch {
    if (records.length === 0) {
      records = [createInitialGuestSampleRecord()];
    }
  }

  if (purgedIds.length > 0) {
    scrubDraftsAndTutorThreadsForLegacyIds(purgedIds);
  }
  // Force scrubbing legacy draft entries and v1 ledger as well
  void readLocalDynamicDraftMap(null);
  try {
    storage.removeItem('breachroom_dynamic_ledger_v1');
  } catch {
    // Ignore storage removal errors
  }
  return {
    purgedChallengeIds: purgedIds,
    remainingRecords: records,
  };
}

function readRecords(): GuestSavedChallengeRecord[] {
  const storage = getLocalStorage();
  if (!storage) return [createInitialGuestSampleRecord()];
  try {
    const raw = storage.getItem(GUEST_LIBRARY_KEY);
    if (!raw) {
      const seeded = [createInitialGuestSampleRecord()];
      try {
        storage.setItem(GUEST_LIBRARY_KEY, JSON.stringify(seeded));
      } catch {
        // Ignore storage write errors
      }
      return seeded;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      const seeded = [createInitialGuestSampleRecord()];
      try {
        storage.setItem(GUEST_LIBRARY_KEY, JSON.stringify(seeded));
      } catch {
        // Ignore storage write errors
      }
      return seeded;
    }
    const { records, purgedIds, mutated } = normalizeGuestLibraryRecords(parsed);
    const finalRecords = records.length > 0 ? records : [createInitialGuestSampleRecord()];
    if (mutated || records.length === 0) {
      try {
        storage.setItem(GUEST_LIBRARY_KEY, JSON.stringify(finalRecords));
      } catch {
        // Ignore storage write errors
      }
      if (purgedIds.length > 0) {
        scrubDraftsAndTutorThreadsForLegacyIds(purgedIds);
      }
    }
    return finalRecords;
  } catch {
    return [createInitialGuestSampleRecord()];
  }
}

function writeRecords(records: GuestSavedChallengeRecord[]): boolean {
  const storage = getLocalStorage();
  if (!storage) return false;
  try {
    storage.setItem(GUEST_LIBRARY_KEY, JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
}

function toSummary(rec: GuestSavedChallengeRecord): SavedChallengeSummary {
  const draft = rec.draftState;
  const hasDraft = hasMeaningfulDraftContent(draft);
  const hasInProgressReplayDraft = Boolean(
    rec.status === 'completed' && draft && draft.completed !== true && hasDraft
  );
  return {
    challengeId: rec.challengeId,
    incidentId: rec.challenge.incidentId ?? `TMP-${rec.challengeId.slice(0, 6).toUpperCase()}`,
    title: rec.challenge.title,
    domain: rec.challenge.domain,
    difficulty: rec.challenge.difficulty,
    severity: rec.challenge.severity ?? 'High',
    environment: rec.challenge.environment ?? 'Enterprise Production Network',
    maxScore: rec.challenge.maxScore ?? 1000,
    source:
      rec.challenge.isOfflinePractice || rec.challenge.servedFromFallbackPool
        ? 'offline_practice'
        : 'live_generated',
    version: rec.challenge.version ?? 1,
    generatedAt: rec.generatedAt,
    status: rec.status,
    solved: rec.solved,
    gaveUp: rec.gaveUp,
    solutionUnlocked: rec.solutionUnlocked,
    bestScore: rec.bestScore,
    bestScorePercent: resolveSavedBestScorePercent({
      bestScorePercent: rec.bestScorePercent,
      bestScore: rec.bestScore,
      maxScore: rec.challenge.maxScore ?? 1000,
      latestEvaluation: rec.latestEvaluation,
      attemptHistory: rec.attemptHistory,
    }),
    attemptsCount: rec.attemptsCount,
    maxAttempts: rec.maxAttempts,
    replayCount: rec.replayCount,
    hintsRevealed: rec.hintsRevealed,
    favorite: rec.favorite,
    lastPlayedAt: rec.lastPlayedAt,
    completedAt: rec.completedAt,
    hasDraft,
    hasInProgressReplayDraft,
  };
}

export function saveGuestChallengeToLocalLibrary(challenge: DynamicChallengePublic): {
  saved: boolean;
  libraryFull: boolean;
  challengeId: string;
} {
  const challengeId = challenge.challengeId || challenge.sessionId;
  if (!isGuestSampleDynamicChallengeId(challengeId) || !isSelectionBasedPublicChallenge(challenge)) {
    return { saved: false, libraryFull: true, challengeId };
  }
  const records = readRecords();
  const existingIdx = records.findIndex((r) => r.challengeId === challengeId);
  const nowIso = new Date().toISOString();
  if (existingIdx >= 0) {
    records[existingIdx] = {
      ...records[existingIdx],
      challenge: { ...challenge, challengeId },
      lastPlayedAt: nowIso,
    };
  } else {
    records[0] = {
      ...createInitialGuestSampleRecord(),
      challenge: { ...challenge, challengeId },
      lastPlayedAt: nowIso,
    };
  }
  writeRecords(records);
  return { saved: true, libraryFull: false, challengeId };
}

export function updateGuestChallengeDraft(
  challengeId: string,
  draft: SavedInvestigationDraft
): boolean {
  const records = readRecords();
  const rec = records.find((r) => r.challengeId === challengeId);
  if (!rec) return false;
  const incomingTs = draft.updatedAt ? Date.parse(draft.updatedAt) : NaN;
  const existingTs = rec.draftState?.updatedAt ? Date.parse(rec.draftState.updatedAt) : NaN;
  if (Number.isFinite(existingTs) && Number.isFinite(incomingTs) && existingTs > incomingTs) {
    return true;
  }
  const effectiveUpdatedAt = Number.isFinite(incomingTs)
    ? new Date(incomingTs).toISOString()
    : new Date().toISOString();
  rec.draftState = { ...draft, updatedAt: effectiveUpdatedAt };
  rec.lastPlayedAt = new Date().toISOString();
  return writeRecords(records);
}

export function updateGuestChallengeHints(
  challengeId: string,
  hintsRevealed: number,
  revealedHints: string[]
): void {
  const records = readRecords();
  const rec = records.find((r) => r.challengeId === challengeId);
  if (!rec) return;
  rec.hintsRevealed = Math.max(rec.hintsRevealed, hintsRevealed);
  rec.challenge = {
    ...rec.challenge,
    hintsRevealed: rec.hintsRevealed,
    revealedHints,
  };
  rec.lastPlayedAt = new Date().toISOString();
  writeRecords(records);
}

export function recordGuestChallengeEvaluation(
  challengeId: string,
  submittedAnswer: string,
  evaluation: DynamicChallengeEvaluation
): void {
  const records = readRecords();
  const rec = records.find((r) => r.challengeId === challengeId);
  if (!rec) return;
  const nowIso = new Date().toISOString();
  const isReplayAttempt = Boolean(evaluation.isReplay || evaluation.unrankedPractice);
  const maxScore = rec.challenge.maxScore ?? evaluation.maxScore ?? 1000;
  const resolvedScore =
    typeof evaluation.score === 'number' && Number.isFinite(evaluation.score)
      ? Math.max(0, Math.round(evaluation.score))
      : 0;
  const resolvedPercent =
    typeof evaluation.scorePercent === 'number' && Number.isFinite(evaluation.scorePercent)
      ? Math.min(100, Math.max(0, Math.round(evaluation.scorePercent)))
      : resolvedScore > 0 && maxScore > 0
      ? Math.min(100, Math.max(0, Math.round((resolvedScore / maxScore) * 100)))
      : 0;

  rec.lastPlayedAt = nowIso;
  if (!evaluation.gaveUp) {
    if (!isReplayAttempt) {
      rec.bestScore = Math.max(rec.bestScore, resolvedScore);
      rec.lastSubmittedAnswer = submittedAnswer;
    }
    rec.bestScorePercent = Math.max(rec.bestScorePercent, resolvedPercent);
  }

  const prevHistory = Array.isArray(rec.attemptHistory) ? rec.attemptHistory : [];
  rec.attemptHistory = [
    ...prevHistory,
    {
      attemptId: `guest-att-${Date.now()}-${prevHistory.length + 1}`,
      challengeId,
      sessionId: evaluation.sessionId || rec.challenge.sessionId,
      uid: 'guest',
      runMode: (isReplayAttempt ? 'replay' : 'primary') as 'replay' | 'primary',
      attemptNumber: prevHistory.length + 1,
      submittedAnswer,
      evaluation,
      createdAt: nowIso,
    },
  ].slice(-50);

  if (!isReplayAttempt || !rec.latestEvaluation) {
    rec.latestEvaluation = evaluation;
  }
  if (!isReplayAttempt) {
    if (evaluation.correct) rec.solved = true;
    if (evaluation.gaveUp) rec.gaveUp = true;
    if (evaluation.completed || evaluation.gaveUp || evaluation.canRetry === false) {
      rec.status = 'completed';
      rec.solutionUnlocked = Boolean(evaluation.solutionBreakdown);
      rec.completedAt = rec.completedAt ?? nowIso;
      recordGuestChallengeEncounter(rec.challenge, evaluation);
    }
  }
  writeRecords(records);
}

export function toggleGuestChallengeFavorite(
  challengeId: string,
  favorite: boolean
): SavedChallengeSummary | null {
  const records = readRecords();
  const rec = records.find((r) => r.challengeId === challengeId);
  if (!rec) return null;
  rec.favorite = favorite;
  writeRecords(records);
  return toSummary(rec);
}

export function deleteGuestChallenge(challengeId: string): void {
  if (isGuestSampleDynamicChallengeId(challengeId)) {
    // The predefined guest sample challenge stays available in the guest library
    return;
  }
  const all = readRecords();
  const target = all.find((r) => r.challengeId === challengeId);
  if (target) {
    recordGuestChallengeEncounter(target.challenge, target.latestEvaluation);
  }
  const records = all.filter((r) => r.challengeId !== challengeId);
  writeRecords(records);
}

export function getGuestChallengeRecord(challengeId: string): GuestSavedChallengeRecord | null {
  if (!isGuestSampleDynamicChallengeId(challengeId)) {
    return null;
  }
  return readRecords().find((r) => r.challengeId === challengeId) ?? null;
}

export function queryGuestChallengeLibrary(
  query: SavedChallengeLibraryQuery
): SavedChallengeLibraryResponse {
  const records = readRecords();
  const summary = {
    total: records.length,
    unfinished: records.filter((r) => r.status === 'unfinished').length,
    completed: records.filter((r) => r.status === 'completed').length,
    favorites: records.filter((r) => r.favorite).length,
    limit: GUEST_LIBRARY_LIMIT,
  };

  let filtered = records;
  if (query.q && query.q.trim()) {
    const q = query.q.trim().toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.challenge.title.toLowerCase().includes(q) ||
        r.challenge.domain.toLowerCase().includes(q) ||
        (r.challenge.incidentId ?? '').toLowerCase().includes(q)
    );
  }
  if (query.domain && query.domain !== 'all' && query.domain !== 'Any') {
    const target = query.domain.toLowerCase();
    filtered = filtered.filter((r) => r.challenge.domain.toLowerCase().includes(target));
  }
  if (query.difficulty && query.difficulty !== 'all') {
    filtered = filtered.filter((r) => r.challenge.difficulty === query.difficulty);
  }
  if (query.status && query.status !== 'all') {
    filtered = filtered.filter((r) => r.status === query.status);
  }
  if (query.favoriteOnly) {
    filtered = filtered.filter((r) => r.favorite);
  }
  if (query.dateRange && query.dateRange !== 'all') {
    const days = query.dateRange === '7d' ? 7 : query.dateRange === '30d' ? 30 : 90;
    const cutoff = Date.now() - days * 86_400_000;
    filtered = filtered.filter((r) => {
      const ts = Date.parse(r.generatedAt);
      return Number.isFinite(ts) && ts >= cutoff;
    });
  }

  const sortBy = query.sortBy ?? 'lastPlayedAt';
  const sortOrder = query.sortOrder ?? (sortBy === 'title' ? 'asc' : 'desc');
  const dir = sortOrder === 'asc' ? 1 : -1;
  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === 'title') return a.challenge.title.localeCompare(b.challenge.title) * dir;
    if (sortBy === 'bestScore') return (a.bestScore - b.bestScore) * dir;
    if (sortBy === 'generatedAt') return a.generatedAt.localeCompare(b.generatedAt) * dir;
    return a.lastPlayedAt.localeCompare(b.lastPlayedAt) * dir;
  });

  const pageSize = Math.min(50, Math.max(1, query.pageSize ?? 12));
  const totalFiltered = sorted.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const page = Math.min(totalPages, Math.max(1, query.page ?? 1));
  const start = (page - 1) * pageSize;

  return {
    items: sorted.slice(start, start + pageSize).map(toSummary),
    totalFiltered,
    page,
    pageSize,
    totalPages,
    summary,
  };
}

const DYNAMIC_SAVED_DRAFTS_PREFIX = 'breachroom_dynamic_saved_drafts_v1:';

export interface LocalDynamicSavedDraftEntry {
  draft: SavedInvestigationDraft;
  isReplay: boolean;
  updatedAt: string;
  unsynced?: boolean;
  baseRevision?: number;
}

function getDynamicSavedDraftsStorageKey(uid?: string | null): string {
  const clean = typeof uid === 'string' && uid.trim().length > 0 ? `user:${uid.trim()}` : 'guest';
  return `${DYNAMIC_SAVED_DRAFTS_PREFIX}${clean}`;
}

function readLocalDynamicDraftMap(uid?: string | null): Record<string, LocalDynamicSavedDraftEntry> {
  const storage = getLocalStorage();
  if (!storage) return {};
  try {
    const storageKey = getDynamicSavedDraftsStorageKey(uid);
    const raw = storage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, LocalDynamicSavedDraftEntry> = {};
    let mutated = false;
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!key || !val || typeof val !== 'object' || Array.isArray(val)) {
        mutated = true;
        continue;
      }
      const entry = val as Partial<LocalDynamicSavedDraftEntry> & {
        draft?: SavedInvestigationDraft & {
          answerFormat?: string;
          structuredReport?: unknown;
        };
      };
      if (!entry.draft || typeof entry.draft !== 'object') {
        mutated = true;
        continue;
      }
      const rawFormat: unknown = entry.draft.answerFormat;
      const hasSelected =
        entry.draft.selectedAnswers &&
        typeof entry.draft.selectedAnswers === 'object' &&
        !Array.isArray(entry.draft.selectedAnswers) &&
        Object.keys(entry.draft.selectedAnswers).length > 0;
      const hasOrder =
        entry.draft.optionOrderByField &&
        typeof entry.draft.optionOrderByField === 'object' &&
        !Array.isArray(entry.draft.optionOrderByField) &&
        Object.keys(entry.draft.optionOrderByField).length > 0;
      if ((rawFormat === 'freeform' || rawFormat === 'structured') && !hasSelected && !hasOrder) {
        mutated = true;
        continue;
      }
      if (rawFormat !== 'selection' || 'structuredReport' in entry.draft) {
        mutated = true;
      }
      out[key] = {
        draft: {
          answer: typeof entry.draft.answer === 'string' ? entry.draft.answer : '',
          answerFormat: 'selection',
          ...(entry.draft.selectedAnswers &&
          typeof entry.draft.selectedAnswers === 'object' &&
          !Array.isArray(entry.draft.selectedAnswers)
            ? { selectedAnswers: entry.draft.selectedAnswers }
            : {}),
          ...(entry.draft.optionOrderByField &&
          typeof entry.draft.optionOrderByField === 'object' &&
          !Array.isArray(entry.draft.optionOrderByField)
            ? { optionOrderByField: entry.draft.optionOrderByField }
            : {}),
          notes: typeof entry.draft.notes === 'string' ? entry.draft.notes : '',
          bookmarkedEvidenceIds: Array.isArray(entry.draft.bookmarkedEvidenceIds)
            ? entry.draft.bookmarkedEvidenceIds.filter((s): s is string => typeof s === 'string')
            : [],
          markedLines:
            entry.draft.markedLines && typeof entry.draft.markedLines === 'object'
              ? entry.draft.markedLines
              : {},
          ...(typeof entry.draft.completed === 'boolean'
            ? { completed: entry.draft.completed }
            : {}),
          ...(typeof entry.draft.revision === 'number' &&
          Number.isInteger(entry.draft.revision) &&
          entry.draft.revision >= 0
            ? { revision: entry.draft.revision }
            : {}),
          updatedAt:
            typeof entry.draft.updatedAt === 'string' && entry.draft.updatedAt
              ? entry.draft.updatedAt
              : typeof entry.updatedAt === 'string' && entry.updatedAt
                ? entry.updatedAt
                : new Date().toISOString(),
        },
        isReplay: Boolean(entry.isReplay),
        updatedAt:
          typeof entry.updatedAt === 'string' && entry.updatedAt
            ? entry.updatedAt
            : new Date().toISOString(),
        ...(typeof entry.unsynced === 'boolean' ? { unsynced: entry.unsynced } : {}),
        ...(typeof entry.baseRevision === 'number' &&
        Number.isInteger(entry.baseRevision) &&
        entry.baseRevision >= 0
          ? { baseRevision: entry.baseRevision }
          : {}),
      };
    }
    if (mutated && isUidStorageWriteAllowed(uid)) {
      try {
        storage.setItem(storageKey, JSON.stringify(out));
      } catch {
        // Ignore storage write errors
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeLocalDynamicDraftMap(
  uid: string | null | undefined,
  map: Record<string, LocalDynamicSavedDraftEntry>
): { ok: boolean; error?: string } {
  const storage = getLocalStorage();
  if (!storage) {
    return { ok: false, error: 'Local storage is unavailable.' };
  }
  if (!isUidStorageWriteAllowed(uid)) {
    return { ok: false, error: 'Session is no longer active.' };
  }
  try {
    storage.setItem(getDynamicSavedDraftsStorageKey(uid), JSON.stringify(map));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to write draft to local storage.',
    };
  }
}

export function saveLocalDynamicDraftWithStatus(
  uid: string | null | undefined,
  challengeKey: string,
  draft: SavedInvestigationDraft,
  options?: { isReplay?: boolean; unsynced?: boolean; baseRevision?: number; force?: boolean }
): { entry: LocalDynamicSavedDraftEntry | null; ok: boolean; stale?: boolean; error?: string } {
  const cleanKey = challengeKey.trim();
  if (!cleanKey) return { entry: null, ok: false, error: 'Invalid challenge key.' };
  const map = readLocalDynamicDraftMap(uid);
  const existing = map[cleanKey];
  const incomingRev =
    typeof draft.revision === 'number' && Number.isInteger(draft.revision) && draft.revision >= 0
      ? draft.revision
      : null;
  const existingRev =
    typeof existing?.draft.revision === 'number' &&
    Number.isInteger(existing.draft.revision) &&
    existing.draft.revision >= 0
      ? existing.draft.revision
      : null;
  const incomingTs = draft.updatedAt ? Date.parse(draft.updatedAt) : NaN;
  const existingTs = existing?.updatedAt ? Date.parse(existing.updatedAt) : NaN;
  if (existing && !options?.force) {
    if (incomingRev !== null && existingRev !== null && incomingRev !== existingRev) {
      if (incomingRev < existingRev && !options?.unsynced) {
        return { entry: existing, ok: true, stale: true };
      }
    } else if (
      Number.isFinite(existingTs) &&
      Number.isFinite(incomingTs) &&
      existingTs > incomingTs
    ) {
      return { entry: existing, ok: true, stale: true };
    }
  }
  const nowIso = Number.isFinite(incomingTs)
    ? new Date(incomingTs).toISOString()
    : new Date().toISOString();
  const effectiveBaseRev =
    typeof options?.baseRevision === 'number' &&
    Number.isInteger(options.baseRevision) &&
    options.baseRevision >= 0
      ? options.baseRevision
      : incomingRev !== null
        ? incomingRev
        : undefined;
  const entry: LocalDynamicSavedDraftEntry = {
    draft: { ...draft, updatedAt: nowIso },
    isReplay: Boolean(options?.isReplay),
    updatedAt: nowIso,
    ...(typeof options?.unsynced === 'boolean' ? { unsynced: options.unsynced } : {}),
    ...(effectiveBaseRev !== undefined ? { baseRevision: effectiveBaseRev } : {}),
  };
  map[cleanKey] = entry;
  const writeRes = writeLocalDynamicDraftMap(uid, map);
  return {
    entry: writeRes.ok ? entry : null,
    ok: writeRes.ok,
    ...(writeRes.error ? { error: writeRes.error } : {}),
  };
}

export function saveLocalDynamicDraft(
  uid: string | null | undefined,
  challengeKey: string,
  draft: SavedInvestigationDraft,
  options?: { isReplay?: boolean; unsynced?: boolean; baseRevision?: number; force?: boolean }
): LocalDynamicSavedDraftEntry | null {
  return saveLocalDynamicDraftWithStatus(uid, challengeKey, draft, options).entry;
}

export function loadLocalDynamicDraft(
  uid: string | null | undefined,
  challengeKey: string | null | undefined
): LocalDynamicSavedDraftEntry | null {
  if (!challengeKey || !challengeKey.trim()) return null;
  const map = readLocalDynamicDraftMap(uid);
  return map[challengeKey.trim()] ?? null;
}

export function clearLocalDynamicDraft(
  uid: string | null | undefined,
  challengeKey: string | null | undefined
): void {
  if (!challengeKey || !challengeKey.trim()) return;
  const map = readLocalDynamicDraftMap(uid);
  const cleanKey = challengeKey.trim();
  if (!(cleanKey in map)) return;
  delete map[cleanKey];
  writeLocalDynamicDraftMap(uid, map);
}

export function listLocalDynamicReplayDraftIds(uid?: string | null): Set<string> {
  const map = readLocalDynamicDraftMap(uid);
  const ids = new Set<string>();
  for (const [key, entry] of Object.entries(map)) {
    if (entry.isReplay && entry.draft.completed !== true && hasMeaningfulDraftContent(entry.draft)) {
      ids.add(key);
    }
  }
  return ids;
}

export function clearAllLocalDynamicDrafts(uid?: string | null): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(getDynamicSavedDraftsStorageKey(uid));
  } catch {
    // Ignore restricted storage access
  }
}

export function pickNewerInvestigationDraft(
  primaryDraft: SavedInvestigationDraft | null | undefined,
  replayDraft: SavedInvestigationDraft | null | undefined
): SavedInvestigationDraft | null {
  if (!primaryDraft && !replayDraft) return null;
  if (!primaryDraft) return replayDraft ?? null;
  if (!replayDraft) return primaryDraft;
  const primaryTs = primaryDraft.updatedAt ? Date.parse(primaryDraft.updatedAt) : NaN;
  const replayTs = replayDraft.updatedAt ? Date.parse(replayDraft.updatedAt) : NaN;
  if (Number.isFinite(replayTs) && (!Number.isFinite(primaryTs) || replayTs >= primaryTs)) {
    return replayDraft;
  }
  return primaryDraft;
}

function hasMeaningfulDraftContent(draft: SavedInvestigationDraft | null | undefined): boolean {
  if (!draft) return false;
  if (typeof draft.answer === 'string' && draft.answer.trim().length > 0) return true;
  if (typeof draft.notes === 'string' && draft.notes.trim().length > 0) return true;
  if (Array.isArray(draft.bookmarkedEvidenceIds) && draft.bookmarkedEvidenceIds.length > 0) {
    return true;
  }
  if (
    draft.markedLines &&
    typeof draft.markedLines === 'object' &&
    Object.values(draft.markedLines).some((lines) => Array.isArray(lines) && lines.length > 0)
  ) {
    return true;
  }
  if (
    draft.selectedAnswers &&
    typeof draft.selectedAnswers === 'object' &&
    Object.values(draft.selectedAnswers).some((val) =>
      Array.isArray(val) ? val.length > 0 : typeof val === 'string' && val.trim().length > 0
    )
  ) {
    return true;
  }
  return false;
}

export function pickNewerSavedInvestigationDraft(
  baseDraft: SavedInvestigationDraft | null | undefined,
  localEntry: LocalDynamicSavedDraftEntry | null | undefined
): SavedInvestigationDraft | null {
  const candidateLocal = localEntry ? localEntry.draft : null;
  if (!baseDraft && !candidateLocal) return null;
  if (!baseDraft) return candidateLocal;
  if (!candidateLocal) return baseDraft;
  // Never let an empty option-order seed local draft overwrite persisted answers
  if (hasMeaningfulDraftContent(baseDraft) && !hasMeaningfulDraftContent(candidateLocal)) {
    return baseDraft;
  }
  const baseRev =
    typeof baseDraft.revision === 'number' && Number.isInteger(baseDraft.revision) && baseDraft.revision >= 0
      ? baseDraft.revision
      : null;
  const localRev =
    typeof candidateLocal.revision === 'number' && Number.isInteger(candidateLocal.revision) && candidateLocal.revision >= 0
      ? candidateLocal.revision
      : null;
  if (baseRev !== null && localRev !== null && baseRev !== localRev) {
    return localRev > baseRev ? candidateLocal : baseDraft;
  }
  const baseTs = baseDraft.updatedAt ? Date.parse(baseDraft.updatedAt) : NaN;
  const localTs = candidateLocal.updatedAt ? Date.parse(candidateLocal.updatedAt) : NaN;
  if (Number.isFinite(localTs) && (!Number.isFinite(baseTs) || localTs >= baseTs)) {
    return candidateLocal;
  }
  return baseDraft;
}

